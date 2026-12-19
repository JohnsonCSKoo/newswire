import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageAdapter } from '../adapters';
import { FakeClock, MemoryStorage, SequentialIds } from '../testing';
import type {
  ArticleRecord,
  BackupChunk,
  FilterRule,
  ReadState,
  SavedList,
  SavedQuery,
  Settings,
  StoredStory,
  StoredThread,
  Story,
  Summary,
  Thread,
  UserNote,
} from '../types';
import {
  StorageQuotaError,
  StorageVersionError,
  createIdbStorage,
  createSettingsStore,
} from './index';

let dbCounter = 0;

function makeStory(id: number, overrides: Partial<Story> = {}): Story {
  return {
    id,
    kind: 'story',
    title: `Story ${id}`,
    url: `https://example.com/${id}`,
    domain: 'example.com',
    by: 'alice',
    time: 1_700_000_000 + id,
    score: 42,
    descendants: 3,
    ...overrides,
  };
}

function makeStoredStory(id: number, now: number, overrides: Partial<Story> = {}): StoredStory {
  const story = makeStory(id, overrides);
  return {
    story,
    firstSeenAt: now,
    lastFetchedAt: now,
    lastAccessedAt: now,
    sizeBytes: 256,
    domain: story.domain,
  };
}

function makeStoredThread(id: number, now: number, textSize = 100): StoredThread {
  const story = makeStory(id);
  const body = 'x'.repeat(textSize);
  const thread: Thread = {
    story,
    comments: [
      {
        id: id * 100 + 1,
        storyId: id,
        parent: id,
        depth: 0,
        order: 0,
        by: 'bob',
        time: 1_700_000_100,
        html: `<p>${body}</p>`,
      },
    ],
    source: 'algolia',
    fetchedAt: now,
    expectedCount: 1,
  };
  return {
    storyId: id,
    thread,
    sizeBytes: textSize + 100,
    lastAccessedAt: now,
  };
}

function makeArticle(
  key: string,
  storyIds: number[],
  now: number,
  textSize = 200,
  assets: string[] = [],
): ArticleRecord {
  const text = 'a'.repeat(textSize);
  return {
    key,
    url: `https://example.com/${key}`,
    storyIds,
    status: 'ok',
    kind: 'article',
    confidence: 0.95,
    doc: {
      schema: 1,
      url: `https://example.com/${key}`,
      finalUrl: `https://final.example.com/${key}`,
      kind: 'article',
      confidence: 0.95,
      title: `Article ${key}`,
      wordCount: 50,
      readingMinutes: 1,
      html: `<p>${text}</p>`,
      text,
      blocks: [{ type: 'p', text }],
      contentHash: `hash-${key}`,
      extractor: { name: 'readability', version: '1', method: 'readability' },
      quality: { flags: [] },
      assets,
      fetchedAt: now,
      source: 'live',
    },
    fetchedAt: now,
    lastAccessedAt: now,
    sizeBytes: textSize + 100,
  };
}

interface AdapterFactory {
  name: string;
  create(clock: FakeClock, ids: SequentialIds): Promise<StorageAdapter>;
}

const factories: AdapterFactory[] = [
  {
    name: 'MemoryStorage',
    async create(clock, ids) {
      return new MemoryStorage(clock, ids);
    },
  },
  {
    name: 'IdbStorage',
    async create(clock, ids) {
      dbCounter += 1;
      return createIdbStorage({
        name: `test-contract-${dbCounter}-${Math.random().toString(36).slice(2)}`,
        clock,
        ids,
        gzipOverBytes: 0, // predictable uncompressed byte sizes for contract tests
      });
    },
  },
];

