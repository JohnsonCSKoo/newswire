/**
 * Thin adapter layer isolating all chrome.* and IndexedDB calls for the Options page.
 * Inject `createMemoryOptionsBridge()` in tests or when running outside an extension context.
 */

import { deleteCached } from '@features/offline';
import type { RequestMap, RequestType } from '@core/messages';
import { defaultSettings, migrateSettings } from '@core/settings';
import {
  createIdbStorage,
  createSettingsStore,
  type IdbStorage,
  type StorageAreaLike,
  type StorageChangeListenerLike,
} from '@core/storage';
import type {
  CacheEntry,
  CacheQuery,
  EvictionReport,
  FilterRule,
  ItemId,
  SavedList,
  Secrets,
  Settings,
  StorageReport,
  StorageReportCategory,
  UserNote,
} from '@core/types';
import { DEFAULT_CSP_MODE, type CspMode } from '@features/reader/csp-mode';

export interface GrantedPermissions {
  permissions: string[];
  origins: string[];
}

export interface PermissionRequest {
  permissions?: string[];
  origins?: string[];
}

export interface OptionsBridge {
  getSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  subscribeSettings(cb: (settings: Settings) => void): () => void;

  getSecrets(): Promise<Secrets>;
  saveSecrets(secrets: Secrets): Promise<void>;

  getPermissions(): Promise<GrantedPermissions>;
  hasPermission(req: PermissionRequest): Promise<boolean>;
  requestPermission(req: PermissionRequest): Promise<boolean>;
  removePermission(req: PermissionRequest): Promise<boolean>;

  getCspMode(): Promise<CspMode>;
  setCspMode(mode: CspMode): Promise<{ enabled: string[] }>;

  getCacheReport(budgetBytes?: number): Promise<StorageReport>;
  listCachedEntries(query?: CacheQuery): Promise<{ entries: CacheEntry[]; total: number }>;
  cacheAction(
    action: 'pin' | 'unpin' | 'delete' | 'refresh',
    storyIds: ItemId[],
  ): Promise<{ affected: number }>;
  startFrontPageCache(opts: {
    topN: number;
    includeArticles: boolean;
  }): Promise<{ planId: string; warnings: string[] }>;
  pruneCache(
    budgetBytes: number,
    highWatermark: number,
    lowWatermark: number,
  ): Promise<EvictionReport>;

  listFilters(): Promise<FilterRule[]>;
  saveFilter(rule: FilterRule): Promise<void>;
  deleteFilter(id: string): Promise<void>;

  listSavedLists(): Promise<SavedList[]>;
  deleteSavedList(id: string): Promise<void>;

  listUserNotes(): Promise<UserNote[]>;
  deleteUserNote(user: string): Promise<void>;

  openPreviewTab(): Promise<void>;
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

function hasChromeRuntime(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function';
}

function hasChromeStorage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage?.sync?.get === 'function' &&
    typeof chrome.storage?.local?.get === 'function'
  );
}

function hasChromePermissions(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.permissions?.getAll === 'function';
}

async function sendRuntimeMessage<T extends RequestType>(
  type: T,
  payload: RequestMap[T]['req'],
): Promise<RequestMap[T]['res'] | null> {
  if (!hasChromeRuntime()) return null;
  try {
    const response = (await chrome.runtime.sendMessage({ type, ...payload })) as
      RequestMap[T]['res'] | { __error?: { message: string } } | undefined;
    if (!response || (typeof response === 'object' && '__error' in response && response.__error)) {
      return null;
    }
    return response as RequestMap[T]['res'];
  } catch {
    return null;
  }
}

function buildReportFromUsage(
  usage: {
    totalBytes: number;
    byCategory: Record<string, number>;
    counts?: Record<string, number>;
    quotaBytes?: number;
  },
  budgetBytes: number,
): StorageReport {
  const totalBytes = usage.totalBytes;
  const categories: StorageReportCategory[] = Object.entries(usage.byCategory).map(
    ([id, bytes]) => ({
      id,
      label: CATEGORY_LABELS[id] ?? id,
      bytes,
      count: usage.counts?.[id] ?? 0,
      fraction: totalBytes > 0 ? bytes / totalBytes : 0,
    }),
  );
  const budgetFraction = budgetBytes > 0 ? totalBytes / budgetBytes : 0;
  const level = budgetFraction >= 0.9 ? 'critical' : budgetFraction >= 0.75 ? 'warn' : 'ok';
  return {
    totalBytes,
    categories,
    quotaBytes: usage.quotaBytes,
    budgetBytes,
    budgetFraction,
    level,
    largest: [],
    generatedAt: Date.now(),
  };
}

