import { describe, expect, it, vi } from 'vitest';
import type { ArticlePipeline, HnApi } from '@core/services';
import { createTestServices } from '@core/testing';
import type { ArticleRecord, Story, Thread } from '@core/types';
import {
  cacheFeed,
  cacheThreads,
  getCacheStats,
  getGroupProgress,
  pinStory,
  pruneCache,
  unpinStory,
} from './bulk';
import { registerOfflineHandlers } from './handlers';
import { createJobPump, createJobRegistry } from './pump';
import { createMiniSearchBackend } from './search';

function makeStory(id: number): Story {
  return {
    id,
    kind: 'story',
    title: `Story ${id} about TypeScript`,
    url: `https://example.com/post-${id}`,
    domain: 'example.com',
    by: 'alice',
    time: 1_700_000_000 + id,
    score: 100 + id,
    descendants: 1,
    actions: { upvote: 'vote?id=secret' },
    viewer: { vote: 'up' },
  };
}

function makeThread(id: number, now: number): Thread {
  return {
    story: makeStory(id),
    comments: [
      {
        id: id * 100 + 1,
        storyId: id,
        parent: id,
        depth: 0,
        order: 0,
        by: 'bob',
        time: 1_700_000_050 + id,
        html: `<p>Comment on story ${id} discussing offline search.</p>`,
        actions: { upvote: 'vote?c=secret' },
      },
    ],
    source: 'algolia',
    fetchedAt: now,
    expectedCount: 1,
  };
}

function createFakeApi(now: () => number, updatedIds: number[] = []): HnApi {
  return {
    getFeedIds: vi.fn(async () => [1, 2, 3]),
    getStory: vi.fn(async (id: number) => makeStory(id)),
    getStories: vi.fn(async (ids: readonly number[]) => ids.map((id) => makeStory(id))),
    getThread: vi.fn(async (id: number) => makeThread(id, now())),
    getUser: vi.fn(async () => undefined),
    getUpdates: vi.fn(async () => ({ items: updatedIds, profiles: [] })),
    getMaxItem: vi.fn(async () => 1000),
    searchStories: vi.fn(async () => ({ stories: [], nbHits: 0, page: 0 })),
    getDiscussionsForUrl: vi.fn(async () => []),
  };
}

function createFakeArticles(services: ReturnType<typeof createTestServices>): ArticlePipeline {
  return {
    resolve: vi.fn((url: string) => ({
      url,
      kind: 'article' as const,
      handler: 'generic',
      confidence: 0.9,
    })),
    preflight: vi.fn(async (url: string) => ({
      url,
      finalUrl: url,
      status: 200,
      isDownload: false,
      embeddable: 'yes' as const,
      checkedAt: services.clock.now(),
    })),
    getArticle: vi.fn(async (url, opts) => {
      const now = services.clock.now();
      const rec: ArticleRecord = {
        key: `key:${url}`,
        url,
        storyIds: opts.storyId ? [opts.storyId] : [],
        status: 'ok',
        kind: 'article',
        confidence: 0.95,
        doc: {
          schema: 1,
          url,
          finalUrl: url,
          kind: 'article',
          confidence: 0.95,
          title: `Article for ${url}`,
          wordCount: 20,
          readingMinutes: 1,
          html: '<p>Full offline article body about compilers.</p>',
          text: 'Full offline article body about compilers.',
          blocks: [{ type: 'p', text: 'Full offline article body about compilers.' }],
          contentHash: `hash:${url}`,
          extractor: { name: 'readability', version: '1', method: 'readability' },
          quality: { flags: [] },
          assets: [],
          fetchedAt: now,
          source: 'live',
        },
        fetchedAt: now,
        lastAccessedAt: now,
        sizeBytes: 300,
      };
      if (opts.persist) {
        await services.storage.articles.put(rec);
      }
      return rec;
    }),
    extract: vi.fn(async () => {
      throw new Error('not used');
    }),
  };
}

