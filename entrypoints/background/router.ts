/**
 * Background Service Worker message router, DNR frame-unlock manager,
 * offscreen document coordinator, and alarm/settings sync.
 *
 * Separated from `index.ts` so it can be unit-tested with mocked `chrome` globals.
 */

import type { EventOf, RequestMap, RequestType } from '@core/messages';
import {
  defaultSettings,
  migrateSettings,
  readSyncSettings,
  resolveSettings,
  SETTINGS_SYNC_KEY,
  unpackSettings,
} from '@core/settings';
import { isPublicHttpUrl } from '@core/net-guard';
import { createIdbStorage, type IdbStorage } from '@core/storage';
import type {
  CachePlan,
  ItemId,
  OfflineSettings,
  ReadState,
  Secrets,
  Settings,
  Story,
} from '@core/types';
import { NOTIFY_ALARM_NAME, notifyPeriodMinutes, syncNotifyAlarm } from '@features/notify';
import { buildFrameUnlockRule } from '@features/reader';
import { setCspMode, type CspMode } from '@features/reader/csp-mode';
import {
  OFFLINE_REFRESH_ALARM_NAME,
  OFFSCREEN_DOCUMENT_PATH,
  SIDEPANEL_TARGET_KEY,
  createChromePlatformAdapter,
  headerRuleToDnrRule,
  isHostCall,
  isOffscreenEnvelope,
  toErrorResponse,
  type HostCall,
  type OffscreenEnvelope,
  type SidePanelTarget,
} from '../shared/chrome-adapters';

export const SETTINGS_STORAGE_KEY = SETTINGS_SYNC_KEY;
const SECRETS_STORAGE_KEY = 'newswire.secrets';
const NOTIFICATION_URL_PREFIX = 'newswire.notification-url:';
export const ARTICLE_ORIGINS = ['https://*/*', 'http://*/*'];
export const FRAME_UNLOCK_TTL_MS = 5 * 60 * 1000;
export const FRAME_UNLOCK_ALARM_PREFIX = 'newswire:frame-unlock:';

const OFFSCREEN_FORWARDED_TYPES: ReadonlySet<RequestType> = new Set<RequestType>([
  'job.enqueue',
  'job.status',
  'job.pump',
  'article.preflight',
  'summary.get',
  'feed.prefetch',
  'cache.plan.start',
  'cache.plan.status',
  'cache.plan.control',
  'cache.list',
  'cache.action',
  'cache.status',
  'storage.report',
  'search.query',
  'search.rebuild',
]);

