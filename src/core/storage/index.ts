/**
 * IndexedDB implementation of StorageAdapter (via `idb`).
 *
 * Public entry point: `createIdbStorage(opts)` (also aliased as `openStorage`).
 * All `chrome.*` settings persistence is injected via `opts.settings` so this
 * module stays pure and testable in Node with `fake-indexeddb`.
 */
import {
  isPartsMarker,
  packSettings,
  readSyncSettings,
  unpackSettings,
} from '../settings/sync-item';
import type { IDBPDatabase } from 'idb';
import type {
  Clock,
  IdGenerator,
  SettingsStore,
  StorageAdapter,
  Store,
  Unsubscribe,
} from '../adapters';
import type {
  BackupChunk,
  EvictionPolicy,
  EvictionReport,
  FilterRule,
  SavedList,
  SavedQuery,
  Secrets,
  Settings,
  StorageUsage,
  UserNote,
  Username,
} from '../types';
import { IdbBlobStore } from './blobs';
import { IdbArticleStore, IdbThreadStore } from './body-stores';
import { DEFAULT_GZIP_OVER } from './codec';
import { createCtx } from './ctx';
import type { StorageHooks } from './ctx';
import { openDatabase } from './db';
import { IdbJobStore } from './jobs';
import { IdbKeyValueStore } from './kv';
import { IdbReadStateStore, IdbRecordStore, IdbStoryStore, IdbSummaryStore } from './record-stores';
import { CATEGORIES, DEFAULT_DB_NAME, S, STAT_KEYS } from './schema';
import type { Migration, StatKey } from './schema';

export { StorageQuotaError, StorageVersionError, isQuotaError, openDatabase } from './db';
export type { OpenDatabaseOptions } from './db';
export { CATEGORIES, DEFAULT_DB_NAME, MIGRATIONS, S, STAT_KEYS, latestVersion } from './schema';
export type { Migration, StatKey, StoreName } from './schema';
export { approxSize, gzip, gunzip, gzipSupported, isGzip, packJson, unpackJson } from './codec';
export type { PackOptions, PackedBody } from './codec';
export {
  stripComment,
  stripStoredStory,
  stripStoredThread,
  stripStory,
  stripThread,
} from './sanitize';
export { INDEX_PREFIX, IdbKeyValueStore } from './kv';
export { IdbBlobStore } from './blobs';
export { IdbArticleStore, IdbThreadStore } from './body-stores';
export { IdbJobStore, MAX_BACKOFF_MS, backoffMs } from './jobs';
export { IdbReadStateStore, IdbRecordStore, IdbStoryStore, IdbSummaryStore } from './record-stores';
export type { StorageHooks } from './ctx';

const DEFAULT_TOUCH_MS = 60_000;

const defaultClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    }),
};

function createDefaultIds(clock: Clock): IdGenerator {
  let seq = 0;
  return {
    next: () => {
      seq += 1;
      const rand = Math.random().toString(36).slice(2, 8);
      return `${clock.now().toString(36)}-${seq.toString(36)}-${rand}`;
    },
  };
}