for (const factory of factories) {
  describe(`StorageAdapter contract (${factory.name})`, () => {
    const openAdapters: StorageAdapter[] = [];

    afterEach(async () => {
      while (openAdapters.length) {
        const s = openAdapters.pop()!;
        await s.close();
      }
    });

    async function setup() {
      const clock = new FakeClock(1_700_000_000_000);
      const ids = new SequentialIds('j');
      const storage = await factory.create(clock, ids);
      openAdapters.push(storage);
      return { clock, ids, storage };
    }

    it('stores and queries stories, returning copies', async () => {
      const { clock, storage } = await setup();
      const s1 = makeStoredStory(1, clock.now(), { domain: 'a.com', time: 100 });
      const s2 = makeStoredStory(2, clock.now() + 10, { domain: 'b.com', time: 200 });
      const s3 = makeStoredStory(3, clock.now() + 20, { domain: 'a.com', time: 300 });
      await storage.stories.putMany([s1, s2, s3]);

      expect(await storage.stories.count()).toBe(3);
      const got = await storage.stories.get(1);
      expect(got?.story.title).toBe('Story 1');
      // Mutating returned object does not affect storage
      got!.story.title = 'MUTATED';
      expect((await storage.stories.get(1))?.story.title).toBe('Story 1');

      const byDomain = await storage.stories.query({
        domain: 'a.com',
        orderBy: 'time',
        direction: 'desc',
      });
      expect(byDomain.map((r) => r.story.id)).toEqual([3, 1]);

      const ranged = await storage.stories.query({ since: 150, until: 250 });
      expect(ranged.map((r) => r.story.id)).toEqual([2]);

      const limited = await storage.stories.query({ orderBy: 'time', direction: 'asc', limit: 2 });
      expect(limited.map((r) => r.story.id)).toEqual([1, 2]);

      await storage.stories.delete(2);
      expect(await storage.stories.count()).toBe(2);
      expect(await storage.stories.getMany([1, 2, 3])).toHaveLength(3);
      expect((await storage.stories.getMany([1, 2, 3]))[1]).toBeUndefined();
    });

    it('stores threads, supports has/listMeta, and touches lastAccessedAt after debounce', async () => {
      const { clock, storage } = await setup();
      const t = makeStoredThread(10, clock.now());
      await storage.threads.put(t);

      expect(await storage.threads.has(10)).toBe(true);
      expect(await storage.threads.has(99)).toBe(false);
      expect(await storage.threads.count()).toBe(1);

      const metaBefore = await storage.threads.listMeta();
      expect(metaBefore).toHaveLength(1);
      expect(metaBefore[0]!.commentCount).toBe(1);
      expect(metaBefore[0]!.evicted).toBe(false);

      // Within debounce window: lastAccessedAt unchanged
      clock.advance(30_000);
      const got1 = await storage.threads.get(10);
      expect(got1?.lastAccessedAt).toBe(t.lastAccessedAt);

      // Past debounce window (> 60s): lastAccessedAt updated
      clock.advance(40_000);
      const got2 = await storage.threads.get(10);
      expect(got2?.lastAccessedAt).toBe(clock.now());
    });

    it('stores articles, supports getByUrl (url and finalUrl) and listMeta', async () => {
      const { clock, storage } = await setup();
      const a = makeArticle('art-1', [10], clock.now());
      await storage.articles.put(a);

      const byUrl = await storage.articles.getByUrl('https://example.com/art-1');
      expect(byUrl?.key).toBe('art-1');
      const byFinal = await storage.articles.getByUrl('https://final.example.com/art-1');
      expect(byFinal?.key).toBe('art-1');

      const metas = await storage.articles.listMeta();
      expect(metas).toHaveLength(1);
      expect(metas[0]!.finalUrl).toBe('https://final.example.com/art-1');
    });

    it('stores summaries, readState, filters, userNotes, lists, savedQueries, meta, settings, blobs', async () => {
      const { clock, storage } = await setup();
      const now = clock.now();

      const sum: Summary = {
        key: 'thread:10:tldr:openai:gpt:v1:abc',
        targetKind: 'thread',
        targetId: '10',
        kind: 'tldr',
        provider: 'openai',
        model: 'gpt',
        promptVersion: 'v1',
        contentHash: 'abc',
        text: 'Summary text',
        createdAt: now,
      };
      await storage.summaries.put(sum);
      expect(await storage.summaries.listForTarget('thread', '10')).toHaveLength(1);
      expect(await storage.summaries.listForTarget('article', '10')).toHaveLength(0);

      const rs1: ReadState = {
        storyId: 1,
        read: true,
        saved: true,
        tags: ['rust'],
        updatedAt: now,
      };
      const rs2: ReadState = {
        storyId: 2,
        read: false,
        pinned: true,
        tags: ['ts'],
        updatedAt: now,
      };
      await storage.readState.putMany([rs1, rs2]);
      expect((await storage.readState.query({ saved: true })).map((r) => r.storyId)).toEqual([1]);
      expect((await storage.readState.query({ tag: 'ts' })).map((r) => r.storyId)).toEqual([2]);

      const rule: FilterRule = {
        id: 'r1',
        enabled: true,
        target: 'domain',
        mode: 'exact',
        pattern: 'spam.com',
        action: 'collapse',
        createdAt: now,
      };
      await storage.filters.put(rule);
      expect((await storage.filters.get('r1'))?.pattern).toBe('spam.com');

      const note: UserNote = { user: 'alice', note: 'author', updatedAt: now };
      await storage.userNotes.put(note);
      expect((await storage.userNotes.get('alice'))?.note).toBe('author');

      const list: SavedList = {
        id: 'l1',
        name: 'Read later',
        storyIds: [1],
        createdAt: now,
        updatedAt: now,
      };
      await storage.lists.put(list);
      expect((await storage.lists.get('l1'))?.storyIds).toEqual([1]);

      const sq: SavedQuery = { id: 'q1', name: 'Rust', query: 'rust', createdAt: now };
      await storage.savedQueries.put(sq);
      expect((await storage.savedQueries.get('q1'))?.query).toBe('rust');

      await storage.meta.set('k:1', { a: 1 });
      await storage.meta.set('k:2', { a: 2 });
      await storage.meta.set('other', 3);
      expect(await storage.meta.get('k:1')).toEqual({ a: 1 });
      expect((await storage.meta.keys('k:')).sort()).toEqual(['k:1', 'k:2']);
      await storage.meta.delete('k:1');
      expect(await storage.meta.get('k:1')).toBeUndefined();

      const settingsCb = vi.fn();
      const unsub = storage.settings.subscribe(settingsCb);
      const settings: Settings = {
        schemaVersion: 1,
        updatedAt: now,
        userPresets: [],
        overrides: {},
      };
      await storage.settings.set(settings);
      expect(await storage.settings.get()).toEqual(settings);
      expect(settingsCb).toHaveBeenCalledTimes(1);
      unsub();
      await storage.settings.setSecrets({ apiKeys: { openai: 'sk-test' } });
      expect((await storage.settings.getSecrets()).apiKeys.openai).toBe('sk-test');

      const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
      await storage.blobs.put('b1', bytes, { mime: 'application/octet-stream' });
      expect(await storage.blobs.has('b1')).toBe(true);
      expect(await storage.blobs.usage()).toBe(4);
      const blobEntry = await storage.blobs.get('b1');
      expect(blobEntry?.meta.bytes).toBe(4);
      await storage.blobs.delete('b1');
      expect(await storage.blobs.has('b1')).toBe(false);
    });

    it('jobs: enqueue idempotency, priority claim, lease expiry, heartbeat, fail/backoff, defer, pause/resume/cancel, prune', async () => {
      const { clock, storage } = await setup();

      const onNotify = vi.fn();
      const unsub = storage.jobs.subscribe(onNotify);

      const j1 = await storage.jobs.enqueue(
        { type: 'fetch-thread', storyId: 1, persist: true },
        { priority: 'background', dedupeKey: 'thread:1', group: 'g1' },
      );
      // Duplicate dedupeKey returns existing job
      const j1Dup = await storage.jobs.enqueue(
        { type: 'fetch-thread', storyId: 1, persist: true },
        { priority: 'interactive', dedupeKey: 'thread:1' },
      );
      expect(j1Dup.id).toBe(j1.id);

      const j2 = await storage.jobs.enqueue(
        { type: 'fetch-thread', storyId: 2, persist: true },
        { priority: 'interactive', group: 'g1' },
      );
      const j3 = await storage.jobs.enqueue(
        { type: 'fetch-article', url: 'https://example.com', persist: true },
        { priority: 'prefetch', delayMs: 5000, group: 'g2' },
      );

      // Claim respects priority (interactive before background) and ignores delayed jobs
      const claimed = await storage.jobs.claim(1, 10_000);
      expect(claimed).toHaveLength(1);
      expect(claimed[0]!.id).toBe(j2.id);
      expect(claimed[0]!.status).toBe('leased');
      expect(claimed[0]!.attempts).toBe(1);

      // Heartbeat extends lease
      clock.advance(8_000);
      await storage.jobs.heartbeat(j2.id, 10_000);
      clock.advance(5_000); // now +13s; original lease expired, extended lease still valid
      const claimedDuringLease = await storage.jobs.claim(5, 10_000, ['fetch-thread']);
      // Only j1 should be claimed, not j2
      expect(claimedDuringLease.map((j) => j.id)).toEqual([j1.id]);

      // Defer j1 without spending attempt
      await storage.jobs.defer(j1.id, 2000, 'budget');
      const j1Deferred = await storage.jobs.get(j1.id);
      expect(j1Deferred?.status).toBe('queued');
      expect(j1Deferred?.attempts).toBe(0);

      // Complete j2
      await storage.jobs.complete(j2.id);
      expect((await storage.jobs.get(j2.id))?.status).toBe('done');

      // Fail j3 with backoff, then exhaust maxAttempts
      const [j3Claimed] = await storage.jobs.claim(1, 5_000, ['fetch-article']);
      expect(j3Claimed?.id).toBe(j3.id);
      await storage.jobs.fail(j3.id, 'network err', { retryAfterMs: 1000 });
      const j3Retry = await storage.jobs.get(j3.id);
      expect(j3Retry?.status).toBe('queued');
      expect(j3Retry?.lastError).toBe('network err');

      // Permanent fail
      clock.advance(1000);
      await storage.jobs.claim(1, 5_000, ['fetch-article']);
      await storage.jobs.fail(j3.id, '404', { permanent: true });
      expect((await storage.jobs.get(j3.id))?.status).toBe('failed');

      // Pause / resume / cancelMany by group
      expect(await storage.jobs.pause({ group: 'g1' })).toBe(1);
      expect((await storage.jobs.get(j1.id))?.status).toBe('paused');
      expect(await storage.jobs.resume({ group: 'g1' })).toBe(1);
      expect((await storage.jobs.get(j1.id))?.status).toBe('queued');
      expect(await storage.jobs.cancelMany({ group: 'g1' })).toBe(1);
      expect((await storage.jobs.get(j1.id))?.status).toBe('cancelled');

      // Lease expiry after maxAttempts marks job failed
      const poison = await storage.jobs.enqueue(
        { type: 'refresh', scope: 'cached' },
        { maxAttempts: 1 },
      );
      await storage.jobs.claim(1, 1000, ['refresh']);
      clock.advance(2000);
      const afterExpire = await storage.jobs.claim(1, 1000, ['refresh']);
      expect(afterExpire).toHaveLength(0);
      expect((await storage.jobs.get(poison.id))?.status).toBe('failed');

      // Prune finished jobs older than cutoff
      clock.advance(10_000);
      const pruned = await storage.jobs.prune(5_000);
      expect(pruned).toBeGreaterThanOrEqual(3);
      expect(onNotify).toHaveBeenCalled();
      unsub();
    });

    it('evicts in order (blobs -> articles -> threads), leaves tombstones, protects saved/pinned/starred/listed', async () => {
      const { clock, storage } = await setup();

      // Add stories (metadata must never be evicted)
      await storage.stories.put(makeStoredStory(1, clock.now()));
      await storage.stories.put(makeStoredStory(2, clock.now()));

      // Protect story 2 via readState.pinned
      await storage.readState.put({ storyId: 2, read: true, pinned: true, updatedAt: clock.now() });

      // Add blobs: one unpinned (older), one pinned
      await storage.blobs.put('blob-free', new Uint8Array(500).buffer, { mime: 'image/png' });
      await storage.blobs.put('blob-pin', new Uint8Array(500).buffer, {
        mime: 'image/png',
        pinned: true,
      });

      // Add articles: one for story 1 (evictable), one for story 2 (protected)
      clock.advance(100);
      await storage.articles.put(makeArticle('art-1', [1], clock.now(), 500));
      await storage.articles.put(makeArticle('art-2', [2], clock.now(), 500));

      // Add threads: one for story 1 (evictable), one for story 2 (protected)
      clock.advance(100);
      await storage.threads.put(makeStoredThread(1, clock.now(), 500));
      await storage.threads.put(makeStoredThread(2, clock.now(), 500));

      const before = await storage.usage();
      expect(before.totalBytes).toBeGreaterThan(2000);

      // Force eviction of everything evictable
      const report = await storage.evict({
        budgetBytes: 100,
        highWatermark: 0.8,
        lowWatermark: 0.5,
      });
      expect(report.evicted.assets).toBe(1);
      expect(report.evicted.articles).toBe(1);
      expect(report.evicted.threads).toBe(1);
      expect(report.freedBytes).toBeGreaterThan(0);

      // Pinned blob, protected article, protected thread, and all story metadata remain intact
      expect(await storage.blobs.has('blob-free')).toBe(false);
      expect(await storage.blobs.has('blob-pin')).toBe(true);
      expect((await storage.articles.get('art-1'))?.evicted).toBe(true);
      expect((await storage.articles.get('art-1'))?.doc).toBeUndefined();
      expect((await storage.articles.get('art-2'))?.doc).toBeDefined();
      expect(await storage.threads.has(1)).toBe(false);
      expect(await storage.threads.get(1)).toBeUndefined();
      expect((await storage.threads.listMeta()).find((m) => m.storyId === 1)?.evicted).toBe(true);
      expect(await storage.threads.has(2)).toBe(true);
      expect(await storage.stories.get(1)).toBeDefined();
      expect(await storage.stories.get(2)).toBeDefined();
    });

    it('exports and imports backup chunks across instances', async () => {
      const { clock, ids, storage } = await setup();
      await storage.stories.put(makeStoredStory(42, clock.now()));
      await storage.threads.put(makeStoredThread(42, clock.now()));
      await storage.readState.put({ storyId: 42, read: true, saved: true, updatedAt: clock.now() });

      const chunks: BackupChunk[] = [];
      for await (const chunk of storage.exportAll()) {
        chunks.push(chunk);
      }
      expect(chunks.length).toBeGreaterThanOrEqual(9);

      const storage2 = await factory.create(clock, ids);
      openAdapters.push(storage2);
      for (const c of chunks) {
        const res = await storage2.importChunk(c);
        expect(res.skipped).toBe(0);
      }
      expect((await storage2.stories.get(42))?.story.title).toBe('Story 42');
      expect(await storage2.threads.has(42)).toBe(true);
      expect((await storage2.readState.get(42))?.saved).toBe(true);

      // Unknown store chunk is skipped cleanly
      const unknown = await storage2.importChunk({
        format: 'newswire.backup',
        version: 1,
        store: 'nonexistent',
        exportedAt: clock.now(),
        records: [{ a: 1 }],
      });
      expect(unknown).toEqual({ imported: 0, skipped: 1 });
    });
  });
}