describe('bulk caching coordinator & built-in handlers', () => {
  it('cacheFeed enqueues deduplicated jobs, runs through JobPump, caches stories/threads/articles, and indexes for search', async () => {
    const services = createTestServices();
    const api = createFakeApi(() => services.clock.now());
    const articles = createFakeArticles(services);
    const search = createMiniSearchBackend({ storage: services.storage });
    const registry = createJobRegistry();
    registerOfflineHandlers(registry, { api, articles, search });

    const plan1 = await cacheFeed(services, { kind: 'top' }, { limit: 2, articles: true });
    // Calling again with same feed deduplicates to the same job
    const plan2 = await cacheFeed(services, { kind: 'top' }, { limit: 2, articles: true });
    expect(plan2.job.id).toBe(plan1.job.id);

    const pump = createJobPump(services, registry, { concurrency: 2 });
    const result = await pump.runOnce();
    expect(result.remaining).toBe(0);
    expect(result.ran).toBeGreaterThanOrEqual(7); // 1 feed + 2 threads + 2 articles + 2 index

    // Stories, threads, and articles are persisted and stripped of actions/viewer
    expect(await services.storage.stories.count()).toBe(2);
    expect((await services.storage.stories.get(1))?.story.actions).toBeUndefined();
    expect(await services.storage.threads.has(1)).toBe(true);
    expect(await services.storage.threads.has(2)).toBe(true);
    expect(await services.storage.articles.count()).toBe(2);

    // Search index has stories, comments, and articles
    const hits = await search.search('compilers');
    expect(hits.length).toBe(2);
    expect(hits.every((h) => h.kind === 'article')).toBe(true);

    // Group progress reports done
    const progress = await getGroupProgress(services, plan1.group);
    expect(progress.state).toBe('done');
    expect(progress.failed).toBe(0);
    expect(progress.done).toBe(progress.total);
  });

  it('cacheThreads deduplicates ids, pinStory protects from pruneCache, and getCacheStats reflects state', async () => {
    const services = createTestServices();
    const api = createFakeApi(() => services.clock.now());
    const registry = createJobRegistry();
    registerOfflineHandlers(registry, { api });

    const { jobs } = await cacheThreads(services, [1, 2, 1, 2]);
    expect(jobs).toHaveLength(2);

    const pump = createJobPump(services, registry);
    await pump.runOnce();

    await pinStory(services, 1);
    const statsBefore = await getCacheStats(services);
    expect(statsBefore.stories).toBe(2);
    expect(statsBefore.threads).toBe(2);
    expect(statsBefore.pinnedStories).toBe(1);
    expect(statsBefore.queuedJobs).toBe(0);

    // Prune aggressively: story 2 thread evicted, pinned story 1 survives
    const report = await pruneCache(services, {
      budgetBytes: 10,
      highWatermark: 0.5,
      lowWatermark: 0.1,
    });
    expect(report.evicted.threads).toBe(1);
    expect(await services.storage.threads.has(1)).toBe(true);
    expect(await services.storage.threads.has(2)).toBe(false);

    const statsAfter = await getCacheStats(services);
    expect(statsAfter.threads).toBe(1);
    expect(statsAfter.evictedThreads).toBe(1);

    await unpinStory(services, 1);
    expect((await services.storage.readState.get(1))?.pinned).toBe(false);
  });

  it('refresh handler refetches only cached threads present in HN updates', async () => {
    const services = createTestServices();
    const api = createFakeApi(() => services.clock.now(), [2, 999]);
    const registry = createJobRegistry();
    registerOfflineHandlers(registry, { api });

    await cacheThreads(services, [1, 2]);
    const pump = createJobPump(services, registry);
    await pump.runOnce();
    expect(api.getThread).toHaveBeenCalledTimes(2);

    await services.storage.jobs.enqueue({ type: 'refresh', scope: 'cached' });
    await pump.runOnce();

    // Only story 2 was in updates, so getThread called 1 more time (total 3)
    expect(api.getThread).toHaveBeenCalledTimes(3);
    expect(api.getThread).toHaveBeenLastCalledWith(2);
  });
});
