import { MENU, menuTitles, type MenuId } from './core/menu';
import { pickFocusAfterAll, selectTabs } from './core/scope';
import type { CollectResult, CollectScope, ClosedTabInfo } from './core/types';
import { isCollectableUrl, titleFallback } from './core/url';
import { collectIntoLibrary, type IconPayload } from './storage/db';
import { getSettings } from './storage/settings';

function createMenu(properties: chrome.contextMenus.CreateProperties): Promise<void> {
  return new Promise((resolve) => {
    chrome.contextMenus.create(properties, () => {
      // Reading lastError prevents noisy "duplicate id" reports after re-creation.
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

let menuQueue: Promise<void> = Promise.resolve();

async function setupMenus(): Promise<void> {
  const settings = await getSettings();
  const titles = menuTitles(settings.layout);
  await new Promise<void>((resolve) => {
    chrome.contextMenus.removeAll(() => resolve());
  });
  const contexts: NonNullable<chrome.contextMenus.CreateProperties['contexts']> = ['tab'];
  await createMenu({ id: MENU.ALL, title: titles[MENU.ALL], contexts });
  await createMenu({ id: MENU.AFTER, title: titles[MENU.AFTER], contexts });
  await createMenu({ id: MENU.BEFORE, title: titles[MENU.BEFORE], contexts });
  await createMenu({ id: MENU.SEPARATOR, type: 'separator', contexts });
  await createMenu({ id: MENU.SAVE, title: titles[MENU.SAVE], contexts });
}

function refreshMenus(): void {
  menuQueue = menuQueue.then(setupMenus, setupMenus).catch(() => undefined);
}

async function setPanelBehavior(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    /* older browsers may not support this call */
  }
}

async function broadcast(message: unknown): Promise<void> {
  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // No side panel page is open to receive the message.
  }
}

function faviconUrlFor(pageUrl: string): string {
  return chrome.runtime.getURL('_favicon/') + '?pageUrl=' + encodeURIComponent(pageUrl) + '&size=32';
}

function buffersEqual(a: ArrayBuffer, b: ArrayBuffer): boolean {
  if (a.byteLength !== b.byteLength) return false;
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

let defaultFaviconPromise: Promise<ArrayBuffer | null> | null = null;

/** Bytes Chrome returns from _favicon for a page without an icon. */
function getDefaultFaviconBytes(): Promise<ArrayBuffer | null> {
  if (!defaultFaviconPromise) {
    defaultFaviconPromise = (async () => {
      try {
        const response = await fetch(faviconUrlFor('https://i-will-read.invalid/'));
        if (!response.ok) return null;
        const blob = await response.blob();
        if (!blob.size) return null;
        return await blob.arrayBuffer();
      } catch {
        return null;
      }
    })().then((bytes) => {
      if (!bytes) defaultFaviconPromise = null;
      return bytes;
    });
  }
  return defaultFaviconPromise;
}

/**
 * Fetch the favicon Chrome is showing for the tab (the one before the tab
 * title). Chrome exposes it through _favicon, but returns a placeholder icon
 * when the page has none or the icon has not been cached yet:
 * - no favIconUrl on the tab => there is no icon; do not store anything;
 * - a placeholder identical to Chrome's default icon => retry briefly and then
 *   return null instead of storing a fake/empty icon that wastes space.
 */
async function fetchFavicon(url: string, favIconUrl?: string): Promise<IconPayload | null> {
  if (!favIconUrl || !favIconUrl.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const defaultBytes = await getDefaultFaviconBytes();
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
      }
      let response: Response;
      try {
        response = await fetch(faviconUrlFor(url), { signal: controller.signal, cache: 'no-store' });
      } catch {
        return null;
      }
      if (!response.ok) return null;
      const blob = await response.blob();
      if (!blob.size) return null;
      const bytes = await blob.arrayBuffer();
      if (defaultBytes && buffersEqual(bytes, defaultBytes)) {
        // The icon may still be committing to Chrome's favicon cache; retry.
        continue;
      }
      const mime = blob.type || 'image/png';
      return { blob: new Blob([bytes], { type: mime }), mime };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function emptyResult(scope: CollectScope | 'single'): CollectResult {
  return {
    ok: true,
    scope,
    added: 0,
    existing: 0,
    closed: 0,
    closedFailed: 0,
    skippedPinned: 0,
    skippedActive: 0,
    skippedUnsupported: 0,
    closedTabs: [],
    openedNewTab: false,
    message: ''
  };
}

function skippedReason(pinned: number, unsupported: number): string {
  const parts: string[] = [];
  if (pinned) parts.push(pinned + ' 个固定页签');
  if (unsupported) parts.push(unsupported + ' 个内部页面');
  return parts.join('、');
}

async function getWindowTabs(windowId: number): Promise<chrome.tabs.Tab[]> {
  const tabs = await chrome.tabs.query({ windowId });
  return [...tabs].sort((a, b) => a.index - b.index);
}

async function setBadge(text: string, color = '#1f6f58'): Promise<void> {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
  } catch {
    /* badge is best-effort */
  }
}

async function resolveWindowId(preferred?: number): Promise<number | null> {
  if (typeof preferred === 'number') {
    try {
      const win = await chrome.windows.get(preferred);
      if (win && typeof win.id === 'number') return win.id;
    } catch {
      /* fall through to last focused */
    }
  }
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    return typeof win.id === 'number' ? win.id : null;
  } catch {
    return null;
  }
}

function messageForCollect(
  added: number,
  existing: number,
  closedTabs: number,
  closedFailed: number,
  skippedPinned: number,
  skippedActive: number,
  skippedUnsupported: number
): string {
  const parts = ['已收纳 ' + closedTabs + ' 个页签'];
  if (added) parts.push('新增 ' + added);
  if (existing) parts.push('已存在 ' + existing);
  if (skippedPinned) parts.push('跳过 ' + skippedPinned + ' 个固定页签');
  if (skippedActive) parts.push('保留当前页面');
  if (skippedUnsupported) parts.push('跳过 ' + skippedUnsupported + ' 个内部页面');
  if (closedFailed) parts.push(closedFailed + ' 个页签未能关闭');
  return parts.join(' · ');
}

/**
 * Collect tabs from a window, persist them, then close the selected tabs.
 * - all: creates the replacement new tab before closing, so the window is never left empty.
 * - after/before: the right-clicked tab is not part of the selection and becomes active.
 */
async function collectTabs(
  windowId: number,
  scope: CollectScope,
  targetTabId?: number,
  protectedTabId?: number
): Promise<CollectResult> {
  const result = emptyResult(scope);
  const settings = await getSettings();
  const tabs = await getWindowTabs(windowId);
  const activeFromSnapshot = tabs.find((tab) => tab.active === true)?.id;
  // The side panel can pass the tab the user was looking at explicitly. Prefer
  // it when it exists in this window; fall back to the snapshot's active flag.
  const explicitCurrent =
    typeof protectedTabId === 'number' ? tabs.find((tab) => tab.id === protectedTabId) : undefined;
  const currentTabId: number | null =
    typeof explicitCurrent?.id === 'number'
      ? explicitCurrent.id
      : typeof activeFromSnapshot === 'number'
        ? activeFromSnapshot
        : null;
  const selection = selectTabs(tabs, scope, targetTabId, settings.skipPinned, {
    skipActiveTab: settings.skipActiveTabForAll,
    protectedTabId: currentTabId
  });
  result.skippedPinned = selection.skippedPinned;
  result.skippedActive = selection.skippedActive;
  result.skippedUnsupported = selection.skippedUnsupported;

  if (selection.missingTarget) {
    result.ok = false;
    result.error = 'target-missing';
    result.message = '找不到目标页签，可能已经被关闭';
    return result;
  }

  const selectedTabs = selection.selected.filter(
    (tab): tab is chrome.tabs.Tab & { id: number; url: string } =>
      typeof tab.id === 'number' && typeof tab.url === 'string' && isCollectableUrl(tab.url)
  );

  if (!selectedTabs.length) {
    const reason = skippedReason(selection.skippedPinned, selection.skippedUnsupported);
    const details: string[] = [];
    if (reason) details.push('已跳过 ' + reason);
    if (selection.skippedActive) details.push('当前页面已保留');
    result.message = '没有可收纳的页签' + (details.length ? '（' + details.join('；') + '）' : '');
    return result;
  }

  const collected = await collectIntoLibrary(
    selectedTabs.map((tab) => ({
      url: tab.url,
      title: tab.title || titleFallback(tab.url),
      pinned: tab.pinned,
      favIconUrl: tab.favIconUrl
    })),
    { fetchIcon: fetchFavicon }
  );
  result.added = collected.added;
  result.existing = collected.existing;

  const closableIds = selectedTabs.map((tab) => tab.id);
  const extraNewTabIds =
    scope === 'all'
      ? selection.existingNewTabs
          .map((tab) => tab.id)
          .filter((id): id is number => typeof id === 'number' && !closableIds.includes(id))
      : [];

  // For "collect all": only create a replacement tab when the window would be
  // left with no tabs at all. If the current page survives, keep focus on it;
  // otherwise focus the rightmost remaining tab (pinned tabs, internal pages...).
  let focusAfterAllId: number | null = null;
  let needsNewTab = false;
  if (scope === 'all') {
    const focusCandidate = pickFocusAfterAll(
      tabs,
      [...closableIds, ...extraNewTabIds],
      currentTabId
    );
    if (focusCandidate) {
      focusAfterAllId = typeof focusCandidate.id === 'number' ? focusCandidate.id : null;
    } else {
      needsNewTab = true;
    }
  }

  if (needsNewTab) {
    try {
      await chrome.tabs.create({ windowId, active: true });
      result.openedNewTab = true;
    } catch (error) {
      result.ok = false;
      result.error = error instanceof Error ? error.message : String(error);
      result.message = '新标签页创建失败，页签未关闭；已收纳 ' + selectedTabs.length + ' 个页签';
      return result;
    }
  }

  let closedInfos: ClosedTabInfo[] = [];
  let closedFailed = 0;
  try {
    await chrome.tabs.remove(closableIds);
    closedInfos = selectedTabs.map((tab) => ({
      url: tab.url,
      title: tab.title || titleFallback(tab.url),
      pinned: !!tab.pinned,
      windowId: tab.windowId
    }));
  } catch {
    // Batch removal failed part-way: find out what actually closed.
    let remainingIds = new Set<number>();
    try {
      const remaining = await getWindowTabs(windowId);
      remainingIds = new Set(
        remaining.map((tab) => tab.id).filter((id): id is number => typeof id === 'number')
      );
    } catch {
      remainingIds = new Set(closableIds);
    }
    const actuallyClosed = selectedTabs.filter((tab) => !remainingIds.has(tab.id));
    closedInfos = actuallyClosed.map((tab) => ({
      url: tab.url,
      title: tab.title || titleFallback(tab.url),
      pinned: !!tab.pinned,
      windowId: tab.windowId
    }));
    closedFailed = closableIds.length - actuallyClosed.length;
    result.error = '部分页签未能关闭';
  }

  if (scope === 'all') {
    // Remove existing blank/new-tab pages too. Pinned ones and the active tab
    // kept by the "keep current page" setting were already excluded above.
    if (extraNewTabIds.length) {
      try {
        await chrome.tabs.remove(extraNewTabIds);
      } catch {
        /* best-effort cleanup; an extra blank tab is harmless */
      }
    }

    if (!result.openedNewTab) {
      // Prefer the current page if it survived; otherwise the rightmost remaining
      // tab (pickFocusAfterAll already computed that target).
      let activated = false;
      if (focusAfterAllId !== null) {
        try {
          await chrome.tabs.update(focusAfterAllId, { active: true });
          activated = true;
        } catch {
          activated = false;
        }
      }
      if (!activated) {
        try {
          const remaining = await getWindowTabs(windowId);
          const last = remaining[remaining.length - 1];
          if (last && typeof last.id === 'number') {
            await chrome.tabs.update(last.id, { active: true });
            activated = true;
          }
        } catch {
          activated = false;
        }
      }
      if (!activated) {
        // The last remaining tab vanished concurrently (or had no id): create
        // a fresh tab so the window is not left empty.
        try {
          await chrome.tabs.create({ windowId, active: true });
          result.openedNewTab = true;
        } catch {
          /* the window may have been closed in the meantime */
        }
      }
      try {
        await chrome.windows.update(windowId, { focused: true });
      } catch {
        /* focusing the window is best-effort */
      }
    }
  } else if (typeof targetTabId === 'number') {
    try {
      await chrome.tabs.update(targetTabId, { active: true });
    } catch {
      /* the target tab disappeared; nothing else to activate */
    }
  }

  result.closed = closedInfos.length;
  result.closedFailed = closedFailed;
  result.closedTabs = closedInfos;
  result.message = messageForCollect(
    result.added,
    result.existing,
    result.closed,
    result.closedFailed,
    result.skippedPinned,
    result.skippedActive,
    result.skippedUnsupported
  );
  return result;
}

async function saveSingleTab(tab: chrome.tabs.Tab): Promise<CollectResult> {
  const result = emptyResult('single');
  if (typeof tab.id !== 'number' || !tab.url || !isCollectableUrl(tab.url)) {
    result.message = '浏览器内部页面不支持收藏';
    return result;
  }
  const title = tab.title || titleFallback(tab.url);
  const collected = await collectIntoLibrary(
    [{ url: tab.url, title, pinned: tab.pinned, favIconUrl: tab.favIconUrl }],
    { fetchIcon: fetchFavicon }
  );
  result.added = collected.added;
  result.existing = collected.existing;
  result.message =
    collected.added > 0
      ? '已收藏：' + title
      : collected.existing > 0
        ? '已在收藏中：' + title
        : '没有可收藏的内容';
  return result;
}

async function finishCollection(result: CollectResult): Promise<CollectResult> {
  if (result.ok) {
    // Added count is useful on the toolbar badge when the side panel is closed;
    // a check mark still gives feedback for a duplicate/kept-only action.
    await setBadge(result.added > 0 ? String(result.added) : '✓');
  } else {
    await setBadge('!', '#b04738');
  }
  await broadcast({ type: 'collect-finished', result });
  return result;
}

async function runCollectSafely(
  windowId: number,
  scope: CollectScope,
  targetTabId?: number,
  protectedTabId?: number
): Promise<CollectResult> {
  try {
    return await finishCollection(await collectTabs(windowId, scope, targetTabId, protectedTabId));
  } catch (error) {
    const result = emptyResult(scope);
    result.ok = false;
    result.error = error instanceof Error ? error.message : String(error);
    result.message = '收纳失败：' + result.error;
    return finishCollection(result);
  }
}

async function runSaveSingleSafely(tab: chrome.tabs.Tab): Promise<CollectResult> {
  try {
    return await finishCollection(await saveSingleTab(tab));
  } catch (error) {
    const result = emptyResult('single');
    result.ok = false;
    result.error = error instanceof Error ? error.message : String(error);
    result.message = '收藏失败：' + result.error;
    return finishCollection(result);
  }
}

async function getActiveTabInLastFocusedWindow(): Promise<chrome.tabs.Tab | null> {
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (typeof win.id !== 'number') return null;
    const tabs = await chrome.tabs.query({ windowId: win.id, active: true });
    return tabs[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Keyboard commands work without opening the side panel: they resolve the last
 * focused normal window, run the same save/collect pipeline, update the badge
 * and broadcast to the panel only if it happens to be open.
 */
async function handleCommand(command: string): Promise<CollectResult | null> {
  if (command === 'save-current-tab') {
    const tab = await getActiveTabInLastFocusedWindow();
    if (!tab) {
      const result = emptyResult('single');
      result.ok = false;
      result.error = 'no-active-tab';
      result.message = '找不到当前页面';
      return finishCollection(result);
    }
    return runSaveSingleSafely(tab);
  }

  if (command === 'collect-all-tabs') {
    try {
      const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
      if (typeof win.id !== 'number') {
        const result = emptyResult('all');
        result.ok = false;
        result.error = 'no-window';
        result.message = '找不到可收纳的浏览器窗口';
        return finishCollection(result);
      }
      const [activeTab] = await chrome.tabs
        .query({ windowId: win.id, active: true })
        .catch(() => [] as chrome.tabs.Tab[]);
      return await runCollectSafely(win.id, 'all', undefined, activeTab?.id);
    } catch (error) {
      const result = emptyResult('all');
      result.ok = false;
      result.error = error instanceof Error ? error.message : String(error);
      result.message = '收纳失败：' + result.error;
      return finishCollection(result);
    }
  }

  return null;
}

async function restoreClosedTabs(tabs: ClosedTabInfo[]): Promise<{ restored: number; failed: number }> {
  let restored = 0;
  let failed = 0;
  for (const tab of tabs) {
    if (!isCollectableUrl(tab.url)) {
      failed++;
      continue;
    }
    let created = false;
    if (typeof tab.windowId === 'number') {
      try {
        await chrome.windows.get(tab.windowId);
        await chrome.tabs.create({
          windowId: tab.windowId,
          url: tab.url,
          active: false,
          pinned: !!tab.pinned
        });
        created = true;
      } catch {
        created = false;
      }
    }
    if (!created) {
      try {
        await chrome.tabs.create({ url: tab.url, active: false, pinned: !!tab.pinned });
        created = true;
      } catch {
        created = false;
      }
    }
    if (created) restored++;
    else failed++;
  }
  return { restored, failed };
}

function makeFailureResult(scope: CollectScope | 'single', error: unknown): CollectResult {
  const result = emptyResult(scope);
  result.ok = false;
  result.error = error instanceof Error ? error.message : String(error);
  result.message = '操作失败：' + result.error;
  return result;
}

/* ------------------------------------------------------------------------- */
/* Chrome event wiring                                                       */
/* ------------------------------------------------------------------------- */

chrome.runtime.onInstalled.addListener(() => {
  refreshMenus();
  void setPanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  refreshMenus();
  void setPanelBehavior();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !('settings' in changes)) return;
  refreshMenus();
});

chrome.commands.onCommand.addListener((command) => {
  void handleCommand(command).catch((error) =>
    console.error('I Will Read: command failed', command, error)
  );
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || typeof tab.windowId !== 'number') return;
  const menuId = info.menuItemId as MenuId;
  if (menuId === MENU.SAVE) {
    void runSaveSingleSafely(tab);
    return;
  }
  if (typeof tab.id !== 'number') return;
  if (menuId === MENU.ALL) void runCollectSafely(tab.windowId, 'all');
  else if (menuId === MENU.AFTER) void runCollectSafely(tab.windowId, 'after', tab.id);
  else if (menuId === MENU.BEFORE) void runCollectSafely(tab.windowId, 'before', tab.id);
});

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== 'object') return;
  const data = message as {
    type?: string;
    scope?: CollectScope;
    windowId?: number;
    targetTabId?: number;
    protectedTabId?: number;
    command?: string;
    tabs?: ClosedTabInfo[];
  };

  if (data.type === 'panel-ready') {
    void setBadge('');
    sendResponse({ ok: true });
    return;
  }

  if (data.type === 'collect') {
    const scope: CollectScope = data.scope === 'after' || data.scope === 'before' ? data.scope : 'all';
    (async () => {
      try {
        const windowId = await resolveWindowId(data.windowId);
        if (windowId === null) {
          const result = emptyResult(scope);
          result.ok = false;
          result.error = 'no-window';
          result.message = '找不到可收纳的浏览器窗口';
          return finishCollection(result);
        }
        return await runCollectSafely(windowId, scope, data.targetTabId, data.protectedTabId);
      } catch (error) {
        return finishCollection(makeFailureResult(scope, error));
      }
    })()
      .then((result) => sendResponse(result))
      .catch((error) => sendResponse(makeFailureResult(scope, error)));
    return true;
  }

  if (data.type === 'run-command' && typeof data.command === 'string') {
    handleCommand(data.command)
      .then((result) => sendResponse(result ?? { ok: false, message: '未知命令' }))
      .catch((error) => sendResponse(makeFailureResult('all', error)));
    return true;
  }

  if (data.type === 'undo-close') {
    const tabs = Array.isArray(data.tabs) ? data.tabs : [];
    restoreClosedTabs(tabs)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error) =>
        sendResponse({ ok: false, restored: 0, failed: tabs.length, error: String(error) })
      );
    return true;
  }
});

// Ensure panel behavior and menus exist even if the worker was woken without
// an install/startup event (for example after an extension reload).
void setPanelBehavior();
