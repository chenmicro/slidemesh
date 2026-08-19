import { apiError, type ErrorCode } from './errors';
import {
  childrenOf,
  reparentTree,
  setVisibilityTree,
  slideRootFor,
  TreeMutationError,
} from '../transformer/tree';
import { compactSiblings, keyBetween, needsCompaction, orderKeyAt } from '../model/order-key';
import { ManifestValidationError, assertValidManifest } from '../model/manifest-utils';
import type { ExportRecord, SlideMeshManifest, Style, TreeItemRecord } from '../model/manifest';
import {
  importPptxToWorkspace,
  openManifest,
  persistPptxToWorkspace,
  saveManifest,
  WorkspaceError,
  type WorkspaceIO,
} from '../workspace/document';
import type { PptxParseResult } from '../parser/pptx';
import type {
  ApiError,
  ApiRequest,
  ApiResponse,
  ApiSuccess,
  CoreEvent,
  JobEvent,
  Method,
  MethodData,
  Patch,
  PreflightWarning,
} from './types';

export interface SourceFile {
  data: Uint8Array;
  fileName: string;
  relPath?: string;
}

export interface ExportJobResult {
  exportedAt: string;
  outputPath: string;
  targetId: string;
  writer: string;
  writerVersion: string;
  fidelity?: ExportRecord['fidelity'];
}

export interface CoreBrokerDependencies {
  workspace: WorkspaceIO;
  readSource?: (path: string) => Promise<SourceFile>;
  ingestPptx?: (source: SourceFile) => Promise<PptxParseResult>;
  runExport?: (args: {
    manifest: SlideMeshManifest;
    outputPath: string;
    targetId: string;
    emit: (event: JobEvent) => void;
  }) => Promise<ExportJobResult>;
  makeId?: (prefix: 'nd' | 'st' | 'tg' | 'job') => string;
}

type EventListener = (event: CoreEvent) => void;

const MUTATING_METHODS: ReadonlySet<Method> = new Set([
  'presentation.save',
  'presentation.close',
  'tree.reparent',
  'tree.setVisibility',
  'tree.group',
  'tree.ungroup',
  'tree.setLayout',
  'style.create',
  'style.update',
  'style.assign',
  'target.create',
  'export.run',
]);

function emptyObject(): Record<string, never> {
  return {};
}

function errorCodeFor(error: unknown): ErrorCode {
  if (error instanceof TreeMutationError) {
    return error.invariant === 'NOT_FOUND' ? 'NOT_FOUND' : 'INVARIANT_VIOLATION';
  }
  if (error instanceof ManifestValidationError) return 'INVALID_PARAMS';
  if (error instanceof WorkspaceError) return 'IO_ERROR';
  if (error instanceof TypeError) return 'INVALID_PARAMS';
  return 'INTERNAL';
}

function asApiError(error: unknown): ApiError {
  if (isApiError(error)) return error;
  const code = errorCodeFor(error);
  if (error instanceof TreeMutationError) {
    return apiError(code, { message: error.message, details: { invariant: error.invariant } });
  }
  if (error instanceof ManifestValidationError) {
    return apiError(code, { message: error.message, details: { path: error.issues[0]?.path, issues: error.issues } });
  }
  if (error instanceof WorkspaceError) {
    return apiError(code, { message: error.message, details: error.path === undefined ? undefined : { path: error.path } });
  }
  return apiError(code, { message: error instanceof Error ? error.message : String(error) });
}

function sortedByOrder(records: readonly TreeItemRecord[]): TreeItemRecord[] {
  return [...records].sort((left, right) => {
    if (left.order < right.order) return -1;
    if (left.order > right.order) return 1;
    return left.index < right.index ? -1 : left.index > right.index ? 1 : 0;
  });
}

