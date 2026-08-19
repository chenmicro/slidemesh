import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FileWorkspace, relativeWorkspacePath } from '../electron/workspace';

describe('Electron filesystem workspace adapter', () => {
  it('atomically persists the manifest and keeps resources under res', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'slidemesh-workspace-'));
    try {
      const workspace = new FileWorkspace(root);
      await workspace.writeTextAtomic('manifest.json', '{"ok":true}');
      await workspace.writeBinary('res/ppt/media/image.png', new Uint8Array([1, 2, 3]));

      expect(await workspace.readText('manifest.json')).toBe('{"ok":true}');
      expect(await workspace.readResource('ppt/media/image.png')).toEqual(new Uint8Array([1, 2, 3]));
      expect(await readFile(path.join(root, 'res/ppt/media/image.png'))).toEqual(Buffer.from([1, 2, 3]));
      expect(relativeWorkspacePath(root, path.join(root, 'exports', 'deck.pptx'))).toBe('exports/deck.pptx');
      await expect(workspace.readResource('../outside.bin')).rejects.toThrow(/Unsafe/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
