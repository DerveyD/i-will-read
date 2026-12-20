const HTTP_PROTOCOLS = new Set(['http:', 'https:']);

/** Return the normalized URL string for http(s) URLs, or null for anything else. */
export function normalizeHttpUrl(raw: string | undefined | null): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    if (!HTTP_PROTOCOLS.has(parsed.protocol)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function isCollectableUrl(raw: string | undefined | null): boolean {
  return normalizeHttpUrl(raw) !== null;
}

/**
 * Identity key used for dedupe and "already open" checks.
 * Protocol/host lowercase and default ports are normalized by URL; path, query
 * and hash are preserved so SPA routes and query-addressed pages stay distinct.
 * Tracking parameters are intentionally not stripped here.
 */
export function urlKey(raw: string | undefined | null): string {
  const normalized = normalizeHttpUrl(raw);
  if (!normalized) return '';
  const parsed = new URL(normalized);
  return parsed.origin + parsed.pathname + parsed.search + parsed.hash;
}

/**
 * Browser blank/new-tab pages are not collectable, but when collecting the
 * whole window they are closed and replaced by the single fresh new tab.
 */
export function isNewTabUrl(raw: string | undefined | null): boolean {
  const text = String(raw ?? '').trim().toLowerCase();
  if (!text) return false;
  if (/^(chrome|edge):\/\/(newtab|new-tab-page)\/?$/.test(text)) return true;
  if (/^(chrome-search|edge-search):\/\/local-ntp\//.test(text)) return true;
  return false;
}

export function displayUrl(url: string): string {
  return String(url || '')
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '');
}

export function domainOf(url: string): string {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname) return '';
    return parsed.hostname.toLowerCase().replace(/^www\./i, '').replace(/\.$/, '');
  } catch {
    return '';
  }
}

export function titleFallback(url: string): string {
  const domain = domainOf(url);
  if (domain) return domain;
  return '未命名页面';
}
