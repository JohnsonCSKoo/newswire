/**
 * Real Chrome/browser adapter implementations for Newswire entrypoints.
 *
 * Gracefully degrades when context-restricted APIs are unavailable (for example,
 * the offscreen document only has access to `chrome.runtime`).
 */

import { isPublicHttpUrl } from '@core/net-guard';
import { NetError } from '@core/adapters';
import type {
  AlarmSpec,
  Clock,
  HeaderRule,
  IdGenerator,
  MessageBus,
  NetAdapter,
  NetRequest,
  NetResponse,
  NotificationSpec,
  PermissionRequest,
  PlatformAdapter,
  PlatformCapabilities,
  Services,
  SettingsStore,
  Unsubscribe,
} from '@core/adapters';
import type { ErrorResponse } from '@core/messages';
import {
  createIdbStorage,
  createSettingsStore,
  type StorageAreaLike,
  type StorageChangeListenerLike,
} from '@core/storage';
import type { ItemId, Secrets, Settings } from '@core/types';

export const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
export const SIDEPANEL_TARGET_KEY = 'newswire.sidepanel.target';
export const OFFLINE_REFRESH_ALARM_NAME = 'newswire:offline-refresh';

/** Internal envelope used by the background service worker to forward work to offscreen. */
export interface OffscreenEnvelope<P = unknown> {
  __nwTarget: 'offscreen';
  type: string;
  payload: P;
}

export interface SidePanelTarget {
  storyId?: ItemId;
  url?: string;
  title?: string;
  updatedAt: number;
}

export function isOffscreenEnvelope(msg: unknown): msg is OffscreenEnvelope {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    (msg as { __nwTarget?: unknown }).__nwTarget === 'offscreen' &&
    typeof (msg as { type?: unknown }).type === 'string'
  );
}

/**
 * Offscreen documents only get `chrome.runtime`, so settings, secrets, permission
 * checks and notifications are proxied to the service worker, which answers only
 * when the sender is the offscreen document.
 */
export type HostCall =
  | { __nwHost: 'settings.get' }
  | { __nwHost: 'secrets.get' }
  | { __nwHost: 'permissions.has'; req: PermissionRequest }
  | { __nwHost: 'notifications.show'; spec: NotificationSpec };

export function isHostCall(msg: unknown): msg is HostCall {
  return (
    typeof msg === 'object' &&
    msg !== null &&
    typeof (msg as { __nwHost?: unknown }).__nwHost === 'string'
  );
}

async function callHost<T>(call: HostCall): Promise<T> {
  const response: unknown = await chrome.runtime.sendMessage(call);
  if (isErrorResponse(response)) {
    const err = new Error(response.__error.message);
    err.name = response.__error.name;
    throw err;
  }
  return response as T;
}

function createHostSettingsStore(): SettingsStore {
  const readOnly = () => Promise.reject(new Error('Settings are read-only in this context.'));
  return {
    get: async () => (await callHost<Settings | null>({ __nwHost: 'settings.get' })) ?? undefined,
    getSecrets: () => callHost<Secrets>({ __nwHost: 'secrets.get' }),
    set: readOnly,
    setSecrets: readOnly,
    subscribe: () => () => {},
  };
}

export function isErrorResponse(value: unknown): value is ErrorResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__error' in value &&
    typeof (value as ErrorResponse).__error?.message === 'string'
  );
}

export function toErrorResponse(err: unknown): ErrorResponse {
  if (err instanceof Error) {
    return { __error: { name: err.name || 'Error', message: err.message } };
  }
  return { __error: { name: 'Error', message: String(err) } };
}

// ---------------------------------------------------------------------------
// Clock & IdGenerator
// ---------------------------------------------------------------------------

export function createChromeClock(): Clock {
  return {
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
}

export function createChromeIdGenerator(clock: Clock = createChromeClock()): IdGenerator {
  let seq = 0;
  return {
    next: () => {
      seq += 1;
      let rand: string;
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(4);
        crypto.getRandomValues(bytes);
        rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      } else {
        rand = Math.random().toString(36).slice(2, 10);
      }
      return `${clock.now().toString(36)}-${seq.toString(36)}-${rand}`;
    },
  };
}

