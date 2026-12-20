import { useEffect, useRef } from 'preact/hooks';
import type { ItemId, ReadState, Story } from '@core/types';
import { CloseIcon, IconButton, Tag, UpvoteIcon } from '@ui/design-system';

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
}: FeedRailProps) {
  const listRef = useRef<HTMLOListElement>(null);

  // Previous/next can move past the edge of the list.
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-story-id="${activeStoryId}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }, [activeStoryId]);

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
                    {story.domain ? <span class="nw-feed-rail__domain">{story.domain}</span> : null}
                    {showCommentCount && story.descendants !== undefined ? (
                      <span>{story.descendants} cmt</span>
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
    </aside>
  );
}
