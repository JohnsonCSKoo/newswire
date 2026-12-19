/**
 * Resilient NetAdapter wrapper: per-host rate budget, exponential retry/backoff,
 * in-flight GET deduplication, and short-lived GET response cache.
 *
 * Uses injected `Clock` only — never `Date.now()` or `setTimeout`.
 */

import {
  NetError,
  type Clock,
  type NetAdapter,
  type NetRequest,
  type NetResponse,
} from '../../adapters';

export interface ResilientNetOptions {
  /** Max requests per window per host. Default: `{ 'hn.algolia.com': { max: 9000, windowMs: 3600_000 } }`. */
  hostBudgets?: Record<string, { max: number; windowMs: number }>;
  /** Max retry attempts after initial try on retryable errors. Default: 2. */
  maxRetries?: number;
  /** Base backoff delay in ms (doubles per attempt). Default: 250. */
  baseDelayMs?: number;
  /** Max backoff delay in ms. Default: 10_000. */
  maxDelayMs?: number;
  /** Short-lived GET cache TTL in ms. 0 disables caching. Default: 15_000. */
  cacheTtlMs?: number;
  /** Max entries in the GET cache. Default: 200. */
  maxCacheEntries?: number;
}

const DEFAULT_BUDGETS: Record<string, { max: number; windowMs: number }> = {
  'hn.algolia.com': { max: 9000, windowMs: 3_600_000 },
};

interface CachedPayload {
  status: number;
  ok: boolean;
  url: string;
  headers: Record<string, string>;
  bodyText: string;
  expiresAt: number;
}

function makeResponse(p: Omit<CachedPayload, 'expiresAt'>): NetResponse {
  return {
    status: p.status,
    ok: p.ok,
    url: p.url,
    headers: { ...p.headers },
    text: async () => p.bodyText,
    json: async <T>() => JSON.parse(p.bodyText) as T,
    arrayBuffer: async () => new TextEncoder().encode(p.bodyText).buffer,
  };
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function parseRetryAfterMs(headers: Record<string, string>, nowMs: number): number | undefined {
  const raw = headers['retry-after'];
  if (!raw) return undefined;
  const secs = Number(raw);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) return Math.max(0, dateMs - nowMs);
  return undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof NetError) {
    return (
      err.info.kind === 'network' || err.info.kind === 'timeout' || err.info.kind === 'rate-limited'
    );
  }
  return false;
}

/**
 * Sliding-window per-host rate limiter backed by `Clock`.
 */
export class HostRateLimiter {
  private readonly timestamps = new Map<string, number[]>();

  constructor(
    private readonly clock: Clock,
    private readonly budgets: Record<string, { max: number; windowMs: number }>,
  ) {}

  /** Record one request for `host` or throw `NetError(rate-limited)` if budget is exhausted. */
  acquire(host: string): void {
    const budget = this.budgets[host];
    if (!budget) return;
    const now = this.clock.now();
    const cutoff = now - budget.windowMs;
    const list = this.timestamps.get(host) ?? [];
    // Drop expired entries
    let firstValid = 0;
    while (firstValid < list.length && list[firstValid]! <= cutoff) firstValid++;
    if (firstValid > 0) list.splice(0, firstValid);

    if (list.length >= budget.max) {
      const oldest = list[0]!;
      const retryAfterMs = Math.max(1, oldest + budget.windowMs - now);
      throw new NetError({
        kind: 'rate-limited',
        retryAfter: Math.ceil(retryAfterMs / 1000),
        message: `Rate limit budget exceeded for ${host} (${budget.max}/${budget.windowMs}ms)`,
      });
    }
    list.push(now);
    this.timestamps.set(host, list);
  }

  /** Current number of requests counted within the active window for `host`. */
  count(host: string): number {
    const budget = this.budgets[host];
    if (!budget) return 0;
    const cutoff = this.clock.now() - budget.windowMs;
    const list = this.timestamps.get(host);
    if (!list) return 0;
    return list.filter((t) => t > cutoff).length;
  }
}

/**
 * Wrap a `NetAdapter` with rate limiting, retries/backoff, GET dedupe, and short-lived GET caching.
 */
export function createResilientNet(
  inner: NetAdapter,
  clock: Clock,
  opts: ResilientNetOptions = {},
): NetAdapter {
  const budgets = opts.hostBudgets ?? DEFAULT_BUDGETS;
  const maxRetries = opts.maxRetries ?? 2;
  const baseDelayMs = opts.baseDelayMs ?? 250;
  const maxDelayMs = opts.maxDelayMs ?? 10_000;
  const cacheTtlMs = opts.cacheTtlMs ?? 15_000;
  const maxCacheEntries = opts.maxCacheEntries ?? 200;

  const limiter = new HostRateLimiter(clock, budgets);
  const cache = new Map<string, CachedPayload>();
  const inflight = new Map<string, Promise<Omit<CachedPayload, 'expiresAt'>>>();

  const evictIfNeeded = () => {
    if (cache.size <= maxCacheEntries) return;
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  };

  async function executeWithRetry(req: NetRequest): Promise<Omit<CachedPayload, 'expiresAt'>> {
    const host = hostOf(req.url);
    let lastError: unknown;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (req.signal?.aborted) {
        throw new NetError({ kind: 'aborted', message: 'Request aborted' });
      }
      limiter.acquire(host);

      try {
        const res = await inner.fetch(req);
        if (isRetryableStatus(res.status) && attempt < maxRetries) {
          const retryAfter = parseRetryAfterMs(res.headers, clock.now());
          const delay = Math.min(maxDelayMs, retryAfter ?? baseDelayMs * 2 ** attempt);
          await clock.sleep(delay, req.signal);
          continue;
        }
        const bodyText = await res.text();
        return {
          status: res.status,
          ok: res.ok,
          url: res.url,
          headers: res.headers,
          bodyText,
        };
      } catch (err) {
        lastError = err;
        if (!isRetryableError(err) || attempt >= maxRetries) throw err;
        const retryAfter =
          err instanceof NetError && err.info.retryAfter !== undefined
            ? err.info.retryAfter * 1000
            : undefined;
        const delay = Math.min(maxDelayMs, retryAfter ?? baseDelayMs * 2 ** attempt);
        await clock.sleep(delay, req.signal);
      }
    }

    throw lastError;
  }

  return {
    async fetch(req: NetRequest): Promise<NetResponse> {
      const method = req.method ?? 'GET';
      const canCache = method === 'GET' && !req.body;

      if (canCache && cacheTtlMs > 0) {
        const cached = cache.get(req.url);
        if (cached) {
          if (cached.expiresAt > clock.now()) {
            return makeResponse(cached);
          }
          cache.delete(req.url);
        }
      }

      if (canCache) {
        const existing = inflight.get(req.url);
        if (existing) {
          const payload = await existing;
          return makeResponse(payload);
        }
        const promise = executeWithRetry(req).then((payload) => {
          if (cacheTtlMs > 0 && payload.ok) {
            cache.set(req.url, { ...payload, expiresAt: clock.now() + cacheTtlMs });
            evictIfNeeded();
          }
          return payload;
        });
        inflight.set(req.url, promise);
        try {
          const payload = await promise;
          return makeResponse(payload);
        } finally {
          inflight.delete(req.url);
        }
      }

      const payload = await executeWithRetry(req);
      return makeResponse(payload);
    },
  };
}
