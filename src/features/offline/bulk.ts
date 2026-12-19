/**
 * Bulk caching coordinator: enqueue deduplicated cache jobs, pin/unpin stories,
 * inspect cache statistics & group progress, and prune cache via eviction policy.
 */
import type { Services, StorageAdapter } from '@core/adapters';
import type {
  EvictionPolicy,
  EvictionReport,
  FeedRef,
  ItemId,
  Job,
  JobPriority,
  PlanProgress,
  PlanState,
  ReadState,
  StorageUsage,
} from '@core/types';

export interface CacheFeedOptions {
  /** Only cache the first N ranked stories in the feed. */
  limit?: number;
  /** Also enqueue fetch-thread jobs for each story. Default: true. */
  threads?: boolean;
  /** Also enqueue fetch-article jobs for each story with an external URL. Default: false. */
  articles?: boolean;
  /** Refetch even if already cached. */
  force?: boolean;
  priority?: JobPriority;
  /** Custom job group id (auto-generated if omitted). */
  group?: string;
}

export interface CacheThreadsOptions {
  /** Also enqueue fetch-article jobs for stories with URLs. Default: false. */
  articles?: boolean;
  /** Refetch even if already cached. */
  force?: boolean;
  priority?: JobPriority;
  /** Custom job group id (auto-generated if omitted). */
  group?: string;
}

export interface CacheStats {
  usage: StorageUsage;
  stories: number;
  threads: number;
  evictedThreads: number;
  articles: number;
  evictedArticles: number;
  pinnedStories: number;
  queuedJobs: number;
  runningJobs: number;
}

function feedDedupeKey(feed: FeedRef): string {
  const parts: string[] = [feed.kind];
  if (feed.page !== undefined) parts.push(`p=${feed.page}`);
  if (feed.day) parts.push(`day=${feed.day}`);
  if (feed.site) parts.push(`site=${feed.site}`);
  if (feed.user) parts.push(`user=${feed.user}`);
  return `fetch-feed:${parts.join(':')}`;
}

/** Enqueue a deduplicated `fetch-feed` job and return its batch group id and job record. */
export async function cacheFeed(
  services: Services,
  feed: FeedRef,
  opts: CacheFeedOptions = {},
): Promise<{ group: string; job: Job }> {
  const group = opts.group ?? `plan:${services.ids.next()}`;
  const job = await services.storage.jobs.enqueue(
    {
      type: 'fetch-feed',
      feed,
      persist: true,
      limit: opts.limit,
      threads: opts.threads ?? true,
      article: opts.articles ?? false,
      force: opts.force,
    },
    {
      priority: opts.priority ?? 'background',
      dedupeKey: feedDedupeKey(feed),
      group,
    },
  );
  return { group: job.group ?? group, job };
}

/** Enqueue deduplicated `fetch-thread` jobs for a set of story ids under one batch group. */
export async function cacheThreads(
  services: Services,
  storyIds: readonly ItemId[],
  opts: CacheThreadsOptions = {},
): Promise<{ group: string; jobs: Job[] }> {
  const group = opts.group ?? `plan:${services.ids.next()}`;
  const seen = new Set<ItemId>();
  const jobs: Job[] = [];

  for (const storyId of storyIds) {
    if (seen.has(storyId)) continue;
    seen.add(storyId);
    const job = await services.storage.jobs.enqueue(
      {
        type: 'fetch-thread',
        storyId,
        persist: true,
        article: opts.articles ?? false,
        force: opts.force,
      },
      {
        priority: opts.priority ?? 'background',
        dedupeKey: `fetch-thread:${storyId}`,
        group,
      },
    );
    jobs.push(job);
  }

  return { group, jobs };
}

/** Mark a story as pinned in `readState` so eviction never drops its cached thread/article. */
export async function pinStory(services: Services, storyId: ItemId): Promise<ReadState> {
  const now = services.clock.now();
  const existing = await services.storage.readState.get(storyId);
  const next: ReadState = existing
    ? { ...existing, pinned: true, updatedAt: now }
    : { storyId, read: false, pinned: true, updatedAt: now };
  await services.storage.readState.put(next);
  return next;
}

