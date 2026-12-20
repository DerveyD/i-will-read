import { describe, expect, it } from 'vitest';
import { dedupeSources } from './collect';
import {
  collectDomains,
  computeDomainCounts,
  computeTagCounts,
  countUntagged,
  filterItems,
  matchesQuery,
  pruneSelectedTags
} from './filters';
import { MENU, menuTitles } from './menu';
import { mergeLibraries } from './merge';
import { planReplay } from './replay';
import { pickFocusAfterAll, pickRightmostRemainingTab, selectTabs } from './scope';
import { keysForAppend, keysForPrepend, moveItem, sortByKey } from './sort';
import { addTag, allTagsInUse, cleanTag, normalizeTagList, removeTag } from './tags';
import type { Item, TabLike } from './types';
import { displayUrl, domainOf, isCollectableUrl, isNewTabUrl, normalizeHttpUrl, titleFallback, urlKey } from './url';

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  const url = overrides.url ?? 'https://example.com/' + id;
  return {
    id,
    url,
    urlKey: urlKey(url),
    title: 'Item ' + id,
    iconId: null,
    tags: [],
    note: '',
    sortKey: 'a' + id,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  };
}

describe('url', () => {
  it('accepts only http(s) URLs', () => {
    expect(normalizeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(normalizeHttpUrl('http://example.com/')).toBe('http://example.com/');
    expect(isCollectableUrl('chrome://settings')).toBe(false);
    expect(isCollectableUrl('file:///tmp/a.html')).toBe(false);
    expect(isCollectableUrl('javascript:alert(1)')).toBe(false);
    expect(isCollectableUrl('not a url')).toBe(false);
    expect(isCollectableUrl('')).toBe(false);
  });

  it('normalizes host case, default ports and bare origins', () => {
    expect(urlKey('HTTPS://Example.COM:443')).toBe('https://example.com/');
    expect(urlKey('http://example.com:80/a/b')).toBe('http://example.com/a/b');
    expect(urlKey('https://example.com:8443/a')).toBe('https://example.com:8443/a');
    expect(urlKey('  https://example.com/Path?x=1  ')).toBe('https://example.com/Path?x=1');
  });

  it('keeps hash, query order and tracking parameters', () => {
    expect(urlKey('https://example.com/app#/route?a=1')).toBe('https://example.com/app#/route?a=1');
    expect(urlKey('https://example.com/a?utm_source=x&b=2')).toBe('https://example.com/a?utm_source=x&b=2');
    expect(urlKey('https://example.com/a?b=2&a=1')).not.toBe(urlKey('https://example.com/a?a=1&b=2'));
  });

  it('treats different paths and hashes as different pages', () => {
    expect(urlKey('https://example.com/a')).not.toBe(urlKey('https://example.com/b'));
    expect(urlKey('https://example.com/a#one')).not.toBe(urlKey('https://example.com/a#two'));
  });

  it('recognizes browser new-tab pages', () => {
    expect(isNewTabUrl('chrome://newtab/')).toBe(true);
    expect(isNewTabUrl('chrome://newtab')).toBe(true);
    expect(isNewTabUrl('edge://newtab/')).toBe(true);
    expect(isNewTabUrl('chrome://new-tab-page/')).toBe(true);
    expect(isNewTabUrl('chrome-search://local-ntp/local-ntp.html')).toBe(true);
    expect(isNewTabUrl('chrome://settings')).toBe(false);
    expect(isNewTabUrl('https://newtab.example.com/')).toBe(false);
    expect(isNewTabUrl(undefined)).toBe(false);
  });

  it('returns an empty key for unsupported URLs', () => {
    expect(urlKey('chrome://extensions')).toBe('');
    expect(urlKey('')).toBe('');
  });

  it('displayUrl and titleFallback are readable', () => {
    expect(displayUrl('https://www.example.com/a/b')).toBe('example.com/a/b');
    expect(titleFallback('https://www.example.com/a/b')).toBe('example.com');
    expect(titleFallback('not a url')).toBe('未命名页面');
  });
});

describe('scope selection', () => {
  const tabs: TabLike[] = [
    { id: 1, index: 0, url: 'https://a.com/', pinned: true, title: 'A' },
    { id: 2, index: 1, url: 'https://b.com/', title: 'B' },
    { id: 3, index: 2, url: 'chrome://settings', title: 'Settings' },
    { id: 4, index: 3, url: 'https://c.com/', title: 'C' },
    { id: 5, index: 4, url: 'https://d.com/#x', title: 'D' },
    { id: 6, index: 5, url: 'chrome://newtab/', title: 'New' }
  ];

  it('all selects collectable tabs and reports pinned, unsupported and existing new tabs', () => {
    const result = selectTabs(tabs, 'all', undefined, true);
    expect(result.selected.map((t) => t.id)).toEqual([2, 4, 5]);
    expect(result.skippedPinned).toBe(1);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.existingNewTabs.map((t) => t.id)).toEqual([6]);
    expect(result.missingTarget).toBe(false);
  });

  it('all with skipPinned=false includes pinned but still skips unsupported', () => {
    const result = selectTabs(tabs, 'all', undefined, false);
    expect(result.selected.map((t) => t.id)).toEqual([1, 2, 4, 5]);
    expect(result.skippedPinned).toBe(0);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.existingNewTabs.map((t) => t.id)).toEqual([6]);
  });

  it('all keeps a pinned new tab protected when skipPinned is on', () => {
    const withPinnedNewTab = [
      { id: 10, index: 0, url: 'chrome://newtab/', pinned: true, title: 'New' },
      { id: 11, index: 1, url: 'https://a.com/', title: 'A' }
    ];
    const result = selectTabs(withPinnedNewTab, 'all', undefined, true);
    expect(result.selected.map((t) => t.id)).toEqual([11]);
    expect(result.skippedPinned).toBe(1);
    expect(result.existingNewTabs).toEqual([]);
  });

  it('after selects tabs strictly after the target, excluding the target itself', () => {
    const result = selectTabs(tabs, 'after', 4, true);
    expect(result.selected.map((t) => t.id)).toEqual([5]);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.existingNewTabs).toEqual([]);
  });

  it('before selects tabs strictly before the target, excluding the target itself', () => {
    const result = selectTabs(tabs, 'before', 4, true);
    expect(result.selected.map((t) => t.id)).toEqual([2]);
    expect(result.skippedPinned).toBe(1);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.existingNewTabs).toEqual([]);
  });

  it('sorts by tab index rather than array order', () => {
    const shuffled = [...tabs].reverse();
    const result = selectTabs(shuffled, 'all', undefined, false);
    expect(result.selected.map((t) => t.id)).toEqual([1, 2, 4, 5]);
    expect(result.existingNewTabs.map((t) => t.id)).toEqual([6]);
  });

  it('skips the active tab for scope all when requested, without treating it as unsupported or blank', () => {
    const withActive = tabs.map((tab) => ({ ...tab, active: tab.id === 4 }));
    const result = selectTabs(withActive, 'all', undefined, true, { skipActiveTab: true });
    expect(result.selected.map((t) => t.id)).toEqual([2, 5]);
    expect(result.skippedActive).toBe(1);
    expect(result.skippedUnsupported).toBe(1);
    expect(result.existingNewTabs.map((t) => t.id)).toEqual([6]);
    expect(result.skippedPinned).toBe(1);
  });

  it('keeps an active blank new tab out of the existing-new-tabs cleanup', () => {
    const withActiveNewTab = tabs.map((tab) => ({ ...tab, active: tab.id === 6 }));
    const result = selectTabs(withActiveNewTab, 'all', undefined, true, { skipActiveTab: true });
    expect(result.selected.map((t) => t.id)).toEqual([2, 4, 5]);
    expect(result.skippedActive).toBe(1);
    expect(result.existingNewTabs).toEqual([]);
  });

  it('counts a pinned active tab under pinned protection first', () => {
    const withActivePinned = tabs.map((tab) => ({ ...tab, active: tab.id === 1 }));
    const result = selectTabs(withActivePinned, 'all', undefined, true, { skipActiveTab: true });
    expect(result.selected.map((t) => t.id)).toEqual([2, 4, 5]);
    expect(result.skippedPinned).toBe(1);
    expect(result.skippedActive).toBe(0);
    expect(result.existingNewTabs.map((t) => t.id)).toEqual([6]);
  });

  it('can collect the active tab when lazy skipping is off or for before/after scopes', () => {
    const withActive = tabs.map((tab) => ({ ...tab, active: tab.id === 5 }));
    const all = selectTabs(withActive, 'all', undefined, true, { skipActiveTab: false });
    expect(all.selected.map((t) => t.id)).toEqual([2, 4, 5]);
    expect(all.skippedActive).toBe(0);
    const after = selectTabs(withActive, 'after', 4, true, { skipActiveTab: true });
    expect(after.selected.map((t) => t.id)).toEqual([5]);
    expect(after.skippedActive).toBe(0);
    expect(after.skippedUnsupported).toBe(1);
  });

  it('prefers the current page after collect-all if it still exists', () => {
    const snapshot = [
      { id: 1, index: 0, url: 'https://pinned.com/', pinned: true },
      { id: 2, index: 1, url: 'https://current.com/', active: true },
      { id: 3, index: 2, url: 'https://collected.com/' },
      { id: 4, index: 3, url: 'about:blank' }
    ];
    // Current page survives, even though about:blank is further right.
    expect(pickFocusAfterAll(snapshot, [3], 2)?.id).toBe(2);
    // Current page was collected: fall back to the rightmost remaining tab.
    expect(pickFocusAfterAll(snapshot, [2, 3], 2)?.id).toBe(4);
    // Nothing remains: caller must create a new tab.
    expect(pickFocusAfterAll(snapshot, [1, 2, 3, 4], 2)).toBeNull();
    // No current tab id: rightmost remaining tab.
    expect(pickFocusAfterAll(snapshot, [3], null)?.id).toBe(4);
    // Tabs without ids cannot be removed and count as remaining.
    expect(pickFocusAfterAll([{ index: 0, url: 'https://no-id.com/' }], [1, 2], 99)?.index).toBe(0);
  });

  it('honors an explicitly protected current-page id over the active flag', () => {
    const snapshot = [
      { id: 1, index: 0, url: 'https://a.com/' },
      { id: 2, index: 1, url: 'https://b.com/', active: true },
      { id: 3, index: 2, url: 'https://c.com/' }
    ];
    const result = selectTabs(snapshot, 'all', undefined, true, {
      skipActiveTab: true,
      protectedTabId: 1
    });
    expect(result.selected.map((t) => t.id)).toEqual([2, 3]);
    expect(result.skippedActive).toBe(1);
    // An id that is not in this window falls back to the snapshot's active tab.
    const fallback = selectTabs(snapshot, 'all', undefined, true, {
      skipActiveTab: true,
      protectedTabId: 999
    });
    expect(fallback.selected.map((t) => t.id)).toEqual([1, 3]);
    expect(fallback.skippedActive).toBe(1);
  });

  it('picks the rightmost tab that remains after removals', () => {
    const unsorted = [
      { id: 3, index: 2, url: 'https://c.com/' },
      { id: 1, index: 0, url: 'https://a.com/' },
      { id: 2, index: 1, url: 'https://b.com/' }
    ];
    expect(pickRightmostRemainingTab(unsorted, [1, 3])?.id).toBe(2);
    expect(pickRightmostRemainingTab(unsorted, [1, 2, 3])).toBeNull();
    expect(pickRightmostRemainingTab(unsorted, [])?.id).toBe(3);
    expect(pickRightmostRemainingTab(unsorted, [undefined, 3])?.id).toBe(2);
    const noIds = [
      { index: 0, url: 'https://no-id-a.com/' },
      { index: 1, url: 'https://no-id-b.com/' }
    ];
    expect(pickRightmostRemainingTab(noIds, [1, 2])?.index).toBe(1);
  });

  it('reports a missing target', () => {
    const result = selectTabs(tabs, 'after', 99, true);
    expect(result.missingTarget).toBe(true);
    expect(result.selected).toEqual([]);
  });
});

