import { describe, expect, it } from 'vitest';
import { NetError } from '@core/adapters';
import { createTestServices } from '@core/testing';
import { HostRateLimiter, createResilientNet } from './rate-limit';

describe('HostRateLimiter', () => {
  it('enforces sliding-window budget and recovers after window elapses', async () => {
    const { clock } = createTestServices();
    const limiter = new HostRateLimiter(clock, {
      'hn.algolia.com': { max: 2, windowMs: 1000 },
    });

    limiter.acquire('hn.algolia.com');
    await clock.advance(400);
    limiter.acquire('hn.algolia.com');
    expect(limiter.count('hn.algolia.com')).toBe(2);

    // Third call within 1000ms throws rate-limited with retryAfter = 1s (ceil(600ms))
    let caught: unknown;
    try {
      limiter.acquire('hn.algolia.com');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(NetError);
    expect((caught as NetError).info.kind).toBe('rate-limited');
    expect((caught as NetError).info.retryAfter).toBe(1);

    // Advance past the first request's expiry
    await clock.advance(600);
    expect(limiter.count('hn.algolia.com')).toBe(1);
    expect(() => limiter.acquire('hn.algolia.com')).not.toThrow();
  });
});

describe('createResilientNet', () => {
  it('deduplicates concurrent GET requests and caches within TTL', async () => {
    const { net, clock } = createTestServices();
    let hits = 0;
    net.on('https://example.com/data.json', () => {
      hits++;
      return { body: { n: hits } };
    });

    const resilient = createResilientNet(net, clock, { cacheTtlMs: 5000 });

    // Concurrent calls share a single underlying fetch
    const [r1, r2] = await Promise.all([
      resilient.fetch({ url: 'https://example.com/data.json' }),
      resilient.fetch({ url: 'https://example.com/data.json' }),
    ]);
    expect(hits).toBe(1);
    expect(await r1.json()).toEqual({ n: 1 });
    expect(await r2.json()).toEqual({ n: 1 });

    // Subsequent call within TTL hits cache
    await clock.advance(2000);
    const r3 = await resilient.fetch({ url: 'https://example.com/data.json' });
    expect(hits).toBe(1);
    expect(await r3.json()).toEqual({ n: 1 });

    // After TTL expires, refetches
    await clock.advance(4000);
    const r4 = await resilient.fetch({ url: 'https://example.com/data.json' });
    expect(hits).toBe(2);
    expect(await r4.json()).toEqual({ n: 2 });
  });

  it('retries transient 503/429 and network errors with backoff using injected Clock', async () => {
    const { net, clock } = createTestServices();
    let attempt = 0;
    net.on('https://hn.algolia.com/api/v1/items/1', () => {
      attempt++;
      if (attempt === 1) return { error: 'network' };
      if (attempt === 2) return { status: 429, headers: { 'Retry-After': '1' }, body: 'slow down' };
      return { status: 200, body: { id: 1 } };
    });

    const resilient = createResilientNet(net, clock, {
      maxRetries: 2,
      baseDelayMs: 200,
      cacheTtlMs: 0,
    });

    const flush = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    };

    const pending = resilient.fetch({ url: 'https://hn.algolia.com/api/v1/items/1' });
    // Flush microtasks until first sleep (200ms) is registered
    await flush();
    await clock.advance(200);
    // Flush microtasks until Retry-After: 1s (1000ms) sleep is registered
    await flush();
    await clock.advance(1000);

    const res = await pending;
    expect(res.ok).toBe(true);
    expect(await res.json()).toEqual({ id: 1 });
    expect(attempt).toBe(3);
  });

  it('does not retry 404 responses or aborted requests', async () => {
    const { net, clock } = createTestServices();
    let hits = 0;
    net.on('https://example.com/missing', () => {
      hits++;
      return { status: 404, body: 'not found' };
    });

    const resilient = createResilientNet(net, clock, { maxRetries: 3, cacheTtlMs: 0 });
    const res = await resilient.fetch({ url: 'https://example.com/missing' });
    expect(res.status).toBe(404);
    expect(hits).toBe(1);

    const ac = new AbortController();
    ac.abort();
    await expect(
      resilient.fetch({ url: 'https://example.com/missing', signal: ac.signal }),
    ).rejects.toMatchObject({ info: { kind: 'aborted' } });
  });
});
