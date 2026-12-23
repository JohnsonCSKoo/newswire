import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  CommandId,
  Comment,
  ItemId,
  KeyChord,
  OpaqueAction,
  ReadState,
  ReplyForm,
  Story,
  Thread,
  ThreadSettings,
  UserNote,
} from '@core/types';
import { DEFAULT_SETTINGS_VALUES } from '@core/settings';
import {
  compileRules,
  evaluateCommentFilters,
  stripHtmlToText,
  type FilterDecision,
  type ScopedFilterRule,
} from '@features/filters';
import {
  ArrowLeftIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  IconButton,
  Button,
  COPY,
  EmptyState,
  ErrorState,
  Favicon,
  OfflineIcon,
  Skeleton,
  SparklesIcon,
  SplitIcon,
  Tag,
  UpvoteIcon,
} from '@ui/design-system';
import { useKeyboardShortcuts } from '@ui/feed';
import { CommentNode } from './CommentNode';
import { ReplyComposer } from './ReplyComposer';
import { ThreadSearchBar } from './ThreadSearchBar';
import {
  arrangeComments,
  buildAncestorChain,
  buildCommentMap,
  computeAutoCollapsed,
  computeNewComments,
  computeUnchangedSubtreeRoots,
  computeVisibleComments,
  formatThreadRelativeTime,
  getRootAncestorId,
} from './utils';

export type ThreadFilterMode = 'all' | 'new' | 'op';

export interface ThreadViewProps {
  thread?: Thread;
  readState?: ReadState;
  userNotes?: ReadonlyMap<string, UserNote> | Readonly<Record<string, UserNote>>;
  filterRules?: readonly ScopedFilterRule[];
  threadSettings?: Partial<ThreadSettings>;
  maxIndentLevels?: number;
  highlightedCommentId?: ItemId | null;
  /** Hide the story body in the header when it is already shown in the post pane. */
  hideStoryText?: boolean;
  cached?: boolean;
  pinned?: boolean;
  loading?: boolean;
  error?: string | null;
  nowMs?: number;
  keymap?: Readonly<Record<CommandId, readonly KeyChord[]>>;
  keyboardEnabled?: boolean;
  onCollapsedChange?: (collapsedIds: ItemId[]) => void;
  onBackToFeed?: () => void;
  onOpenSplit?: (story: Story) => void;
  onSummarize?: (thread: Thread) => void;
  summaryLoading?: boolean;
  hasSummary?: boolean;
  summaryOpen?: boolean;
  onTogglePin?: (story: Story) => void;
  onToggleSave?: (story: Story) => void;
  onUpvoteStory?: (story: Story, action: OpaqueAction) => void;
  onUnvoteStory?: (story: Story, action: OpaqueAction) => void;
  onUpvoteComment?: (comment: Comment, action: OpaqueAction) => void;
  onUnvoteComment?: (comment: Comment, action: OpaqueAction) => void;
  onFaveComment?: (comment: Comment, action: OpaqueAction) => void;
  onFlagComment?: (comment: Comment, action: OpaqueAction) => void;
  /** Load the form behind a comment's reply link. The host reports failures and returns null. */
  onLoadReplyForm?: (link: OpaqueAction) => Promise<ReplyForm | null>;
  onSubmitReply?: (form: ReplyForm, text: string) => void | Promise<void>;
  onLoadMore?: (moreHref: OpaqueAction) => void;
  onRetry?: () => void;
}

function lookupUserNote(
  notes: ReadonlyMap<string, UserNote> | Readonly<Record<string, UserNote>> | undefined,
  username: string | undefined,
): UserNote | undefined {
  if (!notes || !username) return undefined;
  if (notes instanceof Map) return notes.get(username);
  return (notes as Record<string, UserNote>)[username];
}