describe('dedupeSources', () => {
  it('dedupes against existing items and within the incoming batch', () => {
    const existing = [makeItem('1', { url: 'https://a.com/x' })];
    const result = dedupeSources(existing, [
      { url: 'https://a.com/x', title: 'new title' },
      { url: 'https://b.com/', title: 'B' },
      { url: 'https://b.com/#/same', title: 'B hash' },
      { url: 'https://b.com/', title: 'B again' },
      { url: 'chrome://settings', title: 'internal' }
    ]);
    expect(result.fresh.map((f) => f.url)).toEqual(['https://b.com/', 'https://b.com/#/same']);
    expect(result.existingCount).toBe(2);
    expect(result.skippedUnsupported).toBe(1);
  });

  it('fills a fallback title and trims source URLs', () => {
    const result = dedupeSources([], [{ url: '  https://www.example.com/path  ', title: '   ' }]);
    expect(result.fresh[0].url).toBe('https://www.example.com/path');
    expect(result.fresh[0].title).toBe('example.com');
  });

  it('keeps a favIconUrl from any duplicate source in the batch', () => {
    const result = dedupeSources([], [
      { url: 'https://b.com/', title: 'B' },
      { url: 'https://b.com/', title: 'B', favIconUrl: 'https://b.com/favicon.ico' }
    ]);
    expect(result.fresh).toHaveLength(1);
    expect(result.fresh[0].favIconUrl).toBe('https://b.com/favicon.ico');
  });

  it('normalizes identity when matching existing items', () => {
    const existing = [makeItem('1', { url: 'https://example.com/a', urlKey: urlKey('https://EXAMPLE.com:443/a') })];
    const result = dedupeSources(existing, [{ url: 'https://example.com/a', title: 'x' }]);
    expect(result.fresh).toHaveLength(0);
    expect(result.existingCount).toBe(1);
  });
});

