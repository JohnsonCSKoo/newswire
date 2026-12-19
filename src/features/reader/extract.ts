/**
 * Article extraction: @mozilla/readability with defuddle fallback, sanitized via DOMPurify,
 * producing a canonical, versioned `ArticleDoc`.
 *
 * Runs anywhere a DOM exists (offscreen document, extension page, jsdom tests).
 * Never touches `window` or `chrome.*` globals directly.
 */

import { Readability } from '@mozilla/readability';
import Defuddle from 'defuddle';
import createDOMPurify from 'dompurify';
import type { ArticleBlock, ArticleDoc, ExtractMethod, SafeHtml } from '@core/types';
import { resolveLink } from './links';
import { parseUrl } from './urls';

export const EXTRACTOR_NAME = 'newswire-reader';
export const EXTRACTOR_VERSION = '1.0.0';

const THIN_WORD_THRESHOLD = 80;
const WORDS_PER_MINUTE = 220;

export interface ExtractOptions {
  /** Original requested URL before redirects (defaults to `finalUrl`). */
  url?: string;
  /** Timestamp in epoch ms (from `Clock.now()`). */
  fetchedAt?: number;
  /** Custom HTML -> Document parser (defaults to `globalThis.DOMParser`). */
  parseHtml?: (html: string, url: string) => Document;
  /** Window-like object for DOMPurify (defaults to `doc.defaultView`). */
  domWindow?: unknown;
  /** Prefer a specific extractor first (default: `'readability'`). */
  preferMethod?: 'readability' | 'defuddle';
  /** Origin of the HTML snapshot. */
  source?: 'live' | 'archive';
}

// ---------------------------------------------------------------------------
// Deterministic SHA-256 (pure JS, synchronous, works in every runtime)
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous SHA-256 hex digest of a UTF-8 string. */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = (bytes.length + 9 + 63) & ~63;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

// ---------------------------------------------------------------------------
// DOM parsing & sanitization
// ---------------------------------------------------------------------------

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'hr',
  'div',
  'span',
  'section',
  'article',
  'header',
  'footer',
  'main',
  'aside',
  'figure',
  'figcaption',
  'blockquote',
  'pre',
  'code',
  'kbd',
  'samp',
  'var',
  'a',
  'em',
  'strong',
  'b',
  'i',
  'u',
  's',
  'del',
  'ins',
  'mark',
  'small',
  'sub',
  'sup',
  'abbr',
  'cite',
  'q',
  'time',
  'ul',
  'ol',
  'li',
  'dl',
  'dt',
  'dd',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'caption',
  'colgroup',
  'col',
  'img',
  'picture',
  'source',
  'details',
  'summary',
];

const ALLOWED_ATTR = [
  'href',
  'title',
  'alt',
  'src',
  'srcset',
  'sizes',
  'width',
  'height',
  'lang',
  'dir',
  'colspan',
  'rowspan',
  'scope',
  'start',
  'reversed',
  'datetime',
  'open',
  'loading',
  'decoding',
  'rel',
];

const FORBID_TAGS = [
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'noscript',
  'template',
  'svg',
  'math',
];

function defaultParseHtml(html: string, finalUrl: string): Document {
  const ParserCtor = globalThis.DOMParser;
  if (typeof ParserCtor !== 'function') {
    throw new Error('DOMParser is unavailable in this execution context; supply opts.parseHtml');
  }
  const doc = new ParserCtor().parseFromString(html, 'text/html');
  ensureBaseHref(doc, finalUrl);
  return doc;
}

function ensureBaseHref(doc: Document, finalUrl: string): void {
  if (!finalUrl || !doc.head) return;
  if (doc.head.querySelector('base[href]')) return;
  const base = doc.createElement('base');
  base.setAttribute('href', finalUrl);
  doc.head.prepend(base);
}

interface Purifier {
  sanitize(source: string, config?: Record<string, unknown>): string;
}

function getPurifier(doc: Document, domWindow?: unknown): Purifier {
  const win = domWindow ?? doc.defaultView ?? globalThis;
  // dompurify exports either an already-bound instance (when global window exists)
  // or a factory function createDOMPurify(win).
  const mod = createDOMPurify as unknown as {
    (w?: unknown): Purifier;
    sanitize?: Purifier['sanitize'];
  };
  if (typeof mod === 'function') {
    const instance = mod(win);
    if (instance && typeof instance.sanitize === 'function') return instance;
  }
  if (typeof mod.sanitize === 'function') {
    return mod as unknown as Purifier;
  }
  throw new Error('DOMPurify could not be initialized for this document');
}

