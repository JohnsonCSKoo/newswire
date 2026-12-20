/**
 * Live miniature HN feed + comment preview card for the Options page.
 * Immediately reflects the active preset, appearance/layout overrides, and validated custom CSS.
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
import type { Settings } from '@core/types';
import { Tag, applyPresetToRoot } from '@ui/design-system';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export interface PresetPreviewProps {
  settings: Settings;
  scheme: 'light' | 'dark';
  draftCustomCss?: string;
}

type PreviewTab = 'feed' | 'thread';

interface ContrastMetric {
  label: string;
  ratio: number | null;
  min: number;
}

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

export function PresetPreview({ settings, scheme, draftCustomCss }: PresetPreviewProps) {
  const [tab, setTab] = useState<PreviewTab>('feed');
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
  }, [cssVars, eff.appearance.themeMode, preset]);

  const showScores = eff.layout.scores !== 'hidden';
  const showRank = eff.layout.showRank;
  const showComments = eff.layout.showCommentCount;
  const showDomain = eff.layout.domainDisplay !== 'hidden';
  const railStyle = eff.layout.threadLineStyle;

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

      <div
        ref={rootRef}
        class="nw-preview-stage"
        data-testid="preset-preview-root"
        data-preset={preset.id}
        data-theme={eff.appearance.themeMode}
        data-density={eff.appearance.density}
        data-radius={eff.appearance.radius}
        data-layout={eff.layout.feedStyle}
      >
        {activeCustomCss ? <style>{activeCustomCss}</style> : null}

        <div class="nw-preview-meta-bar">
          <span class="nw-preview-preset-name">{preset.name}</span>
          <span class="nw-preview-preset-specs">
            {eff.layout.feedStyle} · {eff.appearance.density} ·{' '}
            {Math.round(eff.appearance.fontScale * 100)}%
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
        ) : null}

        <div class="nw-preview-comments" data-rail-style={railStyle}>
          <article class="nw-preview-comment" data-depth="0">
            <div class="nw-preview-comment__head">
              {eff.appearance.nonColorCues ? <Tag>D0</Tag> : null}
              <span class="nw-preview-comment__author">k_lind</span>
              <span class="nw-preview-comment__age">1h ago</span>
            </div>
            <p class="nw-preview-comment__body">
              Dual WAL files let new writers flip while slow readers drain the first log.
            </p>
          </article>

          <article
            class={`nw-preview-comment nw-preview-comment--nested${eff.threads.highlightNew ? ' nw-preview-comment--new' : ''}`}
            data-depth="1"
          >
            <div class="nw-preview-comment__head">
              {eff.appearance.nonColorCues ? <Tag>D1</Tag> : null}
              <span class="nw-preview-comment__author">sample_user</span>
              {eff.threads.highlightOp ? <Tag tone="accent">OP</Tag> : null}
              {eff.threads.highlightNew ? <Tag tone="highlight">New</Tag> : null}
            </div>
            <p class="nw-preview-comment__body">
              Confirmed: p99.9 fell from 84ms to 19ms on Linux 6.11.
            </p>
          </article>
        </div>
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