describe('filters and tags', () => {
  const items = [
    makeItem('1', { title: '设计 Tokens', url: 'https://figma.com/blog', note: '重点看变量', tags: ['设计', '稍后读'] }),
    makeItem('2', { title: 'MDN URL API', url: 'https://developer.mozilla.org/URL', note: 'hash 处理', tags: ['前端', '工具'] }),
    makeItem('3', { title: 'CSS :has()', url: 'https://ishadeed.com/has', note: '', tags: ['前端', '设计'] })
  ];

  it('matches all whitespace-separated tokens in title, url or note', () => {
    expect(matchesQuery(items[0], '设计')).toBe(true);
    expect(matchesQuery(items[0], 'figma 变量')).toBe(true);
    expect(matchesQuery(items[0], 'figma 不存在的词')).toBe(false);
    expect(matchesQuery(items[0], '')).toBe(true);
    expect(matchesQuery(items[0], 'mdn')).toBe(false);
  });

  it('filters by AND of selected tags', () => {
    expect(filterItems(items, '', ['前端']).map((i) => i.id)).toEqual(['2', '3']);
    expect(filterItems(items, '', ['前端', '设计']).map((i) => i.id)).toEqual(['3']);
    expect(filterItems(items, 'css', ['设计']).map((i) => i.id)).toEqual(['3']);
  });

  it('filters untagged items as an exclusive mode and counts them respecting the query', () => {
    const mixed = [
      ...items,
      makeItem('4', { title: 'Untagged 无标签', url: 'https://untagged.example/', note: '待整理', tags: [] }),
      makeItem('5', { title: 'Another untagged', url: 'https://another.example/', note: '', tags: [] })
    ];
    expect(filterItems(mixed, '', ['前端'], true).map((i) => i.id)).toEqual(['4', '5']);
    expect(filterItems(mixed, '整理', ['前端', '设计'], true).map((i) => i.id)).toEqual(['4']);
    expect(filterItems(mixed, 'css', [], true)).toEqual([]);
    expect(filterItems(mixed, '', [], true).map((i) => i.id)).toEqual(['4', '5']);
    expect(countUntagged(mixed, '')).toBe(2);
    expect(countUntagged(mixed, '无标签')).toBe(1);
    expect(countUntagged(mixed, 'css')).toBe(0);
    expect(countUntagged(mixed, 'another')).toBe(1);
  });

  it('computes dynamic chip counts based on search and other selected tags', () => {
    const counts = computeTagCounts(items, '', []);
    expect(counts.baseCount).toBe(3);
    expect(counts.counts.get('设计')).toBe(2);
    expect(counts.counts.get('前端')).toBe(2);
    expect(counts.counts.get('稍后读')).toBe(1);

    const withDesign = computeTagCounts(items, '', ['设计']);
    expect(withDesign.counts.get('设计')).toBe(2);
    expect(withDesign.counts.get('前端')).toBe(1);
    expect(withDesign.counts.get('稍后读')).toBe(1);
    expect(withDesign.counts.get('工具')).toBe(0);

    const withQuery = computeTagCounts(items, 'css', []);
    expect(withQuery.baseCount).toBe(1);
    expect(withQuery.counts.get('前端')).toBe(1);
    expect(withQuery.counts.get('设计')).toBe(1);
    expect(withQuery.counts.get('工具') ?? 0).toBe(0);
  });

  it('prunes selected tags that no longer exist', () => {
    expect(pruneSelectedTags(['设计', '已删除'], items)).toEqual(['设计']);
  });

  it('cleans, adds and canonicalizes tags', () => {
    expect(cleanTag('  # 稍后   读 ')).toBe('稍后 读');
    expect(addTag([], '设计', []).tags).toEqual(['设计']);
    expect(addTag(['Design'], 'design', ['Design']).error).toBe('duplicate');
    expect(addTag(['设计'], '  #设计 ').error).toBe('duplicate');
    expect(addTag(['设计'], 'Design', ['design']).tags).toEqual(['设计', 'design']);
    expect(addTag([], '   ').error).toBe('empty');
    expect(addTag([], 'x'.repeat(21)).error).toBe('too-long');
    expect(addTag(Array.from({ length: 20 }, (_, i) => 't' + i), 'new').error).toBe('too-many');
    expect(removeTag(['设计', '前端'], '设计')).toEqual(['前端']);
  });

  it('normalizes imported tag lists defensively', () => {
    expect(normalizeTagList([' 设计 ', '设计', 3, '', 'x'.repeat(21), '前端'])).toEqual(['设计', '前端']);
    expect(normalizeTagList('not an array')).toEqual([]);
  });

  it('orders tags by usage, then locale', () => {
    expect(allTagsInUse(items)).toEqual(['前端', '设计', '工具', '稍后读']);
  });
});

