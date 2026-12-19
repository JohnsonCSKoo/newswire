/**
 * Header probe: one ranged GET (HEAD only as a fallback, HN itself answers 405 to HEAD) to learn
 * content type, redirects and whether HN may frame the page. Results are cached per URL in
 * memory and per origin (24 h) in the site profile store. Failures are never cached for long.
 */

import type { Clock, NetAdapter, NetResponse } from '@core/adapters';
import { NetError } from '@core/adapters';
import type { PreflightResult } from '@core/types';
import { analyzeFraming } from './framing';
import { sniffContentType } from './sniff';
import { isProbeFresh, type SiteProfile, type SiteProfileStore } from './site-profile';
import { HN_ORIGIN, isHttpUrl, normalizeUrl, originOf, parseUrl } from './urls';

export interface ProbeConfig {
  net: NetAdapter;
  clock: Clock;
  sites: SiteProfileStore;
  /** Who frames the page. Default: the HN origin. */
  embedderOrigin?: string;
  timeoutMs?: number;
  maxRedirects?: number;
  /** In-memory result cache size. */
  cacheSize?: number;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Statuses where the headers we saw may belong to a bot wall, not the real page. */
const UNRELIABLE_STATUS = new Set([401, 403, 407, 408, 425, 429]);
const MEM_TTL_MS = 15 * 60_000;
const MEM_FAILURE_TTL_MS = 60_000;

interface MemEntry {
  result: PreflightResult;
  at: number;
}

function totalLength(headers: Record<string, string>): number | undefined {
  const range = /\/(\d+)\s*$/.exec(headers['content-range'] ?? '');
  if (range?.[1]) return Number(range[1]);
  const len = headers['content-length'];
  if (len && /^\d+$/.test(len)) return Number(len);
  return undefined;
}

export function buildPreflightResult(args: {
  url: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  checkedAt: number;
  embedderOrigin: string;
}): PreflightResult {
  const { url, finalUrl, status, headers, checkedAt, embedderOrigin } = args;
  const sniff = sniffContentType(headers['content-type'], headers['content-disposition']);
  const framing = analyzeFraming(headers, finalUrl, embedderOrigin);
  const len = totalLength(headers);
  const result: PreflightResult = {
    url,
    finalUrl,
    status,
    isDownload: sniff.download,
    embeddable: 'unknown',
    checkedAt,
    kind: sniff.kind,
    redirected: normalizeUrl(finalUrl) !== normalizeUrl(url),
  };
  if (headers['content-type']) result.contentType = headers['content-type'];
  if (len !== undefined) result.contentLength = len;

  const frame: NonNullable<PreflightResult['frame']> = { blockedBy: [...framing.blockedBy] };
  if (framing.xFrameOptions !== undefined) frame.xFrameOptions = framing.xFrameOptions;
  if (framing.frameAncestors !== undefined) frame.frameAncestors = framing.frameAncestors;
  if (framing.csp !== undefined && framing.csp.length <= 4000) frame.csp = framing.csp;

  if (status === 0) {
    result.embeddable = 'unknown';
  } else if (!/^https:/i.test(finalUrl)) {
    frame.blockedBy.push('mixed-content');
    result.embeddable = 'no';
  } else if (sniff.download) {
    frame.blockedBy.push('download');
    result.embeddable = 'no';
  } else if (UNRELIABLE_STATUS.has(status) || status >= 500) {
    result.embeddable = 'unknown';
  } else if (status >= 400) {
    frame.blockedBy.push('http-error');
    result.embeddable = 'no';
  } else {
    result.embeddable = framing.blocked ? 'needs-strip' : 'yes';
  }
  if (frame.blockedBy.length > 0 || frame.xFrameOptions || frame.frameAncestors) {
    result.frame = frame;
  }
  return result;
}

export interface Probe {
  preflight(url: string, signal?: AbortSignal): Promise<PreflightResult>;
  /** Cached framing facts for the origin of `url`; never touches the network. */
  peekFraming(url: string): Promise<SiteProfile | undefined>;
  /** Drop cached results (tests, "re-check this site"). */
  forget(url: string): Promise<void>;
}

export function createProbe(cfg: ProbeConfig): Probe {
  const embedder = cfg.embedderOrigin ?? HN_ORIGIN;
  const timeoutMs = cfg.timeoutMs ?? 8000;
  const maxRedirects = cfg.maxRedirects ?? 5;
  const cacheSize = cfg.cacheSize ?? 200;
  const mem = new Map<string, MemEntry>();
  const inflight = new Map<string, Promise<PreflightResult>>();

  const remember = (key: string, result: PreflightResult) => {
    mem.delete(key);
    mem.set(key, { result, at: cfg.clock.now() });
    while (mem.size > cacheSize) {
      const oldest = mem.keys().next().value;
      if (oldest === undefined) break;
      mem.delete(oldest);
    }
  };

  async function request(
    url: string,
    method: 'GET' | 'HEAD',
    signal: AbortSignal | undefined,
  ): Promise<NetResponse> {
    return cfg.net.fetch({
      url,
      method,
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5',
        ...(method === 'GET' ? { Range: 'bytes=0-1023' } : {}),
      },
      credentials: 'omit',
      timeoutMs,
      maxBytes: 1024,
      priority: 'prefetch',
      ...(signal ? { signal } : {}),
    });
  }

