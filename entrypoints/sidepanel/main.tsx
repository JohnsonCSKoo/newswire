import { render } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createHnApi } from '@core/hn/api';
import type { EventOf, RequestMap, RequestType } from '@core/messages';
import {
  defaultSettings,
  migrateSettings,
  readSyncSettings,
  resolveEffective,
  resolveSettings,
} from '@core/settings';
import { createIdbStorage, type IdbStorage } from '@core/storage';
import type { ArticleRecord, ItemId, Settings, Summary, Thread } from '@core/types';
import {
  COPY,
  DESIGN_SYSTEM_CSS,
  EmptyState,
  ExternalLinkIcon,
  IconButton,
  RefreshIcon,
  Tabs,
  applyPresetToRoot,
  injectFonts,
  useColorScheme,
  type TabItem,
} from '@ui/design-system';
import {
  AI_UI_CSS,
  ChatPanel,
  SummaryReadyMark,
  askOverPort,
  useChats,
  type ChatClient,
  type ChatTarget,
} from '@ui/ai';
import { ArticlePane, READER_UI_CSS, SummaryPanel } from '@ui/reader';
import { THREAD_UI_CSS, ThreadView } from '@ui/thread';
import {
  SIDEPANEL_TARGET_KEY,
  createChromeClock,
  createChromeNetAdapter,
  isErrorResponse,
  type SidePanelTarget,
} from '../shared/chrome-adapters';
import './style.css';

type PanelTab = 'comments' | 'article' | 'summary' | 'chat';

const SETTINGS_KEY = 'newswire.settings';
const STYLE_ELEMENT_ID = 'nw-sidepanel-styles';