function sanitizeReaderHtml(
  rawHtml: string,
  finalUrl: string,
  doc: Document,
  domWindow?: unknown,
): { html: SafeHtml; container: HTMLElement } {
  const purifier = getPurifier(doc, domWindow);
  const cleaned = purifier.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS,
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });

  const scratch = doc.implementation.createHTMLDocument('');
  const container = scratch.createElement('div');
  container.innerHTML = cleaned;

  // Post-process links: resolve relative URLs, enforce safe schemes, add rel.
  for (const a of container.querySelectorAll('a')) {
    const href = a.getAttribute('href')?.trim();
    if (!href) {
      a.removeAttribute('href');
      continue;
    }
    if (href.startsWith('#')) {
      a.setAttribute('rel', 'noopener noreferrer nofollow');
      continue;
    }
    const resolved = parseUrl(href, finalUrl);
    if (!resolved || !['http:', 'https:', 'mailto:'].includes(resolved.protocol)) {
      a.removeAttribute('href');
      continue;
    }
    a.setAttribute('href', resolved.href);
    a.setAttribute('rel', 'noopener noreferrer nofollow');
  }

  // Post-process images: resolve relative URLs, allow only http/https/data:image.
  for (const img of container.querySelectorAll('img')) {
    const src = img.getAttribute('src')?.trim();
    if (!src) {
      img.remove();
      continue;
    }
    if (/^data:image\/(png|jpeg|jpg|gif|webp|avif);base64,/i.test(src)) {
      continue;
    }
    const resolved = parseUrl(src, finalUrl);
    if (!resolved || !['http:', 'https:'].includes(resolved.protocol)) {
      img.remove();
      continue;
    }
    img.setAttribute('src', resolved.href);
  }

  return { html: container.innerHTML, container };
}

// ---------------------------------------------------------------------------
// Text, blocks & quality heuristics
// ---------------------------------------------------------------------------

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function extractBlocks(container: HTMLElement): ArticleBlock[] {
  const blocks: ArticleBlock[] = [];
  const selector = 'h1, h2, h3, h4, h5, h6, p, pre, li, blockquote, table';
  const elements = container.querySelectorAll(selector);

  for (const el of elements) {
    // Avoid duplicating nested elements (e.g. <p> inside <blockquote> or <li>).
    const parentBlock = el.parentElement?.closest('pre, blockquote, table');
    if (parentBlock && parentBlock !== el) continue;

    const tag = el.tagName.toLowerCase();
    const text =
      tag === 'pre' ? (el.textContent ?? '').trim() : normalizeWhitespace(el.textContent ?? '');
    if (!text) continue;

    if (/^h[1-6]$/.test(tag)) {
      blocks.push({ type: 'h', level: Number(tag[1]), text });
    } else if (tag === 'p') {
      blocks.push({ type: 'p', text });
    } else if (tag === 'pre') {
      blocks.push({ type: 'code', text });
    } else if (tag === 'li') {
      blocks.push({ type: 'li', text });
    } else if (tag === 'blockquote') {
      blocks.push({ type: 'quote', text });
    } else if (tag === 'table') {
      blocks.push({ type: 'table', text });
    }
  }

  if (blocks.length === 0) {
    const fallback = normalizeWhitespace(container.textContent ?? '');
    if (fallback) blocks.push({ type: 'p', text: fallback });
  }
  return blocks;
}

function computeLinkDensity(container: HTMLElement, totalTextLen: number): number {
  if (totalTextLen <= 0) return 0;
  let linkTextLen = 0;
  for (const a of container.querySelectorAll('a')) {
    linkTextLen += normalizeWhitespace(a.textContent ?? '').length;
  }
  return Math.min(1, Number((linkTextLen / totalTextLen).toFixed(3)));
}

const PAYWALL_PATTERNS = [
  /subscribe\s+to\s+(continue\s+reading|read\s+(the\s+)?(full|rest))/i,
  /this\s+(article|story|post)\s+is\s+for\s+(paid\s+)?subscribers/i,
  /already\s+a\s+subscriber\??\s*(sign\s+in|log\s+in)/i,
  /create\s+a\s+free\s+account\s+to\s+(continue|read)/i,
  /unlock\s+this\s+(article|story)/i,
  /"isAccessibleForFree"\s*:\s*(false|"False")/i,
];

const JS_SHELL_PATTERNS = [
  /you\s+need\s+to\s+enable\s+javascript/i,
  /please\s+enable\s+javascript/i,
  /javascript\s+(is\s+required|must\s+be\s+enabled)/i,
  /this\s+(app|site|page)\s+requires\s+javascript/i,
];

const TRUNCATED_PATTERNS = [/\b(continue\s+reading|read\s+the\s+full\s+(story|article))\b/i];

