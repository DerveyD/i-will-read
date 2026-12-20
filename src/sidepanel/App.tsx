import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import { allTagsInUse, tagEquals } from '../core/tags';
import {
  collectDomains,
  computeDomainCounts,
  computeTagCounts,
  countUntagged,
  filterItems,
  pruneSelectedTags
} from '../core/filters';
import { buildOpenUrlKeys, planReplay } from '../core/replay';
import type { CollectResult, Item, Settings } from '../core/types';
import { DEFAULT_SETTINGS } from '../core/types';
import { urlKey } from '../core/url';
import {
  deleteItem,
  deleteItems,
  getMirrorMeta,
  moveItemInLibrary,
  updateItem
} from '../storage/db';
import {
  applyDirectoryDecision,
  checkDirectoryPermission,
  flushMirror,
  getDirectoryHandle,
  persistDirectoryHandle,
  pickDirectory,
  readDirectoryLibrary,
  requestDirectoryPermission,
  type FlushOutcome,
  type ImportDecision,
  type MirrorPermission
} from '../storage/mirror';
import { getSettings, subscribeSettings, updateSettings } from '../storage/settings';
import { DirectoryDialog } from './components/DirectoryDialog';
import { InlineEditor, type EditDraft } from './components/InlineEditor';
import { ItemRow } from './components/ItemRow';
import { NoteCard } from './components/NoteCard';
import { ReplaySheet, type ReplayRuntime } from './components/ReplaySheet';
import { SettingsSheet } from './components/SettingsSheet';
import { Icon, IconSprite, type IconName } from '../ui/icons';
import {
  mirrorStatus,
  type DirectoryDialogState,
  type MirrorUiState,
  type SheetName,
  type ToastAction,
  type ToastState
} from './types';
import { formatError, tagStyle } from './utils';
import { useLibrary } from './useLibrary';

function BrandMark(): JSX.Element {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill="currentColor" />
      <path d="M10 8.5h12v15.2l-6-4.3-6 4.3z" fill="#fff" />
      <path d="M12.8 12.2h6.4" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" fill="none" />
    </svg>
  );
}

const INITIAL_MIRROR: MirrorUiState = {
  configured: false,
  folderName: null,
  permission: 'missing',
  pending: 0,
  lastSyncedAt: null,
  lastError: null,
  syncing: false
};

