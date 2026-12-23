/**
 * Typed runtime-message catalogue between content script, background,
 * offscreen document, side panel and options page.
 *
 * - Requests have a `type` key in `RequestMap`; response type is the map value.
 * - Events are broadcast one-way.
 * - Add entries here (smallest edit) and list them in docs/CONTRACTS.md.
 *
 * Everything must be structured-clone safe. No functions, no DOM nodes.
 */

import type {
  ArticleRecord,
  CacheEntry,
  CachePlan,
  CacheQuery,
  ChatInfo,
  ChatTargetKind,
  ChatTurn,
  FeedRef,
  FilterRule,
  ItemId,
  Job,
  JobPayload,
  PlanProgress,
  PreflightResult,
  ReadState,
  SearchFilters,
  SearchResult,
  Settings,
  StorageReport,
  Story,
  Summary,
  SummaryKind,
  SummaryTargetKind,
  Thread,
  UserNote,
  Username,
} from './types';
import type { FetchArticleOptions } from './services';

export interface RequestMap {
  /** Content script / UI -> background: queue work. */
  'job.enqueue': {
    req: { payload: JobPayload; priority?: Job['priority'] };
    res: { jobId: string };
  };
  'job.status': { req: { jobId: string }; res: Job | null };
  /** Run the job pump now (bulk "cache everything" button). Resolves when idle or budget spent. */
  'job.pump': { req: { budgetMs?: number }; res: { ran: number; remaining: number } };

  /** Local per-user state the HN page needs. Single source of truth: extension IndexedDB. */
  'state.load': {
    /** `viewer` is the logged-in HN username, remembered for reply alerts. */
    req: { storyIds: ItemId[]; viewer?: Username };
    res: {
      readStates: Record<ItemId, ReadState>;
      filterRules: FilterRule[];
      userNotes: Record<Username, UserNote>;
    };
  };
  /** Merges `patch` into the stored record, so a page with stale state cannot wipe fields. */
  'state.patch-read': {
    /** `story` is stored with the record so saved stories can be listed later. */
    req: { storyId: ItemId; patch: Partial<ReadState>; story?: Story };
    res: { ok: true };
  };
  /** Stories for the Saved and Offline tabs, newest activity first. */
  'state.list': { req: { list: 'saved' | 'offline' }; res: { stories: Story[] } };
  /** The offline copy of a thread, if there is one. */
  'state.thread': { req: { storyId: ItemId }; res: { thread: Thread | null } };

  /** Open the settings page. Chrome blocks web pages from opening it themselves. */
  'options.open': { req: Record<string, never>; res: { ok: true } };

  /** Ask for access to article sites. Must follow a click; falls back to the options page. */
  'permissions.articles': { req: Record<string, never>; res: { granted: boolean } };

  /** Reader pipeline (executed in offscreen/background, never in the HN page). */
  'article.get': {
    req: { url: string; storyId?: ItemId; options: Omit<FetchArticleOptions, 'signal'> };
    res: ArticleRecord;
  };
  'article.preflight': { req: { url: string }; res: PreflightResult };

  'summary.get': {
    req: {
      targetKind: SummaryTargetKind;
      targetId: string;
      kind: SummaryKind;
      refresh?: boolean;
      detail?: 'full';
    };
    res: Summary;
  };
  'summary.cached': {
    req: { targetKind: SummaryTargetKind; targetId: string; kind: SummaryKind };
    res: Summary | null;
  };

  /** Loads what chat will read and checks the provider. Sends nothing to the AI provider. */
  'chat.prepare': {
    req: { conversationId: string; targetKind: ChatTargetKind; targetId: string };
    res: ChatInfo;
  };

  /** Topic ids per story. Stories missing from `topics` have not been tagged yet. */
  'topics.get': {
    req: {
      stories: Array<Pick<Story, 'id' | 'title' | 'domain'>>;
      /** Only return what is stored; never call the AI provider. */
      cachedOnly?: boolean;
    };
    res: { topics: Record<ItemId, string[]> };
  };

  /** Reading ladder helpers that need chrome.* APIs. */
  'reading.open-split': {
    req: { url: string };
    res: { ok: boolean; mode: 'native-split' | 'newtab' };
  };
  'reading.open-sidepanel': { req: { storyId: ItemId }; res: { ok: boolean } };

  /** Switch which HN CSP ruleset is active (see features/reader/csp-mode.ts). */
  'headers.csp-mode': {
    req: { mode: 'off' | 'media' | 'media+frames' };
    res: { enabled: string[] };
  };

  'feed.prefetch': { req: { feed: FeedRef }; res: { queued: number } };

  /** Offline cache (handled in the offscreen document; see features/offline/router.ts). */
  'cache.plan.start': { req: { plan: CachePlan }; res: { planId: string; warnings: string[] } };
  'cache.plan.status': { req: { planId: string }; res: PlanProgress };
  'cache.plan.control': {
    req: { planId: string; action: 'pause' | 'resume' | 'cancel' };
    res: { affected: number };
  };
  'cache.list': { req: { query?: CacheQuery }; res: { entries: CacheEntry[]; total: number } };
  /** Pin/unpin/delete/refresh cached stories. */
  'cache.action': {
    req: { action: 'pin' | 'unpin' | 'delete' | 'refresh'; storyIds: ItemId[] };
    res: { affected: number };
  };
  /** Which of these stories have an offline thread/article (feed badges). */
  'cache.status': {
    req: { storyIds: ItemId[] };
    res: Record<number, { thread: boolean; article: boolean; pinned: boolean }>;
  };
  'storage.report': { req: { budgetBytes?: number }; res: StorageReport };
  'search.query': {
    req: { query: string; filters?: SearchFilters; limit?: number; snippets?: boolean };
    res: { results: SearchResult[]; tookMs: number };
  };
  'search.rebuild': { req: Record<string, never>; res: { docs: number; stories: number } };
}

export type RequestType = keyof RequestMap;
export type RequestOf<T extends RequestType> = { type: T } & RequestMap[T]['req'];
export type ResponseOf<T extends RequestType> = RequestMap[T]['res'];

/** Envelope for errors thrown by a handler. */
export interface ErrorResponse {
  __error: { name: string; message: string };
}

/**
 * Name of the `chrome.runtime.connect` port that streams one answer from the offscreen document.
 * Send `chat.prepare` first: it makes sure the offscreen document exists.
 */
export const CHAT_PORT = 'newswire.chat';

export interface ChatPortRequest {
  conversationId: string;
  targetKind: ChatTargetKind;
  targetId: string;
  /** The conversation so far, ending with the new question. */
  turns: ChatTurn[];
}

export type ChatPortEvent =
  /** `text` is the whole answer so far. */
  | { type: 'text'; text: string }
  | {
      type: 'done';
      text: string;
      model: string;
      tokensIn?: number;
      tokensOut?: number;
      /** Prompt tokens the provider reports as reused. */
      tokensCached?: number;
    }
  /** `code` is a `SummarizeErrorCode`, or 'unknown'. */
  | { type: 'error'; code: string; message: string };

export interface EventMap {
  'settings.changed': { settings: Settings };
  'job.progress': { jobId: string; done: number; total: number };
  'job.finished': { jobId: string; ok: boolean };
  'storage.changed': { store: string; keys?: Array<string | number> };
  'hn.layout-warning': { url: string; codes: string[] };
}
export type EventType = keyof EventMap;
export type EventOf<T extends EventType> = { event: T } & EventMap[T];