function detectQualityFlags(args: {
  rawHtml: string;
  doc: Document;
  extractedText: string;
  wordCount: number;
  source: 'live' | 'archive';
}): ArticleDoc['quality']['flags'] {
  const { rawHtml, doc, extractedText, wordCount, source } = args;
  const flags: ArticleDoc['quality']['flags'] = [];

  const bodyText = normalizeWhitespace(doc.body?.textContent ?? '');
  const hasPaywallEl = Boolean(
    doc.querySelector('[class*="paywall" i], [id*="paywall" i], [data-paywall]'),
  );
  const hasPaywallText =
    PAYWALL_PATTERNS.some((re) => re.test(rawHtml) || re.test(bodyText)) ||
    (hasPaywallEl && wordCount < 400);
  if (hasPaywallText) flags.push('paywall');

  if (wordCount < THIN_WORD_THRESHOLD) {
    const hasJsMsg = JS_SHELL_PATTERNS.some((re) => re.test(rawHtml) || re.test(bodyText));
    const hasSpaRoot = Boolean(
      doc.querySelector('#root:empty, #app:empty, #__next:empty, [data-reactroot]:empty'),
    );
    const scriptCount = doc.querySelectorAll('script').length;
    if (hasJsMsg || (hasSpaRoot && scriptCount > 0)) {
      flags.push('js-rendered');
    }
  }

  if (
    !flags.includes('js-rendered') &&
    ((wordCount < 60 && rawHtml.length > 15_000) ||
      (wordCount < 200 && TRUNCATED_PATTERNS.some((re) => re.test(extractedText))))
  ) {
    flags.push('truncated');
  }

  if (source === 'archive') {
    flags.push('archived');
  }

  return flags;
}

// ---------------------------------------------------------------------------
// Metadata helpers
// ---------------------------------------------------------------------------

function readMeta(doc: Document, selectors: string[]): string | undefined {
  for (const sel of selectors) {
    const val = doc.querySelector(sel)?.getAttribute('content')?.trim();
    if (val) return val;
  }
  return undefined;
}

function extractLeadImage(doc: Document, finalUrl: string, fallback?: string): string | undefined {
  const raw =
    fallback ||
    readMeta(doc, [
      'meta[property="og:image"]',
      'meta[name="twitter:image"]',
      'meta[property="og:image:url"]',
    ]);
  if (!raw) return undefined;
  const resolved = parseUrl(raw, finalUrl);
  return resolved && ['http:', 'https:'].includes(resolved.protocol) ? resolved.href : undefined;
}

// ---------------------------------------------------------------------------
// Extractor candidates (Readability + Defuddle)
// ---------------------------------------------------------------------------

interface Candidate {
  method: ExtractMethod;
  title?: string;
  byline?: string;
  siteName?: string;
  lang?: string;
  dir?: 'ltr' | 'rtl';
  publishedTime?: string;
  excerpt?: string;
  leadImage?: string;
  html: string;
  wordCount: number;
}

function tryReadability(doc: Document): Candidate | undefined {
  try {
    const clone = doc.cloneNode(true) as Document;
    const parsed = new Readability(clone).parse();
    if (!parsed || !parsed.content) return undefined;
    const text = normalizeWhitespace(parsed.textContent ?? '');
    const candidate: Candidate = {
      method: 'readability',
      html: parsed.content,
      wordCount: countWords(text),
    };
    if (parsed.title) candidate.title = parsed.title.trim();
    if (parsed.byline) candidate.byline = parsed.byline.trim();
    if (parsed.siteName) candidate.siteName = parsed.siteName.trim();
    if (parsed.lang) candidate.lang = parsed.lang.trim();
    if (parsed.dir === 'ltr' || parsed.dir === 'rtl') candidate.dir = parsed.dir;
    if (parsed.publishedTime) candidate.publishedTime = parsed.publishedTime.trim();
    if (parsed.excerpt) candidate.excerpt = parsed.excerpt.trim();
    return candidate;
  } catch {
    return undefined;
  }
}

function tryDefuddle(doc: Document, finalUrl: string): Candidate | undefined {
  try {
    const clone = doc.cloneNode(true) as Document;
    const parsed = new Defuddle(clone, { url: finalUrl, useAsync: false }).parse();
    if (!parsed || !parsed.content) return undefined;
    const candidate: Candidate = {
      method: 'defuddle',
      html: parsed.content,
      wordCount: parsed.wordCount || countWords(parsed.content.replace(/<[^>]+>/g, ' ')),
    };
    if (parsed.title) candidate.title = parsed.title.trim();
    if (parsed.author) candidate.byline = parsed.author.trim();
    if (parsed.site) candidate.siteName = parsed.site.trim();
    if (parsed.language) candidate.lang = parsed.language.trim();
    if (parsed.published) candidate.publishedTime = parsed.published.trim();
    if (parsed.description) candidate.excerpt = parsed.description.trim();
    if (parsed.image) candidate.leadImage = parsed.image.trim();
    return candidate;
  } catch {
    return undefined;
  }
}

