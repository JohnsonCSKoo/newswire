/**
 * Offscreen document (reasons: DOM_PARSER, WORKERS).
 *
 * Owns the long-lived IndexedDB connection, durable JobPump, Readability/DOMPurify
 * ArticlePipeline, MiniSearch index, and AI Summarizer.
 * Only `chrome.runtime` messaging is available here.
 */

import type { SearchBackend, Services } from '@core/adapters';
import { createHnApi } from '@core/hn/api';
import type { RequestMap } from '@core/messages';
import { defaultSettings, resolveSettings } from '@core/settings';
import type { ArticlePipeline, ChatService, HnApi, JobRegistry, Summarizer } from '@core/services';
import type {
  ArticleDoc,
  CachePlan,
  ItemId,
  SearchResult,
  StorageReport,
  StorageReportCategory,
  Summary,
  Thread,
} from '@core/types';
import { createChatService, createExchangeMemory, serveChatPorts } from '@features/chat';
import { registerNotifyJobs } from '@features/notify';
import {
  buildStorySearchDocs,
  cacheFeed,
  cacheThreads,
  createJobPump,
  deleteCached,
  createJobRegistry,
  createMiniSearchBackend,
  getGroupProgress,
  pinStory,
  pruneCache,
  registerOfflineHandlers,
  unpinStory,
  type JobPump,
} from '@features/offline';
import { createArticlePipeline } from '@features/reader';
import {
  createSummarizeJobHandler,
  createSummarizer,
  createTextGenerator,
} from '@features/summarize';
import { createTopicClassifier, type TopicClassifier } from '@features/topics';
import {
  createExtensionServices,
  isOffscreenEnvelope,
  toErrorResponse,
} from '../shared/chrome-adapters';

interface OffscreenRuntime {
  services: Services;
  api: HnApi;
  articles: ArticlePipeline;
  summarizer: Summarizer;
  chat: ChatService;
  topics: TopicClassifier;
  search: SearchBackend;
  registry: JobRegistry;
  pump: JobPump;
}

const CATEGORY_LABELS: Record<string, string> = {
  stories: 'Stories',
  threads: 'Threads',
  articles: 'Articles',
  assets: 'Images & blobs',
  summaries: 'Summaries',
  index: 'Search index',
  other: 'Other',
};

let runtimePromise: Promise<OffscreenRuntime> | undefined;

async function initRuntime(): Promise<OffscreenRuntime> {
  const services = await createExtensionServices();
  const api = createHnApi(services.net, services.clock);
  const articles = createArticlePipeline(services);
  const exchanges = createExchangeMemory(() => services.clock.now());
  const summarizer = createSummarizer(services, { onExchange: exchanges.remember });
  const chat = createChatService(services, {
    memory: exchanges,
    cachedSummary: summarizer.cached,
    loadSource: async ({ targetKind, targetId }) =>
      targetKind === 'article'
        ? { article: await loadArticleDoc({ services, articles }, targetId) }
        : { thread: await loadThread({ services, api }, parseStoryId(targetId)) },
  });
  const topics = createTopicClassifier(
    services,
    createTextGenerator(services),
    async () =>
      resolveSettings((await services.storage.settings.get()) ?? defaultSettings()).ai.customTopics,
  );
  const search = createMiniSearchBackend();
  const registry = createJobRegistry();

  registerOfflineHandlers(registry, { api, articles, search });
  registry.register('summarize', createSummarizeJobHandler(summarizer));
  registerNotifyJobs(registry, {
    api,
    getUsername: async (s) => s.storage.meta.get<string>('viewer.username'),
    getSettings: async (s) =>
      resolveSettings((await s.storage.settings.get()) ?? defaultSettings()).notifications,
  });

  const pump = createJobPump(services, registry);
  pump.start();

  return { services, api, articles, summarizer, chat, topics, search, registry, pump };
}

function getRuntime(): Promise<OffscreenRuntime> {
  if (!runtimePromise) {
    runtimePromise = initRuntime().catch((err) => {
      runtimePromise = undefined;
      throw err;
    });
  }
  return runtimePromise;
}

/** Drops the least recently used unpinned bodies once the cache passes the user's budget. */
async function enforceBudget(rt: OffscreenRuntime): Promise<void> {
  const stored = await rt.services.storage.settings.get();
  const { offline } = resolveSettings(stored ?? defaultSettings());
  await pruneCache(rt.services, {
    budgetBytes: offline.budgetMB * 1024 * 1024,
    highWatermark: offline.highWatermarkPct / 100,
    lowWatermark: offline.lowWatermarkPct / 100,
  });
}

