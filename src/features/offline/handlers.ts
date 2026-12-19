/**
 * Built-in offline job handlers: fetch-feed, fetch-thread, fetch-article, index, refresh.
 * All external dependencies (HnApi, ArticlePipeline, SearchBackend) are injected.
 */
import type { SearchBackend, Services } from '@core/adapters';
import type { ArticlePipeline, HnApi, JobHandler, JobRegistry } from '@core/services';
import { approxSize, stripStory, stripThread } from '@core/storage';
import type { StoredStory, StoredThread, Story } from '@core/types';
import { PermanentJobError } from './pump';
import { buildStorySearchDocs } from './search';

export interface OfflineHandlerDeps {
  api: HnApi;
  articles?: ArticlePipeline;
  search?: SearchBackend;
  /** Skip refetching a live cached thread younger than this (ms) unless `force: true`. Default: 0 (always refetch if forced, skip if cached & >0). */
  freshThreadMs?: number;
}

async function upsertStory(services: Services, rawStory: Story): Promise<StoredStory> {
  const story = stripStory(rawStory);
  const now = services.clock.now();
  const existing = await services.storage.stories.get(story.id);
  const stored: StoredStory = {
    story,
    firstSeenAt: existing?.firstSeenAt ?? now,
    lastFetchedAt: now,
    lastAccessedAt: existing?.lastAccessedAt ?? now,
    sizeBytes: approxSize(story),
    domain: story.domain,
  };
  await services.storage.stories.put(stored);
  return stored;
}

export function createFetchFeedHandler(deps: OfflineHandlerDeps): JobHandler<'fetch-feed'> {
  return async (job, services, ctx) => {
    if (job.payload.type !== 'fetch-feed') return;
    const { feed, persist, limit, threads = true, article = false, force } = job.payload;
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const allIds = await deps.api.getFeedIds(feed);
    const ids = limit !== undefined && limit >= 0 ? allIds.slice(0, limit) : allIds;
    if (ids.length === 0) {
      await services.storage.jobs.setProgress(job.id, 0, 0);
      return;
    }

    const stories = await deps.api.getStories(ids);
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    let done = 0;
    const total = stories.length;
    for (const story of stories) {
      if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (persist) {
        await upsertStory(services, story);
      }
      if (threads) {
        await services.storage.jobs.enqueue(
          {
            type: 'fetch-thread',
            storyId: story.id,
            persist,
            article,
            force,
          },
          {
            priority: job.priority,
            dedupeKey: `fetch-thread:${story.id}`,
            group: job.group,
          },
        );
      } else if (article && story.url) {
        await services.storage.jobs.enqueue(
          {
            type: 'fetch-article',
            url: story.url,
            storyId: story.id,
            persist,
            force,
          },
          {
            priority: job.priority,
            dedupeKey: `fetch-article:${story.url}`,
            group: job.group,
          },
        );
      }
      done += 1;
      await services.storage.jobs.setProgress(job.id, done, total);
      services.platform.bus.broadcast({ event: 'job.progress', jobId: job.id, done, total });
    }
  };
}

export function createFetchThreadHandler(deps: OfflineHandlerDeps): JobHandler<'fetch-thread'> {
  return async (job, services, ctx) => {
    if (job.payload.type !== 'fetch-thread') return;
    const { storyId, persist, article = false, force = false } = job.payload;
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    if (!force && persist && deps.freshThreadMs && deps.freshThreadMs > 0) {
      const metas = await services.storage.threads.listMeta();
      const meta = metas.find((m) => m.storyId === storyId && !m.evicted);
      if (meta && services.clock.now() - meta.fetchedAt < deps.freshThreadMs) {
        return;
      }
    }

    const rawThread = await deps.api.getThread(storyId);
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const thread = stripThread(rawThread);

    if (persist) {
      const now = services.clock.now();
      await upsertStory(services, thread.story);
      const stored: StoredThread = {
        storyId,
        thread,
        sizeBytes: approxSize(thread),
        lastAccessedAt: now,
      };
      await services.storage.threads.put(stored);

      if (deps.search) {
        await services.storage.jobs.enqueue(
          { type: 'index', storyId },
          {
            priority: 'background',
            dedupeKey: `index:${storyId}`,
            group: job.group,
          },
        );
      }
    }

    if (article && thread.story.url) {
      await services.storage.jobs.enqueue(
        {
          type: 'fetch-article',
          url: thread.story.url,
          storyId,
          persist,
          force,
        },
        {
          priority: job.priority,
          dedupeKey: `fetch-article:${thread.story.url}`,
          group: job.group,
        },
      );
    }
  };
}

