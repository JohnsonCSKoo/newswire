import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CommandId,
  FeedPage,
  ItemId,
  KeyChord,
  LayoutSettings,
  OpaqueAction,
  ReadState,
  Story,
  ThreadSettings,
  UserNote,
} from '@core/types';
import {
  compileRules,
  computePointsPerHour,
  evaluateStoryFilters,
  filterByTimeWindow,
  filterUnread,
  sortStories,
  type FilterDecision,
  type ReadStateLookup,
  type ScopedFilterRule,
  type StorySort,
  type StoryTimeWindow,
} from '@features/filters';
import {
  Button,
  COPY,
  EmptyState,
  ErrorState,
  IconButton,
  OfflineIcon,
  RefreshIcon,
  SearchIcon,
  Select,
  SettingsIcon,
  Skeleton,
  type SelectOption,
} from '@ui/design-system';
import { useKeyboardShortcuts } from './keymap';
import { StoryRow, type StoryRowLayout } from './StoryRow';
import { TopicPicker } from './TopicPicker';

export type FeedTabId = 'top' | 'new' | 'best' | 'ask' | 'show' | 'jobs' | 'saved' | 'offline';

const FEED_TABS: readonly { id: FeedTabId; label: string }[] = [
  { id: 'top', label: COPY.nav.tabs.top },
  { id: 'new', label: COPY.nav.tabs.new },
  { id: 'best', label: COPY.nav.tabs.best },
  { id: 'ask', label: COPY.nav.tabs.ask },
  { id: 'show', label: COPY.nav.tabs.show },
  { id: 'jobs', label: COPY.nav.tabs.jobs },
  { id: 'saved', label: COPY.nav.tabs.saved },
  { id: 'offline', label: 'Offline' },
];

const SORT_OPTIONS: readonly SelectOption<StorySort>[] = [
  { value: 'hn', label: 'HN rank' },
  { value: 'points', label: 'Points' },
  { value: 'comments', label: 'Comments' },
  { value: 'newest', label: 'Newest' },
  { value: 'points-per-hour', label: 'Velocity (pts/hr)' },
];

