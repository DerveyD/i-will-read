import { mergeLibraries } from '../core/merge';
import { keysForAppend, sortByKey } from '../core/sort';
import { normalizeTagList } from '../core/tags';
import type { Item } from '../core/types';
import { normalizeHttpUrl, titleFallback, urlKey } from '../core/url';
import {
  createId,
  deleteKv,
  getAllItems,
  getMirrorMeta,
  getMirrorSnapshot,
  getKv,
  KV,
  replaceLibrary,
  saveMergedLibrary,
  setKv,
  setMirrorMeta,
  type IconRecord
} from './db';

export const LIBRARY_FILE = 'bookmarks.json';
export const BACKUP_FILE = 'bookmarks.backup.json';
export const ICONS_DIR = 'icons';
export const SCHEMA_VERSION = 1;
export const APP_ID = 'i-will-read';

export type MirrorPermission = 'granted' | 'prompt' | 'denied' | 'missing';

export interface DirectoryFileItem {
  id?: string;
  title?: unknown;
  url?: unknown;
  icon?: unknown;
  tags?: unknown;
  note?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReadDirectoryResult {
  exists: boolean;
  valid: boolean;
  raw?: string;
  error?: string;
  items: Item[];
  icons: IconRecord[];
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isNotFound(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: string }).name === 'NotFoundError';
}

function extensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('svg')) return 'svg';
  if (lower.includes('icon')) return 'ico';
  if (lower.includes('gif')) return 'gif';
  return 'png';
}

function mimeForExtension(ext: string): string {
  switch (ext.toLowerCase()) {
    case 'webp':
      return 'image/webp';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'svg':
      return 'image/svg+xml';
    case 'ico':
      return 'image/x-icon';
    case 'gif':
      return 'image/gif';
    default:
      return 'image/png';
  }
}

export function parseLibraryFileText(text: string): {
  valid: boolean;
  error?: string;
  items: DirectoryFileItem[];
} {
  try {
    const data = JSON.parse(text) as { schema?: unknown; app?: unknown; items?: unknown };
    if (!data || typeof data !== 'object' || !Array.isArray(data.items)) {
      return { valid: false, error: '文件结构不是预期的 bookmarks.json', items: [] };
    }
    if (data.app !== undefined && data.app !== APP_ID) {
      return { valid: false, error: '文件不是 I Will Read 的备份', items: [] };
    }
    if (data.schema !== undefined && data.schema !== SCHEMA_VERSION) {
      return { valid: false, error: '备份文件版本较新或无法识别（schema ' + String(data.schema) + '）', items: [] };
    }
    return {
      valid: true,
      items: (data.items as unknown[]).filter((entry): entry is DirectoryFileItem => !!entry && typeof entry === 'object')
    };
  } catch {
    return { valid: false, error: 'bookmarks.json 不是有效的 JSON', items: [] };
  }
}

async function readTextFileIfExists(dir: FileSystemDirectoryHandle, name: string): Promise<string | null> {
  try {
    const fileHandle = await dir.getFileHandle(name);
    const file = await fileHandle.getFile();
    return await file.text();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function writeTextFile(dir: FileSystemDirectoryHandle, name: string, text: string): Promise<void> {
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(text);
  await writable.close();
}

/** Validate that an icon path is a safe single file inside our icons/ folder. */
function iconFileNameFromPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.length !== 2 || parts[0] !== ICONS_DIR) return null;
  const fileName = parts[1];
  if (!fileName || fileName.includes('..') || fileName.includes('\\')) return null;
  return fileName;
}

async function readIconFromDirectory(
  dir: FileSystemDirectoryHandle,
  rawPath: unknown,
  iconId: string
): Promise<IconRecord | null> {
  const fileName = iconFileNameFromPath(rawPath);
  if (!fileName) return null;
  try {
    const iconsDir = await dir.getDirectoryHandle(ICONS_DIR);
    const fileHandle = await iconsDir.getFileHandle(fileName);
    const file = await fileHandle.getFile();
    if (!file.size) return null;
    const ext = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.') + 1) : 'png';
    const mime = file.type || mimeForExtension(ext);
    return { id: iconId, blob: file, mime };
  } catch {
    return null;
  }
}

