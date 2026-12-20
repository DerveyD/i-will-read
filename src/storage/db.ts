import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction } from 'idb';
import { dedupeSources } from '../core/collect';
import { moveItem as moveItemCore, keysForPrepend, sortByKey } from '../core/sort';
import { normalizeTagList } from '../core/tags';
import type { CollectedSource, Item } from '../core/types';
import { isCollectableUrl, titleFallback, urlKey } from '../core/url';

export interface IconRecord {
  id: string;
  blob: Blob;
  mime: string;
}

export interface IconPayload {
  blob: Blob;
  mime: string;
}

export interface MirrorMeta {
  folderName: string | null;
  pending: number;
  lastSyncedAt: number | null;
  lastError: string | null;
}

export const KV = {
  dirHandle: 'directoryHandle',
  mirrorPending: 'mirrorPending',
  mirrorLastSyncedAt: 'mirrorLastSyncedAt',
  mirrorLastError: 'mirrorLastError',
  mirrorFolderName: 'mirrorFolderName',
  revision: 'libraryRevision',
  schemaVersion: 'schemaVersion'
} as const;

interface IwrDB extends DBSchema {
  items: {
    key: string;
    value: Item;
    indexes: { 'by-url': string; 'by-sort': string };
  };
  icons: {
    key: string;
    value: IconRecord;
  };
  kv: {
    key: string;
    value: unknown;
  };
}

const DB_NAME = 'i-will-read';
const DB_VERSION = 1;
let dbPromise: Promise<IDBPDatabase<IwrDB>> | null = null;

export function createId(prefix = 'it'): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return prefix + '_' + cryptoObj.randomUUID();
  }
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
}

function getDb(): Promise<IDBPDatabase<IwrDB>> {
  if (!dbPromise) {
    dbPromise = openDB<IwrDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        const items = db.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('by-url', 'urlKey', { unique: true });
        items.createIndex('by-sort', 'sortKey');
        db.createObjectStore('icons', { keyPath: 'id' });
        db.createObjectStore('kv');
      },
      blocked() {
        dbPromise = null;
      }
    });
  }
  return dbPromise;
}

/** Test helper: drop the in-memory connection and delete the database. */
export async function __resetDbForTests(): Promise<void> {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      /* ignore */
    }
    dbPromise = null;
  }
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve();
  });
}

type Stores = 'items' | 'icons' | 'kv';
type Tx = IDBPTransaction<IwrDB, Stores[], 'readwrite'>;

async function bumpPending(tx: Tx, delta: number): Promise<void> {
  const current = ((await tx.objectStore('kv').get(KV.mirrorPending)) as number | undefined) ?? 0;
  await tx.objectStore('kv').put(Math.max(0, current + delta), KV.mirrorPending);
}

async function bumpRevision(tx: Tx): Promise<number> {
  const current = ((await tx.objectStore('kv').get(KV.revision)) as number | undefined) ?? 0;
  const next = current + 1;
  await tx.objectStore('kv').put(next, KV.revision);
  return next;
}

/* ------------------------------------------------------------------------- */
/* Items                                                                      */
/* ------------------------------------------------------------------------- */

export async function getAllItems(): Promise<Item[]> {
  const db = await getDb();
  const items = await db.getAllFromIndex('items', 'by-sort');
  return sortByKey(items);
}

export async function getItem(id: string): Promise<Item | undefined> {
  const db = await getDb();
  return db.get('items', id);
}

export async function getIcons(ids: string[]): Promise<Record<string, IconRecord>> {
  const db = await getDb();
  const result: Record<string, IconRecord> = {};
  await Promise.all(
    ids.map(async (id) => {
      const icon = await db.get('icons', id);
      if (icon) result[id] = icon;
    })
  );
  return result;
}

export async function getIconCount(): Promise<number> {
  const db = await getDb();
  return db.count('icons');
}

export interface CollectIntoLibraryResult {
  added: number;
  existing: number;
  skippedUnsupported: number;
  filled: number;
  newItems: Item[];
}

/**
 * Persist collected tabs into the library with URL dedupe. Favicons are
 * fetched (optionally) before the write transaction, only for sources that
 * actually have a favicon candidate. Duplicates keep their edited title, tags,
 * note and order; an empty title is filled, and a fresh valid favicon refreshes
 * the existing item's icon (repairing missing or placeholder icons).
 */