function filterAndSortEntries(
  entries: CacheEntry[],
  query?: CacheQuery,
): { entries: CacheEntry[]; total: number } {
  let list = [...entries];
  const f = query?.filter;
  if (f) {
    if (f.pinned !== undefined) list = list.filter((e) => e.pinned === f.pinned);
    if (f.saved !== undefined) list = list.filter((e) => e.saved === f.saved);
    if (f.hasArticle !== undefined) list = list.filter((e) => e.article.cached === f.hasArticle);
    if (f.hasThread !== undefined) list = list.filter((e) => e.thread.cached === f.hasThread);
    if (f.evicted !== undefined) {
      list = list.filter((e) => Boolean(e.thread.evicted || e.article.evicted) === f.evicted);
    }
    if (f.text && f.text.trim() !== '') {
      const needle = f.text.trim().toLowerCase();
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          (e.domain?.toLowerCase().includes(needle) ?? false) ||
          (e.by?.toLowerCase().includes(needle) ?? false),
      );
    }
  }
  const sort = query?.sort ?? 'lastAccessed';
  const dir = query?.direction === 'asc' ? 1 : -1;
  list.sort((a, b) => {
    switch (sort) {
      case 'size':
        return (a.totalBytes - b.totalBytes) * dir;
      case 'fetched':
        return (a.lastFetchedAt - b.lastFetchedAt) * dir;
      case 'time':
        return (a.time - b.time) * dir;
      case 'title':
        return a.title.localeCompare(b.title) * dir;
      case 'lastAccessed':
      default:
        return (a.lastAccessedAt - b.lastAccessedAt) * dir;
    }
  });
  const total = list.length;
  const offset = query?.offset ?? 0;
  const limit = query?.limit ?? list.length;
  return { entries: list.slice(offset, offset + limit), total };
}

export interface MemoryBridgeOptions {
  settings?: Settings;
  secrets?: Secrets;
  permissions?: GrantedPermissions;
  cspMode?: CspMode;
  cacheReport?: StorageReport;
  cacheEntries?: CacheEntry[];
  filters?: FilterRule[];
  savedLists?: SavedList[];
  userNotes?: UserNote[];
}

/**
 * Pure in-memory OptionsBridge for unit tests and non-extension fallback.
 */
