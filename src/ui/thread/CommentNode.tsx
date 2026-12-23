import { useState } from 'preact/hooks';
import type {
  Comment,
  ItemId,
  OpaqueAction,
  ReplyForm,
  ThreadSettings,
  UserNote,
} from '@core/types';
import type { FilterDecision } from '@features/filters';
import { Button, COPY, Tag } from '@ui/design-system';
import { AncestorPopover } from './AncestorPopover';
import { ReplyComposer } from './ReplyComposer';
import { formatThreadRelativeTime, snippetFromHtml } from './utils';

export interface CommentNodeProps {
  comment: Comment;
  /** Immediate parent's username (or "[deleted]"), shown as a jump link in flat layout. */
  parentAuthor?: string;
  /** Ancestor IDs from depth 0 down to this comment's own ID. */
  railIds: readonly ItemId[];
  collapsed: boolean;
  hiddenDescendantCount: number;
  isNew?: boolean;
  active?: boolean;
  highlighted?: boolean;
  searchMatch?: boolean;
  searchCurrent?: boolean;
  userNote?: UserNote;
  decision?: FilterDecision;
  nowMs: number;
  maxIndentLevels?: number;
  showNewBadge?: boolean;
  showOpBadge?: boolean;
  /** Show dead comments' text straight away. */
  showDead?: boolean;
  showChildCount?: boolean;
  showPreview?: boolean;
  /** Where a click folds the comment, besides its Collapse button. */
  collapseTarget?: ThreadSettings['collapseTarget'];
  showAncestorPopover?: boolean;
  ancestors?: readonly Comment[];
  replying?: boolean;
  replyForm?: ReplyForm | null;
  /** The reply form is being fetched from HN. */
  loadingReply?: boolean;
  submittingReply?: boolean;
  onToggleCollapse: (commentId: ItemId) => void;
  onSelect?: (commentId: ItemId) => void;
  onJumpToComment?: (commentId: ItemId) => void;
  onJumpToParent?: (comment: Comment) => void;
  onJumpToRoot?: (comment: Comment) => void;
  onToggleAncestors?: (commentId: ItemId) => void;
  /** Left out when HN offers no reply for this comment. */
  onOpenReply?: (comment: Comment) => void;
  onCancelReply?: () => void;
  onSubmitReply?: (form: ReplyForm, text: string) => void | Promise<void>;
  onUpvote?: (comment: Comment, action: OpaqueAction) => void;
  onUnvote?: (comment: Comment, action: OpaqueAction) => void;
  onFave?: (comment: Comment, action: OpaqueAction) => void;
  onFlag?: (comment: Comment, action: OpaqueAction) => void;
}

