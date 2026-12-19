/**
 * ArticlePipeline implementation: resolves links, runs header preflight probes,
 * fetches HTML, extracts sanitized `ArticleDoc`s, and manages idempotent caching
 * (in-memory LRU and optional offline persistence via `storage.articles`).
 */

import type { Services } from '@core/adapters';
import { NetError } from '@core/adapters';
import type { ArticlePipeline, FetchArticleOptions, ResolvedLink } from '@core/services';
import type { ArticleDoc, ArticleKind, ArticleRecord, ArticleStatus } from '@core/types';
import { EXTRACTOR_VERSION, extractArticle, sha256Hex, type ExtractOptions } from './extract';
import { createProbe } from './probe';
import { resolveLink } from './links';
import { SiteProfileStore } from './site-profile';
import { reviseWithSniff, sniffContentType } from './sniff';
import { isHttpUrl, normalizeUrl } from './urls';

export interface ArticlePipelineOptions {
  /** Embedder origin for framing preflight checks (default: HN origin). */
  embedderOrigin?: string;
  /** Maximum HTML response size in bytes (default: 5 MB). */
  maxHtmlBytes?: number;
  /** Fetch timeout in ms (default: 20 000). */
  timeoutMs?: number;
  /** In-memory cache capacity for non-persisted / hot articles (default: 50). */
  memCacheSize?: number;
  /** Optional custom extractor (useful in tests or offscreen-bridge wiring). */
  extractor?: (html: string, finalUrl: string, opts?: ExtractOptions) => Promise<ArticleDoc>;
  /** Optional HTML -> Document parser passed through to `extractArticle`. */
  parseHtml?: (html: string, url: string) => Document;
}

const DEFAULT_MAX_HTML_BYTES = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MEM_CACHE_SIZE = 50;

const NON_HTML_KINDS = new Set<ArticleKind>(['pdf', 'video', 'audio', 'image', 'file']);

function utf8ByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function mergeStoryId(existing: readonly number[], storyId: number | undefined): number[] {
  if (storyId === undefined) return [...existing];
  return existing.includes(storyId) ? [...existing] : [...existing, storyId];
}

function isUsableCacheEntry(rec: ArticleRecord | undefined): rec is ArticleRecord {
  if (!rec) return false;
  if (rec.evicted) return false;
  if (rec.status === 'error') return false;
  if (rec.doc && rec.doc.extractor.version !== EXTRACTOR_VERSION) return false;
  return true;
}

function statusFromDoc(doc: ArticleDoc): ArticleStatus {
  if (doc.quality.flags.includes('paywall')) return 'paywall';
  if (doc.quality.flags.includes('js-rendered')) return 'js-rendered';
  return 'ok';
}

function statusFromHttp(status: number): ArticleStatus {
  if (status === 402) return 'paywall';
  if (status === 401 || status === 403 || status === 451) return 'blocked';
  return 'error';
}