// ---------------------------------------------------------------------------
// NetAdapter
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 20_000;

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    const buf = await response.arrayBuffer();
    return new Uint8Array(buf.slice(0, maxBytes));
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        await reader.cancel();
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function createChromeNetAdapter(): NetAdapter {
  return {
    async fetch(req: NetRequest): Promise<NetResponse> {
      const refusePrivate = (url: string) => {
        if (req.allowPrivate || isPublicHttpUrl(url)) return;
        throw new NetError({ kind: 'network', message: 'This link points to a private address.' });
      };
      refusePrivate(req.url);

      const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const controller = new AbortController();
      let timedOut = false;

      const onCallerAbort = () => {
        controller.abort(req.signal?.reason);
      };

      if (req.signal) {
        if (req.signal.aborted) {
          throw new NetError({ kind: 'aborted', message: `Request aborted: ${req.url}` });
        }
        req.signal.addEventListener('abort', onCallerAbort, { once: true });
      }

      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort(new DOMException('Timeout', 'TimeoutError'));
            }, timeoutMs)
          : undefined;

      // Covers the body too: a server can send headers and then stall.
      const finish = () => {
        if (timer !== undefined) clearTimeout(timer);
        req.signal?.removeEventListener('abort', onCallerAbort);
      };
      const toNetError = (err: unknown): NetError => {
        if (timedOut) {
          return new NetError({
            kind: 'timeout',
            message: `Request timed out after ${timeoutMs}ms: ${req.url}`,
          });
        }
        if (req.signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
          return new NetError({ kind: 'aborted', message: `Request aborted: ${req.url}` });
        }
        return new NetError({
          kind: 'network',
          message: err instanceof Error ? err.message : String(err),
        });
      };

      let res: Response;
      try {
        res = await globalThis.fetch(req.url, {
          method: req.method ?? 'GET',
          headers: req.headers,
          body: req.body,
          credentials: req.credentials ?? 'omit',
          signal: controller.signal,
        });
      } catch (err) {
        finish();
        throw toNetError(err);
      }

      try {
        // A public link may have redirected somewhere private.
        refusePrivate(res.url || req.url);
      } catch (err) {
        finish();
        controller.abort();
        throw err;
      }

      const headers: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        headers[key.toLowerCase()] = value;
      });

      const maxBytes = req.maxBytes;
      let cachedBytes: Promise<Uint8Array> | undefined;
      const getBytes = (): Promise<Uint8Array> => {
        cachedBytes ??= readBoundedBytes(res, maxBytes ?? Infinity)
          .catch((err: unknown) => {
            throw toNetError(err);
          })
          .finally(finish);
        return cachedBytes;
      };

      return {
        status: res.status,
        ok: res.ok,
        url: res.url || req.url,
        headers,
        async text(): Promise<string> {
          return new TextDecoder().decode(await getBytes());
        },
        async json<T = unknown>(): Promise<T> {
          return JSON.parse(new TextDecoder().decode(await getBytes())) as T;
        },
        async arrayBuffer(): Promise<ArrayBuffer> {
          const bytes = await getBytes();
          return bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer;
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// DNR HeaderRule conversion
// ---------------------------------------------------------------------------

export function headerRuleToDnrRule(rule: HeaderRule): chrome.declarativeNetRequest.Rule {
  const responseHeaders: chrome.declarativeNetRequest.ModifyHeaderInfo[] = [];

  for (const header of rule.removeHeaders ?? []) {
    responseHeaders.push({
      header,
      operation: 'remove' as chrome.declarativeNetRequest.HeaderOperation,
    });
  }

  for (const [header, value] of Object.entries(rule.setHeaders ?? {})) {
    responseHeaders.push({
      header,
      operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
      value,
    });
  }

  const condition: chrome.declarativeNetRequest.RuleCondition = {
    initiatorDomains: [...rule.initiatorDomains],
    requestDomains: [...rule.requestDomains],
    resourceTypes: rule.resourceTypes as chrome.declarativeNetRequest.ResourceType[],
  };

  if (rule.tabIds && rule.tabIds.length > 0) {
    condition.tabIds = [...rule.tabIds];
  }

  return {
    id: rule.id,
    priority: 1,
    action: {
      type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
      responseHeaders,
    },
    condition,
  };
}

// ---------------------------------------------------------------------------
// PlatformAdapter
// ---------------------------------------------------------------------------

const SPLIT_PARTNER_PREFIX = 'nw.splitPartner.';

/**
 * Shows `url` beside `tabId` in Chrome's split view (Chrome 155+).
 * `tab` means the page opened but Chrome would not join it; `none` means nothing opened.
 */
export async function openBesideTab(url: string, tabId: number): Promise<'split' | 'tab' | 'none'> {
  if (typeof chrome.tabs?.createSplit !== 'function') return 'none';
  const inSplit = (tab: chrome.tabs.Tab) => (tab.splitViewId ?? -1) !== -1;
  const partnerKey = `${SPLIT_PARTNER_PREFIX}${tabId}`;
  let created: chrome.tabs.Tab | undefined;
  try {
    const host = await chrome.tabs.get(tabId);
    if (inSplit(host)) {
      // Reuse only a tab opened from here: the other half may be something the reader put there.
      const partnerId: unknown = (await chrome.storage.session.get(partnerKey))[partnerKey];
      if (typeof partnerId !== 'number') return 'none';
      const partner = await chrome.tabs.get(partnerId);
      if (partner.splitViewId !== host.splitViewId) return 'none';
      await chrome.tabs.update(partnerId, { url });
      return 'split';
    }
    created = await chrome.tabs.create({ url, splitWithTabId: tabId, active: false });
    if (created.id === undefined) return 'tab';
    if (inSplit(created)) {
      await chrome.storage.session.set({ [partnerKey]: created.id });
      return 'split';
    }
    await chrome.tabs.update(created.id, { active: true });
    return 'tab';
  } catch {
    return created ? 'tab' : 'none';
  }
}

function detectCapabilities(): PlatformCapabilities {
  const hasChrome = typeof chrome !== 'undefined';
  const g = globalThis as { Summarizer?: unknown };

  return {
    offscreen: hasChrome && typeof chrome.offscreen?.createDocument === 'function',
    sidePanel: hasChrome && typeof chrome.sidePanel?.open === 'function',
    nativeSplit: hasChrome && typeof chrome.tabs?.createSplit === 'function',
    alarms: hasChrome && typeof chrome.alarms?.create === 'function',
    notifications: hasChrome && typeof chrome.notifications?.create === 'function',
    headerRewrite:
      hasChrome && typeof chrome.declarativeNetRequest?.updateSessionRules === 'function',
    builtinAi: typeof g.Summarizer === 'object' || typeof g.Summarizer === 'function',
  };
}

export interface ChromePlatformOptions {
  /** Extension-relative path to the offscreen HTML page. Default: `offscreen.html`. */
  offscreenPath?: string;
}

export function createChromePlatformAdapter(opts: ChromePlatformOptions = {}): PlatformAdapter {
  const offscreenPath = opts.offscreenPath ?? OFFSCREEN_DOCUMENT_PATH;
  const capabilities = detectCapabilities();
  const notificationUrls = new Map<string, string>();
  let creatingOffscreen: Promise<void> | undefined;

  const getUrl = (path: string): string => {
    if (typeof chrome !== 'undefined' && typeof chrome.runtime?.getURL === 'function') {
      return chrome.runtime.getURL(path);
    }
    return path;
  };

  const bus: MessageBus = {
    async request<Res = unknown>(message: unknown): Promise<Res> {
      if (typeof chrome === 'undefined' || typeof chrome.runtime?.sendMessage !== 'function') {
        throw new Error('chrome.runtime.sendMessage is unavailable in this context');
      }
      const response: unknown = await chrome.runtime.sendMessage(message);
      if (isErrorResponse(response)) {
        const err = new Error(response.__error.message);
        err.name = response.__error.name;
        throw err;
      }
      return response as Res;
    },

    broadcast(message: unknown): void {
      if (typeof chrome === 'undefined' || typeof chrome.runtime?.sendMessage !== 'function') {
        return;
      }
      try {
        const result = chrome.runtime.sendMessage(message);
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          void (result as Promise<unknown>).catch(() => {
            // No listener in another context is expected during fire-and-forget broadcasts.
          });
        }
      } catch {
        // Ignore disconnected context errors.
      }
    },

    onMessage(
      handler: (message: unknown, sender: { tabId?: number; frameId?: number }) => unknown,
    ): Unsubscribe {
      if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) {
        return () => {};
      }
      const listener = (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response?: unknown) => void,
      ): boolean => {
        try {
          const result = handler(message, { tabId: sender.tab?.id, frameId: sender.frameId });
          if (result === undefined) return false;
          if (result instanceof Promise) {
            void result.then(
              (val) => sendResponse(val),
              (err) => sendResponse(toErrorResponse(err)),
            );
            return true;
          }
          sendResponse(result);
          return false;
        } catch (err) {
          sendResponse(toErrorResponse(err));
          return false;
        }
      };
      chrome.runtime.onMessage.addListener(listener);
      return () => chrome.runtime.onMessage.removeListener(listener);
    },
  };

  const hasOffscreenDocument = async (): Promise<boolean> => {
    if (typeof chrome === 'undefined') return false;
    const runtimeWithContexts = chrome.runtime as typeof chrome.runtime & {
      getContexts?: (filter: {
        contextTypes?: string[];
        documentUrls?: string[];
      }) => Promise<Array<{ contextType?: string }>>;
    };
    if (typeof runtimeWithContexts?.getContexts === 'function') {
      const contexts = await runtimeWithContexts.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [getUrl(offscreenPath)],
      });
      return contexts.length > 0;
    }
    const offscreenWithHas = chrome.offscreen as
      (typeof chrome.offscreen & { hasDocument?: () => Promise<boolean> }) | undefined;
    if (typeof offscreenWithHas?.hasDocument === 'function') {
      return offscreenWithHas.hasDocument();
    }
    return false;
  };

  return {
    id: 'extension',
    capabilities,
    getUrl,
    bus,

    alarms: {
      async create(name: string, spec: AlarmSpec): Promise<void> {
        if (!capabilities.alarms) return;
        const info: chrome.alarms.AlarmCreateInfo =
          spec.periodMinutes !== undefined
            ? {
                periodInMinutes: spec.periodMinutes,
                ...(spec.delayMinutes !== undefined ? { delayInMinutes: spec.delayMinutes } : {}),
              }
            : { delayInMinutes: spec.delayMinutes ?? 1 };
        await chrome.alarms.create(name, info);
      },
      async clear(name: string): Promise<void> {
        if (!capabilities.alarms) return;
        await chrome.alarms.clear(name);
      },
      async has(name: string): Promise<boolean> {
        if (!capabilities.alarms) return false;
        const alarm = await chrome.alarms.get(name);
        return alarm !== undefined;
      },
      onAlarm(handler: (name: string) => void): Unsubscribe {
        if (typeof chrome === 'undefined' || !chrome.alarms?.onAlarm) {
          return () => {};
        }
        const listener = (alarm: chrome.alarms.Alarm) => {
          handler(alarm.name);
        };
        chrome.alarms.onAlarm.addListener(listener);
        return () => chrome.alarms.onAlarm.removeListener(listener);
      },
    },

    notifications: {
      async show(spec: NotificationSpec): Promise<void> {
        if (!capabilities.notifications) return;
        if (spec.url) {
          notificationUrls.set(spec.id, spec.url);
        }
        await chrome.notifications.create(spec.id, {
          type: 'basic',
          iconUrl: getUrl('icon/128.png'),
          title: spec.title,
          message: spec.message,
        });
      },
      async clear(id: string): Promise<void> {
        notificationUrls.delete(id);
        if (!capabilities.notifications) return;
        await chrome.notifications.clear(id);
      },
      onClick(handler: (id: string) => void): Unsubscribe {
        if (typeof chrome === 'undefined' || !chrome.notifications?.onClicked) {
          return () => {};
        }
        const listener = (id: string) => {
          const url = notificationUrls.get(id);
          if (url && typeof chrome.tabs?.create === 'function') {
            void chrome.tabs.create({ url });
          }
          handler(id);
        };
        chrome.notifications.onClicked.addListener(listener);
        return () => chrome.notifications.onClicked.removeListener(listener);
      },
    },

    tabs: {
      async open(
        url: string,
        openOpts?: { background?: boolean; nextToTabId?: number },
      ): Promise<{ tabId: number }> {
        if (typeof chrome === 'undefined' || typeof chrome.tabs?.create !== 'function') {
          throw new Error('chrome.tabs.create is unavailable in this context');
        }
        let index: number | undefined;
        if (openOpts?.nextToTabId !== undefined && typeof chrome.tabs.get === 'function') {
          try {
            const ref = await chrome.tabs.get(openOpts.nextToTabId);
            if (typeof ref.index === 'number') {
              index = ref.index + 1;
            }
          } catch {
            // Reference tab may have closed; append normally.
          }
        }
        const tab = await chrome.tabs.create({
          url,
          active: !openOpts?.background,
          ...(index !== undefined ? { index } : {}),
        });
        return { tabId: tab.id ?? -1 };
      },

      async openSplit(url: string, tabId: number): Promise<boolean> {
        if (typeof chrome === 'undefined') return false;
        return (await openBesideTab(url, tabId)) === 'split';
      },
    },

    sidePanel: {
      async open(openOpts: { tabId?: number; path?: string }): Promise<boolean> {
        if (!capabilities.sidePanel) return false;
        try {
          if (openOpts.path && typeof chrome.sidePanel.setOptions === 'function') {
            await chrome.sidePanel.setOptions({
              ...(openOpts.tabId !== undefined ? { tabId: openOpts.tabId } : {}),
              path: openOpts.path,
              enabled: true,
            });
          }
          if (openOpts.tabId !== undefined) {
            await chrome.sidePanel.open({ tabId: openOpts.tabId });
            return true;
          }
          if (typeof chrome.windows?.getCurrent === 'function') {
            const win = await chrome.windows.getCurrent();
            if (win.id !== undefined) {
              await chrome.sidePanel.open({ windowId: win.id });
              return true;
            }
          }
          return false;
        } catch {
          return false;
        }
      },
    },

    offscreen: {
      async ensure(
        reason: 'DOM_PARSER' | 'WORKERS' | 'AUDIO_PLAYBACK',
        justification: string,
      ): Promise<void> {
        if (!capabilities.offscreen) return;
        if (await hasOffscreenDocument()) return;
        if (creatingOffscreen) {
          await creatingOffscreen;
          return;
        }
        creatingOffscreen = chrome.offscreen
          .createDocument({
            url: offscreenPath,
            reasons: [reason as chrome.offscreen.Reason],
            justification,
          })
          .finally(() => {
            creatingOffscreen = undefined;
          });
        await creatingOffscreen;
      },

      async close(): Promise<void> {
        if (!capabilities.offscreen) return;
        if (!(await hasOffscreenDocument())) return;
        await chrome.offscreen.closeDocument();
      },

      has: hasOffscreenDocument,
    },

    permissions: {
      async has(req: PermissionRequest): Promise<boolean> {
        if (typeof chrome === 'undefined' || typeof chrome.permissions?.contains !== 'function') {
          return false;
        }
        return Boolean(await chrome.permissions.contains(req as chrome.permissions.Permissions));
      },
      async request(req: PermissionRequest): Promise<boolean> {
        if (typeof chrome === 'undefined' || typeof chrome.permissions?.request !== 'function') {
          return false;
        }
        return Boolean(await chrome.permissions.request(req as chrome.permissions.Permissions));
      },
      async remove(req: PermissionRequest): Promise<boolean> {
        if (typeof chrome === 'undefined' || typeof chrome.permissions?.remove !== 'function') {
          return false;
        }
        return Boolean(await chrome.permissions.remove(req as chrome.permissions.Permissions));
      },
    },

    headers: {
      async setRules(rules: readonly HeaderRule[]): Promise<void> {
        if (!capabilities.headerRewrite || rules.length === 0) return;
        const removeRuleIds = rules.map((r) => r.id);
        const addRules = rules.map(headerRuleToDnrRule);
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds,
          addRules,
        });
      },
      async removeRules(ids: readonly number[]): Promise<void> {
        if (!capabilities.headerRewrite || ids.length === 0) return;
        await chrome.declarativeNetRequest.updateSessionRules({
          removeRuleIds: [...ids],
        });
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Combined Services factory
// ---------------------------------------------------------------------------

export interface ExtensionServicesOptions extends ChromePlatformOptions {
  dbName?: string;
  jobChannelName?: string;
}

export async function createExtensionServices(
  opts: ExtensionServicesOptions = {},
): Promise<Services> {
  const clock = createChromeClock();
  const ids = createChromeIdGenerator(clock);
  const net = createChromeNetAdapter();
  const platform = createChromePlatformAdapter(opts);

  const hasChromeStorage =
    typeof chrome !== 'undefined' &&
    typeof chrome.storage?.sync?.get === 'function' &&
    typeof chrome.storage?.local?.get === 'function';

  const settings = hasChromeStorage
    ? createSettingsStore({
        sync: chrome.storage.sync as unknown as StorageAreaLike,
        local: chrome.storage.local as unknown as StorageAreaLike,
        onChanged: chrome.storage.onChanged as unknown as StorageChangeListenerLike | undefined,
      })
    : createHostSettingsStore();

  if (!hasChromeStorage) {
    platform.permissions.has = (req) => callHost<boolean>({ __nwHost: 'permissions.has', req });
    platform.notifications.show = async (spec) => {
      await callHost({ __nwHost: 'notifications.show', spec });
    };
    platform.capabilities.notifications = true;
  }

  const storage = await createIdbStorage({
    name: opts.dbName,
    clock,
    ids,
    settings,
    jobChannelName: opts.jobChannelName ?? 'newswire-jobs',
  });

  return { clock, ids, storage, net, platform };
}
