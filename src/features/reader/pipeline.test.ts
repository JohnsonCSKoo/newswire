// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Services } from '@core/adapters';
import { FakeClock, SequentialIds } from '@core/testing/fake-clock';
import { FakeNet } from '@core/testing/fake-net';
import { FakePlatform } from '@core/testing/fake-platform';
import { MemoryStorage } from '@core/testing/memory-storage';
import { createArticlePipeline } from './pipeline';

function makeServices(): Services & {
  clock: FakeClock;
  ids: SequentialIds;
  storage: MemoryStorage;
  net: FakeNet;
  platform: FakePlatform;
} {
  const clock = new FakeClock();
  const ids = new SequentialIds('job');
  return {
    clock,
    ids,
    storage: new MemoryStorage(clock, ids),
    net: new FakeNet(),
    platform: new FakePlatform(),
  };
}

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
  <head><title>Offline-First Extensions</title></head>
  <body>
    <article>
      <h1>Offline-First Extensions</h1>
      <p>Building an offline-first browser extension requires separating durable storage from transient UI state. Articles and comment threads are extracted into canonical, sanitized documents so they can be rendered reliably without re-fetching over the network.</p>
      <p>By keying cached documents by normalized URL and extractor version, the pipeline remains idempotent across retries, background prefetches, and interactive reader views.</p>
    </article>
  </body>
</html>`;

describe('pipeline / createArticlePipeline', () => {
  it('fetches, extracts, and serves subsequent calls from cache without hitting net again', async () => {
    const services = makeServices();
    const url = 'https://blog.example.com/2026/05/offline-extensions';
    services.net.on(url, {
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: SAMPLE_HTML,
    });

    const pipeline = createArticlePipeline(services);
    const first = await pipeline.getArticle(url, { persist: true, storyId: 101 });
    expect(first.status).toBe('ok');
    expect(first.doc?.title).toBe('Offline-First Extensions');
    expect(first.storyIds).toEqual([101]);
    expect(services.net.calls).toHaveLength(1);
    expect(await services.storage.articles.count()).toBe(1);

    // Second call with a different storyId hits cache and merges storyIds.
    services.clock.advance(5000);
    const second = await pipeline.getArticle(url, { persist: true, storyId: 202 });
    expect(services.net.calls).toHaveLength(1);
    expect(second.storyIds).toEqual([101, 202]);
    expect(second.doc?.contentHash).toBe(first.doc?.contentHash);
  });

  it('respects persist: false (in-memory only) vs persist: true (offline storage)', async () => {
    const services = makeServices();
    const url = 'https://blog.example.com/2026/05/mem-only';
    services.net.on(url, {
      headers: { 'content-type': 'text/html' },
      body: SAMPLE_HTML,
    });

    const pipeline = createArticlePipeline(services);
    const memRec = await pipeline.getArticle(url, { persist: false });
    expect(memRec.status).toBe('ok');
    expect(await services.storage.articles.count()).toBe(0);

    // Second call with persist: false still hits in-memory cache.
    await pipeline.getArticle(url, { persist: false });
    expect(services.net.calls).toHaveLength(1);

    // Promoting to persist: true writes to storage without refetching.
    await pipeline.getArticle(url, { persist: true });
    expect(services.net.calls).toHaveLength(1);
    expect(await services.storage.articles.count()).toBe(1);
  });

  it('runs preflight header probes and detects XFO/CSP blocking', async () => {
    const services = makeServices();
    const url = 'https://locked.example.com/post';
    services.net.on(url, {
      status: 200,
      headers: {
        'content-type': 'text/html',
        'x-frame-options': 'DENY',
      },
      body: '<html></html>',
    });

    const pipeline = createArticlePipeline(services);
    const pre = await pipeline.preflight(url);
    expect(pre.status).toBe(200);
    expect(pre.embeddable).toBe('needs-strip');
    expect(pre.frame?.blockedBy).toEqual(['x-frame-options']);
  });

  it('falls back to persisted offline cache when refresh fails with a network error', async () => {
    const services = makeServices();
    const url = 'https://blog.example.com/2026/05/cached-article';
    services.net.on(url, {
      headers: { 'content-type': 'text/html' },
      body: SAMPLE_HTML,
    });

    const pipeline = createArticlePipeline(services);
    const initial = await pipeline.getArticle(url, { persist: true });
    expect(initial.status).toBe('ok');

    // Simulate going offline.
    services.net.on(url, { error: 'network' });

    const refreshed = await pipeline.getArticle(url, { persist: true, refresh: true });
    expect(refreshed.status).toBe('ok');
    expect(refreshed.doc?.contentHash).toBe(initial.doc?.contentHash);

    // Uncached URL while offline returns status: 'error'.
    const uncachedUrl = 'https://blog.example.com/2026/05/never-cached';
    services.net.on(uncachedUrl, { error: 'network' });
    const failed = await pipeline.getArticle(uncachedUrl, { persist: true });
    expect(failed.status).toBe('error');
    expect(failed.error).toContain('network');
  });

  it('handles PDF links without fetching HTML and reports HTTP 403 as blocked', async () => {
    const services = makeServices();
    const pipeline = createArticlePipeline(services);

    const pdf = await pipeline.getArticle('https://example.org/paper.pdf', { persist: false });
    expect(pdf.status).toBe('pdf');
    expect(pdf.kind).toBe('pdf');
    expect(services.net.calls).toHaveLength(0);

    const forbiddenUrl = 'https://walled.example.com/article';
    services.net.on(forbiddenUrl, { status: 403, body: 'Forbidden' });
    const blocked = await pipeline.getArticle(forbiddenUrl, { persist: false });
    expect(blocked.status).toBe('blocked');
    expect(blocked.error).toBe('HTTP 403');
  });
});