export function ThreadView({
  thread,
  readState,
  userNotes,
  filterRules = [],
  threadSettings,
  maxIndentLevels,
  highlightedCommentId = null,
  hideStoryText = false,
  cached = false,
  pinned = false,
  loading = false,
  error = null,
  nowMs,
  keymap,
  keyboardEnabled = true,
  onCollapsedChange,
  onBackToFeed,
  onOpenSplit,
  onLoadReplyForm,
  onSummarize,
  summaryLoading = false,
  hasSummary = false,
  summaryOpen = false,
  onTogglePin,
  onToggleSave,
  onUpvoteStory,
  onUnvoteStory,
  onUpvoteComment,
  onUnvoteComment,
  onFaveComment,
  onFlagComment,
  onSubmitReply,
  onLoadMore,
  onRetry,
}: ThreadViewProps) {
  const effectiveNow = nowMs ?? Date.now();
  const prefs = { ...DEFAULT_SETTINGS_VALUES.threads, ...threadSettings };
  const { commentSort, showDeleted, showDead, collapseOnOpen, autoCollapseDepth } = prefs;
  const allComments = thread?.comments;
  const comments = useMemo(
    () => arrangeComments(allComments ?? [], { commentSort, showDeleted, showDead }),
    [allComments, commentSort, showDeleted, showDead],
  );

  const newCommentIds = useMemo(
    () =>
      thread && prefs.highlightNew
        ? computeNewComments(thread, readState, prefs.newSince, nowMs)
        : new Set<ItemId>(),
    [thread, readState, prefs.highlightNew, prefs.newSince, nowMs],
  );

  /** What is folded before the user touches anything: their saved state, or the setting. */
  const initialCollapsed = useMemo(
    () =>
      new Set(
        readState?.collapsedIds ??
          computeAutoCollapsed(comments, collapseOnOpen, autoCollapseDepth),
      ),
    [readState?.collapsedIds, comments, collapseOnOpen, autoCollapseDepth],
  );
  const [collapsedSet, setCollapsedSet] = useState<Set<ItemId>>(initialCollapsed);
  const [autoCollapseNoNew, setAutoCollapseNoNew] = useState<boolean>(prefs.collapseNoNew);
  // Settings arrive after the first render.
  useEffect(() => setAutoCollapseNoNew(prefs.collapseNoNew), [prefs.collapseNoNew]);
  const [filterMode, setFilterMode] = useState<ThreadFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [activeCommentId, setActiveCommentId] = useState<ItemId | null>(highlightedCommentId);
  const [ancestorPopoverId, setAncestorPopoverId] = useState<ItemId | null>(null);
  const [replyingToId, setReplyingToId] = useState<ItemId | null>(null);
  const [replyForm, setReplyForm] = useState<ReplyForm | null>(null);
  const [loadingReplyId, setLoadingReplyId] = useState<ItemId | null>(null);
  /** Latest reply request, so a slow one never replaces a newer choice. */
  const replyRequestRef = useRef<ItemId | null>(null);
  const [replyingToStory, setReplyingToStory] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [scrollTarget, setScrollTarget] = useState<{ id: ItemId } | null>(null);

  // Runs after folded ancestors have opened. Looks under the root, because the
  // document cannot see inside the shadow tree.
  useEffect(() => {
    if (!scrollTarget) return;
    rootRef.current
      ?.querySelector(`#nw-c-${scrollTarget.id}`)
      ?.scrollIntoView?.({ block: 'start' });
  }, [scrollTarget]);

  useEffect(() => setCollapsedSet(initialCollapsed), [initialCollapsed]);

  const commentMap = useMemo(() => buildCommentMap(comments), [comments]);

  // Helper to update collapsed state and persist via callback
  const updateCollapsed = (updater: (prev: Set<ItemId>) => Set<ItemId>) => {
    setCollapsedSet((prev) => {
      const next = updater(prev);
      onCollapsedChange?.([...next]);
      return next;
    });
  };

  // Auto-collapse unchanged subtrees when toggled on
  const effectiveCollapsedSet = useMemo(() => {
    if (!autoCollapseNoNew || newCommentIds.size === 0) return collapsedSet;
    const unchanged = computeUnchangedSubtreeRoots(comments, newCommentIds);
    const merged = new Set(collapsedSet);
    for (const id of unchanged) merged.add(id);
    return merged;
  }, [autoCollapseNoNew, newCommentIds, comments, collapsedSet]);

  // Expand ancestors if highlightedCommentId changes
  useEffect(() => {
    if (highlightedCommentId == null) return;
    setActiveCommentId(highlightedCommentId);
    const chain = buildAncestorChain(commentMap, highlightedCommentId);
    if (chain.length > 0) {
      setCollapsedSet((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const anc of chain) {
          if (next.delete(anc.id)) changed = true;
        }
        return changed ? next : prev;
      });
    }
    setScrollTarget({ id: highlightedCommentId });
  }, [highlightedCommentId, commentMap]);

  // Filter decisions from filter engine
  const filterDecisions = useMemo(() => {
    const map = new Map<ItemId, FilterDecision>();
    if (filterRules.length === 0) return map;
    const compiled = compileRules(filterRules, effectiveNow);
    for (const c of comments) {
      map.set(c.id, evaluateCommentFilters(c, compiled, effectiveNow));
    }
    return map;
  }, [comments, filterRules, effectiveNow]);

  // Search matching
  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [] as ItemId[];
    const matches: ItemId[] = [];
    for (const c of comments) {
      const hay = `${c.by ?? ''} ${stripHtmlToText(c.html)}`.toLowerCase();
      if (hay.includes(q)) {
        matches.push(c.id);
      }
    }
    return matches;
  }, [comments, searchQuery]);

  const searchMatchSet = useMemo(() => new Set(searchMatches), [searchMatches]);

  useEffect(() => {
    setActiveMatchIndex(0);
    if (searchMatches.length > 0) {
      setActiveCommentId(searchMatches[0]!);
    }
  }, [searchMatches]);

  const currentSearchMatchId =
    searchMatches.length > 0 ? searchMatches[activeMatchIndex % searchMatches.length] : undefined;

  // Compute visible rows (O(N))
  const visibleRows = useMemo(() => {
    const base = computeVisibleComments(comments, effectiveCollapsedSet);
    if (filterMode === 'all') return base;
    if (filterMode === 'new') {
      return base.filter((row) => newCommentIds.has(row.comment.id));
    }
    return base.filter((row) => Boolean(row.comment.op));
  }, [comments, effectiveCollapsedSet, filterMode, newCommentIds]);

  const rootCommentIds = useMemo(
    () => comments.filter((c) => c.depth === 0).map((c) => c.id),
    [comments],
  );

  const newCommentOrder = useMemo(
    () => comments.filter((c) => newCommentIds.has(c.id)).map((c) => c.id),
    [comments, newCommentIds],
  );

  const opCount = useMemo(() => comments.filter((c) => Boolean(c.op)).length, [comments]);

  const jumpToComment = (id: ItemId) => {
    // Expand any collapsed ancestors so the target is visible
    const chain = buildAncestorChain(commentMap, id);
    if (chain.length > 0) {
      setCollapsedSet((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const anc of chain) {
          if (next.delete(anc.id)) changed = true;
        }
        if (changed) onCollapsedChange?.([...next]);
        return changed ? next : prev;
      });
    }
    setActiveCommentId(id);
    setScrollTarget({ id });
  };

  const jumpRoot = (direction: -1 | 1) => {
    if (rootCommentIds.length === 0) return;
    if (activeCommentId === null) {
      jumpToComment(
        direction > 0 ? rootCommentIds[0]! : rootCommentIds[rootCommentIds.length - 1]!,
      );
      return;
    }
    const currentRoot = getRootAncestorId(commentMap, activeCommentId) ?? activeCommentId;
    const idx = rootCommentIds.indexOf(currentRoot);
    if (idx === -1) {
      jumpToComment(rootCommentIds[0]!);
      return;
    }
    const nextIdx = (idx + direction + rootCommentIds.length) % rootCommentIds.length;
    jumpToComment(rootCommentIds[nextIdx]!);
  };

  const jumpParent = () => {
    if (activeCommentId === null) return;
    const current = commentMap.get(activeCommentId);
    if (!current || current.parent === current.storyId) return;
    if (commentMap.has(current.parent)) {
      jumpToComment(current.parent);
    }
  };

  const jumpNextNew = () => {
    if (newCommentOrder.length === 0) return;
    if (activeCommentId === null) {
      jumpToComment(newCommentOrder[0]!);
      return;
    }
    const idx = newCommentOrder.indexOf(activeCommentId);
    const nextIdx = idx === -1 ? 0 : (idx + 1) % newCommentOrder.length;
    jumpToComment(newCommentOrder[nextIdx]!);
  };

  const handleToggleCollapse = (commentId: ItemId) => {
    updateCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(commentId)) next.delete(commentId);
      else next.add(commentId);
      return next;
    });
  };

  const handleCollapseAll = () => {
    updateCollapsed(() => new Set(rootCommentIds));
  };

  const handleExpandAll = () => {
    setAutoCollapseNoNew(false);
    updateCollapsed(() => new Set());
  };

  const handleCollapseUnchanged = () => {
    if (newCommentIds.size === 0) return;
    const unchanged = computeUnchangedSubtreeRoots(comments, newCommentIds);
    updateCollapsed((prev) => {
      const next = new Set(prev);
      for (const id of unchanged) next.add(id);
      return next;
    });
  };

  const handleOpenReply = async (comment: Comment) => {
    if (replyingToId === comment.id) {
      setReplyingToId(null);
      return;
    }
    if (replyRequestRef.current === comment.id) return;
    const { reply, replyLink } = comment.actions ?? {};
    replyRequestRef.current = comment.id;
    let form = reply ?? null;
    if (!form && replyLink && onLoadReplyForm) {
      setLoadingReplyId(comment.id);
      form = await onLoadReplyForm(replyLink).catch(() => null);
      if (replyRequestRef.current !== comment.id) return;
      setLoadingReplyId(null);
    }
    replyRequestRef.current = null;
    if (!form) return;
    setReplyForm(form);
    setReplyingToId(comment.id);
  };

  const handleReplySubmit = async (form: ReplyForm, text: string) => {
    if (!onSubmitReply) return;
    setSubmittingReply(true);
    try {
      await onSubmitReply(form, text);
      setReplyingToId(null);
      setReplyingToStory(false);
    } catch {
      // The host reports the error; the composer stays open so the draft is not lost.
    } finally {
      setSubmittingReply(false);
    }
  };

  useKeyboardShortcuts(
    {
      'thread.prevRoot': () => jumpRoot(-1),
      'thread.nextRoot': () => jumpRoot(1),
      'thread.parent': () => jumpParent(),
      'thread.nextNew': () => jumpNextNew(),
      'search.focus': () => searchInputRef.current?.focus(),
    },
    { keymap, enabled: keyboardEnabled },
  );

  if (loading) {
    return (
      <div class="nw-thread-root" role="status" aria-label={COPY.thread.loadingTree}>
        <div class="nw-thread-header">
          <Skeleton width="30%" height={14} />
          <Skeleton width="78%" height={24} />
          <Skeleton width="50%" height={14} />
        </div>
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} class="nw-comment" style={{ padding: '12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
              <Skeleton width="28%" height={12} />
              <Skeleton width="92%" height={14} />
              <Skeleton width="68%" height={14} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error && !thread) {
    return (
      <div class="nw-thread-root">
        <ErrorState
          heading="Could not load full thread."
          body={error}
          retryLabel={COPY.common.retry}
          onRetry={onRetry}
        />
      </div>
    );
  }

  if (!thread) {
    return null;
  }

  const { story } = thread;
  const isStoryUpvoted = story.viewer?.vote === 'up';
  const isStorySaved = Boolean(readState?.saved);
  const isStoryPinned = pinned || Boolean(readState?.pinned);
  const storyUserNote = lookupUserNote(userNotes, story.by);

  return (
    <div class="nw-thread-root" data-story-id={story.id} ref={rootRef}>
      {error ? (
        <ErrorState
          heading="Could not load full thread."
          body={error}
          retryLabel={COPY.common.retry}
          onRetry={onRetry}
        />
      ) : null}

      <section class="nw-thread-header" aria-label="Story header">
        {onBackToFeed ? (
          <div class="nw-thread-header__back">
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowLeftIcon size={14} />}
              onClick={onBackToFeed}
            >
              All stories
            </Button>
          </div>
        ) : null}

        <h1 class="nw-thread-header__title">
          {story.url ? (
            <a href={story.url} target="_blank" rel="noopener noreferrer">
              {story.title}
            </a>
          ) : (
            story.title
          )}
        </h1>

        {story.domain || cached || isStoryPinned ? (
          <div class="nw-thread-header__submeta">
            {story.domain ? (
              <>
                <Favicon domain={story.domain} size={16} />
                <span>{story.domain}</span>
              </>
            ) : null}
            {cached ? <Tag tone="success">Cached</Tag> : null}
            {isStoryPinned ? <Tag tone="highlight">Pinned</Tag> : null}
          </div>
        ) : null}

        {story.text && !hideStoryText ? (
          <div class="nw-thread-header__text" dangerouslySetInnerHTML={{ __html: story.text }} />
        ) : null}

        <div class="nw-thread-header__meta-row">
          <div class="nw-thread-header__meta">
            <Button
              variant={isStoryUpvoted ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={isStoryUpvoted ? 'true' : 'false'}
              icon={<UpvoteIcon size={12} />}
              disabled={!story.actions?.upvote && !story.actions?.unvote}
              onClick={() => {
                if (isStoryUpvoted && story.actions?.unvote) {
                  onUnvoteStory?.(story, story.actions.unvote);
                } else if (!isStoryUpvoted && story.actions?.upvote) {
                  onUpvoteStory?.(story, story.actions.upvote);
                }
              }}
            >
              {story.score ?? 0} pts
            </Button>

            {story.by ? (
              <span>
                by <strong>{story.by}</strong>
              </span>
            ) : null}

            {storyUserNote?.tags?.map((t) => (
              <Tag key={`su-${t}`}>{t}</Tag>
            ))}

            <span>{formatThreadRelativeTime(story.time, effectiveNow)}</span>
            <span>
              {comments.length} {comments.length === 1 ? 'comment' : 'comments'}
            </span>

            {newCommentIds.size > 0 ? (
              <Tag tone="accent" numeric>
                {newCommentIds.size} new
              </Tag>
            ) : null}
          </div>

          <div class="nw-thread-header__actions">
            {onOpenSplit ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<SplitIcon size={14} />}
                onClick={() => onOpenSplit(story)}
              >
                {COPY.feed.openSplitView}
              </Button>
            ) : null}

            {onSummarize ? (
              <Button
                variant="ghost"
                size="sm"
                class="nw-thread-summarize-btn"
                loading={summaryLoading}
                aria-pressed={summaryOpen ? 'true' : 'false'}
                aria-label={hasSummary ? 'Summary (saved summary available)' : undefined}
                icon={hasSummary ? <CheckIcon size={14} /> : <SparklesIcon size={14} />}
                onClick={() => onSummarize(thread)}
              >
                {summaryLoading
                  ? COPY.summary.summarizing
                  : hasSummary
                    ? 'Summary'
                    : COPY.thread.summarizeThread}
              </Button>
            ) : null}

            {onTogglePin ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<OfflineIcon size={14} />}
                aria-pressed={isStoryPinned ? 'true' : 'false'}
                onClick={() => onTogglePin(story)}
              >
                {isStoryPinned ? 'Pinned' : COPY.thread.cacheOffline}
              </Button>
            ) : null}

            {onToggleSave ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<BookmarkIcon size={14} />}
                aria-pressed={isStorySaved ? 'true' : 'false'}
                onClick={() => onToggleSave(story)}
              >
                {isStorySaved ? 'Saved' : COPY.thread.saveThread}
              </Button>
            ) : null}

            {story.actions?.reply && onSubmitReply ? (
              <Button variant="ghost" size="sm" onClick={() => setReplyingToStory((prev) => !prev)}>
                {COPY.thread.writeReply}
              </Button>
            ) : null}
          </div>
        </div>

        {replyingToStory && story.actions?.reply && onSubmitReply ? (
          <ReplyComposer
            form={story.actions.reply}
            submitting={submittingReply}
            onSubmitReply={handleReplySubmit}
            onCancel={() => setReplyingToStory(false)}
          />
        ) : null}
      </section>

      <div class="nw-thread-toolbar">
        <div class="nw-thread-toolbar__group">
          <div class="nw-thread-pills" role="group" aria-label="Filter comments">
            <button
              type="button"
              class="nw-thread-pill"
              aria-pressed={filterMode === 'all' ? 'true' : 'false'}
              onClick={() => setFilterMode('all')}
            >
              All ({comments.length})
            </button>
            <button
              type="button"
              class="nw-thread-pill"
              aria-pressed={filterMode === 'new' ? 'true' : 'false'}
              onClick={() => setFilterMode('new')}
            >
              New ({newCommentIds.size})
            </button>
            <button
              type="button"
              class="nw-thread-pill"
              aria-pressed={filterMode === 'op' ? 'true' : 'false'}
              onClick={() => setFilterMode('op')}
            >
              OP ({opCount})
            </button>
          </div>

          <Button variant="ghost" size="sm" onClick={handleCollapseAll}>
            Collapse all
          </Button>
          <Button variant="ghost" size="sm" onClick={handleExpandAll}>
            Expand all
          </Button>

          {newCommentIds.size > 0 ? (
            <>
              <Button
                variant={autoCollapseNoNew ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={autoCollapseNoNew ? 'true' : 'false'}
                onClick={() => setAutoCollapseNoNew((prev) => !prev)}
              >
                {COPY.thread.collapseUnchanged}
              </Button>
              <Button variant="ghost" size="sm" onClick={handleCollapseUnchanged}>
                Fold read subtrees
              </Button>
            </>
          ) : null}
        </div>

        <ThreadSearchBar
          query={searchQuery}
          onQueryChange={setSearchQuery}
          matchCount={searchMatches.length}
          activeMatchIndex={activeMatchIndex}
          onPrevMatch={() => {
            if (searchMatches.length === 0) return;
            const next = (activeMatchIndex - 1 + searchMatches.length) % searchMatches.length;
            setActiveMatchIndex(next);
            jumpToComment(searchMatches[next]!);
          }}
          onNextMatch={() => {
            if (searchMatches.length === 0) return;
            const next = (activeMatchIndex + 1) % searchMatches.length;
            setActiveMatchIndex(next);
            jumpToComment(searchMatches[next]!);
          }}
          onClear={() => setSearchQuery('')}
          inputRef={searchInputRef}
        />
      </div>

      {comments.length === 0 ? (
        <EmptyState
          heading={COPY.thread.emptyHeading}
          body={COPY.thread.emptyBody}
          actionLabel={story.actions?.reply && onSubmitReply ? COPY.thread.writeReply : undefined}
          onAction={
            story.actions?.reply && onSubmitReply ? () => setReplyingToStory(true) : undefined
          }
        />
      ) : searchQuery.trim() && searchMatches.length === 0 ? (
        <EmptyState
          heading={COPY.thread.noSearchHitsHeading}
          body={`Nothing in this thread matches "${searchQuery.trim()}".`}
          actionLabel={COPY.thread.clearSearch}
          onAction={() => setSearchQuery('')}
        />
      ) : (
        <section class="nw-comment-list" aria-label="Comments">
          {visibleRows.map((row) => {
            const { comment } = row;
            const showAncestors = ancestorPopoverId === comment.id;
            const ancestors = showAncestors ? buildAncestorChain(commentMap, comment.id) : [];
            const parentComment = comment.depth > 0 ? commentMap.get(comment.parent) : undefined;
            const parentAuthor = parentComment ? (parentComment.by ?? '[deleted]') : undefined;

            return (
              <CommentNode
                key={comment.id}
                comment={comment}
                parentAuthor={parentAuthor}
                railIds={row.railIds}
                collapsed={row.collapsed}
                hiddenDescendantCount={row.hiddenDescendantCount}
                isNew={newCommentIds.has(comment.id)}
                active={activeCommentId === comment.id}
                highlighted={highlightedCommentId === comment.id}
                searchMatch={searchMatchSet.has(comment.id)}
                searchCurrent={currentSearchMatchId === comment.id}
                userNote={lookupUserNote(userNotes, comment.by)}
                decision={filterDecisions.get(comment.id)}
                nowMs={effectiveNow}
                maxIndentLevels={maxIndentLevels}
                showNewBadge={
                  prefs.newHighlightStyle === 'badge' || prefs.newHighlightStyle === 'all'
                }
                showOpBadge={prefs.highlightOp}
                showDead={showDead}
                showChildCount={prefs.showChildCount}
                showPreview={prefs.collapsedPreview}
                collapseTarget={prefs.collapseTarget}
                showAncestorPopover={showAncestors}
                ancestors={ancestors}
                replying={replyingToId === comment.id}
                replyForm={replyingToId === comment.id ? replyForm : null}
                loadingReply={loadingReplyId === comment.id}
                submittingReply={submittingReply}
                onToggleCollapse={handleToggleCollapse}
                onSelect={(id) => setActiveCommentId(id)}
                onJumpToComment={jumpToComment}
                onJumpToParent={(c) => {
                  if (commentMap.has(c.parent)) jumpToComment(c.parent);
                }}
                onJumpToRoot={(c) => {
                  const rootId = getRootAncestorId(commentMap, c.id);
                  if (rootId !== undefined) jumpToComment(rootId);
                }}
                onToggleAncestors={(id) =>
                  setAncestorPopoverId((prev) => (prev === id ? null : id))
                }
                onOpenReply={
                  onSubmitReply &&
                  (comment.actions?.reply || (comment.actions?.replyLink && onLoadReplyForm))
                    ? (c) => void handleOpenReply(c)
                    : undefined
                }
                onCancelReply={() => setReplyingToId(null)}
                onSubmitReply={onSubmitReply ? handleReplySubmit : undefined}
                onUpvote={onUpvoteComment}
                onUnvote={onUnvoteComment}
                onFave={onFaveComment}
                onFlag={onFlagComment}
              />
            );
          })}
        </section>
      )}

      {thread.moreHref && onLoadMore ? (
        <div class="nw-thread-pagination">
          <Button variant="secondary" size="md" onClick={() => onLoadMore(thread.moreHref!)}>
            Load more comments
          </Button>
        </div>
      ) : null}

      {comments.length > 0 && prefs.showJumpButton ? (
        <nav class="nw-thread-dock" aria-label="Thread navigation">
          <IconButton
            aria-label={COPY.thread.previousRoot}
            size="sm"
            title={`${COPY.thread.previousRoot} ([)`}
            onClick={() => jumpRoot(-1)}
          >
            <ChevronUpIcon size={16} />
          </IconButton>
          <IconButton
            aria-label={COPY.thread.nextRoot}
            size="sm"
            title={`${COPY.thread.nextRoot} (])`}
            onClick={() => jumpRoot(1)}
          >
            <ChevronDownIcon size={16} />
          </IconButton>
          {newCommentIds.size > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              title={`${COPY.thread.nextNew} (n)`}
              aria-label={COPY.thread.nextNew}
              onClick={jumpNextNew}
            >
              {newCommentIds.size} new
            </Button>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
