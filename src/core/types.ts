/**
 * Newswire core domain types.
 *
 * Rules:
 *  - Pure data. No functions, classes, DOM or chrome.* types in this file.
 *  - Everything here must survive structuredClone and JSON.stringify, so it can
 *    cross runtime.sendMessage, IndexedDB and backup export unchanged.
 *  - Times are epoch SECONDS when they mirror HN (`time`), epoch MILLISECONDS
 *    for our own bookkeeping (`...At` fields). Suffix tells you which.
 *  - Change contracts with the smallest possible edit and record it in
 *    docs/CONTRACTS.md ("Change log").
 */

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** HN item id (story, comment, job, poll). Monotonic: larger id = newer. */
export type ItemId = number;
export type Username = string;
/** Seconds since epoch (HN `time`, Algolia `created_at_i`). */
export type EpochSeconds = number;
/** Milliseconds since epoch (our own timestamps; fields end in `At`). */
export type EpochMs = number;
/** An href/form-action captured from HN markup. Treat as opaque; never rebuild it. */
export type OpaqueAction = string;
/** HTML that has already been sanitised to the allowlist in docs/CONTRACTS.md. */
export type SafeHtml = string;

// ---------------------------------------------------------------------------
// Hacker News model
// ---------------------------------------------------------------------------

export type ItemKind = 'story' | 'job' | 'poll' | 'comment';

/** Title-prefix flavour of a story: "Ask HN:", "Tell HN:", "Show HN:", "Launch HN:". */
export type StoryFlavor = 'ask' | 'tell' | 'show' | 'launch';

export type FeedKind =
  | 'top' //  /news (front page)
  | 'new' //  /newest
  | 'best' //  /best
  | 'active' //  /active
  | 'ask' //  /ask
  | 'show' //  /show
  | 'jobs' //  /jobs
  | 'front' //  /front?day=YYYY-MM-DD
  | 'classic' //  /classic
  | 'site' //  /from?site=example.com
  | 'submitted' //  /submitted?id=user
  | 'favorites' //  /favorites?id=user
  | 'upvoted' //  /upvoted?id=user (own only)
  | 'newcomments' //  /newcomments (comment feed)
  | 'threads'; //  /threads?id=user (comment feed)

/** Identifies a feed page; round-trips to an HN URL and to a Firebase list. */
export interface FeedRef {
  kind: FeedKind;
  /** 1-based page (`?p=`). Default 1. */
  page?: number;
  /** For `front`: YYYY-MM-DD. */
  day?: string;
  /** For `site`: domain. */
  site?: string;
  /** For `submitted`/`favorites`/`upvoted`/`threads`. */
  user?: Username;
}

/** Link-level actions HN exposes for one item, captured as opaque strings. */
export interface ItemActions {
  upvote?: OpaqueAction;
  downvote?: OpaqueAction;
  /** "unvote" / "undown" link shown after voting. */
  unvote?: OpaqueAction;
  fave?: OpaqueAction;
  unfave?: OpaqueAction;
  hide?: OpaqueAction;
  unhide?: OpaqueAction;
  flag?: OpaqueAction;
  unflag?: OpaqueAction;
  edit?: OpaqueAction;
  delete?: OpaqueAction;
  /** Link to the reply page for comments we cannot reply to inline. */
  replyLink?: OpaqueAction;
  /** Inline reply form (item pages while logged in). */
  reply?: ReplyForm;
}

export interface ReplyForm {
  /** Form action (relative to HN origin), usually "comment". */
  action: OpaqueAction;
  /** Hidden fields exactly as found (parent, goto, hmac, ...). Never edited. */
  hidden: Record<string, string>;
  /** Name of the textarea field (usually "text"). */
  textField: string;
}

/** What the logged-in viewer has already done to an item (parsed from the page). */
export interface ViewerItemState {
  vote?: 'up' | 'down';
  faved?: boolean;
  hidden?: boolean;
  flagged?: boolean;
  /** True when HN renders this as the viewer's own item (edit/delete available). */
  own?: boolean;
}

/** Story, job or poll as shown in feeds and at the top of an item page. */
export interface Story {
  id: ItemId;
  kind: Exclude<ItemKind, 'comment'>;
  /** Derived from the title prefix (Ask/Tell/Show/Launch HN); absent for ordinary links and jobs. */
  flavor?: StoryFlavor;
  title: string;
  /** Absolute external URL; absent for Ask HN / text posts. */
  url?: string;
  /** Display domain as HN shows it (`(example.com)`), lowercase, no www. */
  domain?: string;
  /** Sanitised body for Ask/Tell/Show text posts and job text. */
  text?: SafeHtml;
  by?: Username;
  time: EpochSeconds;
  score?: number;
  /** Comment count (Firebase `descendants`). */
  descendants?: number;
  /** 1-based position within the feed page it was parsed from (as HN numbers it). */
  rank?: number;
  /** Bracketed hints parsed from the title, lowercase: ["pdf","video","2019"]. */
  titleTags?: string[];
  dead?: boolean;
  deleted?: boolean;
  /** HN shows "[flagged]" on the row. */
  flagged?: boolean;
  /** Present only when parsed from HTML while logged in. */
  actions?: ItemActions;
  viewer?: ViewerItemState;
  /** Poll options, if kind = 'poll'. */
  pollOptions?: PollOption[];
}