export function createArticlePipeline(
  services: Services,
  opts?: ArticlePipelineOptions,
): ArticlePipeline {
  const maxHtmlBytes = opts?.maxHtmlBytes ?? DEFAULT_MAX_HTML_BYTES;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const memCacheSize = opts?.memCacheSize ?? DEFAULT_MEM_CACHE_SIZE;
  const runExtract = opts?.extractor ?? extractArticle;

  const sites = new SiteProfileStore(services.storage.meta, services.clock);
  const probe = createProbe({
    net: services.net,
    clock: services.clock,
    sites,
    ...(opts?.embedderOrigin ? { embedderOrigin: opts.embedderOrigin } : {}),
  });

  const memCache = new Map<string, ArticleRecord>();
  const inflight = new Map<string, Promise<ArticleRecord>>();

  const rememberInMem = (normUrl: string, record: ArticleRecord) => {
    memCache.delete(normUrl);
    memCache.set(normUrl, structuredClone(record));
    while (memCache.size > memCacheSize) {
      const oldest = memCache.keys().next().value;
      if (oldest === undefined) break;
      memCache.delete(oldest);
    }
  };

  async function lookupCached(
    rawUrl: string,
    normUrl: string,
    key: string,
  ): Promise<ArticleRecord | undefined> {
    const stored =
      (await services.storage.articles.get(key)) ??
      (await services.storage.articles.getByUrl(normUrl)) ??
      (normUrl !== rawUrl ? await services.storage.articles.getByUrl(rawUrl) : undefined);
    if (isUsableCacheEntry(stored)) return stored;

    const memHit = memCache.get(normUrl);
    if (isUsableCacheEntry(memHit)) return structuredClone(memHit);
    return undefined;
  }

  async function finalizeCachedHit(
    rec: ArticleRecord,
    normUrl: string,
    fetchOpts: FetchArticleOptions,
  ): Promise<ArticleRecord> {
    const now = services.clock.now();
    const storyIds = mergeStoryId(rec.storyIds, fetchOpts.storyId);
    const changed = storyIds.length !== rec.storyIds.length;
    const updated: ArticleRecord = {
      ...rec,
      storyIds,
      lastAccessedAt: now,
    };
    rememberInMem(normUrl, updated);
    if (fetchOpts.persist) {
      const existsInStore = await services.storage.articles.get(updated.key);
      if (!existsInStore || changed) {
        await services.storage.articles.put(updated);
      }
    }
    return structuredClone(updated);
  }

  function makeNonDocRecord(args: {
    key: string;
    url: string;
    storyId?: number;
    status: ArticleStatus;
    kind: ArticleKind;
    confidence: number;
    error?: string;
  }): ArticleRecord {
    const now = services.clock.now();
    const rec: ArticleRecord = {
      key: args.key,
      url: args.url,
      storyIds: args.storyId !== undefined ? [args.storyId] : [],
      status: args.status,
      kind: args.kind,
      confidence: args.confidence,
      fetchedAt: now,
      lastAccessedAt: now,
      sizeBytes: 0,
    };
    if (args.error) rec.error = args.error;
    return rec;
  }

  async function fetchAndExtract(
    url: string,
    normUrl: string,
    key: string,
    fetchOpts: FetchArticleOptions,
  ): Promise<ArticleRecord> {
    const resolved: ResolvedLink = resolveLink(url);

    if (!isHttpUrl(url)) {
      const rec = makeNonDocRecord({
        key,
        url: normUrl,
        ...(fetchOpts.storyId !== undefined ? { storyId: fetchOpts.storyId } : {}),
        status: 'nontext',
        kind: resolved.kind,
        confidence: resolved.confidence,
      });
      rememberInMem(normUrl, rec);
      if (fetchOpts.persist) await services.storage.articles.put(rec);
      return structuredClone(rec);
    }

    if (NON_HTML_KINDS.has(resolved.kind) && resolved.confidence >= 0.9) {
      const rec = makeNonDocRecord({
        key,
        url: normUrl,
        ...(fetchOpts.storyId !== undefined ? { storyId: fetchOpts.storyId } : {}),
        status: resolved.kind === 'pdf' ? 'pdf' : 'nontext',
        kind: resolved.kind,
        confidence: resolved.confidence,
      });
      rememberInMem(normUrl, rec);
      if (fetchOpts.persist) await services.storage.articles.put(rec);
      return structuredClone(rec);
    }

    let res;
    try {
      res = await services.net.fetch({
        url,
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
        },
        credentials: 'omit',
        timeoutMs,
        maxBytes: maxHtmlBytes,
        priority: fetchOpts.priority ?? 'interactive',
        ...(fetchOpts.signal ? { signal: fetchOpts.signal } : {}),
      });
    } catch (e) {
      if (e instanceof NetError && e.info.kind === 'aborted') throw e;
      // Offline fallback: return any cached copy if refresh failed due to network error.
      const fallback = await lookupCached(url, normUrl, key);
      if (fallback) return finalizeCachedHit(fallback, normUrl, fetchOpts);

      return makeNonDocRecord({
        key,
        url: normUrl,
        ...(fetchOpts.storyId !== undefined ? { storyId: fetchOpts.storyId } : {}),
        status: 'error',
        kind: resolved.kind,
        confidence: resolved.confidence,
        error: e instanceof Error ? e.message : String(e),
      });
    }

    if (!res.ok) {
      const status = statusFromHttp(res.status);
      return makeNonDocRecord({
        key,
        url: normUrl,
        ...(fetchOpts.storyId !== undefined ? { storyId: fetchOpts.storyId } : {}),
        status,
        kind: resolved.kind,
        confidence: resolved.confidence,
        error: `HTTP ${res.status}`,
      });
    }

    const finalUrl = res.url || url;
    const finalNorm = normalizeUrl(finalUrl);
    const finalKey = sha256Hex(finalNorm);

    const sniff = sniffContentType(res.headers['content-type'], res.headers['content-disposition']);
    const revised = reviseWithSniff(resolved, sniff);
    if (!sniff.html && sniff.kind !== 'unknown') {
      const rec = makeNonDocRecord({
        key: finalKey,
        url: normUrl,
        ...(fetchOpts.storyId !== undefined ? { storyId: fetchOpts.storyId } : {}),
        status: sniff.kind === 'pdf' ? 'pdf' : 'nontext',
        kind: revised.kind,
        confidence: revised.confidence,
      });
      rememberInMem(normUrl, rec);
      if (fetchOpts.persist) await services.storage.articles.put(rec);
      return structuredClone(rec);
    }

    const html = await res.text();
    const now = services.clock.now();
    const doc = await runExtract(html, finalUrl, {
      url,
      fetchedAt: now,
      ...(opts?.parseHtml ? { parseHtml: opts.parseHtml } : {}),
    });

    const normalizedDoc: ArticleDoc = {
      ...doc,
      url,
      finalUrl,
      kind: revised.kind === 'unknown' ? doc.kind : revised.kind,
      confidence: revised.confidence,
    };

    const existing = await services.storage.articles.get(finalKey);
    const storyIds = mergeStoryId(existing?.storyIds ?? [], fetchOpts.storyId);
    const record: ArticleRecord = {
      key: finalKey,
      url: normUrl,
      storyIds,
      status: statusFromDoc(normalizedDoc),
      kind: normalizedDoc.kind,
      confidence: normalizedDoc.confidence,
      doc: normalizedDoc,
      fetchedAt: now,
      lastAccessedAt: now,
      sizeBytes: utf8ByteLength(normalizedDoc),
    };

    rememberInMem(normUrl, record);
    if (finalNorm !== normUrl) rememberInMem(finalNorm, record);
    if (fetchOpts.persist) {
      await services.storage.articles.put(record);
    }
    return structuredClone(record);
  }

  return {
    resolve(url, title) {
      return resolveLink(url, title);
    },

    preflight(url, signal) {
      return probe.preflight(url, signal);
    },

    async extract(html, finalUrl) {
      return runExtract(html, finalUrl, {
        fetchedAt: services.clock.now(),
        ...(opts?.parseHtml ? { parseHtml: opts.parseHtml } : {}),
      });
    },

    async getArticle(url, fetchOpts) {
      const normUrl = normalizeUrl(url);
      const key = sha256Hex(normUrl);

      if (!fetchOpts.refresh) {
        const cached = await lookupCached(url, normUrl, key);
        if (cached) return finalizeCachedHit(cached, normUrl, fetchOpts);
      }

      const flightKey = `${normUrl}:${fetchOpts.persist ? 'p' : 'm'}:${fetchOpts.refresh ? 'r' : 'c'}`;
      let pending = inflight.get(flightKey);
      if (!pending) {
        pending = fetchAndExtract(url, normUrl, key, fetchOpts).finally(() => {
          inflight.delete(flightKey);
        });
        inflight.set(flightKey, pending);
      }
      const res = await pending;
      if (fetchOpts.storyId !== undefined && !res.storyIds.includes(fetchOpts.storyId)) {
        return finalizeCachedHit(res, normUrl, fetchOpts);
      }
      return structuredClone(res);
    },
  };
}
