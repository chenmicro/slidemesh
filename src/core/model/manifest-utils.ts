import type {
  ExportRecord,
  Ext,
  LayoutSpec,
  PartRecord,
  ShapeNodeData,
  SlideMeshManifest,
  SlideRecord,
  SourceRef,
  Style,
  TreeItemRecord,
  UnmodeledRecord,
} from './manifest';

export interface ManifestIssue {
  path: string;
  message: string;
}

export class ManifestValidationError extends Error {
  readonly issues: ManifestIssue[];

  constructor(issues: ManifestIssue[]) {
    super(`Manifest validation failed: ${issues.map((issue) => `${issue.path} ${issue.message}`).join('; ')}`);
    this.name = 'ManifestValidationError';
    this.issues = issues;
  }
}

type JsonObject = Record<string, unknown>;

function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function hasAbsolutePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(value) || /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value);
}

function checkRelativePath(issues: ManifestIssue[], path: string, value: unknown, archivePath: boolean): void {
  if (typeof value !== 'string' || value.length === 0) {
    issues.push({ path, message: 'must be a non-empty relative path' });
    return;
  }
  if (hasAbsolutePath(value)) {
    issues.push({ path, message: 'must not be absolute' });
  }
  if (value.includes('\\')) {
    issues.push({ path, message: 'must use forward slashes' });
  }
  if (archivePath && value.split('/').some((segment) => segment === '..' || segment === '.')) {
    issues.push({ path, message: 'must not contain dot path segments' });
  }
}

function checkRequiredString(issues: ManifestIssue[], path: string, value: unknown): void {
  if (typeof value !== 'string' || value.length === 0) {
    issues.push({ path, message: 'must be a non-empty string' });
  }
}

function checkBounds(issues: ManifestIssue[], path: string, value: unknown): void {
  if (!isRecord(value)) {
    issues.push({ path, message: 'must be an object' });
    return;
  }
  for (const key of ['x', 'y', 'width', 'height']) {
    if (!isFiniteNumber(value[key])) {
      issues.push({ path: `${path}.${key}`, message: 'must be a finite number' });
    }
  }
}

function checkSource(issues: ManifestIssue[], path: string, value: unknown, partPaths: Set<string>): void {
  if (!isRecord(value)) {
    issues.push({ path, message: 'must be an object' });
    return;
  }
  checkRelativePath(issues, `${path}.partPath`, value.partPath, true);
  if (typeof value.partPath === 'string' && !partPaths.has(value.partPath)) {
    issues.push({ path: `${path}.partPath`, message: 'must reference a known part' });
  }
  if (!Number.isInteger(value.spid) || (value.spid as number) < 0) {
    issues.push({ path: `${path}.spid`, message: 'must be a non-negative integer' });
  }
  checkRequiredString(issues, `${path}.xpath`, value.xpath);
  checkBounds(issues, `${path}.bounds`, value.bounds);
  if (!isFiniteNumber(value.z)) {
    issues.push({ path: `${path}.z`, message: 'must be a finite number' });
  }
}

function checkLayout(issues: ManifestIssue[], path: string, value: unknown, requireMode = true): void {
  if (!isRecord(value)) {
    issues.push({ path, message: 'must be an object' });
    return;
  }
  if (requireMode && value.mode !== 'absolute' && value.mode !== 'flow') {
    issues.push({ path: `${path}.mode`, message: 'must be absolute or flow' });
  }
  if (!requireMode && value.mode !== undefined && value.mode !== 'absolute' && value.mode !== 'flow') {
    issues.push({ path: `${path}.mode`, message: 'must be absolute or flow when present' });
  }
}

