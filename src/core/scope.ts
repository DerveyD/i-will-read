import type { CollectScope, ScopeSelection, TabLike } from './types';
import { isCollectableUrl, isNewTabUrl } from './url';

export interface SelectTabsOptions {
  /** Scope 'all' only: keep the currently active tab untouched. */
  skipActiveTab?: boolean;
  /**
   * Explicit id of the tab to treat as the current page (e.g. the active tab
   * reported by the side panel). Takes precedence over the snapshot's active flag.
   */
  protectedTabId?: number | null;
}

/**
 * Choose which tabs a collect command acts on.
 * - all: every tab in the passed window snapshot; existing new-tab pages are
 *   reported separately so the caller can replace them with the one fresh tab.
 * - after / before: tabs strictly after / before the target tab by index
 * Pinned tabs are skipped when skipPinned is true; non-http(s) pages are always
 * skipped. For scope 'all', the active tab is skipped first (and not counted as
 * unsupported / blank) when skipActiveTab is on, so it is never collected or
 * replaced; pinned protection takes precedence for counting a pinned active tab.
 */
export function selectTabs<T extends TabLike>(
  tabs: T[],
  scope: CollectScope,
  targetTabId: number | undefined,
  skipPinned: boolean,
  options: SelectTabsOptions = {}
): ScopeSelection<T> {
  const ordered = [...tabs].sort((a, b) => a.index - b.index);
  let pool: T[];

  if (scope === 'all') {
    pool = ordered;
  } else {
    const targetIndex = ordered.findIndex((tab) => tab.id === targetTabId);
    if (targetIndex === -1) {
      return {
        selected: [],
        skippedPinned: 0,
        skippedActive: 0,
        skippedUnsupported: 0,
        existingNewTabs: [],
        missingTarget: true
      };
    }
    const target = ordered[targetIndex];
    pool =
      scope === 'after'
        ? ordered.filter((tab) => tab.index > target.index)
        : ordered.filter((tab) => tab.index < target.index);
  }

  const activeTab =
    scope === 'all' && options.skipActiveTab
      ? (typeof options.protectedTabId === 'number'
          ? ordered.find((tab) => tab.id === options.protectedTabId)
          : undefined) ?? ordered.find((tab) => tab.active === true)
      : undefined;

  const selected: T[] = [];
  const existingNewTabs: T[] = [];
  let skippedPinned = 0;
  let skippedActive = 0;
  let skippedUnsupported = 0;

  for (const tab of pool) {
    if (skipPinned && tab.pinned) {
      skippedPinned++;
      continue;
    }
    if (activeTab && tab.id !== undefined && tab.id === activeTab.id) {
      // Keep the active page exactly as it is: not collected, not closed, and
      // not treated as a blank new tab even if it is the browser's new-tab page.
      skippedActive++;
      continue;
    }
    if (!isCollectableUrl(tab.url)) {
      if (scope === 'all' && isNewTabUrl(tab.url)) existingNewTabs.push(tab);
      else skippedUnsupported++;
      continue;
    }
    selected.push(tab);
  }

  return {
    selected,
    skippedPinned,
    skippedActive,
    skippedUnsupported,
    existingNewTabs,
    missingTarget: false
  };
}


/**
 * Focus target after "collect all":
 * 1. the current/active page if it still exists after removals;
 * 2. otherwise the rightmost remaining tab;
 * 3. null when no tabs would remain (caller should create a new tab).
 */
export function pickFocusAfterAll<T extends TabLike>(
  tabs: T[],
  removedIds: Iterable<number | undefined>,
  currentTabId: number | null | undefined
): T | null {
  const removed = new Set<number>();
  for (const id of removedIds) {
    if (typeof id === 'number') removed.add(id);
  }
  const remaining = [...tabs]
    .filter((tab) => tab.id === undefined || !removed.has(tab.id))
    .sort((a, b) => a.index - b.index);
  if (!remaining.length) return null;
  if (typeof currentTabId === 'number') {
    const current = remaining.find((tab) => tab.id === currentTabId);
    if (current) return current;
  }
  return remaining[remaining.length - 1];
}

/**
 * Return the rightmost tab that will still be open after removing the given
 * tab ids. Tabs without an id are treated as remaining (they cannot be removed).
 */
export function pickRightmostRemainingTab<T extends TabLike>(
  tabs: T[],
  removedIds: Iterable<number | undefined>
): T | null {
  const removed = new Set<number>();
  for (const id of removedIds) {
    if (typeof id === 'number') removed.add(id);
  }
  const remaining = [...tabs]
    .filter((tab) => tab.id === undefined || !removed.has(tab.id))
    .sort((a, b) => a.index - b.index);
  return remaining.length ? remaining[remaining.length - 1] : null;
}