function ensureSidePanelStyles(): void {
  if (document.getElementById(STYLE_ELEMENT_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ELEMENT_ID;
  style.textContent = [DESIGN_SYSTEM_CSS, THREAD_UI_CSS, READER_UI_CSS, AI_UI_CSS].join('\n');
  document.head.appendChild(style);
}

async function sendRequest<T extends RequestType>(
  type: T,
  payload: RequestMap[T]['req'],
): Promise<RequestMap[T]['res']> {
  if (typeof chrome === 'undefined' || typeof chrome.runtime?.sendMessage !== 'function') {
    throw new Error('Extension messaging is unavailable.');
  }
  const response: unknown = await chrome.runtime.sendMessage({ type, ...payload });
  if (isErrorResponse(response)) {
    const err = new Error(response.__error.message);
    err.name = response.__error.name;
    throw err;
  }
  return response as RequestMap[T]['res'];
}

const CHAT_CLIENT: ChatClient = {
  prepare: (req) => sendRequest('chat.prepare', req),
  ask: askOverPort,
};

let cachedStoragePromise: Promise<IdbStorage> | undefined;
function getStorage(): Promise<IdbStorage> {
  if (!cachedStoragePromise) {
    cachedStoragePromise = createIdbStorage().catch((err) => {
      cachedStoragePromise = undefined;
      throw err;
    });
  }
  return cachedStoragePromise;
}

/** `?story=<id>` opens one thread in a normal tab (offline cache links). */
const PINNED_TARGET: SidePanelTarget | null = (() => {
  const storyId = Number(new URLSearchParams(window.location.search).get('story'));
  return storyId > 0 ? { storyId, updatedAt: 0 } : null;
})();

function SidePanelApp() {
  const [settings, setSettings] = useState<Settings>(() => defaultSettings());
  const [target, setTarget] = useState<SidePanelTarget | null>(() => PINNED_TARGET);
  const [activeTab, setActiveTab] = useState<PanelTab>('comments');

  const [thread, setThread] = useState<Thread | undefined>(undefined);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<ItemId | null>(null);

  const [articleRecord, setArticleRecord] = useState<ArticleRecord | null>(null);
  const [articleLoading, setArticleLoading] = useState(false);
  const [articleError, setArticleError] = useState<string | null>(null);
  const [articleNeedsAccess, setArticleNeedsAccess] = useState(false);

  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryAutoOpened, setSummaryAutoOpened] = useState(false);

  /** Target shown right now, so a late summary never lands on another story. */
  const summaryTargetRef = useRef('');
  /** Tab to go back to when a saved summary switched tabs by itself. */
  const tabBeforeAutoOpenRef = useRef<typeof activeTab | null>(null);

  const api = useMemo(() => createHnApi(createChromeNetAdapter(), createChromeClock()), []);
  const effectiveSettings = useMemo(() => resolveSettings(settings), [settings]);

  const scheme = useColorScheme(effectiveSettings.appearance.themeMode);

  // Inject combined design-system, thread, and reader CSS once.
  useEffect(() => {
    ensureSidePanelStyles();
    injectFonts();
  }, []);

  // Apply resolved preset tokens to documentElement whenever settings change.
  useEffect(() => {
    const { preset, cssVars } = resolveEffective(settings, scheme);
    applyPresetToRoot(document.documentElement, preset, { scheme, extraTokens: cssVars });
  }, [settings, scheme]);

  // Load initial settings & target and subscribe to live updates.
  useEffect(() => {
    let cancelled = false;

    const loadInitial = async () => {
      if (typeof chrome !== 'undefined' && typeof chrome.storage?.sync?.get === 'function') {
        try {
          const raw = await readSyncSettings(chrome.storage.sync);
          if (!cancelled && raw) {
            setSettings(migrateSettings(raw).settings);
          }
        } catch {
          // Use default settings on storage error.
        }
      }
      if (typeof chrome !== 'undefined' && typeof chrome.storage?.session?.get === 'function') {
        try {
          const data = await chrome.storage.session.get(SIDEPANEL_TARGET_KEY);
          const next = data[SIDEPANEL_TARGET_KEY] as SidePanelTarget | undefined;
          if (!cancelled && next && !PINNED_TARGET) {
            setTarget(next);
          }
        } catch {
          // Session storage unavailable.
        }
      }
    };

    void loadInitial();

    const onStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => {
      if (areaName === 'sync' && changes[SETTINGS_KEY]?.newValue) {
        setSettings(migrateSettings(changes[SETTINGS_KEY].newValue).settings);
      }
      if (areaName === 'session' && !PINNED_TARGET && changes[SIDEPANEL_TARGET_KEY]?.newValue) {
        const next = changes[SIDEPANEL_TARGET_KEY].newValue as SidePanelTarget;
        setTarget(next);
        setHighlightedCommentId(null);
      }
    };

    const onRuntimeMessage = (message: unknown) => {
      const ev = message as Partial<EventOf<'settings.changed'>> | null;
      if (ev?.event === 'settings.changed' && ev.settings) {
        setSettings(migrateSettings(ev.settings).settings);
      }
    };

    chrome.storage?.onChanged?.addListener(onStorageChanged);
    chrome.runtime?.onMessage?.addListener(onRuntimeMessage);

    return () => {
      cancelled = true;
      chrome.storage?.onChanged?.removeListener(onStorageChanged);
      chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
    };
  }, []);

  const loadThread = useCallback(
    async (storyId: ItemId) => {
      setThreadLoading(true);
      setThreadError(null);
      try {
        const live = await api.getThread(storyId);
        setThread(live);
      } catch (err) {
        // Fallback to cached thread in IndexedDB when offline or API fails.
        try {
          const storage = await getStorage();
          const cached = await storage.threads.get(storyId);
          if (cached?.thread) {
            setThread(cached.thread);
            setThreadLoading(false);
            return;
          }
        } catch {
          // Ignore cache fallback error and surface original failure.
        }
        setThreadError(err instanceof Error ? err.message : 'Failed to load thread.');
      } finally {
        setThreadLoading(false);
      }
    },
    [api],
  );

  // Fetch thread when target story changes.
  useEffect(() => {
    setArticleRecord(null);
    setArticleError(null);
    setArticleNeedsAccess(false);
    setSummary(null);
    setSummaryError(null);
    setSummaryAutoOpened(false);
    // Staying on an auto-opened Summary tab would start a summary nobody asked for.
    const previousTab = tabBeforeAutoOpenRef.current;
    tabBeforeAutoOpenRef.current = null;
    if (previousTab) setActiveTab((tab) => (tab === 'summary' ? previousTab : tab));

    if (!target?.storyId) {
      setThread(undefined);
      setThreadError(null);
      setThreadLoading(false);
      return;
    }
    void loadThread(target.storyId);
  }, [target?.storyId, target?.updatedAt, loadThread]);

  const activeUrl = target?.url ?? thread?.story.url;
  const summaryTargetKind = target?.storyId ? 'thread' : 'article';
  const summaryTargetId = target?.storyId ? String(target.storyId) : activeUrl;
  summaryTargetRef.current = `${summaryTargetKind}:${summaryTargetId ?? ''}`;
  const activeTitle = thread?.story.title ?? target?.title ?? 'Newswire';

  const loadArticle = useCallback(async (url: string, storyId?: ItemId, refresh = false) => {
    setArticleLoading(true);
    setArticleError(null);
    try {
      const record = await sendRequest('article.get', {
        url,
        storyId,
        options: { persist: false, priority: 'interactive', refresh },
      });
      setArticleNeedsAccess(false);
      setArticleRecord(record);
    } catch (err) {
      if (err instanceof Error && err.name === 'PermissionRequiredError') {
        setArticleNeedsAccess(true);
        return;
      }
      setArticleError(err instanceof Error ? err.message : 'Failed to load article.');
    } finally {
      setArticleLoading(false);
    }
  }, []);

  // Fetch article when user switches to Article tab (if not loaded yet).
  useEffect(() => {
    if (activeTab !== 'article' || !activeUrl || articleRecord || articleLoading) return;
    if (articleError || articleNeedsAccess) return;
    void loadArticle(activeUrl, target?.storyId);
  }, [
    activeTab,
    activeUrl,
    articleRecord,
    articleLoading,
    articleError,
    articleNeedsAccess,
    loadArticle,
    target?.storyId,
  ]);

  const loadSummary = useCallback(
    async (opts?: boolean | { refresh?: boolean; detail?: 'full' }) => {
      if (!summaryTargetId) return;
      const requestedFor = `${summaryTargetKind}:${summaryTargetId}`;
      const refresh = typeof opts === 'boolean' ? opts : Boolean(opts?.refresh);
      const detail = typeof opts === 'boolean' ? undefined : opts?.detail;
      setSummaryLoading(true);
      setSummaryError(null);
      setSummaryAutoOpened(false);
      try {
        const res = await sendRequest('summary.get', {
          targetKind: summaryTargetKind,
          targetId: summaryTargetId,
          kind: 'tldr',
          ...(refresh ? { refresh: true } : {}),
          ...(detail ? { detail } : {}),
        });
        if (summaryTargetRef.current === requestedFor) setSummary(res);
      } catch (err) {
        if (summaryTargetRef.current !== requestedFor) return;
        setSummaryError(err instanceof Error ? err.message : 'Failed to generate summary.');
      } finally {
        setSummaryLoading(false);
      }
    },
    [summaryTargetKind, summaryTargetId],
  );

  // Check for saved summary without calling any model or network, and open Summary tab if found.
  useEffect(() => {
    if (!effectiveSettings.ai.showSavedSummaries) return;
    if (!summaryTargetId) return;
    let cancelled = false;
    void sendRequest('summary.cached', {
      targetKind: summaryTargetKind,
      targetId: summaryTargetId,
      kind: 'tldr',
    })
      .then((cached) => {
        if (cancelled || !cached) return;
        setSummary(cached);
        setSummaryAutoOpened(true);
        setActiveTab((tab) => {
          if (tab !== 'summary') tabBeforeAutoOpenRef.current = tab;
          return 'summary';
        });
      })
      .catch(() => {
        // Best-effort lookup.
      });
    return () => {
      cancelled = true;
    };
  }, [
    effectiveSettings.ai.showSavedSummaries,
    summaryTargetKind,
    summaryTargetId,
    target?.updatedAt,
  ]);

  // Fetch summary when user switches to Summary tab (if not loaded yet and AI configured).
  const aiConfigured = effectiveSettings.ai.provider !== 'off';
  useEffect(() => {
    if (activeTab !== 'summary' || !aiConfigured || summary || summaryLoading || summaryError) {
      return;
    }
    if (!target?.storyId && !activeUrl) return;
    void loadSummary(false);
  }, [
    activeTab,
    aiConfigured,
    summary,
    summaryLoading,
    summaryError,
    target?.storyId,
    activeUrl,
    loadSummary,
  ]);

  const { useChat: chatEnabled, chatProvider } = effectiveSettings.ai;
  const chatConfigured = chatProvider === 'same' ? aiConfigured : true;
  const chatWith = useChats(CHAT_CLIENT);
  const commentIds = useMemo(() => new Set(thread?.comments.map((c) => c.id)), [thread]);
  /** Asked from the Article tab, chat is about the article; otherwise about the thread. */
  const [chatAboutArticle, setChatAboutArticle] = useState(false);
  const chatTarget: ChatTarget | undefined =
    activeUrl && (chatAboutArticle || !target?.storyId)
      ? { kind: 'article', id: activeUrl }
      : target?.storyId
        ? { kind: 'thread', id: String(target.storyId) }
        : undefined;
  const openChat = (aboutArticle: boolean) => {
    setChatAboutArticle(aboutArticle);
    setActiveTab('chat');
  };
  useEffect(() => {
    if (!chatEnabled) setActiveTab((tab) => (tab === 'chat' ? 'comments' : tab));
  }, [chatEnabled]);

  const handleOpenExternal = () => {
    const url =
      activeUrl ??
      (target?.storyId ? `https://news.ycombinator.com/item?id=${target.storyId}` : undefined);
    if (!url) return;
    if (typeof chrome !== 'undefined' && typeof chrome.tabs?.create === 'function') {
      void chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const handleRefresh = () => {
    if (activeTab === 'comments' && target?.storyId) {
      void loadThread(target.storyId);
    } else if (activeTab === 'article' && activeUrl) {
      void loadArticle(activeUrl, target?.storyId, true);
    } else if (activeTab === 'summary') {
      void loadSummary(true);
    }
  };

  const handleOpenOptions = () => {
    if (typeof chrome !== 'undefined' && typeof chrome.runtime?.openOptionsPage === 'function') {
      void chrome.runtime.openOptionsPage();
    }
  };

  const tabItems: TabItem<PanelTab>[] = [
    {
      id: 'comments',
      label: 'Comments',
      count: thread?.comments.length,
    },
    {
      id: 'article',
      label: 'Article',
      disabled: !activeUrl,
    },
    {
      id: 'summary',
      label: 'Summary',
      icon: summary && !summaryLoading ? <SummaryReadyMark /> : undefined,
    },
    ...(chatEnabled ? [{ id: 'chat' as const, label: COPY.chat.askAi }] : []),
  ];

  const hasTarget = Boolean(target?.storyId || activeUrl);

  return (
    <div class="nw-sidepanel">
      <header class="nw-sidepanel__header">
        <h1 class="nw-sidepanel__title" title={activeTitle}>
          {activeTitle}
        </h1>
        <div class="nw-sidepanel__actions">
          {hasTarget && (
            <>
              <IconButton aria-label="Refresh" size="sm" onClick={handleRefresh}>
                <RefreshIcon size={15} />
              </IconButton>
              <IconButton aria-label="Open in new tab" size="sm" onClick={handleOpenExternal}>
                <ExternalLinkIcon size={15} />
              </IconButton>
            </>
          )}
        </div>
      </header>

      {hasTarget ? (
        <>
          <div class="nw-sidepanel__tabs">
            <Tabs<PanelTab>
              items={tabItems}
              activeId={activeTab}
              onChange={setActiveTab}
              ariaLabel="Side panel views"
            />
          </div>

          <main class="nw-sidepanel__body">
            {activeTab === 'comments' && (
              <ThreadView
                thread={thread}
                loading={threadLoading}
                error={threadError}
                threadSettings={effectiveSettings.threads}
                highlightedCommentId={highlightedCommentId}
                onAskAi={chatEnabled ? () => openChat(false) : undefined}
                onRetry={target?.storyId ? () => void loadThread(target.storyId!) : undefined}
                onSummarize={() => {
                  setActiveTab('summary');
                  void loadSummary(false);
                }}
              />
            )}

            {activeTab === 'article' && (
              <ArticlePane
                url={activeUrl}
                title={activeTitle}
                record={articleRecord}
                doc={articleRecord?.doc ?? null}
                loading={articleLoading}
                error={articleError}
                needsAccess={articleNeedsAccess}
                onGrantAccess={() => {
                  void chrome.permissions
                    .request({ origins: ['https://*/*', 'http://*/*'] })
                    .then((granted) => {
                      if (granted && activeUrl) void loadArticle(activeUrl, target?.storyId, true);
                    });
                }}
                onRetry={
                  activeUrl ? () => void loadArticle(activeUrl, target?.storyId, true) : undefined
                }
                onAskAi={chatEnabled ? () => openChat(true) : undefined}
                onOpenNewTab={(url) => {
                  if (typeof chrome !== 'undefined' && typeof chrome.tabs?.create === 'function') {
                    void chrome.tabs.create({ url });
                  } else {
                    window.open(url, '_blank', 'noopener,noreferrer');
                  }
                }}
                onSummarize={() => {
                  setActiveTab('summary');
                  void loadSummary(false);
                }}
              />
            )}

            {activeTab === 'summary' && (
              <SummaryPanel
                summary={summary}
                targetKind={target?.storyId ? 'thread' : 'article'}
                loading={summaryLoading}
                error={summaryError}
                configured={aiConfigured}
                autoOpened={summaryAutoOpened}
                currentCommentCount={
                  thread ? thread.comments.filter((c) => !c.deleted && !c.dead).length : undefined
                }
                onConfigure={handleOpenOptions}
                onRefresh={() => void loadSummary(true)}
                onSummarizeMore={() => void loadSummary({ detail: 'full' })}
                onJumpToComment={(commentId) => {
                  setHighlightedCommentId(commentId);
                  setActiveTab('comments');
                }}
              />
            )}

            {activeTab === 'chat' && chatTarget && (
              <ChatPanel
                key={`${chatTarget.kind}:${chatTarget.id}`}
                chat={chatWith(chatTarget)}
                targetKind={chatTarget.kind}
                configured={chatConfigured}
                commentIds={commentIds}
                onConfigure={handleOpenOptions}
                onJumpToComment={(commentId) => {
                  setHighlightedCommentId(commentId);
                  setActiveTab('comments');
                }}
              />
            )}
          </main>
        </>
      ) : (
        <main class="nw-sidepanel__body nw-sidepanel__empty">
          <EmptyState
            heading="No story selected"
            body="Open a Hacker News story in the side panel to read comments, the extracted article, and AI summaries here."
          />
        </main>
      )}
    </div>
  );
}

render(<SidePanelApp />, document.getElementById('app')!);