export async function collectIntoLibrary(
  sources: CollectedSource[],
  options: { fetchIcon?: (url: string, favIconUrl?: string) => Promise<IconPayload | null> } = {}
): Promise<CollectIntoLibraryResult> {
  const existing = await getAllItems();
  const dedupe = dedupeSources(existing, sources);
  const fresh = dedupe.fresh;
  const now = Date.now();

  // Merge by URL key and prefer a source that carries a favicon URL. This is
  // used both by fresh drafts (via the same map) and duplicate icon refreshes.
  const sourceByKey = new Map<string, CollectedSource>();
  for (const source of sources) {
    if (!isCollectableUrl(source.url)) continue;
    const key = urlKey(source.url);
    if (!key) continue;
    const previous = sourceByKey.get(key);
    if (!previous || (!previous.favIconUrl && source.favIconUrl)) {
      sourceByKey.set(key, source);
    }
  }

  const freshKeys = new Set(fresh.map((draft) => draft.urlKey));
  const iconByKey = new Map<string, IconRecord | null>();
  if (options.fetchIcon) {
    const tasks: Array<{ key: string; url: string; favIconUrl?: string }> = [];
    for (const draft of fresh) {
      const source = sourceByKey.get(draft.urlKey);
      tasks.push({
        key: draft.urlKey,
        url: draft.url,
        favIconUrl: draft.favIconUrl || source?.favIconUrl
      });
    }
    // Existing duplicates: only fetch when the tab actually exposes a favicon.
    // A missing favicon must not fetch Chrome's placeholder icon, which would
    // otherwise be stored as if it were a real site icon.
    for (const [key, source] of sourceByKey) {
      if (freshKeys.has(key)) continue;
      if (!source.favIconUrl || !source.favIconUrl.trim()) continue;
      tasks.push({ key, url: String(source.url).trim(), favIconUrl: source.favIconUrl });
    }

    if (tasks.length) {
      let cursor = 0;
      const workerCount = Math.min(6, tasks.length);
      const worker = async (): Promise<void> => {
        while (cursor < tasks.length) {
          const index = cursor;
          cursor++;
          const task = tasks[index];
          let icon: IconRecord | null = null;
          try {
            const payload = await options.fetchIcon!(task.url, task.favIconUrl);
            if (payload && payload.blob && payload.blob.size > 0) {
              icon = { id: '', blob: payload.blob, mime: payload.mime || payload.blob.type || 'image/png' };
            }
          } catch {
            icon = null;
          }
          iconByKey.set(task.key, icon);
        }
      };
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    }
  }

  interface Prepared {
    draft: (typeof fresh)[number];
    id: string;
    icon: IconRecord | null;
  }
  const prepared: Prepared[] = fresh.map((draft) => ({
    draft,
    id: createId('it'),
    icon: iconByKey.get(draft.urlKey) ?? null
  }));

  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const iconStore = tx.objectStore('icons');
  const urlIndex = itemStore.index('by-url');
  const sortIndex = itemStore.index('by-sort');

  const accepted: Prepared[] = [];
  let existingCount = dedupe.existingCount;
  let filled = 0;
  let mirrorDelta = 0;

  // Existing duplicates normally keep their title untouched, but an empty
  // title is filled from the URL domain so the row is never blank. If a fresh
  // valid favicon was fetched for the tab, replace the existing icon too.
  const incomingKeys = new Set<string>();
  for (const source of sources) {
    const key = urlKey(source.url);
    if (key) incomingKeys.add(key);
  }
  const emptyTitledExisting = existing.filter(
    (item) => !item.title.trim() && incomingKeys.has(item.urlKey)
  );

  for (const entry of prepared) {
    const conflict = await urlIndex.get(entry.draft.urlKey);
    if (conflict) {
      existingCount++;
      let changed = false;
      if (!conflict.title.trim()) {
        conflict.title = titleFallback(conflict.url) || entry.draft.title;
        filled++;
        changed = true;
      }
      const refreshed = entry.icon;
      if (refreshed) {
        const oldIconId = conflict.iconId;
        const oldSharedByOther = !!oldIconId && existing.some((item) => item.id !== conflict.id && item.iconId === oldIconId);
        if (oldIconId && oldIconId === conflict.id && !oldSharedByOther) {
          // Reuse the item's own icon slot; overwriting replaces the old bytes.
          refreshed.id = oldIconId;
          await iconStore.put(refreshed);
        } else {
          const newIconId = createId('ic');
          refreshed.id = newIconId;
          await iconStore.put(refreshed);
          conflict.iconId = newIconId;
          if (oldIconId && !oldSharedByOther) await iconStore.delete(oldIconId);
        }
        changed = true;
      }
      if (changed) {
        conflict.updatedAt = now;
        await itemStore.put(conflict);
        mirrorDelta++;
      }
      continue;
    }
    accepted.push(entry);
  }

  for (const candidate of emptyTitledExisting) {
    const current = await itemStore.get(candidate.id);
    if (current && !current.title.trim()) {
      current.title = titleFallback(current.url);
      current.updatedAt = now;
      await itemStore.put(current);
      filled++;
      mirrorDelta++;
    }
  }

  // Refresh icons on existing duplicates when the tab now exposes a valid icon.
  if (iconByKey.size) {
    for (const key of sourceByKey.keys()) {
      if (freshKeys.has(key)) continue;
      const refreshed = iconByKey.get(key);
      if (!refreshed) continue;
      const conflict = await urlIndex.get(key);
      if (!conflict) continue;
      const oldIconId = conflict.iconId;
      const oldSharedByOther =
        !!oldIconId && existing.some((item) => item.id !== conflict.id && item.iconId === oldIconId);
      if (oldIconId && oldIconId === conflict.id && !oldSharedByOther) {
        refreshed.id = oldIconId;
        await iconStore.put(refreshed);
      } else {
        const newIconId = createId('ic');
        refreshed.id = newIconId;
        await iconStore.put(refreshed);
        conflict.iconId = newIconId;
        if (oldIconId && !oldSharedByOther) await iconStore.delete(oldIconId);
      }
      conflict.updatedAt = now;
      await itemStore.put(conflict);
      mirrorDelta++;
    }
  }

  const firstCursor = await sortIndex.openCursor();
  const firstKey = firstCursor ? firstCursor.value.sortKey : null;
  const keys = keysForPrepend(firstKey, accepted.length);
  const newItems: Item[] = [];

  for (let i = 0; i < accepted.length; i++) {
    const entry = accepted[i];
    let iconId: string | null = null;
    if (entry.icon) {
      iconId = entry.id;
      entry.icon.id = iconId;
      await iconStore.put(entry.icon);
    }
    const item: Item = {
      id: entry.id,
      url: entry.draft.url,
      urlKey: entry.draft.urlKey,
      title: entry.draft.title,
      iconId,
      tags: [],
      note: '',
      sortKey: keys[i],
      createdAt: now,
      updatedAt: now
    };
    await itemStore.put(item);
    newItems.push(item);
    mirrorDelta++;
  }

  if (mirrorDelta > 0) {
    await bumpPending(tx, mirrorDelta);
    await bumpRevision(tx);
  }

  await tx.done;
  return {
    added: newItems.length,
    existing: existingCount,
    skippedUnsupported: dedupe.skippedUnsupported,
    filled,
    newItems
  };
}