/** Remove the pinned flag from a story in `readState`. */
export async function unpinStory(
  services: Services,
  storyId: ItemId,
): Promise<ReadState | undefined> {
  const existing = await services.storage.readState.get(storyId);
  if (!existing) return undefined;
  const next: ReadState = { ...existing, pinned: false, updatedAt: services.clock.now() };
  await services.storage.readState.put(next);
  return next;
}

/** Removes a story's cached thread and article. Saved and starred stories keep their listing. */
export async function deleteCached(
  storage: Pick<StorageAdapter, 'threads' | 'articles' | 'stories' | 'readState'>,
  storyId: ItemId,
): Promise<void> {
  await storage.threads.delete(storyId);
  for (const meta of await storage.articles.listMeta()) {
    if (meta.storyIds.includes(storyId)) await storage.articles.delete(meta.key);
  }
  const state = await storage.readState.get(storyId);
  if (state?.pinned) await storage.readState.put({ ...state, pinned: false });
  if (!state?.saved && !state?.starred) await storage.stories.delete(storyId);
}

/** Aggregate storage usage, cached counts, pinned count, and active job counts. */
export async function getCacheStats(services: Services): Promise<CacheStats> {
  const [usage, stories, threadMetas, articleMetas, pinned, queued, running] = await Promise.all([
    services.storage.usage(),
    services.storage.stories.count(),
    services.storage.threads.listMeta(),
    services.storage.articles.listMeta(),
    services.storage.readState.query({ pinned: true }),
    services.storage.jobs.list({ status: 'queued' }),
    services.storage.jobs.list({ status: 'leased' }),
  ]);

  let threads = 0;
  let evictedThreads = 0;
  for (const t of threadMetas) {
    if (t.evicted) evictedThreads++;
    else threads++;
  }

  let articles = 0;
  let evictedArticles = 0;
  for (const a of articleMetas) {
    if (a.evicted) evictedArticles++;
    else articles++;
  }

  return {
    usage,
    stories,
    threads,
    evictedThreads,
    articles,
    evictedArticles,
    pinnedStories: pinned.length,
    queuedJobs: queued.length,
    runningJobs: running.length,
  };
}

/** Run LRU eviction with the supplied policy. */
export async function pruneCache(
  services: Services,
  policy: EvictionPolicy,
): Promise<EvictionReport> {
  return services.storage.evict(policy);
}

/** Compute progress summary for a job batch group. */
export async function getGroupProgress(
  services: Services,
  group: string,
  label?: string,
): Promise<PlanProgress> {
  const jobs = await services.storage.jobs.list({ group });
  const now = services.clock.now();
  if (jobs.length === 0) {
    return {
      planId: group,
      label,
      state: 'unknown',
      total: 0,
      done: 0,
      failed: 0,
      cancelled: 0,
      running: 0,
      queued: 0,
      paused: 0,
      startedAt: now,
      updatedAt: now,
      warnings: [],
    };
  }

  let done = 0;
  let failed = 0;
  let cancelled = 0;
  let running = 0;
  let queued = 0;
  let paused = 0;
  let startedAt = Infinity;
  let updatedAt = 0;

  for (const j of jobs) {
    if (j.createdAt < startedAt) startedAt = j.createdAt;
    if (j.updatedAt > updatedAt) updatedAt = j.updatedAt;
    switch (j.status) {
      case 'done':
        done++;
        break;
      case 'failed':
        failed++;
        break;
      case 'cancelled':
        cancelled++;
        break;
      case 'leased':
        running++;
        break;
      case 'queued':
        queued++;
        break;
      case 'paused':
        paused++;
        break;
    }
  }

  let state: PlanState;
  if (running > 0 || queued > 0) {
    state = 'running';
  } else if (paused > 0) {
    state = 'paused';
  } else if (cancelled > 0 && done === 0 && failed === 0) {
    state = 'cancelled';
  } else if (failed > 0 && done === 0) {
    state = 'failed';
  } else {
    state = 'done';
  }

  return {
    planId: group,
    label,
    state,
    total: jobs.length,
    done,
    failed,
    cancelled,
    running,
    queued,
    paused,
    startedAt,
    updatedAt,
    warnings: [],
  };
}