export function CommentNode({
  comment,
  parentAuthor,
  railIds,
  collapsed,
  hiddenDescendantCount,
  isNew = false,
  active = false,
  highlighted = false,
  searchMatch = false,
  searchCurrent = false,
  userNote,
  decision,
  nowMs,
  maxIndentLevels = 8,
  showNewBadge = true,
  showOpBadge = true,
  showDead = false,
  showChildCount = true,
  showPreview = true,
  collapseTarget = 'gutter',
  showAncestorPopover = false,
  ancestors = [],
  replying = false,
  replyForm = null,
  loadingReply = false,
  submittingReply = false,
  onToggleCollapse,
  onSelect,
  onJumpToComment,
  onJumpToParent,
  onJumpToRoot,
  onToggleAncestors,
  onOpenReply,
  onCancelReply,
  onSubmitReply,
  onUpvote,
  onUnvote,
  onFave,
  onFlag,
}: CommentNodeProps) {
  const [revealed, setRevealed] = useState(false);
  const revealDead = revealed || showDead;

  const isUpvoted = comment.viewer?.vote === 'up';
  const isFaved = Boolean(comment.viewer?.faved);
  const isFlagged = Boolean(comment.viewer?.flagged);
  const relativeTime = formatThreadRelativeTime(comment.time, nowMs);
  const isTombstone = Boolean(comment.deleted || (comment.dead && !revealDead));
  const visibleRails =
    maxIndentLevels > 0 && railIds.length > maxIndentLevels
      ? railIds.slice(railIds.length - maxIndentLevels)
      : railIds;

  const classes = [
    'nw-comment',
    isNew ? 'nw-comment--new' : '',
    collapsed ? 'nw-comment--collapsed' : '',
    highlighted ? 'nw-comment--highlighted' : '',
    searchMatch ? 'nw-comment--search-match' : '',
    searchCurrent ? 'nw-comment--search-current' : '',
    active ? 'nw-comment--active' : '',
    decision?.action === 'dim' ? 'nw-comment--dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const handleClick = (event: MouseEvent) => {
    onSelect?.(comment.id);
    const target = event.target as Element;
    if (target.closest('a, button, input, textarea, .nw-comment__foot')) return;
    const inHead = target.closest('.nw-comment__head, .nw-comment__collapsed-bar') !== null;
    const selecting = window.getSelection()?.isCollapsed === false;
    if ((collapseTarget === 'anywhere' && !selecting) || (collapseTarget === 'header' && inHead)) {
      onToggleCollapse(comment.id);
    }
  };

  const totalReplies = hiddenDescendantCount || comment.descendantCount || 0;

  return (
    <article
      id={`nw-c-${comment.id}`}
      class={classes}
      data-comment-id={comment.id}
      data-depth={comment.depth}
      data-new={isNew ? 'true' : undefined}
      data-collapsed={collapsed ? 'true' : undefined}
      data-highlighted={highlighted ? 'true' : undefined}
      onClick={handleClick}
    >
      <div class="nw-comment__rails" aria-hidden="false">
        {visibleRails.map((ancestorId, idx) => {
          const depthIndex =
            maxIndentLevels > 0 && railIds.length > maxIndentLevels
              ? railIds.length - maxIndentLevels + idx
              : idx;
          const isSelf = ancestorId === comment.id;
          return (
            <button
              key={`${ancestorId}-${depthIndex}`}
              type="button"
              class="nw-comment__rail-btn"
              data-depth-mod={depthIndex % 8}
              aria-label={
                isSelf
                  ? collapsed
                    ? 'Expand comment'
                    : 'Collapse comment'
                  : `Collapse ancestor depth ${depthIndex}`
              }
              disabled={collapseTarget === 'off'}
              title={isSelf ? 'Toggle branch' : `Collapse depth ${depthIndex} ancestor`}
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(ancestorId);
              }}
            />
          );
        })}
      </div>

      <div class="nw-comment__inner">
        {collapsed ? (
          <div class="nw-comment__collapsed-bar">
            <div class="nw-comment__collapsed-summary">
              <span class="nw-comment__depth-tag">D{comment.depth}</span>
              <span class="nw-comment__author">{comment.by ?? '[deleted]'}</span>
              {comment.op && showOpBadge ? <Tag tone="accent">OP</Tag> : null}
              {isNew && showNewBadge ? <Tag tone="accent">New</Tag> : null}
              {comment.depth > 0 && parentAuthor && onJumpToParent ? (
                <button
                  type="button"
                  class="nw-comment__reply-to"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToParent(comment);
                  }}
                >
                  Replying to {parentAuthor}
                </button>
              ) : null}
              <span>{relativeTime}</span>
              {showChildCount ? (
                <span>
                  [+{totalReplies} {totalReplies === 1 ? 'reply' : 'replies'}]
                </span>
              ) : null}
              {showPreview && !isTombstone && comment.html ? (
                <span>— {snippetFromHtml(comment.html, 80)}</span>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                onToggleCollapse(comment.id);
              }}
            >
              Expand
            </Button>
          </div>
        ) : (
          <>
            <header class="nw-comment__head">
              <span class="nw-comment__depth-tag">D{comment.depth}</span>
              {comment.by ? (
                <a
                  class="nw-comment__author"
                  href={`https://news.ycombinator.com/user?id=${encodeURIComponent(comment.by)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {comment.by}
                </a>
              ) : (
                <span class="nw-comment__author">[deleted]</span>
              )}

              {comment.op && showOpBadge ? <Tag tone="accent">OP</Tag> : null}
              {isNew && showNewBadge ? <Tag tone="accent">New</Tag> : null}

              {userNote?.tags?.map((tag) => (
                <Tag key={`cn-${tag}`} tone="default" title={userNote.note}>
                  {tag}
                </Tag>
              ))}
              {userNote && (!userNote.tags || userNote.tags.length === 0) && userNote.note ? (
                <Tag tone="default" title={userNote.note}>
                  Note
                </Tag>
              ) : null}

              {decision?.tags.map((label) => (
                <Tag key={`ft-${label}`}>{label}</Tag>
              ))}

              <span>{relativeTime}</span>

              {comment.descendantCount !== undefined && comment.descendantCount > 0 ? (
                <span>
                  · {comment.descendantCount} {comment.descendantCount === 1 ? 'reply' : 'replies'}
                </span>
              ) : null}

              {comment.depth > 0 && parentAuthor && onJumpToParent ? (
                <button
                  type="button"
                  class="nw-comment__reply-to"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToParent(comment);
                  }}
                >
                  Replying to {parentAuthor}
                </button>
              ) : null}
            </header>

            {showAncestorPopover && ancestors.length > 0 && onToggleAncestors ? (
              <AncestorPopover
                ancestors={ancestors}
                onJumpTo={(id) => onJumpToComment?.(id)}
                onClose={() => onToggleAncestors(comment.id)}
              />
            ) : null}

            {comment.deleted ? (
              <div class="nw-comment__tombstone">{COPY.thread.deletedTombstone}</div>
            ) : comment.dead && !revealDead ? (
              <div class="nw-comment__tombstone">
                <span>{COPY.thread.flaggedTombstone}</span>
                {comment.html ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRevealed(true);
                    }}
                  >
                    {COPY.thread.showAnyway}
                  </Button>
                ) : null}
              </div>
            ) : (
              <div
                class="nw-comment__body"
                // SafeHtml is already sanitised by the parser/ingest layer and rendered in Shadow DOM
                dangerouslySetInnerHTML={{ __html: comment.html }}
              />
            )}

            <footer class="nw-comment__foot" onClick={(e) => e.stopPropagation()}>
              {comment.actions?.upvote || comment.actions?.unvote ? (
                <button
                  type="button"
                  class="nw-comment__action"
                  aria-pressed={isUpvoted ? 'true' : 'false'}
                  onClick={() => {
                    if (isUpvoted && comment.actions?.unvote) {
                      onUnvote?.(comment, comment.actions.unvote);
                    } else if (!isUpvoted && comment.actions?.upvote) {
                      onUpvote?.(comment, comment.actions.upvote);
                    }
                  }}
                >
                  {isUpvoted ? 'Upvoted' : 'Upvote'}
                </button>
              ) : null}

              {comment.actions?.fave || comment.actions?.unfave ? (
                <button
                  type="button"
                  class="nw-comment__action"
                  aria-pressed={isFaved ? 'true' : 'false'}
                  onClick={() => {
                    const action = isFaved ? comment.actions?.unfave : comment.actions?.fave;
                    if (action) onFave?.(comment, action);
                  }}
                >
                  {isFaved ? 'Faved' : 'Fave'}
                </button>
              ) : null}

              {comment.actions?.flag || comment.actions?.unflag ? (
                <button
                  type="button"
                  class="nw-comment__action"
                  aria-pressed={isFlagged ? 'true' : 'false'}
                  onClick={() => {
                    const action = isFlagged ? comment.actions?.unflag : comment.actions?.flag;
                    if (action) onFlag?.(comment, action);
                  }}
                >
                  {isFlagged ? 'Flagged' : 'Flag'}
                </button>
              ) : null}

              {onOpenReply ? (
                <button
                  type="button"
                  class="nw-comment__action"
                  aria-expanded={replying ? 'true' : 'false'}
                  aria-busy={loadingReply ? 'true' : undefined}
                  onClick={() => onOpenReply(comment)}
                >
                  {loadingReply ? COPY.thread.openingReply : 'Reply'}
                </button>
              ) : null}

              <button
                type="button"
                class="nw-comment__action"
                onClick={() => onToggleCollapse(comment.id)}
              >
                Collapse
              </button>

              {comment.depth > 0 && onToggleAncestors ? (
                <button
                  type="button"
                  class="nw-comment__action nw-comment__action--nav"
                  aria-expanded={showAncestorPopover ? 'true' : 'false'}
                  onClick={() => onToggleAncestors(comment.id)}
                >
                  Parent chain
                </button>
              ) : null}

              {comment.depth > 0 && onJumpToParent ? (
                <button
                  type="button"
                  class="nw-comment__action nw-comment__action--nav"
                  onClick={() => onJumpToParent(comment)}
                >
                  Parent
                </button>
              ) : null}

              {comment.depth > 0 && onJumpToRoot ? (
                <button
                  type="button"
                  class="nw-comment__action nw-comment__action--nav"
                  onClick={() => onJumpToRoot(comment)}
                >
                  Root
                </button>
              ) : null}
            </footer>

            {replying && replyForm && onSubmitReply && onCancelReply ? (
              <ReplyComposer
                form={replyForm}
                submitting={submittingReply}
                onSubmitReply={onSubmitReply}
                onCancel={onCancelReply}
              />
            ) : null}
          </>
        )}
      </div>
    </article>
  );
}