export async function updateItem(
  id: string,
  patch: Partial<Pick<Item, 'title' | 'note' | 'tags' | 'iconId'>>
): Promise<Item | null> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const store = tx.objectStore('items');
  const existing = await store.get(id);
  if (!existing) {
    await tx.done;
    return null;
  }
  const next: Item = {
    ...existing,
    title: patch.title !== undefined ? patch.title.trim() || titleFallback(existing.url) : existing.title,
    note: patch.note !== undefined ? patch.note.trim() : existing.note,
    tags: patch.tags !== undefined ? normalizeTagList(patch.tags) : existing.tags,
    iconId: patch.iconId !== undefined ? patch.iconId : existing.iconId,
    updatedAt: Date.now()
  };
  await store.put(next);
  await bumpPending(tx, 1);
  await bumpRevision(tx);
  await tx.done;
  return next;
}

export async function deleteItem(id: string): Promise<boolean> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const store = tx.objectStore('items');
  const existing = await store.get(id);
  if (!existing) {
    await tx.done;
    return false;
  }
  await store.delete(id);
  if (existing.iconId) {
    const remaining = await store.getAll();
    if (!remaining.some((item) => item.iconId === existing.iconId)) {
      await tx.objectStore('icons').delete(existing.iconId);
    }
  }
  await bumpPending(tx, 1);
  await bumpRevision(tx);
  await tx.done;
  return true;
}


/** Delete several items in one transaction; unused icons are removed and pending is bumped once. */
export async function deleteItems(ids: string[]): Promise<number> {
  const uniqueIds = [...new Set(ids)];
  if (!uniqueIds.length) return 0;
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const iconStore = tx.objectStore('icons');
  const removedIconIds = new Set<string>();
  let removed = 0;

  for (const id of uniqueIds) {
    const existing = await itemStore.get(id);
    if (!existing) continue;
    await itemStore.delete(id);
    removed++;
    if (existing.iconId) removedIconIds.add(existing.iconId);
  }

  if (removed === 0) {
    await tx.done;
    return 0;
  }

  if (removedIconIds.size) {
    const remainingItems = await itemStore.getAll();
    const stillUsed = new Set(
      remainingItems.map((item) => item.iconId).filter((id): id is string => Boolean(id))
    );
    for (const iconId of removedIconIds) {
      if (!stillUsed.has(iconId)) await iconStore.delete(iconId);
    }
  }

  await bumpPending(tx, removed);
  await bumpRevision(tx);
  await tx.done;
  return removed;
}