  async function fetchFollowing(
    start: string,
    signal: AbortSignal | undefined,
  ): Promise<{ res: NetResponse; finalUrl: string }> {
    let current = start;
    let method: 'GET' | 'HEAD' = 'GET';
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const res = await request(current, method, signal);
      if (REDIRECTS.has(res.status) && res.headers['location']) {
        const next = parseUrl(res.headers['location'], current);
        if (!next || !isHttpUrl(next.href)) return { res, finalUrl: current };
        current = next.href;
        continue;
      }
      if (method === 'GET' && (res.status === 405 || res.status === 501)) {
        method = 'HEAD';
        continue;
      }
      // Adapters that follow redirects report the landing URL in `res.url`.
      return { res, finalUrl: res.url || current };
    }
    throw new NetError({ kind: 'network', message: `too many redirects: ${start}` });
  }

  async function run(url: string, signal: AbortSignal | undefined): Promise<PreflightResult> {
    const key = normalizeUrl(url);
    const failure = (): PreflightResult => ({
      url,
      finalUrl: url,
      status: 0,
      isDownload: false,
      embeddable: 'unknown',
      checkedAt: cfg.clock.now(),
    });
    if (!isHttpUrl(url)) {
      return { ...failure(), embeddable: 'no', frame: { blockedBy: ['http-error'] } };
    }
    let result: PreflightResult;
    try {
      const { res, finalUrl } = await fetchFollowing(url, signal);
      result = buildPreflightResult({
        url,
        finalUrl,
        status: res.status,
        headers: res.headers,
        checkedAt: cfg.clock.now(),
        embedderOrigin: embedder,
      });
    } catch (e) {
      if (e instanceof NetError && e.info.kind === 'aborted') throw e;
      remember(key, failure());
      return failure();
    }
    remember(key, result);

    // Persist framing facts per origin, but only for responses we trust.
    if (result.status > 0 && !UNRELIABLE_STATUS.has(result.status) && result.status < 500) {
      const finalOrigin = originOf(result.finalUrl);
      const origin = originOf(url);
      const facts = {
        embeddable: result.embeddable,
        ...(result.frame ? { frame: result.frame } : {}),
      };
      if (finalOrigin) await cfg.sites.putProbe(finalOrigin, facts);
      if (origin && origin !== finalOrigin) {
        await cfg.sites.putProbe(origin, { ...facts, ...(finalOrigin ? { finalOrigin } : {}) });
      }
    }
    return result;
  }

  return {
    async preflight(url, signal) {
      const key = normalizeUrl(url);
      const hit = mem.get(key);
      if (hit) {
        const ttl = hit.result.status === 0 ? MEM_FAILURE_TTL_MS : MEM_TTL_MS;
        if (cfg.clock.now() - hit.at < ttl) return structuredClone(hit.result);
        mem.delete(key);
      }
      let p = inflight.get(key);
      if (!p) {
        p = run(url, signal).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      return structuredClone(await p);
    },

    async peekFraming(url) {
      const origin = originOf(url);
      if (!origin) return undefined;
      const profile = await cfg.sites.get(origin);
      return isProbeFresh(profile, cfg.clock.now()) ? profile : undefined;
    },

    async forget(url) {
      mem.delete(normalizeUrl(url));
      const origin = originOf(url);
      if (origin) await cfg.sites.forget(origin);
    },
  };
}