export interface BackgroundRouter {
  /** Handle a runtime message. Returns `true` if responding asynchronously, `false` if ignored. */
  handleMessage(
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean;
  /** Clean up any DNR frame-unlock rules bound to a closed tab. */
  handleTabRemoved(tabId: number): Promise<void>;
  /** Handle a fired Chrome alarm. */
  handleAlarm(alarm: chrome.alarms.Alarm): Promise<void>;
  /** Sync periodic alarms from current settings. */
  syncAlarms(settings?: Settings): Promise<void>;
  /** Handle chrome.storage.onChanged events. */
  handleStorageChanged(
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): Promise<void>;
  /** Open the page behind a clicked notification. */
  handleNotificationClicked(id: string): Promise<void>;
  /** Ensure the single offscreen document exists. */
  ensureOffscreen(): Promise<void>;
}

export interface BackgroundRouterOptions {
  now?: () => number;
  offscreenPath?: string;
  /** Opens the shared IndexedDB (tests inject their own). */
  openStorage?: () => Promise<IdbStorage>;
}

/** The next time the local clock reads `hour`:00. */
export function nextHour(hour: number, nowMs: number): number {
  const at = new Date(nowMs);
  at.setHours(hour, 0, 0, 0);
  if (at.getTime() <= nowMs) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/** What a scheduled run downloads, on top of refreshing what is already cached. */
export function scheduledPlans(offline: OfflineSettings): CachePlan[] {
  const base = {
    threads: true,
    articles: offline.cacheArticles,
    priority: 'background',
  } as const;
  if (offline.autoCacheRule === 'saved-only') {
    return [{ ...base, kind: 'saved', sinceDays: 0, include: ['saved', 'pinned'] }];
  }
  if (offline.autoCacheRule === 'top-n') {
    return offline.cacheFeeds.map((kind) => ({
      ...base,
      kind: 'feed',
      feed: { kind },
      topN: offline.autoCacheTopN,
    }));
  }
  return [];
}

interface TabsWithSplit {
  createSplit?: (opts: { tabIds?: number[]; url?: string }) => Promise<unknown>;
}

export function createBackgroundRouter(opts: BackgroundRouterOptions = {}): BackgroundRouter {
  const now = opts.now ?? (() => Date.now());
  const offscreenPath = opts.offscreenPath ?? OFFSCREEN_DOCUMENT_PATH;
  const platform = createChromePlatformAdapter({ offscreenPath });

  const openStorage = opts.openStorage ?? (() => createIdbStorage());
  let storagePromise: Promise<IdbStorage> | undefined;
  const getStorage = (): Promise<IdbStorage> => {
    storagePromise ??= openStorage().catch((err: unknown) => {
      storagePromise = undefined;
      throw err;
    });
    return storagePromise;
  };
  /** Serialises read-state patches: each one is a read-modify-write. */
  let patchQueue: Promise<unknown> = Promise.resolve();

  /** Session rules outlive the worker, so a restarted worker must not reuse their ids. */
  let nextRuleId = 10_000 + (Math.floor(now() / 1000) % 100_000_000);
  const rulesByTab = new Map<number, Set<number>>();
  const tabByRule = new Map<number, number>();
  let creatingOffscreen: Promise<void> | undefined;

  async function hasOffscreen(): Promise<boolean> {
    const runtimeWithContexts = chrome.runtime as typeof chrome.runtime & {
      getContexts?: (filter: {
        contextTypes?: string[];
        documentUrls?: string[];
      }) => Promise<Array<{ contextType?: string }>>;
    };
    if (typeof runtimeWithContexts?.getContexts === 'function') {
      const url =
        typeof chrome.runtime.getURL === 'function'
          ? chrome.runtime.getURL(offscreenPath)
          : offscreenPath;
      const contexts = await runtimeWithContexts.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [url],
      });
      return contexts.length > 0;
    }
    const offscreenWithHas = chrome.offscreen as
      (typeof chrome.offscreen & { hasDocument?: () => Promise<boolean> }) | undefined;
    if (typeof offscreenWithHas?.hasDocument === 'function') {
      return offscreenWithHas.hasDocument();
    }
    return false;
  }

