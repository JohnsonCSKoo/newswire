/**
 * Thin content-script adapter isolating all `chrome.*` APIs:
 *  - `chrome.runtime.sendMessage` (typed against `RequestMap`)
 *  - `chrome.storage.sync` (settings read/write + `onChanged` subscription)
 *  - read state, filter rules and user notes, via the service worker (`state.*`)
 *  - the settings page, opened by the service worker (`options.open`)
 *
 * Gracefully degrades to in-memory / localStorage fallbacks when `chrome` is
 * absent (e.g. jsdom unit tests).
 */

import type {
  ChatPortEvent,
  ChatPortRequest,
  ErrorResponse,
  RequestMap,
  RequestType,
  ResponseOf,
} from '@core/messages';
import {
  defaultSettings,
  migrateSettings,
  packSettings,
  readSyncSettings,
  SETTINGS_SYNC_KEY,
  unpackSettings,
} from '@core/settings';
import type {
  ColorScheme,
  FilterRule,
  ItemId,
  ReadState,
  Settings,
  Story,
  UserNote,
} from '@core/types';
import { askOverPort } from '@ui/ai';

export type LocalState = ResponseOf<'state.load'>;

export const SETTINGS_STORAGE_KEY = SETTINGS_SYNC_KEY;
const THEME_HINT_KEY = 'newswire.themeHint';
const CLASSIC_MODE_KEY = 'newswire.classicMode';
const WELCOME_DISMISSED_KEY = 'newswire.welcomeDismissed';

export interface EarlyThemeHint {
  themeMode: ColorScheme;
  bg?: string;
}

export interface RuntimeClient {
  sendMessage<T extends RequestType>(type: T, req: RequestMap[T]['req']): Promise<ResponseOf<T>>;
  /** Streams one chat answer. The returned function stops the model. */
  askChat(req: ChatPortRequest, onEvent: (event: ChatPortEvent) => void): () => void;
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
  subscribeSettings(cb: (settings: Settings) => void): () => void;
  /** Read state for `storyIds`, plus filter rules and user notes. Empty state on failure. */
  loadState(req: RequestMap['state.load']['req']): Promise<LocalState>;
  /** Merges `patch` into the stored record. */
  patchReadState(storyId: ItemId, patch: Partial<ReadState>, story?: Story): Promise<void>;
  openOptionsPage(): void;
}

function hasChromeRuntime(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.runtime?.sendMessage === 'function';
}

function hasChromeStorageSync(): boolean {
  return typeof chrome !== 'undefined' && typeof chrome.storage?.sync?.get === 'function';
}

function isErrorResponse(value: unknown): value is ErrorResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__error' in value &&
    typeof (value as ErrorResponse).__error?.message === 'string'
  );
}