describe('sorting', () => {
  it('prepend keys are sorted and below the existing first key', () => {
    const keys = keysForPrepend('a5', 3);
    expect(keys).toHaveLength(3);
    expect([...keys].sort()).toEqual(keys);
    expect(keys[2] < 'a5').toBe(true);
    expect(keys[0] < keys[1]).toBe(true);
  });

  it('prepend keys work with an empty library', () => {
    const keys = keysForPrepend(null, 3);
    expect([...keys].sort()).toEqual(keys);
  });

  it('append keys are sorted and above the existing last key', () => {
    const keys = keysForAppend('a5', 3);
    expect([...keys].sort()).toEqual(keys);
    expect(keys[0] > 'a5').toBe(true);
  });

  it('moves an item before / after a target and keeps list order', () => {
    const items = [
      makeItem('1', { sortKey: 'a0' }),
      makeItem('2', { sortKey: 'a1' }),
      makeItem('3', { sortKey: 'a2' }),
      makeItem('4', { sortKey: 'a3' })
    ];
    const afterFirst = moveItem(items, '4', '1', true);
    expect(afterFirst.map((i) => i.id)).toEqual(['1', '4', '2', '3']);
    expect(afterFirst[1].sortKey > 'a0').toBe(true);
    expect(afterFirst[1].sortKey < 'a1').toBe(true);

    const beforeThird = moveItem(items, '1', '3', false);
    expect(beforeThird.map((i) => i.id)).toEqual(['2', '1', '3', '4']);

    const toEnd = moveItem(items, '1', '4', true);
    expect(toEnd.map((i) => i.id)).toEqual(['2', '3', '4', '1']);
    expect(toEnd[3].sortKey > 'a3').toBe(true);

    const sorted = sortByKey(afterFirst);
    expect(sorted.map((i) => i.id)).toEqual(['1', '4', '2', '3']);
  });

  it('is a no-op for missing drag/target ids and same id', () => {
    const items = [makeItem('1', { sortKey: 'a0' }), makeItem('2', { sortKey: 'a1' })];
    expect(moveItem(items, 'nope', '1', true).map((i) => i.id)).toEqual(['1', '2']);
    expect(moveItem(items, '1', 'nope', true).map((i) => i.id)).toEqual(['1', '2']);
    expect(moveItem(items, '1', '1', true).map((i) => i.id)).toEqual(['1', '2']);
  });
});

