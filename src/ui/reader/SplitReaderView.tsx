import type { ComponentChildren, KeyboardEventHandler, PointerEventHandler } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ItemId, ReadState, Story } from '@core/types';
import {
  ArrowLeftIcon,
  Button,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  COPY,
  IconButton,
  SidebarLeftIcon,
  SplitIcon,
  SplitPane,
  StackIcon,
  type SplitPaneOrientation,
  type SplitPaneTarget,
} from '@ui/design-system';
import { ArticlePane, type ArticlePaneProps } from './ArticlePane';
import { FeedRail, type StoryPager } from './FeedRail';

export interface SplitReaderPaneState {
  /** True when the left/top reading pane is currently showing a text post. */
  postPaneVisible: boolean;
}

export interface SplitReaderViewProps {
  /** Props forwarded to the primary `ArticlePane`. */
  article: ArticlePaneProps;
  /** Secondary pane content (typically the comments thread view). */
  children: ComponentChildren | ((state: SplitReaderPaneState) => ComponentChildren);
  /** Optional header element rendered above the comments pane. */
  commentsHeader?: ComponentChildren;
  /** Controlled split orientation. */
  orientation?: SplitPaneOrientation;
  /** Initial uncontrolled split orientation. Default `'horizontal'`. */
  defaultOrientation?: SplitPaneOrientation;
  onOrientationChange?: (orientation: SplitPaneOrientation) => void;
  /** Initial / controlled ratio for horizontal (side-by-side) split. Default 0.5. */
  ratioHorizontal?: number;
  /** Initial / controlled ratio for vertical (stacked) split. Default 0.5. */
  ratioVertical?: number;
  /** Fired whenever the divider moves, reporting the ratio and active orientation. */
  onRatioChange?: (ratio: number, orientation: SplitPaneOrientation) => void;
  onClose?: () => void;
  /** Explicit Back-to-Feed action (replaces clicking the logo). */
  onBackToFeed?: () => void;
  /** Story-to-story quick navigation inside the reading workspace. */
  onPrevStory?: () => void;
  onNextStory?: () => void;
  hasPrevStory?: boolean;
  hasNextStory?: boolean;
  storyPositionLabel?: string;
  /** Optional docked, resizable & collapsible 1st pane story queue. */
  stories?: readonly Story[];
  activeStoryId?: ItemId;
  readStates?: Readonly<Record<ItemId, ReadState>>;
  cachedStoryIds?: ReadonlySet<ItemId>;
  onSelectStory?: (story: Story) => void;
  showFeedRail?: boolean;
  onToggleFeedRail?: (open: boolean) => void;
  feedRailWidthPx?: number;
  onFeedRailWidthChange?: (widthPx: number) => void;
  railShowScores?: boolean;
  railShowRank?: boolean;
  railShowCommentCount?: boolean;
  railPager?: StoryPager;
  storyTopics?: Readonly<Record<ItemId, readonly string[]>>;
  /** The story has no link, so there is no article pane to show. */
  commentsOnly?: boolean;
  /** The article is open in the tab beside this one, so only the comments are needed here. */
  articleBeside?: boolean;
  /** Shown in the toolbar, for split views that cover the page they came from. */
  title?: string;
  titleHref?: string;
  /** Show only this pane at first. Default: both. */
  defaultPane?: SplitPaneTarget | null;
  class?: string;
}

const PANE_CHOICES: readonly { pane: SplitPaneTarget | null; label: string }[] = [
  { pane: 'primary', label: 'Article' },
  { pane: null, label: 'Both' },
  { pane: 'secondary', label: 'Comments' },
];

const RAIL_MIN_PX = 240;
const RAIL_MAX_PX = 560;
const RAIL_DEFAULT_PX = 340;

function clampRail(px: number): number {
  return Math.round(Math.min(RAIL_MAX_PX, Math.max(RAIL_MIN_PX, px)));
}

/** Uses the composed path: inside a shadow root, `event.target` is only the host. */
function shouldIgnoreEscape(event: KeyboardEvent): boolean {
  return event.composedPath().some((node) => {
    if (!(node instanceof HTMLElement)) return false;
    return (
      node.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) ||
      node.matches('.nw-dialog-backdrop, .nw-palette-backdrop')
    );
  });
}

