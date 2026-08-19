import { describe, expect, it } from 'vitest';
import type { SlideMeshManifest } from '../src/core/model/manifest';
import {
  assertValidManifest,
  parseManifest,
  serializeManifest,
  serializeManifestJson,
  validateManifest,
} from '../src/core/model/manifest-utils';

function validManifest(): SlideMeshManifest {
  return {
    schemaVersion: 1,
    source: {
      fileName: 'fixture.pptx',
      relPath: '../fixture.pptx',
      sha256: 'source-hash',
      byteLength: 10,
      importedAt: '2026-08-19T00:00:00.000Z',
      slideSize: { cx: 9144000, cy: 5143500 },
    },
    targets: { tg_source: { label: 'Source', cx: 9144000, cy: 5143500 } },
    styles: { st_body: { name: 'Body', color: '#111111' } },
    parts: [{ path: 'ppt/slides/slide1.xml', contentType: 'application/xml', sha256: 'part-hash', byteLength: 10, role: 'modeled' }],
    slides: [{ slideId: 'sl_1', partPath: 'ppt/slides/slide1.xml', index: 0, rootNodeId: 'nd_sl_1_root' }],
    tree: [
      {
        index: 'nd_sl_1_root',
        parent: null,
        order: 'V',
        isFolder: true,
        canMove: false,
        data: { id: 'nd_sl_1_root', name: 'Slide 1', type: 'root', isVisible: true, z: 0, layout: { mode: 'absolute' } },
      },
      {
        index: 'nd_shape',
        parent: 'nd_sl_1_root',
        order: 'V',
        isFolder: false,
        canMove: true,
        data: {
          id: 'nd_shape',
          name: 'Text',
          type: 'text',
          isVisible: true,
          z: 0,
          text: 'Hello',
          styleRef: 'st_body',
          layout: { mode: 'absolute', width: '100px' },
          ext: { 'fixture:unknown': { keep: true } },
        },
      },
    ],
    unmodeled: [],
    ext: { 'fixture:root': { keep: true } },
  };
}

describe('manifest durability', () => {
  it('validates the parent-pointer tree and round-trips explicit fields', () => {
    const manifest = validManifest();
    assertValidManifest(manifest);
    const serialized = serializeManifest(manifest);
    expect(serialized).toEqual(manifest);
    expect(parseManifest(serializeManifestJson(manifest))).toEqual(manifest);
  });

  it('preserves extension bags but omits computed properties', () => {
    const live = validManifest() as SlideMeshManifest & { computedIndex?: unknown };
    live.computedIndex = { children: ['nd_shape'] };
    (live.tree[1].data as typeof live.tree[1]['data'] & { children?: string[] }).children = ['nd_shape'];
    const parsed = JSON.parse(serializeManifestJson(live)) as Record<string, unknown>;
    expect(parsed['computedIndex']).toBeUndefined();
    expect((parsed.tree as Array<Record<string, unknown>>)[1].data).not.toHaveProperty('children');
    expect(parsed.ext).toEqual({ 'fixture:root': { keep: true } });
    expect(((parsed.tree as Array<Record<string, unknown>>)[1].data as Record<string, unknown>).ext).toEqual({ 'fixture:unknown': { keep: true } });
  });

  it('reports absolute paths and cycles as actionable validation issues', () => {
    const absolute = validManifest();
    absolute.parts[0].path = '/tmp/slide.xml';
    expect(validateManifest(absolute).some((issue) => issue.path === '$.parts[0].path')).toBe(true);

    const cycle = validManifest();
    cycle.tree[1].parent = 'nd_shape';
    expect(validateManifest(cycle).some((issue) => issue.message.includes('cycles'))).toBe(true);
  });
});