function pickCandidate(
  doc: Document,
  finalUrl: string,
  preferMethod: 'readability' | 'defuddle',
): Candidate | undefined {
  if (preferMethod === 'defuddle') {
    const def = tryDefuddle(doc, finalUrl);
    if (def && def.wordCount >= THIN_WORD_THRESHOLD) return def;
    const read = tryReadability(doc);
    if (!def) return read;
    if (!read) return def;
    return read.wordCount > def.wordCount * 1.25 ? read : def;
  }

  const read = tryReadability(doc);
  if (read && read.wordCount >= THIN_WORD_THRESHOLD) return read;
  const def = tryDefuddle(doc, finalUrl);
  if (!read) return def;
  if (!def) return read;
  return def.wordCount > read.wordCount ? def : read;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Extracts and sanitizes an HTML document into a canonical `ArticleDoc`.
 */
export async function extractArticle(
  html: string,
  finalUrl: string,
  opts?: ExtractOptions,
): Promise<ArticleDoc> {
  const parse = opts?.parseHtml ?? defaultParseHtml;
  const doc = parse(html, finalUrl);
  ensureBaseHref(doc, finalUrl);

  const prefer = opts?.preferMethod ?? 'readability';
  const source = opts?.source ?? 'live';
  const candidate = pickCandidate(doc, finalUrl, prefer);

  const rawContentHtml = candidate?.html ?? doc.body?.innerHTML ?? '';
  const method: ExtractMethod = candidate?.method ?? 'readability';

  const { html: safeHtml, container } = sanitizeReaderHtml(
    rawContentHtml,
    finalUrl,
    doc,
    opts?.domWindow,
  );

  const blocks = extractBlocks(container);
  const text = blocks.map((b) => b.text).join('\n\n');
  const wordCount = countWords(text);
  const readingMinutes =
    wordCount === 0 ? 0 : Math.max(1, Math.round(wordCount / WORDS_PER_MINUTE));
  const contentHash = sha256Hex(text);

  const rawBodyTextLen = normalizeWhitespace(doc.body?.textContent ?? '').length;
  const textDensity =
    rawBodyTextLen > 0 ? Math.min(1, Number((text.length / rawBodyTextLen).toFixed(3))) : 0;
  const linkDensity = computeLinkDensity(container, text.length);

  const flags = detectQualityFlags({
    rawHtml: html,
    doc,
    extractedText: text,
    wordCount,
    source,
  });

  const extraction: 'ok' | 'thin' =
    wordCount < THIN_WORD_THRESHOLD || flags.includes('paywall') || flags.includes('js-rendered')
      ? 'thin'
      : 'ok';

  const resolved = resolveLink(finalUrl);
  const title =
    candidate?.title ||
    readMeta(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]']) ||
    doc.title?.trim() ||
    undefined;
  const byline =
    candidate?.byline || readMeta(doc, ['meta[name="author"]', 'meta[property="article:author"]']);
  const siteName = candidate?.siteName || readMeta(doc, ['meta[property="og:site_name"]']);
  const lang = candidate?.lang || doc.documentElement?.getAttribute('lang')?.trim() || undefined;
  const dirAttr = candidate?.dir ?? doc.documentElement?.getAttribute('dir')?.toLowerCase();
  const dir: 'ltr' | 'rtl' | undefined =
    dirAttr === 'ltr' || dirAttr === 'rtl' ? dirAttr : undefined;
  const publishedTime =
    candidate?.publishedTime ||
    readMeta(doc, ['meta[property="article:published_time"]', 'meta[name="date"]']);
  const excerpt =
    candidate?.excerpt ||
    readMeta(doc, ['meta[name="description"]', 'meta[property="og:description"]']);
  const leadImage = extractLeadImage(doc, finalUrl, candidate?.leadImage);

  const out: ArticleDoc = {
    schema: 1,
    url: opts?.url ?? finalUrl,
    finalUrl,
    kind: resolved.kind === 'unknown' ? 'article' : resolved.kind,
    confidence: resolved.confidence,
    wordCount,
    readingMinutes,
    html: safeHtml,
    text,
    blocks,
    contentHash,
    extractor: {
      name: EXTRACTOR_NAME,
      version: EXTRACTOR_VERSION,
      method,
    },
    quality: {
      textDensity,
      linkDensity,
      flags,
    },
    assets: [],
    fetchedAt: opts?.fetchedAt ?? 0,
    source,
    extraction,
  };

  if (title) out.title = title;
  if (byline) out.byline = byline;
  if (siteName) out.siteName = siteName;
  if (lang) out.lang = lang;
  if (dir) out.dir = dir;
  if (publishedTime) out.publishedTime = publishedTime;
  if (excerpt) out.excerpt = excerpt;
  if (leadImage) out.leadImage = leadImage;

  return out;
}
