/**
 * Live miniature HN feed + comment preview card for the Options page.
 * Immediately reflects the active preset, appearance/layout overrides, and validated custom CSS.
 * The Thread tab renders real CommentNode rows styled by THREAD_UI_CSS.
 */

import {
  DEFAULT_DARK_PALETTE,
  DEFAULT_LIGHT_PALETTE,
  WCAG_AAA_TEXT,
  WCAG_AA_TEXT,
  WCAG_AA_UI,
  contrastRatio,
  resolveEffective,
  validateCustomCss,
  validatePresetContrast,
} from '@core/settings';
import type { Comment, ItemId, Settings, ThreadLayout } from '@core/types';
import { Tag, applyPresetToRoot } from '@ui/design-system';
import {
  CommentNode,
  buildAncestorChain,
  buildCommentMap,
  computeVisibleComments,
  getRootAncestorId,
} from '@ui/thread';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export type PreviewTab = 'feed' | 'thread';

export interface PresetPreviewProps {
  settings: Settings;
  scheme: 'light' | 'dark';
  draftCustomCss?: string;
  tab?: PreviewTab;
  onTabChange?: (tab: PreviewTab) => void;
}

interface ContrastMetric {
  label: string;
  ratio: number | null;
  min: number;
}

const PREVIEW_STORY_ID = 9000;
const PREVIEW_NOW_MS = 1_700_000_000_000;
const PREVIEW_NOW_SEC = Math.floor(PREVIEW_NOW_MS / 1000);
const PREVIEW_NEW_COMMENT_ID = 9002;
const PREVIEW_INITIAL_COLLAPSED_ID = 9004;

const THREAD_LAYOUT_LABEL: Record<ThreadLayout, string> = {
  tree: 'Lines',
  blocks: 'Blocks',
  cards: 'Cards',
  flat: 'Flat',
};

const PREVIEW_COMMENTS: readonly Comment[] = [
  {
    id: 9001,
    storyId: PREVIEW_STORY_ID,
    parent: PREVIEW_STORY_ID,
    depth: 0,
    order: 0,
    by: 'k_lind',
    time: PREVIEW_NOW_SEC - 3600,
    html: 'Dual WAL files let new writers flip while slow readers drain the first log.',
    descendantCount: 5,
  },
  {
    id: 9002,
    storyId: PREVIEW_STORY_ID,
    parent: 9001,
    depth: 1,
    order: 1,
    by: 'sample_user',
    op: true,
    time: PREVIEW_NOW_SEC - 2520,
    html: 'Confirmed: p99.9 fell from 84ms to 19ms on Linux 6.11.',
    descendantCount: 1,
  },
  {
    id: 9003,
    storyId: PREVIEW_STORY_ID,
    parent: 9002,
    depth: 2,
    order: 2,
    by: 'm_chen',
    time: PREVIEW_NOW_SEC - 1500,
    html: 'Does checkpointing still stall if a read transaction holds the older log open?',
    descendantCount: 0,
  },
  {
    id: 9004,
    storyId: PREVIEW_STORY_ID,
    parent: 9001,
    depth: 1,
    order: 3,
    by: 'r_patel',
    time: PREVIEW_NOW_SEC - 2100,
    html: 'Benchmarked ext4 vs XFS with barrier=0 on the same NVMe drive.',
    descendantCount: 2,
  },
  {
    id: 9005,
    storyId: PREVIEW_STORY_ID,
    parent: 9004,
    depth: 2,
    order: 4,
    by: 'd_okafor',
    time: PREVIEW_NOW_SEC - 1680,
    html: 'XFS held steady once the write cache filled, while ext4 spiked on journal commits.',
    descendantCount: 1,
  },
  {
    id: 9006,
    storyId: PREVIEW_STORY_ID,
    parent: 9005,
    depth: 3,
    order: 5,
    by: 'r_patel',
    time: PREVIEW_NOW_SEC - 1260,
    html: 'Direct I/O closed most of the gap between the two.',
    descendantCount: 0,
  },
  {
    id: 9007,
    storyId: PREVIEW_STORY_ID,
    parent: PREVIEW_STORY_ID,
    depth: 0,
    order: 6,
    by: 't_novak',
    time: PREVIEW_NOW_SEC - 1080,
    html: 'Worth pairing with io_uring for batching writeback across shards.',
    descendantCount: 0,
  },
];

/** Shows the signed-in buttons. They only change the sample; nothing is sent to HN. */
const PREVIEW_ACTIONS = { upvote: '#', unvote: '#' };

const PREVIEW_COMMENT_MAP = buildCommentMap(PREVIEW_COMMENTS);

function formatRatio(
  ratio: number | null,
  min: number,
): { text: string; tone: 'success' | 'danger' } {
  if (ratio === null) return { text: 'N/A', tone: 'danger' };
  const rounded = `${ratio.toFixed(1)}:1`;
  if (ratio >= WCAG_AAA_TEXT) return { text: `${rounded} AAA`, tone: 'success' };
  if (ratio >= min) return { text: `${rounded} AA`, tone: 'success' };
  return { text: `${rounded} Fails AA`, tone: 'danger' };
}