export interface PollOption {
  id: ItemId;
  text: SafeHtml;
  score?: number;
  actions?: ItemActions;
  viewer?: ViewerItemState;
}

export interface Comment {
  id: ItemId;
  /** Root story id. */
  storyId: ItemId;
  /** Immediate parent (story or comment). */
  parent: ItemId;
  /** 0 = top-level. Taken from HN's `td.ind[indent]`, not from pixels. */
  depth: number;
  /**
   * Position in HN's displayed (ranked) order, 0-based, DFS over the whole
   * thread. `Thread.comments` is sorted by this; keep it even if you re-sort.
   */
  order: number;
  by?: Username;
  /** True when `by` is the story's author (set by the parser and the API layer). */
  op?: boolean;
  time: EpochSeconds;
  /** Sanitised comment body. Empty string for tombstones. */
  html: SafeHtml;
  /** Only HTML-parsed pages show scores, and only to the author. */
  score?: number;
  /** Total descendants (HN's `a.togg[n]` is descendants + 1). */
  descendantCount?: number;
  /** Direct children ids in ranked order (derived from `parent`+`order`). */
  childIds?: ItemId[];
  deleted?: boolean;
  dead?: boolean;
  /** HN-side collapsed state at parse time (logged-in users only). */
  collapsedByHn?: boolean;
  actions?: ItemActions;
  viewer?: ViewerItemState;
}

export type ThreadSource = 'html' | 'algolia' | 'firebase';

/** A story plus its whole comment tree, flattened. The unit we render and cache. */
export interface Thread {
  story: Story;
  /** Flat, DFS, ranked order. `depth` + `parent` reconstruct the tree. */
  comments: Comment[];
  source: ThreadSource;
  fetchedAt: EpochMs;
  /** HTML pagination: item pages show 30 top-level comments per `?p=`. */
  page?: number;
  /** Opaque link to the next page of comments ("More"), if any. */
  moreHref?: OpaqueAction;
  /** Firebase `descendants` at fetch time; mismatch with comments.length => stale/partial. */
  expectedCount?: number;
}

export interface User {
  id: Username;
  /** Epoch seconds. */
  created: EpochSeconds;
  karma?: number;
  about?: SafeHtml;
  /** Newest-first ids; may be truncated. */
  submitted?: ItemId[];
  fetchedAt?: EpochMs;
}

/** The logged-in viewer, parsed from the HN top bar. Absent = logged out. */
export interface Viewer {
  username: Username;
  karma?: number;
  /** Opaque logout link (contains auth). */
  logout?: OpaqueAction;
}

// ---------------------------------------------------------------------------
// Parser output
// ---------------------------------------------------------------------------

export type PageKind = 'feed' | 'item' | 'user' | 'comments' | 'other';

export interface ParseWarning {
  code: string;
  message: string;
  /** CSS selector or description of what was missing. */
  detail?: string;
}

export interface FeedPage {
  ref: FeedRef;
  stories: Story[];
  /** Opaque "More" link, if any. */
  moreHref?: OpaqueAction;
}

/** Comment feeds (/newcomments, /threads): comments with their story context. */
export interface CommentFeedPage {
  ref: FeedRef;
  comments: Array<Comment & { storyTitle?: string; onStoryId?: ItemId }>;
  moreHref?: OpaqueAction;
}

/** Result of parsing one HN HTML page. Never throws for layout drift; reports `warnings`. */
export interface ParsedPage {
  kind: PageKind;
  url: string;
  viewer?: Viewer;
  feed?: FeedPage;
  commentFeed?: CommentFeedPage;
  thread?: Thread;
  user?: User;
  /** Bump when parser output semantics change; cached parses compare this. */
  parserVersion: number;
  /** Non-empty => show the "HN layout changed" notice but keep going. */
  warnings: ParseWarning[];
}

// ---------------------------------------------------------------------------
// Local per-story / per-user state (written by us, never by HN)
// ---------------------------------------------------------------------------

/** Per-story reading state. One record per story id. */
export interface ReadState {
  storyId: ItemId;
  /** Opened the thread or the article. */
  read: boolean;
  readAt?: EpochMs;
  /** Last time the thread page was shown. Drives "new since last visit". */
  lastVisitAt?: EpochMs;
  /**
   * Highest comment id seen at last visit. Comment ids are monotonic, so
   * `comment.id > lastSeenMaxCommentId` means "new". Cheap to store.
   */
  lastSeenMaxCommentId?: ItemId;
  /** Comment count at last visit (for feed badges: "+12 new"). */
  lastSeenDescendants?: number;
  /** Collapsed comment ids the user chose (collapse memory). */
  collapsedIds?: ItemId[];
  saved?: boolean;
  pinned?: boolean;
  /** Local favourite (independent of HN's account-level fave). */
  starred?: boolean;
  hidden?: boolean;
  tags?: string[];
  note?: string;
  updatedAt: EpochMs;
}

/** Local label/note attached to a username. */
export interface UserNote {
  user: Username;
  tags?: string[];
  note?: string;
  /** Hex or token name; UI decides rendering. */
  color?: string;
  updatedAt: EpochMs;
}

