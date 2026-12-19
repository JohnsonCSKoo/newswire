/**
 * Adapter contracts. Core logic depends ONLY on these interfaces and
 * on src/core/types.ts, so a PWA (or tests) can supply other implementations.
 *
 * Dependency rule (enforced by review, see docs/CONTRACTS.md):
 *   core/**, features/**  ->  adapters + types        (never chrome.*, never `window`)
 *   entrypoints/**        ->  construct the real adapters, build `Services`
 *   src/core/testing/**   ->  in-memory fakes for all of the above
 */

import type {
  ArticleRecord,
  BackupChunk,
  EpochMs,
  EvictionPolicy,
  EvictionReport,
  FilterRule,
  ItemId,
  Job,
  JobPriority,
  JobPayload,
  NetErrorInfo,
  ReadState,
  SavedList,
  SavedQuery,
  SearchDoc,
  SearchFilters,
  SearchHit,
  Secrets,
  Settings,
  StorageUsage,
  StoredStory,
  StoredThread,
  Summary,
  UserNote,
  Username,
} from './types';

export type Unsubscribe = () => void;

// ---------------------------------------------------------------------------
// Clock + ids
// ---------------------------------------------------------------------------

export interface Clock {
  /** Epoch milliseconds. */
  now(): EpochMs;
  /** Resolves after `ms`; rejects with an AbortError if `signal` aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface IdGenerator {
  /** Unique, URL-safe, sortable-ish id (job ids, list ids, rule ids). */
  next(): string;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

/** Minimal keyed store. Keys are derived from the value (see each store). */
export interface Store<V, K extends string | number = string> {
  get(key: K): Promise<V | undefined>;
  getMany(keys: readonly K[]): Promise<Array<V | undefined>>;
  put(value: V): Promise<void>;
  putMany(values: readonly V[]): Promise<void>;
  delete(key: K): Promise<void>;
  /** Streams are overkill at our scale; stores that can be huge expose `query` instead. */
  all(): Promise<V[]>;
  count(): Promise<number>;
  clear(): Promise<void>;
}

export interface StoryQuery {
  domain?: string;
  /** HN `time` range, epoch seconds. */
  since?: number;
  until?: number;
  orderBy?: 'time' | 'lastAccessedAt' | 'lastFetchedAt';
  direction?: 'asc' | 'desc';
  limit?: number;
}
/** key = story.id */
export interface StoryStore extends Store<StoredStory, ItemId> {
  query(q: StoryQuery): Promise<StoredStory[]>;
}

/** Light row for one cached thread: no comment payload. */
export interface ThreadMeta {
  storyId: ItemId;
  /** Logical size as written by the producer (or measured). */
  sizeBytes: number;
  lastAccessedAt: EpochMs;
  /** Body evicted; the row is a tombstone ("re-download"). */
  evicted: boolean;
  fetchedAt: EpochMs;
  commentCount: number;
  expectedCount?: number;
}

/**
 * key = storyId. `get` must "touch" lastAccessedAt (debounce inside the impl).
 * An evicted thread is a tombstone: `get` returns undefined, `has` is false,
 * `listMeta` still lists it with `evicted: true`.
 */
export type ThreadStore = Store<StoredThread, ItemId> & {
  /** True (for a live, non-evicted copy) without deserialising the comment payload. */
  has(storyId: ItemId): Promise<boolean>;
  /** All rows without bodies (cache manager, eviction, staleness checks). */
  listMeta(): Promise<ThreadMeta[]>;
};

export interface ReadStateQuery {
  saved?: boolean;
  pinned?: boolean;
  starred?: boolean;
  read?: boolean;
  hidden?: boolean;
  tag?: string;
  limit?: number;
}
/** key = storyId */
export interface ReadStateStore extends Store<ReadState, ItemId> {
  query(q: ReadStateQuery): Promise<ReadState[]>;
}

/** Light row for one cached article: no `doc`. */
export interface ArticleMeta {
  key: string;
  url: string;
  finalUrl?: string;
  storyIds: ItemId[];
  status: ArticleRecord['status'];
  kind: ArticleRecord['kind'];
  sizeBytes: number;
  fetchedAt: EpochMs;
  lastAccessedAt: EpochMs;
  evicted: boolean;
}

/** key = ArticleRecord.key. `get` touches lastAccessedAt (debounced). */
export interface ArticleStore extends Store<ArticleRecord, string> {
  getByUrl(url: string): Promise<ArticleRecord | undefined>;
  listMeta(): Promise<ArticleMeta[]>;
}

/** key = Summary.key */
export interface SummaryStore extends Store<Summary, string> {
  listForTarget(targetKind: Summary['targetKind'], targetId: string): Promise<Summary[]>;
}

export interface EnqueueOptions {
  priority?: JobPriority;
  /** Delay before first run (ms). */
  delayMs?: number;
  maxAttempts?: number;
  dedupeKey?: string;
  /** Batch id; see Job.group. */
  group?: string;
}

/** Addresses jobs for pause/resume/cancelMany: by id or by group. */
export interface JobSelector {
  id?: string;
  group?: string;
}

export interface JobStore {
  /** No-op (returns the existing job) if a queued/leased/paused job has the same dedupeKey. */
  enqueue(payload: JobPayload, opts?: EnqueueOptions): Promise<Job>;
  /**
   * Atomically claim up to `limit` due jobs (status queued, nextRunAt <= now,
   * or leased with expired lease), ordered by priority then nextRunAt.
   * A job whose lease expired `maxAttempts` times is marked failed instead.
   */
  claim(limit: number, leaseMs: number, types?: Array<Job['type']>): Promise<Job[]>;
  /** Extend a lease while working. */
  heartbeat(id: string, leaseMs: number): Promise<void>;
  complete(id: string): Promise<void>;
  /** Records the error; reschedules with backoff until maxAttempts, then `failed`. */
  fail(
    id: string,
    error: string,
    opts?: { retryAfterMs?: number; permanent?: boolean },
  ): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Report progress of a long job (also bumps updatedAt). */
  setProgress(id: string, done: number, total: number): Promise<void>;
  /** Give a leased job back without spending an attempt (budget/policy deferral). */
  defer(id: string, delayMs: number, reason?: string): Promise<void>;
  /** queued -> paused for the selected jobs; leased jobs finish. Returns the count changed. */
  pause(sel: JobSelector): Promise<number>;
  /** paused -> queued. Returns the count changed. */
  resume(sel: JobSelector): Promise<number>;
  /** Cancel every queued/paused/leased job selected. Returns the count changed. */
  cancelMany(sel: JobSelector): Promise<number>;
  get(id: string): Promise<Job | undefined>;
  list(filter?: { status?: Job['status']; type?: Job['type']; group?: string }): Promise<Job[]>;
  /** Drop finished jobs older than `olderThanMs`. */
  prune(olderThanMs: number): Promise<number>;
  /** Fires on any enqueue/complete/fail (same context only). */
  subscribe(cb: () => void): Unsubscribe;
}

export interface BlobMeta {
  mime: string;
  bytes: number;
  url?: string;
  lastAccessedAt: EpochMs;
  /** Pinned/saved owners are never evicted. */
  pinned?: boolean;
}

/** Images and other binary assets, keyed by sha256(url). First thing evicted. */
export interface BlobStore {
  put(
    key: string,
    data: Blob | ArrayBuffer,
    meta: Omit<BlobMeta, 'bytes' | 'lastAccessedAt'>,
  ): Promise<void>;
  get(key: string): Promise<{ data: Blob; meta: BlobMeta } | undefined>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  usage(): Promise<number>;
}

/** Plain JSON key-value area (schemaVersion, lastSyncAt, small caches). */
export interface KeyValueStore {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  keys(prefix?: string): Promise<string[]>;
}

/** Settings live in chrome.storage.sync (cap 100 KB); `Secrets` stay local. */
export interface SettingsStore {
  /** Returns undefined when nothing stored (settings module supplies defaults). */
  get(): Promise<Settings | undefined>;
  set(settings: Settings): Promise<void>;
  /** Fires when another context (options page, other device) changes settings. */
  subscribe(cb: (settings: Settings) => void): Unsubscribe;
  getSecrets(): Promise<Secrets>;
  setSecrets(secrets: Secrets): Promise<void>;
}

export interface StorageAdapter {
  readonly kind: 'indexeddb' | 'memory' | (string & {});
  settings: SettingsStore;
  meta: KeyValueStore;
  stories: StoryStore;
  threads: ThreadStore;
  articles: ArticleStore;
  summaries: SummaryStore;
  readState: ReadStateStore;
  jobs: JobStore;
  blobs: BlobStore;
  /** key = FilterRule.id */
  filters: Store<FilterRule, string>;
  /** key = user */
  userNotes: Store<UserNote, Username>;
  /** key = SavedList.id */
  lists: Store<SavedList, string>;
  /** key = SavedQuery.id */
  savedQueries: Store<SavedQuery, string>;