/**
 * Read bookmarks.json (and referenced icons) from a directory. Every imported
 * item gets a fresh local id and sort key; invalid URLs / duplicate URLs within
 * the file are dropped.
 */
export async function readDirectoryLibrary(dir: FileSystemDirectoryHandle): Promise<ReadDirectoryResult> {
  const raw = await readTextFileIfExists(dir, LIBRARY_FILE);
  if (raw === null) {
    return { exists: false, valid: false, items: [], icons: [] };
  }
  const parsed = parseLibraryFileText(raw);
  if (!parsed.valid) {
    return { exists: true, valid: false, raw, error: parsed.error, items: [], icons: [] };
  }

  const now = Date.now();
  const items: Item[] = [];
  const icons: IconRecord[] = [];
  const seen = new Set<string>();
  const keys = keysForAppend(null, parsed.items.length);

  for (let i = 0; i < parsed.items.length; i++) {
    const entry = parsed.items[i];
    const normalized = normalizeHttpUrl(typeof entry.url === 'string' ? entry.url : '');
    if (!normalized) continue;
    const key = urlKey(normalized);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const id = createId('it');
    const icon = await readIconFromDirectory(dir, entry.icon, id);
    if (icon) icons.push(icon);

    const title = typeof entry.title === 'string' ? entry.title.trim() : '';
    const note = typeof entry.note === 'string' ? entry.note.trim() : '';
    const createdAt = typeof entry.createdAt === 'number' && Number.isFinite(entry.createdAt) ? entry.createdAt : now;
    const updatedAt = typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) ? entry.updatedAt : now;

    items.push({
      id,
      url: normalized,
      urlKey: key,
      title: title || titleFallback(normalized),
      iconId: icon ? icon.id : null,
      tags: normalizeTagList(entry.tags),
      note,
      sortKey: keys[items.length],
      createdAt,
      updatedAt
    });
  }

  return { exists: true, valid: true, raw, items, icons };
}

export interface MirrorSnapshot {
  items: Item[];
  icons: Record<string, IconRecord>;
}

const ICON_FILE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'svg', 'ico', 'gif']);

function isIconFileName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return false;
  return ICON_FILE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Add icon file names referenced by a bookmarks JSON text (current or backup). */
function collectReferencedIconFiles(raw: string | null | undefined): Set<string> {
  const names = new Set<string>();
  if (!raw || !raw.trim()) return names;
  const parsed = parseLibraryFileText(raw);
  if (!parsed.valid) return names;
  for (const item of parsed.items) {
    const fileName = iconFileNameFromPath(item.icon);
    if (fileName) names.add(fileName);
  }
  return names;
}

