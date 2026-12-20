import type { CollectedSource, DedupeResult, Item, NewItemDraft } from './types';
import { isCollectableUrl, titleFallback, urlKey } from './url';

/**
 * Work out which collected sources are new, applying dedupe against the
 * existing library and within the incoming batch. Existing items win: the
 * incoming title never overwrites a user-edited title.
 */
export function dedupeSources(existing: Pick<Item, 'url' | 'urlKey'>[], sources: CollectedSource[]): DedupeResult {
  const known = new Set(existing.map((item) => item.urlKey || urlKey(item.url)));
  const fresh: NewItemDraft[] = [];
  let existingCount = 0;
  let skippedUnsupported = 0;

  for (const source of sources) {
    const key = urlKey(source.url);
    if (!isCollectableUrl(source.url) || !key) {
      skippedUnsupported++;
      continue;
    }
    if (known.has(key)) {
      existingCount++;
      // If the same URL appears twice in a batch and only a later tab has a
      // favicon URL, keep that icon candidate on the fresh draft.
      if (source.favIconUrl) {
        const draft = fresh.find((item) => item.urlKey === key);
        if (draft && !draft.favIconUrl) draft.favIconUrl = source.favIconUrl;
      }
      continue;
    }
    known.add(key);
    fresh.push({
      url: String(source.url).trim(),
      urlKey: key,
      title: String(source.title || '').trim() || titleFallback(source.url),
      ...(source.favIconUrl ? { favIconUrl: source.favIconUrl } : {})
    });
  }

  return { fresh, existingCount, skippedUnsupported };
}
