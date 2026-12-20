import type { Item } from './types';
import { sortByKey } from './sort';
import { tagEquals } from './tags';
import { normalizeHttpUrl, titleFallback, urlKey } from './url';

export interface MergeResult {
  items: Item[];
  /** Ids of imported items that were actually added or updated locally. */
  importedIds: string[];
}

/**
 * Merge a library read from the directory into the local library.
 * - Local order is preserved; directory-only items are appended in file order.
 * - Conflicts keep the local title/note when non-empty, union tags, and keep
 *   the local icon if present.
 */
export function mergeLibraries(local: Item[], imported: Item[], now = Date.now()): MergeResult {
  const merged: Item[] = sortByKey(local).map((item) => ({ ...item, tags: [...item.tags] }));
  const byKey = new Map<string, Item>();
  for (const item of merged) byKey.set(item.urlKey, item);

  const seenImported = new Set<string>();
  const importedIds: string[] = [];

  for (const incoming of sortByKey(imported)) {
    const normalized = normalizeHttpUrl(incoming.url);
    if (!normalized) continue;
    const key = urlKey(normalized);
    if (!key || seenImported.has(key)) continue;
    seenImported.add(key);

    const existing = byKey.get(key);
    if (existing) {
      const tags = [...existing.tags];
      for (const tag of incoming.tags) {
        if (!tags.some((candidate) => tagEquals(candidate, tag))) tags.push(tag);
      }
      existing.tags = tags;
      if (!existing.title.trim()) existing.title = incoming.title.trim() || titleFallback(existing.url);
      if (!existing.note.trim() && incoming.note.trim()) existing.note = incoming.note;
      if (!existing.iconId && incoming.iconId) existing.iconId = incoming.iconId;
      existing.createdAt = Math.min(existing.createdAt, incoming.createdAt);
      existing.updatedAt = now;
      importedIds.push(existing.id);
    } else {
      const added: Item = {
        ...incoming,
        url: normalized,
        urlKey: key,
        title: (incoming.title || '').trim() || titleFallback(normalized),
        tags: [...incoming.tags],
        createdAt: incoming.createdAt || now,
        updatedAt: now
      };
      merged.push(added);
      byKey.set(key, added);
      importedIds.push(added.id);
    }
  }

  return { items: merged, importedIds };
}