async function writeIconFileIfNeeded(
  iconsDir: FileSystemDirectoryHandle,
  fileName: string,
  icon: IconRecord
): Promise<void> {
  try {
    const existingHandle = await iconsDir.getFileHandle(fileName);
    const existingFile = await existingHandle.getFile();
    if (existingFile.size === icon.blob.size) {
      const [existingBytes, newBytes] = await Promise.all([
        existingFile.arrayBuffer(),
        icon.blob.arrayBuffer()
      ]);
      if (bytesEqual(new Uint8Array(existingBytes), new Uint8Array(newBytes))) return;
    }
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  const fileHandle = await iconsDir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(icon.blob);
  await writable.close();
}

/** Remove icon files no longer referenced by current bookmarks.json or the backup. */
async function cleanupUnusedIconFiles(
  iconsDir: FileSystemDirectoryHandle,
  keepFileNames: Set<string>
): Promise<void> {
  const stale: string[] = [];
  for await (const entry of iconsDir.values()) {
    if (entry.kind !== 'file') continue;
    if (keepFileNames.has(entry.name)) continue;
    if (!isIconFileName(entry.name)) continue;
    stale.push(entry.name);
  }
  for (const name of stale) {
    try {
      await iconsDir.removeEntry(name);
    } catch {
      /* cleanup is best-effort; the next sync retries */
    }
  }
}

/**
 * Write the full library to the chosen directory:
 * 1. icon files for the current library (updated when their bytes changed)
 * 2. backup of the previous valid bookmarks.json
 * 3. new bookmarks.json
 * 4. remove icon files no longer referenced by the current file or the active backup
 */
export async function writeMirror(
  dir: FileSystemDirectoryHandle,
  snapshot: MirrorSnapshot
): Promise<{ itemCount: number; iconCount: number; wroteBackup: boolean }> {
  const iconsDir = await dir.getDirectoryHandle(ICONS_DIR, { create: true });
  const iconPaths = new Map<string, string>();
  const currentIconFiles = new Set<string>();
  let iconCount = 0;

  for (const item of sortByKey(snapshot.items)) {
    if (!item.iconId) continue;
    const icon = snapshot.icons[item.iconId];
    if (!icon) continue;
    const fileName = item.iconId + '.' + extensionForMime(icon.mime);
    const relativePath = ICONS_DIR + '/' + fileName;
    await writeIconFileIfNeeded(iconsDir, fileName, icon);
    iconPaths.set(item.id, relativePath);
    currentIconFiles.add(fileName);
    iconCount++;
  }

  const previousRaw = await readTextFileIfExists(dir, LIBRARY_FILE);
  let wroteBackup = false;
  let backupRaw: string | null = null;
  if (previousRaw !== null && previousRaw.trim()) {
    const previous = parseLibraryFileText(previousRaw);
    if (previous.valid) {
      await writeTextFile(dir, BACKUP_FILE, previousRaw);
      wroteBackup = true;
      backupRaw = previousRaw;
    }
  }
  if (!wroteBackup) {
    // No new backup is written; keep whatever the existing backup references.
    backupRaw = await readTextFileIfExists(dir, BACKUP_FILE).catch(() => null);
  }

  const payload = {
    schema: SCHEMA_VERSION,
    app: APP_ID,
    updatedAt: new Date().toISOString(),
    items: sortByKey(snapshot.items).map((item) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      icon: item.iconId ? iconPaths.get(item.id) ?? null : null,
      tags: item.tags,
      note: item.note,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    }))
  };

  await writeTextFile(dir, LIBRARY_FILE, JSON.stringify(payload, null, 2) + '\n');

  // Clean icons no longer referenced by the freshly written current file or the
  // active backup. Icons that only the previous backup references are removed
  // after the next backup rotation.
  const keepIconFiles = new Set<string>(currentIconFiles);
  for (const name of collectReferencedIconFiles(backupRaw)) keepIconFiles.add(name);
  await cleanupUnusedIconFiles(iconsDir, keepIconFiles);

  return { itemCount: payload.items.length, iconCount, wroteBackup };
}

/* ------------------------------------------------------------------------- */
/* Directory handle + permission                                             */
/* ------------------------------------------------------------------------- */

export async function getDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  return (await getKv<FileSystemDirectoryHandle>(KV.dirHandle)) ?? null;
}

export async function checkDirectoryPermission(handle: FileSystemDirectoryHandle): Promise<MirrorPermission> {
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
}

export async function requestDirectoryPermission(handle: FileSystemDirectoryHandle): Promise<MirrorPermission> {
  try {
    return await handle.requestPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
}

export async function pickDirectory(): Promise<FileSystemDirectoryHandle> {
  if (typeof window === 'undefined' || typeof window.showDirectoryPicker !== 'function') {
    throw new Error('当前浏览器不支持选择文件夹，请使用新版 Chrome 或 Edge');
  }
  return window.showDirectoryPicker({ id: 'i-will-read-library', mode: 'readwrite' });
}

export async function persistDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  await setKv(KV.dirHandle, handle);
  await setMirrorMeta({ folderName: handle.name, lastSyncedAt: null, lastError: null });
}

export async function disconnectDirectory(): Promise<void> {
  await deleteKv(KV.dirHandle);
  await setMirrorMeta({ folderName: null, pending: 0, lastSyncedAt: null, lastError: null });
}

