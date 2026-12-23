import type { ComponentChildren } from 'preact';
import type {
  FeedLayout,
  LayoutSettings,
  OpaqueAction,
  ReadState,
  Story,
  UserNote,
} from '@core/types';
import type { FilterDecision } from '@features/filters';
import {
  BookmarkIcon,
  CloseIcon,
  CommentIcon,
  COPY,
  ExternalLinkIcon,
  Favicon,
  IconButton,
  OfflineIcon,
  ReaderIcon,
  SplitIcon,
  Tag,
  UpvoteIcon,
} from '@ui/design-system';

export type StoryRowLayout = FeedLayout | 'card';

export interface StoryRowProps {
  story: Story;
  layout?: StoryRowLayout;
  /** Emphasizes the #1 front-page story with bold lead-dispatch hierarchy. */
  lead?: boolean;
  readState?: ReadState;
  userNote?: UserNote;
  decision?: FilterDecision;
  /** Topic names, such as "Security". */
  topics?: readonly string[];
  active?: boolean;
  expandedInline?: boolean;
  inlineSlot?: ComponentChildren;
  cached?: boolean;
  pinned?: boolean;
  nowMs?: number;
  showVelocity?: boolean;
  pointsPerHour?: number;
  showRank?: boolean;
  showFavicons?: boolean;
  domainDisplay?: LayoutSettings['domainDisplay'];
  scores?: 'show' | 'hover' | 'hidden';
  showAuthor?: boolean;
  showAge?: boolean;
  showCommentCount?: boolean;
  showVoteArrows?: boolean;
  readStyle?: 'none' | 'dim' | 'strike';
  faviconSrc?: string;
  onSelect?: (story: Story) => void;
  onOpenArticle?: (story: Story) => void;
  onOpenThread?: (story: Story) => void;
  onOpenSplit?: (story: Story) => void;
  onToggleInline?: (story: Story) => void;
  onUpvote?: (story: Story, action: OpaqueAction) => void;
  onUnvote?: (story: Story, action: OpaqueAction) => void;
  onToggleSave?: (story: Story) => void;
  onTogglePin?: (story: Story) => void;
  onHide?: (story: Story, action?: OpaqueAction) => void;
}

export function formatRelativeTime(epochSec: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor(nowMs / 1000 - epochSec));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

/** Null when the title already says it ("Show HN: ..."). */
function getFlavorLabel(story: Story): string | null {
  if (/^(ask|show|tell|launch) hn\b/i.test(story.title)) return null;
  if (story.kind === 'job') return 'Job';
  if (story.kind === 'poll') return 'Poll';
  switch (story.flavor) {
    case 'ask':
      return 'Ask';
    case 'show':
      return 'Show';
    case 'launch':
      return 'Launch';
    case 'tell':
      return 'Tell';
    default:
      return null;
  }
}

function normalizeLayout(layout: StoryRowLayout): FeedLayout {
  return layout === 'card' ? 'cards' : layout;
}

