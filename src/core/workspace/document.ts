import { ingestPptx, type PptxIngestOptions, type PptxParseResult } from '../parser/pptx';
import {
  assertValidManifest,
  parseManifest,
  serializeManifestJson,
} from '../model/manifest-utils';
import type { SlideMeshManifest } from '../model/manifest';

/**
 * Workspace-relative storage. The adapter decides whether these names map to
 * Node's filesystem, an in-memory test store, or a future browser bridge.
 */
export interface WorkspaceIO {
  readText(path: 'manifest.json'): Promise<string>;
  writeTextAtomic(path: 'manifest.json', content: string): Promise<void>;
  writeBinary(path: string, content: Uint8Array): Promise<void>;
}

export interface WorkspaceImportOptions extends PptxIngestOptions {
  io: WorkspaceIO;
}

export interface PersistedPptxOptions {
  io: WorkspaceIO;
  parsed: PptxParseResult;
}

export class WorkspaceError extends Error {
  readonly path?: string;

  constructor(message: string, path?: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WorkspaceError';
    this.path = path;
  }
}

function resourcePath(partPath: string): string {
  if (!partPath || partPath.startsWith('/') || partPath.startsWith('\\') || partPath.split('/').some((segment) => segment === '..' || segment === '.')) {
    throw new WorkspaceError(`Unsafe archive-relative part path: ${partPath}`, partPath);
  }
  return `res/${partPath}`;
}

/** Import a deck into `manifest.json` plus untouched `res/` parts. */
export async function importPptxToWorkspace(options: WorkspaceImportOptions): Promise<{ manifest: SlideMeshManifest; parsed: PptxParseResult }> {
  let parsed: PptxParseResult;
  try {
    parsed = await ingestPptx(options);
  } catch (error) {
    throw new WorkspaceError(`PPTX ingest failed: ${String(error)}`, undefined, { cause: error });
  }
  return persistPptxToWorkspace({ io: options.io, parsed });
}

/** Persist an already-parsed archive. This is the main-process half of worker ingest. */
export async function persistPptxToWorkspace(options: PersistedPptxOptions): Promise<{ manifest: SlideMeshManifest; parsed: PptxParseResult }> {
  const { parsed } = options;
  assertValidManifest(parsed.manifest);

  try {
    for (const [partPath, bytes] of Object.entries(parsed.files)) {
      await options.io.writeBinary(resourcePath(partPath), bytes);
    }
    await options.io.writeTextAtomic('manifest.json', serializeManifestJson(parsed.manifest));
  } catch (error) {
    throw new WorkspaceError(`Unable to write imported workspace: ${String(error)}`, undefined, { cause: error });
  }
  return { manifest: parsed.manifest, parsed };
}

/** Reopen the durable descriptor; source parts remain in the workspace's `res/`. */
export async function openManifest(io: WorkspaceIO): Promise<SlideMeshManifest> {
  try {
    const manifest = parseManifest(await io.readText('manifest.json'));
    assertValidManifest(manifest);
    return manifest;
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new WorkspaceError(`Unable to open manifest.json: ${String(error)}`, 'manifest.json', { cause: error });
  }
}

/** Atomically persist a validated live manifest without serializing computed state. */
export async function saveManifest(io: WorkspaceIO, manifest: SlideMeshManifest): Promise<SlideMeshManifest> {
  assertValidManifest(manifest);
  try {
    await io.writeTextAtomic('manifest.json', serializeManifestJson(manifest));
  } catch (error) {
    throw new WorkspaceError(`Unable to save manifest.json: ${String(error)}`, 'manifest.json', { cause: error });
  }
  return manifest;
}

export const workspaceInternals = { resourcePath };