  usage(): Promise<StorageUsage>;
  /** LRU + pinning policy from docs/CONTRACTS.md. Never evicts metadata, summaries or saved items. */
  evict(policy: EvictionPolicy): Promise<EvictionReport>;
  /** Streams one chunk per store. */
  exportAll(): AsyncIterable<BackupChunk>;
  importChunk(chunk: BackupChunk): Promise<{ imported: number; skipped: number }>;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Search backend (MiniSearch today; swap-able)
// ---------------------------------------------------------------------------

export interface SearchBackend {
  add(docs: readonly SearchDoc[]): Promise<void>;
  remove(ids: readonly string[]): Promise<void>;
  search(query: string, filters?: SearchFilters, limit?: number): Promise<SearchHit[]>;
  /** Serialised index for persistence (stored as one blob). */
  exportIndex(): Promise<string>;
  importIndex(serialised: string): Promise<void>;
  size(): Promise<number>;
  clear(): Promise<void>;
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export interface NetRequest {
  url: string;
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | URLSearchParams;
  /** Default 'omit'. HN actions use 'include' from the content script only. */
  credentials?: 'omit' | 'include' | 'same-origin';
  signal?: AbortSignal;
  /** Default 20000. */
  timeoutMs?: number;
  /** Abort after headers + this many bytes (preflight, size caps). */
  maxBytes?: number;
  /** Allow localhost and private networks. Only for servers the user configured (Ollama). */
  allowPrivate?: boolean;
  /** Hint for schedulers that wrap the adapter. */
  priority?: JobPriority;
}

export interface NetResponse {
  status: number;
  ok: boolean;
  /** Final URL after redirects. */
  url: string;
  /** Lower-cased header names. */
  headers: Record<string, string>;
  text(): Promise<string>;
  json<T = unknown>(): Promise<T>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Rejections from `fetch` are `NetError` carrying `info`. */
export class NetError extends Error {
  readonly info: NetErrorInfo;
  constructor(info: NetErrorInfo) {
    super(info.message);
    this.name = 'NetError';
    this.info = info;
  }
}

/**
 * Raw transport. Rate limiting, retries, caching and per-host policy are
 * implemented by wrappers in core/hn/api (they take a NetAdapter and return one).
 * Non-2xx responses RESOLVE (check `ok`); transport failures REJECT with NetError.
 */
export interface NetAdapter {
  fetch(req: NetRequest): Promise<NetResponse>;
}

// ---------------------------------------------------------------------------
// Platform (everything chrome.* sits behind this)
// ---------------------------------------------------------------------------

export interface PlatformCapabilities {
  offscreen: boolean;
  sidePanel: boolean;
  /** chrome.tabs.createSplit / unsplit (Chrome 155+). */
  nativeSplit: boolean;
  alarms: boolean;
  notifications: boolean;
  /** declarativeNetRequest header rewriting. */
  headerRewrite: boolean;
  /** Built-in Summarizer API available (Chrome desktop with model). */
  builtinAi: boolean;
}

export interface AlarmSpec {
  /** Minutes. Practical floor is 1. */
  periodMinutes?: number;
  delayMinutes?: number;
}

export interface NotificationSpec {
  id: string;
  title: string;
  message: string;
  /** Opened on click. */
  url?: string;
}

/** Cross-context messages: see src/core/messages.ts for the typed catalogue. */
export interface MessageBus {
  /** Request/response to the background (or any listener). */
  request<Res = unknown>(message: unknown): Promise<Res>;
  /** Fire-and-forget broadcast. */
  broadcast(message: unknown): void;
  /** Handler may return a value or promise for `request`; return undefined to ignore. */
  onMessage(
    handler: (message: unknown, sender: { tabId?: number; frameId?: number }) => unknown,
  ): Unsubscribe;
}

export type PermissionRequest = { origins?: string[]; permissions?: string[] };

export interface HeaderRule {
  /** Stable id so rules can be replaced. */
  id: number;
  /** Requests whose initiator is one of these hosts. */
  initiatorDomains: string[];
  /** Destination hosts. */
  requestDomains: string[];
  resourceTypes: Array<'main_frame' | 'sub_frame' | 'image' | 'font' | 'media' | 'xmlhttprequest'>;
  /** Response headers to remove. */
  removeHeaders?: string[];
  /** Response headers to set (name -> value). */
  setHeaders?: Record<string, string>;
  /** Auto-remove after this many ms (session rules); omit = until removed. */
  ttlMs?: number;
  /** Session rules only: restrict to these tabs (the user's HN tab). */
  tabIds?: number[];
}

export interface PlatformAdapter {
  readonly id: 'extension' | 'memory' | (string & {});
  readonly capabilities: PlatformCapabilities;