export function App(): JSX.Element {
  const { items, icons, openKeys, loaded, refreshLibrary, reloadOpenTabs } = useLibrary();
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [mirror, setMirror] = useState<MirrorUiState>(INITIAL_MIRROR);
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [untaggedOnly, setUntaggedOnly] = useState(false);
  const [selectedDomain, setSelectedDomain] = useState('');
  const [sheet, setSheet] = useState<SheetName>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dirDialog, setDirDialog] = useState<DirectoryDialogState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [noteCard, setNoteCard] = useState<{ itemId: string; rect: DOMRect } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [replay, setReplay] = useState<ReplayRuntime | null>(null);
  const [replayMode, setReplayMode] = useState<'filtered' | 'selected'>('filtered');
  const [collecting, setCollecting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const noteCardRef = useRef<HTMLDivElement>(null);
  const noteShowTimer = useRef<number | null>(null);
  const noteHideTimer = useRef<number | null>(null);
  const composingRef = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const toastSeq = useRef(0);
  const dragIdRef = useRef<string | null>(null);
  const dropTargetRef = useRef<{ id: string; after: boolean } | null>(null);
  const replayCancelRef = useRef(false);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const dirDialogTriggerRef = useRef<HTMLElement | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const sheetRef = useRef<SheetName>(null);
  const dirDialogRef = useRef<DirectoryDialogState | null>(null);
  const selectingRef = useRef(false);
  const editingIdRef = useRef<string | null>(null);
  const deleteConfirmTimer = useRef<number | null>(null);
  const bulkDeleteTimer = useRef<number | null>(null);
  sheetRef.current = sheet;
  dirDialogRef.current = dirDialog;
  selectingRef.current = selecting;
  editingIdRef.current = editingId;

  /* ----------------------------------------------------------------------- */
  /* Derived view data                                                       */
  /* ----------------------------------------------------------------------- */

  const visibleSelectedTags = useMemo(() => pruneSelectedTags(selectedTags, items), [selectedTags, items]);
  const allTags = useMemo(() => allTagsInUse(items), [items]);
  const domainOptions = useMemo(() => collectDomains(items), [items]);
  const domainCounts = useMemo(
    () => computeDomainCounts(items, query, visibleSelectedTags, untaggedOnly),
    [items, query, visibleSelectedTags, untaggedOnly]
  );
  const filtered = useMemo(
    () => filterItems(items, query, visibleSelectedTags, untaggedOnly, selectedDomain),
    [items, query, visibleSelectedTags, untaggedOnly, selectedDomain]
  );
  const tagCounts = useMemo(
    () => computeTagCounts(items, query, visibleSelectedTags, selectedDomain),
    [items, query, visibleSelectedTags, selectedDomain]
  );
  const untaggedCount = useMemo(
    () => countUntagged(items, query, selectedDomain),
    [items, query, selectedDomain]
  );
  const plan = useMemo(() => planReplay(filtered, openKeys), [filtered, openKeys]);
  const openCount = useMemo(
    () => items.reduce((count, item) => count + (openKeys.has(item.urlKey) ? 1 : 0), 0),
    [items, openKeys]
  );
  const noteItem = noteCard ? items.find((item) => item.id === noteCard.itemId) ?? null : null;
  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  );
  const selectedPlan = useMemo(() => planReplay(selectedItems, openKeys), [selectedItems, openKeys]);
  const allFilteredSelected = filtered.length > 0 && filtered.every((item) => selectedIds.has(item.id));
  const hasFilter =
    query.trim().length > 0 || visibleSelectedTags.length > 0 || untaggedOnly || selectedDomain.length > 0;
  const canDrag = !hasFilter && !selecting;

  useEffect(() => {
    if (selectedDomain && !domainOptions.includes(selectedDomain)) setSelectedDomain('');
  }, [domainOptions, selectedDomain]);
  const status = mirrorStatus(mirror);

  const closeDirDialog = useCallback((refocus = true): void => {
    setDirDialog(null);
    if (!refocus) {
      dirDialogTriggerRef.current = null;
      return;
    }
    const target = dirDialogTriggerRef.current;
    dirDialogTriggerRef.current = null;
    requestAnimationFrame(() => {
      if (target && target.isConnected) target.focus({ preventScroll: true });
    });
  }, []);

  /* ----------------------------------------------------------------------- */
  /* Helpers: toast                                                          */
  /* ----------------------------------------------------------------------- */

  const dismissToast = useCallback((): void => {
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (
      message: string,
      options: { tone?: ToastState['tone']; duration?: number; action?: ToastAction } = {}
    ): void => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      const id = ++toastSeq.current;
      setToast({ id, message, tone: options.tone ?? 'success', action: options.action });
      toastTimer.current = window.setTimeout(() => {
        toastTimer.current = null;
        setToast((previous) => (previous && previous.id === id ? null : previous));
      }, options.duration ?? 4200);
    },
    []
  );

  /* ----------------------------------------------------------------------- */
  /* Directory mirror                                                        */
  /* ----------------------------------------------------------------------- */

  const refreshMirrorState = useCallback(async (syncing = false): Promise<void> => {
    try {
      const handle = await getDirectoryHandle();
      const meta = await getMirrorMeta();
      if (!handle) {
        setMirror({ ...INITIAL_MIRROR });
        return;
      }
      const permission = await checkDirectoryPermission(handle);
      setMirror({
        configured: true,
        folderName: handle.name || meta.folderName,
        permission,
        pending: meta.pending,
        lastSyncedAt: meta.lastSyncedAt,
        lastError: meta.lastError,
        syncing: syncing && permission === 'granted'
      });
    } catch (error) {
      console.error('I Will Read: failed to read mirror state', error);
    }
  }, []);

  const mirrorPermissionRequestRef = useRef<Promise<MirrorPermission> | null>(null);
  const requestMirrorPermission = useCallback(
    (handle: FileSystemDirectoryHandle): Promise<MirrorPermission> => {
      if (!mirrorPermissionRequestRef.current) {
        mirrorPermissionRequestRef.current = requestDirectoryPermission(handle).finally(() => {
          mirrorPermissionRequestRef.current = null;
        });
      }
      return mirrorPermissionRequestRef.current;
    },
    []
  );

  const syncMirror = useCallback(
    async (options: { force?: boolean; requestPermission?: boolean } = {}): Promise<FlushOutcome> => {
      try {
        const handle = await getDirectoryHandle();
        const meta = await getMirrorMeta().catch(() => null);
        if (!handle) {
          await refreshMirrorState();
          return { synced: false, reason: 'no-handle', pendingAfter: meta?.pending ?? 0 };
        }
        let permission = await checkDirectoryPermission(handle);
        if (permission !== 'granted' && options.requestPermission) {
          permission = await requestMirrorPermission(handle);
        }
        if (permission !== 'granted') {
          await refreshMirrorState();
          return { synced: false, reason: 'permission', pendingAfter: meta?.pending ?? 0 };
        }
        const currentMeta = await getMirrorMeta();
        if (!options.force && currentMeta.pending === 0) {
          await refreshMirrorState();
          return { synced: true, pendingAfter: 0 };
        }
        setMirror((previous) => ({
          ...previous,
          configured: true,
          folderName: handle.name || previous.folderName,
          permission: 'granted',
          syncing: true
        }));
        const outcome = await flushMirror();
        await refreshMirrorState();
        return outcome;
      } catch (error) {
        console.error('I Will Read: mirror sync failed', error);
        await refreshMirrorState();
        let pendingAfter = 0;
        try {
          pendingAfter = (await getMirrorMeta()).pending;
        } catch {
          pendingAfter = 0;
        }
        return { synced: false, reason: 'error', error: formatError(error), pendingAfter };
      }
    },
    [refreshMirrorState, requestMirrorPermission]
  );

  const scheduleSyncRef = useRef<(delay?: number) => void>(() => undefined);
  const scheduleSync = useCallback(
    (delay = 350): void => {
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void syncMirror().then((outcome) => {
          if (outcome.synced && outcome.pendingAfter > 0) scheduleSyncRef.current(250);
        });
      }, delay);
    },
    [syncMirror]
  );
  scheduleSyncRef.current = scheduleSync;

  const handleChooseDirectory = useCallback(async (): Promise<void> => {
    // Remember where focus came from so the settings sheet stays keyboard-navigable
    // after the directory dialog closes.
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await pickDirectory();
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === 'AbortError') return;
      showToast('无法选择目录：' + formatError(error), { tone: 'error', duration: 4500 });
      return;
    }
    try {
      let permission = await checkDirectoryPermission(handle);
      if (permission !== 'granted') permission = await requestMirrorPermission(handle);
      if (permission !== 'granted') {
        showToast('没有获得该目录的读写权限，未做更改', { tone: 'error', duration: 4000 });
        return;
      }
      const reading = await readDirectoryLibrary(handle);
      if (reading.exists) {
        dismissToast();
        dirDialogTriggerRef.current = trigger;
        setDirDialog({ handle, reading, folderName: handle.name });
        return;
      }
      setMirror((previous) => ({ ...previous, syncing: true }));
      await persistDirectoryHandle(handle);
      const outcome = await flushMirror();
      await refreshMirrorState();
      if (outcome.synced) {
        showToast(
          outcome.pendingAfter > 0
            ? '已连接目录「' + handle.name + '」，仍有 ' + outcome.pendingAfter + ' 项待写入'
            : '已连接目录「' + handle.name + '」，收藏已写入 bookmarks.json',
          { tone: 'success', duration: 3800 }
        );
        if (outcome.pendingAfter > 0) scheduleSync(250);
      } else if (outcome.reason === 'permission') {
        showToast('已选择目录，但还需要重新授权才能写入', { tone: 'info', duration: 3600 });
      } else {
        showToast('目录已保存，但首次写入失败：' + (outcome.error || '未知错误'), {
          tone: 'error',
          duration: 5000
        });
      }
    } catch (error) {
      await refreshMirrorState();
      showToast('连接目录失败：' + formatError(error), { tone: 'error', duration: 5000 });
    }
  }, [dismissToast, refreshMirrorState, requestMirrorPermission, scheduleSync, showToast]);

  const handleDirDecision = useCallback(
    async (decision: ImportDecision): Promise<void> => {
      const dialog = dirDialog;
      if (!dialog) return;
      closeDirDialog(true);
      dismissToast();
      setMirror((previous) => ({ ...previous, syncing: true }));
      try {
        const outcome = await applyDirectoryDecision(dialog.handle, decision, dialog.reading);
        try {
          await refreshLibrary();
        } catch (error) {
          console.error('I Will Read: failed to refresh library after import', error);
        }
        void reloadOpenTabs().catch(() => undefined);
        await refreshMirrorState();
        let pending = 0;
        try {
          pending = (await getMirrorMeta()).pending;
        } catch {
          pending = 0;
        }
        if (outcome.synced) {
          showToast(outcome.message, { tone: 'success', duration: 4200 });
        } else {
          showToast(outcome.message + '，但写入目录失败：' + (outcome.error || '未知错误'), {
            tone: 'error',
            duration: 5200
          });
        }
        if (pending > 0) scheduleSync(300);
      } catch (error) {
        await refreshMirrorState();
        showToast('应用目录数据失败：' + formatError(error), { tone: 'error', duration: 5000 });
      }
    },
    [
      closeDirDialog,
      dirDialog,
      dismissToast,
      refreshLibrary,
      refreshMirrorState,
      reloadOpenTabs,
      scheduleSync,
      showToast
    ]
  );

  const handleSyncNow = useCallback(async (): Promise<void> => {
    const outcome = await syncMirror({ force: true, requestPermission: true });
    if (outcome.synced) {
      showToast(
        outcome.pendingAfter > 0 ? '已同步，仍有 ' + outcome.pendingAfter + ' 项待写入' : '已同步到目录',
        { tone: 'success', duration: 2800 }
      );
      if (outcome.pendingAfter > 0) scheduleSync(250);
    } else if (outcome.reason === 'permission') {
      showToast('目录需要重新授权才能同步', { tone: 'info', duration: 3200 });
    } else if (outcome.reason === 'no-handle') {
      showToast('还没有选择存储目录', { tone: 'info', duration: 2800 });
    } else if (outcome.reason === 'error') {
      showToast('同步失败：' + (outcome.error || '未知错误'), { tone: 'error', duration: 4200 });
    }
  }, [scheduleSync, showToast, syncMirror]);

  /* ----------------------------------------------------------------------- */
  /* Settings                                                                */
  /* ----------------------------------------------------------------------- */

  const handleSettingChange = useCallback(
    async (patch: Partial<Settings>): Promise<void> => {
      try {
        const previousLayout = settings.layout;
        const next = await updateSettings(patch);
        setSettings(next);
        if (patch.layout && patch.layout !== previousLayout) {
          showToast(
            patch.layout === 'vertical'
              ? '已切换为垂直标签栏：右键菜单改用「上方 / 下方」'
              : '已切换为顶部标签栏：右键菜单改用「左侧 / 右侧」',
            { tone: 'info', duration: 3000 }
          );
        }
      } catch (error) {
        showToast('设置保存失败：' + formatError(error), { tone: 'error', duration: 3600 });
      }
    },
    [settings.layout, showToast]
  );

  /* ----------------------------------------------------------------------- */
  /* Sheet open / close                                                      */
  /* ----------------------------------------------------------------------- */

  function cancelNoteTimers(): void {
    if (noteShowTimer.current !== null) {
      window.clearTimeout(noteShowTimer.current);
      noteShowTimer.current = null;
    }
    if (noteHideTimer.current !== null) {
      window.clearTimeout(noteHideTimer.current);
      noteHideTimer.current = null;
    }
  }

  function hideNoteCardNow(): void {
    cancelNoteTimers();
    setNoteCard((previous) => (previous ? null : previous));
  }

  function clearDeleteConfirmTimer(): void {
    if (deleteConfirmTimer.current !== null) {
      window.clearTimeout(deleteConfirmTimer.current);
      deleteConfirmTimer.current = null;
    }
  }

  function clearBulkDeleteTimer(): void {
    if (bulkDeleteTimer.current !== null) {
      window.clearTimeout(bulkDeleteTimer.current);
      bulkDeleteTimer.current = null;
    }
  }

  function clearRowDeleteConfirm(): void {
    clearDeleteConfirmTimer();
    setDeleteConfirmId((previous) => (previous === null ? previous : null));
  }

  function clearBulkDeleteConfirm(): void {
    clearBulkDeleteTimer();
    setBulkDeleteConfirm((previous) => (previous ? false : previous));
  }

  function enterSelectionMode(): void {
    if (!items.length) return;
    hideNoteCardNow();
    setEditingId(null);
    clearRowDeleteConfirm();
    clearBulkDeleteConfirm();
    setSelectedIds(new Set());
    setSelecting(true);
  }

  function exitSelectionMode(): void {
    clearBulkDeleteConfirm();
    clearRowDeleteConfirm();
    setSelectedIds((previous) => (previous.size === 0 ? previous : new Set()));
    setSelecting(false);
  }

  function toggleSelectItem(item: Item): void {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    clearBulkDeleteConfirm();
  }

  function toggleSelectAll(): void {
    if (!filtered.length) return;
    setSelectedIds((previous) => {
      const next = new Set(previous);
      const allSelected = filtered.every((item) => previous.has(item.id));
      if (allSelected) {
        for (const item of filtered) next.delete(item.id);
      } else {
        for (const item of filtered) next.add(item.id);
      }
      return next;
    });
    clearBulkDeleteConfirm();
  }

  const closeSheet = useCallback((refocus = true): void => {
    setSheet(null);
    if (refocus) {
      const target = lastFocusRef.current;
      requestAnimationFrame(() => {
        if (target && target.isConnected) target.focus({ preventScroll: true });
      });
    }
  }, []);

  function openSheet(next: Exclude<SheetName, null>): void {
    lastFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dismissToast();
    cancelNoteTimers();
    setNoteCard(null);
    clearRowDeleteConfirm();
    clearBulkDeleteConfirm();
    setSheet(next);
  }

  function handleEditItem(item: Item): void {
    // Clicking the card (or an edit entry point) expands/collapses the inline
    // editor inside the list item instead of opening a bottom sheet.
    hideNoteCardNow();
    cancelNoteTimers();
    clearRowDeleteConfirm();
    setEditingId((previous) => (previous === item.id ? null : item.id));
  }

  function openReplay(): void {
    if (plan.toOpen.length === 0) {
      showToast('当前结果都已经打开，无需重放', { tone: 'info', duration: 2800 });
      return;
    }
    setReplayMode('filtered');
    openSheet('replay');
  }

  function openBulkReplay(): void {
    if (!selecting) return;
    const currentPlan = planReplay(selectedItems, openKeys);
    if (selectedItems.length === 0) return;
    if (currentPlan.toOpen.length === 0) {
      showToast('选中的收藏都已经打开，无需重放', { tone: 'info', duration: 2800 });
      return;
    }
    setReplayMode('selected');
    openSheet('replay');
  }

  function handleCancelReplay(): void {
    replayCancelRef.current = true;
    setReplay((previous) =>
      previous && previous.running ? { ...previous, cancelling: true } : previous
    );
  }

  function handleSheetClose(): void {
    if (sheet === 'settings') {
      closeSheet();
      return;
    }
    if (sheet === 'replay' && replay?.running) {
      handleCancelReplay();
      return;
    }
    closeSheet();
  }

  /* ----------------------------------------------------------------------- */
  /* Library actions                                                         */
  /* ----------------------------------------------------------------------- */

  const handleUndoClose = useCallback(
    async (result: CollectResult): Promise<void> => {
      dismissToast();
      try {
        const response = (await chrome.runtime.sendMessage({
          type: 'undo-close',
          tabs: result.closedTabs
        })) as { ok?: boolean; restored?: number; failed?: number; error?: string } | undefined;
        if (response?.ok) {
          const restored = response.restored ?? 0;
          const failed = response.failed ?? 0;
          showToast(
            restored > 0
              ? '已重新打开 ' + restored + ' 个页签' + (failed ? '，' + failed + ' 个失败' : '')
              : '没有可恢复的页签',
            { tone: restored > 0 ? 'success' : 'info', duration: 3200 }
          );
        } else {
          showToast('恢复失败：' + (response?.error || '后台没有响应'), { tone: 'error', duration: 3600 });
        }
        await reloadOpenTabs();
      } catch (error) {
        showToast('恢复失败：' + formatError(error), { tone: 'error', duration: 3600 });
      }
    },
    [dismissToast, reloadOpenTabs, showToast]
  );

  async function handleSaveEdit(draft: EditDraft): Promise<boolean> {
    if (!editingId) return false;
    try {
      const updated = await updateItem(editingId, {
        title: draft.title,
        note: draft.note,
        tags: draft.tags
      });
      if (!updated) {
        showToast('这条收藏可能已被删除', { tone: 'error', duration: 3000 });
        return false;
      }
      await refreshLibrary();
      scheduleSync();
      setEditingId(null);
      showToast('已保存修改', { tone: 'success', duration: 2600 });
      return true;
    } catch (error) {
      showToast('保存失败：' + formatError(error), { tone: 'error', duration: 3600 });
      return false;
    }
  }

  async function handleDeleteItem(): Promise<boolean> {
    if (!editingId) return false;
    const id = editingId;
    const target = items.find((item) => item.id === id);
    try {
      const deleted = await deleteItem(id);
      await refreshLibrary();
      scheduleSync();
      setEditingId(null);
      if (!deleted) {
        showToast('这条收藏已经不存在', { tone: 'info', duration: 2600 });
        return true;
      }
      showToast(target ? '已删除「' + target.title + '」' : '已删除收藏', {
        tone: 'success',
        duration: 2600
      });
      return true;
    } catch (error) {
      showToast('删除失败：' + formatError(error), { tone: 'error', duration: 3600 });
      return false;
    }
  }


  async function handleRowDelete(item: Item): Promise<void> {
    if (deleteConfirmId !== item.id) {
      clearDeleteConfirmTimer();
      setDeleteConfirmId(item.id);
      deleteConfirmTimer.current = window.setTimeout(() => {
        deleteConfirmTimer.current = null;
        setDeleteConfirmId((previous) => (previous === item.id ? null : previous));
      }, 3200);
      return;
    }
    clearDeleteConfirmTimer();
    setDeleteConfirmId(null);
    hideNoteCardNow();
    try {
      const deleted = await deleteItem(item.id);
      await refreshLibrary();
      scheduleSync();
      if (deleted && editingIdRef.current === item.id) setEditingId(null);
      setSelectedIds((previous) => {
        if (!previous.has(item.id)) return previous;
        const next = new Set(previous);
        next.delete(item.id);
        return next;
      });
      showToast(deleted ? '已删除「' + item.title + '」' : '这条收藏已经不存在', {
        tone: deleted ? 'success' : 'info',
        duration: 2600
      });
    } catch (error) {
      showToast('删除失败：' + formatError(error), { tone: 'error', duration: 3600 });
    }
  }

  async function handleBulkDeleteClick(): Promise<void> {
    if (!selecting || selectedItems.length === 0) return;
    if (!bulkDeleteConfirm) {
      clearBulkDeleteTimer();
      setBulkDeleteConfirm(true);
      bulkDeleteTimer.current = window.setTimeout(() => {
        bulkDeleteTimer.current = null;
        setBulkDeleteConfirm(false);
      }, 3200);
      return;
    }
    clearBulkDeleteTimer();
    setBulkDeleteConfirm(false);
    hideNoteCardNow();
    const ids = selectedItems.map((item) => item.id);
    try {
      const removed = await deleteItems(ids);
      await refreshLibrary();
      scheduleSync();
      exitSelectionMode();
      showToast(
        removed > 0 ? '已删除 ' + removed + ' 条收藏' : '选中的收藏已经不存在',
        { tone: removed > 0 ? 'success' : 'info', duration: 2800 }
      );
    } catch (error) {
      showToast('批量删除失败：' + formatError(error), { tone: 'error', duration: 3600 });
    }
  }

  async function handleOpenItem(item: Item): Promise<void> {
    hideNoteCardNow();
    try {
      const tabs = await chrome.tabs.query({});
      const matches = tabs.filter((tab) => tab.id !== undefined && urlKey(tab.url) === item.urlKey);
      if (matches.length > 0) {
        const currentWindow = await chrome.windows.getCurrent().catch(() => null);
        matches.sort((a, b) => {
          const aCurrent = a.windowId === currentWindow?.id ? 1 : 0;
          const bCurrent = b.windowId === currentWindow?.id ? 1 : 0;
          if (aCurrent !== bCurrent) return bCurrent - aCurrent;
          return (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
        });
        const target = matches[0];
        if (target.id !== undefined) {
          await chrome.tabs.update(target.id, { active: true });
          if (typeof target.windowId === 'number') {
            await chrome.windows.update(target.windowId, { focused: true });
          }
          showToast('已跳转到已打开的页签', { tone: 'info', duration: 2400 });
          await reloadOpenTabs();
          return;
        }
      }
      await chrome.tabs.create({ url: item.url, active: true });
      showToast('已在新页签打开', { tone: 'success', duration: 2400 });
      await reloadOpenTabs();
    } catch (error) {
      showToast('打开失败：' + formatError(error), { tone: 'error', duration: 3600 });
    }
  }

  async function handleCollectAll(): Promise<void> {
    if (collecting) return;
    setCollecting(true);
    hideNoteCardNow();
    try {
      const win = await chrome.windows.getCurrent().catch(() => null);
      // Explicitly pass the tab the user is looking at so the background keeps
      // the current page even if the snapshot's active flag is unexpected.
      let protectedTabId: number | undefined;
      try {
        const query: chrome.tabs.QueryInfo = { active: true };
        if (win && typeof win.id === 'number') query.windowId = win.id;
        else query.lastFocusedWindow = true;
        const [activeTab] = await chrome.tabs.query(query);
        protectedTabId = activeTab?.id;
      } catch {
        protectedTabId = undefined;
      }
      const response = (await chrome.runtime.sendMessage({
        type: 'collect',
        scope: 'all',
        windowId: win?.id,
        protectedTabId
      })) as CollectResult | undefined;
      if (!response || typeof response !== 'object') {
        throw new Error('后台没有响应');
      }
    } catch (error) {
      showToast('收纳失败：' + formatError(error), { tone: 'error', duration: 4000 });
    } finally {
      setCollecting(false);
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Notes on hover                                                          */
  /* ----------------------------------------------------------------------- */

  const scheduleNoteShow = useCallback((item: Item, row: HTMLElement): void => {
    cancelNoteTimers();
    if (!item.note) {
      setNoteCard((previous) => (previous && previous.itemId !== item.id ? null : previous));
      return;
    }
    if (
      sheetRef.current ||
      dirDialogRef.current ||
      selectingRef.current ||
      editingIdRef.current === item.id
    ) {
      return;
    }
    noteShowTimer.current = window.setTimeout(() => {
      noteShowTimer.current = null;
      if (
        sheetRef.current ||
        dirDialogRef.current ||
        selectingRef.current ||
        editingIdRef.current === item.id ||
        !row.isConnected
      ) {
        return;
      }
      setNoteCard({ itemId: item.id, rect: row.getBoundingClientRect() });
    }, 380);
  }, []);

  const scheduleNoteHide = useCallback((): void => {
    if (noteShowTimer.current !== null) {
      window.clearTimeout(noteShowTimer.current);
      noteShowTimer.current = null;
    }
    if (noteHideTimer.current !== null) window.clearTimeout(noteHideTimer.current);
    noteHideTimer.current = window.setTimeout(() => {
      noteHideTimer.current = null;
      setNoteCard((previous) => (previous ? null : previous));
    }, 160);
  }, []);

  /* ----------------------------------------------------------------------- */
  /* Drag sorting                                                            */
  /* ----------------------------------------------------------------------- */

  function clearDrag(): void {
    dragIdRef.current = null;
    dropTargetRef.current = null;
    setDragId(null);
    setDropTarget(null);
  }

  function handleGripDragStart(event: DragEvent<HTMLButtonElement>, item: Item): void {
    if (!canDrag) {
      event.preventDefault();
      return;
    }
    const row = event.currentTarget.closest('.item') as HTMLElement | null;
    dragIdRef.current = item.id;
    dropTargetRef.current = null;
    setDragId(item.id);
    setDropTarget(null);
    hideNoteCardNow();
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try {
        event.dataTransfer.setData('text/plain', item.id);
        event.dataTransfer.setDragImage(row ?? event.currentTarget, 28, 28);
      } catch {
        /* some browsers restrict setDragImage; sorting still works */
      }
    }
  }

  function handleRowDragOver(event: DragEvent<HTMLElement>, item: Item): void {
    const sourceId = dragIdRef.current;
    if (!sourceId || !canDrag) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (sourceId === item.id) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const previous = dropTargetRef.current;
    if (!previous || previous.id !== item.id || previous.after !== after) {
      const next = { id: item.id, after };
      dropTargetRef.current = next;
      setDropTarget(next);
    }
  }

  function handleRowDrop(event: DragEvent<HTMLElement>, item: Item): void {
    const sourceId = dragIdRef.current;
    if (!sourceId) return;
    event.preventDefault();
    const target = dropTargetRef.current;
    const after = target && target.id === item.id ? target.after : false;
    clearDrag();
    if (sourceId === item.id) return;
    void reorderItems(sourceId, item.id, after, false);
  }

  async function reorderItems(
    dragItemId: string,
    targetId: string,
    after: boolean,
    refocusGrip: boolean
  ): Promise<void> {
    if (dragItemId === targetId) return;
    try {
      await moveItemInLibrary(dragItemId, targetId, after);
      await refreshLibrary();
      scheduleSync();
      if (refocusGrip) {
        requestAnimationFrame(() => {
          const grip = document.querySelector<HTMLElement>(
            '.item[data-id="' + CSS.escape(dragItemId) + '"] .item-grip'
          );
          grip?.focus({ preventScroll: true });
        });
      }
    } catch (error) {
      showToast('排序失败：' + formatError(error), { tone: 'error', duration: 3600 });
    }
  }

  function handleGripKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, item: Item): void {
    if (!canDrag || !event.altKey) return;
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const index = filtered.findIndex((candidate) => candidate.id === item.id);
    if (index === -1) return;
    if (event.key === 'ArrowUp' && index > 0) {
      void reorderItems(item.id, filtered[index - 1].id, false, true);
    } else if (event.key === 'ArrowDown' && index < filtered.length - 1) {
      void reorderItems(item.id, filtered[index + 1].id, true, true);
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Replay                                                                  */
  /* ----------------------------------------------------------------------- */

  async function startReplay(): Promise<void> {
    if (replay?.running) return;
    const leavingSelection = replayMode === 'selected';
    const activeFiltered = leavingSelection
      ? items.filter((item) => selectedIds.has(item.id))
      : filterItems(items, query, visibleSelectedTags);
    let freshOpenKeys: Set<string>;
    try {
      freshOpenKeys = buildOpenUrlKeys(await chrome.tabs.query({}));
    } catch {
      freshOpenKeys = openKeys;
    }
    const replayPlan = planReplay(activeFiltered, freshOpenKeys);
    if (replayPlan.toOpen.length === 0) {
      closeSheet(false);
      if (leavingSelection) exitSelectionMode();
      showToast(
        leavingSelection ? '选中的收藏都已经打开，无需重放' : '当前结果都已经打开，无需重放',
        { tone: 'info', duration: 2800 }
      );
      return;
    }

    const background = settings.replayInBackground;
    let targetWindowId: number | undefined;
    try {
      const win = await chrome.windows.getCurrent();
      if (typeof win.id === 'number') targetWindowId = win.id;
    } catch {
      targetWindowId = undefined;
    }
    if (targetWindowId === undefined) {
      try {
        const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
        if (typeof win.id === 'number') targetWindowId = win.id;
      } catch {
        targetWindowId = undefined;
      }
    }

    replayCancelRef.current = false;
    const total = replayPlan.toOpen.length;
    const skipped = replayPlan.skipped.length;
    setReplay({ total, done: 0, skipped, failed: 0, running: true, cancelling: false, currentTitle: '' });

    let done = 0;
    let failed = 0;
    try {
      for (const item of replayPlan.toOpen) {
        if (replayCancelRef.current) break;
        setReplay((previous) => (previous ? { ...previous, currentTitle: item.title } : previous));
        const properties: chrome.tabs.CreateProperties = { url: item.url, active: !background };
        if (targetWindowId !== undefined) properties.windowId = targetWindowId;
        try {
          await chrome.tabs.create(properties);
          done++;
        } catch {
          // The host window may have been closed; retry without pinning to it.
          try {
            await chrome.tabs.create({ url: item.url, active: !background });
            done++;
          } catch {
            failed++;
          }
        }
        setReplay((previous) => (previous ? { ...previous, done, failed } : previous));
      }
    } catch (error) {
      showToast('重放出错：' + formatError(error), { tone: 'error', duration: 4200 });
    }

    const remaining = Math.max(0, total - done - failed);
    const cancelled = replayCancelRef.current && remaining > 0;
    replayCancelRef.current = false;
    closeSheet(false);
    setReplay(null);
    if (leavingSelection) exitSelectionMode();
    void reloadOpenTabs().catch(() => undefined);

    const parts: string[] = [];
    if (done > 0) parts.push('已打开 ' + done + ' 个页签');
    else parts.push('没有打开新页签');
    if (skipped > 0) parts.push('跳过 ' + skipped + ' 个已打开的');
    if (failed > 0) parts.push(failed + ' 个失败');
    if (cancelled) parts.push('已取消剩余 ' + remaining + ' 个');
    showToast(parts.join('，'), {
      tone: failed > 0 && done === 0 ? 'error' : done > 0 ? 'success' : 'info',
      duration: 4200
    });
  }

  /* ----------------------------------------------------------------------- */
  /* Search + tag filters                                                    */
  /* ----------------------------------------------------------------------- */

  function applyQuery(value: string): void {
    hideNoteCardNow();
    setQuery(value);
    setEditingId(null);
  }

  function clearSearch(): void {
    setSearchText('');
    applyQuery('');
    searchInputRef.current?.focus({ preventScroll: true });
  }

  function clearFilters(): void {
    hideNoteCardNow();
    setSearchText('');
    setQuery('');
    setSelectedTags([]);
    setUntaggedOnly(false);
    setSelectedDomain('');
    setEditingId(null);
  }

  function handleDomainChange(value: string): void {
    hideNoteCardNow();
    setSelectedDomain(value);
    setEditingId(null);
  }

  function toggleTag(tag: string): void {
    hideNoteCardNow();
    setEditingId(null);
    setUntaggedOnly(false);
    if (!tag) {
      setSelectedTags([]);
      return;
    }
    setSelectedTags((previous) =>
      previous.some((selected) => tagEquals(selected, tag))
        ? previous.filter((selected) => !tagEquals(selected, tag))
        : [...previous, tag]
    );
  }

  /** "Untagged" is an exclusive filter: selecting it clears selected tags and
   * selecting any tag clears it. Clicking it again returns to "All". */
  function toggleUntaggedOnly(): void {
    hideNoteCardNow();
    const next = !untaggedOnly;
    if (next) {
      setSelectedTags([]);
      setEditingId(null);
    }
    setUntaggedOnly(next);
  }

  /* ----------------------------------------------------------------------- */
  /* Effects                                                                 */
  /* ----------------------------------------------------------------------- */

  useEffect(() => {
    let alive = true;
    let removeGestureRetry: (() => void) | null = null;
    void getSettings()
      .then((next) => {
        if (alive) setSettings(next);
      })
      .catch((error) => console.error('I Will Read: failed to load settings', error));
    const unsubscribe = subscribeSettings((next) => setSettings(next));
    void chrome.runtime.sendMessage({ type: 'panel-ready' }).catch(() => undefined);
    void (async () => {
      await refreshMirrorState();
      // Chrome drops File System Access grants when the side panel document
      // closes. On reopen, ask the browser to restore the directory permission
      // automatically (the browser may show its own confirmation prompt).
      const handle = await getDirectoryHandle().catch(() => null);
      if (handle) {
        let permission = await checkDirectoryPermission(handle);
        if (permission !== 'granted') {
          let requestFailed = false;
          try {
            permission = await requestMirrorPermission(handle);
          } catch {
            requestFailed = true;
          }
          await refreshMirrorState();
          if (alive && permission !== 'granted' && requestFailed) {
            // The browser required a real user gesture. Retry automatically on
            // the first interaction in the panel instead of making the user
            // hunt for a reconnect button.
            const retry = (): void => {
              removeGestureRetry?.();
              removeGestureRetry = null;
              void (async () => {
                try {
                  const next = await requestMirrorPermission(handle);
                  if (next === 'granted') await syncMirror();
                  else await refreshMirrorState();
                } catch {
                  await refreshMirrorState();
                }
              })();
            };
            document.addEventListener('pointerdown', retry, true);
            document.addEventListener('keydown', retry, true);
            removeGestureRetry = () => {
              document.removeEventListener('pointerdown', retry, true);
              document.removeEventListener('keydown', retry, true);
            };
          }
        }
      }
      if (alive) await syncMirror();
    })();
    return () => {
      alive = false;
      removeGestureRetry?.();
      unsubscribe();
    };
  }, [refreshMirrorState, requestMirrorPermission, syncMirror]);

  // Sync when the panel is closed/hidden and when it becomes visible again.
  useEffect(() => {
    const syncNow = (): void => {
      void syncMirror();
    };
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') void syncMirror();
      else void syncMirror();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', syncNow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', syncNow);
    };
  }, [syncMirror]);

  useEffect(() => {
    return () => {
      if (noteShowTimer.current !== null) window.clearTimeout(noteShowTimer.current);
      if (noteHideTimer.current !== null) window.clearTimeout(noteHideTimer.current);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      if (syncTimerRef.current !== null) window.clearTimeout(syncTimerRef.current);
      if (deleteConfirmTimer.current !== null) window.clearTimeout(deleteConfirmTimer.current);
      if (bulkDeleteTimer.current !== null) window.clearTimeout(bulkDeleteTimer.current);
    };
  }, []);

  useEffect(() => {
    const listener = (message: unknown): void => {
      if (!message || typeof message !== 'object') return;
      const data = message as { type?: string; result?: CollectResult };
      if (data.type !== 'collect-finished' || !data.result) return;
      const result = data.result;
      void (async () => {
        try {
          await refreshLibrary();
        } catch (error) {
          console.error('I Will Read: failed to refresh after collect', error);
        }
        void reloadOpenTabs().catch(() => undefined);
        void chrome.action.setBadgeText({ text: '' }).catch(() => undefined);
        const action: ToastAction | undefined =
          result.closedTabs.length > 0
            ? { label: '撤销关闭', run: () => void handleUndoClose(result) }
            : undefined;
        const tone: ToastState['tone'] = !result.ok
          ? 'error'
          : result.added > 0 || result.closed > 0
            ? 'success'
            : 'info';
        showToast(result.message || '操作完成', {
          tone,
          duration: action ? 6500 : 4200,
          action
        });
        scheduleSync();
      })();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [handleUndoClose, refreshLibrary, reloadOpenTabs, scheduleSync, showToast]);

  useEffect(() => {
    setSelectedTags((previous) => {
      const next = pruneSelectedTags(previous, items);
      return next.length === previous.length && next.every((tag, index) => tag === previous[index])
        ? previous
        : next;
    });
  }, [items]);

  useEffect(() => {
    setSelectedIds((previous) => {
      if (previous.size === 0) return previous;
      const existing = new Set(items.map((item) => item.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of previous) {
        if (existing.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, [items]);

  useEffect(() => {
    if (sheet || dirDialog || selecting) hideNoteCardNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, dirDialog, selecting]);

  useEffect(() => {
    const onResize = (): void => hideNoteCardNow();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (event.key === 'Escape') {
        if (sheet === 'replay' && replay?.running) {
          event.preventDefault();
          handleCancelReplay();
          return;
        }
        if (dirDialog) {
          event.preventDefault();
          closeDirDialog();
          return;
        }
        if (sheet) {
          event.preventDefault();
          closeSheet();
          return;
        }
        if (noteCard) {
          event.preventDefault();
          hideNoteCardNow();
          return;
        }
        if (target === searchInputRef.current) {
          event.preventDefault();
          if (searchText) {
            setSearchText('');
            applyQuery('');
          } else {
            (target as HTMLInputElement).blur();
          }
          return;
        }
        if (selecting) {
          event.preventDefault();
          exitSelectionMode();
          return;
        }
        if (editingId) {
          event.preventDefault();
          setEditingId(null);
        }
        return;
      }

      if (event.key === '/' && !typing && !sheet && !dirDialog) {
        event.preventDefault();
        searchInputRef.current?.focus({ preventScroll: true });
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, dirDialog, replay, noteCard, searchText, closeDirDialog, selecting, editingId]);

  /* ----------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ----------------------------------------------------------------------- */

  const brandSub = 'i-will-read · ' + items.length + ' 条收藏 · ' + openCount + ' 个页签已打开';
  const newCount = plan.toOpen.length;
  const openFiltered = filtered.length - newCount;
  const replayLabel =
    newCount > 0 ? '重放 ' + newCount + ' 个页签' : filtered.length > 0 ? '全部已打开' : '重放筛选结果';
  const footTitle = filtered.length > 0
    ? '当前结果 ' + filtered.length + ' 条'
    : items.length === 0
      ? '还没有收藏'
      : '没有符合条件的收藏';
  const footSub = filtered.length > 0
    ? '可重放 ' + newCount + ' · 已打开 ' + openFiltered
    : items.length === 0
      ? '从收纳页签开始'
      : '调整搜索、域名或标签筛选';
  const replayTitle =
    newCount > 0
      ? '按当前顺序打开 ' + newCount + ' 个页签，已打开的 ' + plan.skipped.length + ' 个会自动跳过'
      : filtered.length > 0
        ? '当前结果对应的页签都已经打开'
        : '当前没有可重放的内容';
  const collectNotes: string[] = [];
  if (settings.skipActiveTabForAll) collectNotes.push('保留当前页面');
  if (settings.skipPinned) collectNotes.push('跳过固定页签');
  const collectAllTitle =
    '收纳本窗口全部页签' + (collectNotes.length ? '（' + collectNotes.join('、') + '）' : '');
  const selectedCount = selectedItems.length;
  const bulkReplayCount = selectedPlan.toOpen.length;
  const bulkReplayLabel =
    selectedCount === 0
      ? '重放选中'
      : bulkReplayCount === 0
        ? '选中项已打开'
        : '重放选中 ' + bulkReplayCount;
  const bulkReplayTitle =
    selectedCount === 0
      ? '先选择要重放的收藏'
      : bulkReplayCount === 0
        ? '选中的收藏都已经打开'
        : '按当前顺序打开选中的 ' + bulkReplayCount + ' 个页签，已打开的会自动跳过';

  return (
    <div className="app">
      <IconSprite />

      <header className="side-head">
        <div className="brand-row">
          <div className="brand">
            <span className="brand-mark">
              <BrandMark />
            </span>
            <div className="brand-text">
              <span className="brand-name">I Will Read</span>
              <span className="brand-sub" title={brandSub}>
                {brandSub}
              </span>
            </div>
          </div>
          <div className="side-actions">
            <button
              type="button"
              className="icon-btn icon-btn--soft"
              onClick={() => void handleCollectAll()}
              disabled={collecting}
              aria-label={collectAllTitle}
              title={collectAllTitle}
            >
              <Icon name="archive" />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => openSheet('settings')}
              aria-label="设置"
              title="设置"
            >
              <Icon name="settings" />
            </button>
          </div>
        </div>

        <button
          type="button"
          className="dir-bar"
          onClick={() => {
            if (mirror.configured && status.label === '点击进行同步') {
              void handleSyncNow();
            } else {
              openSheet('settings');
            }
          }}
          title={
            mirror.configured
              ? '存储目录：' +
                (mirror.folderName || '已选目录') +
                (status.label === '点击进行同步' ? '（点击进行同步）' : '（点击查看设置）')
              : '选择存储目录（点击查看设置）'
          }
        >
          <Icon name="folder" />
          <span className="dir-text">
            {mirror.configured ? '本机目录 · ' + (mirror.folderName || '已选目录') : '选择存储目录'}
          </span>
          <span className={'dir-status is-' + status.tone}>
            <i />
            {status.label}
          </span>
        </button>

        <div className="search-wrap">
          <Icon name="search" className="search-ic" />
          <input
            ref={searchInputRef}
            id="searchInput"
            type="text"
            autoComplete="off"
            spellCheck={false}
            placeholder="搜索名称、链接或备注"
            aria-label="搜索名称、链接或备注"
            value={searchText}
            onChange={(event) => {
              const value = event.target.value;
              setSearchText(value);
              if (!composingRef.current) applyQuery(value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={(event) => {
              composingRef.current = false;
              applyQuery(event.currentTarget.value);
            }}
          />
          {searchText ? (
            <button
              type="button"
              className="search-clear"
              onClick={clearSearch}
              aria-label="清除搜索"
            >
              <Icon name="x" />
            </button>
          ) : (
            <kbd className="search-kbd">/</kbd>
          )}
        </div>

        {items.length > 0 ? (
          <div className="domain-row">
            <label className="domain-label" htmlFor="domainFilter">
              域名
            </label>
            <div className="domain-select-wrap">
              <select
                id="domainFilter"
                className="domain-select"
                value={selectedDomain}
                onChange={(event) => handleDomainChange(event.target.value)}
                aria-label="按域名筛选"
              >
                <option value="">全部域名（{domainCounts.baseCount}）</option>
                {domainOptions.map((domain) => (
                  <option key={domain} value={domain}>
                    {domain}（{domainCounts.counts.get(domain) ?? 0}）
                  </option>
                ))}
              </select>
              <Icon name="chevron-down" className="domain-chevron" />
            </div>
          </div>
        ) : null}
      </header>

      {items.length > 0 ? (
        <div className="tag-row" role="group" aria-label="按标签筛选">
          <button
            type="button"
            className={
              'tag-chip tag-chip--all' +
              (!untaggedOnly && visibleSelectedTags.length === 0 ? ' is-selected' : '')
            }
            aria-pressed={!untaggedOnly && visibleSelectedTags.length === 0}
            onClick={() => toggleTag('')}
          >
            全部
            <span className="tag-count">{tagCounts.baseCount}</span>
          </button>
          <button
            type="button"
            className={'tag-chip tag-chip--untagged' + (untaggedOnly ? ' is-selected' : '')}
            aria-pressed={untaggedOnly}
            onClick={toggleUntaggedOnly}
            title="只看还没有打标签的收藏"
          >
            无标签
            <span className="tag-count">{untaggedCount}</span>
          </button>
          {allTags.map((tag) => {
            const selected =
              !untaggedOnly && visibleSelectedTags.some((candidate) => tagEquals(candidate, tag));
            const count = tagCounts.counts.get(tag.toLocaleLowerCase()) ?? 0;
            return (
              <button
                key={tag}
                type="button"
                className={'tag-chip' + (selected ? ' is-selected' : '')}
                style={tagStyle(tag)}
                aria-pressed={selected}
                onClick={() => toggleTag(tag)}
              >
                {tag}
                <span className="tag-count">{count}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {selecting ? (
        <div className="list-head list-head--selecting">
          <div className="list-heading">
            <span>已选 {selectedCount} 项</span>
            <span className="list-count">当前列表 {filtered.length} 条</span>
          </div>
          <div className="list-head-right">
            <button
              type="button"
              className="text-btn"
              onClick={toggleSelectAll}
              disabled={filtered.length === 0}
            >
              {allFilteredSelected ? '取消全选' : '全选'}
            </button>
            <button type="button" className="text-btn text-btn--done" onClick={exitSelectionMode}>
              完成
            </button>
          </div>
        </div>
      ) : (
        <div className="list-head">
          <div className="list-heading">
            <span>{hasFilter ? '筛选结果' : '全部收藏'}</span>
            <span className="list-count">
              {hasFilter ? filtered.length + ' / ' + items.length + ' 条' : items.length + ' 条'}
            </span>
          </div>
          <div className="list-head-right">
            {items.length > 0 ? (
              <span className={'sort-hint' + (canDrag ? '' : ' is-disabled')}>
                <Icon name="grip" />
                <span>{canDrag ? '拖动右侧手柄排序' : '清除筛选后可排序'}</span>
              </span>
            ) : null}
            {items.length > 0 && filtered.length > 0 ? (
              <button type="button" className="text-btn" onClick={enterSelectionMode}>
                多选
              </button>
            ) : null}
          </div>
        </div>
      )}

      <div
        className="list-scroll"
        ref={listScrollRef}
        onScroll={() => {
          if (noteCard) hideNoteCardNow();
        }}
      >
        {!loaded ? (
          <div className="loading-state" role="status">
            正在载入收藏…
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-icon">
              <Icon name={items.length === 0 ? 'archive' : 'search'} />
            </div>
            <h3>{items.length === 0 ? '还没有收藏' : '没有找到匹配的收藏'}</h3>
            <p>
              {items.length === 0
                ? '右键任意页签，使用菜单里的收纳选项；也可以点右上角的收纳按钮，把本窗口当前打开的网页收进来。'
                : (query.trim() ? '换个关键词' : '调整域名或标签条件') +
                  '，或清除搜索与筛选后再试。'}
            </p>
            {items.length === 0 ? (
              <button
                type="button"
                className="btn-outline"
                onClick={() => void handleCollectAll()}
                disabled={collecting}
              >
                {collecting ? '正在收纳…' : '收纳本窗口全部页签'}
              </button>
            ) : (
              <button type="button" className="btn-outline" onClick={clearFilters}>
                清除搜索与筛选
              </button>
            )}
          </div>
        ) : (
          <div className="item-list" role="list">
            {filtered.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                iconUrl={item.iconId ? icons[item.iconId] : undefined}
                isOpen={openKeys.has(item.urlKey)}
                canDrag={canDrag}
                selecting={selecting}
                selected={selectedIds.has(item.id)}
                editing={editingId === item.id}
                editor={
                  editingId === item.id ? (
                    <InlineEditor
                      key={item.id}
                      item={item}
                      iconUrl={item.iconId ? icons[item.iconId] : undefined}
                      allTags={allTags}
                      onSave={handleSaveEdit}
                      onDelete={handleDeleteItem}
                      onClose={() => setEditingId(null)}
                    />
                  ) : undefined
                }
                isDragging={dragId === item.id}
                deleteConfirming={deleteConfirmId === item.id}
                dropEdge={
                  dropTarget && dropTarget.id === item.id
                    ? dropTarget.after
                      ? 'after'
                      : 'before'
                    : null
                }
                onOpen={(target) => void handleOpenItem(target)}
                onEdit={handleEditItem}
                onToggleSelect={toggleSelectItem}
                onDelete={(target) => void handleRowDelete(target)}
                onHoverStart={scheduleNoteShow}
                onHoverEnd={scheduleNoteHide}
                onDragStart={handleGripDragStart}
                onDragEnd={clearDrag}
                onDragOver={handleRowDragOver}
                onDrop={handleRowDrop}
                onGripKeyDown={handleGripKeyDown}
              />
            ))}
          </div>
        )}
      </div>

      {selecting ? (
        <footer className="side-foot side-foot--selecting">
          <button
            type="button"
            className="bulk-btn bulk-btn--replay"
            disabled={selectedCount === 0 || bulkReplayCount === 0}
            onClick={openBulkReplay}
            title={bulkReplayTitle}
          >
            <Icon name="play" />
            <span>{bulkReplayLabel}</span>
          </button>
          <button
            type="button"
            className={'bulk-btn bulk-btn--danger' + (bulkDeleteConfirm ? ' is-confirm' : '')}
            disabled={selectedCount === 0}
            onClick={() => void handleBulkDeleteClick()}
            title={bulkDeleteConfirm ? '再点一次确认删除' : '删除选中的收藏'}
          >
            <Icon name="trash" />
            <span>{bulkDeleteConfirm ? '确认删除 ' + selectedCount + ' 项' : '删除选中'}</span>
          </button>
        </footer>
      ) : (
        <footer className="side-foot">
          <div className="foot-info">
            <span className="foot-title">{footTitle}</span>
            <span className="foot-sub">{footSub}</span>
          </div>
          <button
            type="button"
            className="replay-btn"
            disabled={newCount === 0}
            onClick={openReplay}
            title={replayTitle}
          >
            <Icon name="play" />
            <span>{replayLabel}</span>
          </button>
        </footer>
      )}

      {noteCard && noteItem && noteItem.note ? (
        <NoteCard
          item={noteItem}
          anchorRect={noteCard.rect}
          cardRef={noteCardRef}
          onEdit={handleEditItem}
          onMouseEnter={cancelNoteTimers}
          onMouseLeave={scheduleNoteHide}
        />
      ) : null}

      {sheet === 'settings' ? (
        <SettingsSheet
          settings={settings}
          mirror={mirror}
          onClose={() => closeSheet()}
          onSettingChange={(patch) => void handleSettingChange(patch)}
          onChooseDirectory={handleChooseDirectory}
          onSyncNow={handleSyncNow}
        />
      ) : null}

      {sheet === 'replay' ? (
        <ReplaySheet
          items={replayMode === 'selected' ? selectedItems : filtered}
          mode={replayMode}
          openKeys={openKeys}
          settings={settings}
          replay={replay}
          tagHint={
            replayMode === 'filtered'
              ? [
                  selectedDomain ? '当前只重放来自 ' + selectedDomain + ' 的收藏。' : '',
                  visibleSelectedTags.length > 1
                    ? '当前选了多个标签，结果需要同时包含这些标签。'
                    : ''
                ]
                  .filter(Boolean)
                  .join(' ')
              : ''
          }
          onToggleBackground={() =>
            void handleSettingChange({ replayInBackground: !settings.replayInBackground })
          }
          onConfirm={() => void startReplay()}
          onCancel={handleCancelReplay}
          onClose={handleSheetClose}
        />
      ) : null}

      {dirDialog ? (
        <DirectoryDialog
          state={dirDialog}
          localCount={items.length}
          onDecide={(decision) => void handleDirDecision(decision)}
          onCancel={() => closeDirDialog()}
        />
      ) : null}

      {toast ? (
        <div className="toast-wrap" aria-live="polite">
          <div className={'toast' + (toast.tone === 'error' ? ' is-error' : '')}>
            <Icon
              name={(toast.tone === 'error' || toast.tone === 'info' ? 'info' : 'check') as IconName}
            />
            <span>{toast.message}</span>
            {toast.action ? (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  const action = toast.action;
                  dismissToast();
                  action?.run();
                }}
              >
                {toast.action.label}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
