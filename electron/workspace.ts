import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceIO } from '../src/core/workspace/document';

function posixPath(value: string): string {
  return value.replaceAll(path.sep, '/');
}

function safeRelative(value: string): void {
  if (!value || path.isAbsolute(value) || value.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error(`Unsafe workspace-relative path: ${value}`);
  }
}

/** Filesystem adapter used only by Electron main; the core sees WorkspaceIO. */
export class FileWorkspace implements WorkspaceIO {
  private workspaceRoot: string;

  constructor(root: string) {
    this.workspaceRoot = path.resolve(root);
  }

  get root(): string {
    return this.workspaceRoot;
  }

  setRoot(root: string): void {
    this.workspaceRoot = path.resolve(root);
  }

  private resolve(relativePath: string): string {
    const normalized = posixPath(relativePath);
    safeRelative(normalized);
    return path.join(this.workspaceRoot, ...normalized.split('/'));
  }

  async readText(pathName: 'manifest.json'): Promise<string> {
    return readFile(this.resolve(pathName), 'utf8');
  }

  async writeTextAtomic(pathName: 'manifest.json', content: string): Promise<void> {
    const destination = this.resolve(pathName);
    await mkdir(this.workspaceRoot, { recursive: true });
    const temporary = `${destination}.${process.pid}.tmp`;
    await writeFile(temporary, content, 'utf8');
    await rename(temporary, destination);
  }

  async writeBinary(relativePath: string, content: Uint8Array): Promise<void> {
    const destination = this.resolve(relativePath);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }

  async readResource(partPath: string): Promise<Uint8Array> {
    const bytes = await readFile(this.resolve(`res/${partPath}`));
    return new Uint8Array(bytes);
  }
}

export function relativeWorkspacePath(root: string, absolutePath: string): string {
  const relative = posixPath(path.relative(root, absolutePath));
  return relative || path.basename(absolutePath);
}
