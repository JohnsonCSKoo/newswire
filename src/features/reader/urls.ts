/** Small URL helpers shared by the reader modules. Pure; no DOM, no chrome.*. */

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'igshid',
  'yclid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'ref_src',
  'ref_url',
  's_cid',
  'spm',
]);

export const HN_HOST = 'news.ycombinator.com';
export const HN_ORIGIN = `https://${HN_HOST}`;

export function parseUrl(url: string, base?: string): URL | undefined {
  try {
    return new URL(url, base);
  } catch {
    return undefined;
  }
}

export function isHttpUrl(url: string): boolean {
  const u = parseUrl(url);
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
}

/** Lowercase host without a leading `www.` and without a trailing dot. */
export function bareHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/^www\./, '');
}

export function hostOf(url: string): string | undefined {
  const u = parseUrl(url);
  if (!u || !u.hostname) return undefined;
  return u.hostname.toLowerCase().replace(/\.$/, '');
}

export function originOf(url: string): string | undefined {
  const u = parseUrl(url);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return undefined;
  return u.origin;
}

/** True when `host` is `domain` or a subdomain of it. Both are bare hostnames. */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  const d = domain
    .toLowerCase()
    .replace(/^\*?\./, '')
    .replace(/\.$/, '');
  return !!d && (h === d || h.endsWith(`.${d}`));
}

/** Normalises user-entered domains ("https://Example.com/x" -> "example.com"). */
export function normalizeDomainEntry(entry: string): string | undefined {
  const trimmed = entry.trim().toLowerCase();
  if (!trimmed) return undefined;
  const u = parseUrl(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  const host = u?.hostname.replace(/\.$/, '');
  return host && /^[a-z0-9.-]+$/.test(host) ? host : undefined;
}

/** Drops utm_* and known click ids, leaving the rest of the link as it was. */
export function stripTrackingParams(url: string): string {
  const u = parseUrl(url);
  if (!u) return url;
  const tracked = [...u.searchParams.keys()].filter((k) => isTrackingParam(k));
  if (tracked.length === 0) return url;
  for (const k of tracked) u.searchParams.delete(k);
  return u.toString();
}

function isTrackingParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAMS.has(lower);
}

/**
 * Cache key form of a URL: no fragment, no tracking parameters, lowercase host, no default
 * port, parameters sorted. Not meant for display.
 */
export function normalizeUrl(url: string): string {
  const u = parseUrl(url);
  if (!u) return url.trim();
  u.hash = '';
  const keep: Array<[string, string]> = [];
  for (const [k, v] of u.searchParams) {
    if (isTrackingParam(k)) continue;
    keep.push([k, v]);
  }
  keep.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
  u.search = '';
  for (const [k, v] of keep) u.searchParams.append(k, v);
  let out = u.toString();
  if (out.endsWith('?')) out = out.slice(0, -1);
  return out;
}

export function lastPathSegment(u: URL): string {
  const parts = u.pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

export function fileExtension(u: URL): string {
  const seg = lastPathSegment(u);
  const dot = seg.lastIndexOf('.');
  return dot > 0 ? seg.slice(dot + 1).toLowerCase() : '';
}