export function createMemoryOptionsBridge(initial: MemoryBridgeOptions = {}): OptionsBridge {
  let settings: Settings = structuredClone(initial.settings ?? defaultSettings(Date.now()));
  let secrets: Secrets = structuredClone(initial.secrets ?? { apiKeys: {} });
  const permSet = new Set<string>(initial.permissions?.permissions ?? []);
  const originSet = new Set<string>(initial.permissions?.origins ?? []);
  let cspMode: CspMode = initial.cspMode ?? DEFAULT_CSP_MODE;
  let cacheEntries: CacheEntry[] = structuredClone(initial.cacheEntries ?? []);
  let cacheReport: StorageReport | null = initial.cacheReport
    ? structuredClone(initial.cacheReport)
    : null;
  let filters: FilterRule[] = structuredClone(initial.filters ?? []);
  let savedLists: SavedList[] = structuredClone(initial.savedLists ?? []);
  let userNotes: UserNote[] = structuredClone(initial.userNotes ?? []);
  const subs = new Set<(s: Settings) => void>();

  return {
    async getSettings() {
      return structuredClone(settings);
    },
    async saveSettings(next) {
      settings = structuredClone(next);
      for (const cb of [...subs]) cb(structuredClone(settings));
    },
    subscribeSettings(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },

    async getSecrets() {
      return structuredClone(secrets);
    },
    async saveSecrets(next) {
      secrets = structuredClone(next);
    },

    async getPermissions() {
      return { permissions: [...permSet], origins: [...originSet] };
    },
    async hasPermission(req) {
      const pOk = (req.permissions ?? []).every((p) => permSet.has(p));
      const oOk = (req.origins ?? []).every((o) => originSet.has(o));
      return pOk && oOk;
    },
    async requestPermission(req) {
      for (const p of req.permissions ?? []) permSet.add(p);
      for (const o of req.origins ?? []) originSet.add(o);
      return true;
    },
    async removePermission(req) {
      for (const p of req.permissions ?? []) permSet.delete(p);
      for (const o of req.origins ?? []) originSet.delete(o);
      return true;
    },

    async getCspMode() {
      return cspMode;
    },
    async setCspMode(mode) {
      cspMode = mode;
      const enabled = mode === 'off' ? [] : mode === 'media' ? ['hn_csp'] : ['hn_csp_frames'];
      return { enabled };
    },

    async getCacheReport(budgetBytes = 500 * 1024 * 1024) {
      if (cacheReport) return structuredClone(cacheReport);
      const threadBytes = cacheEntries.reduce((sum, e) => sum + e.thread.bytes, 0);
      const articleBytes = cacheEntries.reduce((sum, e) => sum + e.article.bytes, 0);
      return buildReportFromUsage(
        {
          totalBytes: threadBytes + articleBytes,
          byCategory: {
            stories: cacheEntries.length * 512,
            threads: threadBytes,
            articles: articleBytes,
            assets: 0,
            summaries: 0,
            index: 0,
          },
          counts: {
            stories: cacheEntries.length,
            threads: cacheEntries.filter((e) => e.thread.cached).length,
            articles: cacheEntries.filter((e) => e.article.cached).length,
            assets: 0,
            summaries: 0,
            index: 0,
          },
        },
        budgetBytes,
      );
    },
    async listCachedEntries(query) {
      return filterAndSortEntries(structuredClone(cacheEntries), query);
    },
    async cacheAction(action, storyIds) {
      const ids = new Set(storyIds);
      let affected = 0;
      if (action === 'delete') {
        const before = cacheEntries.length;
        cacheEntries = cacheEntries.filter((e) => !ids.has(e.storyId));
        affected = before - cacheEntries.length;
      } else {
        for (const entry of cacheEntries) {
          if (!ids.has(entry.storyId)) continue;
          if (action === 'pin') entry.pinned = true;
          if (action === 'unpin') entry.pinned = false;
          if (action === 'refresh') {
            entry.lastFetchedAt = Date.now();
            entry.thread.evicted = false;
            entry.article.evicted = false;
          }
          affected++;
        }
      }
      return { affected };
    },
    async startFrontPageCache() {
      return { planId: `plan-${Date.now()}`, warnings: [] };
    },
    async pruneCache() {
      const before = cacheEntries.length;
      let freedBytes = 0;
      const kept: CacheEntry[] = [];
      for (const entry of cacheEntries) {
        if (entry.pinned || entry.saved || entry.starred) {
          kept.push(entry);
        } else {
          freedBytes += entry.totalBytes;
        }
      }
      cacheEntries = kept;
      if (cacheReport) {
        cacheReport = {
          ...cacheReport,
          totalBytes: Math.max(0, cacheReport.totalBytes - freedBytes),
        };
      }
      return {
        freedBytes,
        evicted: { assets: 0, articles: before - kept.length, threads: before - kept.length },
      };
    },

    async listFilters() {
      return structuredClone(filters);
    },
    async saveFilter(rule) {
      const idx = filters.findIndex((f) => f.id === rule.id);
      if (idx >= 0) filters[idx] = structuredClone(rule);
      else filters.push(structuredClone(rule));
    },
    async deleteFilter(id) {
      filters = filters.filter((f) => f.id !== id);
    },

    async listSavedLists() {
      return structuredClone(savedLists);
    },
    async deleteSavedList(id) {
      savedLists = savedLists.filter((l) => l.id !== id);
    },

    async listUserNotes() {
      return structuredClone(userNotes);
    },
    async deleteUserNote(user) {
      userNotes = userNotes.filter((n) => n.user !== user);
    },

    async openPreviewTab() {
      // No-op in memory mode
    },
  };
}

/**
 * Browser-backed OptionsBridge connecting to chrome.storage, chrome.permissions,
 * chrome.runtime.sendMessage, and IndexedDB (`createIdbStorage`), with graceful
 * fallback to in-memory storage when APIs are absent.
 */
