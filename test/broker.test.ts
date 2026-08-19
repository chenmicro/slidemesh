import { describe, expect, it } from 'vitest';
import { CoreBroker, type SourceFile } from '../src/core/api/broker';
import type { CoreEvent, Method, MethodParams, ApiRequest } from '../src/core/api/types';
import { ingestPptx as parsePptx } from '../src/core/parser/pptx';
import type { WorkspaceIO } from '../src/core/workspace/document';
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

function request<M extends Method>(
  method: M,
  params: MethodParams[M],
  clientRev?: number,
): ApiRequest<M> {
  return {
    apiVersion: 1,
    method,
    params,
    meta: {
      requestId: `req_${method.replaceAll('.', '_')}`,
      workspaceId: 'ws_test',
      origin: 'ui',
      ...(clientRev === undefined ? {} : { clientRev }),
    },
  };
}

function waitForEvent(events: CoreEvent[], predicate: (event: CoreEvent) => boolean): Promise<CoreEvent> {
  const existing = events.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const event = events.find(predicate);
      if (!event) return;
      clearInterval(timer);
      resolve(event);
    }, 1);
  });
}

describe('core API broker', () => {
  it('opens, mutates, broadcasts patches, persists, reopens, and records export jobs', async () => {
    const workspace = new MemoryWorkspace();
    const source: SourceFile = { data: synthesizedPptx(), fileName: 'synthesized.pptx' };
    const exportCalls: string[] = [];
    const ingestCalls: string[] = [];
    let idSequence = 0;
    const broker = new CoreBroker({
      workspace,
      readSource: async () => source,
      ingestPptx: async (received) => {
        ingestCalls.push(received.fileName);
        return parsePptx(received);
      },
      runExport: async ({ targetId, outputPath, emit }) => {
        exportCalls.push(outputPath);
        emit({ type: 'job.progress', phase: 'rendering', pct: 50 });
        return {
          exportedAt: '2026-08-19T00:00:00.000Z',
          outputPath: 'exports/synthesized.pptx',
          targetId,
          writer: 'test-writer',
          writerVersion: '1.0.0',
          fidelity: {
            shapesIn: 4,
            shapesOut: 4,
            maxPositionDriftEmu: 0,
            textMismatches: 0,
            droppedSpids: [],
          },
        };
      },
      makeId: (prefix) => `${prefix}_test_${++idSequence}`,
    });
    const events: CoreEvent[] = [];
    broker.on((event) => events.push(event));

    const opened = await broker.invoke(request('presentation.open', { path: 'synthesized.pptx' }));
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const openJobId = opened.data.jobId;
    const openDone = await waitForEvent(events, (event) => event.type === 'job.done' && event.jobId === openJobId);
    expect(openDone.type).toBe('job.done');
    expect(ingestCalls).toEqual(['synthesized.pptx']);
    expect(broker.snapshot?.source.fileName).toBe('synthesized.pptx');
    expect(broker.rev).toBe(0);

    const image = broker.snapshot?.tree.find((record) => record.data.type === 'image');
    expect(image).toBeDefined();
    const hidden = await broker.invoke(request('tree.setVisibility', {
      nodeId: image!.index,
      isVisible: false,
    }, 0));
    expect(hidden.ok).toBe(true);
    expect(hidden.meta.rev).toBe(1);
    if (!hidden.ok) return;
    expect(hidden.patch?.tree?.upsert[0]?.data.isVisible).toBe(false);
    expect(events.some((event) => event.type === 'state.patch' && event.patch.rev === 1)).toBe(true);

    const stale = await broker.invoke(request('tree.setVisibility', {
      nodeId: image!.index,
      isVisible: true,
    }, 0));
    expect(stale.ok).toBe(false);
    if (stale.ok) return;
    expect(stale.error.code).toBe('STALE_REVISION');
    expect(stale.meta.rev).toBe(1);

    const saved = await broker.invoke(request('presentation.save', {}, 1));
    expect(saved.ok).toBe(true);
    expect(workspace.files.has('manifest.json')).toBe(true);

    const targetId = Object.keys(broker.snapshot?.targets ?? {})[0];
    const revisionBeforeExport = broker.rev;
    const exported = await broker.invoke(request('export.run', {
      outputPath: '/tmp/synthesized.pptx',
      targetId,
    }, broker.rev));
    expect(exported.ok).toBe(true);
    if (!exported.ok) return;
    const exportJobId = exported.data.jobId;
    const progress = await waitForEvent(events, (event) => event.type === 'job.progress' && event.jobId === exportJobId);
    expect(progress.type).toBe('job.progress');
    const exportDone = await waitForEvent(events, (event) => event.type === 'job.done' && event.jobId === exportJobId);
    expect(exportDone.type).toBe('job.done');
    expect(exportCalls).toEqual(['/tmp/synthesized.pptx']);
    expect(broker.snapshot?.lastExport?.outputPath).toBe('exports/synthesized.pptx');
    expect(broker.rev).toBe(revisionBeforeExport + 1);

    const closed = await broker.invoke(request('presentation.close', {}, broker.rev));
    expect(closed.ok).toBe(true);
    expect(broker.snapshot).toBeUndefined();

    const reopened = await broker.invoke(request('presentation.open', { path: 'manifest.json' }));
    expect(reopened.ok).toBe(true);
    if (!reopened.ok) return;
    await waitForEvent(events, (event) => event.type === 'job.done' && event.jobId === reopened.data.jobId);
    expect(broker.snapshot?.tree.find((record) => record.index === image!.index)?.data.isVisible).toBe(false);
  });

  it('returns actionable envelope errors for missing state and unsupported input', async () => {
    const broker = new CoreBroker({
      workspace: new MemoryWorkspace(),
      readSource: async () => ({ data: synthesizedPptx(), fileName: 'synthesized.pptx' }),
    });

    const missing = await broker.invoke(request('tree.list', {}));
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error.code).toBe('NOT_FOUND');
      expect(missing.error.retryable).toBe(false);
    }

    const unsupported = await broker.invoke(request('presentation.open', { path: 'slides.ppt' }));
    expect(unsupported.ok).toBe(true);
    if (!unsupported.ok) return;
    const event = await new Promise<CoreEvent>((resolve) => {
      const unsubscribe = broker.on((candidate) => {
        if (candidate.type === 'job.failed' && candidate.jobId === unsupported.data.jobId) {
          unsubscribe();
          resolve(candidate);
        }
      });
    });
    expect(event.type).toBe('job.failed');
    if (event.type === 'job.failed') expect(event.error.code).toBe('UNSUPPORTED');
  });

  it('maps renderer failures to EXPORT_FAILED job errors', async () => {
    const broker = new CoreBroker({
      workspace: new MemoryWorkspace(),
      readSource: async () => ({ data: synthesizedPptx(), fileName: 'synthesized.pptx' }),
      runExport: async () => { throw new Error('renderer unavailable'); },
    });
    const events: CoreEvent[] = [];
    broker.on((event) => events.push(event));

    const opened = await broker.invoke(request('presentation.open', { path: 'synthesized.pptx' }));
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    await waitForEvent(events, (event) => event.type === 'job.done' && event.jobId === opened.data.jobId);
    const targetId = Object.keys(broker.snapshot?.targets ?? {})[0];
    const started = await broker.invoke(request('export.run', { outputPath: 'exports/out.pptx', targetId }, broker.rev));
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const failed = await waitForEvent(events, (event) => event.type === 'job.failed' && event.jobId === started.data.jobId);
    expect(failed.type).toBe('job.failed');
    if (failed.type === 'job.failed') expect(failed.error.code).toBe('EXPORT_FAILED');
  });
});