async function loadArticleDoc(
  rt: Pick<OffscreenRuntime, 'services' | 'articles'>,
  targetId: string,
): Promise<ArticleDoc> {
  let record =
    (await rt.services.storage.articles.get(targetId)) ??
    (await rt.services.storage.articles.getByUrl(targetId));
  if (!record?.doc && /^https?:\/\//i.test(targetId)) {
    record = await rt.articles.getArticle(targetId, {
      persist: false,
      priority: 'interactive',
    });
  }
  if (!record?.doc) {
    throw new Error('Newswire could not read the text of this article.');
  }
  return record.doc;
}

function parseStoryId(targetId: string): ItemId {
  const storyId = Number.parseInt(targetId, 10);
  if (!Number.isSafeInteger(storyId) || storyId <= 0) {
    throw new Error(`Invalid story id (${targetId}).`);
  }
  return storyId;
}

async function loadThread(
  rt: Pick<OffscreenRuntime, 'services' | 'api'>,
  storyId: ItemId,
): Promise<Thread> {
  const stored = await rt.services.storage.threads.get(storyId);
  return stored?.thread ?? (await rt.api.getThread(storyId));
}

async function handleSummaryGet(
  rt: OffscreenRuntime,
  req: RequestMap['summary.get']['req'],
): Promise<Summary> {
  const { targetKind, targetId, kind, refresh, detail } = req;

  if (!refresh && detail !== 'full') {
    const cached = await rt.summarizer.cached({ targetKind, targetId, kind });
    if (cached) return cached;
  }

  if (targetKind === 'article') {
    return rt.summarizer.summarize({
      targetKind: 'article',
      targetId,
      kind,
      article: await loadArticleDoc(rt, targetId),
      refresh,
      detail,
    });
  }

  if (targetKind === 'thread') {
    const thread = await loadThread(rt, parseStoryId(targetId));
    return rt.summarizer.summarize({
      targetKind: 'thread',
      targetId,
      kind,
      thread,
      refresh,
      detail,
    });
  }

  const [storyPart, rootPart] = targetId.split(':');
  const storyId = Number.parseInt(storyPart ?? '', 10);
  const rootId = Number.parseInt(rootPart ?? '', 10);
  if (
    !Number.isSafeInteger(storyId) ||
    storyId <= 0 ||
    !Number.isSafeInteger(rootId) ||
    rootId <= 0
  ) {
    throw new Error(`Invalid subtree target for summary (${targetId}).`);
  }
  const thread = await loadThread(rt, storyId);
  return rt.summarizer.summarize({
    targetKind: 'subtree',
    targetId,
    kind,
    thread,
    subtreeRootId: rootId as ItemId,
    refresh,
    detail,
  });
}

async function handleCachePlanStart(
  rt: OffscreenRuntime,
  plan: CachePlan,
): Promise<RequestMap['cache.plan.start']['res']> {
  const warnings: string[] = [];
  if (plan.kind === 'feed') {
    const { group } = await cacheFeed(rt.services, plan.feed, {
      limit: plan.topN,
      threads: plan.threads,
      articles: plan.articles,
      force: plan.force,
      priority: plan.priority,
    });
    return { planId: group, warnings };
  }
  if (plan.kind === 'stories') {
    const { group } = await cacheThreads(rt.services, plan.storyIds, {
      articles: plan.articles,
      force: plan.force,
      priority: plan.priority,
    });
    return { planId: group, warnings };
  }
  if (plan.kind === 'page') {
    const ids = plan.stories.map((s) => s.id);
    const { group } = await cacheThreads(rt.services, ids, {
      articles: plan.articles,
      force: plan.force,
      priority: plan.priority,
    });
    return { planId: group, warnings };
  }
  if (plan.kind === 'saved') {
    const saved = await rt.services.storage.readState.query({ saved: true });
    const pinned = await rt.services.storage.readState.query({ pinned: true });
    const ids = new Set<ItemId>();
    if (plan.include.includes('saved')) {
      for (const r of saved) ids.add(r.storyId);
    }
    if (plan.include.includes('pinned')) {
      for (const r of pinned) ids.add(r.storyId);
    }
    const { group } = await cacheThreads(rt.services, [...ids], {
      articles: plan.articles,
      force: plan.force,
      priority: plan.priority,
    });
    return { planId: group, warnings };
  }
  const job = await rt.services.storage.jobs.enqueue(
    { type: 'refresh', scope: 'cached' },
    { priority: plan.priority ?? 'background' },
  );
  return { planId: job.group ?? job.id, warnings };
}

