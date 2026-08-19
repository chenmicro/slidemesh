import { describe, expect, it } from 'vitest';
import type { WorkspaceIO } from '../src/core/workspace/document';
import { importPptxToWorkspace, openManifest, saveManifest, workspaceInternals } from '../src/core/workspace/document';
import { synthesizedPptx } from './fixtures/synthesized';

class MemoryWorkspace implements WorkspaceIO {
  readonly files = new Map<string, Uint8Array>();

  async readText(path: 'manifest.json'): Promise<string> {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`Missing ${path}`);
    return new TextDecoder().decode(bytes);
  }

  async writeTextAtomic(path: 'manifest.json', content: string): Promise<void> {
    this.files.set(path, new TextEncoder().encode(content));
  }

  async writeBinary(path: string, content: Uint8Array): Promise<void> {
    this.files.set(path, content);
  }
}

describe('workspace middleware', () => {
  it('writes untouched parts before the manifest and reopens the same model', async () => {
    const io = new MemoryWorkspace();
    const imported = await importPptxToWorkspace({
      io,
      data: synthesizedPptx(),
      fileName: 'synthesized.pptx',
      relPath: '../synthesized.pptx',
    });

    expect(io.files.has('manifest.json')).toBe(true);
    expect(io.files.has('res/ppt/slides/slide1.xml')).toBe(true);
    expect(io.files.has('res/ppt/media/image1.png')).toBe(true);
    expect(await openManifest(io)).toEqual(imported.manifest);

    imported.manifest.tree.find((record) => record.data.type === 'image')!.data.isVisible = false;
    await saveManifest(io, imported.manifest);
    expect((await openManifest(io)).tree.find((record) => record.data.type === 'image')?.data.isVisible).toBe(false);
  });

  it('rejects unsafe archive paths before writing into res', () => {
    expect(() => workspaceInternals.resourcePath('../outside.xml')).toThrow(/Unsafe/);
    expect(() => workspaceInternals.resourcePath('/absolute.xml')).toThrow(/Unsafe/);
  });
});
