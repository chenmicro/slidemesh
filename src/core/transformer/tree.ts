import { keyBetween } from '../model/order-key';
import type { ShapeNodeData, SlideMeshManifest, TreeItemRecord } from '../model/manifest';

export class TreeMutationError extends Error {
  readonly invariant: string;

  constructor(invariant: string, message: string) {
    super(message);
    this.name = 'TreeMutationError';
    this.invariant = invariant;
  }
}

export interface TreeMutationResult {
  tree: TreeItemRecord[];
  changed: TreeItemRecord[];
}

function compareOrder(left: TreeItemRecord, right: TreeItemRecord): number {
  if (left.order < right.order) return -1;
  if (left.order > right.order) return 1;
  if (left.index < right.index) return -1;
  if (left.index > right.index) return 1;
  return 0;
}

export function childrenOf(tree: readonly TreeItemRecord[], parent: string | null): TreeItemRecord[] {
  return tree.filter((record) => record.parent === parent).sort(compareOrder);
}

export function childrenIndex(tree: readonly TreeItemRecord[]): Map<string | null, TreeItemRecord[]> {
  const index = new Map<string | null, TreeItemRecord[]>();
  for (const record of tree) {
    const siblings = index.get(record.parent) ?? [];
    siblings.push(record);
    index.set(record.parent, siblings);
  }
  for (const siblings of index.values()) {
    siblings.sort(compareOrder);
  }
  return index;
}

function cloneRecord(record: TreeItemRecord, change: { parent?: string | null; order?: string; data?: Partial<ShapeNodeData> } = {}): TreeItemRecord {
  return { ...record, ...change, data: { ...record.data, ...(change.data ?? {}) } };
}

function findNode(tree: readonly TreeItemRecord[], nodeId: string): TreeItemRecord {
  const record = tree.find((item) => item.index === nodeId);
  if (!record) {
    throw new TreeMutationError('NOT_FOUND', `Tree node ${nodeId} was not found`);
  }
  return record;
}

function isDescendant(tree: readonly TreeItemRecord[], possibleDescendant: string, ancestor: string): boolean {
  const byId = new Map(tree.map((record) => [record.index, record]));
  let current = byId.get(possibleDescendant);
  const seen = new Set<string>();
  while (current?.parent !== null && current?.parent !== undefined) {
    if (seen.has(current.index)) return true;
    seen.add(current.index);
    if (current.parent === ancestor) return true;
    current = byId.get(current.parent);
  }
  return false;
}

function replacementOrder(
  tree: readonly TreeItemRecord[],
  movingId: string,
  newParentId: string,
  beforeId?: string,
): string {
  const siblings = childrenOf(tree.filter((record) => record.index !== movingId), newParentId);
  if (beforeId !== undefined) {
    const beforeIndex = siblings.findIndex((record) => record.index === beforeId);
    if (beforeIndex < 0) {
      throw new TreeMutationError('INVARIANT_VIOLATION', `before ${beforeId} is not a sibling of ${newParentId}`);
    }
    const previous = siblings[beforeIndex - 1]?.order ?? null;
    return keyBetween(previous, siblings[beforeIndex].order);
  }
  return keyBetween(siblings[siblings.length - 1]?.order ?? null, null);
}

/** Apply a parent-pointer move while preserving all other records byte-for-byte. */
export function reparentTree(
  tree: readonly TreeItemRecord[],
  nodeId: string,
  newParentId: string,
  beforeId?: string,
): TreeMutationResult {
  const node = findNode(tree, nodeId);
  const parent = findNode(tree, newParentId);
  if (node.data.type === 'root' || node.parent === null) {
    throw new TreeMutationError('INVARIANT_VIOLATION', 'A slide root cannot be reparented');
  }
  if (!parent.isFolder && !['root', 'group', 'container'].includes(parent.data.type)) {
    throw new TreeMutationError('INVARIANT_VIOLATION', 'The new parent must be a container');
  }
  if (nodeId === newParentId || isDescendant(tree, newParentId, nodeId)) {
    throw new TreeMutationError('INVARIANT_VIOLATION', 'A node cannot be moved into its own descendant');
  }
  const sourceRoot = slideRootFor(tree, nodeId);
  const destinationRoot = slideRootFor(tree, newParentId);
  if (sourceRoot.index !== destinationRoot.index) {
    throw new TreeMutationError('INVARIANT_VIOLATION', 'A node cannot be moved across slide roots');
  }
  if (beforeId === nodeId) {
    throw new TreeMutationError('INVARIANT_VIOLATION', 'A node cannot be inserted before itself');
  }

  const order = replacementOrder(tree, nodeId, newParentId, beforeId);
  const moved = cloneRecord(node, { parent: newParentId, order });
  const nextTree = tree.map((record) => record.index === nodeId ? moved : record);
  return { tree: nextTree, changed: [moved] };
}