function checkNode(issues: ManifestIssue[], path: string, value: unknown, partPaths: Set<string>, styleIds: Set<string>, targetIds: Set<string>): void {
  if (!isRecord(value)) {
    issues.push({ path, message: 'must be an object' });
    return;
  }
  checkRequiredString(issues, `${path}.id`, value.id);
  checkRequiredString(issues, `${path}.name`, value.name);
  checkRequiredString(issues, `${path}.type`, value.type);
  if (typeof value.isVisible !== 'boolean') {
    issues.push({ path: `${path}.isVisible`, message: 'must be boolean' });
  }
  if (!isFiniteNumber(value.z)) {
    issues.push({ path: `${path}.z`, message: 'must be a finite number' });
  }
  checkLayout(issues, `${path}.layout`, value.layout);
  if (value.source !== undefined) {
    checkSource(issues, `${path}.source`, value.source, partPaths);
  }
  if (value.styleRef !== undefined) {
    if (typeof value.styleRef !== 'string' || !styleIds.has(value.styleRef)) {
      issues.push({ path: `${path}.styleRef`, message: 'must reference a known style' });
    }
  }
  if (value.text !== undefined && typeof value.text !== 'string') {
    issues.push({ path: `${path}.text`, message: 'must be a string when present' });
  }
  if (value.image !== undefined) {
    if (!isRecord(value.image)) {
      issues.push({ path: `${path}.image`, message: 'must be an object' });
    } else {
      checkRelativePath(issues, `${path}.image.partPath`, value.image.partPath, true);
      if (typeof value.image.partPath === 'string' && !partPaths.has(value.image.partPath)) {
        issues.push({ path: `${path}.image.partPath`, message: 'must reference a known part' });
      }
    }
  }
  if (value.overrides !== undefined) {
    if (!isRecord(value.overrides)) {
      issues.push({ path: `${path}.overrides`, message: 'must be an object keyed by target id' });
    } else {
      for (const targetId of Object.keys(value.overrides)) {
        if (!targetIds.has(targetId)) {
          issues.push({ path: `${path}.overrides.${targetId}`, message: 'must reference a known target' });
        }
        checkLayout(issues, `${path}.overrides.${targetId}`, value.overrides[targetId], false);
      }
    }
  }
}

