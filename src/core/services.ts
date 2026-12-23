/**
 * Service interfaces implemented by feature modules and consumed by others.
 * Teams code against these; implementations are wired in entrypoints/.
 * Keep them narrow: add methods only when a second module needs them.
 */

import type {
  ArticleDoc,
  ArticleKind,
  ArticleRecord,
  ChatInfo,
  ChatTargetKind,
  ChatTurn,
  FeedRef,
  ItemId,
  Job,
  JobType,
  ParsedPage,
  PreflightResult,
  Story,
  Summary,
  SummaryKind,
  SummaryTargetKind,
  Thread,
  User,
  Username,
} from './types';
import type { Services } from './adapters';

/** Owner: src/core/hn/parse. Pure and synchronous; takes a Document, not a string. */
export interface HnParser {
  /** Parse the live document (content script) or a DOMParser result (tests/offscreen). */
  parseDocument(doc: Document, url: string): ParsedPage;
  parseHtml(html: string, url: string): ParsedPage;
  /** Current parser version; stored with cached parses. */
  readonly version: number;
}

export interface SearchStoriesOptions {
  query: string;
  tags?: string[];
  sort?: 'relevance' | 'date';
  numericFilters?: string[];
  page?: number;
  hitsPerPage?: number;
}

/** Owner: src/core/hn/api. Algolia for threads/search, Firebase for lists/updates/users. */
export interface HnApi {
  /** Ranked story ids for a feed (Firebase lists). */
  getFeedIds(feed: FeedRef): Promise<ItemId[]>;
  getStory(id: ItemId): Promise<Story | undefined>;
  getStories(ids: readonly ItemId[]): Promise<Story[]>;
  /** One Algolia request; Firebase fallback when stale/missing. Preserves rank order where known. */
  getThread(id: ItemId, opts?: { forceFirebase?: boolean }): Promise<Thread>;
  getUser(name: Username): Promise<User | undefined>;
  /** Recently changed item ids (cache invalidation feed). */
  getUpdates(): Promise<{ items: ItemId[]; profiles: Username[] }>;
  getMaxItem(): Promise<ItemId>;
  searchStories(
    opts: SearchStoriesOptions,
  ): Promise<{ stories: Story[]; nbHits: number; page: number }>;
  /** Other HN discussions of a URL. */
  getDiscussionsForUrl(url: string): Promise<Story[]>;
}

export interface ResolvedLink {
  url: string;
  kind: ArticleKind;
  /** Which handler claimed it (youtube, github, arxiv, pdf, ...). */
  handler: string;
  /** Rule-only verdict; the pipeline may revise after fetching. */
  confidence: number;
  /** Handler facts for the UI: videoId, embedUrl, posterUrl, owner, repo, arxivId, pdfUrl... */
  details?: Record<string, string>;
}

export interface FetchArticleOptions {
  /** Persist into the articles store (offline cache) vs memory-only. */
  persist: boolean;
  priority?: 'interactive' | 'prefetch' | 'background';
  /** Skip cache and refetch. */
  refresh?: boolean;
  /** Recorded in `ArticleRecord.storyIds`. */
  storyId?: ItemId;
  signal?: AbortSignal;
}

/** Owner: src/features/reader. One pipeline feeds reader view, offline cache, summaries, TTS, search. */
export interface ArticlePipeline {
  /** Cheap, network-free classification from URL/title. */
  resolve(url: string, title?: string): ResolvedLink;
  preflight(url: string, signal?: AbortSignal): Promise<PreflightResult>;
  /** Idempotent by (url, extractor.version). */
  getArticle(url: string, opts: FetchArticleOptions): Promise<ArticleRecord>;
  /** Pure: HTML in, sanitised doc out. Runs where a DOM exists (offscreen / extension page). */
  extract(html: string, finalUrl: string): Promise<ArticleDoc>;
}

export interface SummarizeRequest {
  targetKind: SummaryTargetKind;
  targetId: string;
  kind: SummaryKind;
  /** Content to summarise: article text blocks, or the thread. */
  article?: ArticleDoc;
  thread?: Thread;
  subtreeRootId?: ItemId;
  refresh?: boolean;
  detail?: 'full';
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

/** Owner: src/features/summarize. Cache by content hash; BYO-key; optional. */
export interface Summarizer {
  /** Providers usable right now (key present, permission granted, model available). */
  availableProviders(): Promise<string[]>;
  summarize(req: SummarizeRequest): Promise<Summary>;
  cached(
    req: Pick<SummarizeRequest, 'targetKind' | 'targetId' | 'kind'>,
  ): Promise<Summary | undefined>;
}

export interface ChatRequest {
  /** What the model reads is fixed per conversation, so refreshed data cannot change it midway. */
  conversationId: string;
  targetKind: ChatTargetKind;
  targetId: string;
  /** The conversation so far, ending with the new question. */
  turns: ChatTurn[];
  signal?: AbortSignal;
  /** Called with the whole answer so far. */
  onText?: (text: string) => void;
}

/** Owner: src/features/chat. */
export interface ChatService {
  /** Loads the text and checks the provider without calling it. */
  prepare(req: Pick<ChatRequest, 'conversationId' | 'targetKind' | 'targetId'>): Promise<ChatInfo>;
  ask(req: ChatRequest): Promise<{
    text: string;
    model: string;
    tokensIn?: number;
    tokensOut?: number;
    tokensCached?: number;
  }>;
}

/** One-off prompts to the AI provider the reader set up, for features other than summaries. */
export interface TextGenerator {
  /** Resolves with the raw reply. Throws a readable error when the provider cannot be used. */
  generate(req: {
    systemPrompt: string;
    userPrompt: string;
    expectJson?: boolean;
    signal?: AbortSignal;
  }): Promise<string>;
}

/**
 * Job handlers are registered by the feature that owns the job type and run by
 * the pump (service worker alarm tick or offscreen document).
 */
export type JobHandler<T extends JobType = JobType> = (
  job: Job & { type: T },
  services: Services,
  ctx: { signal: AbortSignal; heartbeat(): Promise<void> },
) => Promise<void>;

export interface JobRegistry {
  register<T extends JobType>(type: T, handler: JobHandler<T>): void;
  get(type: JobType): JobHandler | undefined;
  types(): JobType[];
}