export interface SavedList {
  id: string;
  name: string;
  storyIds: ItemId[];
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

export interface SavedQuery {
  id: string;
  name: string;
  /** Full-text query, same syntax as SearchBackend.search. */
  query: string;
  filters?: SearchFilters;
  createdAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Filters (mute/filter engine; "collapse, don't remove")
// ---------------------------------------------------------------------------

export type FilterTarget = 'title' | 'url' | 'domain' | 'user' | 'text' | 'any';
export type FilterMatchMode = 'contains' | 'exact' | 'glob' | 'regex';
export type FilterAction = 'collapse' | 'dim' | 'hide' | 'highlight' | 'tag';

export interface FilterRule {
  id: string;
  enabled: boolean;
  name?: string;
  target: FilterTarget;
  mode: FilterMatchMode;
  pattern: string;
  caseSensitive?: boolean;
  action: FilterAction;
  /** Which things the rule applies to. Default: both. */
  appliesTo?: Array<'story' | 'comment'>;
  /** Restrict to some feeds; absent = everywhere. */
  feeds?: FeedKind[];
  /** For `tag` and `highlight`. */
  label?: string;
  /** Auto-expire (temporary mutes). */
  expiresAt?: EpochMs;
  createdAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Settings and presets (owned by core/settings; see docs/CONTRACTS.md)
//
// Model: `Settings` is what gets persisted: a SPARSE set of user overrides plus
// the user's custom presets. Defaults live in code (the settings registry).
// Consumers never read `Settings` directly: they call `resolveSettings()` and get
// a complete `EffectiveSettings` (defaults < active preset < user overrides).
// ---------------------------------------------------------------------------

export const COLOR_TOKENS = [
  'bg',
  'surface',
  'surfaceRaised',
  'text',
  'textMuted',
  'accent',
  'accentText',
  'link',
  'linkVisited',
  'border',
  'highlight',
  'danger',
  'success',
  'focus',
] as const;
export type ColorToken = (typeof COLOR_TOKENS)[number];

export type ColorScheme = 'light' | 'dark' | 'auto';
export type Density = 'compact' | 'comfortable' | 'spacious';
export type RadiusScale = 'none' | 'sm' | 'md' | 'lg';
/** `auto` follows prefers-reduced-motion; `off` also disables smooth scroll and skeleton pulses. */
export type MotionLevel = 'auto' | 'full' | 'reduced' | 'off';
export type FeedLayout = 'list' | 'cards' | 'table';
/**
 * `tree`: open rows joined by depth rails. `blocks`: every comment in its own box.
 * `cards`: one card per top-level thread, rails inside. `flat`: no indent, replies name their parent.
 */
export type ThreadLayout = 'tree' | 'blocks' | 'cards' | 'flat';
export type CommentActionsVisibility = 'always' | 'hover';
export type SplitOrientation = 'auto' | 'horizontal' | 'vertical';

/** Reading ladder: reader -> frame -> native split -> side panel -> new tab. */
export type ReadingMode = 'inline' | 'inpage-split' | 'native-split' | 'sidepanel' | 'newtab';
export type ArticleView = 'reader' | 'frame' | 'original';

export type CommandId = string;
export type KeyChord = string; // e.g. "j", "shift+g", "g g"

export type AiProviderId =
  | 'chrome-builtin'
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'openrouter'
  | 'ollama'
  | 'llamacpp'
  | 'custom';

/** Font family id from the settings font catalogue, or `local:<Family Name>` for an installed font. */
export type FontId = string;
/** Which of the four font families a UI role uses. */
export type FontRole = 'ui' | 'heading' | 'body';
/** Coarse link classes that get their own auto-open behaviour. */
export type LinkKind =
  'article' | 'paper' | 'pdf' | 'video' | 'image' | 'repo' | 'social' | 'other';
export type OpenAction = 'reader' | 'frame' | 'newtab' | 'sidepanel' | 'same-tab';

export type FeedSort = 'rank' | 'newest' | 'points' | 'points-per-hour' | 'comments';
export type TimeWindow = 'any' | '6h' | '24h' | '3d' | '7d' | '30d';
export type ThreadLineStyle = 'none' | 'mono' | 'color' | 'pattern';

export interface AppearanceSettings {
  /** Active preset id (built-in or user preset). */
  presetId: string;
  themeMode: ColorScheme;
  /** CSS colour; '' = use the preset accent. Contrast is enforced at save time. */
  accent: string;
  fontUi: FontId;
  fontHeading: FontId;
  fontBody: FontId;
  fontMono: FontId;
  /** Which family feed titles and comment text use. */
  titleFontRole: FontRole;
  commentFontRole: FontRole;
  /** 1 = 100%. Multiplies every size token. */
  fontScale: number;
  /** Extra multiplier for story titles / comment text (1 = unchanged). */
  titleScale: number;
  commentScale: number;
  /** Comment and UI body line height (unitless). */
  lineHeight: number;
  /** Extra letter spacing in em (WCAG 1.4.12 support). */
  letterSpacing: number;
  /** Reading measure in ch for comments and Reader text. */
  measureCh: number;
  /** Max content width in px; 0 = full window width. */
  contentWidthPx: number;
  density: Density;
  radius: RadiusScale;
  motion: MotionLevel;
  contrast: 'auto' | 'normal' | 'more';
  /** Pair every colour state with an icon/shape/text cue. */
  nonColorCues: boolean;
}

export interface LayoutSettings {
  feedStyle: FeedLayout;
  threadView: ThreadLayout;
  /** `hover` still shows the actions on focus, on the active comment and on touch screens. */
  commentActions: CommentActionsVisibility;
  thumbnails: 'off' | 'small' | 'medium' | 'large';
  thumbnailSide: 'left' | 'right';
  showFavicons: boolean;
  domainDisplay: 'hidden' | 'inline' | 'kicker';
  showRank: boolean;
  scores: 'show' | 'hover' | 'hidden';
  showAuthor: boolean;
  showAge: boolean;
  showCommentCount: boolean;
  showVoteArrows: boolean;
  showReadTime: boolean;
  rowDividers: boolean;
  /** What a click on a feed row's title opens. */
  rowClick: 'article' | 'comments';
  /** Comment indent per level in px; 0 = from density. */
  commentIndentPx: number;
  /** Levels beyond this stop indenting; 0 = unlimited. */
  maxIndentLevels: number;
  threadLineStyle: ThreadLineStyle;
  /** Rail width in px; 0 = from density. */
  threadLineWidthPx: number;
  /** Mono rail colour; '' = token. */
  threadLineColor: string;
  /** Custom depth palette (up to 8 colours); [] = preset palette. */
  depthColors: string[];
  splitOrientation: SplitOrientation;
  /** Article pane share, 0.15..0.85, when side by side. */
  splitRatioHorizontal: number;
  /** Article pane share when stacked. */
  splitRatioVertical: number;
  /** Dock the resizable, collapsible story queue rail beside split view on wide screens. */
  showFeedRail: boolean;
  /** Width in px of the docked story queue rail (240..560). */
  feedRailWidthPx: number;
  defaultPane: 'article' | 'comments' | 'last-used';
  inlineReader: 'off' | 'button' | 'title-click';
  /** Opening one inline reader collapses the others. */
  inlineReaderAccordion: boolean;
  /** Inline reader max height in vh; 0 = grow to content. */
  inlineReaderMaxHeightVh: number;
  stickyHeader: boolean;
}

export interface ReadingSettings {
  openMode: ReadingMode;
  defaultArticleView: ArticleView;
  autoOpen: Record<LinkKind, OpenAction>;
  openLinksInNewTab: boolean;
  /** Master switch for live frames (still opt-in per domain). */
  allowLiveFrames: boolean;
  /** Domains where the user opted in to live framing. */
  frameOptInDomains: string[];
  /** User opted in to relaxing HN's CSP / framing headers (docs/SPIKE-hn-csp.md). */
  allowHeaderRelax: boolean;
  prefetch: 'off' | 'hover' | 'visible';
  archiveFallback: 'off' | 'ask' | 'auto';
  archiveService: 'wayback' | 'archive-today';
  readerFontRole: FontRole;
  /** Extra multiplier for Reader text. */
  readerScale: number;
  readerLineHeight: number;
  readerJustify: boolean;
  /** Paragraph gap in em. */
  readerParagraphSpacing: number;
  readerShowImages: boolean;
}

export interface ThreadSettings {
  collapseOnOpen: 'none' | 'beyond-depth' | 'roots' | 'all';
  /** With `beyond-depth`: collapse replies deeper than this (0 = off). */
  autoCollapseDepth: number;
  collapseTarget: 'header' | 'anywhere' | 'gutter' | 'off';
  showChildCount: boolean;
  collapsedPreview: boolean;
  rememberCollapse: boolean;
  highlightNew: boolean;
  newHighlightStyle: 'bar' | 'tint' | 'badge' | 'all';
  /** Highlight colour; '' = token. */
  newHighlightColor: string;
  newSince: 'last-visit' | '24h' | '7d';
  /** Auto-collapse threads/branches with no new comments since last visit. */
  collapseNoNew: boolean;
  readTracking: 'off' | 'on-open' | 'on-scroll-past' | 'manual';
  readStyle: 'none' | 'dim' | 'strike';
  autoHideRead: boolean;
  commentSort: 'ranked' | 'newest' | 'oldest' | 'replies';
  highlightOp: boolean;
  showDeleted: boolean;
  showDead: boolean;
  codeBlocks: 'scroll' | 'wrap';
  showJumpButton: boolean;
  ancestorPopover: 'off' | 'hover' | 'key';
}

export interface FeedSettings {
  defaultFeed: FeedKind;
  /** Tab order shown in the feed header. */
  tabs: FeedKind[];
  defaultSort: FeedSort;
  timeWindow: TimeWindow;
  /** Quick hide rules; the filters feature owns the rich rule engine. */
  hideMinPoints: number;
  hideMinComments: number;
  hideJobs: boolean;
  hideDomains: string[];
  hideKeywords: string[];
  pagination: 'pages' | 'load-more' | 'infinite';
  /** Background refresh of the open feed; 0 = off. */
  autoRefreshMinutes: number;
}

export interface OfflineSettings {
  enabled: boolean;
  /** Storage budget in MB. */
  budgetMB: number;
  cacheArticles: boolean;
  cacheThreads: boolean;
  cacheFeeds: FeedKind[];
  autoCacheRule: 'off' | 'top-n' | 'visited' | 'saved-only';
  autoCacheTopN: number;
  cacheMinPoints: number;
  schedule: 'manual' | 'interval' | 'daily';
  refreshMinutes: number;
  /** Hour of day (0..23) for the `daily` schedule. */
  scheduleHour: number;
  /** Respect navigator.connection.saveData / metered hints. */
  conservative: boolean;
  /** Evict when usage passes this % of the budget... */
  highWatermarkPct: number;
  /** ...until usage is below this %. */
  lowWatermarkPct: number;
  /** Drop unpinned cached items older than this; 0 = keep until evicted. */
  keepDays: number;
}

export interface AiSettings {
  provider: AiProviderId | 'off';
  models: Partial<Record<AiProviderId, string>>;
  ollamaBaseUrl: string;
  baseUrls: Partial<Record<AiProviderId, string>>;
  threadDetail: 'auto' | 'quick' | 'full';
  showSavedSummaries: boolean;
  autoSummarize: 'off' | 'on-demand' | 'on-open';
  useArticleSummary: boolean;
  useThreadSummary: boolean;
  useCommentExplain: boolean;
  useTranslate: boolean;
  /** '' = built-in prompt. */
  promptArticle: string;
  promptThread: string;
  promptExplain: string;
  summaryLength: 'short' | 'medium' | 'long';
  /** '' = same language as the content. */
  outputLanguage: string;
  includeAuthorNames: boolean;
  maxCommentsInPrompt: number;
  cacheSummaries: boolean;
  /** Show "Ask AI" beside the summary buttons. */
  useChat: boolean;
  /** 'same' = the provider and model used for summaries. */
  chatProvider: AiProviderId | 'same';
  /** Chat model per provider, when `chatProvider` is not 'same'. */
  chatModels: Partial<Record<AiProviderId, string>>;
  /** Tag feed stories by topic. Sends titles and site names to the provider. */
  useTopics: boolean;
  /** Topic ids the reader does not want as tags. Empty = every topic is on. */
  topicsOff: string[];
  /** Names of topics the reader added. */
  customTopics: string[];
  /** Topic ids the feed is limited to. Empty = all stories. */
  topicFilter: string[];
}

export interface KeyboardSettings {
  enabled: boolean;
  /** Only the user's changes; effective map = command defaults + these. [] unbinds a command. */
  keymap: Record<CommandId, KeyChord[]>;
  chordTimeoutMs: number;
  showHints: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  pollMinutes: number;
  watchOwnComments: boolean;
  watchOwnStories: boolean;
  badge: boolean;
  desktop: boolean;
  quietHoursEnabled: boolean;
  quietStartHour: number;
  quietEndHour: number;
  maxPerHour: number;
}

export interface PrivacySettings {
  trackReadHistory: boolean;
  /** 0 = keep forever. */
  readHistoryDays: number;
  faviconSource: 'chrome' | 'site' | 'off';
  fetchThumbnails: 'off' | 'cached-only' | 'on';
  lookupOtherDiscussions: 'off' | 'on-demand' | 'auto';
  stripTrackingParams: boolean;
  noReferrer: boolean;
}

export interface AdvancedSettings {
  customCssEnabled: boolean;
  /** Sanitised at save; applied inside the shadow root only. */
  customCss: string;
  /** Experiment flag id -> on/off. Unknown ids are ignored. */
  experiments: Record<string, boolean>;
  /** Disable presets and custom CSS (recovery). */
  safeMode: boolean;
  /** Replicate settings through chrome.storage.sync. */
  syncEnabled: boolean;
  debugLogging: boolean;
  showLayoutWarnings: boolean;
  /** HN paths where Newswire stays out of the way (e.g. /submit). */
  disabledRoutes: string[];
}

/** Every setting, fully populated. Group names are stable API. */
export interface SettingsValues {
  appearance: AppearanceSettings;
  layout: LayoutSettings;
  reading: ReadingSettings;
  threads: ThreadSettings;
  feeds: FeedSettings;
  offline: OfflineSettings;
  ai: AiSettings;
  keyboard: KeyboardSettings;
  notifications: NotificationSettings;
  privacy: PrivacySettings;
  advanced: AdvancedSettings;
}
export type SettingsGroupId = keyof SettingsValues;
/** Sparse subset of settings (field-level; record/list fields are leaves). */
export type SettingsPatch = { [G in keyof SettingsValues]?: Partial<SettingsValues[G]> };
/** What consumers read: defaults < active preset < user overrides, all groups complete. */
export type EffectiveSettings = SettingsValues;

/** CSS custom property name (`--nw-*`) -> value. */
export type TokenMap = Record<string, string>;

/** A named, shareable bundle: a partial settings patch plus design-token overrides. */
export interface Preset {
  schema: 1;
  id: string;
  name: string;
  description?: string;
  author?: string;
  /** Built-ins ship in code, are immutable; users duplicate to edit. */
  builtin?: boolean;
  /** Provenance when duplicated from another preset. */
  baseId?: string;
  /** Preset-able fields only (registry `preset: true`). */
  settings: SettingsPatch;
  /** Token overrides on top of the design-system palette; `all` applies to both schemes. */
  tokens: { all?: TokenMap; light?: TokenMap; dark?: TokenMap };
  /** Sanitised, size-capped CSS shipped with the preset. */
  customCss?: string;
  createdAt?: EpochMs;
  updatedAt?: EpochMs;
}

/**
 * What is persisted (sparse). Current `schemaVersion` is `CURRENT_SCHEMA_VERSION`
 * in core/settings. Must stay well under the 100 KB `storage.sync` cap; API keys
 * are never part of it (see `Secrets`).
 */
export interface Settings {
  schemaVersion: number;
  updatedAt: EpochMs;
  /** Custom presets only; built-ins ship in code. */
  userPresets: Preset[];
  /** User-set values, by group. Missing = inherit from the active preset / defaults. */
  overrides: SettingsPatch;
}

/** Local-only secrets (storage.local). Never synced, never in backups. */
export interface Secrets {
  apiKeys: Partial<Record<AiProviderId, string>>;
}

/** Shareable JSON envelope for one preset. */
export interface PresetExport {
  format: 'newswire.preset';
  version: 1;
  exportedAt: EpochMs;
  preset: Preset;
}

/** One-file backup of settings + custom presets (never secrets). */
export interface SettingsBackup {
  format: 'newswire.settings';
  version: 1;
  exportedAt: EpochMs;
  schemaVersion: number;
  settings: Pick<Settings, 'overrides' | 'userPresets'>;
}

// ---------------------------------------------------------------------------
// Articles (one pipeline: reader view, offline cache, summaries, TTS, search)
// ---------------------------------------------------------------------------

export type ArticleKind =
  | 'article'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'image'
  | 'repo'
  | 'social'
  | 'paper'
  | 'app'
  | 'file'
  | 'text-post' // no external page (Ask/Tell HN, jobs)
  | 'unknown';

export type ArticleStatus =
  'ok' | 'paywall' | 'blocked' | 'pdf' | 'nontext' | 'js-rendered' | 'error';
export type ExtractMethod =
  'readability' | 'defuddle' | 'inframe' | 'archive' | `api:${string}` | `special:${string}`;

export interface ArticleBlock {
  type: 'h' | 'p' | 'code' | 'li' | 'quote' | 'table';
  text: string;
  level?: number;
}

/** Canonical output of the extraction pipeline. Versioned; immutable once produced. */
export interface ArticleDoc {
  schema: 1;
  url: string;
  finalUrl: string;
  kind: ArticleKind;
  /** 0..1 confidence that `kind` is right (reader auto-open threshold is 0.7). */
  confidence: number;
  title?: string;
  byline?: string;
  siteName?: string;
  lang?: string;
  dir?: 'ltr' | 'rtl';
  publishedTime?: string;
  excerpt?: string;
  leadImage?: string;
  wordCount: number;
  readingMinutes: number;
  /** Sanitised HTML. Render in a shadow root; never innerHTML into the page. */
  html: SafeHtml;
  /** Normalised plain text (summaries, TTS, search). */
  text: string;
  blocks: ArticleBlock[];
  markdown?: string;
  /** sha256 hex of `text`. Summary cache key. */
  contentHash: string;
  extractor: { name: string; version: string; method: ExtractMethod };
  quality: {
    textDensity?: number;
    linkDensity?: number;
    flags: Array<'paywall' | 'js-rendered' | 'truncated' | 'archived'>;
  };
  /** Keys into the blob store for cached images. */
  assets: string[];
  fetchedAt: EpochMs;
  source: 'live' | 'archive';
  /** 'thin' = too little text (paywall, JS shell, stub): the UI should offer a fallback. */
  extraction?: 'ok' | 'thin';
}

/** Persisted wrapper around an ArticleDoc (or a failure). */
export interface ArticleRecord {
  /** Stable key: sha256(finalUrl) hex. */
  key: string;
  url: string;
  storyIds: ItemId[];
  status: ArticleStatus;
  kind: ArticleKind;
  confidence: number;
  /** Absent for failures and non-text kinds; kept for thin extractions (`doc.extraction`). */
  doc?: ArticleDoc;
  error?: string;
  fetchedAt: EpochMs;
  lastAccessedAt: EpochMs;
  sizeBytes: number;
  /** Set when body was evicted but metadata kept; UI shows "re-download". */
  evicted?: boolean;
}

/** Cheap pre-flight facts about a link (headers + type), cached per origin. */
export interface PreflightResult {
  url: string;
  finalUrl: string;
  status: number;
  contentType?: string;
  contentLength?: number;
  isDownload: boolean;
  /** x-frame-options / CSP frame-ancestors analysis for an embedder of news.ycombinator.com. */
  embeddable: 'yes' | 'no' | 'needs-strip' | 'unknown';
  checkedAt: EpochMs;
  /** Content-type sniffed kind (reader pipeline). */
  kind?: ArticleKind;
  /** The final URL differs from the requested one. */
  redirected?: boolean;
  /** Framing facts behind `embeddable`; `csp` only when it carries frame-ancestors. */
  frame?: {
    blockedBy: Array<
      'x-frame-options' | 'frame-ancestors' | 'mixed-content' | 'download' | 'http-error'
    >;
    xFrameOptions?: string;
    frameAncestors?: string;
    csp?: string;
  };
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export type SummaryTargetKind = 'article' | 'thread' | 'subtree';
export type SummaryKind = 'tldr' | 'keypoints' | 'consensus';

/** A claim in a thread summary that points back to comments. */
export interface SummaryCitation {
  commentId: ItemId;
  /** Short verbatim quote, if the model supplied one. */
  quote?: string;
}

export interface Summary {
  /** `${targetKind}:${targetId}:${kind}:${provider}:${model}:${promptVersion}:${contentHash}` */
  key: string;
  targetKind: SummaryTargetKind;
  /** Story id (thread/subtree: subtree root id) or ArticleRecord.key (article). */
  targetId: string;
  kind: SummaryKind;
  provider: AiProviderId;
  model: string;
  promptVersion: string;
  contentHash: string;
  /** Markdown-light text, or a rendered form of `points`. */
  text: string;
  points?: Array<{ text: string; citations?: SummaryCitation[] }>;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  mode?: 'quick' | 'full';
  coverage?: { included: number; total: number };
  createdAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Ask AI (chat about one article or thread)
// ---------------------------------------------------------------------------

export type ChatTargetKind = 'article' | 'thread';

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatInfo {
  provider: AiProviderId;
  /** '' when a local server picks the model itself. */
  model: string;
  /** Set when the model gets only part of the text: comments of a thread, words of an article. */
  coverage?: { included: number; total: number };
}

// ---------------------------------------------------------------------------
// Jobs (durable queue; handlers live in the feature that owns the type)
// ---------------------------------------------------------------------------

/** `paused` = queued but held back by pause(); resume() returns it to `queued`. */
export type JobStatus = 'queued' | 'leased' | 'paused' | 'done' | 'failed' | 'cancelled';
export type JobPriority = 'interactive' | 'prefetch' | 'background';

export type JobPayload =
  | {
      type: 'fetch-thread';
      storyId: ItemId;
      persist: boolean;
      /** Also queue the linked article once the story url is known. */
      article?: boolean;
      /** Refetch even if a fresh copy is cached. */
      force?: boolean;
    }
  | {
      type: 'fetch-feed';
      feed: FeedRef;
      persist: boolean;
      /** Only the first N ranked ids (default: all the feed returns). */
      limit?: number;
      /** Queue a fetch-thread per story (default true). */
      threads?: boolean;
      /** Queue article bodies too. */
      article?: boolean;
      force?: boolean;
    }
  | { type: 'fetch-article'; url: string; storyId?: ItemId; persist: boolean; force?: boolean }
  | { type: 'summarize'; targetKind: SummaryTargetKind; targetId: string; kind: SummaryKind }
  | {
      type: 'index';
      storyId: ItemId;
      /** Drop the story from the search index instead. */ remove?: boolean;
    }
  | { type: 'refresh'; scope: 'cached' | 'feeds' }
  | { type: 'poll-replies' };

export type JobType = JobPayload['type'];

export interface Job<P extends JobPayload = JobPayload> {
  id: string;
  type: P['type'];
  payload: P;
  priority: JobPriority;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  /** Do not run before this time (backoff / scheduling). */
  nextRunAt: EpochMs;
  /** While `status === 'leased'`: when another worker may reclaim it. */
  leaseUntil?: EpochMs;
  /** Same key => enqueue is a no-op while a live job has it. */
  dedupeKey?: string;
  /** Batch id (a cache plan): progress, pause and cancel can address a whole group. */
  group?: string;
  /** Optional self-reported progress of one long job. */
  progress?: { done: number; total: number };
  lastError?: string;
  createdAt: EpochMs;
  updatedAt: EpochMs;
}

// ---------------------------------------------------------------------------
// Storage records and search
// ---------------------------------------------------------------------------

/** Cached story metadata. The listing screens read this store only. */
export interface StoredStory {
  story: Story;
  firstSeenAt: EpochMs;
  lastFetchedAt: EpochMs;
  lastAccessedAt: EpochMs;
  sizeBytes: number;
  domain?: string;
}

/** Cached thread body (separate store so listings never deserialise comments). */
export interface StoredThread {
  storyId: ItemId;
  thread: Thread;
  sizeBytes: number;
  lastAccessedAt: EpochMs;
  evicted?: boolean;
}

export interface StorageUsage {
  totalBytes: number;
  /** Bytes by category: stories, threads, articles, assets, summaries, index, other. */
  byCategory: Record<string, number>;
  /** navigator.storage.estimate() when available. */
  quotaBytes?: number;
  /** Live record counts per category (same keys as byCategory). */
  counts?: Record<string, number>;
}

export interface EvictionPolicy {
  /** Start evicting when used > high * budget... */
  highWatermark: number;
  /** ...until used < low * budget. */
  lowWatermark: number;
  budgetBytes: number;
}

export interface EvictionReport {
  freedBytes: number;
  evicted: { assets: number; articles: number; threads: number };
}

/** `note` = the user's own note/tags on a story (ReadState.note). */
export type SearchDocKind = 'story' | 'comment' | 'article' | 'note';

export interface SearchDoc {
  /** `${kind}:${id}` */
  id: string;
  kind: SearchDocKind;
  storyId: ItemId;
  title?: string;
  domain?: string;
  author?: Username;
  text?: string;
  time?: EpochSeconds;
  /** Story points (stories only); drives the `minPoints` filter. */
  points?: number;
}

export interface SearchFilters {
  kinds?: SearchDocKind[];
  domain?: string;
  author?: Username;
  since?: EpochSeconds;
  until?: EpochSeconds;
  /** Story points at index time. Comments/articles inherit nothing and never match. */
  minPoints?: number;
  savedOnly?: boolean;
  tags?: string[];
}

export interface SearchHit {
  id: string;
  kind: SearchDocKind;
  storyId: ItemId;
  score: number;
  /** Field names that matched, for highlighting. */
  matched: string[];
}

/** Versioned backup envelope; one chunk per store so export can stream. */
export interface BackupChunk {
  format: 'newswire.backup';
  version: 1;
  store: string;
  exportedAt: EpochMs;
  records: unknown[];
}

// ---------------------------------------------------------------------------
// Network
// ---------------------------------------------------------------------------

export type NetErrorKind = 'network' | 'timeout' | 'aborted' | 'http' | 'rate-limited' | 'blocked';

export interface NetErrorInfo {
  kind: NetErrorKind;
  status?: number;
  /** Seconds, from Retry-After, when the server said so. */
  retryAfter?: number;
  message: string;
}

// ---------------------------------------------------------------------------
// Offline cache (plans, cache manager rows, storage report, search results)
// ---------------------------------------------------------------------------

interface CachePlanBase {
  /** Fetch the comment thread (default true). */
  threads: boolean;
  /** Fetch the linked article body (needs the optional https host permission). */
  articles: boolean;
  /** Refetch even when a fresh copy is cached. */
  force?: boolean;
  priority?: JobPriority;
  label?: string;
}

/** What "cache this" means. Executed as a job group (see Job.group). */
export type CachePlan =
  | (CachePlanBase & { kind: 'feed'; feed: FeedRef; topN: number })
  /** "Everything on this page": the stories the content script parsed. */
  | (CachePlanBase & { kind: 'page'; stories: Story[] })
  /** Saved/pinned items touched in the last `sinceDays` days. */
  | (CachePlanBase & { kind: 'saved'; sinceDays: number; include: Array<'saved' | 'pinned'> })
  | (CachePlanBase & { kind: 'stories'; storyIds: ItemId[] })
  /** Refresh what is already cached, using updates + age policy. */
  | { kind: 'refresh-cached'; label?: string; priority?: JobPriority };

export type PlanState = 'running' | 'paused' | 'done' | 'cancelled' | 'failed' | 'unknown';

export interface PlanProgress {
  planId: string;
  label?: string;
  state: PlanState;
  /** Jobs seen in the group so far (grows while a feed plan expands). */
  total: number;
  done: number;
  failed: number;
  cancelled: number;
  running: number;
  queued: number;
  paused: number;
  startedAt: EpochMs;
  updatedAt: EpochMs;
  warnings: string[];
}

export interface CacheEntryPart {
  cached: boolean;
  /** Stored bytes (compressed when compressed). */
  bytes: number;
  fetchedAt?: EpochMs;
  /** Body was evicted; metadata kept ("re-download"). */
  evicted?: boolean;
}

/** One row of the cache manager (options "Offline" page). */
export interface CacheEntry {
  storyId: ItemId;
  title: string;
  domain?: string;
  url?: string;
  by?: Username;
  time: EpochSeconds;
  score?: number;
  descendants?: number;
  thread: CacheEntryPart & { commentCount?: number };
  article: CacheEntryPart;
  totalBytes: number;
  pinned: boolean;
  saved: boolean;
  starred: boolean;
  lastAccessedAt: EpochMs;
  lastFetchedAt: EpochMs;
}

export interface CacheQuery {
  sort?: 'size' | 'lastAccessed' | 'fetched' | 'time' | 'title';
  direction?: 'asc' | 'desc';
  filter?: {
    pinned?: boolean;
    saved?: boolean;
    hasThread?: boolean;
    hasArticle?: boolean;
    evicted?: boolean;
    domain?: string;
    text?: string;
  };
  limit?: number;
  offset?: number;
}

export type StorageLevel = 'ok' | 'warn' | 'critical';

export interface StorageReportCategory {
  id: string;
  label: string;
  bytes: number;
  count?: number;
  /** Share of totalBytes, 0..1. */
  fraction: number;
}

/** Everything the options "Storage" panel shows. */
export interface StorageReport {
  totalBytes: number;
  categories: StorageReportCategory[];
  /** Browser quota and origin usage from navigator.storage.estimate(), when available. */
  quotaBytes?: number;
  originUsageBytes?: number;
  budgetBytes?: number;
  /** totalBytes / budgetBytes. */
  budgetFraction?: number;
  /** ok < 0.75 of budget (or quota), warn < 0.9, critical above. */
  level: StorageLevel;
  persisted?: boolean;
  /** Biggest single cached items. */
  largest: Array<{ kind: 'thread' | 'article'; id: string; title?: string; bytes: number }>;
  generatedAt: EpochMs;
}

/** A snippet with highlight ranges (UTF-16 offsets into `text`). Render without innerHTML. */
export interface SearchSnippet {
  text: string;
  marks: Array<[number, number]>;
}

export interface SearchResult {
  id: string;
  kind: SearchDocKind;
  storyId: ItemId;
  score: number;
  matched: string[];
  /** Terms that matched (stemmed/fuzzy-expanded forms as indexed). */
  terms: string[];
  title?: string;
  domain?: string;
  author?: Username;
  time?: EpochSeconds;
  snippet?: SearchSnippet;
}