  async function ensureOffscreen(): Promise<void> {
    if (typeof chrome === 'undefined' || typeof chrome.offscreen?.createDocument !== 'function') {
      return;
    }
    if (await hasOffscreen()) return;
    if (creatingOffscreen) {
      await creatingOffscreen;
      return;
    }
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: offscreenPath,
        reasons: ['DOM_PARSER' as chrome.offscreen.Reason, 'WORKERS' as chrome.offscreen.Reason],
        justification: 'Run Newswire job pump, article extraction, search indexing, and summaries.',
      })
      .finally(() => {
        creatingOffscreen = undefined;
      });
    await creatingOffscreen;
  }

  async function forwardToOffscreen(type: string, payload: unknown): Promise<unknown> {
    await ensureOffscreen();
    const envelope: OffscreenEnvelope = {
      __nwTarget: 'offscreen',
      type,
      payload,
    };
    return chrome.runtime.sendMessage(envelope);
  }

  async function loadState(
    req: RequestMap['state.load']['req'],
  ): Promise<RequestMap['state.load']['res']> {
    const storage = await getStorage();
    if (req.viewer) await storage.meta.set('viewer.username', req.viewer);
    const [states, filterRules, notes] = await Promise.all([
      storage.readState.getMany(req.storyIds),
      storage.filters.all(),
      storage.userNotes.all(),
    ]);
    const readStates: Record<ItemId, ReadState> = {};
    for (const s of states) if (s) readStates[s.storyId] = s;
    return {
      readStates,
      filterRules,
      userNotes: Object.fromEntries(notes.map((n) => [n.user, n])),
    };
  }

  function patchReadState(
    storyId: ItemId,
    patch: Partial<ReadState>,
    story?: Story,
  ): Promise<{ ok: true }> {
    const run = async (): Promise<{ ok: true }> => {
      const storage = await getStorage();
      if (story?.id === storyId && !(await storage.stories.get(storyId))) {
        const at = now();
        await storage.stories.put({
          story,
          firstSeenAt: at,
          lastFetchedAt: at,
          lastAccessedAt: at,
          sizeBytes: JSON.stringify(story).length,
          ...(story.domain ? { domain: story.domain } : {}),
        });
      }
      const existing = await storage.readState.get(storyId);
      await storage.readState.put({
        read: false,
        ...existing,
        ...patch,
        storyId,
        updatedAt: now(),
      });
      return { ok: true };
    };
    const result = patchQueue.then(run, run);
    patchQueue = result.catch(() => undefined);
    return result;
  }

  async function listStories(list: 'saved' | 'offline'): Promise<{ stories: Story[] }> {
    const storage = await getStorage();
    const ids =
      list === 'saved'
        ? (await storage.readState.query({ saved: true }))
            .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
            .map((s) => s.storyId)
        : (await storage.threads.listMeta())
            .filter((t) => !t.evicted)
            .sort((a, b) => b.fetchedAt - a.fetchedAt)
            .map((t) => t.storyId);
    const stored = await storage.stories.getMany(ids);
    return { stories: stored.flatMap((s) => (s ? [s.story] : [])) };
  }

  async function handleHostCall(call: HostCall): Promise<unknown> {
    switch (call.__nwHost) {
      case 'settings.get':
        return readSettingsFromSync();
      case 'secrets.get': {
        const data = await chrome.storage.local.get(SECRETS_STORAGE_KEY);
        return (data[SECRETS_STORAGE_KEY] as Secrets | undefined) ?? { apiKeys: {} };
      }
      case 'permissions.has':
        return platform.permissions.has(call.req);
      case 'notifications.show':
        if (call.spec.url) {
          await chrome.storage.session.set({
            [`${NOTIFICATION_URL_PREFIX}${call.spec.id}`]: call.spec.url,
          });
        }
        await platform.notifications.show(call.spec);
        return true;
    }
  }

  async function handleNotificationClicked(id: string): Promise<void> {
    const key = `${NOTIFICATION_URL_PREFIX}${id}`;
    const url = (await chrome.storage.session.get(key))[key];
    if (typeof url !== 'string' || !url.startsWith('https://')) return;
    await chrome.tabs.create({ url });
    await chrome.storage.session.remove(key);
    await platform.notifications.clear(id);
  }

  /** Must run synchronously inside the message event: awaiting first loses the user gesture. */
  async function requestArticleAccess(): Promise<{ granted: boolean }> {
    try {
      return { granted: await chrome.permissions.request({ origins: ARTICLE_ORIGINS }) };
    } catch {
      await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#permissions') });
      return { granted: false };
    }
  }

  async function hasArticleAccess(rawUrl: string): Promise<boolean> {
    let origin: string;
    try {
      origin = `${new URL(rawUrl).origin}/*`;
    } catch {
      return true;
    }
    return platform.permissions.has({ origins: [origin] });
  }

  async function forwardArticleGet(payload: Record<string, unknown>): Promise<unknown> {
    const url = typeof payload.url === 'string' ? payload.url : '';
    if (!(await hasArticleAccess(url))) {
      const storage = await getStorage();
      const cached = await storage.articles.getByUrl(url);
      if (cached?.doc) return cached;
      const err = new Error('Newswire needs your permission to load articles from other sites.');
      err.name = 'PermissionRequiredError';
      throw err;
    }
    return forwardToOffscreen('article.get', payload);
  }

  async function removeFrameRule(ruleId: number): Promise<void> {
    const tabId = tabByRule.get(ruleId);
    tabByRule.delete(ruleId);
    if (tabId !== undefined) {
      const set = rulesByTab.get(tabId);
      set?.delete(ruleId);
      if (set && set.size === 0) rulesByTab.delete(tabId);
    }
    if (typeof chrome.declarativeNetRequest?.updateSessionRules === 'function') {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
    }
    if (typeof chrome.alarms?.clear === 'function') {
      await chrome.alarms.clear(`${FRAME_UNLOCK_ALARM_PREFIX}${ruleId}`);
    }
  }

  async function handleFrameUnlock(
    req: RequestMap['headers.frame-unlock']['req'],
    sender: chrome.runtime.MessageSender,
  ): Promise<RequestMap['headers.frame-unlock']['res']> {
    const ruleId = nextRuleId++;
    const tabId = sender.tab?.id;
    const rule = buildFrameUnlockRule(req.host, {
      id: ruleId,
      ...(tabId !== undefined ? { tabIds: [tabId] } : {}),
      ttlMs: FRAME_UNLOCK_TTL_MS,
    });
    const dnrRule = headerRuleToDnrRule(rule);

    if (typeof chrome.declarativeNetRequest?.updateSessionRules === 'function') {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [ruleId],
        addRules: [dnrRule],
      });
    }

    if (tabId !== undefined) {
      let set = rulesByTab.get(tabId);
      if (!set) {
        set = new Set<number>();
        rulesByTab.set(tabId, set);
      }
      set.add(ruleId);
      tabByRule.set(ruleId, tabId);
    }

    const expiresAt = now() + FRAME_UNLOCK_TTL_MS;
    if (typeof chrome.alarms?.create === 'function') {
      await chrome.alarms.create(`${FRAME_UNLOCK_ALARM_PREFIX}${ruleId}`, {
        delayInMinutes: Math.max(1, Math.ceil(FRAME_UNLOCK_TTL_MS / 60_000)),
      });
    }

    return { ruleId, expiresAt };
  }

  async function handleFrameLock(
    req: RequestMap['headers.frame-lock']['req'],
  ): Promise<RequestMap['headers.frame-lock']['res']> {
    await removeFrameRule(req.ruleId);
    return { ok: true };
  }

  async function handleOpenSidePanel(
    req: RequestMap['reading.open-sidepanel']['req'] & { url?: string; title?: string },
    sender: chrome.runtime.MessageSender,
  ): Promise<RequestMap['reading.open-sidepanel']['res']> {
    const target: SidePanelTarget = {
      storyId: req.storyId as ItemId,
      ...(req.url ? { url: req.url } : {}),
      ...(req.title ? { title: req.title } : {}),
      updatedAt: now(),
    };

    // Not awaited: `sidePanel.open` must run inside the click, and the panel follows this key.
    void chrome.storage?.session?.set({ [SIDEPANEL_TARGET_KEY]: target });

    if (typeof chrome.sidePanel?.open !== 'function') {
      return { ok: false };
    }

    try {
      const tabId = sender.tab?.id;
      if (tabId !== undefined) {
        await chrome.sidePanel.open({ tabId });
        return { ok: true };
      }
      if (typeof chrome.tabs?.query === 'function') {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (active?.id !== undefined) {
          await chrome.sidePanel.open({ tabId: active.id });
          return { ok: true };
        }
      }
      if (typeof chrome.windows?.getCurrent === 'function') {
        const win = await chrome.windows.getCurrent();
        if (win.id !== undefined) {
          await chrome.sidePanel.open({ windowId: win.id });
          return { ok: true };
        }
      }
      return { ok: false };
    } catch {
      return { ok: false };
    }
  }

  async function handleOpenSplit(
    req: RequestMap['reading.open-split']['req'],
    sender: chrome.runtime.MessageSender,
  ): Promise<RequestMap['reading.open-split']['res']> {
    const tabsApi = chrome.tabs as (typeof chrome.tabs & TabsWithSplit) | undefined;
    const senderTabId = sender.tab?.id;

    if (typeof tabsApi?.createSplit === 'function' && senderTabId !== undefined) {
      try {
        const created = await chrome.tabs.create({ url: req.url, active: false });
        if (created.id !== undefined) {
          await tabsApi.createSplit({ tabIds: [senderTabId, created.id] });
          return { ok: true, mode: 'native-split' };
        }
      } catch {
        // Fall back to adjacent tab.
      }
    }

    if (typeof chrome.tabs?.create !== 'function') {
      return { ok: false, mode: 'newtab' };
    }

    const index = typeof sender.tab?.index === 'number' ? sender.tab.index + 1 : undefined;
    await chrome.tabs.create({
      url: req.url,
      active: true,
      ...(index !== undefined ? { index } : {}),
    });
    return { ok: true, mode: 'newtab' };
  }

  async function readSettingsFromSync(): Promise<Settings> {
    if (typeof chrome.storage?.sync?.get !== 'function') {
      return defaultSettings();
    }
    try {
      const raw = await readSyncSettings(chrome.storage.sync);
      if (!raw) return defaultSettings();
      return migrateSettings(raw).settings;
    } catch {
      return defaultSettings();
    }
  }

  async function syncAlarms(inputSettings?: Settings): Promise<void> {
    if (typeof chrome.alarms?.create !== 'function') return;
    const settings = inputSettings ?? (await readSettingsFromSync());
    const effective = resolveSettings(settings);

    // Creating an alarm again restarts its countdown, so leave it alone unless it changed.
    const alarmOf = async (name: string) => chrome.alarms.get(name);
    const polling = await alarmOf(NOTIFY_ALARM_NAME);
    if (
      !effective.notifications.enabled ||
      polling?.periodInMinutes !== notifyPeriodMinutes(effective.notifications)
    ) {
      await syncNotifyAlarm(platform, effective.notifications);
    }

    if (effective.offline.enabled && effective.offline.schedule !== 'manual') {
      const daily = effective.offline.schedule === 'daily';
      const { scheduleHour, refreshMinutes } = effective.offline;
      const periodInMinutes = daily ? 24 * 60 : Math.max(1, refreshMinutes);
      const current = await alarmOf(OFFLINE_REFRESH_ALARM_NAME);
      const unchanged =
        current?.periodInMinutes === periodInMinutes &&
        (!daily || new Date(current.scheduledTime).getHours() === scheduleHour);
      if (!unchanged) {
        await chrome.alarms.create(
          OFFLINE_REFRESH_ALARM_NAME,
          daily ? { when: nextHour(scheduleHour, now()), periodInMinutes } : { periodInMinutes },
        );
      }
    } else if (typeof chrome.alarms.clear === 'function') {
      await chrome.alarms.clear(OFFLINE_REFRESH_ALARM_NAME);
    }
  }

  async function handleTabRemoved(tabId: number): Promise<void> {
    const ruleIds = rulesByTab.get(tabId);
    if (!ruleIds || ruleIds.size === 0) return;
    const ids = [...ruleIds];
    rulesByTab.delete(tabId);
    for (const id of ids) {
      tabByRule.delete(id);
    }
    if (typeof chrome.declarativeNetRequest?.updateSessionRules === 'function') {
      await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
    }
    if (typeof chrome.alarms?.clear === 'function') {
      await Promise.all(ids.map((id) => chrome.alarms.clear(`${FRAME_UNLOCK_ALARM_PREFIX}${id}`)));
    }
  }

  async function handleAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
    if (alarm.name.startsWith(FRAME_UNLOCK_ALARM_PREFIX)) {
      const rawId = alarm.name.slice(FRAME_UNLOCK_ALARM_PREFIX.length);
      const ruleId = Number.parseInt(rawId, 10);
      if (Number.isSafeInteger(ruleId)) {
        await removeFrameRule(ruleId);
      }
      return;
    }

    if (alarm.name === OFFLINE_REFRESH_ALARM_NAME) {
      const { offline } = resolveSettings(await readSettingsFromSync());
      const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
      if (offline.conservative && connection?.saveData) return;
      const cacheArticles =
        offline.cacheArticles && (await platform.permissions.has({ origins: ARTICLE_ORIGINS }));
      for (const plan of scheduledPlans({ ...offline, cacheArticles })) {
        await forwardToOffscreen('cache.plan.start', { plan });
      }
      await forwardToOffscreen('job.enqueue', {
        payload: { type: 'refresh', scope: 'cached' },
        priority: 'background',
      });
      await forwardToOffscreen('job.pump', { budgetMs: 20_000 });
      return;
    }

    if (alarm.name === NOTIFY_ALARM_NAME) {
      await forwardToOffscreen('job.enqueue', {
        payload: { type: 'poll-replies' },
        priority: 'background',
      });
      await forwardToOffscreen('job.pump', { budgetMs: 15_000 });
    }
  }

  async function handleStorageChanged(
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): Promise<void> {
    if (areaName !== 'sync') return;
    const change = changes[SETTINGS_STORAGE_KEY];
    if (!change?.newValue) return;
    const raw = await unpackSettings(change.newValue, chrome.storage.sync);
    const settings = migrateSettings(raw).settings;
    await syncAlarms(settings);

    const event: EventOf<'settings.changed'> = {
      event: 'settings.changed',
      settings,
    };
    platform.bus.broadcast(event);
  }

  function handleMessage(
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void,
  ): boolean {
    if (isOffscreenEnvelope(message)) {
      return false;
    }

    const reply = (work: Promise<unknown>): true => {
      void work.then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    };

    if (isHostCall(message)) {
      // Secrets live behind this: only the offscreen document may ask.
      if (sender.tab || sender.url !== chrome.runtime.getURL(offscreenPath)) return false;
      return reply(handleHostCall(message));
    }

    const msg = message as Record<string, unknown> | null;
    if (!msg || typeof msg !== 'object') return false;
    const type = msg.type;
    if (typeof type !== 'string') return false;

    // Health check.
    if (type === 'ping' && msg.target === undefined) {
      sendResponse({ ok: true, at: now() });
      return false;
    }

    // Only Newswire's own pages may loosen the HN content policy.
    if (type === 'headers.csp-mode' && sender.url?.startsWith('https:')) return false;
    if (type === 'headers.csp-mode') {
      const mode = msg.mode;
      if (mode !== 'off' && mode !== 'media' && mode !== 'media+frames') return false;
      void setCspMode(chrome.declarativeNetRequest, mode as CspMode).then(
        (enabled) => sendResponse({ enabled }),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    if (type === 'options.open') {
      return reply(chrome.runtime.openOptionsPage().then(() => ({ ok: true })));
    }

    if (type === 'permissions.articles') return reply(requestArticleAccess());

    if (type === 'state.load') {
      const storyIds = Array.isArray(msg.storyIds)
        ? msg.storyIds.filter((id): id is number => typeof id === 'number')
        : [];
      return reply(
        loadState({
          storyIds,
          ...(typeof msg.viewer === 'string' ? { viewer: msg.viewer } : {}),
        }),
      );
    }

    if (type === 'state.patch-read') {
      if (typeof msg.storyId !== 'number' || typeof msg.patch !== 'object' || !msg.patch) {
        sendResponse(toErrorResponse(new Error('state.patch-read requires storyId and patch')));
        return false;
      }
      return reply(
        patchReadState(
          msg.storyId,
          msg.patch as Partial<ReadState>,
          typeof msg.story === 'object' && msg.story ? (msg.story as Story) : undefined,
        ),
      );
    }

    if (type === 'state.list') {
      return reply(listStories(msg.list === 'offline' ? 'offline' : 'saved'));
    }

    if (type === 'state.thread') {
      const storyId = Number(msg.storyId);
      return reply(
        getStorage()
          .then((s) => s.threads.get(storyId))
          .then((t) => ({ thread: t?.thread ?? null })),
      );
    }

    if (type === 'article.get') {
      const { type: _type, ...payload } = msg;
      return reply(forwardArticleGet(payload));
    }

    if (type === 'headers.frame-unlock') {
      const host = msg.host;
      if (sender.tab?.id === undefined || typeof host !== 'string' || !host.trim()) {
        sendResponse(toErrorResponse(new Error('headers.frame-unlock requires a tab and a host')));
        return false;
      }
      void handleFrameUnlock(
        { host, url: typeof msg.url === 'string' ? msg.url : undefined },
        sender,
      ).then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    if (type === 'headers.frame-lock') {
      const ruleId = msg.ruleId;
      if (typeof ruleId !== 'number') {
        sendResponse(toErrorResponse(new Error('headers.frame-lock requires a numeric ruleId')));
        return false;
      }
      void handleFrameLock({ ruleId }).then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    if (type === 'reading.open-sidepanel') {
      const storyId = msg.storyId;
      if (typeof storyId !== 'number') {
        sendResponse(
          toErrorResponse(new Error('reading.open-sidepanel requires a numeric storyId')),
        );
        return false;
      }
      void handleOpenSidePanel(
        {
          storyId,
          url: typeof msg.url === 'string' && isPublicHttpUrl(msg.url) ? msg.url : undefined,
          title: typeof msg.title === 'string' ? msg.title : undefined,
        },
        sender,
      ).then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    if (type === 'reading.open-split') {
      const url = msg.url;
      if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
        sendResponse(toErrorResponse(new Error('reading.open-split requires a url')));
        return false;
      }
      void handleOpenSplit({ url }, sender).then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    if (OFFSCREEN_FORWARDED_TYPES.has(type as RequestType)) {
      const { type: _omit, ...payload } = msg;
      void forwardToOffscreen(type, payload).then(
        (res) => sendResponse(res),
        (err) => sendResponse(toErrorResponse(err)),
      );
      return true;
    }

    return false;
  }

  return {
    handleMessage,
    handleTabRemoved,
    handleAlarm,
    syncAlarms,
    handleStorageChanged,
    handleNotificationClicked,
    ensureOffscreen,
  };
}