/** Validate persisted data and tree invariants before it enters the live model. */
export function validateManifest(value: unknown): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  if (!isRecord(value)) {
    return [{ path: '$', message: 'must be an object' }];
  }

  if (value.schemaVersion !== 1) {
    issues.push({ path: '$.schemaVersion', message: 'must be 1' });
  }

  const source = value.source;
  if (!isRecord(source)) {
    issues.push({ path: '$.source', message: 'must be an object' });
  } else {
    checkRequiredString(issues, '$.source.fileName', source.fileName);
    checkRequiredString(issues, '$.source.sha256', source.sha256);
    if (!isFiniteNumber(source.byteLength) || source.byteLength < 0) {
      issues.push({ path: '$.source.byteLength', message: 'must be a non-negative finite number' });
    }
    checkRequiredString(issues, '$.source.importedAt', source.importedAt);
    if (source.relPath !== undefined) {
      checkRelativePath(issues, '$.source.relPath', source.relPath, false);
    }
    if (!isRecord(source.slideSize) || !isFiniteNumber(source.slideSize.cx) || !isFiniteNumber(source.slideSize.cy)) {
      issues.push({ path: '$.source.slideSize', message: 'must contain finite cx and cy EMU values' });
    }
  }

  const partPaths = new Set<string>();
  if (!Array.isArray(value.parts)) {
    issues.push({ path: '$.parts', message: 'must be an array' });
  } else {
    value.parts.forEach((part, index) => {
      const path = `$.parts[${index}]`;
      if (!isRecord(part)) {
        issues.push({ path, message: 'must be an object' });
        return;
      }
      checkRelativePath(issues, `${path}.path`, part.path, true);
      if (typeof part.path === 'string') {
        if (partPaths.has(part.path)) {
          issues.push({ path: `${path}.path`, message: 'must be unique' });
        }
        partPaths.add(part.path);
      }
      checkRequiredString(issues, `${path}.contentType`, part.contentType);
      checkRequiredString(issues, `${path}.sha256`, part.sha256);
      if (!isFiniteNumber(part.byteLength) || part.byteLength < 0) {
        issues.push({ path: `${path}.byteLength`, message: 'must be a non-negative finite number' });
      }
      if (!['modeled', 'referenced', 'passthrough', 'unmodeled'].includes(String(part.role))) {
        issues.push({ path: `${path}.role`, message: 'must be a valid part role' });
      }
    });
  }

  const styleIds = new Set<string>();
  if (!isRecord(value.styles)) {
    issues.push({ path: '$.styles', message: 'must be an object keyed by style id' });
  } else {
    for (const [styleId, style] of Object.entries(value.styles)) {
      styleIds.add(styleId);
      if (!isRecord(style)) {
        issues.push({ path: `$.styles.${styleId}`, message: 'must be an object' });
      } else {
        checkRequiredString(issues, `$.styles.${styleId}.name`, style.name);
      }
    }
  }

  const targetIds = new Set<string>();
  if (!isRecord(value.targets)) {
    issues.push({ path: '$.targets', message: 'must be an object keyed by target id' });
  } else {
    for (const [targetId, target] of Object.entries(value.targets)) {
      targetIds.add(targetId);
      if (!isRecord(target)) {
        issues.push({ path: `$.targets.${targetId}`, message: 'must be an object' });
      } else {
        checkRequiredString(issues, `$.targets.${targetId}.label`, target.label);
        if (!isFiniteNumber(target.cx) || target.cx <= 0) {
          issues.push({ path: `$.targets.${targetId}.cx`, message: 'must be a positive finite number' });
        }
        if (!isFiniteNumber(target.cy) || target.cy <= 0) {
          issues.push({ path: `$.targets.${targetId}.cy`, message: 'must be a positive finite number' });
        }
      }
    }
  }

  const nodes = new Map<string, JsonObject>();
  if (!Array.isArray(value.tree)) {
    issues.push({ path: '$.tree', message: 'must be an array' });
  } else {
    value.tree.forEach((record, index) => {
      const path = `$.tree[${index}]`;
      if (!isRecord(record)) {
        issues.push({ path, message: 'must be an object' });
        return;
      }
      const id = record.index;
      if (typeof id !== 'string' || id.length === 0) {
        issues.push({ path: `${path}.index`, message: 'must be a non-empty string' });
      } else if (nodes.has(id)) {
        issues.push({ path: `${path}.index`, message: 'must be unique' });
      } else {
        nodes.set(id, record);
      }
      if (record.parent !== null && typeof record.parent !== 'string') {
        issues.push({ path: `${path}.parent`, message: 'must be a node id or null' });
      }
      checkRequiredString(issues, `${path}.order`, record.order);
      if (typeof record.isFolder !== 'boolean' || typeof record.canMove !== 'boolean') {
        issues.push({ path, message: 'isFolder and canMove must be boolean' });
      }
      checkNode(issues, `${path}.data`, record.data, partPaths, styleIds, targetIds);
      if (isRecord(record.data) && record.data.id !== record.index) {
        issues.push({ path: `${path}.data.id`, message: 'must match index' });
      }
    });
  }

  const slidesByRoot = new Map<string, JsonObject>();
  const slideIds = new Set<string>();
  if (!Array.isArray(value.slides)) {
    issues.push({ path: '$.slides', message: 'must be an array' });
  } else {
    value.slides.forEach((slide, index) => {
      const path = `$.slides[${index}]`;
      if (!isRecord(slide)) {
        issues.push({ path, message: 'must be an object' });
        return;
      }
      checkRequiredString(issues, `${path}.slideId`, slide.slideId);
      if (typeof slide.slideId === 'string' && slideIds.has(slide.slideId)) {
        issues.push({ path: `${path}.slideId`, message: 'must be unique' });
      } else if (typeof slide.slideId === 'string') {
        slideIds.add(slide.slideId);
      }
      checkRelativePath(issues, `${path}.partPath`, slide.partPath, true);
      if (typeof slide.partPath === 'string' && !partPaths.has(slide.partPath)) {
        issues.push({ path: `${path}.partPath`, message: 'must reference a known part' });
      }
      if (!Number.isInteger(slide.index) || (slide.index as number) < 0) {
        issues.push({ path: `${path}.index`, message: 'must be a non-negative integer' });
      }
      checkRequiredString(issues, `${path}.rootNodeId`, slide.rootNodeId);
      if (typeof slide.rootNodeId === 'string') {
        if (slidesByRoot.has(slide.rootNodeId)) {
          issues.push({ path: `${path}.rootNodeId`, message: 'must be unique' });
        }
        slidesByRoot.set(slide.rootNodeId, slide);
      }
    });
  }

  const siblingOrders = new Map<string, Set<string>>();
  const rootIds = new Set<string>();
  for (const [id, node] of nodes) {
    const parent = node.parent;
    if (parent === null) {
      rootIds.add(id);
      if (!slidesByRoot.has(id)) {
        issues.push({ path: `$.tree.${id}.parent`, message: 'a null parent is only valid for a slide root' });
      }
    } else if (typeof parent !== 'string' || !nodes.has(parent)) {
      issues.push({ path: `$.tree.${id}.parent`, message: 'must reference an existing node' });
    }

    const siblingGroup = parent === null ? `root:${id}` : `parent:${parent}`;
    const orders = siblingOrders.get(siblingGroup) ?? new Set<string>();
    if (typeof node.order === 'string') {
      if (orders.has(node.order)) {
        issues.push({ path: `$.tree.${id}.order`, message: 'must be unique among siblings' });
      }
      orders.add(node.order);
    }
    siblingOrders.set(siblingGroup, orders);

    const seen = new Set<string>();
    let current: JsonObject | undefined = node;
    while (current && current.parent !== null) {
      const currentId = current.index;
      if (typeof currentId === 'string' && seen.has(currentId)) {
        issues.push({ path: `$.tree.${id}.parent`, message: 'parent pointers must not contain cycles' });
        break;
      }
      if (typeof currentId === 'string') {
        seen.add(currentId);
      }
      current = typeof current.parent === 'string' ? nodes.get(current.parent) : undefined;
    }
    if (current && current.parent === null && typeof current.index === 'string' && !slidesByRoot.has(current.index)) {
      issues.push({ path: `$.tree.${id}.parent`, message: 'must resolve to a declared slide root' });
    }
  }

  if (rootIds.size !== slidesByRoot.size) {
    issues.push({ path: '$.tree', message: 'must contain exactly one null-parent root for every slide' });
  }
  for (const [rootId] of slidesByRoot) {
    const root = nodes.get(rootId);
    if (!root) {
      issues.push({ path: '$.slides', message: `rootNodeId ${rootId} must reference a tree node` });
    } else if (!isRecord(root.data) || root.data.type !== 'root') {
      issues.push({ path: `$.slides.${rootId}.rootNodeId`, message: 'must reference a node with type root' });
    }
  }

  if (value.lastExport !== undefined) {
    if (!isRecord(value.lastExport)) {
      issues.push({ path: '$.lastExport', message: 'must be an object' });
    } else {
      checkRequiredString(issues, '$.lastExport.exportedAt', value.lastExport.exportedAt);
      checkRelativePath(issues, '$.lastExport.outputPath', value.lastExport.outputPath, false);
      checkRequiredString(issues, '$.lastExport.targetId', value.lastExport.targetId);
      checkRequiredString(issues, '$.lastExport.writer', value.lastExport.writer);
      checkRequiredString(issues, '$.lastExport.writerVersion', value.lastExport.writerVersion);
    }
  }

  return issues;
}