  /** Absolute URL of a bundled resource or page. */
  getUrl(path: string): string;

  bus: MessageBus;

  alarms: {
    create(name: string, spec: AlarmSpec): Promise<void>;
    clear(name: string): Promise<void>;
    has(name: string): Promise<boolean>;
    /** Register synchronously at service-worker top level. */
    onAlarm(handler: (name: string) => void): Unsubscribe;
  };

  notifications: {
    show(spec: NotificationSpec): Promise<void>;
    clear(id: string): Promise<void>;
    onClick(handler: (id: string) => void): Unsubscribe;
  };

  tabs: {
    open(
      url: string,
      opts?: { background?: boolean; nextToTabId?: number },
    ): Promise<{ tabId: number }>;
    /** Opens `url` beside `tabId` in Chrome native split; false if unsupported/failed. */
    openSplit(url: string, tabId: number): Promise<boolean>;
  };

  sidePanel: {
    /** Must run inside a user-gesture call chain. */
    open(opts: { tabId?: number; path?: string }): Promise<boolean>;
  };

  offscreen: {
    /** Create the single offscreen document if absent. */
    ensure(
      reason: 'DOM_PARSER' | 'WORKERS' | 'AUDIO_PLAYBACK',
      justification: string,
    ): Promise<void>;
    close(): Promise<void>;
    has(): Promise<boolean>;
  };

  permissions: {
    has(req: PermissionRequest): Promise<boolean>;
    /** Must be called from a user gesture. */
    request(req: PermissionRequest): Promise<boolean>;
    remove(req: PermissionRequest): Promise<boolean>;
  };

  /** Dynamic/session header rewrite rules (DNR). Optional per capabilities.headerRewrite. */
  headers: {
    setRules(rules: readonly HeaderRule[]): Promise<void>;
    removeRules(ids: readonly number[]): Promise<void>;
  };
}

// ---------------------------------------------------------------------------
// Dependency bundle handed to every feature
// ---------------------------------------------------------------------------

export interface Services {
  clock: Clock;
  ids: IdGenerator;
  storage: StorageAdapter;
  net: NetAdapter;
  platform: PlatformAdapter;
}
