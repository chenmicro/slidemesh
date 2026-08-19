/**
 * Fractional order keys — DRAFT contract, not yet implemented.
 *
 * `TreeItemRecord.order` ranks a node among its siblings. Keys are base-62 strings
 * compared with plain lexicographic `<`, so ordering never depends on parsing them
 * as numbers, and inserting between "a0" and "a1" yields "a0V" without renumbering
 * anyone. That is what makes a reparent or reorder a one-record write.
 *
 * Kept separate from manifest.ts because this is behavior, not shape: the manifest
 * defines what is stored, this defines the algebra over one of its fields.
 */

import type { TreeItemRecord } from './manifest';

/**
 * Compaction threshold. Keys grow about one character per interleave into the same
 * gap, so a group that has been dragged back and forth repeatedly eventually bloats
 * the manifest and stops being readable in a diff.
 */
export const MAX_ORDER_KEY_LENGTH = 12;

/**
 * A key strictly between `a` and `b`, shortest available. `null` means open-ended:
 * keyBetween(null, first) prepends, keyBetween(last, null) appends.
 */
const ORDER_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function digitOf(value: string, position: number): number {
  const digit = ORDER_ALPHABET.indexOf(value[position] ?? '');
  if (digit < 0) {
    throw new Error(`Invalid order key character at position ${position}: ${value[position]}`);
  }
  return digit;
}

/**
 * Return a base-62 key strictly between two existing keys. The end of a string
 * is treated as the value immediately below the first alphabet character, which
 * lets the algorithm extend a shared prefix when there is no gap at the current
 * position. Some finite-string pairs (for example `0` and `00`) are adjacent;
 * callers should compact that sibling group before retrying.
 */
export function keyBetween(a: string | null, b: string | null): string {
  if (a === null && b === null) {
    return 'V';
  }
  if (a !== null && b !== null && a >= b) {
    throw new Error(`Order key bounds are not increasing: ${a} >= ${b}`);
  }

  let result = '';
  let position = 0;

  while (position < 10_000) {
    const lower = a === null ? -1 : position < a.length ? digitOf(a, position) : -1;
    const upper = b === null ? ORDER_ALPHABET.length : position < b.length
      ? digitOf(b, position)
      : ORDER_ALPHABET.length;

    if (upper - lower > 1) {
      const midpoint = Math.ceil((lower + upper) / 2);
      return result + ORDER_ALPHABET[midpoint];
    }

    if (a !== null && position >= a.length && upper - lower <= 1) {
      throw new Error(`No order key exists between ${a} and ${b ?? '∞'}; compact the sibling group first`);
    }

    if (lower < 0) {
      throw new Error(`No order key exists between ${a ?? '-∞'} and ${b ?? '∞'}`);
    }

    result += ORDER_ALPHABET[lower];
    position += 1;
  }

  throw new Error('Order key generation exceeded the maximum key depth');
}

/** True when a sibling group has drifted past MAX_ORDER_KEY_LENGTH. */
export function needsCompaction(siblings: TreeItemRecord[]): boolean {
  return siblings.some((sibling) => sibling.order.length > MAX_ORDER_KEY_LENGTH);
}

/**
 * Reassign evenly spaced, minimum-width keys across ONE sibling group, preserving
 * their current order exactly. Returns only the records whose key actually changed,
 * so the caller can write a minimal patch.
 *
 * Scoped to a single group by design: compacting the whole tree would rewrite every
 * record and produce a diff that buries the user's real edit.
 *
 * Policy — run at save time, never mid-drag (rewriting keys under an in-flight
 * drag-and-drop would move rows beneath the user's cursor), and on an explicit
 * "tidy" command. Order-preserving and idempotent: compacting twice changes nothing
 * the second time, and no node ever moves relative to its siblings.
 *
 * Safe because nothing outside the tree references `order` — every cross-link in the
 * manifest uses node ids — so rewriting keys invalidates nothing.
 */
function encodeFixedWidth(value: number, width: number): string {
  let remaining = value;
  let result = '';
  for (let position = width - 1; position >= 0; position -= 1) {
    const place = ORDER_ALPHABET.length ** position;
    const digit = Math.floor(remaining / place);
    remaining -= digit * place;
    result += ORDER_ALPHABET[digit];
  }
  return result;
}

function widthFor(count: number): number {
  let width = 1;
  let capacity = ORDER_ALPHABET.length;
  while (count >= capacity) {
    width += 1;
    capacity *= ORDER_ALPHABET.length;
  }
  return width;
}

export function compactSiblings(
  siblings: TreeItemRecord[],
): Array<{ index: string; order: string }> {
  if (siblings.length < 2) {
    return [];
  }

  const ordered = [...siblings].sort((left, right) => {
    if (left.order < right.order) return -1;
    if (left.order > right.order) return 1;
    if (left.index < right.index) return -1;
    if (left.index > right.index) return 1;
    return 0;
  });
  const width = widthFor(ordered.length);
  const capacity = ORDER_ALPHABET.length ** width;
  const step = Math.floor(capacity / (ordered.length + 1));

  return ordered.flatMap((sibling, index) => {
    const order = encodeFixedWidth(step * (index + 1), width);
    return order === sibling.order ? [] : [{ index: sibling.index, order }];
  });
}

/** Create a stable, fixed-width initial key for an ingest sibling position. */
export function orderKeyAt(index: number, siblingCount: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= siblingCount) {
    throw new RangeError(`Invalid sibling position ${index} of ${siblingCount}`);
  }
  const width = widthFor(siblingCount);
  const capacity = ORDER_ALPHABET.length ** width;
  const step = Math.floor(capacity / (siblingCount + 1));
  return encodeFixedWidth(step * (index + 1), width);
}
