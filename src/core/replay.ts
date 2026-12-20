import type { Item, ReplayPlan } from './types';
import { urlKey } from './url';

export function buildOpenUrlKeys(tabs: Array<{ url?: string }>): Set<string> {
  const keys = new Set<string>();
  for (const tab of tabs) {
    const key = urlKey(tab.url);
    if (key) keys.add(key);
  }
  return keys;
}

export function planReplay(filteredItems: Item[], openUrlKeys: Iterable<string>): ReplayPlan {
  const open = new Set(openUrlKeys);
  const toOpen: Item[] = [];
  const skipped: Item[] = [];
  for (const item of filteredItems) {
    if (open.has(item.urlKey)) skipped.push(item);
    else toOpen.push(item);
  }
  return { toOpen, skipped };
}
