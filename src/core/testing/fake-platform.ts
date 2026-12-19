import type {
  AlarmSpec,
  HeaderRule,
  MessageBus,
  NotificationSpec,
  PermissionRequest,
  PlatformAdapter,
  PlatformCapabilities,
  Unsubscribe,
} from '../adapters';

type Handler<A extends unknown[], R = void> = (...args: A) => R;

function emitter<A extends unknown[]>() {
  const hs = new Set<Handler<A>>();
  return {
    on(h: Handler<A>): Unsubscribe {
      hs.add(h);
      return () => hs.delete(h);
    },
    emit(...a: A) {
      for (const h of hs) h(...a);
    },
  };
}

/** Records every call; `capabilities` can be overridden per test. */
export class FakePlatform implements PlatformAdapter {
  readonly id = 'memory';
  capabilities: PlatformCapabilities;
  readonly log: Array<{ api: string; args: unknown[] }> = [];

  private alarmSet = new Map<string, AlarmSpec>();
  private alarmEv = emitter<[string]>();
  private notifEv = emitter<[string]>();
  private msgHandlers = new Set<(m: unknown, s: { tabId?: number; frameId?: number }) => unknown>();
  private granted = new Set<string>();
  private offscreenOpen = false;
  headerRules: HeaderRule[] = [];

  constructor(caps: Partial<PlatformCapabilities> = {}) {
    this.capabilities = {
      offscreen: true,
      sidePanel: true,
      nativeSplit: false,
      alarms: true,
      notifications: true,
      headerRewrite: true,
      builtinAi: false,
      ...caps,
    };
  }

  private rec(api: string, ...args: unknown[]) {
    this.log.push({ api, args });
  }

  getUrl(path: string): string {
    return `chrome-extension://fake-id/${path.replace(/^\//, '')}`;
  }

  bus: MessageBus = {
    request: async <Res>(message: unknown) => {
      this.rec('bus.request', message);
      for (const h of this.msgHandlers) {
        const r = await h(message, {});
        if (r !== undefined) return r as Res;
      }
      return undefined as Res;
    },
    broadcast: (message) => {
      this.rec('bus.broadcast', message);
      for (const h of this.msgHandlers) void h(message, {});
    },
    onMessage: (h) => {
      this.msgHandlers.add(h);
      return () => this.msgHandlers.delete(h);
    },
  };

  alarms = {
    create: async (name: string, spec: AlarmSpec) => {
      this.rec('alarms.create', name, spec);
      this.alarmSet.set(name, spec);
    },
    clear: async (name: string) => {
      this.alarmSet.delete(name);
    },
    has: async (name: string) => this.alarmSet.has(name),
    onAlarm: (h: (name: string) => void) => this.alarmEv.on(h),
  };
  /** Test helper: fire an alarm. */
  fireAlarm(name: string) {
    this.alarmEv.emit(name);
  }

  notifications = {
    show: async (spec: NotificationSpec) => {
      this.rec('notifications.show', spec);
    },
    clear: async (id: string) => {
      this.rec('notifications.clear', id);
    },
    onClick: (h: (id: string) => void) => this.notifEv.on(h),
  };
  clickNotification(id: string) {
    this.notifEv.emit(id);
  }

  tabs = {
    open: async (url: string, opts?: { background?: boolean; nextToTabId?: number }) => {
      this.rec('tabs.open', url, opts);
      return { tabId: this.log.length };
    },
    openSplit: async (url: string, tabId: number) => {
      this.rec('tabs.openSplit', url, tabId);
      return this.capabilities.nativeSplit;
    },
  };

  sidePanel = {
    open: async (opts: { tabId?: number; path?: string }) => {
      this.rec('sidePanel.open', opts);
      return this.capabilities.sidePanel;
    },
  };

  offscreen = {
    ensure: async (reason: string, justification: string) => {
      this.rec('offscreen.ensure', reason, justification);
      this.offscreenOpen = true;
    },
    close: async () => {
      this.offscreenOpen = false;
    },
    has: async () => this.offscreenOpen,
  };

  permissions = {
    has: async (req: PermissionRequest) =>
      [...(req.origins ?? []), ...(req.permissions ?? [])].every((p) => this.granted.has(p)),
    request: async (req: PermissionRequest) => {
      this.rec('permissions.request', req);
      for (const p of [...(req.origins ?? []), ...(req.permissions ?? [])]) this.granted.add(p);
      return true;
    },
    remove: async (req: PermissionRequest) => {
      for (const p of [...(req.origins ?? []), ...(req.permissions ?? [])]) this.granted.delete(p);
      return true;
    },
  };

  headers = {
    setRules: async (rules: readonly HeaderRule[]) => {
      this.rec('headers.setRules', rules);
      const ids = new Set(rules.map((r) => r.id));
      this.headerRules = [...this.headerRules.filter((r) => !ids.has(r.id)), ...rules];
    },
    removeRules: async (ids: readonly number[]) => {
      this.headerRules = this.headerRules.filter((r) => !ids.includes(r.id));
    },
  };
}
