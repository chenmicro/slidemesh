import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { ingestPptx } from '../src/core/parser/pptx';
import { compileExportDom } from '../src/core/compiler/html';
import type { SlideMeshManifest, TreeItemRecord } from '../src/core/model/manifest';
import { synthesizedPptx } from './fixtures/synthesized';
import expectedBaseline from './fidelity-baseline.json';

interface ExportWindow {
  __slidemeshExport?: (html: string, target: { cx: number; cy: number }) => Promise<string>;
}

interface FidelityBaseline {
  fixture: string;
  targetId: string;
  writer: string;
  writerVersion: string;
  shapesIn: number;
  shapesOut: number;
  maxPositionDriftEmu: number;
  textMismatches: number;
  droppedSpids: number[];
}

function leaves(manifest: SlideMeshManifest): TreeItemRecord[] {
  return manifest.tree.filter((record) => record.data.type !== 'root' && record.data.type !== 'group' && record.data.type !== 'container' && record.data.role !== 'guide' && record.data.isVisible);
}

function boundsDrift(left: TreeItemRecord, right: TreeItemRecord): number {
  if (!left.data.source || !right.data.source) return 0;
  const a = left.data.source.bounds;
  const b = right.data.source.bounds;
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height));
}

describe('PPTX fidelity baseline', () => {
  const server = process.env.SLIDEMESH_FIDELITY_SERVER;
  it.skipIf(!server)('exports through Chromium and reparses the generated PPTX', async () => {
    const serverUrl = server!;
    const chrome = process.env.SLIDEMESH_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const parsed = await ingestPptx({ data: synthesizedPptx(), fileName: 'synthesized.pptx' });
    const target = parsed.manifest.targets.tg_source;
    const compiled = await compileExportDom(parsed.manifest, {
      targetId: 'tg_source',
      includeManifest: false,
      assetReader: (partPath) => parsed.files[partPath],
    });
    const browser = await chromium.launch({ headless: true, executablePath: chrome });
    try {
      const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
      await page.goto(`${serverUrl}/?export=1`, { waitUntil: 'networkidle' });
      await page.waitForFunction(() => typeof (window as Window & ExportWindow).__slidemeshExport === 'function');
      const encoded = await page.evaluate(async ({ html, targetSize }) => {
        const exporter = (window as Window & ExportWindow).__slidemeshExport;
        if (!exporter) throw new Error('Export renderer was not installed');
        return exporter(html, targetSize);
      }, { html: compiled.html, targetSize: target });
      const output = Buffer.from(encoded, 'base64');
      const reparsed = await ingestPptx({ data: new Uint8Array(output), fileName: 'synthesized-export.pptx' });
      const inputLeaves = leaves(parsed.manifest);
      const outputLeaves = leaves(reparsed.manifest);
      const inputText = inputLeaves.filter((record) => record.data.text !== undefined);
      const outputText = outputLeaves.filter((record) => record.data.text !== undefined);
      const textMismatches = inputText.filter((record) => !outputText.some((candidate) => candidate.data.text === record.data.text)).length;
      const matchedText = inputText.flatMap((record) => {
        const candidate = outputText.find((item) => item.data.text === record.data.text);
        return candidate ? [{ input: record, output: candidate }] : [];
      });
      const inputImage = inputLeaves.find((record) => record.data.type === 'image');
      const outputImage = outputLeaves.find((record) => record.data.type === 'image');
      const pairs = [...matchedText, ...(inputImage && outputImage ? [{ input: inputImage, output: outputImage }] : [])];
      const maxPositionDriftEmu = pairs.reduce((max, pair) => Math.max(max, boundsDrift(pair.input, pair.output)), 0);
      const matchedSpids = new Set(pairs.flatMap((pair) => pair.input.data.source ? [pair.input.data.source.spid] : []));
      const droppedSpids = inputLeaves.flatMap((record) => record.data.source && !matchedSpids.has(record.data.source.spid) ? [record.data.source.spid] : []);
      const baseline: FidelityBaseline = {
        fixture: 'synthesized.pptx',
        targetId: 'tg_source',
        writer: 'dom-to-pptx',
        writerVersion: '2.1.1',
        shapesIn: inputLeaves.length,
        shapesOut: outputLeaves.length,
        maxPositionDriftEmu,
        textMismatches,
        droppedSpids,
      };
      console.log(`FIDELITY_BASELINE ${JSON.stringify(baseline)}`);
      expect(baseline).toEqual(expectedBaseline);
      expect(output.byteLength).toBeGreaterThan(0);
      expect(reparsed.manifest.source.fileName).toBe('synthesized-export.pptx');
    } finally {
      await browser.close();
    }
  }, 120_000);
});
