export const MAX_TAG_LENGTH = 20;
export const MAX_TAGS_PER_ITEM = 20;

export function cleanTag(raw: string): string {
  return String(raw ?? '')
    .trim()
    .replace(/^#+/, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function tagKey(tag: string): string {
  return String(tag ?? '').toLocaleLowerCase();
}

export function tagEquals(a: string, b: string): boolean {
  return tagKey(a) === tagKey(b);
}

export type TagAddError = 'empty' | 'too-long' | 'duplicate' | 'too-many';

export interface TagAddResult {
  tags: string[];
  error?: TagAddError;
  added?: string;
}

/**
 * Add a tag, canonicalizing to an existing spelling when one matches
 * case-insensitively. Returns a new array; input is not mutated.
 */
export function addTag(tags: string[], raw: string, knownTags: string[] = []): TagAddResult {
  const clean = cleanTag(raw);
  if (!clean) return { tags, error: 'empty' };
  if (Array.from(clean).length > MAX_TAG_LENGTH) return { tags, error: 'too-long' };
  if (tags.some((tag) => tagEquals(tag, clean))) return { tags, error: 'duplicate' };

  const known = knownTags.find((tag) => tagEquals(tag, clean));
  const canonical = known ?? clean;
  if (tags.some((tag) => tagEquals(tag, canonical))) return { tags, error: 'duplicate' };
  if (tags.length >= MAX_TAGS_PER_ITEM) return { tags, error: 'too-many' };
  return { tags: [...tags, canonical], added: canonical };
}

export function removeTag(tags: string[], tag: string): string[] {
  return tags.filter((candidate) => !tagEquals(candidate, tag));
}

export function normalizeTagList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const result: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') continue;
    const clean = cleanTag(raw);
    if (!clean || Array.from(clean).length > MAX_TAG_LENGTH) continue;
    if (result.some((tag) => tagEquals(tag, clean))) continue;
    result.push(clean);
    if (result.length >= MAX_TAGS_PER_ITEM) break;
  }
  return result;
}

/** Distinct tags in use, ordered by usage count desc, then locale. */
export function allTagsInUse(items: Array<{ tags: string[] }>): string[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const item of items) {
    for (const tag of item.tags) {
      const key = tagKey(tag);
      const entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'))
    .map((entry) => entry.tag);
}