export function SplitReaderView({
  article,
  children,
  commentsHeader,
  orientation: controlledOrientation,
  defaultOrientation = 'horizontal',
  onOrientationChange,
  ratioHorizontal = 0.5,
  ratioVertical = 0.5,
  onRatioChange,
  onClose,
  onBackToFeed,
  onPrevStory,
  onNextStory,
  hasPrevStory = false,
  hasNextStory = false,
  storyPositionLabel,
  stories,
  activeStoryId,
  readStates,
  cachedStoryIds,
  onSelectStory,
  showFeedRail: controlledShowRail,
  onToggleFeedRail,
  feedRailWidthPx: controlledRailWidth = RAIL_DEFAULT_PX,
  onFeedRailWidthChange,
  railShowScores = true,
  railShowRank = true,
  railShowCommentCount = true,
  railPager,
  storyTopics,
  commentsOnly = false,
  articleBeside = false,
  title,
  titleHref,
  defaultPane = null,
  class: className,
}: SplitReaderViewProps) {
  const [internalOrientation, setInternalOrientation] =
    useState<SplitPaneOrientation>(defaultOrientation);
  const [ratios, setRatios] = useState<Record<SplitPaneOrientation, number>>({
    horizontal: ratioHorizontal,
    vertical: ratioVertical,
  });
  const [chosenPane, setOnlyPane] = useState<SplitPaneTarget | null>(
    articleBeside ? 'secondary' : defaultPane,
  );
  const onlyPane = commentsOnly ? 'secondary' : chosenPane;
  const [internalShowRail, setInternalShowRail] = useState<boolean>(controlledShowRail ?? true);
  const [railWidth, setRailWidth] = useState<number>(() => clampRail(controlledRailWidth));

  const rootRef = useRef<HTMLDivElement>(null);
  /** Where on the divider the drag started, so the pane edge does not jump to the pointer. */
  const railGrabRef = useRef<number | null>(null);

  const orientation = controlledOrientation ?? internalOrientation;
  const activeRatio = ratios[orientation];
  const hasStories = Boolean(stories && stories.length > 0 && onSelectStory && activeStoryId);
  const isRailVisible = hasStories && (controlledShowRail ?? internalShowRail);

  useEffect(() => {
    setRatios((prev) => ({ ...prev, horizontal: ratioHorizontal }));
  }, [ratioHorizontal]);

  useEffect(() => {
    setRatios((prev) => ({ ...prev, vertical: ratioVertical }));
  }, [ratioVertical]);

  useEffect(() => {
    setRailWidth(clampRail(controlledRailWidth));
  }, [controlledRailWidth]);

  useEffect(() => {
    if (controlledShowRail !== undefined) {
      setInternalShowRail(controlledShowRail);
    }
  }, [controlledShowRail]);

  const wasBeside = useRef(articleBeside);
  useEffect(() => {
    if (wasBeside.current === articleBeside) return;
    wasBeside.current = articleBeside;
    setOnlyPane(articleBeside ? 'secondary' : null);
  }, [articleBeside]);

  // The panes stay mounted between stories, so they would keep the last story's scroll position.
  useLayoutEffect(() => {
    rootRef.current
      ?.querySelectorAll('.nw-article-scroll, .nw-split-reader__comments')
      .forEach((scroller) => {
        scroller.scrollTop = 0;
      });
  }, [activeStoryId]);

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || shouldIgnoreEscape(event)) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const commitRailWidth = useCallback(
    (nextPx: number) => {
      const clamped = clampRail(nextPx);
      setRailWidth(clamped);
      onFeedRailWidthChange?.(clamped);
    },
    [onFeedRailWidthChange],
  );

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (railGrabRef.current === null) return;
      commitRailWidth(event.clientX - railGrabRef.current);
    };
    const handlePointerUp = () => {
      railGrabRef.current = null;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [commitRailWidth]);

  const handleRailPointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    if (event.button > 0) return;
    event.preventDefault();
    railGrabRef.current = event.clientX - railWidth;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore in synthetic environments.
      }
    }
  };

  const handleRailKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    const step = event.shiftKey ? 40 : 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      commitRailWidth(railWidth - step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      commitRailWidth(railWidth + step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      commitRailWidth(RAIL_MIN_PX);
    } else if (event.key === 'End') {
      event.preventDefault();
      commitRailWidth(RAIL_MAX_PX);
    } else if (event.key === 'Enter' || event.key === '0') {
      event.preventDefault();
      commitRailWidth(RAIL_DEFAULT_PX);
    }
  };

  const handleToggleRail = useCallback(() => {
    const next = !isRailVisible;
    setInternalShowRail(next);
    onToggleFeedRail?.(next);
  }, [isRailVisible, onToggleFeedRail]);

  /** The rail's own close button goes away with the rail, so focus moves to the toggle. */
  const handleCollapseRail = useCallback(() => {
    handleToggleRail();
    rootRef.current?.querySelector<HTMLElement>('[data-rail-toggle]')?.focus();
  }, [handleToggleRail]);

  const handleToggleOrientation = useCallback(() => {
    const next: SplitPaneOrientation = orientation === 'horizontal' ? 'vertical' : 'horizontal';
    if (controlledOrientation === undefined) {
      setInternalOrientation(next);
    }
    onOrientationChange?.(next);
  }, [controlledOrientation, onOrientationChange, orientation]);

  const handleRatioChange = useCallback(
    (nextRatio: number, nextOrientation: SplitPaneOrientation) => {
      setRatios((prev) => ({ ...prev, [nextOrientation]: nextRatio }));
      onRatioChange?.(nextRatio, nextOrientation);
    },
    [onRatioChange],
  );

  const classes = ['nw-split-reader', className].filter(Boolean).join(' ');
  const backHandler = onBackToFeed ?? onClose;
  const postPaneVisible = Boolean(article.post) && !commentsOnly && onlyPane !== 'secondary';
  const secondaryContent =
    typeof children === 'function' ? children({ postPaneVisible }) : children;

  return (
    <div
      ref={rootRef}
      class={classes}
      data-orientation={orientation}
      data-pane={onlyPane ?? 'both'}
      data-rail={isRailVisible ? 'open' : 'closed'}
    >
      <div class="nw-split-reader__bar" role="toolbar" aria-label="Split view controls">
        <div class="nw-split-reader__nav">
          {backHandler ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowLeftIcon size={14} />}
              onClick={backHandler}
            >
              All stories
            </Button>
          ) : null}

          {hasStories ? (
            <IconButton
              aria-label="Story list"
              data-rail-toggle=""
              aria-pressed={isRailVisible ? 'true' : 'false'}
              size="sm"
              bordered
              active={isRailVisible}
              title={isRailVisible ? 'Hide story list' : 'Show story list'}
              onClick={handleToggleRail}
            >
              <SidebarLeftIcon size={15} />
            </IconButton>
          ) : null}

          {onPrevStory || onNextStory ? (
            <div class="nw-story-stepper" role="group" aria-label="Story navigation">
              <IconButton
                aria-label="Previous story"
                size="sm"
                bordered
                disabled={!hasPrevStory}
                title="Previous story"
                onClick={onPrevStory}
              >
                <ChevronUpIcon size={14} />
              </IconButton>
              {storyPositionLabel ? (
                <span class="nw-story-stepper__pos nw-num">{storyPositionLabel}</span>
              ) : null}
              <IconButton
                aria-label="Next story"
                size="sm"
                bordered
                disabled={!hasNextStory}
                title="Next story"
                onClick={onNextStory}
              >
                <ChevronDownIcon size={14} />
              </IconButton>
            </div>
          ) : null}
        </div>

        {title ? (
          <a class="nw-split-reader__title" href={titleHref}>
            {title}
          </a>
        ) : null}

        <div class="nw-split-reader__group">
          <div class="nw-ladder-switcher" role="group" aria-label="Visible panes">
            {PANE_CHOICES.map(({ pane, label }) => (
              <button
                key={label}
                type="button"
                class="nw-ladder-step"
                aria-pressed={onlyPane === pane ? 'true' : 'false'}
                disabled={commentsOnly && pane !== 'secondary'}
                onClick={() => setOnlyPane(pane)}
              >
                {label}
              </button>
            ))}
          </div>

          <IconButton
            aria-label={
              orientation === 'horizontal'
                ? 'Switch to vertical split'
                : 'Switch to horizontal split'
            }
            size="sm"
            title={orientation === 'horizontal' ? 'Stack panes' : 'Panes side by side'}
            disabled={onlyPane !== null}
            onClick={handleToggleOrientation}
          >
            {orientation === 'horizontal' ? <StackIcon size={15} /> : <SplitIcon size={15} />}
          </IconButton>

          {onClose ? (
            <IconButton
              aria-label={COPY.split.closeSplit}
              size="sm"
              title={`${COPY.split.closeSplit} (Esc)`}
              onClick={onClose}
            >
              <CloseIcon size={16} />
            </IconButton>
          ) : null}
        </div>
      </div>

      <div class="nw-split-reader__workspace">
        {isRailVisible && stories && activeStoryId && onSelectStory ? (
          <>
            <div class="nw-split-reader__rail-pane" style={{ flex: `0 0 ${railWidth}px` }}>
              <FeedRail
                stories={stories}
                activeStoryId={activeStoryId}
                readStates={readStates}
                cachedStoryIds={cachedStoryIds}
                onSelectStory={onSelectStory}
                onCollapse={handleCollapseRail}
                showScores={railShowScores}
                showRank={railShowRank}
                showCommentCount={railShowCommentCount}
                pager={railPager}
                storyTopics={storyTopics}
              />
            </div>
            <div
              role="separator"
              tabIndex={0}
              aria-label="Resize story list pane"
              aria-orientation="vertical"
              aria-valuemin={RAIL_MIN_PX}
              aria-valuemax={RAIL_MAX_PX}
              aria-valuenow={railWidth}
              class="nw-split-divider nw-rail-divider"
              onPointerDown={handleRailPointerDown}
              onDblClick={() => commitRailWidth(RAIL_DEFAULT_PX)}
              onKeyDown={handleRailKeyDown}
            >
              <span class="nw-split-divider-grip" aria-hidden="true" />
            </div>
          </>
        ) : null}

        <div class="nw-split-reader__body">
          <SplitPane
            orientation={orientation}
            ratio={activeRatio}
            defaultRatio={orientation === 'horizontal' ? ratioHorizontal : ratioVertical}
            onRatioChange={handleRatioChange}
            fullscreenPane={onlyPane}
            primary={
              <div class="nw-split-reader__pane">
                <ArticlePane {...article} />
              </div>
            }
            secondary={
              <section class="nw-split-reader__pane" aria-label="Comments pane">
                {commentsHeader}
                <div class="nw-split-reader__comments" tabIndex={-1}>
                  {secondaryContent}
                </div>
              </section>
            }
          />
        </div>
      </div>
    </div>
  );
}