/** Minimal in-memory SettingsStore used when no chrome.storage adapter is injected. */
export function createMemorySettingsStore(): SettingsStore {
  let current: Settings | undefined;
  let secrets: Secrets = { apiKeys: {} };
  const subs = new Set<(s: Settings) => void>();
  return {
    async get() {
      return current ? structuredClone(current) : undefined;
    },
    async set(settings: Settings) {
      current = structuredClone(settings);
      for (const cb of [...subs]) cb(structuredClone(settings));
    },
    subscribe(cb: (s: Settings) => void): Unsubscribe {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async getSecrets() {
      return structuredClone(secrets);
    },
    async setSecrets(next: Secrets) {
      secrets = structuredClone(next);
    },
  };
}

/** Minimal structural interface matching chrome.storage.StorageArea (sync / local). */
export interface StorageAreaLike {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface StorageChangeListenerLike {
  addListener(
    cb: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void,
  ): void;
  removeListener(
    cb: (changes: Record<string, { newValue?: unknown }>, areaName: string) => void,
  ): void;
}

/**
 * SettingsStore backed by injected chrome.storage.sync (settings) and
 * chrome.storage.local (secrets). Entrypoints pass `chrome.storage.sync`,
 * `chrome.storage.local`, and `chrome.storage.onChanged`.
 */
export function createSettingsStore(opts: {
  sync: StorageAreaLike;
  local: StorageAreaLike;
  onChanged?: StorageChangeListenerLike;
  settingsKey?: string;
  secretsKey?: string;
}): SettingsStore {
  const settingsKey = opts.settingsKey ?? 'newswire.settings';
  const secretsKey = opts.secretsKey ?? 'newswire.secrets';
  const subs = new Set<(s: Settings) => void>();

  return {
    async get() {
      const val = (await readSyncSettings(opts.sync, settingsKey)) as Settings | undefined;
      return val ? structuredClone(val) : undefined;
    },
    async set(settings: Settings) {
      const copy = structuredClone(settings);
      await opts.sync.set(packSettings(copy, Date.now(), settingsKey));
      for (const cb of [...subs]) cb(structuredClone(copy));
    },
    subscribe(cb: (s: Settings) => void): Unsubscribe {
      subs.add(cb);
      let listener:
        ((changes: Record<string, { newValue?: unknown }>, areaName: string) => void) | undefined;
      if (opts.onChanged) {
        listener = (changes, areaName) => {
          if (areaName !== 'sync') return;
          const next = changes[settingsKey]?.newValue;
          if (!next) return;
          if (!isPartsMarker(next)) return cb(structuredClone(next as Settings));
          void unpackSettings(next, opts.sync, settingsKey)
            .then((raw) => cb(structuredClone(raw as Settings)))
            .catch(() => undefined);
        };
        opts.onChanged.addListener(listener);
      }
      return () => {
        subs.delete(cb);
        if (listener && opts.onChanged) opts.onChanged.removeListener(listener);
      };
    },
    async getSecrets() {
      const res = await opts.local.get(secretsKey);
      const val = res[secretsKey] as Secrets | undefined;
      return val ? structuredClone(val) : { apiKeys: {} };
    },
    async setSecrets(secrets: Secrets) {
      await opts.local.set({ [secretsKey]: structuredClone(secrets) });
    },
  };
}

export interface IdbStorageOptions {
  /** IndexedDB database name. Default: 'newswire'. */
  name?: string;
  clock?: Clock;
  ids?: IdGenerator;
  /** Injected settings store; defaults to an in-memory SettingsStore. */
  settings?: SettingsStore;
  /** Debounce window for LRU lastAccessedAt writes (ms). Default: 60_000. */
  touchMs?: number;
  /** Compress thread/article bodies at or above this byte size. Default: 32 KiB. */
  gzipOverBytes?: number;
  /** Optional BroadcastChannel name for cross-context job wakeups. */
  jobChannelName?: string;
  /** Custom migrations (tests). */
  migrations?: readonly Migration[];
  /** Test seam for injecting write failures (e.g. QuotaExceededError). */
  hooks?: StorageHooks;
  /** Policy used for emergency eviction if IndexedDB throws QuotaExceededError. */
  emergencyEvictionPolicy?: EvictionPolicy;
  onBlocked?: () => void;
  onVersionChange?: () => void;
}

export class IdbStorage implements StorageAdapter {
  readonly kind = 'indexeddb' as const;
  readonly settings: SettingsStore;
  readonly meta: IdbKeyValueStore;
  readonly stories: IdbStoryStore;
  readonly threads: IdbThreadStore;
  readonly articles: IdbArticleStore;
  readonly summaries: IdbSummaryStore;
  readonly readState: IdbReadStateStore;
  readonly jobs: IdbJobStore;
  readonly blobs: IdbBlobStore;
  readonly filters: IdbRecordStore<FilterRule, string>;
  readonly userNotes: IdbRecordStore<UserNote, Username>;
  readonly lists: IdbRecordStore<SavedList, string>;
  readonly savedQueries: IdbRecordStore<SavedQuery, string>;

  constructor(
    private db: IDBPDatabase<unknown>,
    private clock: Clock,
    ids: IdGenerator,
    opts: IdbStorageOptions = {},
  ) {
    const ctx = createCtx({
      db,
      clock,
      ids,
      touchMs: opts.touchMs ?? DEFAULT_TOUCH_MS,
      gzipOverBytes: opts.gzipOverBytes ?? DEFAULT_GZIP_OVER,
      hooks: opts.hooks,
    });
    this.settings = opts.settings ?? createMemorySettingsStore();
    this.meta = new IdbKeyValueStore(ctx);
    this.stories = new IdbStoryStore(ctx);
    this.threads = new IdbThreadStore(ctx);
    this.articles = new IdbArticleStore(ctx);
    this.summaries = new IdbSummaryStore(ctx);
    this.readState = new IdbReadStateStore(ctx);
    this.jobs = new IdbJobStore(ctx, { channelName: opts.jobChannelName });
    this.blobs = new IdbBlobStore(ctx);
    this.filters = new IdbRecordStore<FilterRule, string>(ctx, S.filters, 'filters', (r) => r.id);
    this.userNotes = new IdbRecordStore<UserNote, Username>(
      ctx,
      S.userNotes,
      'userNotes',
      (n) => n.user,
    );
    this.lists = new IdbRecordStore<SavedList, string>(ctx, S.lists, 'lists', (l) => l.id);
    this.savedQueries = new IdbRecordStore<SavedQuery, string>(
      ctx,
      S.savedQueries,
      'savedQueries',
      (q) => q.id,
    );

    ctx.onQuota = async () => {
      const current = await this.usage();
      const policy = opts.emergencyEvictionPolicy ?? {
        highWatermark: 0,
        lowWatermark: 0.5,
        budgetBytes: Math.max(1, current.totalBytes),
      };
      await this.evict(policy);
    };
  }

  async usage(): Promise<StorageUsage> {
    const rows = (await this.db.getAll(S.stats)) as Array<{
      key: StatKey;
      bytes: number;
      count: number;
    }>;
    const byCategory: Record<string, number> = {};
    const counts: Record<string, number> = {};
    for (const cat of CATEGORIES) {
      byCategory[cat] = 0;
      counts[cat] = 0;
    }
    for (const r of rows) {
      const cat = STAT_KEYS[r.key];
      if (!cat) continue;
      byCategory[cat] = (byCategory[cat] ?? 0) + r.bytes;
      counts[cat] = (counts[cat] ?? 0) + r.count;
    }
    const totalBytes = Object.values(byCategory).reduce((a, b) => a + b, 0);
    let quotaBytes: number | undefined;
    if (typeof navigator !== 'undefined' && typeof navigator.storage?.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number') quotaBytes = est.quota;
      } catch {
        /* estimate() unsupported in this context */
      }
    }
    return {
      totalBytes,
      byCategory,
      counts,
      ...(quotaBytes !== undefined ? { quotaBytes } : {}),
    };
  }

  /**
   * LRU eviction with pinning protection:
   *  1. Unpinned blobs not referenced by saved articles
   *  2. Unsaved article bodies (replaced with `evicted: true` tombstones)
   *  3. Unsaved thread bodies (replaced with `evicted: true` tombstones)
   * Never evicts story metadata, summaries, readState, or anything saved/pinned/starred/listed.
   */
  async evict(policy: EvictionPolicy): Promise<EvictionReport> {
    const report: EvictionReport = {
      freedBytes: 0,
      evicted: { assets: 0, articles: 0, threads: 0 },
    };
    let used = (await this.usage()).totalBytes;
    if (used <= policy.highWatermark * policy.budgetBytes) return report;
    const target = policy.lowWatermark * policy.budgetBytes;

    const [allReadState, allLists, allArticleMeta] = await Promise.all([
      this.readState.all(),
      this.lists.all(),
      this.articles.listMeta(),
    ]);
    const savedStories = new Set<number>([
      ...allReadState.filter((r) => r.saved || r.pinned || r.starred).map((r) => r.storyId),
      ...allLists.flatMap((l) => l.storyIds),
    ]);
    const protectedArticleKeys = allArticleMeta
      .filter((a) => !a.evicted && a.storyIds.some((id) => savedStories.has(id)))
      .map((a) => a.key);
    const protectedAssets = await this.articles.assetKeys(protectedArticleKeys);

    // 1. Blobs (LRU)
    const blobRows = await this.blobs.listLru();
    for (const row of blobRows) {
      if (used <= target) return report;
      if (row.pinned || protectedAssets.has(row.key)) continue;
      await this.blobs.delete(row.key);
      used = Math.max(0, used - row.bytes);
      report.freedBytes += row.bytes;
      report.evicted.assets++;
    }

    // 2. Article bodies (LRU)
    const evictableArticles = allArticleMeta
      .filter((a) => !a.evicted && !a.storyIds.some((id) => savedStories.has(id)))
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    for (const a of evictableArticles) {
      if (used <= target) return report;
      const freed = await this.articles.tombstone(a.key);
      used = Math.max(0, used - freed);
      report.freedBytes += freed;
      report.evicted.articles++;
    }

    // 3. Thread bodies (LRU)
    const threadMetas = (await this.threads.listMeta())
      .filter((t) => !t.evicted && !savedStories.has(t.storyId))
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    for (const t of threadMetas) {
      if (used <= target) return report;
      const freed = await this.threads.tombstone(t.storyId);
      used = Math.max(0, used - freed);
      report.freedBytes += freed;
      report.evicted.threads++;
    }

    return report;
  }

  private exportableStores(): Array<[string, Store<unknown, never>]> {
    return [
      ['stories', this.stories as never],
      ['threads', this.threads as never],
      ['articles', this.articles as never],
      ['summaries', this.summaries as never],
      ['readState', this.readState as never],
      ['filters', this.filters as never],
      ['userNotes', this.userNotes as never],
      ['lists', this.lists as never],
      ['savedQueries', this.savedQueries as never],
    ];
  }

  async *exportAll(): AsyncIterable<BackupChunk> {
    const exportedAt = this.clock.now();
    for (const [store, s] of this.exportableStores()) {
      yield {
        format: 'newswire.backup',
        version: 1,
        store,
        exportedAt,
        records: await s.all(),
      };
    }
  }

  async importChunk(chunk: BackupChunk): Promise<{ imported: number; skipped: number }> {
    if (chunk.format !== 'newswire.backup' || chunk.version !== 1) {
      return { imported: 0, skipped: chunk.records.length };
    }
    const target = this.exportableStores().find(([name]) => name === chunk.store)?.[1];
    if (!target) {
      return { imported: 0, skipped: chunk.records.length };
    }
    await target.putMany(chunk.records as never[]);
    return { imported: chunk.records.length, skipped: 0 };
  }

  async close(): Promise<void> {
    this.jobs.close();
    this.db.close();
  }
}

/** Open (and migrate) the IndexedDB StorageAdapter. */
export async function createIdbStorage(opts: IdbStorageOptions = {}): Promise<IdbStorage> {
  const clock = opts.clock ?? defaultClock;
  const ids = opts.ids ?? createDefaultIds(clock);
  const db = await openDatabase({
    name: opts.name ?? DEFAULT_DB_NAME,
    migrations: opts.migrations,
    onBlocked: opts.onBlocked,
    onVersionChange: opts.onVersionChange,
  });
  return new IdbStorage(db, clock, ids, opts);
}

/** Alias matching `src/core/storage/README.md`. */
export const openStorage = createIdbStorage;
