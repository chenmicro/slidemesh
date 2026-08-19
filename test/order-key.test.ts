import { describe, expect, it } from 'vitest';
import { compactSiblings, keyBetween, needsCompaction } from '../src/core/model/order-key';
import type { TreeItemRecord } from '../src/core/model/manifest';

function node(index: string, order: string): TreeItemRecord {
  return {
    index,
    parent: 'nd_root',
    order,
    isFolder: false,
    canMove: true,
    data: {
      id: index,
      name: index,
      type: 'shape',
      isVisible: true,
      z: 0,
      layout: { mode: 'absolute' },
    },
  };
}

describe('fractional order keys', () => {
  it('returns the documented midpoint for a tight shared prefix', () => {
    const middle = keyBetween('a0', 'a1');
    expect(middle).toBe('a0V');
    expect('a0' < middle).toBe(true);
    expect(middle < 'a1').toBe(true);
  });

  it('supports open-ended insertion and rejects reversed bounds', () => {
    const before = keyBetween(null, 'U');
    const after = keyBetween('U', null);
    expect(before < 'U').toBe(true);
    expect('U' < after).toBe(true);
    expect(() => keyBetween('b', 'a')).toThrow();
  });

  it('compacts one sibling group without changing its order and is idempotent', () => {
    const siblings = [node('c', 'z'), node('a', '0'), node('b', 'm')];
    const changes = compactSiblings(siblings);
    const compacted = siblings.map((sibling) => {
      const change = changes.find((candidate) => candidate.index === sibling.index);
      return change ? { ...sibling, order: change.order } : sibling;
    });
    expect(compacted.sort((left, right) => left.order < right.order ? -1 : 1).map((item) => item.index)).toEqual(['a', 'b', 'c']);
    expect(compactSiblings(compacted)).toEqual([]);
    expect(needsCompaction([node('long', '0123456789ABC')])).toBe(true);
  });
});