/** Toggle one node and, optionally, its complete descendant subtree. */
export function setVisibilityTree(
  tree: readonly TreeItemRecord[],
  nodeId: string,
  isVisible: boolean,
  cascade = false,
): TreeMutationResult {
  findNode(tree, nodeId);
  const ids = new Set([nodeId]);
  if (cascade) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const record of tree) {
        if (record.parent && ids.has(record.parent) && !ids.has(record.index)) {
          ids.add(record.index);
          changed = true;
        }
      }
    }
  }
  const changedRecords: TreeItemRecord[] = [];
  const nextTree = tree.map((record) => {
    if (!ids.has(record.index) || record.data.isVisible === isVisible) return record;
    const next = cloneRecord(record, { data: { isVisible } });
    changedRecords.push(next);
    return next;
  });
  return { tree: nextTree, changed: changedRecords };
}

export function descendantsOf(tree: readonly TreeItemRecord[], nodeId: string): TreeItemRecord[] {
  const result: TreeItemRecord[] = [];
  const queue = [nodeId];
  while (queue.length > 0) {
    const parent = queue.shift() as string;
    const children = childrenOf(tree, parent);
    result.push(...children);
    queue.push(...children.map((child) => child.index));
  }
  return result;
}

export function slideRootFor(tree: readonly TreeItemRecord[], nodeId: string): TreeItemRecord {
  const byId = new Map(tree.map((record) => [record.index, record]));
  let current = findNode(tree, nodeId);
  const seen = new Set<string>();
  while (current.parent !== null) {
    if (seen.has(current.index)) {
      throw new TreeMutationError('INVARIANT_VIOLATION', 'Parent pointers contain a cycle');
    }
    seen.add(current.index);
    const parent = byId.get(current.parent);
    if (!parent) {
      throw new TreeMutationError('INVARIANT_VIOLATION', `Parent ${current.parent} was not found`);
    }
    current = parent;
  }
  return current;
}

export function nodeSlideId(manifest: SlideMeshManifest, nodeId: string): string {
  const root = slideRootFor(manifest.tree, nodeId).index;
  const slide = manifest.slides.find((candidate) => candidate.rootNodeId === root);
  if (!slide) {
    throw new TreeMutationError('INVARIANT_VIOLATION', `No slide owns root ${root}`);
  }
  return slide.slideId;
}

export function effectiveStyle(manifest: SlideMeshManifest, data: ShapeNodeData): Record<string, unknown> | undefined {
  if (!data.styleRef) return data.styleOverrides ? { ...data.styleOverrides } : undefined;
  const style = manifest.styles[data.styleRef];
  if (!style) return data.styleOverrides ? { ...data.styleOverrides } : undefined;
  return { ...style, ...(data.styleOverrides ?? {}) };
}

/** Depth-first paint order, with sibling z taking precedence over tree order. */
export function paintOrder(tree: readonly TreeItemRecord[], rootId: string): TreeItemRecord[] {
  const index = childrenIndex(tree);
  const result: TreeItemRecord[] = [];
  const visit = (record: TreeItemRecord): void => {
    result.push(record);
    const children = [...(index.get(record.index) ?? [])].sort((left, right) => {
      if (left.data.z !== right.data.z) return left.data.z - right.data.z;
      return compareOrder(left, right);
    });
    children.forEach(visit);
  };
  const root = tree.find((record) => record.index === rootId);
  if (root) visit(root);
  return result;
}