describe('replay planning', () => {
  it('opens unopened items in filtered order and skips opened URLs', () => {
    const items = [
      makeItem('1', { url: 'https://a.com/', sortKey: 'a0' }),
      makeItem('2', { url: 'https://b.com/#/route', sortKey: 'a1' }),
      makeItem('3', { url: 'https://c.com/', sortKey: 'a2' })
    ];
    const open = new Set([urlKey('https://b.com/#/route'), urlKey('https://other.com/')]);
    const plan = planReplay(items, open);
    expect(plan.toOpen.map((i) => i.id)).toEqual(['1', '3']);
    expect(plan.skipped.map((i) => i.id)).toEqual(['2']);
  });

  it('returns an empty plan when everything is already open', () => {
    const items = [makeItem('1')];
    const plan = planReplay(items, [items[0].urlKey]);
    expect(plan.toOpen).toEqual([]);
    expect(plan.skipped).toHaveLength(1);
  });
});

describe('mergeLibraries', () => {
  const now = 1_700_000_000_000;

  it('keeps local order and appends directory-only items', () => {
    const local = [
      makeItem('l1', { sortKey: 'a1', url: 'https://local.com/1' }),
      makeItem('l2', { sortKey: 'a2', url: 'https://local.com/2' })
    ];
    const imported = [
      makeItem('d1', { sortKey: 'b0', url: 'https://dir.com/1' }),
      makeItem('d2', { sortKey: 'b1', url: 'https://local.com/1' })
    ];
    const { items } = mergeLibraries(local, imported, now);
    expect(items.map((i) => i.id)).toEqual(['l1', 'l2', 'd1']);
    expect(items[2].urlKey).toBe(urlKey('https://dir.com/1'));
    expect(items[0].updatedAt).toBe(now);
    expect(items[1].updatedAt).toBe(1);
  });

  it('merges conflicts: local title wins, empty local fields are filled, tags are unioned', () => {
    const local = [
      makeItem('l1', {
        sortKey: 'a1',
        url: 'https://same.com/x',
        title: 'My title',
        note: '',
        tags: ['设计'],
        iconId: null,
        createdAt: 50
      })
    ];
    const imported = [
      makeItem('d1', {
        sortKey: 'b0',
        url: 'https://same.com/x',
        title: 'Dir title',
        note: 'Dir note',
        tags: ['设计', '稍后读', 'DESIGN'],
        iconId: 'icon-d',
        createdAt: 10
      })
    ];
    const { items } = mergeLibraries(local, imported, now);
    expect(items).toHaveLength(1);
    expect(items[0].id).toBe('l1');
    expect(items[0].title).toBe('My title');
    expect(items[0].note).toBe('Dir note');
    expect(items[0].tags).toEqual(['设计', '稍后读', 'DESIGN']);
    expect(items[0].iconId).toBe('icon-d');
    expect(items[0].createdAt).toBe(10);
  });

  it('keeps the local note when it is non-empty and local icon when present', () => {
    const local = [makeItem('l1', { sortKey: 'a1', note: 'local note', iconId: 'icon-l', url: 'https://same.com/x' })];
    const imported = [makeItem('d1', { sortKey: 'b0', note: 'dir note', iconId: 'icon-d', url: 'https://same.com/x' })];
    const { items } = mergeLibraries(local, imported, now);
    expect(items[0].note).toBe('local note');
    expect(items[0].iconId).toBe('icon-l');
  });

  it('dedupes repeated URLs within the imported file and drops invalid URLs', () => {
    const imported = [
      makeItem('d1', { sortKey: 'b0', url: 'https://dir.com/1', tags: [] }),
      makeItem('d2', { sortKey: 'b1', url: 'https://dir.com/1', tags: [] }),
      makeItem('d3', { sortKey: 'b2', url: 'chrome://settings', tags: [] })
    ];
    const { items } = mergeLibraries([], imported, now);
    expect(items.filter((i) => i.urlKey === urlKey('https://dir.com/1'))).toHaveLength(1);
    expect(items.some((i) => i.url.includes('chrome://'))).toBe(false);
  });

  it('does not mutate the input arrays', () => {
    const local = [makeItem('l1', { sortKey: 'a1', tags: ['设计'] })];
    const imported = [makeItem('d1', { sortKey: 'b0', url: 'https://same.com/x' })];
    const snapshot = JSON.stringify(local);
    mergeLibraries(local, imported, now);
    expect(JSON.stringify(local)).toBe(snapshot);
  });
});