describe('IdbStorage specific guarantees', () => {
  it('strips actions and viewer from stories and threads before persisting', async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const ids = new SequentialIds('s');
    const storage = await createIdbStorage({
      name: `test-sanitize-${++dbCounter}`,
      clock,
      ids,
    });
    try {
      const dirtyStory = makeStoredStory(100, clock.now(), {
        actions: { upvote: 'vote?id=100&auth=secret' },
        viewer: { vote: 'up', own: true },
        pollOptions: [
          {
            id: 101,
            text: 'opt',
            actions: { upvote: 'vote?id=101&auth=secret' },
            viewer: { vote: 'up' },
          },
        ],
      });
      await storage.stories.put(dirtyStory);
      const savedStory = await storage.stories.get(100);
      expect(savedStory?.story.actions).toBeUndefined();
      expect(savedStory?.story.viewer).toBeUndefined();
      expect(savedStory?.story.pollOptions?.[0]?.actions).toBeUndefined();
      expect(savedStory?.story.pollOptions?.[0]?.viewer).toBeUndefined();

      const dirtyThread = makeStoredThread(100, clock.now());
      dirtyThread.thread.story.actions = { hide: 'hide?id=100&auth=secret' };
      dirtyThread.thread.story.viewer = { hidden: true };
      dirtyThread.thread.comments[0]!.actions = { upvote: 'vote?id=10001&auth=secret' };
      dirtyThread.thread.comments[0]!.viewer = { vote: 'up' };
      await storage.threads.put(dirtyThread);

      const savedThread = await storage.threads.get(100);
      expect(savedThread?.thread.story.actions).toBeUndefined();
      expect(savedThread?.thread.story.viewer).toBeUndefined();
      expect(savedThread?.thread.comments[0]?.actions).toBeUndefined();
      expect(savedThread?.thread.comments[0]?.viewer).toBeUndefined();
    } finally {
      await storage.close();
    }
  });

  it('compresses large thread bodies with gzip and round-trips transparently', async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const ids = new SequentialIds('z');
    const storage = await createIdbStorage({
      name: `test-gzip-${++dbCounter}`,
      clock,
      ids,
      gzipOverBytes: 512,
    });
    try {
      const big = makeStoredThread(7, clock.now(), 20_000);
      await storage.threads.put(big);
      const usage = await storage.usage();
      // Compressed size should be dramatically smaller than 20,000 bytes of 'x'
      expect(usage.byCategory.threads).toBeLessThan(2_000);

      const restored = await storage.threads.get(7);
      expect(restored?.thread.comments[0]?.html.length).toBe(20_007);
    } finally {
      await storage.close();
    }
  });

  it('runs emergency eviction on QuotaExceededError and throws StorageQuotaError if still full', async () => {
    const clock = new FakeClock(1_700_000_000_000);
    const ids = new SequentialIds('q');
    let failCount = 1;
    const storage = await createIdbStorage({
      name: `test-quota-${++dbCounter}`,
      clock,
      ids,
      hooks: {
        beforeWrite(label) {
          if (label === 'stories' && failCount > 0) {
            failCount--;
            throw new DOMException('Quota exceeded', 'QuotaExceededError');
          }
        },
      },
    });
    try {
      await storage.blobs.put('evict-me', new Uint8Array(1000).buffer, { mime: 'image/png' });
      // First write throws QuotaExceededError -> triggers emergency eviction -> retries and succeeds
      await storage.stories.put(makeStoredStory(1, clock.now()));
      expect(await storage.stories.get(1)).toBeDefined();
      expect(await storage.blobs.has('evict-me')).toBe(false);

      // Persistent QuotaExceededError throws StorageQuotaError
      failCount = 10;
      await expect(storage.stories.put(makeStoredStory(2, clock.now()))).rejects.toThrow(
        StorageQuotaError,
      );
    } finally {
      await storage.close();
    }
  });

  it('throws StorageVersionError when opening a database with a newer on-disk schema', async () => {
    const name = `test-version-${++dbCounter}`;
    const sNew = await createIdbStorage({
      name,
      migrations: [
        { version: 1, description: 'v1', up() {} },
        { version: 2, description: 'v2', up() {} },
      ],
    });
    await sNew.close();

    await expect(
      createIdbStorage({
        name,
        migrations: [{ version: 1, description: 'v1', up() {} }],
      }),
    ).rejects.toThrow(StorageVersionError);
  });

  it('createSettingsStore delegates to injected storage areas and propagates onChanged', async () => {
    const syncData: Record<string, unknown> = {};
    const localData: Record<string, unknown> = {};
    const listeners = new Set<
      (changes: Record<string, { newValue?: unknown }>, areaName: string) => void
    >();

    const store = createSettingsStore({
      sync: {
        async get(keys) {
          const k = typeof keys === 'string' ? keys : keys[0]!;
          return { [k]: syncData[k] };
        },
        async set(items) {
          Object.assign(syncData, items);
        },
      },
      local: {
        async get(keys) {
          const k = typeof keys === 'string' ? keys : keys[0]!;
          return { [k]: localData[k] };
        },
        async set(items) {
          Object.assign(localData, items);
        },
      },
      onChanged: {
        addListener: (cb) => listeners.add(cb),
        removeListener: (cb) => listeners.delete(cb),
      },
    });

    expect(await store.get()).toBeUndefined();
    const cb = vi.fn();
    const unsub = store.subscribe(cb);
    const settings: Settings = { schemaVersion: 1, updatedAt: 1, userPresets: [], overrides: {} };
    await store.set(settings);
    expect(await store.get()).toEqual(settings);
    expect(cb).toHaveBeenCalledTimes(1);

    // Simulate external change from another context
    for (const l of listeners)
      l({ 'newswire.settings': { newValue: { ...settings, updatedAt: 2 } } }, 'sync');
    expect(cb).toHaveBeenCalledTimes(2);
    unsub();

    await store.setSecrets({ apiKeys: { anthropic: 'sk-ant' } });
    expect((await store.getSecrets()).apiKeys.anthropic).toBe('sk-ant');
  });
});