const WINDOW_OPTIONS: readonly SelectOption<StoryTimeWindow>[] = [
  { value: 'all', label: 'All time' },
  { value: '6h', label: '6 hours' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

export interface FeedTopicFilter {
  /** False until the reader turns story topics on. */
  enabled: boolean;
  onEnable: () => void;
  /** Topics that are on, with how many stories in this feed have each. */
  topics: readonly { id: string; name: string; count: number }[];
  /** Ids the feed is limited to. Empty = every story. */
  selected: readonly string[];
  onChange: (ids: string[]) => void;
  status: 'idle' | 'loading' | 'error';
  error: string | null;
  onRetry: () => void;
  /** Opens the settings page, where topics are added and turned off. */
  onManage: () => void;
}

export interface FeedViewProps {
  page?: FeedPage;
  activeTab?: FeedTabId;
  onTabChange?: (tab: FeedTabId) => void;
  layout?: StoryRowLayout;
  layoutSettings?: Partial<LayoutSettings>;
  threadSettings?: Partial<ThreadSettings>;
  readStates?: ReadStateLookup;
  userNotes?: ReadonlyMap<string, UserNote> | Readonly<Record<string, UserNote>>;
  cachedStoryIds?: ReadonlySet<ItemId>;
  filterRules?: readonly ScopedFilterRule[];
  sort?: StorySort;
  defaultSort?: StorySort;
  onSortChange?: (sort: StorySort) => void;
  timeWindow?: StoryTimeWindow;
  defaultTimeWindow?: StoryTimeWindow;
  onTimeWindowChange?: (window: StoryTimeWindow) => void;
  hideRead?: boolean;
  defaultHideRead?: boolean;
  onHideReadChange?: (hideRead: boolean) => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  onOpenSearch?: () => void;
  presets?: readonly { id: string; name: string }[];
  activePresetId?: string;
  onPresetChange?: (presetId: string) => void;
  onBulkCache?: () => void;
  /** Replaces the cache button's label while a plan runs, and disables it. */
  bulkCacheLabel?: string;
  /** Feed tabs, preset picker and settings. Hosts with their own top bar turn this off. */
  showNav?: boolean;
  onOpenSettings?: () => void;
  onLoadMore?: (moreHref: OpaqueAction) => void;
  onRefresh?: () => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  nowMs?: number;
  keymap?: Readonly<Record<CommandId, readonly KeyChord[]>>;
  keyboardEnabled?: boolean;
  expandedInlineIds?: ReadonlySet<ItemId>;
  renderInlineSlot?: (story: Story) => ComponentChildren;
  onOpenArticle?: (story: Story) => void;
  onOpenThread?: (story: Story) => void;
  onOpenSplit?: (story: Story) => void;
  onToggleInline?: (story: Story) => void;
  onUpvote?: (story: Story, action: OpaqueAction) => void;
  onUnvote?: (story: Story, action: OpaqueAction) => void;
  onToggleSave?: (story: Story) => void;
  onTogglePin?: (story: Story) => void;
  onHide?: (story: Story, action?: OpaqueAction) => void;
  /** Topic names to show per story. */
  storyTopics?: Readonly<Record<ItemId, readonly string[]>>;
  /** Topic picker in the toolbar. Leave out to hide it. */
  topicFilter?: FeedTopicFilter;
  /** Reports the stories on screen, in order, after sorting, filtering and search. */
  onVisibleStoriesChange?: (stories: Story[]) => void;
}

function toReadStateMap(lookup?: ReadStateLookup): Map<ItemId, ReadState> {
  const map = new Map<ItemId, ReadState>();
  if (!lookup) return map;
  if (lookup instanceof Map) {
    for (const [k, v] of lookup.entries()) map.set(k, v);
    return map;
  }
  if (Array.isArray(lookup)) {
    for (const rs of lookup) map.set(rs.storyId, rs);
    return map;
  }
  for (const [k, rs] of Object.entries(lookup)) {
    if (rs) map.set(Number(k), rs);
  }
  return map;
}

function getUserNote(
  notes: ReadonlyMap<string, UserNote> | Readonly<Record<string, UserNote>> | undefined,
  username: string | undefined,
): UserNote | undefined {
  if (!notes || !username) return undefined;
  if (notes instanceof Map) return notes.get(username);
  return (notes as Record<string, UserNote>)[username];
}

export function FeedView({
  page,
  activeTab,
  onTabChange,
  layout,
  layoutSettings,
  threadSettings,
  readStates,
  userNotes,
  cachedStoryIds,
  filterRules = [],
  sort: controlledSort,
  defaultSort = 'hn',
  onSortChange,
  timeWindow: controlledWindow,
  defaultTimeWindow = 'all',
  onTimeWindowChange,
  hideRead: controlledHideRead,
  defaultHideRead = false,
  onHideReadChange,
  searchQuery: controlledSearch,
  onSearchChange,
  onOpenSearch,
  presets,
  activePresetId,
  onPresetChange,
  onBulkCache,
  bulkCacheLabel,
  showNav = true,
  onOpenSettings,
  onLoadMore,
  onRefresh,
  loading = false,
  error = null,
  onRetry,
  nowMs,
  keymap,
  keyboardEnabled = true,
  expandedInlineIds: controlledExpandedIds,
  renderInlineSlot,
  onOpenArticle,
  onOpenThread,
  onOpenSplit,
  onToggleInline,
  onUpvote,
  onUnvote,
  onToggleSave,
  onTogglePin,
  onHide,
  storyTopics,
  topicFilter,
  onVisibleStoriesChange,
}: FeedViewProps) {
  const [internalSort, setInternalSort] = useState<StorySort>(defaultSort);
  const [internalWindow, setInternalWindow] = useState<StoryTimeWindow>(defaultTimeWindow);
  const [internalHideRead, setInternalHideRead] = useState<boolean>(
    defaultHideRead || Boolean(threadSettings?.autoHideRead),
  );
  const [internalSearch, setInternalSearch] = useState('');
  const [internalExpandedIds, setInternalExpandedIds] = useState<Set<ItemId>>(() => new Set());
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [showFilteredGroup, setShowFilteredGroup] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Set<ItemId>>(() => new Set());

  // Settings arrive after the first render.
  const autoHideRead = defaultHideRead || Boolean(threadSettings?.autoHideRead);
  useEffect(() => setInternalSort(defaultSort), [defaultSort]);
  useEffect(() => setInternalWindow(defaultTimeWindow), [defaultTimeWindow]);
  useEffect(() => setInternalHideRead(autoHideRead), [autoHideRead]);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const effectiveSort = controlledSort ?? internalSort;
  const effectiveWindow = controlledWindow ?? internalWindow;
  const effectiveHideRead = controlledHideRead ?? internalHideRead;
  const effectiveSearch = controlledSearch ?? internalSearch;
  const effectiveExpanded = controlledExpandedIds ?? internalExpandedIds;
  const effectiveLayout: StoryRowLayout = layout ?? layoutSettings?.feedStyle ?? 'list';
  const normalizedLayout = effectiveLayout === 'card' ? 'cards' : effectiveLayout;
  const effectiveNow = nowMs ?? Date.now();
  const effectiveTab: FeedTabId = activeTab ?? (page?.ref.kind as FeedTabId) ?? 'top';

  const readStateMap = useMemo(() => toReadStateMap(readStates), [readStates]);

  const handleSortChange = (next: StorySort) => {
    setInternalSort(next);
    onSortChange?.(next);
  };

  const handleWindowChange = (next: StoryTimeWindow) => {
    setInternalWindow(next);
    onTimeWindowChange?.(next);
  };

  const handleToggleHideRead = () => {
    const next = !effectiveHideRead;
    setInternalHideRead(next);
    onHideReadChange?.(next);
  };

  const handleSearchInput = (next: string) => {
    setInternalSearch(next);
    onSearchChange?.(next);
  };

  const handleToggleInline = (story: Story) => {
    if (onToggleInline) {
      onToggleInline(story);
      return;
    }
    setInternalExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(story.id)) {
        next.delete(story.id);
      } else {
        if (layoutSettings?.inlineReaderAccordion) {
          next.clear();
        }
        next.add(story.id);
      }
      return next;
    });
  };

  // Pipeline: time window -> unread filter -> search filter -> sort -> rule evaluation
  const { visibleEntries, filteredEntries, velocityMap } = useMemo(() => {
    const rawStories = page?.stories ?? [];
    const windowed = filterByTimeWindow(rawStories, effectiveWindow, effectiveNow);
    const unreadFiltered = effectiveHideRead
      ? filterUnread(windowed, readStateMap, { keepPinned: true, keepSaved: true })
      : windowed;

    const trimmedQuery = effectiveSearch.trim().toLowerCase();
    const searchFiltered = trimmedQuery
      ? unreadFiltered.filter((story) => {
          const hay = [story.title, story.domain ?? '', story.by ?? ''].join(' ').toLowerCase();
          return hay.includes(trimmedQuery);
        })
      : unreadFiltered;

    const sorted = sortStories(searchFiltered, effectiveSort, effectiveNow);

    const velocities = new Map<ItemId, number>();
    if (effectiveSort === 'points-per-hour') {
      for (const s of sorted) {
        velocities.set(s.id, computePointsPerHour(s, effectiveNow));
      }
    }

    const compiled = compileRules(filterRules, effectiveNow);
    const visible: Array<{ story: Story; decision: FilterDecision }> = [];
    const filtered: Array<{ story: Story; decision: FilterDecision }> = [];

    for (const story of sorted) {
      const decision = evaluateStoryFilters(story, compiled, effectiveNow, page?.ref.kind);
      if (
        (decision.action === 'collapse' || decision.action === 'hide') &&
        !revealedIds.has(story.id)
      ) {
        filtered.push({ story, decision });
      } else {
        visible.push({ story, decision });
      }
    }

    return { visibleEntries: visible, filteredEntries: filtered, velocityMap: velocities };
  }, [
    page?.stories,
    page?.ref.kind,
    effectiveWindow,
    effectiveNow,
    effectiveHideRead,
    readStateMap,
    effectiveSearch,
    effectiveSort,
    filterRules,
    revealedIds,
  ]);

  useEffect(() => {
    onVisibleStoriesChange?.(visibleEntries.map((entry) => entry.story));
  }, [onVisibleStoriesChange, visibleEntries]);

  // Clamp activeIndex if visible list shrinks
  useEffect(() => {
    if (activeIndex >= visibleEntries.length) {
      setActiveIndex(visibleEntries.length - 1);
    }
  }, [visibleEntries.length, activeIndex]);

  const activeStory = activeIndex >= 0 ? visibleEntries[activeIndex]?.story : undefined;
  const activeStoryId = activeStory?.id;

  useEffect(() => {
    if (activeStoryId === undefined) return;
    rootRef.current
      ?.querySelector(`.nw-story[data-story-id="${activeStoryId}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [activeStoryId]);

  useKeyboardShortcuts(
    {
      'feed.next': () => {
        if (visibleEntries.length === 0) return;
        setActiveIndex((prev) => (prev < 0 ? 0 : Math.min(prev + 1, visibleEntries.length - 1)));
      },
      'feed.prev': () => {
        if (visibleEntries.length === 0) return;
        setActiveIndex((prev) => (prev <= 0 ? 0 : prev - 1));
      },
      'feed.open': () => {
        if (!activeStory) return;
        if (onOpenSplit) onOpenSplit(activeStory);
        else if (onOpenThread) onOpenThread(activeStory);
        else if (onOpenArticle) onOpenArticle(activeStory);
      },
      'feed.openArticle': () => {
        if (!activeStory) return;
        onOpenArticle?.(activeStory);
      },
      'feed.openComments': () => {
        if (!activeStory) return;
        onOpenThread?.(activeStory);
      },
      'feed.toggleInline': () => {
        if (!activeStory) return;
        handleToggleInline(activeStory);
      },
      'feed.save': () => {
        if (!activeStory) return;
        onToggleSave?.(activeStory);
      },
      'feed.refresh': () => {
        onRefresh?.();
      },
      'search.focus': () => {
        if (onOpenSearch) {
          onOpenSearch();
        } else {
          searchInputRef.current?.focus();
        }
      },
      'nav.top': () => onTabChange?.('top'),
      'nav.new': () => onTabChange?.('new'),
      'nav.best': () => onTabChange?.('best'),
      'nav.ask': () => onTabChange?.('ask'),
      'nav.show': () => onTabChange?.('show'),
      'nav.jobs': () => onTabChange?.('jobs'),
      'nav.saved': () => onTabChange?.('saved'),
      'nav.offline': () => onTabChange?.('offline'),
    },
    { keymap, enabled: keyboardEnabled },
  );

  const presetOptions: SelectOption[] = useMemo(
    () => (presets ?? []).map((p) => ({ value: p.id, label: p.name })),
    [presets],
  );

  const handleRevealStory = (storyId: ItemId) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      next.add(storyId);
      return next;
    });
  };

  const handleClearFilters = () => {
    handleSearchInput('');
    handleWindowChange('all');
    if (effectiveHideRead) handleToggleHideRead();
    setShowFilteredGroup(true);
    topicFilter?.onChange([]);
  };

  return (
    <div class="nw-feed-root" data-feed-style={normalizedLayout} ref={rootRef}>
      <header class="nw-feed-topbar">
        {showNav ? (
          <div class="nw-feed-topbar__row">
            <nav class="nw-feed-nav" aria-label="Feeds">
              {FEED_TABS.map((tab) => {
                const isCurrent = tab.id === effectiveTab;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    class={['nw-feed-nav__tab', isCurrent ? 'nw-feed-nav__tab--active' : '']
                      .filter(Boolean)
                      .join(' ')}
                    aria-current={isCurrent ? 'page' : undefined}
                    onClick={() => onTabChange?.(tab.id)}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </nav>

            <div class="nw-feed-tools">
              {presetOptions.length > 0 && onPresetChange ? (
                <Select
                  aria-label={COPY.nav.switchPreset}
                  value={activePresetId ?? presetOptions[0]!.value}
                  options={presetOptions}
                  onChange={onPresetChange}
                />
              ) : null}

              {onRefresh ? (
                <IconButton
                  aria-label="Refresh feed"
                  size="sm"
                  bordered
                  tooltip="Refresh feed"
                  onClick={onRefresh}
                >
                  <RefreshIcon size={15} />
                </IconButton>
              ) : null}

              {onOpenSettings ? (
                <IconButton
                  aria-label={COPY.nav.openSettings}
                  size="sm"
                  bordered
                  tooltip={COPY.nav.openSettings}
                  onClick={onOpenSettings}
                >
                  <SettingsIcon size={15} />
                </IconButton>
              ) : null}
            </div>
          </div>
        ) : null}

        <div class="nw-feed-toolbar">
          <div class="nw-feed-toolbar__group">
            <Select
              aria-label="Sort stories"
              value={effectiveSort}
              options={SORT_OPTIONS}
              onChange={handleSortChange}
            />

            <Select
              aria-label="Time window"
              value={effectiveWindow}
              options={WINDOW_OPTIONS}
              onChange={handleWindowChange}
            />

            <Button
              variant={effectiveHideRead ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={effectiveHideRead ? 'true' : 'false'}
              onClick={handleToggleHideRead}
            >
              {COPY.feed.hideRead}
            </Button>

            {topicFilter ? <TopicPicker topicFilter={topicFilter} /> : null}
          </div>

          <div class="nw-feed-toolbar__group">
            <div class="nw-feed-search-wrap">
              <span class="nw-feed-search-icon" aria-hidden="true">
                <SearchIcon size={14} />
              </span>
              <input
                ref={searchInputRef}
                type="search"
                class="nw-feed-search-input"
                aria-label={COPY.feed.filterFeed}
                placeholder={COPY.feed.filterFeed}
                value={effectiveSearch}
                onInput={(e) => handleSearchInput(e.currentTarget.value)}
              />
            </div>

            {onBulkCache ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<OfflineIcon size={14} />}
                disabled={bulkCacheLabel !== undefined}
                onClick={onBulkCache}
              >
                {bulkCacheLabel ?? COPY.feed.cacheFrontPage}
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      {error ? (
        <ErrorState
          heading={COPY.feed.errorHeading}
          body={error}
          retryLabel={COPY.feed.retryFetch}
          onRetry={onRetry}
        />
      ) : null}

      {loading ? (
        <div
          class="nw-feed-list nw-feed-list--list"
          role="status"
          aria-label={COPY.feed.loadingStories}
        >
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} class="nw-feed-skeleton-row">
              <Skeleton width={20} height={14} />
              <Skeleton width={36} height={34} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <Skeleton width="72%" height={16} />
                <Skeleton width="42%" height={12} />
              </div>
              <Skeleton width={80} height={28} />
            </div>
          ))}
        </div>
      ) : null}

      {!loading && visibleEntries.length === 0 && filteredEntries.length === 0 ? (
        effectiveHideRead && (page?.stories.length ?? 0) > 0 ? (
          <EmptyState
            heading={COPY.feed.emptyUnreadHeading}
            body={COPY.feed.emptyUnreadBody}
            actionLabel={COPY.feed.showReadStories}
            onAction={handleToggleHideRead}
          />
        ) : effectiveTab === 'saved' &&
          !(topicFilter?.enabled && topicFilter.selected.length > 0) ? (
          <EmptyState
            heading={COPY.feed.emptySavedHeading}
            body={COPY.feed.emptySavedBody}
            actionLabel={COPY.feed.goToTop}
            onAction={() => onTabChange?.('top')}
          />
        ) : (
          <EmptyState
            heading={COPY.feed.emptyFilterHeading}
            body="No stories match the active filters on this page."
            actionLabel={COPY.feed.clearFeedFilters}
            onAction={handleClearFilters}
          />
        )
      ) : null}

      {!loading && visibleEntries.length > 0 ? (
        <ol class={`nw-feed-list nw-feed-list--${normalizedLayout}`} aria-label="Stories">
          {visibleEntries.map(({ story, decision }, index) => {
            const expanded = effectiveExpanded.has(story.id);
            const inlineSlot = expanded && renderInlineSlot ? renderInlineSlot(story) : undefined;
            return (
              <StoryRow
                key={story.id}
                story={story}
                layout={normalizedLayout}
                lead={index === 0 && !effectiveSearch.trim()}
                readState={readStateMap.get(story.id)}
                userNote={getUserNote(userNotes, story.by)}
                decision={decision}
                topics={storyTopics?.[story.id]}
                active={index === activeIndex}
                expandedInline={expanded}
                inlineSlot={inlineSlot}
                cached={cachedStoryIds?.has(story.id) ?? false}
                nowMs={effectiveNow}
                showVelocity={effectiveSort === 'points-per-hour'}
                pointsPerHour={velocityMap.get(story.id)}
                showRank={layoutSettings?.showRank ?? true}
                showFavicons={layoutSettings?.showFavicons ?? true}
                domainDisplay={layoutSettings?.domainDisplay ?? 'inline'}
                scores={layoutSettings?.scores ?? 'show'}
                showAuthor={layoutSettings?.showAuthor ?? true}
                showAge={layoutSettings?.showAge ?? true}
                showCommentCount={layoutSettings?.showCommentCount ?? true}
                showVoteArrows={layoutSettings?.showVoteArrows ?? true}
                readStyle={threadSettings?.readStyle ?? 'dim'}
                onSelect={() => setActiveIndex(index)}
                onOpenArticle={onOpenArticle}
                onOpenThread={onOpenThread}
                onOpenSplit={onOpenSplit}
                onToggleInline={onToggleInline || renderInlineSlot ? handleToggleInline : undefined}
                onUpvote={onUpvote}
                onUnvote={onUnvote}
                onToggleSave={onToggleSave}
                onTogglePin={onTogglePin}
                onHide={onHide}
              />
            );
          })}
        </ol>
      ) : null}

      {!loading && filteredEntries.length > 0 ? (
        <section class="nw-feed-filtered-bar" aria-label="Filtered stories">
          <div class="nw-feed-filtered-bar__head">
            <span>
              {filteredEntries.length}{' '}
              {filteredEntries.length === 1 ? 'filtered story' : 'filtered stories'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={showFilteredGroup ? 'true' : 'false'}
              onClick={() => setShowFilteredGroup((prev) => !prev)}
            >
              {showFilteredGroup ? 'Hide filtered' : 'Show filtered'}
            </Button>
          </div>

          {showFilteredGroup ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {filteredEntries.map(({ story, decision }) => (
                <div key={story.id} class="nw-story--collapsed" data-filtered-story-id={story.id}>
                  <span>
                    Collapsed by rule <strong>{decision.reasons[0] ?? 'filter'}</strong> — &ldquo;
                    {story.title}&rdquo;
                  </span>
                  <Button variant="secondary" size="sm" onClick={() => handleRevealStory(story.id)}>
                    {COPY.feed.showStory}
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {!loading && page?.moreHref && onLoadMore ? (
        <div class="nw-feed-pagination">
          <Button variant="secondary" size="md" onClick={() => onLoadMore(page.moreHref!)}>
            {COPY.feed.loadNextPage}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