/* ------------------------------------------------------------------------- */
/* Import decisions                                                          */
/* ------------------------------------------------------------------------- */

export type ImportDecision = 'merge' | 'use-directory' | 'overwrite';

export interface ImportOutcome {
  synced: boolean;
  message: string;
  error?: string;
}

/**
 * Commit a directory choice after the user picked an existing library.
 * The new handle only becomes the saved directory once a decision is applied.
 */
export async function applyDirectoryDecision(
  handle: FileSystemDirectoryHandle,
  decision: ImportDecision,
  reading?: ReadDirectoryResult
): Promise<ImportOutcome> {
  if (decision === 'use-directory') {
    if (!reading || !reading.valid) throw new Error('目录中没有可用的书签数据');
    await persistDirectoryHandle(handle);
    await replaceLibrary(reading.items, reading.icons);
    await setMirrorMeta({ folderName: handle.name, pending: 0, lastSyncedAt: Date.now(), lastError: null });
    return { synced: true, message: '已用目录中的 ' + reading.items.length + ' 条收藏替换本地数据' };
  }

  if (decision === 'merge') {
    if (!reading || !reading.valid) throw new Error('目录中没有可合并的数据');
    const local = await getAllItems();
    const { items: merged } = mergeLibraries(local, reading.items);
    await saveMergedLibrary(merged, reading.icons);
    await persistDirectoryHandle(handle);
    const outcome = await flushMirror();
    return {
      synced: outcome.synced,
      message: '已合并：本地 ' + local.length + ' 条，目录 ' + reading.items.length + ' 条，共 ' + merged.length + ' 条',
      error: outcome.error
    };
  }

  // overwrite: keep the local library and replace the directory contents
  await persistDirectoryHandle(handle);
  const outcome = await flushMirror();
  return {
    synced: outcome.synced,
    message: '已用本地数据覆盖目录',
    error: outcome.error
  };
}

/* ------------------------------------------------------------------------- */
/* Mirror flushing                                                           */
/* ------------------------------------------------------------------------- */

export interface FlushOutcome {
  synced: boolean;
  reason?: 'no-handle' | 'permission' | 'error';
  error?: string;
  pendingAfter: number;
}

let flushChain: Promise<unknown> = Promise.resolve();

/**
 * Serialize mirror writes. Each write subtracts the pending changes it started
 * with, so edits made while a write is in flight stay pending for the next one.
 */
export function flushMirror(): Promise<FlushOutcome> {
  const next = flushChain.then(flushOnce, flushOnce);
  flushChain = next.catch(() => undefined);
  return next;
}

async function flushOnce(): Promise<FlushOutcome> {
  const handle = await getDirectoryHandle();
  const metaBefore = await getMirrorMeta();
  if (!handle) {
    return { synced: false, reason: 'no-handle', pendingAfter: metaBefore.pending };
  }
  const permission = await checkDirectoryPermission(handle);
  if (permission !== 'granted') {
    return { synced: false, reason: 'permission', pendingAfter: metaBefore.pending };
  }
  try {
    // Capture the library revision before reading the snapshot. If no mutation
    // happens while we write, the snapshot is complete and pending becomes 0.
    // Otherwise only changes that happened after this point remain pending.
    const revisionBefore = (await getKv<number>(KV.revision)) ?? 0;
    const pendingBefore = metaBefore.pending;
    const snapshot = await getMirrorSnapshot();
    await writeMirror(handle, snapshot);
    const revisionAfter = (await getKv<number>(KV.revision)) ?? 0;
    const metaAfter = await getMirrorMeta();
    const remaining =
      revisionAfter === revisionBefore ? 0 : Math.max(0, metaAfter.pending - pendingBefore);
    await setMirrorMeta({
      pending: remaining,
      lastSyncedAt: Date.now(),
      lastError: null,
      folderName: handle.name
    });
    return { synced: true, pendingAfter: remaining };
  } catch (error) {
    const message = errorMessage(error);
    await setMirrorMeta({ lastError: message });
    const metaAfter = await getMirrorMeta();
    return { synced: false, reason: 'error', error: message, pendingAfter: metaAfter.pending };
  }
}
