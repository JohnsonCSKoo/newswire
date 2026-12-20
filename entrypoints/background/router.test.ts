import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@core/settings';
import { NOTIFY_ALARM_NAME } from '@features/notify';
import { OFFLINE_REFRESH_ALARM_NAME, SIDEPANEL_TARGET_KEY } from '../shared/chrome-adapters';
import { FRAME_UNLOCK_ALARM_PREFIX, SETTINGS_STORAGE_KEY, createBackgroundRouter } from './router';

interface MockChrome {
  runtime: {
    getURL: ReturnType<typeof vi.fn>;
    getContexts: ReturnType<typeof vi.fn>;
    openOptionsPage: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    onMessage: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
  offscreen: {
    createDocument: ReturnType<typeof vi.fn>;
    closeDocument: ReturnType<typeof vi.fn>;
  };
  declarativeNetRequest: {
    updateEnabledRulesets: ReturnType<typeof vi.fn>;
    getEnabledRulesets: ReturnType<typeof vi.fn>;
    updateSessionRules: ReturnType<typeof vi.fn>;
  };
  alarms: {
    create: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    onAlarm: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
  tabs: {
    create: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    query: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    createSplit?: ReturnType<typeof vi.fn>;
  };
  sidePanel: {
    open: ReturnType<typeof vi.fn>;
    setOptions: ReturnType<typeof vi.fn>;
  };
  storage: {
    sync: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
    local: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
    session: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn> };
    onChanged: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
  notifications: {
    create: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    onClicked: { addListener: ReturnType<typeof vi.fn>; removeListener: ReturnType<typeof vi.fn> };
  };
  permissions: {
    contains: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
}

function createMockChrome(): MockChrome {
  let enabledRulesets = ['hn_csp'];
  return {
    runtime: {
      getURL: vi.fn((p: string) => `chrome-extension://test-id/${p}`),
      getContexts: vi.fn(async () => []),
      openOptionsPage: vi.fn(async () => undefined),
      sendMessage: vi.fn(async () => ({ ok: true })),
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    offscreen: {
      createDocument: vi.fn(async () => undefined),
      closeDocument: vi.fn(async () => undefined),
    },
    declarativeNetRequest: {
      updateEnabledRulesets: vi.fn(
        async (opts: { enableRulesetIds?: string[]; disableRulesetIds?: string[] }) => {
          const disabled = new Set(opts.disableRulesetIds ?? []);
          enabledRulesets = [
            ...enabledRulesets.filter((id) => !disabled.has(id)),
            ...(opts.enableRulesetIds ?? []),
          ];
        },
      ),
      getEnabledRulesets: vi.fn(async () => [...enabledRulesets]),
      updateSessionRules: vi.fn(async () => undefined),
    },
    alarms: {
      create: vi.fn(async () => undefined),
      clear: vi.fn(async () => true),
      get: vi.fn(async () => undefined),
      onAlarm: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: {
      create: vi.fn(async (opts: { url?: string; index?: number }) => ({
        id: 202,
        url: opts.url,
        index: opts.index ?? 1,
      })),
      get: vi.fn(async (id: number) => ({ id, index: 3 })),
      query: vi.fn(async () => [{ id: 101, index: 0 }]),
      update: vi.fn(async () => undefined),
    },
    sidePanel: {
      open: vi.fn(async () => undefined),
      setOptions: vi.fn(async () => undefined),
    },
    storage: {
      sync: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) },
      local: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) },
      session: { get: vi.fn(async () => ({})), set: vi.fn(async () => undefined) },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    notifications: {
      create: vi.fn(async () => 'notif-1'),
      clear: vi.fn(async () => true),
      onClicked: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    permissions: {
      contains: vi.fn(async () => true),
      request: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    },
  };
}

function sendViaRouter(
  router: ReturnType<typeof createBackgroundRouter>,
  message: unknown,
  sender: chrome.runtime.MessageSender = {},
): Promise<{ handled: boolean; response: unknown }> {
  return new Promise((resolve) => {
    let responded = false;
    const sendResponse = (response?: unknown) => {
      responded = true;
      resolve({ handled: true, response });
    };
    const isAsync = router.handleMessage(message, sender, sendResponse);
    if (!isAsync && !responded) {
      resolve({ handled: false, response: undefined });
    }
  });
}

describe('background router', () => {
  let mockChrome: MockChrome;
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  beforeEach(() => {
    mockChrome = createMockChrome();
    (globalThis as { chrome?: unknown }).chrome = mockChrome;
  });

  afterEach(() => {
    if (originalChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
  });

  it('responds to ping synchronously and ignores targeted pings', async () => {
    const router = createBackgroundRouter({ now: () => 1_700_000_000_000 });

    const res = await sendViaRouter(router, { type: 'ping' });
    expect(res.handled).toBe(true);
    expect(res.response).toEqual({ ok: true, at: 1_700_000_000_000 });

    const targeted = await sendViaRouter(router, { type: 'ping', target: 'offscreen' });
    expect(targeted.handled).toBe(false);
  });

  it('ignores internal offscreen envelopes so it never loops on its own forwards', async () => {
    const router = createBackgroundRouter();
    const res = await sendViaRouter(router, {
      __nwTarget: 'offscreen',
      type: 'job.status',
      payload: { jobId: 'j1' },
    });
    expect(res.handled).toBe(false);
  });

  it('handles headers.csp-mode via declarativeNetRequest.updateEnabledRulesets', async () => {
    const router = createBackgroundRouter();
    const res = await sendViaRouter(router, { type: 'headers.csp-mode', mode: 'media+frames' });
    expect(res.handled).toBe(true);
    expect(res.response).toEqual({ enabled: ['hn_csp_frames'] });
    expect(mockChrome.declarativeNetRequest.updateEnabledRulesets).toHaveBeenCalledTimes(1);
  });

  it('installs DNR session rules on headers.frame-unlock and cleans up on frame-lock or tab removal', async () => {
    const router = createBackgroundRouter({ now: () => 1_000_000 });
    const sender = { tab: { id: 42 } } as chrome.runtime.MessageSender;

    const unlockRes = await sendViaRouter(
      router,
      { type: 'headers.frame-unlock', host: 'example.com' },
      sender,
    );
    expect(unlockRes.handled).toBe(true);
    const { ruleId, expiresAt } = unlockRes.response as { ruleId: number; expiresAt: number };
    expect(ruleId).toBeGreaterThanOrEqual(10_000);
    expect(expiresAt).toBeGreaterThan(1_000_000);

    expect(mockChrome.declarativeNetRequest.updateSessionRules).toHaveBeenCalledWith(
      expect.objectContaining({
        removeRuleIds: [ruleId],
        addRules: [
          expect.objectContaining({
            id: ruleId,
            condition: expect.objectContaining({
              requestDomains: ['example.com'],
              tabIds: [42],
            }),
          }),
        ],
      }),
    );

    const lockRes = await sendViaRouter(router, { type: 'headers.frame-lock', ruleId });
    expect(lockRes.response).toEqual({ ok: true });
    expect(mockChrome.declarativeNetRequest.updateSessionRules).toHaveBeenLastCalledWith({
      removeRuleIds: [ruleId],
    });
    expect(mockChrome.alarms.clear).toHaveBeenCalledWith(`${FRAME_UNLOCK_ALARM_PREFIX}${ruleId}`);

    // Unlock a second rule on tab 42 and verify tab removal removes it automatically.
    const unlock2 = await sendViaRouter(
      router,
      { type: 'headers.frame-unlock', host: 'another.org' },
      sender,
    );
    const ruleId2 = (unlock2.response as { ruleId: number }).ruleId;
    await router.handleTabRemoved(42);
    expect(mockChrome.declarativeNetRequest.updateSessionRules).toHaveBeenLastCalledWith({
      removeRuleIds: [ruleId2],
    });
  });

  it('stores target in chrome.storage.session and opens side panel on reading.open-sidepanel', async () => {
    const router = createBackgroundRouter({ now: () => 5_000 });
    const sender = { tab: { id: 77 } } as chrome.runtime.MessageSender;

    const res = await sendViaRouter(
      router,
      { type: 'reading.open-sidepanel', storyId: 8863 },
      sender,
    );
    expect(res.response).toEqual({ ok: true });
    expect(mockChrome.storage.session.set).toHaveBeenCalledWith({
      [SIDEPANEL_TARGET_KEY]: { storyId: 8863, updatedAt: 5_000 },
    });
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ tabId: 77 });
  });

  it('opens the settings page for the HN page', async () => {
    const router = createBackgroundRouter();
    const sender = { tab: { id: 5 }, url: 'https://news.ycombinator.com/' };
    const res = await sendViaRouter(
      router,
      { type: 'options.open' },
      sender as chrome.runtime.MessageSender,
    );
    expect(res.response).toEqual({ ok: true });
    expect(mockChrome.runtime.openOptionsPage).toHaveBeenCalledOnce();
  });

  it('opens an adjacent tab when Chrome has no split view API', async () => {
    const router = createBackgroundRouter();
    const sender = { tab: { id: 10, index: 2 } } as chrome.runtime.MessageSender;

    // Without createSplit -> adjacent tab
    const fallback = await sendViaRouter(
      router,
      { type: 'reading.open-split', url: 'https://example.com' },
      sender,
    );
    expect(fallback.response).toEqual({ ok: true, mode: 'newtab' });
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({
      url: 'https://example.com',
      active: true,
      index: 3,
    });
  });

  describe('Chrome split view', () => {
    const sender = { tab: { id: 10, index: 2 } } as chrome.runtime.MessageSender;
    const open = async () =>
      (
        await sendViaRouter(
          createBackgroundRouter(),
          { type: 'reading.open-split', url: 'https://example.org' },
          sender,
        )
      ).response;

    beforeEach(() => {
      mockChrome.tabs.createSplit = vi.fn();
    });

    it('opens the article once, beside the HN tab', async () => {
      mockChrome.tabs.create.mockResolvedValue({ id: 202, splitViewId: 7 });
      expect(await open()).toEqual({ ok: true, mode: 'native-split' });
      expect(mockChrome.tabs.create.mock.calls).toEqual([
        [{ url: 'https://example.org', splitWithTabId: 10, active: false }],
      ]);
    });

    it('shows the one tab it opened when Chrome does not join it', async () => {
      mockChrome.tabs.create.mockResolvedValue({ id: 202, splitViewId: -1 });
      expect(await open()).toEqual({ ok: true, mode: 'newtab' });
      expect(mockChrome.tabs.create).toHaveBeenCalledOnce();
      expect(mockChrome.tabs.update).toHaveBeenCalledWith(202, { active: true });
    });

    it('opens a plain tab when Chrome refuses to split', async () => {
      mockChrome.tabs.create.mockRejectedValueOnce(new Error('Tab is pinned'));
      expect(await open()).toEqual({ ok: true, mode: 'newtab' });
      expect(mockChrome.tabs.create).toHaveBeenLastCalledWith({
        url: 'https://example.org',
        active: true,
        index: 3,
      });
    });

    it('reuses its own half of an existing split, and leaves other tabs alone', async () => {
      mockChrome.tabs.get.mockImplementation(async (id: number) => ({ id, splitViewId: 7 }));
      mockChrome.storage.session.get.mockResolvedValue({ 'nw.splitPartner.10': 202 });
      expect(await open()).toEqual({ ok: true, mode: 'native-split' });
      expect(mockChrome.tabs.update).toHaveBeenCalledWith(202, { url: 'https://example.org' });
      expect(mockChrome.tabs.create).not.toHaveBeenCalled();

      mockChrome.tabs.update.mockClear();
      mockChrome.storage.session.get.mockResolvedValue({});
      expect(await open()).toEqual({ ok: true, mode: 'newtab' });
      expect(mockChrome.tabs.update).not.toHaveBeenCalled();
    });
  });

  it('ensures offscreen document and forwards heavy requests with __nwTarget envelope', async () => {
    const router = createBackgroundRouter();
    mockChrome.runtime.sendMessage.mockResolvedValueOnce({ jobId: 'job-123' });

    const res = await sendViaRouter(router, {
      type: 'job.enqueue',
      payload: { type: 'fetch-thread', storyId: 123, persist: true },
      priority: 'interactive',
    });

    expect(mockChrome.offscreen.createDocument).toHaveBeenCalledTimes(1);
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      __nwTarget: 'offscreen',
      type: 'job.enqueue',
      payload: {
        payload: { type: 'fetch-thread', storyId: 123, persist: true },
        priority: 'interactive',
      },
    });
    expect(res.response).toEqual({ jobId: 'job-123' });
  });

  it('handles offline refresh and reply-polling alarms by enqueueing jobs in offscreen', async () => {
    const router = createBackgroundRouter();
    mockChrome.runtime.getContexts.mockResolvedValue([{ contextType: 'OFFSCREEN_DOCUMENT' }]);

    await router.handleAlarm({ name: OFFLINE_REFRESH_ALARM_NAME } as chrome.alarms.Alarm);
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      __nwTarget: 'offscreen',
      type: 'job.enqueue',
      payload: { payload: { type: 'refresh', scope: 'cached' }, priority: 'background' },
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      __nwTarget: 'offscreen',
      type: 'job.pump',
      payload: { budgetMs: 20_000 },
    });

    mockChrome.runtime.sendMessage.mockClear();
    await router.handleAlarm({ name: NOTIFY_ALARM_NAME } as chrome.alarms.Alarm);
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      __nwTarget: 'offscreen',
      type: 'job.enqueue',
      payload: { payload: { type: 'poll-replies' }, priority: 'background' },
    });
  });

  it('syncs alarms and broadcasts settings.changed when chrome.storage.sync updates', async () => {
    const router = createBackgroundRouter();
    const nextSettings = defaultSettings();
    nextSettings.overrides.notifications = { enabled: true, pollMinutes: 10 };
    nextSettings.overrides.offline = { enabled: true, schedule: 'interval', refreshMinutes: 30 };

    await router.handleStorageChanged(
      { [SETTINGS_STORAGE_KEY]: { newValue: nextSettings } },
      'sync',
    );

    expect(mockChrome.alarms.create).toHaveBeenCalledWith(NOTIFY_ALARM_NAME, {
      periodInMinutes: 10,
    });
    expect(mockChrome.alarms.create).toHaveBeenCalledWith(OFFLINE_REFRESH_ALARM_NAME, {
      periodInMinutes: 30,
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      event: 'settings.changed',
      settings: expect.objectContaining({ schemaVersion: nextSettings.schemaVersion }),
    });
  });
});
