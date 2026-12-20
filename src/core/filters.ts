import type { Item } from './types';
import { tagEquals } from './tags';
import { domainOf } from './url';

export function tokenizeQuery(query: string): string[] {
  return String(query ?? '')
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

export function matchesQuery(item: Pick<Item, 'title' | 'url' | 'note'>, query: string): boolean {
  const tokens = tokenizeQuery(query);
  if (!tokens.length) return true;
  const haystack = [item.title || '', item.url || '', item.note || ''].join('\n').toLocaleLowerCase();
  return tokens.every((token) => haystack.includes(token));
}

export function matchesDomain(item: Pick<Item, 'url'>, domain: string): boolean {
  return !domain || domainOf(item.url) === domain;
}

/**
 * Selected tags are ANDed: an item must contain every selected tag.
 * untaggedOnly is an exclusive filter mode: it matches items without any tag
 * and ignores selectedTags (the UI keeps the two modes mutually exclusive).
 * domain is an optional AND filter matched against the item URL's hostname
 * (with a leading www. removed); '' means all domains.
 */
export function filterItems(
  items: Item[],
  query: string,
  selectedTags: string[],
  untaggedOnly = false,
  domain = ''
): Item[] {
  return items.filter((item) => {
    if (!matchesQuery(item, query)) return false;
    if (!matchesDomain(item, domain)) return false;
    if (untaggedOnly) return item.tags.length === 0;
    return selectedTags.every((tag) => item.tags.some((candidate) => tagEquals(candidate, tag)));
  });
}

export function countUntagged(items: Item[], query: string, domain = ''): number {
  let count = 0;
  for (const item of items) {
    if (item.tags.length === 0 && matchesQuery(item, query) && matchesDomain(item, domain)) count++;
  }
  return count;
}

export function matchesSelectedTags(item: Pick<Item, 'tags'>, selectedTags: string[]): boolean {
  return selectedTags.every((tag) => item.tags.some((candidate) => tagEquals(candidate, tag)));
}

/**
 * Counts for tag chips: each count reflects the current search query, domain
 * filter and the other selected tags, while ignoring the chip's own selected
 * state so users can always see how many would match.
 */
export function computeTagCounts(
  items: Item[],
  query: string,
  selectedTags: string[],
  domain = ''
): { baseCount: number; counts: Map<string, number> } {
  const base = items.filter((item) => matchesQuery(item, query) && matchesDomain(item, domain));
  const counts = new Map<string, number>();
  for (const item of base) {
    for (const tag of item.tags) counts.set(tag.toLocaleLowerCase(), 0);
  }

  for (const item of base) {
    for (const tag of item.tags) {
      const others = selectedTags.filter((selected) => !tagEquals(selected, tag));
      if (!others.every((selected) => item.tags.some((candidate) => tagEquals(candidate, selected)))) continue;
      const key = tag.toLocaleLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }

  return { baseCount: base.length, counts };
}

/** Unique domains found in collected links, sorted for the dropdown. */
export function collectDomains(items: Item[]): string[] {
  const domains = new Set<string>();
  for (const item of items) {
    const domain = domainOf(item.url);
    if (domain) domains.add(domain);
  }
  return [...domains].sort((a, b) => a.localeCompare(b));
}

/**
 * Domain facet counts: the option list always contains every domain
 * in the library; counts reflect the current search and tag/untagged filter but
 * ignore the selected domain itself (all domains stay comparable).
 */
export function computeDomainCounts(
  items: Item[],
  query: string,
  selectedTags: string[],
  untaggedOnly = false
): { baseCount: number; counts: Map<string, number> } {
  const counts = new Map<string, number>();
  let baseCount = 0;
  for (const item of items) {
    if (!matchesQuery(item, query)) continue;
    if (untaggedOnly) {
      if (item.tags.length !== 0) continue;
    } else if (!matchesSelectedTags(item, selectedTags)) {
      continue;
    }
    baseCount++;
    const domain = domainOf(item.url);
    if (domain) counts.set(domain, (counts.get(domain) ?? 0) + 1);
  }
  return { baseCount, counts };
}

export function pruneSelectedTags(selectedTags: string[], items: Item[]): string[] {
  const used = new Set<string>();
  for (const item of items) for (const tag of item.tags) used.add(tag.toLocaleLowerCase());
  return selectedTags.filter((tag) => used.has(tag.toLocaleLowerCase()));
}
