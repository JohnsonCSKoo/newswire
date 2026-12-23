/**
 * Settings schema version, font catalogue, default palettes, default keymap,
 * and full default `SettingsValues`.
 */

import type {
  ColorToken,
  CommandId,
  EpochMs,
  FontId,
  KeyChord,
  Settings,
  SettingsValues,
} from '../types';
import { deepClone } from './issues';

export const CURRENT_SCHEMA_VERSION = 1;
export const DEFAULT_PRESET_ID = 'dense-grid';

export interface FontCatalogueEntry {
  id: FontId;
  label: string;
  category: 'sans' | 'serif' | 'mono' | 'accessible';
  stack: string;
}

/** Bundled and system font families matching `docs/design/tokens.css`. */
export const FONT_CATALOGUE: readonly FontCatalogueEntry[] = [
  {
    id: 'inter',
    label: 'Inter Variable',
    category: 'sans',
    stack: "'Inter Variable', 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  },
  {
    id: 'newsreader',
    label: 'Newsreader Variable',
    category: 'serif',
    stack: "'Newsreader Variable', 'Newsreader', Georgia, Cambria, 'Times New Roman', serif",
  },
  {
    id: 'source-serif-4',
    label: 'Source Serif 4 Variable',
    category: 'serif',
    stack:
      "'Source Serif 4 Variable', 'Source Serif 4', Georgia, Cambria, 'Times New Roman', serif",
  },
  {
    id: 'jetbrains-mono',
    label: 'JetBrains Mono Variable',
    category: 'mono',
    stack:
      "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, 'Cascadia Mono', Consolas, monospace",
  },
  {
    id: 'atkinson',
    label: 'Atkinson Hyperlegible Next',
    category: 'accessible',
    stack:
      "'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, 'Segoe UI', sans-serif",
  },
  {
    id: 'system-sans',
    label: 'System Sans',
    category: 'sans',
    stack: "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  },
  {
    id: 'system-serif',
    label: 'System Serif',
    category: 'serif',
    stack: "Georgia, Cambria, 'Times New Roman', Times, serif",
  },
  {
    id: 'system-mono',
    label: 'System Mono',
    category: 'mono',
    stack: "ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Consolas, monospace",
  },
] as const;

const FONT_STACK_BY_ID = new Map<string, string>(FONT_CATALOGUE.map((f) => [f.id, f.stack]));
const FONT_ID_BY_LABEL = new Map<string, FontId>(
  FONT_CATALOGUE.map((f) => [f.label.toLowerCase(), f.id]),
);

export function isValidFontId(id: string): boolean {
  if (FONT_STACK_BY_ID.has(id)) return true;
  if (id.startsWith('local:')) {
    const family = id.slice('local:'.length).trim();
    return family.length > 0 && family.length <= 80 && !/[;{}<>\\"'\r\n]/.test(family);
  }
  return false;
}

/** Resolve a catalogue FontId or `local:<Family>` to a safe CSS font-family stack. */
export function resolveFontStack(
  id: FontId,
  fallbackRole: 'sans' | 'serif' | 'mono' = 'sans',
): string {
  const known = FONT_STACK_BY_ID.get(id);
  if (known) return known;

  const byLabel = FONT_ID_BY_LABEL.get(id.toLowerCase());
  if (byLabel) {
    return FONT_STACK_BY_ID.get(byLabel) ?? FONT_CATALOGUE[0]!.stack;
  }

  if (id.startsWith('local:')) {
    const family = id.slice('local:'.length).trim();
    if (family.length > 0 && !/[;{}<>\\"'\r\n]/.test(family)) {
      const fallback =
        fallbackRole === 'mono'
          ? 'ui-monospace, monospace'
          : fallbackRole === 'serif'
            ? 'Georgia, serif'
            : 'system-ui, sans-serif';
      return `'${family}', ${fallback}`;
    }
  }

  if (fallbackRole === 'mono') return FONT_STACK_BY_ID.get('jetbrains-mono')!;
  if (fallbackRole === 'serif') return FONT_STACK_BY_ID.get('source-serif-4')!;
  return FONT_STACK_BY_ID.get('inter')!;
}

/** Default light palette (Dense Utility Grid anchor, WCAG AA+ verified). */
export const DEFAULT_LIGHT_PALETTE: Readonly<Record<ColorToken, string>> = {
  bg: '#EAECEF',
  surface: '#FFFFFF',
  surfaceRaised: '#F4F5F7',
  text: '#111315',
  textMuted: '#4E5560',
  accent: '#C93B00',
  accentText: '#FFFFFF',
  link: '#144D96',
  linkVisited: '#525C69',
  border: '#CFD4DC',
  highlight: '#FFF2CC',
  danger: '#B3261E',
  success: '#14663E',
  focus: '#C93B00',
};

/** Default dark palette (Dense Utility Grid anchor, WCAG AA+ verified). */
export const DEFAULT_DARK_PALETTE: Readonly<Record<ColorToken, string>> = {
  bg: '#0F1114',
  surface: '#16191D',
  surfaceRaised: '#1F2329',
  text: '#ECEEF0',
  textMuted: '#9CA3AE',
  accent: '#F06A2E',
  accentText: '#0F1114',
  link: '#74B8FF',
  linkVisited: '#97A2B0',
  border: '#2B3038',
  highlight: '#332409',
  danger: '#F2746E',
  success: '#4BC48B',
  focus: '#F06A2E',
};

/** Default keyboard shortcuts (effective map = DEFAULT_KEYMAP + user overrides). */
export const DEFAULT_KEYMAP: Readonly<Record<CommandId, readonly KeyChord[]>> = {
  'nav.next': ['j'],
  'nav.prev': ['k'],
  'nav.nextRoot': [']'],
  'nav.prevRoot': ['['],
  'nav.nextNew': ['n'],
  'nav.prevNew': ['p'],
  'nav.top': ['g g'],
  'nav.bottom': ['shift+g'],
  'item.open': ['o', 'enter'],
  'item.openArticle': ['a'],
  'item.openComments': ['c'],
  'item.toggleCollapse': ['z'],
  'item.upvote': ['u'],
  'item.save': ['s'],
  'item.toggleRead': ['m'],
  'view.toggleSplit': ['v'],
  'view.toggleReader': ['r'],
  'view.commandPalette': ['mod+k'],
  'view.search': ['/'],
  'view.help': ['?'],
};

/** Complete default settings values across all 11 groups. */
export const DEFAULT_SETTINGS_VALUES: Readonly<SettingsValues> = {
  appearance: {
    presetId: DEFAULT_PRESET_ID,
    themeMode: 'auto',
    accent: '',
    fontUi: 'inter',
    fontHeading: 'newsreader',
    fontBody: 'source-serif-4',
    fontMono: 'jetbrains-mono',
    titleFontRole: 'ui',
    commentFontRole: 'ui',
    fontScale: 1,
    titleScale: 1,
    commentScale: 1,
    lineHeight: 1.58,
    letterSpacing: 0,
    measureCh: 66,
    contentWidthPx: 1120,
    density: 'comfortable',
    radius: 'md',
    motion: 'auto',
    contrast: 'auto',
    nonColorCues: false,
  },
  layout: {
    feedStyle: 'list',
    threadView: 'tree',
    commentActions: 'always',
    thumbnails: 'off',
    thumbnailSide: 'right',
    showFavicons: true,
    domainDisplay: 'inline',
    showRank: true,
    scores: 'show',
    showAuthor: true,
    showAge: true,
    showCommentCount: true,
    showVoteArrows: true,
    showReadTime: false,
    rowDividers: true,
    rowClick: 'article',
    commentIndentPx: 0,
    maxIndentLevels: 7,
    threadLineStyle: 'color',
    threadLineWidthPx: 0,
    threadLineColor: '',
    depthColors: [],
    splitOrientation: 'auto',
    splitRatioHorizontal: 0.54,
    splitRatioVertical: 0.5,
    showFeedRail: true,
    feedRailWidthPx: 340,
    defaultPane: 'article',
    inlineReader: 'button',
    inlineReaderAccordion: true,
    inlineReaderMaxHeightVh: 75,
    stickyHeader: true,
  },
  reading: {
    openMode: 'inpage-split',
    defaultArticleView: 'reader',
    autoOpen: {
      article: 'reader',
      paper: 'reader',
      pdf: 'reader',
      video: 'reader',
      image: 'reader',
      repo: 'reader',
      social: 'reader',
      other: 'reader',
    },
    openLinksInNewTab: false,
    allowLiveFrames: false,
    frameOptInDomains: [],
    allowHeaderRelax: false,
    prefetch: 'hover',
    archiveFallback: 'ask',
    archiveService: 'wayback',
    readerFontRole: 'body',
    readerScale: 1,
    readerLineHeight: 1.7,
    readerJustify: false,
    readerParagraphSpacing: 1.1,
    readerShowImages: true,
  },
  threads: {
    collapseOnOpen: 'none',
    autoCollapseDepth: 0,
    collapseTarget: 'gutter',
    showChildCount: true,
    collapsedPreview: true,
    rememberCollapse: true,
    highlightNew: true,
    newHighlightStyle: 'bar',
    newHighlightColor: '',
    newSince: 'last-visit',
    collapseNoNew: false,
    readTracking: 'on-open',
    readStyle: 'dim',
    autoHideRead: false,
    commentSort: 'ranked',
    highlightOp: true,
    showDeleted: true,
    showDead: false,
    codeBlocks: 'scroll',
    showJumpButton: true,
    ancestorPopover: 'hover',
  },
  feeds: {
    defaultFeed: 'top',
    tabs: ['top', 'new', 'best', 'ask', 'show', 'jobs'],
    defaultSort: 'rank',
    timeWindow: 'any',
    hideMinPoints: 0,
    hideMinComments: 0,
    hideJobs: false,
    hideDomains: [],
    hideKeywords: [],
    pagination: 'pages',
    autoRefreshMinutes: 0,
  },
  offline: {
    enabled: false,
    budgetMB: 250,
    cacheArticles: true,
    cacheThreads: true,
    cacheFeeds: ['top'],
    autoCacheRule: 'saved-only',
    autoCacheTopN: 30,
    cacheMinPoints: 50,
    schedule: 'manual',
    refreshMinutes: 60,
    scheduleHour: 7,
    conservative: true,
    highWatermarkPct: 90,
    lowWatermarkPct: 75,
    keepDays: 14,
  },
  ai: {
    provider: 'off',
    models: {},
    ollamaBaseUrl: 'http://localhost:11434',
    baseUrls: {},
    threadDetail: 'auto',
    showSavedSummaries: true,
    autoSummarize: 'on-demand',
    useArticleSummary: true,
    useThreadSummary: true,
    useCommentExplain: true,
    useTranslate: false,
    promptArticle: '',
    promptThread: '',
    promptExplain: '',
    summaryLength: 'medium',
    outputLanguage: '',
    includeAuthorNames: false,
    maxCommentsInPrompt: 120,
    cacheSummaries: true,
    useChat: true,
    chatProvider: 'same',
    chatModels: {},
    useTopics: false,
    topicsOff: [],
    customTopics: [],
    topicFilter: [],
  },
  keyboard: {
    enabled: true,
    keymap: {},
    chordTimeoutMs: 800,
    showHints: true,
  },
  notifications: {
    enabled: false,
    pollMinutes: 15,
    watchOwnComments: true,
    watchOwnStories: true,
    badge: true,
    desktop: false,
    quietHoursEnabled: false,
    quietStartHour: 22,
    quietEndHour: 8,
    maxPerHour: 10,
  },
  privacy: {
    trackReadHistory: true,
    readHistoryDays: 90,
    faviconSource: 'chrome',
    fetchThumbnails: 'cached-only',
    lookupOtherDiscussions: 'on-demand',
    stripTrackingParams: true,
    noReferrer: true,
  },
  advanced: {
    customCssEnabled: false,
    customCss: '',
    experiments: {},
    safeMode: false,
    syncEnabled: true,
    debugLogging: false,
    showLayoutWarnings: true,
    disabledRoutes: ['/submit', '/login', '/changepw'],
  },
};

/** Returns a fresh mutable deep copy of all default setting values. */
export function defaultSettingsValues(): SettingsValues {
  return deepClone(DEFAULT_SETTINGS_VALUES);
}

/** Returns a fresh persisted `Settings` object with no user overrides. */
export function defaultSettings(now: EpochMs = 0): Settings {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    updatedAt: now,
    userPresets: [],
    overrides: {},
  };
}