/** Reads synchronous early theme hint to avoid white flash at document_start. */
export function readEarlyThemeHint(): EarlyThemeHint | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(THEME_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<EarlyThemeHint>;
    if (
      parsed.themeMode === 'auto' ||
      parsed.themeMode === 'light' ||
      parsed.themeMode === 'dark'
    ) {
      return {
        themeMode: parsed.themeMode,
        ...(typeof parsed.bg === 'string' ? { bg: parsed.bg } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Persists lightweight theme hint for immediate application on next page load. */
export function writeEarlyThemeHint(themeMode: ColorScheme, bg?: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const payload: EarlyThemeHint = bg ? { themeMode, bg } : { themeMode };
    window.localStorage.setItem(THEME_HINT_KEY, JSON.stringify(payload));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

/** Reads session-scoped Classic HN toggle preference. */
export function readClassicModeHint(): boolean {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    return window.sessionStorage.getItem(CLASSIC_MODE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Stores session-scoped Classic HN toggle preference. */
export function writeClassicModeHint(classic: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (classic) {
      window.sessionStorage.setItem(CLASSIC_MODE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(CLASSIC_MODE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/** Reads whether the user already completed or skipped the first-run welcome picker. */
export function readWelcomeDismissed(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(WELCOME_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Marks the first-run welcome picker as completed or skipped. */
export function writeWelcomeDismissed(dismissed = true): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (dismissed) {
      window.localStorage.setItem(WELCOME_DISMISSED_KEY, '1');
    } else {
      window.localStorage.removeItem(WELCOME_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Creates a production `RuntimeClient` backed by `chrome.runtime` and `chrome.storage`,
 * with automatic in-memory fallback when running outside an extension context.
 */
export function createRuntimeClient(): RuntimeClient {
  let memorySettings: Settings = defaultSettings();
  const memoryListeners = new Set<(settings: Settings) => void>();

  async function sendMessage<T extends RequestType>(
    type: T,
    req: RequestMap[T]['req'],
  ): Promise<ResponseOf<T>> {
    if (!hasChromeRuntime()) {
      throw new Error(`Extension runtime unavailable for message "${type}".`);
    }
    const response: unknown = await chrome.runtime.sendMessage({ type, ...req });
    if (isErrorResponse(response)) {
      const err = new Error(response.__error.message);
      err.name = response.__error.name || 'RuntimeError';
      throw err;
    }
    return response as ResponseOf<T>;
  }

  return {
    sendMessage,
    askChat: askOverPort,

    async loadSettings(): Promise<Settings> {
      if (!hasChromeStorageSync()) {
        return structuredClone(memorySettings);
      }
      try {
        const raw = await readSyncSettings(chrome.storage.sync);
        if (!raw) return defaultSettings();
        const migrated = migrateSettings(raw);
        memorySettings = migrated.settings;
        return structuredClone(migrated.settings);
      } catch {
        return defaultSettings();
      }
    },

    async saveSettings(settings: Settings): Promise<void> {
      const copy = structuredClone(settings);
      memorySettings = copy;
      for (const cb of memoryListeners) {
        cb(structuredClone(copy));
      }
      if (hasChromeStorageSync()) await chrome.storage.sync.set(packSettings(copy, Date.now()));
    },

    subscribeSettings(cb: (settings: Settings) => void): () => void {
      memoryListeners.add(cb);
      let chromeListener:
        | ((changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void)
        | undefined;
      if (
        typeof chrome !== 'undefined' &&
        typeof chrome.storage?.onChanged?.addListener === 'function'
      ) {
        chromeListener = (changes, areaName) => {
          if (areaName !== 'sync') return;
          const nextRaw = changes[SETTINGS_STORAGE_KEY]?.newValue;
          if (!nextRaw) return;
          void unpackSettings(nextRaw, chrome.storage.sync)
            .then((raw) => {
              memorySettings = migrateSettings(raw).settings;
              cb(structuredClone(memorySettings));
            })
            .catch(() => undefined);
        };
        chrome.storage.onChanged.addListener(chromeListener);
      }
      return () => {
        memoryListeners.delete(cb);
        if (
          chromeListener &&
          typeof chrome !== 'undefined' &&
          typeof chrome.storage?.onChanged?.removeListener === 'function'
        ) {
          chrome.storage.onChanged.removeListener(chromeListener);
        }
      };
    },

    async loadState(req): Promise<LocalState> {
      try {
        return await sendMessage('state.load', req);
      } catch {
        return { readStates: {}, filterRules: [], userNotes: {} };
      }
    },

    async patchReadState(storyId, patch, story): Promise<void> {
      try {
        await sendMessage('state.patch-read', { storyId, patch, ...(story ? { story } : {}) });
      } catch {
        // The page keeps working; the change just is not remembered.
      }
    },

    openOptionsPage(): void {
      // Content scripts have no `runtime.openOptionsPage`, and Chrome blocks opening
      // the options URL from a web page, so the service worker has to do it.
      sendMessage('options.open', {}).catch((err: unknown) => {
        console.warn('[newswire] could not open settings', err);
      });
    },
  };
}

/** Creates an isolated in-memory `RuntimeClient` for unit tests. */
export function createMemoryRuntimeClient(opts?: {
  settings?: Settings;
  readStates?: Record<ItemId, ReadState>;
  filterRules?: FilterRule[];
  userNotes?: Record<string, UserNote>;
  onMessage?: <T extends RequestType>(
    type: T,
    req: RequestMap[T]['req'],
  ) => Promise<ResponseOf<T>> | ResponseOf<T>;
  onOpenOptions?: () => void;
  onAskChat?: RuntimeClient['askChat'];
}): RuntimeClient {
  let settings = structuredClone(opts?.settings ?? defaultSettings());
  const readStates: Record<ItemId, ReadState> = structuredClone(opts?.readStates ?? {});
  const filterRules: FilterRule[] = structuredClone(opts?.filterRules ?? []);
  const userNotes: Record<string, UserNote> = structuredClone(opts?.userNotes ?? {});
  const subs = new Set<(s: Settings) => void>();

  return {
    async sendMessage<T extends RequestType>(
      type: T,
      req: RequestMap[T]['req'],
    ): Promise<ResponseOf<T>> {
      if (opts?.onMessage) {
        return await opts.onMessage(type, req);
      }
      throw new Error(`Unhandled test message: ${type}`);
    },
    askChat(req, onEvent) {
      return opts?.onAskChat?.(req, onEvent) ?? (() => undefined);
    },
    async loadSettings() {
      return structuredClone(settings);
    },
    async saveSettings(next) {
      settings = structuredClone(next);
      for (const cb of subs) cb(structuredClone(settings));
    },
    subscribeSettings(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async loadState() {
      return structuredClone({ readStates, filterRules, userNotes });
    },
    async patchReadState(storyId, patch) {
      readStates[storyId] = {
        read: false,
        ...readStates[storyId],
        ...structuredClone(patch),
        storyId,
        updatedAt: Date.now(),
      };
    },
    openOptionsPage() {
      opts?.onOpenOptions?.();
    },
  };
}
