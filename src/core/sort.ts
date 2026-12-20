import { generateKeyBetween } from 'fractional-indexing';
import type { Item } from './types';

export function compareSortKey(a: { sortKey: string }, b: { sortKey: string }): number {
  return a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0;
}

export function sortByKey<T extends { sortKey: string }>(items: T[]): T[] {
  return [...items].sort(compareSortKey);
}

/**
 * Keys for new items that should appear at the very top, preserving their
 * given order. Each key is smaller than the current first key.
 */
export function keysForPrepend(firstExistingKey: string | null, count: number): string[] {
  const keys: string[] = new Array(count);
  let upper = firstExistingKey;
  for (let i = count - 1; i >= 0; i--) {
    const key = generateKeyBetween(null, upper);
    keys[i] = key;
    upper = key;
  }
  return keys;
}

/** Keys for new items appended after the current last item, in order. */
export function keysForAppend(lastExistingKey: string | null, count: number): string[] {
  const keys: string[] = [];
  let lower = lastExistingKey;
  for (let i = 0; i < count; i++) {
    const key = generateKeyBetween(lower, null);
    keys.push(key);
    lower = key;
  }
  return keys;
}

/**
 * Move one item before/after another item, returning the full sorted list with
 * only the moved item's sortKey (and updatedAt) changed.
 */
export function moveItem(items: Item[], dragId: string, targetId: string, after: boolean, now = Date.now()): Item[] {
  const sorted = sortByKey(items);
  const from = sorted.findIndex((item) => item.id === dragId);
  if (from === -1 || dragId === targetId) return sorted;

  const moved = sorted[from];
  const without = sorted.filter((item) => item.id !== dragId);
  const targetIndex = without.findIndex((item) => item.id === targetId);
  if (targetIndex === -1) return sorted;

  const insertAt = targetIndex + (after ? 1 : 0);
  const ordered = [...without.slice(0, insertAt), moved, ...without.slice(insertAt)];
  const prev = insertAt > 0 ? ordered[insertAt - 1] : null;
  const next = insertAt < ordered.length - 1 ? ordered[insertAt + 1] : null;

  try {
    const newKey = generateKeyBetween(prev ? prev.sortKey : null, next ? next.sortKey : null);
    return ordered.map((item) => (item.id === dragId ? { ...item, sortKey: newKey, updatedAt: now } : item));
  } catch {
    // Fractional keys ran out of precision: rebalance the whole list.
    let previous: string | null = null;
    return ordered.map((item) => {
      const key = generateKeyBetween(previous, null);
      previous = key;
      return item.id === dragId ? { ...item, sortKey: key, updatedAt: now } : { ...item, sortKey: key };
    });
  }
}