export async function moveItemInLibrary(
  dragId: string,
  targetId: string,
  after: boolean
): Promise<Item[]> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const store = tx.objectStore('items');
  const before = sortByKey(await store.getAll());
  const movedBefore = before.find((item) => item.id === dragId);
  if (!movedBefore || dragId === targetId || !before.some((item) => item.id === targetId)) {
    await tx.done;
    return before;
  }
  const updated = moveItemCore(before, dragId, targetId, after);
  const movedAfter = updated.find((item) => item.id === dragId);
  if (!movedAfter || movedAfter.sortKey === movedBefore.sortKey) {
    await tx.done;
    return before;
  }
  await store.put(movedAfter);
  await bumpPending(tx, 1);
  await bumpRevision(tx);
  await tx.done;
  return sortByKey(updated);
}

/* ------------------------------------------------------------------------- */
/* Import / bulk replacement                                                  */
/* ------------------------------------------------------------------------- */

/** Replace the whole local library (used when the user chooses "use directory"). */
export async function replaceLibrary(items: Item[], icons: IconRecord[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const itemStore = tx.objectStore('items');
  const iconStore = tx.objectStore('icons');
  await itemStore.clear();
  await iconStore.clear();
  for (const item of sortByKey(items)) await itemStore.put(item);
  for (const icon of icons) await iconStore.put(icon);
  await tx.objectStore('kv').put(0, KV.mirrorPending);
  await bumpRevision(tx);
  await tx.done;
}

/** Persist a merged library; imported icons are added, local icons are kept. */
export async function saveMergedLibrary(items: Item[], importedIcons: IconRecord[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons', 'kv'], 'readwrite');
  const itemStore = tx.objectStore('items');
  await itemStore.clear();
  for (const item of sortByKey(items)) await itemStore.put(item);
  const iconStore = tx.objectStore('icons');
  for (const icon of importedIcons) await iconStore.put(icon);
  await bumpPending(tx, 1);
  await bumpRevision(tx);
  await tx.done;
}

/* ------------------------------------------------------------------------- */
/* KV + mirror metadata                                                      */
/* ------------------------------------------------------------------------- */

export async function getKv<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get('kv', key)) as T | undefined;
}

export async function setKv<T>(key: string, value: T): Promise<void> {
  const db = await getDb();
  await db.put('kv', value, key);
}

export async function deleteKv(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('kv', key);
}

export async function getMirrorMeta(): Promise<MirrorMeta> {
  const [folderName, pending, lastSyncedAt, lastError] = await Promise.all([
    getKv<string>(KV.mirrorFolderName),
    getKv<number>(KV.mirrorPending),
    getKv<number>(KV.mirrorLastSyncedAt),
    getKv<string>(KV.mirrorLastError)
  ]);
  return {
    folderName: folderName ?? null,
    pending: pending ?? 0,
    lastSyncedAt: lastSyncedAt ?? null,
    lastError: lastError ?? null
  };
}

export async function setMirrorMeta(patch: Partial<MirrorMeta>): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('kv', 'readwrite');
  const store = tx.objectStore('kv');
  if (patch.folderName !== undefined) await store.put(patch.folderName, KV.mirrorFolderName);
  if (patch.pending !== undefined) await store.put(patch.pending, KV.mirrorPending);
  if (patch.lastSyncedAt !== undefined) await store.put(patch.lastSyncedAt, KV.mirrorLastSyncedAt);
  if (patch.lastError !== undefined) await store.put(patch.lastError, KV.mirrorLastError);
  await tx.done;
}

export async function getMirrorSnapshot(): Promise<{ items: Item[]; icons: Record<string, IconRecord> }> {
  const items = await getAllItems();
  const ids = [...new Set(items.map((item) => item.iconId).filter((id): id is string => Boolean(id)))];
  const icons = await getIcons(ids);
  return { items, icons };
}

export async function countLibrary(): Promise<{ items: number; icons: number; tags: number }> {
  const db = await getDb();
  const items = await db.getAll('items');
  const icons = await db.count('icons');
  const tags = new Set<string>();
  for (const item of items) for (const tag of item.tags) tags.add(tag.toLocaleLowerCase());
  return { items: items.length, icons, tags: tags.size };
}

/** Test helper to add items/icons directly. */
export async function __putItemsForTests(items: Item[], icons: IconRecord[] = []): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['items', 'icons'], 'readwrite');
  for (const item of items) await tx.objectStore('items').put(item);
  for (const icon of icons) await tx.objectStore('icons').put(icon);
  await tx.done;
}
