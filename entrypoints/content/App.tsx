import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { feedRefToUrl } from '@core/hn/parse';
import {
  BUILTIN_PRESETS,
  defaultSettings,
  resolveEffective,
  resolveSettings,
  validateCustomCss,
} from '@core/settings';
import type {
  FeedKind,
  FeedPage,
  ItemId,
  OpaqueAction,
  ParsedPage,
  ReplyForm,
  Settings,
  SettingsPatch,
  Story,
  Summary,
  Thread,
} from '@core/types';
import { planReadingLadder } from '@features/reader';
import {
  AlertIcon,
  applyPresetToRoot,
  Brand,
  Button,
  CommandPalette,
  COPY,
  ErrorState,
  pushToast,
  SearchIcon,
  SettingsIcon,
  ToastHost,
  useColorScheme,
  type CommandItem,
} from '@ui/design-system';
import { ChatPanel, useChats, type ChatClient, type ChatTarget } from '@ui/ai';
import { buildDefaultCommands, FeedView, type FeedTabId } from '@ui/feed';
import {
  InlineReader,
  isLongTextPost,
  SplitReaderView,
  storyToTextPost,
  SummaryPanel,
} from '@ui/reader';
import { activeTopics, isOutsideTopics } from '@features/topics';
import { ThreadView } from '@ui/thread';
import { fetchThread } from './fetch-thread';
import { executeActionHref, loadReplyForm, submitReplyForm } from './hn-actions';
import { canReadInline, chooseOpenTarget, NARROW_PX, splitDirection } from './open-story';
import {
  createRuntimeClient,
  readClassicModeHint,
  readWelcomeDismissed,
  writeClassicModeHint,
  writeEarlyThemeHint,
  writeWelcomeDismissed,
  type RuntimeClient,
} from './runtime-client';
import { isHiddenBySettings, withoutTracking } from './page-settings';
import { TAB_TO_FEED_KIND, Topbar } from './Topbar';
import { useArticles } from './use-articles';
import { useFeedPages } from './use-feed-pages';
import { useStoryState } from './use-story-state';
import { useTopics } from './use-topics';
import { WelcomeModal } from './WelcomeModal';

export interface AppProps {
  parsed: ParsedPage;
  /** Shadow DOM root container where preset attributes and CSS variables are applied. */
  rootEl?: HTMLElement | null;
  /** Optional style element inside Shadow DOM for validated user custom CSS. */
  customCssEl?: HTMLStyleElement | null;
  /** Injected runtime client (chrome.* wrapper or in-memory fake for tests). */
  client?: RuntimeClient;
  /** Optional initial settings (useful in tests). */
  initialSettings?: Settings;
  /** Called whenever Classic HN / passthrough mode changes so host page visibility updates. */
  onClassicModeChange?: (classic: boolean) => void;
  /** Optional navigation hook (defaults to `window.location.assign`). */
  onNavigate?: (url: string) => void;
  /** Opens the first-run preset & defaults setup dialog when no setup choice is recorded yet. */
  enableFirstRunWelcome?: boolean;
}

const chatKey = (target: ChatTarget) => `${target.kind}:${target.id}`;

const commentIdsByThread = new WeakMap<Thread, ReadonlySet<ItemId>>();
function commentIdsOf(thread: Thread): ReadonlySet<ItemId> {
  let ids = commentIdsByThread.get(thread);
  if (!ids) {
    ids = new Set(thread.comments.map((c) => c.id));
    commentIdsByThread.set(thread, ids);
  }
  return ids;
}

interface SummaryFetchState {
  loading: boolean;
  summary: Summary | null;
  error: string | null;
}

type LocalList = 'saved' | 'offline';

interface LocalListState {
  list: LocalList;
  stories: Story[] | null;
  error: string | null;
}

const LIST_HASH_PREFIX = '#newswire-';
const PLAN_POLL_MS = 1500;
const SPLIT_SAVE_DELAY_MS = 600;
const QUEUE_SETTLE_MS = 120;
/** Matches the width under which `reader.css` hides the story rail. */
const RAIL_MIN_VIEWPORT_PX = 961;

/** `tabs.createSplit` shipped in Chrome 155. Content scripts cannot see `chrome.tabs`. */
function readingCapabilities() {
  const major = Number(/Chrome\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0);
  return { nativeSplit: major >= 155, sidePanel: major >= 116 };
}

function readLocalListHash(): LocalList | null {
  const name = window.location.hash.slice(LIST_HASH_PREFIX.length);
  return window.location.hash.startsWith(LIST_HASH_PREFIX) &&
    (name === 'saved' || name === 'offline')
    ? name
    : null;
}

