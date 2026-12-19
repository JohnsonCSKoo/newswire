/**
 * Pure text-to-model helpers shared by the HTML parser and the API normalisers.
 * No DOM, no globals except `URL` (available in pages, workers and Node).
 */

import type { EpochSeconds, StoryFlavor } from '../../types';

export const HN_ORIGIN = 'https://news.ycombinator.com';

/** Collapse every run of whitespace (including U+00A0) to one space and trim. */
export function collapseWs(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

/** First integer in a string, thousands separators allowed. */
export function parseCount(text: string | null | undefined): number | undefined {
  const m = /(\d[\d,]*)/.exec(text ?? '');
  if (!m) return undefined;
  const n = Number((m[1] ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** "221 points", "1 point", "1,234 points" -> number. */
export function parsePoints(text: string | null | undefined): number | undefined {
  const m = /(\d[\d,]*)\s*points?\b/i.exec(text ?? '');
  return m ? parseCount(m[1]) : undefined;
}

/** "69 comments", "1 comment" -> n; "discuss" -> 0; anything else -> undefined. */
export function parseCommentCount(text: string | null | undefined): number | undefined {
  const t = collapseWs(text);
  const m = /(\d[\d,]*)\s*comments?\b/i.exec(t);
  if (m) return parseCount(m[1]);
  if (/^discuss$/i.test(t)) return 0;
  return undefined;
}

/** Lower-case hostname without a leading `www.`. Undefined when `url` is not parseable. */
export function extractDomain(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  let host: string | undefined;
  try {
    host = new URL(url).hostname;
  } catch {
    const m = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#:]+)/i.exec(url.trim());
    host = m?.[1];
  }
  if (!host) return undefined;
  host = host.toLowerCase().replace(/^www\./, '');
  return host || undefined;
}

/** Normalise a URL for "is this the same page" comparisons (not for display). */
export function normalizeUrlForMatch(url: string): string {
  try {
    const u = new URL(url);
    u.hash = '';
    const drop: string[] = [];
    u.searchParams.forEach((_, k) => {
      if (/^utm_|^fbclid$|^gclid$|^ref$/i.test(k)) drop.push(k);
    });
    for (const k of drop) u.searchParams.delete(k);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const path = u.pathname.replace(/\/+$/, '');
    const search = u.search;
    return `${host}${path}${search}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

const DASHES = String.fromCharCode(0x2013, 0x2014);
const FLAVOR_RE = new RegExp('^\\s*(ask|tell|show|launch)\\s+hn\\s*[:\\-' + DASHES + ']', 'i');

/** "Ask HN: ..." -> 'ask', etc. */
export function parseFlavor(title: string | null | undefined): StoryFlavor | undefined {
  const m = FLAVOR_RE.exec(title ?? '');
  return m ? (m[1]!.toLowerCase() as StoryFlavor) : undefined;
}

/** Bracketed hints in a title, lowercase: `[pdf]`, `[video]`, trailing `(2019)` -> ["pdf","video","2019"]. */
export function parseTitleTags(title: string | null | undefined): string[] {
  const t = title ?? '';
  const tags: string[] = [];
  for (const m of t.matchAll(/\[([^\]\n]{1,24})\]/g)) {
    const tag = collapseWs(m[1]).toLowerCase();
    if (tag && !tags.includes(tag)) tags.push(tag);
  }
  const y = /\((\d{4})\)\s*$/.exec(t);
  if (y && !tags.includes(y[1]!)) tags.push(y[1]!);
  return tags;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: String.fromCharCode(0xa0),
};

/** Decode numeric and the few named entities HN emits. Unknown names stay as written. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      if (
        !Number.isFinite(code) ||
        code <= 0 ||
        code > 0x10ffff ||
        (code >= 0xd800 && code <= 0xdfff)
      ) {
        return String.fromCharCode(0xfffd);
      }
      return String.fromCodePoint(code);
    }
    const named = NAMED[body.toLowerCase()];
    return named ?? whole;
  });
}

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const UNIT_SECONDS: Record<string, number> = {
  second: 1,
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 7 * 86400,
  month: 30 * 86400,
  year: 365 * 86400,
};

/**
 * HN's human time strings -> epoch seconds. Handles "3 hours ago", "1 minute ago",
 * "just now", and absolute "on Dec 18, 2022" / "December 18, 2022" (UTC midnight).
 * Precision is only as good as the string; prefer `parseAgeTitle` when the tooltip exists.
 */
export function relativeTimeToSeconds(
  text: string | null | undefined,
  nowMs: number,
): EpochSeconds | undefined {
  const t = collapseWs(text).toLowerCase();
  if (!t) return undefined;
  if (t === 'just now' || t === 'now') return Math.floor(nowMs / 1000);
  const rel = /^(\d+|an?)\s+(second|minute|hour|day|week|month|year)s?\s+ago$/.exec(t);
  if (rel) {
    const n = rel[1] === 'a' || rel[1] === 'an' ? 1 : Number(rel[1]);
    return Math.floor(nowMs / 1000) - n * UNIT_SECONDS[rel[2]!]!;
  }
  const abs = /^(?:on\s+)?([a-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})$/.exec(t);
  if (abs) {
    const mon = MONTHS[abs[1]!.slice(0, 3)];
    if (mon !== undefined) return Math.floor(Date.UTC(Number(abs[3]), mon, Number(abs[2])) / 1000);
  }
  return undefined;
}

/**
 * `span.age[title]`: "2026-12-18T13:33:32" (UTC, no zone) optionally followed by an epoch
 * ("2026-12-18T13:33:32 1766064812"). Epoch wins when present.
 */
export function parseAgeTitle(title: string | null | undefined): EpochSeconds | undefined {
  const t = collapseWs(title);
  if (!t) return undefined;
  const parts = t.split(' ');
  const epoch = parts[1];
  if (epoch && /^\d{9,11}$/.test(epoch)) return Number(epoch);
  const iso = parts[0]!;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(iso)) {
    return undefined;
  }
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso);
  const ms = Date.parse(hasZone ? iso : `${iso}Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined;
}

/** Absolute URL against HN's origin; undefined for empty or unparseable input. */
export function absolutize(
  href: string | null | undefined,
  base: string = HN_ORIGIN,
): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href, base).toString();
  } catch {
    return undefined;
  }
}