export function assertValidManifest(value: unknown): asserts value is SlideMeshManifest {
  const issues = validateManifest(value);
  if (issues.length > 0) {
    throw new ManifestValidationError(issues);
  }
}

export function parseManifest(json: string): SlideMeshManifest {
  let value: unknown;
  try {
    value = JSON.parse(json) as unknown;
  } catch (error) {
    throw new ManifestValidationError([{ path: '$', message: `is not valid JSON: ${String(error)}` }]);
  }
  assertValidManifest(value);
  return value;
}

function cloneJson<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneJson(item)) as T;
  }
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneJson(item)])) as T;
  }
  return value;
}

function pick<T extends object>(value: T, keys: readonly (keyof T)[]): Partial<T> {
  const output: JsonObject = {};
  for (const key of keys) {
    const item = value[key];
    if (item !== undefined) {
      output[String(key)] = cloneJson(item);
    }
  }
  return output as Partial<T>;
}

const sourceKeys = ['partPath', 'spid', 'xpath', 'xmlByteRange', 'bounds', 'z', 'rotation', 'flipH', 'flipV', 'opacity'] as const satisfies readonly (keyof SourceRef)[];
const layoutKeys = ['mode', 'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight', 'aspectLock', 'align', 'grow', 'order', 'gridArea', 'margin', 'display', 'direction', 'wrap', 'gap', 'padding', 'justify', 'alignItems', 'templateColumns', 'templateRows', 'ext'] as const satisfies readonly (keyof LayoutSpec)[];
const styleKeys = ['name', 'fill', 'opacity', 'cornerRadius', 'border', 'backdropBlur', 'shadow', 'fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'color', 'textAlign', 'textTransform', 'ext'] as const satisfies readonly (keyof Style)[];
const partKeys = ['path', 'contentType', 'sha256', 'byteLength', 'role', 'rels', 'ext'] as const satisfies readonly (keyof PartRecord)[];
const slideKeys = ['slideId', 'partPath', 'index', 'rootNodeId', 'layoutName', 'layoutType', 'notesPartPath', 'ext'] as const satisfies readonly (keyof SlideRecord)[];
const unmodeledKeys = ['kind', 'partPath', 'slideId', 'spid', 'reason', 'severity', 'restorable', 'ext'] as const satisfies readonly (keyof UnmodeledRecord)[];
const exportKeys = ['exportedAt', 'outputPath', 'targetId', 'writer', 'writerVersion', 'fidelity', 'ext'] as const satisfies readonly (keyof ExportRecord)[];

function serializeSource(value: SourceRef): SourceRef {
  return pick(value, sourceKeys) as SourceRef;
}

function serializeLayout(value: LayoutSpec): LayoutSpec {
  return pick(value, layoutKeys) as LayoutSpec;
}

function serializeStyle(value: Style): Style {
  return pick(value, styleKeys) as Style;
}

function serializeNode(value: ShapeNodeData): ShapeNodeData {
  return {
    id: value.id,
    name: value.name,
    type: value.type,
    ...(value.role === undefined ? {} : { role: value.role }),
    isVisible: value.isVisible,
    ...(value.source === undefined ? {} : { source: serializeSource(value.source) }),
    z: value.z,
    ...(value.opacity === undefined ? {} : { opacity: value.opacity }),
    ...(value.placeholder === undefined ? {} : { placeholder: cloneJson(value.placeholder) }),
    layout: serializeLayout(value.layout),
    ...(value.overrides === undefined ? {} : { overrides: cloneJson(value.overrides) }),
    ...(value.styleRef === undefined ? {} : { styleRef: value.styleRef }),
    ...(value.styleOverrides === undefined ? {} : { styleOverrides: cloneJson(value.styleOverrides) }),
    ...(value.text === undefined ? {} : { text: value.text }),
    ...(value.image === undefined ? {} : { image: cloneJson(value.image) }),
    ...(value.altText === undefined ? {} : { altText: value.altText }),
    ...(value.ext === undefined ? {} : { ext: cloneJson(value.ext) }),
  };
}

function serializeTreeItem(value: TreeItemRecord): TreeItemRecord {
  return {
    index: value.index,
    parent: value.parent,
    order: value.order,
    isFolder: value.isFolder,
    canMove: value.canMove,
    data: serializeNode(value.data),
  };
}

/** Serialize only durable fields; computed indexes and children are intentionally omitted. */
export function serializeManifest(value: SlideMeshManifest): SlideMeshManifest {
  const output: SlideMeshManifest = {
    schemaVersion: value.schemaVersion,
    source: {
      fileName: value.source.fileName,
      ...(value.source.relPath === undefined ? {} : { relPath: value.source.relPath }),
      sha256: value.source.sha256,
      byteLength: value.source.byteLength,
      importedAt: value.source.importedAt,
      slideSize: cloneJson(value.source.slideSize),
    },
    targets: Object.fromEntries(Object.entries(value.targets).map(([id, target]) => [id, cloneJson(target)])),
    styles: Object.fromEntries(Object.entries(value.styles).map(([id, style]) => [id, serializeStyle(style)])),
    parts: value.parts.map((part) => pick(part, partKeys) as PartRecord),
    slides: value.slides.map((slide) => pick(slide, slideKeys) as SlideRecord),
    tree: value.tree.map(serializeTreeItem),
    unmodeled: value.unmodeled.map((record) => pick(record, unmodeledKeys) as UnmodeledRecord),
    ...(value.lastExport === undefined ? {} : { lastExport: pick(value.lastExport, exportKeys) as ExportRecord }),
    ...(value.ext === undefined ? {} : { ext: cloneJson(value.ext) as Ext }),
  };
  return output;
}

export function serializeManifestJson(value: SlideMeshManifest): string {
  return `${JSON.stringify(serializeManifest(value), null, 2)}\n`;
}