function openTab(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

function feedKindToTab(kind: FeedKind | undefined): FeedTabId {
  switch (kind) {
    case 'new':
      return 'new';
    case 'best':
      return 'best';
    case 'ask':
      return 'ask';
    case 'show':
      return 'show';
    case 'jobs':
      return 'jobs';
    default:
      return 'top';
  }
}

function isRouteDisabled(url: string, disabledRoutes: readonly string[]): boolean {
  if (!disabledRoutes.length) return false;
  try {
    const pathname = new URL(url, 'https://news.ycombinator.com').pathname;
    return disabledRoutes.some((route) => {
      const normalized = route.trim();
      if (!normalized) return false;
      return pathname === normalized || pathname.startsWith(`${normalized}/`);
    });
  } catch {
    return false;
  }
}

export function App({
  parsed: rawPage,
  rootEl,
  customCssEl,
  client: injectedClient,
  initialSettings,
  onClassicModeChange,
  onNavigate,
  enableFirstRunWelcome = false,
}: AppProps) {
  const client = useMemo(() => injectedClient ?? createRuntimeClient(), [injectedClient]);

  const [settings, setSettings] = useState<Settings>(() => initialSettings ?? defaultSettings());
  const [settingsReady, setSettingsReady] = useState(Boolean(initialSettings));
  const stripTracking = useMemo(
    () => resolveSettings(settings).privacy.stripTrackingParams,
    [settings],
  );
  const parsed = useMemo(
    () => (stripTracking ? withoutTracking(rawPage) : rawPage),
    [rawPage, stripTracking],
  );
  const [cachedStoryIds, setCachedStoryIds] = useState<Set<ItemId>>(() => new Set());
  const [cacheProgress, setCacheProgress] = useState<{ done: number; total: number } | null>(null);
  const [classicMode, setClassicMode] = useState<boolean>(() => readClassicModeHint());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [driftDismissed, setDriftDismissed] = useState(false);

  // Feed
  const [localList, setLocalList] = useState<LocalListState | null>(null);
  const [expandedInlineIds, setExpandedInlineIds] = useState<Set<ItemId>>(() => new Set());
  const [inlineSummaryOpen, setInlineSummaryOpen] = useState<Record<ItemId, boolean>>({});
  const [summaryMap, setSummaryMap] = useState<Record<string, SummaryFetchState>>({});

  // Split view: over the feed (`splitStory`), or beside the thread on item pages.
  const [splitStory, setSplitStory] = useState<Story | null>(null);
  const [splitThread, setSplitThread] = useState<Thread | null>(null);
  const [splitThreadError, setSplitThreadError] = useState<string | null>(null);
  const [threadSplitOpen, setThreadSplitOpen] = useState(false);
  const splitStoryIdRef = useRef<ItemId | null>(null);
  /** Article open in Chrome's own split view, beside this tab. */
  const [besideUrl, setBesideUrl] = useState<string | null>(null);
  const visibleStoriesRef = useRef<Story[]>([]);
  /** The feed as it was when the split view opened: reading a story can drop it from the feed. */
  const [splitQueue, setSplitQueue] = useState<Story[]>([]);

  // Thread
  const [threadSummaryOpen, setThreadSummaryOpen] = useState(false);
  const [articleSummaryOpen, setArticleSummaryOpen] = useState(false);
  const [highlightedCommentId, setHighlightedCommentId] = useState<ItemId | null>(null);
  const [summaryAutoOpenMap, setSummaryAutoOpenMap] = useState<Record<string, boolean>>({});
  const summaryMapRef = useRef(summaryMap);
  summaryMapRef.current = summaryMap;
  /** Summaries belonging to the story on screen; late lookups for other stories stay closed. */
  const visibleSummaryKeysRef = useRef<Set<string>>(new Set());
  const dismissedSummaryRef = useRef<Set<string>>(new Set());

  const pageStoryIds = useMemo(
    () => parsed.feed?.stories.map((s) => s.id) ?? (parsed.thread ? [parsed.thread.story.id] : []),
    [parsed],
  );
  const storyState = useStoryState(client, pageStoryIds, parsed.viewer?.username);
  const { readStates, filterRules, userNotes, recordVisit, update: updateReadState } = storyState;
  const articles = useArticles(client);
  const { load: loadArticle } = articles;

  const scheme = useColorScheme(
    useMemo(() => resolveSettings(settings).appearance.themeMode, [settings]),
  );
  const viewportWidth = useViewportWidth();
  const isWide = viewportWidth >= NARROW_PX;
  const capabilities = useMemo(readingCapabilities, []);

  const effective = useMemo(() => resolveEffective(settings, scheme), [settings, scheme]);
  const allPresets = useMemo(
    () => [...BUILTIN_PRESETS, ...settings.userPresets],
    [settings.userPresets],
  );

  // Determine whether this page is supported for full takeover or passthrough to Classic HN.
  const isTakeoverPage =
    (parsed.kind === 'feed' && Boolean(parsed.feed)) ||
    (parsed.kind === 'item' && Boolean(parsed.thread));
  const routeDisabled = isRouteDisabled(parsed.url, effective.settings.advanced.disabledRoutes);
  const isClassicActive =
    classicMode || effective.settings.advanced.safeMode || routeDisabled || !isTakeoverPage;

  // Notify mount layer whenever Classic HN / passthrough mode changes.
  useLayoutEffect(() => {
    onClassicModeChange?.(isClassicActive);
  }, [isClassicActive, onClassicModeChange]);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const ownWrites = useRef(new Set<number>());

  useEffect(() => {
    let active = true;
    void client.loadSettings().then((loaded) => {
      if (!active) return;
      setSettings(loaded);
      setSettingsReady(true);
    });
    const unsub = client.subscribeSettings((next) => {
      if (!active) return;
      // Chrome echoes every save; a late echo must not undo the change made after it.
      const stale =
        ownWrites.current.has(next.updatedAt) && next.updatedAt !== settingsRef.current.updatedAt;
      if (!stale) setSettings(next);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [client]);

  // First-run welcome setup sheet (skippable, never shown again once dismissed or configured)
  const welcomeCheckedRef = useRef(false);
  useEffect(() => {
    if (!enableFirstRunWelcome || !settingsReady || isClassicActive) return;
    if (welcomeCheckedRef.current) return;
    welcomeCheckedRef.current = true;
    const hasConfigured =
      readWelcomeDismissed() ||
      settings.updatedAt > 0 ||
      settings.userPresets.length > 0 ||
      Object.values(settings.overrides).some((group) => Object.keys(group ?? {}).length > 0);
    if (!hasConfigured) setWelcomeOpen(true);
  }, [enableFirstRunWelcome, settingsReady, settings, isClassicActive]);

  /** Merges `patch` into the user's overrides and saves. */
  const overrideSettings = useCallback(
    (patch: SettingsPatch) => {
      const overrides: SettingsPatch = { ...settingsRef.current.overrides };
      for (const [group, values] of Object.entries(patch)) {
        const key = group as keyof SettingsPatch;
        Object.assign(overrides, { [key]: { ...overrides[key], ...values } });
      }
      const updatedAt = Math.max(Date.now(), settingsRef.current.updatedAt + 1);
      ownWrites.current.add(updatedAt);
      const next: Settings = { ...settingsRef.current, overrides, updatedAt };
      settingsRef.current = next;
      setSettings(next);
      client.saveSettings(next).catch(() => {
        pushToast({ message: 'Could not save that setting.', tone: 'danger' });
      });
    },
    [client],
  );

  useLayoutEffect(() => {
    if (rootEl) {
      applyPresetToRoot(rootEl, effective.preset, { scheme, extraTokens: effective.cssVars });
      const bg =
        effective.cssVars['--nw-bg'] ?? getComputedStyle(rootEl).getPropertyValue('--nw-bg').trim();
      if (settingsReady) writeEarlyThemeHint(scheme, bg || undefined);
    }
    if (customCssEl) {
      const check = effective.customCss ? validateCustomCss(effective.customCss) : undefined;
      customCssEl.textContent = check?.ok ? check.value : '';
    }
  }, [effective, scheme, settingsReady, rootEl, customCssEl]);

  // On thread pages, auto-open split view if preset/settings prefer split mode and story has URL or long body text.
  useEffect(() => {
    const threadStory = parsed.thread?.story;
    if (
      settingsReady &&
      parsed.kind === 'item' &&
      (threadStory?.url || isLongTextPost(threadStory)) &&
      effective.settings.reading.openMode === 'inpage-split'
    ) {
      setThreadSplitOpen(true);
    }
  }, [settingsReady, parsed.kind, parsed.thread?.story, effective.settings.reading.openMode]);

  const refreshCacheStatus = useCallback(
    async (storyIds: ItemId[]) => {
      if (storyIds.length === 0) return;
      try {
        const status = await client.sendMessage('cache.status', { storyIds });
        const cached = storyIds.filter((id) => status[id]?.thread);
        setCachedStoryIds((prev) => new Set([...prev, ...cached]));
      } catch {
        // Badges are optional.
      }
    },
    [client],
  );

  useEffect(() => {
    void refreshCacheStatus(pageStoryIds);
  }, [pageStoryIds, refreshCacheStatus]);

  const { loadMore } = storyState;
  const prepareStories = useCallback(
    async (storyIds: ItemId[]) => {
      void refreshCacheStatus(storyIds);
      await loadMore(storyIds);
    },
    [loadMore, refreshCacheStatus],
  );
  const feedPages = useFeedPages(parsed.feed, parsed.url, prepareStories);
  /** Every loaded story, cleaned the same way as the first page. */
  const loadedFeed = useMemo(
    () =>
      feedPages.feed && stripTracking
        ? withoutTracking({ ...parsed, feed: feedPages.feed }).feed
        : feedPages.feed,
    [feedPages.feed, parsed, stripTracking],
  );

  // Record visits only once the stored state is in, so "new since last visit" has a baseline.
  const trackReads =
    effective.settings.threads.readTracking !== 'off' &&
    effective.settings.privacy.trackReadHistory;
  useEffect(() => {
    if (!storyState.loaded || !settingsReady || !trackReads) return;
    if (parsed.kind === 'item' && parsed.thread) recordVisit(parsed.thread);
    if (splitThread) recordVisit(splitThread);
  }, [storyState.loaded, settingsReady, trackReads, parsed, splitThread, recordVisit]);

  const navigateTo = useCallback(
    (url: string) => {
      if (onNavigate) {
        onNavigate(url);
        return;
      }
      if (typeof window !== 'undefined') {
        window.location.assign(url);
      }
    },
    [onNavigate],
  );

  const handleToggleClassic = useCallback(() => {
    setClassicMode((prev) => {
      const next = !prev;
      writeClassicModeHint(next);
      return next;
    });
  }, []);

  const handlePresetChange = useCallback(
    (presetId: string) => {
      overrideSettings({ appearance: { presetId } });
      const name = allPresets.find((p) => p.id === presetId)?.name ?? presetId;
      pushToast({ message: `Preset: ${name}`, tone: 'default' });
    },
    [allPresets, overrideSettings],
  );

  const handleToggleDarkMode = useCallback(() => {
    overrideSettings({ appearance: { themeMode: scheme === 'dark' ? 'light' : 'dark' } });
  }, [overrideSettings, scheme]);

  const aiConfigured = effective.settings.ai.provider !== 'off';
  const inFlightSummariesRef = useRef<Set<string>>(new Set());

  const { useChat: chatEnabled, chatProvider } = effective.settings.ai;
  const chatConfigured = chatProvider === 'same' ? aiConfigured : true;
  const [openChats, setOpenChats] = useState<Record<string, boolean>>({});
  const chatClient = useMemo<ChatClient>(
    () => ({ prepare: (req) => client.sendMessage('chat.prepare', req), ask: client.askChat }),
    [client],
  );
  const chatWith = useChats(chatClient);

  const setChatOpen = useCallback((target: ChatTarget, open: boolean) => {
    setOpenChats((prev) => ({ ...prev, [chatKey(target)]: open }));
  }, []);

  /** Button props and panel for asking about one article or thread. */
  const chatParts = (target: ChatTarget, thread?: Thread) => {
    if (!chatEnabled) return { chatOpen: false, chatSlot: null };
    const chatOpen = Boolean(openChats[chatKey(target)]);
    return {
      onAskAi: () => setChatOpen(target, !chatOpen),
      chatOpen,
      chatSlot: chatOpen ? (
        <ChatPanel
          key={chatKey(target)}
          chat={chatWith(target)}
          targetKind={target.kind}
          configured={chatConfigured}
          commentIds={thread ? commentIdsOf(thread) : undefined}
          onJumpToComment={(id) => setHighlightedCommentId(id)}
          onConfigure={() => client.openOptionsPage()}
          onClose={() => setChatOpen(target, false)}
        />
      ) : null,
    };
  };

  const fetchSummary = useCallback(
    async (
      targetKind: 'article' | 'thread',
      targetId: string,
      opts?: boolean | { refresh?: boolean; detail?: 'full' },
    ) => {
      if (!aiConfigured) return;
      const refresh = typeof opts === 'boolean' ? opts : Boolean(opts?.refresh);
      const detail = typeof opts === 'boolean' ? undefined : opts?.detail;
      const key = `${targetKind}:${targetId}`;
      if (inFlightSummariesRef.current.has(key)) return;
      inFlightSummariesRef.current.add(key);
      setSummaryAutoOpenMap((prev) => (prev[key] ? { ...prev, [key]: false } : prev));
      setSummaryMap((prev) => ({
        ...prev,
        [key]: { loading: true, summary: prev[key]?.summary ?? null, error: null },
      }));
      try {
        const summary = await client.sendMessage('summary.get', {
          targetKind,
          targetId,
          kind: 'tldr',
          ...(refresh ? { refresh: true } : {}),
          ...(detail ? { detail } : {}),
        });
        if (!summary) {
          setSummaryMap((prev) => ({
            ...prev,
            [key]: {
              loading: false,
              summary: prev[key]?.summary ?? null,
              error: COPY.summary.emptyError,
            },
          }));
          return;
        }
        setSummaryMap((prev) => ({
          ...prev,
          [key]: { loading: false, summary, error: null },
        }));
      } catch (err) {
        setSummaryMap((prev) => ({
          ...prev,
          [key]: {
            loading: false,
            summary: prev[key]?.summary ?? null,
            error: err instanceof Error ? err.message : 'Could not generate summary.',
          },
        }));
      } finally {
        inFlightSummariesRef.current.delete(key);
      }
    },
    [aiConfigured, client],
  );

  const checkCachedSummary = useCallback(
    async (targetKind: 'article' | 'thread', targetId: string, inlineStoryId?: ItemId) => {
      if (!settingsReady || !effective.settings.ai.showSavedSummaries) return;
      const { useArticleSummary, useThreadSummary } = effective.settings.ai;
      if (!(targetKind === 'thread' ? useThreadSummary : useArticleSummary)) return;
      const key = `${targetKind}:${targetId}`;
      try {
        if (!summaryMapRef.current[key]?.summary) {
          const cached = await client.sendMessage('summary.cached', {
            targetKind,
            targetId,
            kind: 'tldr',
          });
          if (
            !cached ||
            typeof cached !== 'object' ||
            typeof cached.text !== 'string' ||
            typeof cached.provider !== 'string'
          ) {
            return;
          }
          setSummaryMap((prev) =>
            prev[key]?.summary || prev[key]?.loading
              ? prev
              : { ...prev, [key]: { loading: false, summary: cached, error: null } },
          );
        }
        if (dismissedSummaryRef.current.has(key)) return;
        if (inlineStoryId === undefined && !visibleSummaryKeysRef.current.has(key)) return;
        setSummaryAutoOpenMap((prev) => ({ ...prev, [key]: true }));
        if (inlineStoryId !== undefined) {
          setInlineSummaryOpen((prev) => ({ ...prev, [inlineStoryId]: true }));
        } else if (targetKind === 'thread') {
          setThreadSummaryOpen(true);
        } else {
          setArticleSummaryOpen(true);
        }
      } catch {
        // Cached lookup is best-effort and never surfaces errors.
      }
    },
    [client, effective.settings.ai, settingsReady],
  );

  const shownStory = splitStory ?? parsed.thread?.story;
  visibleSummaryKeysRef.current = new Set(
    shownStory
      ? [`thread:${shownStory.id}`, `article:${shownStory.url || String(shownStory.id)}`]
      : [],
  );

  // Auto-open saved summaries when a thread or split view is opened (never for feed rows).
  useEffect(() => {
    if (!settingsReady || !effective.settings.ai.showSavedSummaries) return;
    if (parsed.kind === 'item' && parsed.thread) {
      void checkCachedSummary('thread', String(parsed.thread.story.id));
      if (threadSplitOpen && parsed.thread.story.url) {
        void checkCachedSummary('article', parsed.thread.story.url);
      }
    }
    if (splitStory) {
      void checkCachedSummary('thread', String(splitStory.id));
      if (splitStory.url) {
        void checkCachedSummary('article', splitStory.url);
      }
    }
  }, [
    checkCachedSummary,
    effective.settings.ai.showSavedSummaries,
    parsed.kind,
    parsed.thread,
    settingsReady,
    splitStory,
    threadSplitOpen,
  ]);

  // Feed actions
  const handleMarkStoryRead = useCallback(
    (story: Story) => {
      if (trackReads) updateReadState(story.id, { read: true, readAt: Date.now() }, story);
    },
    [trackReads, updateReadState],
  );

  const handleOpenThread = useCallback(
    (story: Story) => {
      handleMarkStoryRead(story);
      navigateTo(`https://news.ycombinator.com/item?id=${story.id}`);
    },
    [handleMarkStoryRead, navigateTo],
  );

  const handleToggleInline = useCallback(
    (story: Story) => {
      const open = expandedInlineIds.has(story.id);
      setExpandedInlineIds((prev) => {
        const next = new Set(effective.settings.layout.inlineReaderAccordion ? [] : prev);
        if (open) next.delete(story.id);
        else next.add(story.id);
        return next;
      });
      if (open) return;
      handleMarkStoryRead(story);
      if (story.url && canReadInline(story)) void loadArticle(story.url, story.id);
      void checkCachedSummary('article', story.url || String(story.id), story.id);
    },
    [
      checkCachedSummary,
      effective.settings.layout.inlineReaderAccordion,
      expandedInlineIds,
      handleMarkStoryRead,
      loadArticle,
    ],
  );

  const loadSplitThread = useCallback(
    async (story: Story) => {
      setSplitThread(null);
      setSplitThreadError(null);
      try {
        const thread = await fetchThread(client, story);
        if (splitStoryIdRef.current === story.id) setSplitThread(thread);
      } catch (err) {
        if (splitStoryIdRef.current !== story.id) return;
        setSplitThreadError(err instanceof Error ? err.message : 'Could not load comments.');
      }
    },
    [client],
  );

  const handleOpenSplitFromFeed = useCallback(
    (story: Story) => {
      if (splitStoryIdRef.current === story.id) return;
      if (splitStoryIdRef.current === null) setSplitQueue(visibleStoriesRef.current);
      handleMarkStoryRead(story);
      splitStoryIdRef.current = story.id;
      setSplitStory(story);
      setHighlightedCommentId(null);
      setArticleSummaryOpen(false);
      setThreadSummaryOpen(false);
      if (story.url) void loadArticle(story.url, story.id);
      void loadSplitThread(story);
    },
    [handleMarkStoryRead, loadArticle, loadSplitThread],
  );

  const closeFeedSplit = useCallback(() => {
    splitStoryIdRef.current = null;
    setSplitStory(null);
    setSplitThread(null);
    setBesideUrl(null);
  }, []);

  const handleExecuteHnAction = useCallback(async (action: OpaqueAction, successLabel: string) => {
    const res = await executeActionHref(action);
    if (res.ok) {
      pushToast({ message: successLabel, tone: 'success' });
    } else {
      pushToast({ message: res.error ?? 'HN action failed.', tone: 'danger' });
    }
  }, []);

  const handleLoadReplyForm = useCallback(
    async (link: OpaqueAction) => {
      const res = await loadReplyForm(link);
      if (res.ok) return res.form;
      const { loginUrl } = res;
      pushToast({
        message: res.error,
        tone: 'danger',
        ...(loginUrl ? { action: { label: 'Log in', onClick: () => navigateTo(loginUrl) } } : {}),
      });
      return null;
    },
    [navigateTo],
  );

  const handleSubmitReply = useCallback(async (form: ReplyForm, text: string) => {
    const res = await submitReplyForm(form, text);
    if (res.ok) {
      pushToast({ message: 'Reply submitted to Hacker News.', tone: 'success' });
    } else {
      pushToast({ message: res.error ?? 'Could not submit reply.', tone: 'danger' });
      throw new Error(res.error ?? 'Could not submit reply.');
    }
  }, []);

  const cacheStories = useCallback(
    async (stories: Story[]) => {
      if (stories.length === 0 || cacheProgress) return;
      const storyIds = stories.map((s) => s.id);
      // Asked first: Chrome only shows the prompt while the click is fresh.
      const withArticles =
        effective.settings.offline.cacheArticles && (await articles.requestAccess());
      setCacheProgress({ done: 0, total: stories.length });
      try {
        const { planId } = await client.sendMessage('cache.plan.start', {
          plan: {
            kind: 'page',
            stories,
            threads: true,
            articles: withArticles,
            priority: 'interactive',
          },
        });
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, PLAN_POLL_MS));
          const plan = await client.sendMessage('cache.plan.status', { planId });
          setCacheProgress({ done: plan.done, total: Math.max(plan.total, stories.length) });
          if (plan.running + plan.queued > 0) continue;
          if (plan.paused > 0) {
            pushToast({ message: 'Saving is paused. Resume it from the offline settings.' });
            break;
          }
          pushToast(
            plan.failed > 0
              ? { message: `Saved offline. ${plan.failed} items failed.`, tone: 'danger' }
              : { message: 'Saved offline.', tone: 'success' },
          );
          break;
        }
      } catch {
        pushToast({ message: 'Could not save for offline reading.', tone: 'danger' });
      } finally {
        setCacheProgress(null);
        void refreshCacheStatus(storyIds);
      }
    },
    [articles, cacheProgress, client, effective.settings.offline.cacheArticles, refreshCacheStatus],
  );

  const handleTogglePin = useCallback(
    (story: Story) => {
      const pinned = !readStates[story.id]?.pinned;
      updateReadState(story.id, { pinned }, story);
      if (pinned && !cachedStoryIds.has(story.id)) void cacheStories([story]);
    },
    [cacheStories, cachedStoryIds, readStates, updateReadState],
  );

  const handleToggleSave = useCallback(
    (story: Story) => updateReadState(story.id, { saved: !readStates[story.id]?.saved }, story),
    [readStates, updateReadState],
  );

  const handleHide = useCallback(
    (story: Story) => {
      updateReadState(story.id, { hidden: true }, story);
      pushToast({
        message: 'Story hidden.',
        action: {
          label: COPY.common.undo,
          onClick: () => updateReadState(story.id, { hidden: false }),
        },
      });
    },
    [updateReadState],
  );

  const handleOpenNativeSplit = useCallback(
    (url: string) => {
      void client
        .sendMessage('reading.open-split', { url })
        .then((res) => {
          if (!res?.ok) openTab(url);
          else if (res.mode === 'native-split') setBesideUrl(url);
          else
            pushToast({ message: 'Chrome could not split this tab, so it opened in a new one.' });
        })
        .catch(() => openTab(url));
    },
    [client],
  );

  const handleOpenSidePanel = useCallback(
    (storyId: ItemId) => {
      void client
        .sendMessage('reading.open-sidepanel', { storyId })
        .then((res) => {
          if (!res?.ok) {
            pushToast({ message: 'Side panel is unavailable in this window.', tone: 'default' });
          }
        })
        .catch(() => {
          pushToast({ message: 'Side panel is unavailable in this window.', tone: 'default' });
        });
    },
    [client],
  );

  const handleOpenStory = useCallback(
    (story: Story) => {
      const target = chooseOpenTarget(story, effective.settings);
      const url = story.url ?? '';
      if (target === 'thread') return handleOpenThread(story);
      if (target === 'inline') return handleToggleInline(story);
      if (target === 'split') return handleOpenSplitFromFeed(story);
      handleMarkStoryRead(story);
      if (target === 'native-split') handleOpenNativeSplit(url);
      else if (target === 'sidepanel') handleOpenSidePanel(story.id);
      else if (target === 'same-tab') navigateTo(url);
      else openTab(url);
    },
    [
      effective.settings,
      handleMarkStoryRead,
      handleOpenNativeSplit,
      handleOpenSidePanel,
      handleOpenSplitFromFeed,
      handleOpenThread,
      handleToggleInline,
      navigateTo,
    ],
  );

  useEffect(() => {
    const story = parsed.thread?.story;
    if (threadSplitOpen && story?.url) void loadArticle(story.url, story.id);
  }, [threadSplitOpen, parsed, loadArticle]);

  const showLocalList = useCallback(
    async (list: LocalList) => {
      closeFeedSplit();
      setLocalList({ list, stories: null, error: null });
      try {
        const { stories } = await client.sendMessage('state.list', { list });
        const ids = stories.map((s) => s.id);
        await loadMore(ids);
        void refreshCacheStatus(ids);
        setLocalList((prev) => (prev?.list === list ? { list, stories, error: null } : prev));
      } catch (err) {
        const error = err instanceof Error ? err.message : 'Could not read local storage.';
        setLocalList((prev) => (prev?.list === list ? { list, stories: [], error } : prev));
      }
    },
    [client, closeFeedSplit, loadMore, refreshCacheStatus],
  );

  useEffect(() => {
    if (parsed.kind !== 'feed') return;
    const syncFromHash = () => {
      const list = readLocalListHash();
      if (list) void showLocalList(list);
      else setLocalList(null);
    };
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [parsed.kind, showLocalList]);

  const handleFeedTabChange = useCallback(
    (tab: FeedTabId) => {
      const kind = TAB_TO_FEED_KIND[tab];
      if (kind) {
        navigateTo(feedRefToUrl({ kind }));
      } else if (parsed.kind === 'feed') {
        window.location.hash = `${LIST_HASH_PREFIX}${tab}`;
      } else {
        navigateTo(`https://news.ycombinator.com/news${LIST_HASH_PREFIX}${tab}`);
      }
    },
    [navigateTo, parsed.kind],
  );

  /** Before the topic filter, which needs the full list to count stories per topic. */
  const allFeedStories = useMemo<Story[]>(() => {
    if (localList) return (localList.stories ?? []).map((s, i) => ({ ...s, rank: i + 1 }));
    return (loadedFeed?.stories ?? []).filter(
      (s) => !readStates[s.id]?.hidden && !isHiddenBySettings(s, effective.settings.feeds),
    );
  }, [effective.settings.feeds, loadedFeed, localList, readStates]);

  const { ai } = effective.settings;
  const topicsOn = aiConfigured && ai.useTopics;
  const topicList = useMemo(() => activeTopics(ai), [ai]);
  const topicState = useTopics(
    client,
    allFeedStories,
    settingsReady && topicsOn && !isClassicActive,
    [ai.provider, ...ai.customTopics].join('|'),
  );
  const topicFilterIds = useMemo(
    () =>
      new Set(
        topicsOn ? topicList.filter((t) => ai.topicFilter.includes(t.id)).map((t) => t.id) : [],
      ),
    [ai.topicFilter, topicList, topicsOn],
  );
  const storyTopicNames = useMemo(() => {
    if (!topicsOn) return undefined;
    const names = new Map(topicList.map((t) => [t.id, t.name]));
    return Object.fromEntries(
      Object.entries(topicState.topics).map(([id, ids]) => [
        id,
        ids.flatMap((topicId) => names.get(topicId) ?? []),
      ]),
    ) as Record<ItemId, string[]>;
  }, [topicList, topicState.topics, topicsOn]);
  const topicFilter = {
    enabled: ai.useTopics,
    onEnable: () => overrideSettings({ ai: { useTopics: true } }),
    topics: topicList.map(({ id, name }) => ({
      id,
      name,
      count: allFeedStories.filter((s) => topicState.topics[s.id]?.includes(id)).length,
    })),
    selected: [...topicFilterIds],
    onChange: (ids: string[]) => overrideSettings({ ai: { topicFilter: ids } }),
    status: topicState.status,
    error: topicState.error,
    onRetry: topicState.retry,
    onManage: () => client.openOptionsPage(),
  };

  const feedPage = useMemo<FeedPage | undefined>(() => {
    if (!loadedFeed) return undefined;
    const stories = allFeedStories.filter(
      (s) => !isOutsideTopics(topicState.topics[s.id], topicFilterIds),
    );
    return localList ? { ref: loadedFeed.ref, stories } : { ...loadedFeed, stories };
  }, [allFeedStories, loadedFeed, localList, topicFilterIds, topicState.topics]);

  const handleBulkCache = useCallback(() => {
    void cacheStories(parsed.thread ? [parsed.thread.story] : (feedPage?.stories ?? []));
  }, [cacheStories, feedPage, parsed.thread]);

  const orientation = splitDirection(effective.settings.layout.splitOrientation, viewportWidth);
  const shellRef = useRef<HTMLDivElement>(null);
  // The page itself does not scroll, so Space, Page Down and End need the scroller focused.
  useEffect(() => {
    const shell = shellRef.current;
    if (!settingsReady || !shell) return;
    const focused = (shell.getRootNode() as Document | ShadowRoot).activeElement;
    if (focused && focused !== shell && focused !== document.body) return;
    (shell.querySelector<HTMLElement>('.nw-split-reader__comments') ?? shell).focus({
      preventScroll: true,
    });
  }, [settingsReady, threadSplitOpen]);

  // The split view covers the page: focus moves into it, and what is behind cannot be reached.
  const overlayOpen = splitStory !== null;
  useLayoutEffect(() => {
    const shell = shellRef.current;
    const overlay = shell?.querySelector('.nw-split-overlay');
    if (!overlayOpen || !shell || !overlay) return;
    const previous = (shell.getRootNode() as Document | ShadowRoot).activeElement;
    const behind = shell.querySelectorAll('.nw-topbar, .nw-drift-banner, .nw-main-content');
    behind.forEach((el) => el.setAttribute('inert', ''));
    (
      overlay.querySelector<HTMLElement>('.nw-split-reader__comments') ??
      overlay.querySelector<HTMLElement>('button')
    )?.focus({ preventScroll: true });
    return () => {
      behind.forEach((el) => el.removeAttribute('inert'));
      const target = previous instanceof HTMLElement && previous.isConnected ? previous : shell;
      target.focus({ preventScroll: true });
    };
  }, [overlayOpen, isClassicActive]);

  // Dragging a divider sends many values; Chrome limits how often synced settings are written.
  const pendingLayout = useRef<SettingsPatch['layout']>(undefined);
  const layoutTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushLayout = useCallback(() => {
    clearTimeout(layoutTimer.current);
    const layout = pendingLayout.current;
    pendingLayout.current = undefined;
    if (layout) overrideSettings({ layout });
  }, [overrideSettings]);
  const saveLayoutSoon = useCallback(
    (layout: SettingsPatch['layout']) => {
      pendingLayout.current = { ...pendingLayout.current, ...layout };
      clearTimeout(layoutTimer.current);
      layoutTimer.current = setTimeout(flushLayout, SPLIT_SAVE_DELAY_MS);
    },
    [flushLayout],
  );
  useEffect(() => {
    window.addEventListener('pagehide', flushLayout);
    return () => {
      window.removeEventListener('pagehide', flushLayout);
      flushLayout();
    };
  }, [flushLayout]);

  const handleRatioChange = useCallback(
    (ratio: number, direction: 'horizontal' | 'vertical') =>
      saveLayoutSoon(
        direction === 'horizontal'
          ? { splitRatioHorizontal: ratio }
          : { splitRatioVertical: ratio },
      ),
    [saveLayoutSoon],
  );

  const handleRailWidthChange = useCallback(
    (widthPx: number) => saveLayoutSoon({ feedRailWidthPx: widthPx }),
    [saveLayoutSoon],
  );

  const handleVisibleStoriesChange = useCallback((stories: Story[]) => {
    visibleStoriesRef.current = stories;
    if (splitStoryIdRef.current === null) return;
    // Pages loaded from the split view go to the end, so the list never jumps while reading.
    setSplitQueue((prev) => {
      const queued = new Set(prev.map((s) => s.id));
      const added = stories.filter((s) => !queued.has(s.id));
      return added.length > 0 ? [...prev, ...added] : prev;
    });
  }, []);

  /** The queue without stories that turned out to be off-topic after they were added. */
  const visibleQueue = useMemo(
    () =>
      splitQueue.filter(
        (s) => s.id === splitStory?.id || !isOutsideTopics(topicState.topics[s.id], topicFilterIds),
      ),
    [splitQueue, splitStory, topicFilterIds, topicState.topics],
  );
  /** Queue length before the last page came in, to tell when filters left nothing of it. */
  const [queueBeforeLoad, setQueueBeforeLoad] = useState<number | null>(null);
  /** "Next" on the last story: open the first new one as soon as it is in the list. */
  const advanceFromRef = useRef<ItemId | null>(null);
  const { loadNext } = feedPages;
  const handleLoadMoreInSplit = useCallback(async () => {
    setQueueBeforeLoad(null);
    const before = visibleQueue.length;
    await loadNext();
    // The feed behind the split view filters the new page first, then reports what is left.
    await new Promise((resolve) => setTimeout(resolve, QUEUE_SETTLE_MS));
    setQueueBeforeLoad(before);
  }, [loadNext, visibleQueue.length]);
  useEffect(() => {
    const from = advanceFromRef.current;
    if (from === null) return;
    const next = visibleQueue[visibleQueue.findIndex((s) => s.id === from) + 1];
    if (!next) return;
    advanceFromRef.current = null;
    if (splitStoryIdRef.current === from) handleOpenSplitFromFeed(next);
  }, [handleOpenSplitFromFeed, visibleQueue]);

  const handleToggleFeedRail = useCallback(
    (open: boolean) => {
      overrideSettings({ layout: { showFeedRail: open } });
    },
    [overrideSettings],
  );

  const handleDismissWelcome = useCallback(() => {
    writeWelcomeDismissed(true);
    setWelcomeOpen(false);
  }, []);

  // Global Command Palette commands
  const commands = useMemo<CommandItem[]>(() => {
    const base = buildDefaultCommands(
      {
        onNavigateFeed: handleFeedTabChange,
        onSwitchPreset: handlePresetChange,
        presets: allPresets.map((p) => ({ id: p.id, name: p.name })),
        onToggleDarkMode: handleToggleDarkMode,
        onRefresh: () => {
          if (typeof window !== 'undefined') window.location.reload();
        },
        onBulkCache: handleBulkCache,
        onOpenSettings: () => client.openOptionsPage(),
      },
      effective.settings.keyboard.keymap,
    );

    const extra: CommandItem[] = [
      // Classic HN has nothing to preview a preset on.
      ...(isClassicActive
        ? []
        : [
            {
              id: 'newswire.openWelcome',
              label: 'Open preset setup guide',
              group: 'Presets & layout',
              keywords: ['welcome', 'onboarding', 'setup', 'presets'],
              onSelect: () => setWelcomeOpen(true),
            },
          ]),
      {
        id: 'newswire.toggleClassic',
        label: isClassicActive ? 'Switch to Newswire UI' : 'Switch to Classic HN',
        group: 'Current page',
        keywords: ['classic', 'safe mode', 'original', 'hn'],
        onSelect: handleToggleClassic,
      },
    ];

    if (parsed.kind === 'item' && parsed.thread) {
      const thread = parsed.thread;
      if (thread.story.url || (isWide && isLongTextPost(thread.story))) {
        extra.push({
          id: 'thread.toggleSplit',
          label: threadSplitOpen
            ? 'Close split view'
            : thread.story.url
              ? 'Open article in Split View'
              : COPY.thread.openPostSplitView,
          group: 'Current page',
          keywords: ['split', 'reader', 'article'],
          onSelect: () => setThreadSplitOpen((v) => !v),
        });
      }
      extra.push({
        id: 'thread.summarize',
        label: 'Summarize discussion thread',
        group: 'Offline & AI',
        keywords: ['ai', 'summary', 'tldr'],
        onSelect: () => {
          setThreadSummaryOpen(true);
          const threadSumState = summaryMap[`thread:${thread.story.id}`];
          if (aiConfigured && !threadSumState?.summary && !threadSumState?.loading) {
            void fetchSummary('thread', String(thread.story.id));
          }
        },
      });
      if (chatEnabled) {
        extra.push({
          id: 'thread.ask-ai',
          label: 'Ask AI about this thread',
          group: 'Offline & AI',
          keywords: ['ai', 'chat', 'question'],
          onSelect: () => setChatOpen({ kind: 'thread', id: String(thread.story.id) }, true),
        });
      }
    }

    return [...extra, ...base];
  }, [
    aiConfigured,
    allPresets,
    chatEnabled,
    client,
    effective.settings.keyboard.keymap,
    fetchSummary,
    handleBulkCache,
    handleFeedTabChange,
    handlePresetChange,
    handleToggleClassic,
    handleToggleDarkMode,
    isClassicActive,
    isWide,
    parsed.kind,
    parsed.thread,
    setChatOpen,
    summaryMap,
    threadSplitOpen,
  ]);

  const shortcutsOn = effective.settings.keyboard.enabled && !paletteOpen && !welcomeOpen;

  // Classic HN / passthrough mode: keep original HN visible with a subtle Newswire bar.
  if (isClassicActive) {
    return (
      <>
        <div class="nw-classic-bar" role="region" aria-label="Newswire classic mode bar">
          <Brand suffix={isTakeoverPage ? 'Classic HN' : undefined} />
          {isTakeoverPage ? (
            <Button variant="primary" size="sm" onClick={handleToggleClassic}>
              Back to Newswire
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            icon={<SearchIcon size={13} />}
            onClick={() => setPaletteOpen(true)}
            aria-label="Open command palette"
          >
            Search
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<SettingsIcon size={13} />}
            onClick={() => client.openOptionsPage()}
            aria-label="Open settings"
          >
            Options
          </Button>
        </div>
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          commands={commands}
          onToggleShortcut={() => setPaletteOpen((o) => !o)}
        />
        <ToastHost />
      </>
    );
  }

  const activeFeedTab = parsed.kind === 'feed' ? feedKindToTab(parsed.feed?.ref.kind) : undefined;
  const activePresetId = effective.preset.id;

  // Render inline reader slot for feed stories
  const renderInlineSlot = (story: Story) => {
    const url = story.url ?? '';
    const artState = articles.get(url);
    const sumKey = `article:${url || story.id}`;
    const sumState = summaryMap[sumKey];
    const showSum = Boolean(inlineSummaryOpen[story.id]);

    return (
      <InlineReader
        story={story}
        doc={artState?.record?.doc ?? null}
        record={artState?.record ?? null}
        loading={artState?.loading ?? false}
        error={artState?.error ?? null}
        needsAccess={artState?.needsAccess ?? false}
        onGrantAccess={() => void articles.requestAccess()}
        summary={sumState?.summary ?? null}
        summaryLoading={sumState?.loading ?? false}
        summaryError={sumState?.error ?? null}
        summaryRequested={Boolean(sumState)}
        summaryConfigured={aiConfigured}
        summaryAutoOpened={Boolean(summaryAutoOpenMap[sumKey])}
        onConfigureSummary={() => client.openOptionsPage()}
        showSummary={showSum}
        onToggleSummary={() => {
          const nextOpen = !showSum;
          setInlineSummaryOpen((prev) => ({ ...prev, [story.id]: nextOpen }));
          setSummaryAutoOpenMap((prev) => (prev[sumKey] ? { ...prev, [sumKey]: false } : prev));
          if (!nextOpen) {
            dismissedSummaryRef.current.add(sumKey);
          } else {
            dismissedSummaryRef.current.delete(sumKey);
            if (aiConfigured && !sumState?.summary && !sumState?.loading) {
              void fetchSummary('article', url || String(story.id));
            }
          }
        }}
        onRefreshSummary={() => {
          if (aiConfigured && !sumState?.loading) {
            void fetchSummary('article', url || String(story.id), true);
          }
        }}
        // A story without a link has no article; its text is part of its thread.
        {...chatParts(
          url ? { kind: 'article', id: url } : { kind: 'thread', id: String(story.id) },
        )}
        onOpenSplit={handleOpenSplitFromFeed}
        onClose={() => {
          setExpandedInlineIds((prev) => {
            const next = new Set(prev);
            next.delete(story.id);
            return next;
          });
        }}
        onOpenOriginal={openTab}
        onOpenComments={handleOpenThread}
        onRetry={() => {
          if (url) void loadArticle(url, story.id, true);
        }}
        maxHeightVh={effective.settings.layout.inlineReaderMaxHeightVh}
      />
    );
  };

  // Build ArticlePane props for SplitReaderView (shared between Feed split overlay & Thread split view)
  const buildArticlePaneProps = (story: Story) => {
    const textPost = storyToTextPost(story);
    if (!story.url && textPost) {
      return { post: textPost };
    }

    const url = story.url ?? '';
    const artState = articles.get(url);
    const plan = url
      ? planReadingLadder({
          url,
          title: story.title,
          settings: effective.settings.reading,
          capabilities,
          articleStatus: artState?.record?.status,
        })
      : undefined;
    const artSumKey = `article:${url || story.id}`;
    const artSumState = summaryMap[artSumKey];
    const { chatSlot, ...chatButton } = chatParts({ kind: 'article', id: url });

    return {
      url,
      title: story.title,
      doc: artState?.record?.doc ?? null,
      record: artState?.record ?? null,
      plan,
      ladderSettings: effective.settings.reading,
      loading: artState?.loading ?? false,
      error: artState?.error ?? null,
      needsAccess: artState?.needsAccess ?? false,
      onGrantAccess: () => void articles.requestAccess(),
      onRetry: () => {
        if (url) void loadArticle(url, story.id, true);
      },
      onOpenNativeSplit: handleOpenNativeSplit,
      onOpenSidePanel: () => handleOpenSidePanel(story.id),
      onOpenNewTab: openTab,
      onSummarize: !effective.settings.ai.useArticleSummary
        ? undefined
        : () => {
            const next = !articleSummaryOpen;
            setArticleSummaryOpen(next);
            setSummaryAutoOpenMap((prev) =>
              prev[artSumKey] ? { ...prev, [artSumKey]: false } : prev,
            );
            if (!next) {
              dismissedSummaryRef.current.add(artSumKey);
            } else {
              dismissedSummaryRef.current.delete(artSumKey);
              if (aiConfigured && !artSumState?.summary && !artSumState?.loading) {
                void fetchSummary('article', url || String(story.id));
              }
            }
          },
      hasSummary: Boolean(artSumState?.summary),
      summaryOpen: articleSummaryOpen,
      // Only while the panel is open, so a hidden one can be reopened mid-request.
      summaryLoading: articleSummaryOpen && Boolean(artSumState?.loading),
      ...chatButton,
      summarySlot: (
        <>
          {articleSummaryOpen ? (
            <SummaryPanel
              summary={artSumState?.summary ?? null}
              targetKind="article"
              loading={artSumState?.loading ?? false}
              error={artSumState?.error ?? null}
              requested={Boolean(artSumState)}
              configured={aiConfigured}
              autoOpened={Boolean(summaryAutoOpenMap[artSumKey])}
              onConfigure={() => client.openOptionsPage()}
              onRefresh={() => {
                if (aiConfigured && !artSumState?.loading) {
                  void fetchSummary('article', url || String(story.id), true);
                }
              }}
              onClose={() => {
                dismissedSummaryRef.current.add(artSumKey);
                setArticleSummaryOpen(false);
              }}
              title="Article summary"
            />
          ) : null}
          {chatSlot}
        </>
      ),
    };
  };

  const renderThreadView = (thread: Thread, inSplit: boolean, hideStoryText = false) => {
    const storyId = thread.story.id;
    const threadSumKey = `thread:${storyId}`;
    const threadSumState = summaryMap[threadSumKey];
    const currentCommentCount = thread.comments.filter((c) => !c.deleted && !c.dead).length;
    const { chatSlot, ...chatButton } = chatParts({ kind: 'thread', id: String(storyId) }, thread);

    return (
      <>
        {threadSummaryOpen ? (
          <div class="nw-summary-drawer">
            <SummaryPanel
              summary={threadSumState?.summary ?? null}
              targetKind="thread"
              loading={threadSumState?.loading ?? false}
              error={threadSumState?.error ?? null}
              requested={Boolean(threadSumState)}
              configured={aiConfigured}
              autoOpened={Boolean(summaryAutoOpenMap[threadSumKey])}
              currentCommentCount={currentCommentCount}
              onConfigure={() => client.openOptionsPage()}
              onRefresh={() => {
                if (aiConfigured && !threadSumState?.loading) {
                  void fetchSummary('thread', String(storyId), true);
                }
              }}
              onSummarizeMore={() => {
                if (aiConfigured && !threadSumState?.loading) {
                  void fetchSummary('thread', String(storyId), { detail: 'full' });
                }
              }}
              onClose={() => {
                dismissedSummaryRef.current.add(threadSumKey);
                setThreadSummaryOpen(false);
              }}
              onJumpToComment={(cid) => setHighlightedCommentId(cid)}
              title="Thread summary"
            />
          </div>
        ) : null}
        {chatSlot ? <div class="nw-summary-drawer">{chatSlot}</div> : null}

        <ThreadView
          key={storyId}
          thread={thread}
          readState={storyState.forThread(storyId)}
          userNotes={userNotes}
          filterRules={filterRules}
          threadSettings={effective.settings.threads}
          maxIndentLevels={effective.settings.layout.maxIndentLevels}
          highlightedCommentId={highlightedCommentId}
          hideStoryText={hideStoryText}
          cached={cachedStoryIds.has(storyId)}
          pinned={Boolean(readStates[storyId]?.pinned)}
          keymap={effective.settings.keyboard.keymap}
          keyboardEnabled={shortcutsOn}
          onCollapsedChange={(collapsedIds) => {
            if (effective.settings.threads.rememberCollapse) {
              updateReadState(storyId, { collapsedIds });
            }
          }}
          onBackToFeed={!inSplit ? () => handleFeedTabChange('top') : undefined}
          onOpenSplit={
            !inSplit && (thread.story.url || (isWide && isLongTextPost(thread.story)))
              ? () => setThreadSplitOpen(true)
              : undefined
          }
          onSummarize={
            !effective.settings.ai.useThreadSummary
              ? undefined
              : () => {
                  const next = !threadSummaryOpen;
                  setThreadSummaryOpen(next);
                  setSummaryAutoOpenMap((prev) =>
                    prev[threadSumKey] ? { ...prev, [threadSumKey]: false } : prev,
                  );
                  if (!next) {
                    dismissedSummaryRef.current.add(threadSumKey);
                  } else {
                    dismissedSummaryRef.current.delete(threadSumKey);
                    if (aiConfigured && !threadSumState?.summary && !threadSumState?.loading) {
                      void fetchSummary('thread', String(storyId));
                    }
                  }
                }
          }
          {...chatButton}
          hasSummary={Boolean(threadSumState?.summary)}
          summaryOpen={threadSummaryOpen}
          summaryLoading={threadSummaryOpen && Boolean(threadSumState?.loading)}
          onTogglePin={handleTogglePin}
          onToggleSave={handleToggleSave}
          onUpvoteStory={(_story, action) => void handleExecuteHnAction(action, 'Upvoted story.')}
          onUnvoteStory={(_story, action) => void handleExecuteHnAction(action, 'Removed vote.')}
          onUpvoteComment={(_comment, action) =>
            void handleExecuteHnAction(action, 'Upvoted comment.')
          }
          onUnvoteComment={(_comment, action) =>
            void handleExecuteHnAction(action, 'Removed comment vote.')
          }
          onFaveComment={(_comment, action) =>
            void handleExecuteHnAction(action, 'Updated favorite.')
          }
          onFlagComment={(_comment, action) => void handleExecuteHnAction(action, 'Updated flag.')}
          onLoadReplyForm={handleLoadReplyForm}
          onSubmitReply={handleSubmitReply}
          onLoadMore={(href) => navigateTo(href)}
        />
      </>
    );
  };

  const splitProps = {
    orientation,
    onOrientationChange: (next: 'horizontal' | 'vertical') =>
      overrideSettings({ layout: { splitOrientation: next } }),
    ratioHorizontal: effective.settings.layout.splitRatioHorizontal,
    ratioVertical: effective.settings.layout.splitRatioVertical,
    onRatioChange: handleRatioChange,
    // Phones start on one pane; the toggle in the bar brings the other one in.
    defaultPane:
      viewportWidth >= NARROW_PX
        ? null
        : effective.settings.layout.defaultPane === 'comments'
          ? ('secondary' as const)
          : ('primary' as const),
  };
  const threadSplit =
    parsed.kind === 'item' &&
    threadSplitOpen &&
    Boolean(parsed.thread?.story.url || (isWide && isLongTextPost(parsed.thread?.story)));

  return (
    <div
      class="nw-app-shell"
      ref={shellRef}
      tabIndex={-1}
      data-split={threadSplit ? 'true' : undefined}
      // Avoids showing the default preset for a frame before the saved one arrives.
      style={settingsReady ? undefined : { visibility: 'hidden' }}
    >
      <Topbar
        activeTab={localList?.list ?? activeFeedTab}
        viewer={parsed.viewer}
        feeds={effective.settings.feeds.tabs}
        presets={allPresets}
        activePresetId={activePresetId}
        scheme={scheme}
        showBackToFeed={parsed.kind === 'item' && !threadSplit}
        sticky={effective.settings.layout.stickyHeader}
        onTab={handleFeedTabChange}
        onPreset={handlePresetChange}
        onToggleScheme={handleToggleDarkMode}
        onOpenPalette={() => setPaletteOpen(true)}
        onClassic={handleToggleClassic}
        onSettings={() => client.openOptionsPage()}
      />

      {parsed.warnings.length > 0 &&
      effective.settings.advanced.showLayoutWarnings &&
      !driftDismissed ? (
        <div class="nw-drift-banner" role="alert">
          <div class="nw-drift-banner__text">
            <AlertIcon size={16} />
            <span>
              Hacker News layout changed slightly ({parsed.warnings.length} parser{' '}
              {parsed.warnings.length === 1 ? 'warning' : 'warnings'}). Some items may look
              incomplete.
            </span>
          </div>
          <div class="nw-drift-banner__actions">
            <Button variant="primary" size="sm" onClick={handleToggleClassic}>
              View classic HN
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setDriftDismissed(true)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      <main class={threadSplit ? 'nw-main-content nw-main-content--split' : 'nw-main-content'}>
        {feedPage ? (
          <FeedView
            page={feedPage}
            activeTab={localList?.list ?? activeFeedTab}
            onTabChange={handleFeedTabChange}
            showNav={false}
            layout={effective.settings.layout.feedStyle}
            layoutSettings={effective.settings.layout}
            threadSettings={effective.settings.threads}
            defaultSort={
              effective.settings.feeds.defaultSort === 'rank'
                ? 'hn'
                : effective.settings.feeds.defaultSort
            }
            defaultTimeWindow={
              effective.settings.feeds.timeWindow === 'any'
                ? 'all'
                : effective.settings.feeds.timeWindow
            }
            readStates={readStates}
            userNotes={userNotes}
            cachedStoryIds={cachedStoryIds}
            filterRules={localList ? undefined : filterRules}
            loading={localList !== null && localList.stories === null}
            error={localList?.error}
            onRetry={localList ? () => void showLocalList(localList.list) : undefined}
            onBulkCache={localList?.list === 'offline' ? undefined : handleBulkCache}
            bulkCacheLabel={
              cacheProgress ? `Saving ${cacheProgress.done}/${cacheProgress.total}` : undefined
            }
            onLoadMore={(href) => navigateTo(href)}
            onRefresh={() => window.location.reload()}
            keymap={effective.settings.keyboard.keymap}
            keyboardEnabled={shortcutsOn && !splitStory}
            expandedInlineIds={expandedInlineIds}
            renderInlineSlot={renderInlineSlot}
            onOpenArticle={handleOpenStory}
            onOpenThread={handleOpenThread}
            onOpenSplit={handleOpenSplitFromFeed}
            onToggleInline={
              effective.settings.layout.inlineReader === 'off' ? undefined : handleToggleInline
            }
            onUpvote={(_story, action) => void handleExecuteHnAction(action, 'Upvoted story.')}
            onUnvote={(_story, action) => void handleExecuteHnAction(action, 'Removed vote.')}
            onToggleSave={handleToggleSave}
            onTogglePin={handleTogglePin}
            onHide={handleHide}
            storyTopics={storyTopicNames}
            topicFilter={aiConfigured ? topicFilter : undefined}
            onVisibleStoriesChange={handleVisibleStoriesChange}
          />
        ) : parsed.thread ? (
          threadSplit ? (
            <SplitReaderView
              {...splitProps}
              article={buildArticlePaneProps(parsed.thread.story)}
              articleBeside={besideUrl !== null && besideUrl === parsed.thread.story.url}
              onBackToFeed={() => handleFeedTabChange('top')}
              onClose={() => setThreadSplitOpen(false)}
            >
              {({ postPaneVisible }) => renderThreadView(parsed.thread!, true, postPaneVisible)}
            </SplitReaderView>
          ) : (
            renderThreadView(parsed.thread, false)
          )
        ) : null}
      </main>

      {splitStory
        ? (() => {
            const queue = visibleQueue;
            const canLoadMore = !localList && feedPages.status !== 'end';
            const loadingMore = feedPages.status === 'loading';
            const currentIdx = queue.findIndex((s) => s.id === splitStory.id);
            const prevStory = currentIdx > 0 ? queue[currentIdx - 1] : undefined;
            const nextStory =
              currentIdx >= 0 && currentIdx < queue.length - 1 ? queue[currentIdx + 1] : undefined;
            const effectiveSplitStory =
              splitThread?.story.id === splitStory.id ? splitThread.story : splitStory;
            const showTextPost = isWide && isLongTextPost(effectiveSplitStory);
            return (
              <div
                class="nw-split-overlay"
                role="dialog"
                aria-modal="true"
                aria-label={splitStory.title}
              >
                <SplitReaderView
                  {...splitProps}
                  article={buildArticlePaneProps(effectiveSplitStory)}
                  articleBeside={
                    Boolean(splitStory.url) && besideUrl !== null && besideUrl === splitStory.url
                  }
                  onBackToFeed={closeFeedSplit}
                  onClose={closeFeedSplit}
                  onPrevStory={prevStory ? () => handleOpenSplitFromFeed(prevStory) : undefined}
                  onNextStory={
                    nextStory
                      ? () => handleOpenSplitFromFeed(nextStory)
                      : canLoadMore
                        ? () => {
                            advanceFromRef.current = splitStory.id;
                            void handleLoadMoreInSplit();
                          }
                        : undefined
                  }
                  hasPrevStory={Boolean(prevStory)}
                  hasNextStory={Boolean(nextStory) || (canLoadMore && !loadingMore)}
                  storyPositionLabel={
                    currentIdx >= 0 ? `${currentIdx + 1} / ${queue.length}` : undefined
                  }
                  stories={viewportWidth >= RAIL_MIN_VIEWPORT_PX ? queue : undefined}
                  commentsOnly={!splitStory.url && !showTextPost}
                  activeStoryId={splitStory.id}
                  readStates={readStates}
                  cachedStoryIds={cachedStoryIds}
                  onSelectStory={handleOpenSplitFromFeed}
                  showFeedRail={effective.settings.layout.showFeedRail}
                  onToggleFeedRail={handleToggleFeedRail}
                  feedRailWidthPx={effective.settings.layout.feedRailWidthPx}
                  onFeedRailWidthChange={handleRailWidthChange}
                  railShowScores={effective.settings.layout.scores !== 'hidden'}
                  railShowRank={effective.settings.layout.showRank}
                  railShowCommentCount={effective.settings.layout.showCommentCount}
                  storyTopics={storyTopicNames}
                  railPager={
                    localList
                      ? undefined
                      : {
                          status: feedPages.status,
                          note:
                            feedPages.status === 'idle' && queueBeforeLoad === queue.length
                              ? COPY.split.nothingNewLoaded
                              : undefined,
                          onLoadMore: () => {
                            advanceFromRef.current = null;
                            void handleLoadMoreInSplit();
                          },
                        }
                  }
                  title={splitStory.title}
                  titleHref={`https://news.ycombinator.com/item?id=${splitStory.id}`}
                >
                  {({ postPaneVisible }) =>
                    splitThreadError ? (
                      <ErrorState
                        heading={splitThreadError}
                        onRetry={() => void loadSplitThread(splitStory)}
                      />
                    ) : splitThread ? (
                      renderThreadView(splitThread, true, postPaneVisible)
                    ) : (
                      <ThreadView loading />
                    )
                  }
                </SplitReaderView>
              </div>
            );
          })()
        : null}

      <WelcomeModal
        open={welcomeOpen}
        presets={BUILTIN_PRESETS}
        activePresetId={activePresetId}
        scheme={scheme}
        settings={effective.settings}
        // No toast: the dialog itself shows which preset is active.
        onSelectPreset={(presetId) => overrideSettings({ appearance: { presetId } })}
        onPatch={overrideSettings}
        onComplete={handleDismissWelcome}
        onSkip={handleDismissWelcome}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
        onToggleShortcut={() => setPaletteOpen((o) => !o && !welcomeOpen)}
      />
      <ToastHost />
    </div>
  );
}