export function PresetPreview({
  settings,
  scheme,
  draftCustomCss,
  tab: controlledTab,
  onTabChange,
}: PresetPreviewProps) {
  const [internalTab, setInternalTab] = useState<PreviewTab>('feed');
  const tab = controlledTab ?? internalTab;
  const setTab = (next: PreviewTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };

  const [collapsedSet, setCollapsedSet] = useState<Set<ItemId>>(
    () => new Set([PREVIEW_INITIAL_COLLAPSED_ID]),
  );
  const [upvotedIds, setUpvotedIds] = useState<ReadonlySet<ItemId>>(() => new Set());
  const [activeCommentId, setActiveCommentId] = useState<ItemId | null>(null);
  const [ancestorPopoverId, setAncestorPopoverId] = useState<ItemId | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);

  const effective = useMemo(() => resolveEffective(settings, scheme), [settings, scheme]);
  const { settings: eff, preset, cssVars } = effective;

  const activeCustomCss = useMemo(() => {
    if (eff.advanced.safeMode) return '';
    const candidate = draftCustomCss !== undefined ? draftCustomCss : effective.customCss;
    if (!candidate.trim()) return '';
    const res = validateCustomCss(candidate);
    return res.ok ? res.value : '';
  }, [draftCustomCss, effective.customCss, eff.advanced.safeMode]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    applyPresetToRoot(el, preset, {
      scheme,
      extraTokens: cssVars,
    });
  }, [preset, scheme, cssVars]);

  const contrastSummary = useMemo(() => {
    const isDark = scheme === 'dark';
    const base = isDark ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE;
    const bg = cssVars['--nw-bg'] ?? base.bg;
    const surface = cssVars['--nw-surface'] ?? base.surface;
    const text = cssVars['--nw-text'] ?? base.text;
    const textMuted = cssVars['--nw-text-muted'] ?? base.textMuted;
    const accent = cssVars['--nw-accent'] ?? base.accent;

    const metrics: ContrastMetric[] = [
      { label: 'Text / Ground', ratio: contrastRatio(text, bg), min: WCAG_AA_TEXT },
      { label: 'Muted / Ground', ratio: contrastRatio(textMuted, bg), min: WCAG_AA_TEXT },
      { label: 'Accent / Surface', ratio: contrastRatio(accent, surface), min: WCAG_AA_UI },
    ];
    const issues = validatePresetContrast(preset);
    return { metrics, issues };
  }, [cssVars, preset, scheme]);

  const visibleRows = useMemo(
    () => computeVisibleComments(PREVIEW_COMMENTS, collapsedSet),
    [collapsedSet],
  );

  const handleToggleCollapse = (commentId: ItemId) => {
    setCollapsedSet((prev) => {
      const next = new Set(prev);
      if (next.has(commentId)) next.delete(commentId);
      else next.add(commentId);
      return next;
    });
  };

  const setUpvoted = (id: ItemId, upvoted: boolean) => {
    setUpvotedIds((prev) => {
      const next = new Set(prev);
      if (upvoted) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const jumpToComment = (id: ItemId) => {
    const chain = buildAncestorChain(PREVIEW_COMMENT_MAP, id);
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
    setActiveCommentId(id);
  };

  const showScores = eff.layout.scores !== 'hidden';
  const showRank = eff.layout.showRank;
  const showComments = eff.layout.showCommentCount;
  const showDomain = eff.layout.domainDisplay !== 'hidden';
  const showNewBadge =
    eff.threads.newHighlightStyle === 'badge' || eff.threads.newHighlightStyle === 'all';

  return (
    <aside class="nw-preview-pane" aria-label="Live preview">
      <div class="nw-preview-pane__head">
        <div class="nw-preview-pane__title">
          <span>Live preview</span>
          <Tag tone={contrastSummary.issues.length === 0 ? 'success' : 'danger'}>
            {contrastSummary.issues.length === 0
              ? 'Readable contrast'
              : `${contrastSummary.issues.length} contrast issue(s)`}
          </Tag>
        </div>
        <div class="nw-pill-group" role="group" aria-label="Preview view">
          <button
            class="nw-pill"
            type="button"
            aria-pressed={tab === 'feed' ? 'true' : 'false'}
            onClick={() => setTab('feed')}
          >
            Feed
          </button>
          <button
            class="nw-pill"
            type="button"
            aria-pressed={tab === 'thread' ? 'true' : 'false'}
            onClick={() => setTab('thread')}
          >
            Thread
          </button>
        </div>
      </div>

      <div ref={rootRef} class="nw-preview-stage" data-testid="preset-preview-root">
        {activeCustomCss ? <style>{activeCustomCss}</style> : null}

        <div class="nw-preview-meta-bar">
          <span class="nw-preview-preset-name">{preset.name}</span>
          <span class="nw-preview-preset-specs">
            {tab === 'thread' ? THREAD_LAYOUT_LABEL[eff.layout.threadView] : eff.layout.feedStyle} ·{' '}
            {eff.appearance.density} · {Math.round(eff.appearance.fontScale * 100)}%
          </span>
        </div>

        {tab === 'feed' ? (
          <div class={`nw-preview-feed nw-preview-feed--${eff.layout.feedStyle}`}>
            <article class="nw-preview-story">
              {showRank ? <span class="nw-preview-rank nw-num">1</span> : null}
              <div class="nw-preview-story__body">
                <div class="nw-preview-story__title-row">
                  <span class="nw-preview-story__title">
                    SQLite on NVMe: Why fsync Latency Drops 4x with WAL2
                  </span>
                  {showDomain ? <span class="nw-preview-story__domain">example.com</span> : null}
                </div>
                <div class="nw-preview-story__meta">
                  {showScores ? <span class="nw-num">418 pts</span> : null}
                  {eff.layout.showAuthor ? <span>sample_user</span> : null}
                  {showComments ? <span class="nw-num">184 comments</span> : null}
                  {eff.threads.highlightNew ? <Tag tone="highlight">+14 new</Tag> : null}
                </div>
              </div>
            </article>

            <article class="nw-preview-story">
              {showRank ? <span class="nw-preview-rank nw-num">2</span> : null}
              <div class="nw-preview-story__body">
                <div class="nw-preview-story__title-row">
                  <span class="nw-preview-story__title">
                    Zero-Allocation JSON Streaming in 600 Lines of Zig
                  </span>
                  {showDomain ? <span class="nw-preview-story__domain">example.org</span> : null}
                </div>
                <div class="nw-preview-story__meta">
                  {showScores ? <span class="nw-num">312 pts</span> : null}
                  {eff.layout.showAuthor ? <span>another_user</span> : null}
                  {showComments ? <span class="nw-num">97 comments</span> : null}
                  {eff.layout.showReadTime ? <span>6 min read</span> : null}
                </div>
              </div>
            </article>
          </div>
        ) : (
          <section class="nw-comment-list nw-preview-thread" aria-label="Sample thread">
            {visibleRows.map((row) => {
              const { comment } = row;
              const showAncestors = ancestorPopoverId === comment.id;
              const ancestors = showAncestors
                ? buildAncestorChain(PREVIEW_COMMENT_MAP, comment.id)
                : [];
              const parentComment =
                comment.depth > 0 ? PREVIEW_COMMENT_MAP.get(comment.parent) : undefined;
              const parentAuthor = parentComment ? (parentComment.by ?? '[deleted]') : undefined;

              return (
                <CommentNode
                  key={comment.id}
                  comment={{
                    ...comment,
                    actions: PREVIEW_ACTIONS,
                    viewer: { vote: upvotedIds.has(comment.id) ? 'up' : undefined },
                  }}
                  parentAuthor={parentAuthor}
                  railIds={row.railIds}
                  collapsed={row.collapsed}
                  hiddenDescendantCount={row.hiddenDescendantCount}
                  isNew={eff.threads.highlightNew && comment.id === PREVIEW_NEW_COMMENT_ID}
                  active={activeCommentId === comment.id}
                  nowMs={PREVIEW_NOW_MS}
                  maxIndentLevels={eff.layout.maxIndentLevels}
                  showNewBadge={showNewBadge}
                  showOpBadge={eff.threads.highlightOp}
                  showDead={eff.threads.showDead}
                  showChildCount={eff.threads.showChildCount}
                  showPreview={eff.threads.collapsedPreview}
                  collapseTarget={eff.threads.collapseTarget}
                  showAncestorPopover={showAncestors}
                  ancestors={ancestors}
                  onToggleCollapse={handleToggleCollapse}
                  onOpenReply={(c) => setActiveCommentId(c.id)}
                  onUpvote={(c) => setUpvoted(c.id, true)}
                  onUnvote={(c) => setUpvoted(c.id, false)}
                  onSelect={(id) => setActiveCommentId(id)}
                  onJumpToComment={jumpToComment}
                  onJumpToParent={(c) => {
                    if (PREVIEW_COMMENT_MAP.has(c.parent)) jumpToComment(c.parent);
                  }}
                  onJumpToRoot={(c) => {
                    const rootId = getRootAncestorId(PREVIEW_COMMENT_MAP, c.id);
                    if (rootId !== undefined) jumpToComment(rootId);
                  }}
                  onToggleAncestors={(id) =>
                    setAncestorPopoverId((prev) => (prev === id ? null : id))
                  }
                />
              );
            })}
          </section>
        )}
      </div>

      <div class="nw-preview-contrast" aria-label="WCAG contrast check">
        {contrastSummary.metrics.map((m) => {
          const badge = formatRatio(m.ratio, m.min);
          return (
            <div key={m.label} class="nw-token-chip">
              <span>{m.label}</span>
              <Tag tone={badge.tone} numeric>
                {badge.text}
              </Tag>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
