import { useCallback, useEffect, useRef, useState } from 'react';
import { buildOpenUrlKeys } from '../core/replay';
import type { Item } from '../core/types';
import { getAllItems, getIcons, type IconRecord } from '../storage/db';

export interface LibraryState {
  items: Item[];
  icons: Record<string, string>;
  openKeys: Set<string>;
  loaded: boolean;
  refreshLibrary: () => Promise<void>;
  reloadOpenTabs: () => Promise<void>;
}

/**
 * Loads the IndexedDB library and keeps "which URLs are open" fresh from
 * browser tab events. Icon blobs are exposed as cached object URLs.
 */
export function useLibrary(): LibraryState {
  const [items, setItems] = useState<Item[]>([]);
  const [icons, setIcons] = useState<Record<string, string>>({});
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const urlsRef = useRef<Record<string, string>>({});
  const loadSeqRef = useRef(0);

  const refreshLibrary = useCallback(async (): Promise<void> => {
    const seq = ++loadSeqRef.current;
    const nextItems = await getAllItems();
    const ids = [
      ...new Set(nextItems.map((item) => item.iconId).filter((id): id is string => Boolean(id)))
    ];
    const records: Record<string, IconRecord> = await getIcons(ids);
    if (seq !== loadSeqRef.current) return;

    const previous = urlsRef.current;
    const nextUrls: Record<string, string> = {};
    for (const id of ids) {
      const record = records[id];
      if (!record) continue;
      nextUrls[id] = previous[id] ?? URL.createObjectURL(record.blob);
    }
    for (const [id, url] of Object.entries(previous)) {
      if (!nextUrls[id]) URL.revokeObjectURL(url);
    }
    urlsRef.current = nextUrls;
    setIcons(nextUrls);
    setItems(nextItems);
    if (seq === loadSeqRef.current) setLoaded(true);
  }, []);

  const reloadOpenTabs = useCallback(async (): Promise<void> => {
    const tabs = await chrome.tabs.query({});
    setOpenKeys(buildOpenUrlKeys(tabs));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await refreshLibrary();
      } catch (error) {
        console.error('I Will Read: failed to load library', error);
        if (!cancelled) setLoaded(true);
      }
      try {
        await reloadOpenTabs();
      } catch (error) {
        console.error('I Will Read: failed to query tabs', error);
      }
    })();

    const handleTabsChanged = (): void => {
      void reloadOpenTabs().catch(() => undefined);
    };
    const handleTabUpdated = (
      _tabId: number,
      changeInfo: { url?: string }
    ): void => {
      if (changeInfo.url) handleTabsChanged();
    };
    const handleReplaced = (): void => handleTabsChanged();
    const handleVisibility = (): void => {
      if (document.visibilityState !== 'visible') return;
      void reloadOpenTabs().catch(() => undefined);
      void refreshLibrary().catch(() => undefined);
    };

    chrome.tabs.onCreated.addListener(handleTabsChanged);
    chrome.tabs.onRemoved.addListener(handleTabsChanged);
    chrome.tabs.onUpdated.addListener(handleTabUpdated);
    chrome.tabs.onReplaced.addListener(handleReplaced);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      chrome.tabs.onCreated.removeListener(handleTabsChanged);
      chrome.tabs.onRemoved.removeListener(handleTabsChanged);
      chrome.tabs.onUpdated.removeListener(handleTabUpdated);
      chrome.tabs.onReplaced.removeListener(handleReplaced);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshLibrary, reloadOpenTabs]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(urlsRef.current)) URL.revokeObjectURL(url);
      urlsRef.current = {};
    };
  }, []);

  return { items, icons, openKeys, loaded, refreshLibrary, reloadOpenTabs };
}
