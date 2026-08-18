import { describe, expect, it } from 'vitest';
import { ingestPptx } from '../src/core/parser/pptx';
import { assertValidManifest } from '../src/core/model/manifest-utils';
import { synthesizedPptx } from './fixtures/synthesized';

describe('PPTX ingest', () => {
  it('inventories parts, models nested text/images, and ledgers unsupported content', async () => {
    const result = await ingestPptx({ data: synthesizedPptx(), fileName: 'synthesized.pptx' });
    const { manifest } = result;
    assertValidManifest(manifest);

    expect(manifest.slides).toHaveLength(1);
    expect(manifest.source.slideSize).toEqual({ cx: 9144000, cy: 5143500 });
    expect(manifest.tree.some((record) => record.data.type === 'group')).toBe(true);

    const text = manifest.tree.find((record) => record.data.text === 'Hello SlideMesh');
    expect(text?.parent).toMatch(/^nd_sl_256_/);
    expect(text?.data.source?.bounds).toEqual({ x: 120, y: 220, width: 1800000, height: 600000 });
    expect(text?.data.source?.xmlByteRange?.end).toBeGreaterThan(text?.data.source?.xmlByteRange?.start ?? 0);
    expect(text?.data.styleRef).toBe('st_placeholder_body');

    const image = manifest.tree.find((record) => record.data.type === 'image');
    expect(image?.data.image?.partPath).toBe('ppt/media/image1.png');
    expect(image?.data.source?.z).toBe(1);
    expect(manifest.tree.find((record) => record.data.name === 'After image')?.data.source?.z).toBe(2);
    expect(manifest.parts.find((part) => part.path === 'ppt/media/image1.png')?.role).toBe('referenced');
    expect(manifest.unmodeled.some((row) => row.kind === 'chart' && row.partPath === 'ppt/charts/chart1.xml')).toBe(true);

    for (const part of manifest.parts) {
      expect(
        part.role === 'modeled' || part.role === 'referenced' || manifest.unmodeled.some((row) => row.partPath === part.path),
      ).toBe(true);
    }
    expect(Object.keys(result.files)).toContain('ppt/slides/slide1.xml');
  });
});
