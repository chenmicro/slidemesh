import { BrowserWindow } from 'electron';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { compileExportDom } from '../src/core/compiler/html';
import type { ExportJobResult } from '../src/core/api/broker';
import type { JobEvent } from '../src/core/api/types';
import type { SlideMeshManifest } from '../src/core/model/manifest';
import { FileWorkspace, relativeWorkspacePath } from './workspace';

export const DOM_TO_PPTX_VERSION = '2.1.1';

export interface BrowserExportOptions {
  manifest: SlideMeshManifest;
  outputPath: string;
  targetId: string;
  workspace: FileWorkspace;
  rendererDist: string;
  preloadPath: string;
  devServerUrl?: string;
  emit: (event: JobEvent) => void;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function loadExportWindow(window: BrowserWindow, rendererDist: string, devServerUrl?: string): Promise<void> {
  if (devServerUrl) {
    const url = new URL(devServerUrl);
    url.searchParams.set('export', '1');
    await window.loadURL(url.toString());
    return;
  }
  await window.loadFile(path.join(rendererDist, 'index.html'), { search: 'export=1' });
}

async function waitForExportFunction(window: BrowserWindow): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const ready = await window.webContents.executeJavaScript('typeof window.__slidemeshExport === "function"');
    if (ready) return;
    await delay(25);
  }
  throw new Error('Export renderer did not initialize');
}

async function writeOutputAtomic(outputPath: string, bytes: Uint8Array): Promise<void> {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const temporary = `${outputPath}.${process.pid}.tmp`;
  await writeFile(temporary, bytes);
  await rename(temporary, outputPath);
}

/** Render the flattened DOM in an isolated BrowserWindow and atomically write the PPTX. */
export async function runBrowserExport(options: BrowserExportOptions): Promise<ExportJobResult> {
  const target = options.manifest.targets[options.targetId];
  if (!target) throw new Error(`Export target ${options.targetId} was not found`);
  options.emit({ type: 'job.progress', jobId: '', phase: 'compile', pct: 15 });
  const compiled = await compileExportDom(options.manifest, {
    targetId: options.targetId,
    assetReader: (partPath) => options.workspace.readResource(partPath),
    includeManifest: false,
  });

  const exportWindow = new BrowserWindow({
    show: false,
    width: Math.max(320, Math.round(target.cx / 9525)),
    height: Math.max(240, Math.round(target.cy / 9525)),
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  try {
    await loadExportWindow(exportWindow, options.rendererDist, options.devServerUrl);
    await waitForExportFunction(exportWindow);
    options.emit({ type: 'job.progress', jobId: '', phase: 'render', pct: 55 });
    const script = `(async()=>window.__slidemeshExport(${JSON.stringify(compiled.html)},${JSON.stringify({ cx: target.cx, cy: target.cy })}))()`;
    const encoded = await exportWindow.webContents.executeJavaScript(script, true);
    if (typeof encoded !== 'string') throw new Error('Export renderer returned an invalid payload');
    const bytes = Buffer.from(encoded, 'base64');
    await writeOutputAtomic(options.outputPath, bytes);
    options.emit({ type: 'job.progress', jobId: '', phase: 'write', pct: 90 });
    return {
      exportedAt: new Date().toISOString(),
      outputPath: relativeWorkspacePath(options.workspace.root, options.outputPath),
      targetId: options.targetId,
      writer: 'dom-to-pptx',
      writerVersion: DOM_TO_PPTX_VERSION,
    };
  } finally {
    if (!exportWindow.isDestroyed()) exportWindow.destroy();
  }
}
