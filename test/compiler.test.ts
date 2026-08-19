import { describe, expect, it } from 'vitest';
import { compileExportDom, compilePreviewHtml, styleClassName } from '../src/core/compiler/html';
import { assertValidManifest } from '../src/core/model/manifest-utils';
import { ingestPptx } from '../src/core/parser/pptx';
import { synthesizedPptx } from './fixtures/synthesized';

describe('HTML compiler', () => {
  it('renders nested preview HTML with target overrides, classes, text, and inline assets', async () => {
    const { manifest } = await ingestPptx({ data: synthesizedPptx(), fileName: '</script><Deck>.pptx' });
    const text = manifest.tree.find((record) => record.data.text === 'Hello SlideMesh');
    expect(text).toBeDefined();
    manifest.styles.st_card = { name: 'Card', fill: '#ff0000', fontSize: '24px' };
    text!.data.styleRef = 'st_card';
    text!.data.overrides = { tg_source: { width: '50%' } };
    assertValidManifest(manifest);

    const result = await compilePreviewHtml(manifest, {
      targetId: 'tg_source',
      assetReader: async (partPath) => partPath === 'ppt/media/image1.png' ? new Uint8Array([1, 2, 3]) : undefined,
    });

    expect(result.targetId).toBe('tg_source');
    expect(result.html).toContain('<title>&lt;/script&gt;&lt;Deck&gt;.pptx</title>');
    expect(result.html).toContain('data-sm-kind="group"');
    expect(result.html).toContain('Hello SlideMesh');
    expect(result.html).toContain('width:50%');
    expect(result.html).toContain(`.${styleClassName('st_card')}`);
    expect(result.html).toContain('data:image/png;base64,AQID');
    expect(result.html).toContain('id="slidemesh-manifest"');
    expect(result.html).not.toContain('</script><Deck>');
    expect(result.html).toContain('ArrowRight');
  });

  it('flattens export DOM in paint order and omits hidden and guide nodes', async () => {
    const { manifest } = await ingestPptx({ data: synthesizedPptx(), fileName: 'synthesized.pptx' });
    manifest.targets.tg_wide = { label: 'Wide', cx: 12000000, cy: 5143500 };
    const image = manifest.tree.find((record) => record.data.type === 'image');
    expect(image).toBeDefined();

    const result = await compileExportDom(manifest, { targetId: 'tg_source', includeManifest: false });

    expect(result.html).toContain('class="sm-export-root"');
    expect(result.html).toContain('data-sm-kind="text"');
    expect(result.html).not.toContain('data-sm-kind="group"');
    expect(result.html).not.toContain('slidemesh-manifest');

    const nestedText = result.html.indexOf('data-sm-source-spid="3"');
    const imageIndex = result.html.indexOf('data-sm-source-spid="4"');
    const afterImage = result.html.indexOf('data-sm-source-spid="6"');
    expect(nestedText).toBeGreaterThan(-1);
    expect(imageIndex).toBeGreaterThan(nestedText);
    expect(afterImage).toBeGreaterThan(imageIndex);
    expect(result.html).toContain('position:absolute');

    const wide = await compileExportDom(manifest, { targetId: 'tg_wide', includeManifest: false });
    expect(wide.html).toContain('width:1259.843px');
    expect(wide.html).toContain('height:540px');

    image!.data.isVisible = false;
    const guide = manifest.tree.find((record) => record.data.name === 'After image');
    expect(guide).toBeDefined();
    guide!.data.role = 'guide';
    const filtered = await compileExportDom(manifest, { targetId: 'tg_source', includeManifest: false });
    expect(filtered.html).not.toContain('data-sm-source-spid="4"');
    expect(filtered.html).not.toContain('data-sm-source-spid="6"');
  });
});
