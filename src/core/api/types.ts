import type {
  LayoutSpec,
  SlideMeshManifest,
  Style,
  TreeItemRecord,
} from '../model/manifest';

export const API_VERSION = 1 as const;
export type ApiVersion = typeof API_VERSION;
export type ApiOrigin = 'ui' | 'mcp' | 'cli';

export type Method =
  | 'presentation.open'
  | 'presentation.save'
  | 'presentation.close'
  | 'tree.list'
  | 'tree.reparent'
  | 'tree.setVisibility'
  | 'tree.group'
  | 'tree.ungroup'
  | 'tree.setLayout'
  | 'style.create'
  | 'style.update'
  | 'style.assign'
  | 'target.create'
  | 'export.preflight'
  | 'export.run';

export type LatencyClass = 'immediate' | 'prompt' | 'deferred';

export interface RequestMeta {
  requestId: string;
  workspaceId: string;
  clientRev?: number;
  origin?: ApiOrigin;
}

export interface ApiRequest<M extends Method = Method> {
  apiVersion: ApiVersion;
  method: M;
  params: MethodParams[M];
  meta: RequestMeta;
}

export interface TreeReparentParams {
  nodeId: string;
  newParentId: string;
  before?: string;
}

export interface TreeVisibilityParams {
  nodeId: string;
  isVisible: boolean;
  cascade?: boolean;
}

export interface TreeGroupParams {
  nodeIds: string[];
  name?: string;
}

export interface TreeUngroupParams {
  containerId: string;
}

export interface TreeLayoutParams {
  nodeId: string;
  layout: Partial<LayoutSpec>;
  targetId?: string;
}

export interface StyleCreateParams {
  name: string;
  props?: Partial<Style>;
}

export interface StyleUpdateParams {
  styleId: string;
  props: Partial<Style>;
}

export interface StyleAssignParams {
  nodeIds: string[];
  styleId?: string;
}

export interface TargetCreateParams {
  label: string;
  cx: number;
  cy: number;
}

export interface MethodParams {
  'presentation.open': { path: string; workspacePath?: string };
  'presentation.save': Record<string, never>;
  'presentation.close': Record<string, never>;
  'tree.list': { slideId?: string };
  'tree.reparent': TreeReparentParams;
  'tree.setVisibility': TreeVisibilityParams;
  'tree.group': TreeGroupParams;
  'tree.ungroup': TreeUngroupParams;
  'tree.setLayout': TreeLayoutParams;
  'style.create': StyleCreateParams;
  'style.update': StyleUpdateParams;
  'style.assign': StyleAssignParams;
  'target.create': TargetCreateParams;
  'export.preflight': { targetId?: string };
  'export.run': { outputPath: string; targetId?: string };
}

export interface MethodData {
  'presentation.open': { jobId: string };
  'presentation.save': { rev: number };
  'presentation.close': Record<string, never>;
  'tree.list': { tree: TreeItemRecord[]; manifest: Pick<SlideMeshManifest, 'slides' | 'styles' | 'targets'> };
  'tree.reparent': Record<string, never>;
  'tree.setVisibility': Record<string, never>;
  'tree.group': { containerId: string };
  'tree.ungroup': Record<string, never>;
  'tree.setLayout': Record<string, never>;
  'style.create': { styleId: string };
  'style.update': Record<string, never>;
  'style.assign': Record<string, never>;
  'target.create': { targetId: string };
  'export.preflight': { warnings: PreflightWarning[] };
  'export.run': { jobId: string };
}

export type PatchRecord = {
  tree?: { upsert: TreeItemRecord[]; remove: string[] };
  styles?: { upsert: Record<string, Style>; remove: string[] };
  unmodeled?: { upsert: SlideMeshManifest['unmodeled']; remove: string[] };
  targets?: { upsert: SlideMeshManifest['targets']; remove: string[] };
};

export interface Patch {
  rev: number;
  tree?: PatchRecord['tree'];
  styles?: PatchRecord['styles'];
  unmodeled?: PatchRecord['unmodeled'];
  targets?: PatchRecord['targets'];
}

export interface ResponseMeta {
  requestId: string;
  rev: number;
  durationMs?: number;
  origin?: ApiOrigin;
  deprecated?: string;
}

export interface ApiSuccess<T> {
  ok: true;
  apiVersion: ApiVersion;
  data: T;
  patch?: Patch;
  meta: ResponseMeta;
}

export interface ApiFailure {
  ok: false;
  apiVersion: ApiVersion;
  error: ApiError;
  meta: Omit<ResponseMeta, 'durationMs' | 'origin' | 'deprecated'> & Partial<Pick<ResponseMeta, 'durationMs' | 'origin'>>;
}

export interface ApiError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  retryable: boolean;
}

export type ApiResponse<M extends Method = Method> =
  | ApiSuccess<MethodData[M]>
  | ApiFailure;

export interface PreflightWarning {
  kind: string;
  severity: 'cosmetic' | 'contentLoss' | 'blocking';
  message: string;
  partPath: string;
  slideId?: string;
  spid?: number;
}

export type JobPhase = string;

export interface JobProgressEvent {
  type: 'job.progress';
  jobId: string;
  phase: JobPhase;
  pct: number;
}

export interface JobDoneEvent<T = unknown> {
  type: 'job.done';
  jobId: string;
  result: T;
}

export interface JobFailedEvent {
  type: 'job.failed';
  jobId: string;
  error: ApiError;
}

export type JobEvent = JobProgressEvent | JobDoneEvent | JobFailedEvent;

/** State changes are broadcast independently of the response that triggered them. */
export interface StatePatchEvent {
  type: 'state.patch';
  patch: Patch;
  origin?: ApiOrigin;
}

export type CoreEvent = JobEvent | StatePatchEvent;

export const METHOD_LATENCY: Record<Method, LatencyClass> = {
  'presentation.open': 'deferred',
  'presentation.save': 'prompt',
  'presentation.close': 'immediate',
  'tree.list': 'immediate',
  'tree.reparent': 'immediate',
  'tree.setVisibility': 'immediate',
  'tree.group': 'immediate',
  'tree.ungroup': 'immediate',
  'tree.setLayout': 'immediate',
  'style.create': 'immediate',
  'style.update': 'immediate',
  'style.assign': 'immediate',
  'target.create': 'immediate',
  'export.preflight': 'prompt',
  'export.run': 'deferred',
};
