import { describe, expect, it } from 'vitest';
import { paintOrder, reparentTree, setVisibilityTree } from '../src/core/transformer/tree';
import type { TreeItemRecord } from '../src/core/model/manifest';

function record(index: string, parent: string | null, order: string, type: TreeItemRecord['data']['type'] = 'shape', z = 0): TreeItemRecord {
  return {
    index,
    parent,
    order,
    isFolder: type === 'root' || type === 'group' || type === 'container',
    canMove: type !== 'root',
    data: { id: index, name: index, type, isVisible: true, z, layout: { mode: 'absolute' } },
  };
}

function tree(): TreeItemRecord[] {
  return [
    record('nd_root_1', null, 'V', 'root'),
    record('nd_group', 'nd_root_1', 'U', 'container'),
    record('nd_a', 'nd_group', 'U', 'shape', 10),
    record('nd_b', 'nd_group', 'V', 'shape', 1),
    record('nd_root_2', null, 'V', 'root'),
    record('nd_other', 'nd_root_2', 'U'),
  ];
}

describe('tree transformer', () => {
  it('reparents one node, preserves its sibling order, and rejects cross-slide moves', () => {
    const result = reparentTree(tree(), 'nd_a', 'nd_root_1');
    expect(result.changed).toHaveLength(1);
    expect(result.changed[0]).toMatchObject({ index: 'nd_a', parent: 'nd_root_1' });
    expect('V' < result.changed[0].order).toBe(true);
    expect(() => reparentTree(tree(), 'nd_a', 'nd_root_2')).toThrow(/across slide roots/);
    expect(() => reparentTree(tree(), 'nd_group', 'nd_group')).toThrow(/own descendant/);
  });

  it('cascades visibility only when requested', () => {
    const direct = setVisibilityTree(tree(), 'nd_group', false);
    expect(direct.changed.map((item) => item.index)).toEqual(['nd_group']);
    const cascade = setVisibilityTree(tree(), 'nd_group', false, true);
    expect(cascade.changed.map((item) => item.index)).toEqual(['nd_group', 'nd_a', 'nd_b']);
  });

  it('sorts paint order by sibling z while retaining depth-first containment', () => {
    expect(paintOrder(tree(), 'nd_root_1').map((item) => item.index)).toEqual(['nd_root_1', 'nd_group', 'nd_b', 'nd_a']);
  });
});
