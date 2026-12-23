import { useEffect, useRef } from 'preact/hooks';
import type { ItemId, ReadState, Story } from '@core/types';
import { Button, CloseIcon, COPY, IconButton, Tag, UpvoteIcon } from '@ui/design-system';

/** Loads the next page of stories into the list. */
export interface StoryPager {
  /** `end`: Hacker News has no further page. */
  status: 'idle' | 'loading' | 'error' | 'end';
  /** Set when the last page added nothing to the list. */
  note?: string;
  onLoadMore: () => void;
}

export interface FeedRailProps {
  stories: readonly Story[];
  activeStoryId: ItemId;
  readStates?: Readonly<Record<ItemId, ReadState>>;
  cachedStoryIds?: ReadonlySet<ItemId>;
  onSelectStory: (story: Story) => void;
  onCollapse?: () => void;
  showScores?: boolean;
  showRank?: boolean;
  showCommentCount?: boolean;
  /** Leave out for lists without further pages (Saved, Offline). */
  pager?: StoryPager;
  /** Topic names to show per story. */
  storyTopics?: Readonly<Record<ItemId, readonly string[]>>;
}

export function FeedRail({
  stories,
  activeStoryId,
  readStates,
  cachedStoryIds,
  onSelectStory,
  onCollapse,
  showScores = true,
  showRank = true,
  showCommentCount = true,
  pager,
  storyTopics,
}: FeedRailProps) {
  const listRef = useRef<HTMLOListElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const pagerTriggeredRef = useRef(false);
  const prevStatusRef = useRef(pager?.status);

  // Previous/next can move past the edge of the list.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-story-id="${activeStoryId}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [activeStoryId]);

  // Keep focus on the pager button after a loading cycle without jumping scroll.
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = pager?.status;
    if (prev !== 'loading' || pager?.status === 'loading') return;
    if (!pagerTriggeredRef.current) return;
    pagerTriggeredRef.current = false;
    if (pager?.status === 'end') return;

    const footer = footerRef.current;
    if (!footer) return;
    const root = footer.getRootNode();
    const active =
      root && 'activeElement' in root
        ? (root as Document | ShadowRoot).activeElement
        : document.activeElement;
    const canRestore =
      !active ||
      active === document.body ||
      active === document.documentElement ||
      footer.contains(active);
    if (canRestore) {
      footer
        .querySelector<HTMLButtonElement>('button:not(:disabled)')
        ?.focus({ preventScroll: true });
    }
  }, [pager?.status]);

  const handlePagerClick = () => {
    if (!pager || pager.status === 'loading') return;
    pagerTriggeredRef.current = true;
    pager.onLoadMore();
  };

  const liveMessage = !pager
    ? ''
    : pager.status === 'loading'
      ? COPY.split.loadingMoreStories
      : pager.status === 'error'
        ? COPY.split.loadMoreError
        : pager.status === 'idle' && pager.note
          ? pager.note
          : '';

  return (
    <aside class="nw-feed-rail" aria-label="Story queue">
      <div class="nw-feed-rail__head">
        <div class="nw-feed-rail__title">
          <span>Stories</span>
          <span class="nw-feed-rail__count nw-num">{stories.length}</span>
        </div>
        {onCollapse ? (
          <IconButton
            aria-label="Hide story list"
            size="sm"
            title="Hide story list"
            onClick={onCollapse}
          >
            <CloseIcon size={14} />
          </IconButton>
        ) : null}
      </div>

      <div class="nw-feed-rail__scroll">
        <ol class="nw-feed-rail__list" aria-label="Stories" ref={listRef}>
          {stories.map((story, idx) => {
            const isActive = story.id === activeStoryId;
            const rs = readStates?.[story.id];
            const isRead = Boolean(rs?.read) && !isActive;
            const isCached = cachedStoryIds?.has(story.id) ?? false;
            const rank = story.rank ?? idx + 1;
            const newDelta =
              rs?.lastSeenDescendants !== undefined &&
              story.descendants !== undefined &&
              story.descendants > rs.lastSeenDescendants
                ? story.descendants - rs.lastSeenDescendants
                : 0;
            const heat =
              (story.score ?? 0) >= 250 ? 'high' : (story.score ?? 0) >= 100 ? 'mid' : 'low';
            const topics = storyTopics?.[story.id]?.slice(0, 2) ?? [];

            return (
              <li
                key={story.id}
                class={[
                  'nw-feed-rail__item',
                  isActive ? 'nw-feed-rail__item--active' : '',
                  isRead ? 'nw-feed-rail__item--read' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-heat={showScores ? heat : undefined}
                data-story-id={story.id}
              >
                <button
                  type="button"
                  class="nw-feed-rail__btn"
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => onSelectStory(story)}
                >
                  {showRank ? (
                    <span class="nw-feed-rail__rank nw-num">{String(rank).padStart(2, '0')}</span>
                  ) : null}
                  <span class="nw-feed-rail__body">
                    <span class="nw-feed-rail__story-title">{story.title}</span>
                    <span class="nw-feed-rail__meta nw-num">
                      {showScores && story.score !== undefined ? (
                        <span class="nw-feed-rail__pts">
                          <UpvoteIcon size={10} />
                          {story.score}
                        </span>
                      ) : null}
                      {story.domain ? (
                        <span class="nw-feed-rail__domain">{story.domain}</span>
                      ) : null}
                      {showCommentCount && story.descendants !== undefined ? (
                        <span>{story.descendants} cmt</span>
                      ) : null}
                      {topics.length > 0 ? (
                        <span class="nw-feed-rail__topics" aria-label={COPY.topics.button}>
                          {topics.map((topic, i) => (
                            <span key={topic} class="nw-feed-rail__topic">
                              {i > 0 ? <span aria-hidden="true">, </span> : null}
                              {topic}
                            </span>
                          ))}
                        </span>
                      ) : null}
                      {showCommentCount && newDelta > 0 ? (
                        <Tag tone="accent" numeric>
                          +{newDelta} new
                        </Tag>
                      ) : null}
                      {isCached ? <Tag tone="success">Cached</Tag> : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        {pager ? (
          <div class="nw-feed-rail__footer" ref={footerRef}>
            <div class="nw-sr-only" role="status" aria-live="polite" aria-atomic="true">
              {liveMessage}
            </div>

            {pager.note && (pager.status === 'idle' || pager.status === 'loading') ? (
              <p class="nw-feed-rail__pager-note">{pager.note}</p>
            ) : null}

            {pager.status === 'idle' || pager.status === 'loading' ? (
              <Button
                variant="secondary"
                size="sm"
                class="nw-feed-rail__more-btn"
                loading={pager.status === 'loading'}
                onClick={handlePagerClick}
              >
                {COPY.split.loadMoreStories}
              </Button>
            ) : pager.status === 'error' ? (
              <div class="nw-feed-rail__pager-error">
                <p class="nw-feed-rail__pager-msg">{COPY.split.loadMoreError}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  class="nw-feed-rail__more-btn"
                  onClick={handlePagerClick}
                >
                  {COPY.common.retry}
                </Button>
              </div>
            ) : (
              <p class="nw-feed-rail__pager-end">{COPY.split.noMoreStories}</p>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