export function StoryRow({
  story,
  layout = 'list',
  lead = false,
  readState,
  userNote,
  decision,
  topics,
  active = false,
  expandedInline = false,
  inlineSlot,
  cached = false,
  pinned = false,
  nowMs = Date.now(),
  showVelocity = false,
  pointsPerHour,
  showRank = true,
  showFavicons = true,
  domainDisplay = 'inline',
  scores = 'show',
  showAuthor = true,
  showAge = true,
  showCommentCount = true,
  showVoteArrows = true,
  readStyle = 'dim',
  faviconSrc,
  onSelect,
  onOpenArticle,
  onOpenThread,
  onOpenSplit,
  onToggleInline,
  onUpvote,
  onUnvote,
  onToggleSave,
  onTogglePin,
  onHide,
}: StoryRowProps) {
  const normalizedLayout = normalizeLayout(layout);
  const isRead = Boolean(readState?.read);
  const isSaved = Boolean(readState?.saved);
  const isPinned = pinned || Boolean(readState?.pinned);
  const isUpvoted = story.viewer?.vote === 'up';
  const canVote = Boolean(isUpvoted ? story.actions?.unvote : story.actions?.upvote);

  const newCommentDelta =
    readState?.lastSeenDescendants !== undefined &&
    story.descendants !== undefined &&
    story.descendants > readState.lastSeenDescendants
      ? story.descendants - readState.lastSeenDescendants
      : 0;

  const flavorLabel = getFlavorLabel(story);
  const relativeTime = formatRelativeTime(story.time, nowMs);
  const scoreHidden = scores === 'hidden';
  const scoreHover = scores === 'hover';
  const scoreVal = story.score ?? 0;
  const heat: 'high' | 'mid' | 'low' =
    scoreVal >= 250 || (pointsPerHour !== undefined && pointsPerHour >= 60)
      ? 'high'
      : scoreVal >= 100
        ? 'mid'
        : 'low';
  const isTopRank = (story.rank ?? 99) <= 3;

  const rowClasses = [
    'nw-story',
    `nw-story--${normalizedLayout}`,
    lead && normalizedLayout !== 'cards' ? 'nw-story--lead' : '',
    active ? 'nw-story--active' : '',
    isRead ? 'nw-story--read' : '',
    decision?.highlighted ? 'nw-story--highlighted' : '',
    decision?.action === 'dim' ? 'nw-story--dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleVoteClick = (event: MouseEvent) => {
    event.stopPropagation();
    if (isUpvoted && story.actions?.unvote) {
      onUnvote?.(story, story.actions.unvote);
    } else if (!isUpvoted && story.actions?.upvote) {
      onUpvote?.(story, story.actions.upvote);
    }
  };

  const handleTitleClick = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (story.url && onOpenArticle) {
      event.preventDefault();
      onOpenArticle(story);
    } else if (!story.url && onOpenThread) {
      event.preventDefault();
      onOpenThread(story);
    }
  };

  const favicon =
    showFavicons && story.domain ? (
      <Favicon domain={story.domain} src={faviconSrc} size={16} />
    ) : null;
  const kicker = domainDisplay === 'kicker' && story.domain;

  const commentCount = story.descendants ?? 0;

  const voteButton =
    showVoteArrows && !scoreHidden ? (
      <button
        type="button"
        class={['nw-story__vote', scoreHover ? 'nw-story__score-hover' : '']
          .filter(Boolean)
          .join(' ')}
        aria-label={isUpvoted ? COPY.feed.removeUpvote : COPY.feed.upvoteStory}
        aria-pressed={isUpvoted ? 'true' : 'false'}
        disabled={!canVote && !onUpvote && !onUnvote}
        onClick={handleVoteClick}
      >
        <UpvoteIcon size={12} />
        <span class="nw-tabular">{story.score ?? 0}</span>
      </button>
    ) : null;

  return (
    <li
      class={rowClasses}
      data-story-id={story.id}
      data-layout={normalizedLayout}
      data-lead={lead && normalizedLayout !== 'cards' ? 'true' : undefined}
      // Heat is drawn from the score, so it would give a hidden score away.
      data-heat={scoreHidden ? undefined : heat}
      data-top3={isTopRank ? 'true' : undefined}
      data-read-style={isRead ? readStyle : undefined}
      data-active={active ? 'true' : undefined}
      onClick={() => onSelect?.(story)}
    >
      <div class="nw-story__main">
        {showRank && normalizedLayout !== 'cards' ? (
          <span class="nw-story__rank nw-tabular">
            <span class="nw-story__mag-dot" aria-hidden="true" />
            <span class="nw-story__rank-num">
              {story.rank !== undefined ? String(story.rank).padStart(2, '0') : ''}
            </span>
          </span>
        ) : null}

        {scoreHover ? null : voteButton}

        <div class="nw-story__body">
          {kicker ? (
            <div class="nw-story__kicker">
              {favicon}
              <span class="nw-story__domain">{story.domain}</span>
            </div>
          ) : null}

          <div class="nw-story__title-row">
            {kicker ? null : favicon}

            {flavorLabel ? (
              <Tag tone="accent" data-flavor={flavorLabel.toLowerCase()}>
                {flavorLabel}
              </Tag>
            ) : null}

            <a
              class="nw-story__title"
              href={story.url ?? `https://news.ycombinator.com/item?id=${story.id}`}
              target={story.url ? '_blank' : undefined}
              rel={story.url ? 'noopener noreferrer' : undefined}
              onClick={handleTitleClick}
            >
              {story.title}
            </a>

            {domainDisplay === 'inline' && story.domain ? (
              <span class="nw-story__domain">{story.domain}</span>
            ) : null}

            {decision?.tags.map((label) => (
              <Tag key={`ft-${label}`}>{label}</Tag>
            ))}
            {decision?.highlightLabels.map((label) => (
              <Tag key={`fh-${label}`} tone="highlight">
                {label}
              </Tag>
            ))}
          </div>

          <div class="nw-story__meta">
            {!showVoteArrows && !scoreHidden && story.score !== undefined ? (
              <span class={scoreHover ? 'nw-tabular nw-story__score-hover' : 'nw-tabular'}>
                {story.score} points
              </span>
            ) : null}

            {showVelocity && pointsPerHour !== undefined ? (
              <Tag tone="highlight" numeric data-velocity="true">
                {pointsPerHour >= 10
                  ? `${Math.round(pointsPerHour)} pts/hr`
                  : `${pointsPerHour.toFixed(1)} pts/hr`}
              </Tag>
            ) : null}

            {showAuthor && story.by ? (
              <span>
                by <span class="nw-story__author">{story.by}</span>
              </span>
            ) : null}

            {userNote?.tags?.map((tag) => (
              <Tag key={`un-${tag}`} tone="default" title={userNote.note}>
                {tag}
              </Tag>
            ))}
            {userNote && (!userNote.tags || userNote.tags.length === 0) && userNote.note ? (
              <Tag tone="default" title={userNote.note}>
                Note
              </Tag>
            ) : null}

            {showAge ? <span class="nw-tabular">{relativeTime}</span> : null}

            {topics && topics.length > 0 ? (
              <span class="nw-story__topics" aria-label={COPY.topics.button}>
                {topics.slice(0, 2).map((topic, i) => (
                  <span key={topic} class="nw-story__topic">
                    {i > 0 ? <span aria-hidden="true">, </span> : null}
                    {topic}
                  </span>
                ))}
              </span>
            ) : null}

            {newCommentDelta > 0 ? (
              <Tag tone="accent" numeric data-new-comments={newCommentDelta}>
                +{newCommentDelta} new
              </Tag>
            ) : null}

            {cached ? <Tag tone="success">Cached</Tag> : null}
            {isPinned ? <Tag tone="highlight">Pinned</Tag> : null}
            {scoreHover ? voteButton : null}
          </div>
        </div>

        <div class="nw-story__actions" onClick={(e) => e.stopPropagation()}>
          <div
            class="nw-story__tools"
            data-open={expandedInline || isSaved || isPinned ? 'true' : undefined}
          >
            {onToggleInline && story.url ? (
              <IconButton
                aria-label={expandedInline ? COPY.feed.collapseArticle : COPY.feed.readInline}
                aria-expanded={expandedInline ? 'true' : 'false'}
                size="sm"
                active={expandedInline}
                tooltip={expandedInline ? COPY.feed.collapseArticle : COPY.feed.readInline}
                onClick={() => onToggleInline(story)}
              >
                <ReaderIcon size={15} />
              </IconButton>
            ) : null}

            {onOpenSplit ? (
              <IconButton
                aria-label={COPY.feed.openSplitView}
                size="sm"
                tooltip={COPY.feed.openSplitView}
                onClick={() => onOpenSplit(story)}
              >
                <SplitIcon size={15} />
              </IconButton>
            ) : null}

            {onToggleSave ? (
              <IconButton
                aria-label={isSaved ? COPY.feed.removeFromSaved : COPY.feed.saveStory}
                size="sm"
                active={isSaved}
                tooltip={isSaved ? COPY.feed.removeFromSaved : COPY.feed.saveStory}
                onClick={() => onToggleSave(story)}
              >
                <BookmarkIcon size={15} />
              </IconButton>
            ) : null}

            {onTogglePin ? (
              <IconButton
                aria-label={isPinned ? 'Unpin offline' : 'Pin offline'}
                size="sm"
                active={isPinned}
                tooltip={isPinned ? 'Unpin offline' : 'Pin offline'}
                onClick={() => onTogglePin(story)}
              >
                <OfflineIcon size={15} />
              </IconButton>
            ) : null}

            {story.url && !onToggleInline ? (
              <IconButton
                aria-label={COPY.common.openOriginal}
                size="sm"
                tooltip={COPY.common.openOriginal}
                onClick={() => onOpenArticle?.(story)}
              >
                <ExternalLinkIcon size={15} />
              </IconButton>
            ) : null}

            {onHide ? (
              <IconButton
                aria-label={COPY.feed.hideStory}
                size="sm"
                tooltip={COPY.feed.hideStory}
                onClick={() => onHide(story, story.actions?.hide)}
              >
                <CloseIcon size={15} />
              </IconButton>
            ) : null}
          </div>

          {showCommentCount ? (
            <button
              type="button"
              class="nw-story__comments-btn nw-tabular"
              aria-label={`${COPY.feed.openThread} (${commentCount})`}
              onClick={() => onOpenThread?.(story)}
            >
              <CommentIcon size={14} />
              <span>{commentCount}</span>
            </button>
          ) : null}
        </div>
      </div>

      {expandedInline && inlineSlot ? (
        <div class="nw-story__inline-slot" data-inline-slot={story.id}>
          {inlineSlot}
        </div>
      ) : null}
    </li>
  );
}