export function createFetchArticleHandler(deps: OfflineHandlerDeps): JobHandler<'fetch-article'> {
  return async (job, services, ctx) => {
    if (job.payload.type !== 'fetch-article') return;
    const { url, storyId, persist, force = false } = job.payload;
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    if (!deps.articles) {
      throw new PermanentJobError('ArticlePipeline not configured');
    }

    if (!force && persist) {
      const existing = await services.storage.articles.getByUrl(url);
      if (existing && !existing.evicted && existing.status === 'ok') {
        return;
      }
    }

    await deps.articles.getArticle(url, {
      persist,
      priority: job.priority,
      refresh: force,
      storyId,
      signal: ctx.signal,
    });

    if (persist && storyId !== undefined && deps.search) {
      await services.storage.jobs.enqueue(
        { type: 'index', storyId },
        {
          priority: 'background',
          dedupeKey: `index:${storyId}`,
          group: job.group,
        },
      );
    }
  };
}

export function createIndexHandler(deps: OfflineHandlerDeps): JobHandler<'index'> {
  return async (job, services, ctx) => {
    if (!deps.search || job.payload.type !== 'index') return;
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');

    const { storyId, remove } = job.payload;
    if (remove) {
      const idsToRemove = [`story:${storyId}`, `note:${storyId}`];
      const thread = await services.storage.threads.get(storyId);
      if (thread) {
        for (const c of thread.thread.comments) {
          idsToRemove.push(`comment:${c.id}`);
        }
      }
      const story = await services.storage.stories.get(storyId);
      if (story?.story.url) {
        const art = await services.storage.articles.getByUrl(story.story.url);
        if (art) idsToRemove.push(`article:${art.key}`);
      }
      await deps.search.remove(idsToRemove);
      return;
    }

    const [story, thread, readState] = await Promise.all([
      services.storage.stories.get(storyId),
      services.storage.threads.get(storyId),
      services.storage.readState.get(storyId),
    ]);
    const url = story?.story.url ?? thread?.thread.story.url;
    const article = url ? await services.storage.articles.getByUrl(url) : undefined;

    const docs = buildStorySearchDocs({ story, thread, article, readState });
    if (docs.length > 0) {
      await deps.search.add(docs);
    }
  };
}

export function createRefreshHandler(deps: OfflineHandlerDeps): JobHandler<'refresh'> {
  return async (job, services, ctx) => {
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (job.payload.type !== 'refresh') return;
    const { scope } = job.payload;

    if (scope === 'feeds') {
      await services.storage.jobs.enqueue(
        { type: 'fetch-feed', feed: { kind: 'top' }, persist: true, threads: true },
        {
          priority: 'background',
          dedupeKey: 'fetch-feed:top',
          group: job.group,
        },
      );
      return;
    }

    // scope === 'cached': use HN updates feed to invalidate stale cached threads
    const updates = await deps.api.getUpdates();
    if (ctx.signal.aborted) throw new DOMException('Aborted', 'AbortError');
    const updatedSet = new Set(updates.items);
    const threadMetas = await services.storage.threads.listMeta();

    for (const meta of threadMetas) {
      if (meta.evicted) continue;
      if (updatedSet.has(meta.storyId)) {
        await services.storage.jobs.enqueue(
          { type: 'fetch-thread', storyId: meta.storyId, persist: true, force: true },
          {
            priority: 'background',
            dedupeKey: `fetch-thread:${meta.storyId}`,
            group: job.group,
          },
        );
      }
    }
  };
}

/** Register all five built-in offline job handlers on a JobRegistry. */
export function registerOfflineHandlers(registry: JobRegistry, deps: OfflineHandlerDeps): void {
  registry.register('fetch-feed', createFetchFeedHandler(deps));
  registry.register('fetch-thread', createFetchThreadHandler(deps));
  registry.register('fetch-article', createFetchArticleHandler(deps));
  registry.register('index', createIndexHandler(deps));
  registry.register('refresh', createRefreshHandler(deps));
}
