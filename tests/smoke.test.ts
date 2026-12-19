import { describe, expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COLOR_TOKENS } from '@core/types';
import { createTestServices, readFixture } from '@core/testing';

describe('contracts + fakes', () => {
  it('exposes the colour token list', () => {
    expect(COLOR_TOKENS).toContain('accent');
  });

  it('job queue honours dedupe, priority and leases', async () => {
    const s = createTestServices();
    const a = await s.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 1, persist: true },
      { dedupeKey: 't1' },
    );
    const dup = await s.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 1, persist: true },
      { dedupeKey: 't1' },
    );
    expect(dup.id).toBe(a.id);
    await s.storage.jobs.enqueue({ type: 'index', storyId: 2 }, { priority: 'interactive' });
    const claimed = await s.storage.jobs.claim(2, 1000);
    expect(claimed.map((j) => j.type)).toEqual(['index', 'fetch-thread']);
    expect(await s.storage.jobs.claim(1, 1000)).toHaveLength(0);
    await s.clock.advance(1001);
    expect(await s.storage.jobs.claim(5, 1000)).toHaveLength(2); // expired leases are reclaimed
  });

  it('retries failed jobs with backoff, then fails permanently', async () => {
    const s = createTestServices();
    const job = await s.storage.jobs.enqueue({ type: 'index', storyId: 1 }, { maxAttempts: 2 });
    const [c1] = await s.storage.jobs.claim(1, 1000);
    await s.storage.jobs.fail(c1!.id, 'boom');
    expect((await s.storage.jobs.get(job.id))?.status).toBe('queued');
    await s.clock.advance(10_000);
    const [c2] = await s.storage.jobs.claim(1, 1000);
    await s.storage.jobs.fail(c2!.id, 'boom again');
    expect((await s.storage.jobs.get(job.id))?.status).toBe('failed');
  });

  it('FakeNet routes and refuses unknown URLs', async () => {
    const { net } = createTestServices();
    net.on('https://hn.algolia.com/api/v1/items/1', { body: { id: 1 } });
    const res = await net.fetch({ url: 'https://hn.algolia.com/api/v1/items/1' });
    expect(await res.json()).toEqual({ id: 1 });
    await expect(net.fetch({ url: 'https://example.com/' })).rejects.toThrow(/no route/);
  });

  it('stores values by copy, not reference', async () => {
    const { storage } = createTestServices();
    const rs = { storyId: 5, read: false, updatedAt: 1 };
    await storage.readState.put(rs);
    rs.read = true;
    expect((await storage.readState.get(5))?.read).toBe(false);
  });
});

describe('fixtures', () => {
  const dir = fileURLToPath(new URL('./fixtures/hn/', import.meta.url));
  it('has the captured HN pages', () => {
    const files = readdirSync(dir);
    for (const f of [
      'front.html',
      'newest.html',
      'ask.html',
      'show.html',
      'jobs.html',
      'item-8863.html',
      'user-pg.html',
      'submitted-pg.html',
    ]) {
      expect(files).toContain(f);
    }
  });
  it('front page fixture looks like HN markup', () => {
    const html = readFixture('hn/front.html');
    expect(html).toContain('athing');
    expect(html).toContain('titleline');
  });
  it('contains no session data', () => {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.html')) continue;
      const html = readFixture(`hn/${f}`);
      expect(html, f).not.toMatch(/id="logout"|id='logout'/);
      expect(html, f).not.toMatch(/auth=[0-9a-f]{20,}/);
    }
  });
});