export class CoreBroker {
  private readonly listeners = new Set<EventListener>();
  private readonly dependencies: CoreBrokerDependencies;
  private manifest?: SlideMeshManifest;
  private revision = 0;
  private sequence = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dependencies: CoreBrokerDependencies) {
    this.dependencies = dependencies;
  }

  get rev(): number {
    return this.revision;
  }

  get snapshot(): SlideMeshManifest | undefined {
    return this.manifest;
  }

  on(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  invoke<M extends Method>(request: ApiRequest<M>): Promise<ApiResponse<M>> {
    const operation = this.queue.then(
      () => this.handle(request),
      () => this.handle(request),
    ) as Promise<ApiResponse<M>>;
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async handle<M extends Method>(request: ApiRequest<M>): Promise<ApiResponse<M>> {
    const started = Date.now();
    if (request.apiVersion !== 1) {
      return this.failure(request, apiError('UNSUPPORTED', { message: `API version ${request.apiVersion} is not supported` }));
    }
    if (MUTATING_METHODS.has(request.method) && request.meta.clientRev !== undefined && request.meta.clientRev !== this.revision) {
      return this.failure(request, apiError('STALE_REVISION', {
        message: `Manifest changed since rev ${request.meta.clientRev}.`,
        details: { clientRev: request.meta.clientRev, currentRev: this.revision },
      }));
    }

    try {
      let response: ApiSuccess<unknown>;
      switch (request.method) {
        case 'presentation.open':
          response = this.open(request as ApiRequest<'presentation.open'>);
          break;
        case 'presentation.save':
          response = await this.save(request as ApiRequest<'presentation.save'>);
          break;
        case 'presentation.close':
          response = this.close(request);
          break;
        case 'tree.list':
          response = this.list(request as ApiRequest<'tree.list'>);
          break;
        case 'tree.reparent':
          response = this.reparent(request as ApiRequest<'tree.reparent'>);
          break;
        case 'tree.setVisibility':
          response = this.setVisibility(request as ApiRequest<'tree.setVisibility'>);
          break;
        case 'tree.group':
          response = this.group(request as ApiRequest<'tree.group'>);
          break;
        case 'tree.ungroup':
          response = this.ungroup(request as ApiRequest<'tree.ungroup'>);
          break;
        case 'tree.setLayout':
          response = this.setLayout(request as ApiRequest<'tree.setLayout'>);
          break;
        case 'style.create':
          response = this.createStyle(request as ApiRequest<'style.create'>);
          break;
        case 'style.update':
          response = this.updateStyle(request as ApiRequest<'style.update'>);
          break;
        case 'style.assign':
          response = this.assignStyle(request as ApiRequest<'style.assign'>);
          break;
        case 'target.create':
          response = this.createTarget(request as ApiRequest<'target.create'>);
          break;
        case 'export.preflight':
          response = this.preflight(request as ApiRequest<'export.preflight'>);
          break;
        case 'export.run':
          response = this.export(request as ApiRequest<'export.run'>);
          break;
        default:
          return this.failure(request, apiError('UNSUPPORTED', { message: `Unknown method ${(request as ApiRequest).method}` }));
      }
      response.meta.durationMs = Date.now() - started;
      if (response.patch) {
        this.emit({ type: 'state.patch', patch: response.patch, origin: request.meta.origin });
      }
      return response as ApiResponse<M>;
    } catch (error) {
      return this.failure(request, asApiError(error), Date.now() - started);
    }
  }

  private success<T>(request: ApiRequest, data: T, patch?: Patch): ApiSuccess<T> {
    return {
      ok: true,
      apiVersion: 1,
      data,
      ...(patch === undefined ? {} : { patch }),
      meta: {
        requestId: request.meta.requestId,
        rev: this.revision,
        origin: request.meta.origin,
      },
    };
  }

  private failure<M extends Method>(request: ApiRequest<M>, error: ApiError, durationMs?: number): ApiResponse<M> {
    return {
      ok: false,
      apiVersion: 1,
      error,
      meta: {
        requestId: request.meta.requestId,
        rev: this.revision,
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(request.meta.origin === undefined ? {} : { origin: request.meta.origin }),
      },
    };
  }

  private requireManifest(): SlideMeshManifest {
    if (!this.manifest) throw new TreeMutationError('NOT_FOUND', 'No presentation is open');
    return this.manifest;
  }

  private id(prefix: 'nd' | 'st' | 'tg' | 'job'): string {
    if (this.dependencies.makeId) return this.dependencies.makeId(prefix);
    this.sequence += 1;
    return `${prefix}_${this.revision.toString(36)}_${this.sequence.toString(36)}`;
  }

  private treePatch(upsert: TreeItemRecord[], remove: string[] = []): Patch {
    return { rev: this.revision, tree: { upsert, remove } };
  }

  private stylePatch(upsert: Record<string, Style>, remove: string[] = []): Patch {
    return { rev: this.revision, styles: { upsert, remove } };
  }

  private targetPatch(upsert: SlideMeshManifest['targets'], remove: string[] = []): Patch {
    return { rev: this.revision, targets: { upsert, remove } };
  }

  private open(request: ApiRequest<'presentation.open'>): ApiSuccess<MethodData['presentation.open']> {
    const jobId = this.id('job');
    const params = request.params;
    this.emit({ type: 'job.progress', jobId, phase: 'queued', pct: 0 });
    void this.enqueueJob(jobId, async () => {
      const isManifest = params.path.toLowerCase().endsWith('manifest.json');
      if (isManifest) {
        this.manifest = await openManifest(this.dependencies.workspace);
      } else {
        if (!params.path.toLowerCase().endsWith('.pptx')) {
          throw apiError('UNSUPPORTED', { message: 'Only .pptx and manifest.json files can be opened' });
        }
        if (!this.dependencies.readSource) {
          throw apiError('IO_ERROR', { message: 'No source reader is configured for presentation.open' });
        }
        const source = await this.dependencies.readSource(params.path);
        if (this.dependencies.ingestPptx) {
          const parsed = await this.dependencies.ingestPptx(source);
          await persistPptxToWorkspace({ io: this.dependencies.workspace, parsed });
        } else {
          await importPptxToWorkspace({ io: this.dependencies.workspace, ...source });
        }
        this.manifest = await openManifest(this.dependencies.workspace);
      }
      this.revision = 0;
      return { manifest: this.manifest, rev: this.revision };
    });
    return this.success(request, { jobId });
  }

  private async enqueueJob(jobId: string, work: () => Promise<unknown>): Promise<void> {
    // Jobs return immediately but publish their terminal state through the event stream.
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        void work()
          .then((result) => this.emit({ type: 'job.done', jobId, result }))
          .catch((error) => this.emit({ type: 'job.failed', jobId, error: isApiError(error) ? error : asApiError(error) }))
          .finally(resolve);
      }, 0);
    });
  }

  private async save(request: ApiRequest<'presentation.save'>): Promise<ApiSuccess<MethodData['presentation.save']>> {
    const manifest = this.requireManifest();
    const changed: TreeItemRecord[] = [];
    const nextTree = [...manifest.tree];
    const groups = new Map<string, TreeItemRecord[]>();
    for (const record of nextTree) {
      if (record.parent === null) continue;
      const siblings = groups.get(record.parent) ?? [];
      siblings.push(record);
      groups.set(record.parent, siblings);
    }
    for (const siblings of groups.values()) {
      if (!needsCompaction(siblings)) continue;
      for (const update of compactSiblings(siblings)) {
        const index = nextTree.findIndex((record) => record.index === update.index);
        if (index < 0) continue;
        const next = { ...nextTree[index], order: update.order };
        nextTree[index] = next;
        changed.push(next);
      }
    }
    if (changed.length > 0) {
      this.manifest = { ...manifest, tree: nextTree };
      this.revision += 1;
    }
    await saveManifest(this.dependencies.workspace, this.requireManifest());
    return this.success(request, { rev: this.revision }, changed.length > 0 ? this.treePatch(changed) : undefined);
  }

  private close(request: ApiRequest): ApiSuccess<Record<string, never>> {
    this.manifest = undefined;
    this.revision = 0;
    return this.success(request, emptyObject());
  }

  private list(request: ApiRequest<'tree.list'>): ApiSuccess<MethodData['tree.list']> {
    const manifest = this.requireManifest();
    const slideId = request.params.slideId;
    const slide = slideId ? manifest.slides.find((candidate) => candidate.slideId === slideId) : undefined;
    if (slideId && !slide) throw new TreeMutationError('NOT_FOUND', `Slide ${slideId} was not found`);
    const tree = slide ? manifest.tree.filter((record) => slideRootFor(manifest.tree, record.index).index === slide.rootNodeId) : manifest.tree;
    return this.success(request, { tree, manifest: { slides: manifest.slides, styles: manifest.styles, targets: manifest.targets } });
  }

  private reparent(request: ApiRequest<'tree.reparent'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    const result = reparentTree(manifest.tree, request.params.nodeId, request.params.newParentId, request.params.before);
    this.manifest = { ...manifest, tree: result.tree };
    this.revision += 1;
    return this.success(request, emptyObject(), this.treePatch(result.changed));
  }

  private setVisibility(request: ApiRequest<'tree.setVisibility'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    const result = setVisibilityTree(manifest.tree, request.params.nodeId, request.params.isVisible, request.params.cascade);
    if (result.changed.length > 0) {
      this.manifest = { ...manifest, tree: result.tree };
      this.revision += 1;
    }
    return this.success(request, emptyObject(), result.changed.length > 0 ? this.treePatch(result.changed) : undefined);
  }

  private group(request: ApiRequest<'tree.group'>): ApiSuccess<MethodData['tree.group']> {
    const manifest = this.requireManifest();
    const ids = [...new Set(request.params.nodeIds)];
    if (ids.length === 0) throw new TreeMutationError('INVARIANT_VIOLATION', 'At least one node is required to group');
    const selected = ids.map((id) => {
      const record = manifest.tree.find((candidate) => candidate.index === id);
      if (!record) throw new TreeMutationError('NOT_FOUND', `Tree node ${id} was not found`);
      return record;
    });
    if (selected.some((record) => record.data.type === 'root' || record.parent === null)) {
      throw new TreeMutationError('INVARIANT_VIOLATION', 'Slide roots cannot be grouped');
    }
    const parent = selected[0].parent;
    if (!parent || selected.some((record) => record.parent !== parent)) {
      throw new TreeMutationError('INVARIANT_VIOLATION', 'Grouped nodes must share one parent');
    }
    if (selected.some((record) => selected.some((other) => record.index !== other.index && isAncestor(manifest.tree, record.index, other.index)))) {
      throw new TreeMutationError('INVARIANT_VIOLATION', 'A node and its descendant cannot be grouped together');
    }
    const ordered = sortedByOrder(selected);
    const siblings = childrenOf(manifest.tree, parent);
    const firstIndex = siblings.findIndex((record) => record.index === ordered[0].index);
    const previous = siblings[firstIndex - 1]?.order ?? null;
    const containerId = this.id('nd');
    const container: TreeItemRecord = {
      index: containerId,
      parent,
      order: keyBetween(previous, ordered[0].order),
      isFolder: true,
      canMove: true,
      data: {
        id: containerId,
        name: request.params.name ?? 'Group',
        type: 'container',
        isVisible: ordered.every((record) => record.data.isVisible),
        z: Math.min(...ordered.map((record) => record.data.z)),
        layout: { mode: 'absolute' },
      },
    };
    const selectedIds = new Set(ids);
    const nextTree = manifest.tree.map((record) => {
      const selectedIndex = ordered.findIndex((candidate) => candidate.index === record.index);
      return selectedIndex < 0 ? record : { ...record, parent: containerId, order: orderKeyAt(selectedIndex, ordered.length) };
    });
    nextTree.push(container);
    this.manifest = { ...manifest, tree: nextTree };
    this.revision += 1;
    return this.success(request, { containerId }, this.treePatch([container, ...nextTree.filter((record) => selectedIds.has(record.index))]));
  }

  private ungroup(request: ApiRequest<'tree.ungroup'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    const container = manifest.tree.find((record) => record.index === request.params.containerId);
    if (!container) throw new TreeMutationError('NOT_FOUND', `Tree node ${request.params.containerId} was not found`);
    if (container.data.type !== 'container' || container.parent === null) {
      throw new TreeMutationError('INVARIANT_VIOLATION', 'Only authored containers can be ungrouped');
    }
    const children = childrenOf(manifest.tree, container.index);
    const parentSiblings = childrenOf(manifest.tree, container.parent);
    const containerIndex = parentSiblings.findIndex((record) => record.index === container.index);
    let previous = parentSiblings[containerIndex - 1]?.order ?? null;
    const following = parentSiblings[containerIndex + 1]?.order ?? null;
    const changed: TreeItemRecord[] = [];
    const childUpdates = new Map<string, TreeItemRecord>();
    for (const child of children) {
      const order = keyBetween(previous, following);
      const next = { ...child, parent: container.parent, order };
      childUpdates.set(child.index, next);
      changed.push(next);
      previous = order;
    }
    const nextTree = manifest.tree.filter((record) => record.index !== container.index).map((record) => childUpdates.get(record.index) ?? record);
    this.manifest = { ...manifest, tree: nextTree };
    this.revision += 1;
    return this.success(request, emptyObject(), this.treePatch(changed, [container.index]));
  }

  private setLayout(request: ApiRequest<'tree.setLayout'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    const record = manifest.tree.find((candidate) => candidate.index === request.params.nodeId);
    if (!record) throw new TreeMutationError('NOT_FOUND', `Tree node ${request.params.nodeId} was not found`);
    if (request.params.targetId !== undefined && !manifest.targets[request.params.targetId]) {
      throw new TreeMutationError('NOT_FOUND', `Target ${request.params.targetId} was not found`);
    }
    const data = request.params.targetId
      ? { ...record.data, overrides: { ...(record.data.overrides ?? {}), [request.params.targetId]: { ...(record.data.overrides?.[request.params.targetId] ?? {}), ...request.params.layout } } }
      : { ...record.data, layout: { ...record.data.layout, ...request.params.layout } };
    const changed = { ...record, data };
    this.manifest = { ...manifest, tree: manifest.tree.map((candidate) => candidate.index === changed.index ? changed : candidate) };
    this.revision += 1;
    return this.success(request, emptyObject(), this.treePatch([changed]));
  }

  private createStyle(request: ApiRequest<'style.create'>): ApiSuccess<MethodData['style.create']> {
    const manifest = this.requireManifest();
    const styleId = this.id('st');
    const style: Style = { name: request.params.name, ...(request.params.props ?? {}) };
    this.manifest = { ...manifest, styles: { ...manifest.styles, [styleId]: style } };
    this.revision += 1;
    return this.success(request, { styleId }, this.stylePatch({ [styleId]: style }));
  }

  private updateStyle(request: ApiRequest<'style.update'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    const previous = manifest.styles[request.params.styleId];
    if (!previous) throw new TreeMutationError('NOT_FOUND', `Style ${request.params.styleId} was not found`);
    const style = { ...previous, ...request.params.props };
    this.manifest = { ...manifest, styles: { ...manifest.styles, [request.params.styleId]: style } };
    this.revision += 1;
    return this.success(request, emptyObject(), this.stylePatch({ [request.params.styleId]: style }));
  }

  private assignStyle(request: ApiRequest<'style.assign'>): ApiSuccess<Record<string, never>> {
    const manifest = this.requireManifest();
    if (request.params.styleId !== undefined && !manifest.styles[request.params.styleId]) {
      throw new TreeMutationError('NOT_FOUND', `Style ${request.params.styleId} was not found`);
    }
    const ids = new Set(request.params.nodeIds);
    const changed = manifest.tree.filter((record) => ids.has(record.index)).map((record) => ({ ...record, data: { ...record.data, ...(request.params.styleId === undefined ? { styleRef: undefined } : { styleRef: request.params.styleId }) } }));
    if (changed.length !== ids.size) throw new TreeMutationError('NOT_FOUND', 'One or more style assignment nodes were not found');
    this.manifest = { ...manifest, tree: manifest.tree.map((record) => ids.has(record.index) ? changed.find((candidate) => candidate.index === record.index)! : record) };
    this.revision += 1;
    return this.success(request, emptyObject(), this.treePatch(changed));
  }

  private createTarget(request: ApiRequest<'target.create'>): ApiSuccess<MethodData['target.create']> {
    const manifest = this.requireManifest();
    if (!Number.isFinite(request.params.cx) || request.params.cx <= 0 || !Number.isFinite(request.params.cy) || request.params.cy <= 0) {
      throw new TypeError('Target dimensions must be positive finite EMU values');
    }
    const targetId = this.id('tg');
    const target = { label: request.params.label, cx: request.params.cx, cy: request.params.cy };
    this.manifest = { ...manifest, targets: { ...manifest.targets, [targetId]: target } };
    this.revision += 1;
    return this.success(request, { targetId }, this.targetPatch({ [targetId]: target }));
  }

  private preflight(request: ApiRequest<'export.preflight'>): ApiSuccess<MethodData['export.preflight']> {
    const manifest = this.requireManifest();
    const targetId = request.params.targetId ?? Object.keys(manifest.targets)[0];
    if (targetId && !manifest.targets[targetId]) throw new TreeMutationError('NOT_FOUND', `Target ${targetId} was not found`);
    const warnings: PreflightWarning[] = manifest.unmodeled
      .filter((record) => record.severity === 'contentLoss' || record.severity === 'blocking')
      .map((record) => ({ kind: record.kind, severity: record.severity, message: record.reason, partPath: record.partPath, ...(record.slideId === undefined ? {} : { slideId: record.slideId }), ...(record.spid === undefined ? {} : { spid: record.spid }) }));
    return this.success(request, { warnings });
  }

  private export(request: ApiRequest<'export.run'>): ApiSuccess<MethodData['export.run']> {
    const manifest = this.requireManifest();
    const targetId = request.params.targetId ?? Object.keys(manifest.targets)[0];
    if (!targetId || !manifest.targets[targetId]) throw new TreeMutationError('NOT_FOUND', `Target ${targetId ?? '(default)'} was not found`);
    if (!this.dependencies.runExport) throw apiError('UNSUPPORTED', { message: 'No export renderer is configured' });
    const jobId = this.id('job');
    void this.enqueueJob(jobId, async () => {
      try {
        const result = await this.dependencies.runExport!({ manifest: this.requireManifest(), outputPath: request.params.outputPath, targetId, emit: (event) => this.emit({ ...event, jobId }) });
        const next = { ...this.requireManifest(), lastExport: { ...result, outputPath: result.outputPath } };
        assertValidManifest(next);
        this.manifest = next;
        this.revision += 1;
        return { rev: this.revision };
      } catch (error) {
        if (isApiError(error)) throw error;
        throw apiError('EXPORT_FAILED', { message: error instanceof Error ? error.message : String(error), details: { stage: 'render' } });
      }
    });
    return this.success(request, { jobId });
  }

  private emit(event: CoreEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

function isAncestor(tree: readonly TreeItemRecord[], ancestor: string, nodeId: string): boolean {
  let current = tree.find((record) => record.index === nodeId);
  const seen = new Set<string>();
  while (current?.parent) {
    if (seen.has(current.index)) return false;
    seen.add(current.index);
    if (current.parent === ancestor) return true;
    current = tree.find((record) => record.index === current?.parent);
  }
  return false;
}

function isApiError(value: unknown): value is ApiError {
  return Boolean(value && typeof value === 'object' && 'code' in value && 'retryable' in value);
}
