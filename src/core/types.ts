export type Layout = 'horizontal' | 'vertical';
export type CollectScope = 'all' | 'after' | 'before';

export interface Item {
  id: string;
  url: string;
  urlKey: string;
  title: string;
  iconId: string | null;
  tags: string[];
  note: string;
  sortKey: string;
  createdAt: number;
  updatedAt: number;
}

export interface Settings {
  layout: Layout;
  skipPinned: boolean;
  /** When collecting all tabs, keep the currently active tab untouched. */
  skipActiveTabForAll: boolean;
  replayInBackground: boolean;
}

export interface TabLike {
  id?: number;
  windowId?: number;
  index: number;
  url?: string;
  title?: string;
  pinned?: boolean;
  active?: boolean;
}

export interface ScopeSelection<T extends TabLike> {
  selected: T[];
  skippedPinned: number;
  /** Active tab kept open when the "keep current page" setting is on. */
  skippedActive: number;
  skippedUnsupported: number;
  /** Existing blank/new-tab pages. They are only closed for scope 'all'. */
  existingNewTabs: T[];
  missingTarget: boolean;
}

export interface CollectedSource {
  url: string;
  title: string;
  pinned?: boolean;
  /** URL of the favicon Chrome is showing for the tab, if any. */
  favIconUrl?: string;
}

export interface NewItemDraft {
  url: string;
  urlKey: string;
  title: string;
  favIconUrl?: string;
}

export interface DedupeResult {
  fresh: NewItemDraft[];
  existingCount: number;
  skippedUnsupported: number;
}

export interface ReplayPlan {
  toOpen: Item[];
  skipped: Item[];
}

export interface ClosedTabInfo {
  url: string;
  title: string;
  pinned: boolean;
  windowId?: number;
}

export interface CollectResult {
  ok: boolean;
  error?: string;
  scope: CollectScope | 'single';
  added: number;
  existing: number;
  closed: number;
  closedFailed: number;
  skippedPinned: number;
  skippedActive: number;
  skippedUnsupported: number;
  closedTabs: ClosedTabInfo[];
  openedNewTab: boolean;
  message: string;
}

export const DEFAULT_SETTINGS: Settings = {
  layout: 'horizontal',
  skipPinned: true,
  skipActiveTabForAll: true,
  replayInBackground: true
};