describe('context menu labels', () => {
  it('uses right/left for a horizontal tab strip', () => {
    const titles = menuTitles('horizontal');
    expect(titles[MENU.ALL]).toBe('收纳本窗口全部页签');
    expect(titles[MENU.AFTER]).toBe('收纳右侧全部页签');
    expect(titles[MENU.BEFORE]).toBe('收纳左侧全部页签');
    expect(titles[MENU.SAVE]).toBe('收藏此页签（不关闭）');
  });

  it('uses below/above for a vertical tab strip', () => {
    const titles = menuTitles('vertical');
    expect(titles[MENU.ALL]).toBe('收纳本窗口全部页签');
    expect(titles[MENU.AFTER]).toBe('收纳下方全部页签');
    expect(titles[MENU.BEFORE]).toBe('收纳上方全部页签');
    expect(titles[MENU.SAVE]).toBe('收藏此页签（不关闭）');
  });
});

describe('domain facet', () => {
  it('derives normalized domains from link URLs', () => {
    expect(domainOf('https://www.Example.com/path')).toBe('example.com');
    expect(domainOf('https://sub.example.com./x')).toBe('sub.example.com');
    expect(domainOf('http://127.0.0.1:8080/a')).toBe('127.0.0.1');
    expect(domainOf('not a url')).toBe('');
  });

  it('collects unique domains, filters by domain and excludes it while counting options', () => {
    const mixed = [
      makeItem('d1', { title: 'GitHub A', url: 'https://github.com/a', tags: ['工具'] }),
      makeItem('d2', { title: 'GitHub B', url: 'https://www.github.com/b', tags: ['前端'] }),
      makeItem('d3', { title: 'MDN', url: 'https://developer.mozilla.org/x', tags: ['工具'] }),
      makeItem('d4', { title: 'Local untagged', url: 'http://127.0.0.1:3000/x', tags: [] })
    ];
    expect(collectDomains(mixed)).toEqual(['127.0.0.1', 'developer.mozilla.org', 'github.com']);
    expect(filterItems(mixed, '', [], false, 'github.com').map((i) => i.id)).toEqual(['d1', 'd2']);
    expect(filterItems(mixed, '', ['工具'], false, 'github.com').map((i) => i.id)).toEqual(['d1']);
    expect(filterItems(mixed, '', [], true, 'github.com').map((i) => i.id)).toEqual([]);
    expect(filterItems(mixed, 'mdn', ['工具'], false, 'github.com')).toEqual([]);
    expect(filterItems(mixed, 'untagged', [], true, '127.0.0.1').map((i) => i.id)).toEqual(['d4']);

    const withToolTag = computeDomainCounts(mixed, '', ['工具']);
    expect(withToolTag.baseCount).toBe(2);
    expect(withToolTag.counts.get('github.com')).toBe(1);
    expect(withToolTag.counts.get('developer.mozilla.org')).toBe(1);
    expect(withToolTag.counts.get('127.0.0.1')).toBeUndefined();

    const untaggedDomains = computeDomainCounts(mixed, '', [], true);
    expect(untaggedDomains.baseCount).toBe(1);
    expect(untaggedDomains.counts.get('127.0.0.1')).toBe(1);

    const queryDomains = computeDomainCounts(mixed, 'github', [], false);
    expect(queryDomains.baseCount).toBe(2);
    expect(queryDomains.counts.get('github.com')).toBe(2);
  });

  it('tag and untagged counts respect the selected domain', () => {
    const mixed = [
      makeItem('m1', { url: 'https://github.com/a', tags: ['工具', '前端'] }),
      makeItem('m2', { url: 'https://www.github.com/b', tags: ['工具'] }),
      makeItem('m3', { url: 'https://mdn.dev/x', tags: ['前端'] }),
      makeItem('m4', { url: 'https://github.com/untagged', tags: [] })
    ];
    const tagsInGithub = computeTagCounts(mixed, '', [], 'github.com');
    expect(tagsInGithub.baseCount).toBe(3);
    expect(tagsInGithub.counts.get('工具')).toBe(2);
    expect(tagsInGithub.counts.get('前端')).toBe(1);
    expect(computeTagCounts(mixed, '', [], 'mdn.dev').baseCount).toBe(1);
    expect(countUntagged(mixed, '', 'github.com')).toBe(1);
    expect(countUntagged(mixed, '', 'mdn.dev')).toBe(0);
  });
});