export function createBrowserOptionsBridge(): OptionsBridge {
  const fallback = createMemoryOptionsBridge();

  const settingsStore = hasChromeStorage()
    ? createSettingsStore({
        sync: chrome.storage.sync as unknown as StorageAreaLike,
        local: chrome.storage.local as unknown as StorageAreaLike,
        onChanged: chrome.storage.onChanged as unknown as StorageChangeListenerLike,
      })
    : null;

  let idbPromise: Promise<IdbStorage | null> | null = null;
  function getIdb(): Promise<IdbStorage | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (!idbPromise) {
      idbPromise = createIdbStorage({ settings: settingsStore ?? undefined }).catch(() => null);
    }
    return idbPromise;
  }

  return {
    async getSettings() {
      if (!settingsStore) return fallback.getSettings();
      const raw = await settingsStore.get();
      if (!raw) return defaultSettings(Date.now());
      return migrateSettings(raw, Date.now()).settings;
    },
    async saveSettings(next) {
      if (!settingsStore) return fallback.saveSettings(next);
      await settingsStore.set(next);
    },
    subscribeSettings(cb) {
      if (!settingsStore) return fallback.subscribeSettings(cb);
      return settingsStore.subscribe((next) => {
        cb(migrateSettings(next, Date.now()).settings);
      });
    },

    async getSecrets() {
      if (!settingsStore) return fallback.getSecrets();
      return settingsStore.getSecrets();
    },
    async saveSecrets(next) {
      if (!settingsStore) return fallback.saveSecrets(next);
      await settingsStore.setSecrets(next);
    },

    async getPermissions() {
      if (!hasChromePermissions()) return fallback.getPermissions();
      const all = await chrome.permissions.getAll();
      return {
        permissions: [...(all.permissions ?? [])],
        origins: [...(all.origins ?? [])],
      };
    },
    async hasPermission(req) {
      if (!hasChromePermissions()) return fallback.hasPermission(req);
      return Boolean(
        await chrome.permissions.contains(req as unknown as chrome.permissions.Permissions),
      );
    },
    async requestPermission(req) {
      if (!hasChromePermissions()) return fallback.requestPermission(req);
      return Boolean(
        await chrome.permissions.request(req as unknown as chrome.permissions.Permissions),
      );
    },
    async removePermission(req) {
      if (!hasChromePermissions()) return fallback.removePermission(req);
      return Boolean(
        await chrome.permissions.remove(req as unknown as chrome.permissions.Permissions),
      );
    },

    async getCspMode() {
      if (
        typeof chrome !== 'undefined' &&
        typeof chrome.declarativeNetRequest?.getEnabledRulesets === 'function'
      ) {
        try {
          const enabled = await chrome.declarativeNetRequest.getEnabledRulesets();
          if (enabled.includes('hn_csp_frames')) return 'media+frames';
          if (enabled.includes('hn_csp')) return 'media';
          return 'off';
        } catch {
          return DEFAULT_CSP_MODE;
        }
      }
      return fallback.getCspMode();
    },
    async setCspMode(mode) {
      const res = await sendRuntimeMessage('headers.csp-mode', { mode });
      if (res) return res;
      return fallback.setCspMode(mode);
    },

    async getCacheReport(budgetBytes = 500 * 1024 * 1024) {
      const remote = await sendRuntimeMessage('storage.report', { budgetBytes });
      if (remote) return remote;
      const idb = await getIdb();
      if (!idb) return fallback.getCacheReport(budgetBytes);
      const usage = await idb.usage();
      return buildReportFromUsage(usage, budgetBytes);
    },
    async listCachedEntries(query) {
      const remote = await sendRuntimeMessage('cache.list', { query });
      if (remote) return remote;
      const idb = await getIdb();
      if (!idb) return fallback.listCachedEntries(query);
      const [stories, readStates, threadMetas, articleMetas] = await Promise.all([
        idb.stories.all(),
        idb.readState.all(),
        idb.threads.listMeta(),
        idb.articles.listMeta(),
      ]);
      const rsById = new Map(readStates.map((r) => [r.storyId, r]));
      const threadById = new Map(threadMetas.map((t) => [t.storyId, t]));
      const articleByStoryId = new Map<number, (typeof articleMetas)[number]>();
      for (const a of articleMetas) {
        for (const sid of a.storyIds) articleByStoryId.set(sid, a);
      }
      const entries: CacheEntry[] = stories.map((s) => {
        const rs = rsById.get(s.story.id);
        const tm = threadById.get(s.story.id);
        const am = articleByStoryId.get(s.story.id);
        return {
          storyId: s.story.id,
          title: s.story.title,
          domain: s.domain ?? s.story.domain,
          url: s.story.url,
          by: s.story.by,
          time: s.story.time,
          score: s.story.score,
          descendants: s.story.descendants,
          thread: {
            cached: Boolean(tm && !tm.evicted),
            bytes: tm?.sizeBytes ?? 0,
            evicted: tm?.evicted,
          },
          article: {
            cached: Boolean(am && !am.evicted),
            bytes: am?.sizeBytes ?? 0,
            fetchedAt: am?.fetchedAt,
            evicted: am?.evicted,
          },
          totalBytes: s.sizeBytes + (tm?.sizeBytes ?? 0) + (am?.sizeBytes ?? 0),
          pinned: Boolean(rs?.pinned),
          saved: Boolean(rs?.saved),
          starred: Boolean(rs?.starred),
          lastAccessedAt: s.lastAccessedAt,
          lastFetchedAt: s.lastFetchedAt,
        };
      });
      // Saved or visited stories have a row too; only list what can be read offline (or was).
      const cached = entries.filter(
        (e) => e.thread.cached || e.article.cached || e.thread.evicted || e.article.evicted,
      );
      return filterAndSortEntries(cached, query);
    },
    async cacheAction(action, storyIds) {
      const remote = await sendRuntimeMessage('cache.action', { action, storyIds });
      if (remote) return remote;
      const idb = await getIdb();
      if (!idb) return fallback.cacheAction(action, storyIds);
      let affected = 0;
      for (const storyId of storyIds) {
        if (action === 'pin' || action === 'unpin') {
          const existing = await idb.readState.get(storyId);
          await idb.readState.put({
            storyId,
            read: existing?.read ?? false,
            ...existing,
            pinned: action === 'pin',
            updatedAt: Date.now(),
          });
          affected++;
        } else if (action === 'delete') {
          await deleteCached(idb, storyId);
          affected++;
        }
      }
      return { affected };
    },
    async startFrontPageCache(opts) {
      const remote = await sendRuntimeMessage('cache.plan.start', {
        plan: {
          kind: 'feed',
          feed: { kind: 'top' },
          topN: opts.topN,
          threads: true,
          articles: opts.includeArticles,
          priority: 'interactive',
          label: `Front page (${opts.topN})`,
        },
      });
      if (remote) return remote;
      const enqueued = await sendRuntimeMessage('job.enqueue', {
        payload: {
          type: 'fetch-feed',
          feed: { kind: 'top' },
          persist: true,
          limit: opts.topN,
          threads: true,
          article: opts.includeArticles,
        },
        priority: 'interactive',
      });
      if (enqueued) return { planId: enqueued.jobId, warnings: [] };
      return fallback.startFrontPageCache(opts);
    },
    async pruneCache(budgetBytes, highWatermark, lowWatermark) {
      const idb = await getIdb();
      if (!idb) return fallback.pruneCache(budgetBytes, highWatermark, lowWatermark);
      return idb.evict({ budgetBytes, highWatermark, lowWatermark });
    },

    async listFilters() {
      const idb = await getIdb();
      if (!idb) return fallback.listFilters();
      return idb.filters.all();
    },
    async saveFilter(rule) {
      const idb = await getIdb();
      if (!idb) return fallback.saveFilter(rule);
      await idb.filters.put(rule);
    },
    async deleteFilter(id) {
      const idb = await getIdb();
      if (!idb) return fallback.deleteFilter(id);
      await idb.filters.delete(id);
    },

    async listSavedLists() {
      const idb = await getIdb();
      if (!idb) return fallback.listSavedLists();
      return idb.lists.all();
    },
    async deleteSavedList(id) {
      const idb = await getIdb();
      if (!idb) return fallback.deleteSavedList(id);
      await idb.lists.delete(id);
    },

    async listUserNotes() {
      const idb = await getIdb();
      if (!idb) return fallback.listUserNotes();
      return idb.userNotes.all();
    },
    async deleteUserNote(user) {
      const idb = await getIdb();
      if (!idb) return fallback.deleteUserNote(user);
      await idb.userNotes.delete(user);
    },

    async openPreviewTab() {
      if (typeof chrome !== 'undefined' && typeof chrome.tabs?.create === 'function') {
        await chrome.tabs.create({ url: 'https://news.ycombinator.com/' });
      } else if (typeof window !== 'undefined') {
        window.open('https://news.ycombinator.com/', '_blank', 'noopener,noreferrer');
      }
    },
  };
}