async function buildStorageReport(
  rt: OffscreenRuntime,
  budgetBytes?: number,
): Promise<StorageReport> {
  const usage = await rt.services.storage.usage();
  const totalBytes = usage.totalBytes;
  const categories: StorageReportCategory[] = Object.entries(usage.byCategory).map(
    ([id, bytes]) => ({
      id,
      label: CATEGORY_LABELS[id] ?? id,
      bytes,
      count: usage.counts?.[id],
      fraction: totalBytes > 0 ? bytes / totalBytes : 0,
    }),
  );

  const denominator = budgetBytes ?? usage.quotaBytes;
  const fraction = denominator && denominator > 0 ? totalBytes / denominator : 0;
  const level = fraction >= 0.9 ? 'critical' : fraction >= 0.75 ? 'warn' : 'ok';

  return {
    totalBytes,
    categories,
    ...(usage.quotaBytes !== undefined ? { quotaBytes: usage.quotaBytes } : {}),
    ...(budgetBytes !== undefined ? { budgetBytes, budgetFraction: fraction } : {}),
    level,
    largest: [],
    generatedAt: rt.services.clock.now(),
  };
}

async function dispatchOffscreenRequest(type: string, payload: unknown): Promise<unknown> {
  const rt = await getRuntime();

  switch (type) {
    case 'job.enqueue': {
      const req = payload as RequestMap['job.enqueue']['req'];
      const job = await rt.services.storage.jobs.enqueue(req.payload, {
        priority: req.priority,
      });
      return { jobId: job.id } satisfies RequestMap['job.enqueue']['res'];
    }

    case 'job.status': {
      const req = payload as RequestMap['job.status']['req'];
      const job = await rt.services.storage.jobs.get(req.jobId);
      return (job ?? null) satisfies RequestMap['job.status']['res'];
    }

    case 'job.pump': {
      const req = (payload ?? {}) as RequestMap['job.pump']['req'];
      const result = await rt.pump.runOnce({ budgetMs: req.budgetMs });
      await enforceBudget(rt);
      return result satisfies RequestMap['job.pump']['res'];
    }

    case 'article.get': {
      const req = payload as RequestMap['article.get']['req'];
      return rt.articles.getArticle(req.url, {
        ...req.options,
        ...(req.storyId !== undefined ? { storyId: req.storyId } : {}),
      });
    }

    case 'article.preflight': {
      const req = payload as RequestMap['article.preflight']['req'];
      return rt.articles.preflight(req.url);
    }

    case 'summary.get': {
      const req = payload as RequestMap['summary.get']['req'];
      return handleSummaryGet(rt, req);
    }

    case 'summary.cached': {
      const req = payload as RequestMap['summary.cached']['req'];
      const cached = await rt.summarizer.cached({
        targetKind: req.targetKind,
        targetId: req.targetId,
        kind: req.kind,
      });
      return (cached ?? null) satisfies RequestMap['summary.cached']['res'];
    }

    case 'chat.prepare': {
      const req = payload as RequestMap['chat.prepare']['req'];
      return rt.chat.prepare(req);
    }

    case 'topics.get': {
      const req = payload as RequestMap['topics.get']['req'];
      const topics = await rt.topics.getTopics(req.stories, { cachedOnly: req.cachedOnly });
      return { topics } satisfies RequestMap['topics.get']['res'];
    }

    case 'feed.prefetch': {
      const req = payload as RequestMap['feed.prefetch']['req'];
      await cacheFeed(rt.services, req.feed, {
        priority: 'prefetch',
        threads: true,
        articles: false,
      });
      return { queued: 1 } satisfies RequestMap['feed.prefetch']['res'];
    }

    case 'cache.plan.start': {
      const req = payload as RequestMap['cache.plan.start']['req'];
      return handleCachePlanStart(rt, req.plan);
    }

    case 'cache.plan.status': {
      const req = payload as RequestMap['cache.plan.status']['req'];
      const progress = await getGroupProgress(rt.services, req.planId);
      if (progress.running + progress.queued + progress.paused === 0) await enforceBudget(rt);
      return progress;
    }

    case 'cache.plan.control': {
      const req = payload as RequestMap['cache.plan.control']['req'];
      const sel = { group: req.planId };
      let affected = 0;
      if (req.action === 'pause') affected = await rt.services.storage.jobs.pause(sel);
      else if (req.action === 'resume') affected = await rt.services.storage.jobs.resume(sel);
      else affected = await rt.services.storage.jobs.cancelMany(sel);
      return { affected } satisfies RequestMap['cache.plan.control']['res'];
    }

    case 'cache.status': {
      const req = payload as RequestMap['cache.status']['req'];
      const out: RequestMap['cache.status']['res'] = {};
      const articleMetas = await rt.services.storage.articles.listMeta();
      const storiesWithArticle = new Set<number>();
      for (const a of articleMetas) {
        if (a.evicted || a.status === 'error') continue;
        for (const id of a.storyIds) storiesWithArticle.add(id);
      }
      await Promise.all(
        req.storyIds.map(async (storyId) => {
          const [hasThread, rs] = await Promise.all([
            rt.services.storage.threads.has(storyId),
            rt.services.storage.readState.get(storyId),
          ]);
          out[storyId] = {
            thread: hasThread,
            article: storiesWithArticle.has(storyId),
            pinned: Boolean(rs?.pinned),
          };
        }),
      );
      return out;
    }

    case 'cache.action': {
      const req = payload as RequestMap['cache.action']['req'];
      let affected = 0;
      for (const storyId of req.storyIds) {
        if (req.action === 'pin') {
          await pinStory(rt.services, storyId);
          affected += 1;
        } else if (req.action === 'unpin') {
          await unpinStory(rt.services, storyId);
          affected += 1;
        } else if (req.action === 'delete') {
          await deleteCached(rt.services.storage, storyId);
          affected += 1;
        } else if (req.action === 'refresh') {
          await rt.services.storage.jobs.enqueue(
            { type: 'fetch-thread', storyId, persist: true, force: true },
            { priority: 'interactive', dedupeKey: `fetch-thread:${storyId}` },
          );
          affected += 1;
        }
      }
      return { affected } satisfies RequestMap['cache.action']['res'];
    }

    case 'storage.report': {
      const req = (payload ?? {}) as RequestMap['storage.report']['req'];
      return buildStorageReport(rt, req.budgetBytes);
    }

    case 'search.query': {
      const req = payload as RequestMap['search.query']['req'];
      const t0 = rt.services.clock.now();
      const hits = await rt.search.search(req.query, req.filters, req.limit);
      const results: SearchResult[] = hits.map((h) => ({
        id: h.id,
        kind: h.kind,
        storyId: h.storyId,
        score: h.score,
        matched: h.matched,
        terms: [],
      }));
      return {
        results,
        tookMs: Math.max(0, rt.services.clock.now() - t0),
      } satisfies RequestMap['search.query']['res'];
    }

    case 'search.rebuild': {
      await rt.search.clear();
      const stories = await rt.services.storage.stories.all();
      let docCount = 0;
      for (const stored of stories) {
        const [threadRec, readState] = await Promise.all([
          rt.services.storage.threads.get(stored.story.id),
          rt.services.storage.readState.get(stored.story.id),
        ]);
        const articleRec = stored.story.url
          ? await rt.services.storage.articles.getByUrl(stored.story.url)
          : undefined;
        const docs = buildStorySearchDocs({
          story: stored,
          thread: threadRec,
          article: articleRec,
          readState,
        });
        if (docs.length > 0) {
          await rt.search.add(docs);
          docCount += docs.length;
        }
      }
      return {
        docs: docCount,
        stories: stories.length,
      } satisfies RequestMap['search.rebuild']['res'];
    }

    default:
      throw new Error(`Unsupported offscreen message type: ${type}`);
  }
}

serveChatPorts(chrome.runtime.onConnect, async () => (await getRuntime()).chat);

chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const m = message as { type?: string; target?: string } | null;
  if (m?.target === 'offscreen' && m.type === 'ping') {
    sendResponse({ ok: true, context: 'offscreen' });
    return false;
  }

  if (!isOffscreenEnvelope(message)) {
    return false;
  }

  void dispatchOffscreenRequest(message.type, message.payload).then(
    (res) => sendResponse(res),
    (err) => sendResponse(toErrorResponse(err)),
  );
  return true;
});
