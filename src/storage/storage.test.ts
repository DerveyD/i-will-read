import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Item } from '../core/types';
import {
  __putItemsForTests,
  __resetDbForTests,
  collectIntoLibrary,
  countLibrary,
  createId,
  deleteItem,
  deleteItems,
  getAllItems,
  getIconCount,
  getIcons,
  getMirrorMeta,
  getMirrorSnapshot,
  getKv,
  KV,
  moveItemInLibrary,
  replaceLibrary,
  saveMergedLibrary,
  setMirrorMeta,
  updateItem,
  type IconRecord
} from './db';
import {
  BACKUP_FILE,
  flushMirror,
  LIBRARY_FILE,
  parseLibraryFileText,
  readDirectoryLibrary,
  writeMirror,
  type MirrorSnapshot
} from './mirror';

function makeItem(id: string, url: string, sortKey: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    url,
    urlKey: url,
    title: 'Title ' + id,
    iconId: null,
    tags: [],
    note: '',
    sortKey,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

function pngBlob(label: string): Blob {
  return new Blob([label], { type: 'image/png' });
}

/* Minimal in-memory implementation of the File System Access handles used by mirror.ts. */
class FakeWritable {
  private chunks: Array<string | Blob | Uint8Array> = [];
  constructor(private file: FakeFileHandle) {}
  async write(data: string | Blob | Uint8Array): Promise<void> {
    this.chunks.push(data);
  }
  async close(): Promise<void> {
    const blob = new Blob(this.chunks as BlobPart[]);
    const buffer = await blob.arrayBuffer();
    this.file.data = new Uint8Array(buffer);
    this.file.mime = 'text/plain';
  }
  async abort(): Promise<void> {
    this.chunks = [];
  }
}

class FakeFileHandle {
  kind = 'file' as const;
  data = new Uint8Array();
  mime = 'application/octet-stream';
  constructor(public name: string) {}
  async getFile(): Promise<File> {
    return new File([this.data], this.name, { type: this.mime });
  }
  async createWritable(): Promise<FakeWritable> {
    return new FakeWritable(this);
  }
}

class FakeDirHandle {
  kind = 'directory' as const;
  children = new Map<string, FakeDirHandle | FakeFileHandle>();
  constructor(public name: string) {}
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirHandle> {
    const existing = this.children.get(name);
    if (existing instanceof FakeDirHandle) return existing;
    if (existing) throw Object.assign(new Error('Type mismatch'), { name: 'TypeMismatchError' });
    if (!options?.create) throw Object.assign(new Error('Not found: ' + name), { name: 'NotFoundError' });
    const dir = new FakeDirHandle(name);
    this.children.set(name, dir);
    return dir;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFileHandle> {
    const existing = this.children.get(name);
    if (existing instanceof FakeFileHandle) return existing;
    if (existing) throw Object.assign(new Error('Type mismatch'), { name: 'TypeMismatchError' });
    if (!options?.create) throw Object.assign(new Error('Not found: ' + name), { name: 'NotFoundError' });
    const file = new FakeFileHandle(name);
    this.children.set(name, file);
    return file;
  }
  async queryPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async requestPermission(): Promise<PermissionState> {
    return 'granted';
  }
  async removeEntry(name: string): Promise<void> {
    if (!this.children.has(name)) {
      throw Object.assign(new Error('Not found: ' + name), { name: 'NotFoundError' });
    }
    this.children.delete(name);
  }
  async *values(): AsyncIterableIterator<FakeDirHandle | FakeFileHandle> {
    yield* this.children.values();
  }
}

async function asDirectory(handle: FakeDirHandle): Promise<FileSystemDirectoryHandle> {
  return handle as unknown as FileSystemDirectoryHandle;
}

async function seedThree(): Promise<void> {
  await collectIntoLibrary([
    { url: 'https://a.com/1', title: 'A1' },
    { url: 'https://b.com/2', title: 'B2' },
    { url: 'https://c.com/3', title: 'C3' }
  ]);
}

beforeEach(async () => {
  await __resetDbForTests();
});

describe('collectIntoLibrary', () => {
  it('inserts unique URLs at the top in source order and counts duplicates/unsupported', async () => {
    const result = await collectIntoLibrary([
      { url: 'https://a.com/1', title: 'A1' },
      { url: 'https://a.com/1', title: 'A1 dup' },
      { url: 'chrome://settings', title: 'internal' },
      { url: 'https://b.com/2', title: 'B2' }
    ]);
    expect(result.added).toBe(2);
    expect(result.existing).toBe(1);
    expect(result.skippedUnsupported).toBe(1);
    const items = await getAllItems();
    expect(items.map((i) => i.url)).toEqual(['https://a.com/1', 'https://b.com/2']);
    expect(items[0].title).toBe('A1');
    expect(items[0].tags).toEqual([]);
    expect(items[0].note).toBe('');
    expect(items[0].sortKey < items[1].sortKey).toBe(true);
    expect((await getMirrorMeta()).pending).toBe(2);
    expect(await getKv<number>(KV.revision)).toBe(1);
  });

  it('dedupes against existing items without overwriting user data or bumping pending', async () => {
    await seedThree();
    const first = await getAllItems();
    const target = first.find((i) => i.url === 'https://b.com/2')!;
    await updateItem(target.id, { title: 'My B', note: 'my note', tags: ['设计'] });
    const pendingBefore = (await getMirrorMeta()).pending;
    const revisionBefore = await getKv<number>(KV.revision);

    const result = await collectIntoLibrary([
      { url: 'https://b.com/2', title: 'Collected B' },
      { url: 'https://d.com/4', title: 'D4' }
    ]);
    expect(result.added).toBe(1);
    expect(result.existing).toBe(1);
    const items = await getAllItems();
    const b = items.find((i) => i.url === 'https://b.com/2')!;
    expect(b.title).toBe('My B');
    expect(b.note).toBe('my note');
    expect(b.tags).toEqual(['设计']);
    expect(items.map((i) => i.url)).toEqual(['https://d.com/4', 'https://a.com/1', 'https://b.com/2', 'https://c.com/3']);
    expect((await getMirrorMeta()).pending).toBe(pendingBefore + 1);
    expect(await getKv<number>(KV.revision)).toBe((revisionBefore ?? 0) + 1);
  });

  it('normalizes URLs for dedupe (host case, default port) and keeps hash distinct', async () => {
    const result = await collectIntoLibrary([
      { url: 'https://EXAMPLE.com:443/path', title: 'one' },
      { url: 'https://example.com/path', title: 'two' },
      { url: 'https://example.com/path#section', title: 'three' }
    ]);
    expect(result.added).toBe(2);
    expect(result.existing).toBe(1);
    const items = await getAllItems();
    expect(items.map((i) => i.urlKey)).toEqual([
      'https://example.com/path',
      'https://example.com/path#section'
    ]);
  });

  it('fetches icons only for fresh items, stores them and links iconId', async () => {
    const calls: string[] = [];
    const result = await collectIntoLibrary(
      [
        { url: 'https://a.com/1', title: 'A1' },
        { url: 'https://b.com/2', title: 'B2' },
        { url: 'https://b.com/2', title: 'B2 dup' }
      ],
      {
        fetchIcon: async (url) => {
          calls.push(url);
          return { blob: pngBlob('icon:' + url), mime: 'image/png' };
        }
      }
    );
    expect(result.added).toBe(2);
    expect(calls.sort()).toEqual(['https://a.com/1', 'https://b.com/2']);
    const items = await getAllItems();
    for (const item of items) {
      expect(item.iconId).toBe(item.id);
      const icons = await getIcons([item.iconId!]);
      expect(icons[item.iconId!].mime).toBe('image/png');
      expect(icons[item.iconId!].blob.size).toBeGreaterThan(0);
    }
    expect(await getIconCount()).toBe(2);
  });

  it('passes favIconUrl to the fetcher and refreshes existing icons only when a new icon exists', async () => {
    const calls: Array<{ url: string; favIconUrl?: string }> = [];
    const result = await collectIntoLibrary(
      [{ url: 'https://a.com/1', title: 'A1', favIconUrl: 'https://a.com/favicon.ico' }],
      {
        fetchIcon: async (url, favIconUrl) => {
          calls.push({ url, favIconUrl });
          return { blob: pngBlob('first-icon'), mime: 'image/png' };
        }
      }
    );
    expect(result.added).toBe(1);
    expect(calls).toEqual([{ url: 'https://a.com/1', favIconUrl: 'https://a.com/favicon.ico' }]);
    const first = (await getAllItems())[0];
    expect(first.iconId).toBe(first.id);
    expect(await getIconCount()).toBe(1);

    // Re-collecting without a tab favicon does not call the fetcher or drop the icon.
    const second = await collectIntoLibrary([{ url: 'https://a.com/1', title: 'A1' }], {
      fetchIcon: async (url, favIconUrl) => {
        calls.push({ url, favIconUrl });
        return { blob: pngBlob('should-not-be-used'), mime: 'image/png' };
      }
    });
    expect(second.existing).toBe(1);
    expect(calls).toHaveLength(1);
    let item = (await getAllItems())[0];
    expect(item.iconId).toBe(first.iconId);
    expect((await getIcons([item.iconId!]))[item.iconId!].blob.size).toBe(pngBlob('first-icon').size);

    // Re-collecting with a new favicon URL refreshes the existing icon.
    const third = await collectIntoLibrary(
      [{ url: 'https://a.com/1', title: 'A1', favIconUrl: 'https://a.com/new-icon.ico' }],
      {
        fetchIcon: async (url, favIconUrl) => {
          calls.push({ url, favIconUrl });
          return { blob: pngBlob('second-icon'), mime: 'image/png' };
        }
      }
    );
    expect(third.existing).toBe(1);
    expect(calls[calls.length - 1]).toEqual({
      url: 'https://a.com/1',
      favIconUrl: 'https://a.com/new-icon.ico'
    });
    item = (await getAllItems())[0];
    expect(item.iconId).toBeTruthy();
    const refreshed = (await getIcons([item.iconId!]))[item.iconId!];
    expect(refreshed.blob.size).toBe(pngBlob('second-icon').size);
    expect(await getIconCount()).toBe(1);
  });

  it('tolerates failing icon fetches and uses fallback titles', async () => {
    const result = await collectIntoLibrary(
      [{ url: 'https://www.example.com/x', title: '   ' }],
      {
        fetchIcon: async () => {
          throw new Error('offline');
        }
      }
    );
    expect(result.added).toBe(1);
    const items = await getAllItems();
    expect(items[0].iconId).toBeNull();
    expect(items[0].title).toBe('example.com');
    expect(await getIconCount()).toBe(0);
  });

  it('fills only an empty existing title on duplicate collection', async () => {
    await __putItemsForTests([
      makeItem('i1', 'https://empty.com/', 'a0', { title: '', urlKey: 'https://empty.com/' })
    ]);
    const result = await collectIntoLibrary([{ url: 'https://empty.com/', title: 'New title' }]);
    expect(result.added).toBe(0);
    expect(result.existing).toBe(1);
    expect(result.filled).toBe(1);
    const items = await getAllItems();
    expect(items[0].title).toBe('empty.com');
    expect((await getMirrorMeta()).pending).toBe(1);
  });

  it('keeps unique urlKey enforced when items were seeded directly', async () => {
    await __putItemsForTests([makeItem('i1', 'https://x.com/', 'a0')]);
    await collectIntoLibrary([{ url: 'https://x.com/', title: 'X' }]);
    const items = await getAllItems();
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('i1');
  });
});

describe('item mutations', () => {
  it('updates title, note, tags and bumps mirror pending/revision', async () => {
    await seedThree();
    const item = (await getAllItems())[0];
    const updated = await updateItem(item.id, {
      title: '  New title  ',
      note: '  line 1\nline 2  ',
      tags: ['设计', '设计', '', '稍后读', 'x'.repeat(25)]
    });
    expect(updated?.title).toBe('New title');
    expect(updated?.note).toBe('line 1\nline 2');
    expect(updated?.tags).toEqual(['设计', '稍后读']);
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(item.updatedAt);
    const pending = (await getMirrorMeta()).pending;
    expect(pending).toBe(4);
    expect(await updateItem('missing', { title: 'x' })).toBeNull();
  });

  it('falls back to the domain when a title update is blank', async () => {
    await __putItemsForTests([makeItem('i1', 'https://www.example.org/a', 'a0', { urlKey: 'https://www.example.org/a' })]);
    const updated = await updateItem('i1', { title: '   ' });
    expect(updated?.title).toBe('example.org');
  });

  it('deletes an item and its icon when no longer referenced', async () => {
    await collectIntoLibrary([{ url: 'https://a.com/1', title: 'A1' }], {
      fetchIcon: async () => ({ blob: pngBlob('icon'), mime: 'image/png' })
    });
    const item = (await getAllItems())[0];
    expect(await getIconCount()).toBe(1);
    expect(await deleteItem(item.id)).toBe(true);
    expect(await getAllItems()).toHaveLength(0);
    expect(await getIconCount()).toBe(0);
    expect(await deleteItem('missing')).toBe(false);
  });
});

describe('deleteItems', () => {
  it('deletes multiple items in one transaction and cleans up only unused icons', async () => {
    const items = [
      makeItem('a1', 'https://a.com/1', 'a0', { urlKey: 'https://a.com/1', iconId: 'shared' }),
      makeItem('a2', 'https://a.com/2', 'a1', { urlKey: 'https://a.com/2', iconId: 'shared' }),
      makeItem('a3', 'https://a.com/3', 'a2', { urlKey: 'https://a.com/3', iconId: 'unique' }),
      makeItem('a4', 'https://a.com/4', 'a3', { urlKey: 'https://a.com/4', iconId: null })
    ];
    const icons: IconRecord[] = [
      { id: 'shared', blob: pngBlob('shared'), mime: 'image/png' },
      { id: 'unique', blob: pngBlob('unique'), mime: 'image/png' }
    ];
    await __putItemsForTests(items, icons);
    await setMirrorMeta({ pending: 0 });
    const revisionBefore = (await getKv<number>(KV.revision)) ?? 0;

    const removed = await deleteItems(['a1', 'a3', 'missing']);
    expect(removed).toBe(2);
    expect((await getAllItems()).map((i) => i.id)).toEqual(['a2', 'a4']);
    const remainingIcons = await getIcons(['shared', 'unique']);
    expect(Object.keys(remainingIcons)).toEqual(['shared']);
    expect((await getMirrorMeta()).pending).toBe(2);
    expect((await getKv<number>(KV.revision)) ?? 0).toBe(revisionBefore + 1);

    expect(await deleteItems(['a2'])).toBe(1);
    expect(await getIcons(['shared'])).toEqual({});
    expect((await getMirrorMeta()).pending).toBe(3);
  });

  it('is a no-op for empty or missing id lists', async () => {
    await collectIntoLibrary([{ url: 'https://a.com/1', title: 'A' }]);
    const pending = (await getMirrorMeta()).pending;
    const revision = await getKv<number>(KV.revision);
    expect(await deleteItems([])).toBe(0);
    expect(await deleteItems(['missing', 'also-missing'])).toBe(0);
    expect((await getAllItems()).length).toBe(1);
    expect((await getMirrorMeta()).pending).toBe(pending);
    expect(await getKv<number>(KV.revision)).toBe(revision);
  });
});

describe('moveItemInLibrary', () => {
  it('reorders using fractional keys and persists only the moved item', async () => {
    await seedThree();
    const before = await getAllItems();
    const [a, b, c] = before;
    const after = await moveItemInLibrary(c.id, a.id, true);
    expect(after.map((i) => i.url)).toEqual(['https://a.com/1', 'https://c.com/3', 'https://b.com/2']);
    expect(after[1].sortKey > a.sortKey).toBe(true);
    expect(after[1].sortKey < b.sortKey).toBe(true);
    expect((await getMirrorMeta()).pending).toBe(4);
    const stored = await getAllItems();
    expect(stored.map((i) => i.id)).toEqual(after.map((i) => i.id));
  });

  it('moves to the front and to the end', async () => {
    await seedThree();
    const [a, , c] = await getAllItems();
    const cFirst = await moveItemInLibrary(c.id, a.id, false);
    expect(cFirst.map((i) => i.url)[0]).toBe('https://c.com/3');
    const front = await getAllItems();
    const aLast = await moveItemInLibrary(front[0].id, front[front.length - 1].id, true);
    expect(aLast[aLast.length - 1].url).toBe('https://c.com/3');
  });

  it('is a no-op for same/missing ids', async () => {
    await seedThree();
    const before = await getAllItems();
    const pending = (await getMirrorMeta()).pending;
    const same = await moveItemInLibrary(before[0].id, before[0].id, true);
    expect(same.map((i) => i.id)).toEqual(before.map((i) => i.id));
    await moveItemInLibrary('missing', before[1].id, true);
    await moveItemInLibrary(before[1].id, 'missing', true);
    expect((await getMirrorMeta()).pending).toBe(pending);
  });
});

describe('bulk import + metadata helpers', () => {
  it('replaceLibrary clears existing items/icons and resets pending', async () => {
    await collectIntoLibrary([{ url: 'https://old.com/', title: 'Old' }], {
      fetchIcon: async () => ({ blob: pngBlob('old'), mime: 'image/png' })
    });
    const imported = [
      makeItem('new1', 'https://new.com/1', 'a1', { urlKey: 'https://new.com/1' }),
      makeItem('new2', 'https://new.com/2', 'a2', { urlKey: 'https://new.com/2' })
    ];
    const icon: IconRecord = { id: 'new1', blob: pngBlob('new'), mime: 'image/png' };
    await replaceLibrary(imported, [icon]);
    const items = await getAllItems();
    expect(items.map((i) => i.id)).toEqual(['new1', 'new2']);
    expect(await getIconCount()).toBe(1);
    expect((await getMirrorMeta()).pending).toBe(0);
  });

  it('saveMergedLibrary replaces items, adds icons and bumps pending', async () => {
    await collectIntoLibrary([{ url: 'https://local.com/', title: 'Local' }], {
      fetchIcon: async () => ({ blob: pngBlob('local'), mime: 'image/png' })
    });
    const local = (await getAllItems())[0];
    const merged = [
      local,
      { ...makeItem('imported1', 'https://dir.com/', 'b0', { iconId: 'imported1' }), urlKey: 'https://dir.com/' }
    ];
    await saveMergedLibrary(merged, [{ id: 'imported1', blob: pngBlob('dir'), mime: 'image/png' }]);
    const items = await getAllItems();
    expect(items.map((i) => i.id)).toEqual([local.id, 'imported1']);
    expect(await getIconCount()).toBe(2);
    expect((await getMirrorMeta()).pending).toBe(2);
  });

  it('reads and writes mirror metadata', async () => {
    expect(await getMirrorMeta()).toEqual({ folderName: null, pending: 0, lastSyncedAt: null, lastError: null });
    await setMirrorMeta({ folderName: 'Books', pending: 3, lastSyncedAt: 123, lastError: 'oops' });
    expect(await getMirrorMeta()).toEqual({ folderName: 'Books', pending: 3, lastSyncedAt: 123, lastError: 'oops' });
    await setMirrorMeta({ pending: 0, lastError: null });
    expect(await getMirrorMeta()).toEqual({ folderName: 'Books', pending: 0, lastSyncedAt: 123, lastError: null });
  });

  it('countLibrary reports items, icons and distinct tags', async () => {
    await seedThree();
    await collectIntoLibrary([{ url: 'https://tag.com/', title: 'Tagged' }], {
      fetchIcon: async () => ({ blob: pngBlob('t'), mime: 'image/png' })
    });
    const items = await getAllItems();
    await updateItem(items[0].id, { tags: ['设计', '前端'] });
    await updateItem(items[1].id, { tags: ['设计'] });
    const counts = await countLibrary();
    expect(counts).toEqual({ items: 4, icons: 1, tags: 2 });
  });
});

describe('mirror file format', () => {
  it('writes bookmarks.json + icons, backs up the previous valid file, and round-trips', async () => {
    const dir = new FakeDirHandle('library');
    const handle = await asDirectory(dir);
    const itemA = makeItem('a1', 'https://a.com/1', 'a0', {
      title: 'A one',
      tags: ['设计'],
      note: 'note a',
      iconId: 'a1',
      createdAt: 100,
      updatedAt: 200
    });
    itemA.urlKey = 'https://a.com/1';
    const itemB = makeItem('b1', 'https://b.com/2', 'a1', { urlKey: 'https://b.com/2' });
    const snapshot1: MirrorSnapshot = {
      items: [itemA, itemB],
      icons: { a1: { id: 'a1', blob: pngBlob('pngdata'), mime: 'image/png' } }
    };

    const first = await writeMirror(handle, snapshot1);
    expect(first).toEqual({ itemCount: 2, iconCount: 1, wroteBackup: false });
    const main = await dir.getFileHandle(LIBRARY_FILE);
    const text1 = await (await main.getFile()).text();
    const parsed = JSON.parse(text1);
    expect(parsed.schema).toBe(1);
    expect(parsed.app).toBe('i-will-read');
    expect(parsed.items.map((i: { url: string }) => i.url)).toEqual(['https://a.com/1', 'https://b.com/2']);
    expect(parsed.items[0]).toMatchObject({
      id: 'a1',
      title: 'A one',
      icon: 'icons/a1.png',
      tags: ['设计'],
      note: 'note a',
      createdAt: 100,
      updatedAt: 200
    });
    expect(parsed.items[1].icon).toBeNull();
    const iconFile = await (await dir.getDirectoryHandle('icons')).getFileHandle('a1.png');
    expect(await (await iconFile.getFile()).text()).toBe('pngdata');
    await expect(dir.getFileHandle(BACKUP_FILE)).rejects.toMatchObject({ name: 'NotFoundError' });

    // Second write with a removed/added item should back up the first valid file.
    const itemC = makeItem('c1', 'https://c.com/3', 'a2', { urlKey: 'https://c.com/3' });
    const snapshot2: MirrorSnapshot = { items: [itemA, itemC], icons: snapshot1.icons };
    const second = await writeMirror(handle, snapshot2);
    expect(second.wroteBackup).toBe(true);
    const backupText = await (await (await dir.getFileHandle(BACKUP_FILE)).getFile()).text();
    expect(backupText).toBe(text1);

    // Round-trip: directory -> local read model.
    const read = await readDirectoryLibrary(handle);
    expect(read.exists).toBe(true);
    expect(read.valid).toBe(true);
    expect(read.items.map((i) => i.url)).toEqual(['https://a.com/1', 'https://c.com/3']);
    expect(read.items[0].title).toBe('A one');
    expect(read.items[0].tags).toEqual(['设计']);
    expect(read.items[0].note).toBe('note a');
    expect(read.items[0].iconId).toBe(read.items[0].id);
    expect(read.icons).toHaveLength(1);
    expect(await read.icons[0].blob.text()).toBe('pngdata');
    expect(read.items[1].iconId).toBeNull();
    expect(read.items[0].sortKey < read.items[1].sortKey).toBe(true);
    expect(read.items[0].id).not.toBe('a1');
  });

  it('cleans stale icon files while preserving icons referenced by the active backup', async () => {
    const dir = new FakeDirHandle('library');
    const handle = await asDirectory(dir);
    const itemA = makeItem('a1', 'https://a.com/1', 'a0', { urlKey: 'https://a.com/1', iconId: 'a1' });
    const itemB = makeItem('b1', 'https://b.com/2', 'a1', { urlKey: 'https://b.com/2', iconId: 'b1' });
    const icons = {
      a1: { id: 'a1', blob: pngBlob('a-icon'), mime: 'image/png' },
      b1: { id: 'b1', blob: pngBlob('b-icon'), mime: 'image/png' }
    };
    const iconsDir = await dir.getDirectoryHandle('icons', { create: true });
    const writeFake = async (name: string, text: string) => {
      const h = await iconsDir.getFileHandle(name, { create: true });
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
    };
    await writeFake('orphan.png', 'old');
    await writeFake('readme.txt', 'keep me');
    await iconsDir.getDirectoryHandle('nested', { create: true });
    const names = async () => {
      const out: string[] = [];
      for await (const entry of iconsDir.values()) out.push(entry.name);
      return out.sort();
    };

    await writeMirror(handle, { items: [itemA, itemB], icons });
    expect(await names()).toEqual(['a1.png', 'b1.png', 'nested', 'readme.txt']);

    // Removing B makes the previous main (referencing b1) the fresh backup.
    await writeMirror(handle, { items: [itemA], icons });
    let backup = JSON.parse(await (await (await dir.getFileHandle(BACKUP_FILE)).getFile()).text());
    expect(backup.items.map((i: { icon: string | null }) => i.icon)).toEqual(['icons/a1.png', 'icons/b1.png']);
    expect(await names()).toEqual(['a1.png', 'b1.png', 'nested', 'readme.txt']);

    // Next sync rotates the backup to the state without B; b1.png is now stale.
    await writeMirror(handle, { items: [itemA], icons });
    backup = JSON.parse(await (await (await dir.getFileHandle(BACKUP_FILE)).getFile()).text());
    expect(backup.items.map((i: { icon: string | null }) => i.icon)).toEqual(['icons/a1.png']);
    expect(await names()).toEqual(['a1.png', 'nested', 'readme.txt']);
    await expect(iconsDir.getFileHandle('b1.png')).rejects.toMatchObject({ name: 'NotFoundError' });
  });

  it('overwrites an icon file when its bytes change under the same icon name', async () => {
    const dir = new FakeDirHandle('library');
    const handle = await asDirectory(dir);
    const item = makeItem('a1', 'https://a.com/1', 'a0', { urlKey: 'https://a.com/1', iconId: 'a1' });
    const icons1 = { a1: { id: 'a1', blob: pngBlob('old-icon'), mime: 'image/png' } };
    const icons2 = { a1: { id: 'a1', blob: pngBlob('new-icon'), mime: 'image/png' } };
    await writeMirror(handle, { items: [item], icons: icons1 });
    const iconsDir = await dir.getDirectoryHandle('icons');
    expect(await (await (await iconsDir.getFileHandle('a1.png')).getFile()).text()).toBe('old-icon');
    await writeMirror(handle, { items: [item], icons: icons2 });
    expect(await (await (await iconsDir.getFileHandle('a1.png')).getFile()).text()).toBe('new-icon');
  });

  it('keeps icons referenced by an existing backup when no new backup is written', async () => {
    const dir = new FakeDirHandle('library');
    const handle = await asDirectory(dir);
    const iconsDir = await dir.getDirectoryHandle('icons', { create: true });
    const writeFile = async (parent: FakeDirHandle, name: string, text: string) => {
      const h = await parent.getFileHandle(name, { create: true });
      const w = await h.createWritable();
      await w.write(text);
      await w.close();
    };
    await writeFile(iconsDir, 'backup.png', 'backup-icon');
    await writeFile(iconsDir, 'stale.png', 'stale-icon');
    await writeFile(
      dir,
      BACKUP_FILE,
      JSON.stringify({
        schema: 1,
        app: 'i-will-read',
        items: [{ url: 'https://old.com/', title: 'Old', icon: 'icons/backup.png' }]
      })
    );
    await writeFile(dir, LIBRARY_FILE, '{broken');
    const result = await writeMirror(handle, { items: [], icons: {} });
    expect(result.wroteBackup).toBe(false);
    await expect(iconsDir.getFileHandle('backup.png')).resolves.toBeTruthy();
    await expect(iconsDir.getFileHandle('stale.png')).rejects.toMatchObject({ name: 'NotFoundError' });
  });

  it('does not back up a corrupt previous main file', async () => {
    const dir = new FakeDirHandle('library');
    const handle = await asDirectory(dir);
    const main = await dir.getFileHandle(LIBRARY_FILE, { create: true });
    const writable = await main.createWritable();
    await writable.write('{not json');
    await writable.close();
    const result = await writeMirror(handle, { items: [], icons: {} });
    expect(result).toEqual({ itemCount: 0, iconCount: 0, wroteBackup: false });
    expect(JSON.parse(await (await main.getFile()).text()).items).toEqual([]);
  });

  it('reports missing and invalid files distinctly', async () => {
    const empty = new FakeDirHandle('empty');
    const missing = await readDirectoryLibrary(await asDirectory(empty));
    expect(missing).toMatchObject({ exists: false, valid: false, items: [], icons: [] });

    const bad = new FakeDirHandle('bad');
    const file = await bad.getFileHandle(LIBRARY_FILE, { create: true });
    const w = await file.createWritable();
    await w.write('not json');
    await w.close();
    const invalid = await readDirectoryLibrary(await asDirectory(bad));
    expect(invalid.exists).toBe(true);
    expect(invalid.valid).toBe(false);
    expect(invalid.error).toContain('JSON');

    const wrongApp = new FakeDirHandle('wrong');
    const f2 = await wrongApp.getFileHandle(LIBRARY_FILE, { create: true });
    const w2 = await f2.createWritable();
    await w2.write(JSON.stringify({ schema: 1, app: 'other', items: [] }));
    await w2.close();
    const wrong = await readDirectoryLibrary(await asDirectory(wrongApp));
    expect(wrong.valid).toBe(false);
    expect(wrong.error).toContain('I Will Read');
  });

  it('sanitizes imported items: skips invalid/duplicate URLs and unsafe icon paths', async () => {
    const dir = new FakeDirHandle('crafted');
    const handle = await asDirectory(dir);
    const file = await dir.getFileHandle(LIBRARY_FILE, { create: true });
    const w = await file.createWritable();
    await w.write(
      JSON.stringify({
        schema: 1,
        app: 'i-will-read',
        items: [
          { url: 'chrome://settings', title: 'bad' },
          { url: 'https://ok.com/a', title: '', tags: ['x', 'x', 3, 'y'.repeat(30)], note: 5, icon: 'icons/../../secret.png' },
          { url: 'https://OK.com:443/a', title: 'dup' },
          { url: 'https://ok.com/b', title: 'B', tags: 'no', createdAt: 'nope' },
          'not an object'
        ]
      })
    );
    await w.close();
    const read = await readDirectoryLibrary(handle);
    expect(read.valid).toBe(true);
    expect(read.items.map((i) => i.url)).toEqual(['https://ok.com/a', 'https://ok.com/b']);
    expect(read.items[0].title).toBe('ok.com');
    expect(read.items[0].tags).toEqual(['x']);
    expect(read.items[0].note).toBe('');
    expect(read.items[0].iconId).toBeNull();
    expect(read.items[1].tags).toEqual([]);
    expect(typeof read.items[1].createdAt).toBe('number');
    expect(read.icons).toEqual([]);
  });

  it('parseLibraryFileText validates structure', () => {
    expect(parseLibraryFileText('{}').valid).toBe(false);
    expect(parseLibraryFileText(JSON.stringify({ schema: 2, app: 'i-will-read', items: [] })).valid).toBe(false);
    expect(parseLibraryFileText(JSON.stringify({ schema: 1, app: 'i-will-read', items: [] })).valid).toBe(true);
    expect(parseLibraryFileText(JSON.stringify({ schema: 1, items: [{ url: 'https://a.com' }] })).valid).toBe(true);
  });
});

describe('flushMirror without a directory handle', () => {
  it('returns no-handle and keeps pending untouched', async () => {
    await collectIntoLibrary([{ url: 'https://a.com/', title: 'A' }]);
    const outcome = await flushMirror();
    expect(outcome.synced).toBe(false);
    expect(outcome.reason).toBe('no-handle');
    expect(outcome.pendingAfter).toBe(1);
  });
});

describe('ids', () => {
  it('creates unique prefixed ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createId('it')));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id.startsWith('it_')).toBe(true);
  });

  it('snapshot helper only loads referenced icons', async () => {
    await collectIntoLibrary([{ url: 'https://a.com/1', title: 'A1' }], {
      fetchIcon: async () => ({ blob: pngBlob('a'), mime: 'image/png' })
    });
    const snap = await getMirrorSnapshot();
    expect(snap.items).toHaveLength(1);
    expect(Object.keys(snap.icons)).toHaveLength(1);
  });
});
