import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ResolvedLink } from '@core/services';
import type { ArticleDoc, ArticleRecord, SafeHtml } from '@core/types';
import {
  bareHost,
  planReadingLadder,
  resolveLink,
  type FrameFailure,
  type LadderCapabilities,
  type LadderPlan,
  type LadderSettings,
  type LadderStep,
  type LadderStepKind,
} from '@features/reader';
import {
  Button,
  COPY,
  CheckIcon,
  CloseIcon,
  EmptyState,
  ErrorState,
  Favicon,
  IconButton,
  Skeleton,
  ExternalLinkIcon,
  SidePanelIcon,
  SparklesIcon,
  SplitIcon,
} from '@ui/design-system';
import { formatThreadRelativeTime } from '@ui/thread';
import { formatPublishedDate } from './format-date';
import { AccessPrompt } from './AccessPrompt';
import { NonArticleView } from './NonArticleView';
import { getTextPostStats, type TextPost } from './post-pane';

export interface ArticlePaneProps {
  /** Self-contained text post shown instead of fetching an external URL. */
  post?: TextPost;
  /** Optional clock override for relative post timestamps. */
  nowMs?: number;
  url?: string;
  title?: string;
  doc?: ArticleDoc | null;
  record?: ArticleRecord | null;
  link?: ResolvedLink;
  /** Pre-computed reading ladder plan; computed automatically if omitted. */
  plan?: LadderPlan;
  ladderSettings?: LadderSettings;
  ladderCapabilities?: LadderCapabilities;
  /** Controlled active ladder step. */
  activeStep?: LadderStepKind;
  /** Initial uncontrolled step (defaults to `plan.primary.kind`). */
  defaultStep?: LadderStepKind;
  onStepChange?: (step: LadderStepKind) => void;
  loading?: boolean;
  error?: string | null;
  /** Reader view is blocked until the user grants host access. */
  needsAccess?: boolean;
  onGrantAccess?: () => void;
  onRetry?: () => void;
  onOpenNativeSplit?: (url: string) => void;
  onOpenSidePanel?: (url: string) => void;
  onOpenNewTab?: (url: string) => void;
  onSummarize?: () => void;
  summaryLoading?: boolean;
  hasSummary?: boolean;
  summaryOpen?: boolean;
  /** Optional summary panel rendered above the article body. */
  summarySlot?: ComponentChildren;
  onClose?: () => void;
  onCollapse?: () => void;
  /** Invoked when a live frame fails to load or stalls past `frameStallTimeoutMs`. */
  onFrameStalled?: (reason: FrameFailure, url: string) => void;
  /** Milliseconds before an unloaded live frame is treated as stalled. Default 8000. */
  frameStallTimeoutMs?: number;
  /** Optional list of quoted passages from comments to highlight in Reader mode (off by default). */
  highlightQuotes?: string[];
  initialFontScale?: number;
  onFontScaleChange?: (scale: number) => void;
  faviconSrc?: string;
  class?: string;
}

const MIN_FONT_SCALE = 0.8;
const MAX_FONT_SCALE = 1.5;
const FONT_STEP = 0.1;

const STEP_LABELS: Record<LadderStepKind, string> = {
  reader: COPY.split.reader,
  embed: 'Preview',
  'live-frame': 'Live frame',
  'native-split': 'Native split',
  'side-panel': 'Side panel',
  'new-tab': 'New tab',
};

/** Steps that leave the pane, as icon buttons. */
const OPEN_STEPS: Partial<Record<LadderStepKind, { label: string; icon: ComponentChildren }>> = {
  'native-split': { label: 'Open in Chrome split view', icon: <SplitIcon size={15} /> },
  'side-panel': { label: 'Open in side panel', icon: <SidePanelIcon size={15} /> },
  'new-tab': { label: 'Open in new tab', icon: <ExternalLinkIcon size={15} /> },
};

const NON_ARTICLE_KINDS = new Set(['video', 'pdf', 'image', 'audio', 'repo', 'paper', 'social']);

function safeDomain(url: string | undefined): string {
  if (!url) return '';
  try {
    return bareHost(new URL(url).hostname);
  } catch {
    return url;
  }
}

function clampFontScale(value: number): number {
  const clamped = Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value));
  return Math.round(clamped * 100) / 100;
}

/**
 * Safely highlights exact quote substrings in already-sanitized SafeHtml using DOM text nodes.
 * Never parses quotes as HTML; skips code/pre/mark elements.
 */
export function highlightQuotesInHtml(html: SafeHtml, quotes: readonly string[]): SafeHtml {
  const normalized = quotes.map((q) => q.trim()).filter((q) => q.length >= 4);
  if (normalized.length === 0 || typeof document === 'undefined') {
    return html;
  }

  const template = document.createElement('template');
  template.innerHTML = html;

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parentTag = current.parentElement?.tagName;
    if (
      parentTag !== 'CODE' &&
      parentTag !== 'PRE' &&
      parentTag !== 'MARK' &&
      parentTag !== 'SCRIPT' &&
      parentTag !== 'STYLE'
    ) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  const lowerQuotes = normalized.map((q) => q.toLowerCase());

  for (const node of textNodes) {
    const text = node.nodeValue ?? '';
    if (!text) continue;
    const lower = text.toLowerCase();

    let matchStart = -1;
    let matchLen = 0;
    for (const lq of lowerQuotes) {
      const idx = lower.indexOf(lq);
      if (idx !== -1 && (matchStart === -1 || idx < matchStart)) {
        matchStart = idx;
        matchLen = lq.length;
      }
    }

    if (matchStart === -1 || matchLen <= 0) continue;

    const frag = document.createDocumentFragment();
    if (matchStart > 0) {
      frag.appendChild(document.createTextNode(text.slice(0, matchStart)));
    }
    const mark = document.createElement('mark');
    mark.className = 'nw-reader-quote-mark';
    mark.textContent = text.slice(matchStart, matchStart + matchLen);
    frag.appendChild(mark);
    if (matchStart + matchLen < text.length) {
      frag.appendChild(document.createTextNode(text.slice(matchStart + matchLen)));
    }
    node.parentNode?.replaceChild(frag, node);
  }

  return template.innerHTML;
}

function getQualityWarning(
  doc: ArticleDoc | null | undefined,
  record: ArticleRecord | null | undefined,
): { message: string; tone: 'warning' | 'danger' } | null {
  const flags = doc?.quality.flags ?? [];
  if (flags.includes('paywall') || record?.status === 'paywall') {
    return { message: COPY.split.paywallDetected, tone: 'danger' };
  }
  if (flags.includes('js-rendered') || record?.status === 'js-rendered') {
    return {
      message: 'This page appears to require JavaScript to render full text.',
      tone: 'warning',
    };
  }
  if (doc?.extraction === 'thin') {
    return { message: COPY.split.extractionThin, tone: 'warning' };
  }
  return null;
}

export function ArticlePane({
  post,
  nowMs,
  url: propUrl,
  title: propTitle,
  doc,
  record,
  link: propLink,
  plan: propPlan,
  ladderSettings,
  ladderCapabilities,
  activeStep: controlledStep,
  defaultStep,
  onStepChange,
  loading = false,
  error = null,
  needsAccess = false,
  onGrantAccess,
  onRetry,
  onOpenNativeSplit,
  onOpenSidePanel,
  onOpenNewTab,
  onSummarize,
  summaryLoading = false,
  hasSummary = false,
  summaryOpen = false,
  summarySlot,
  onClose,
  onCollapse,
  onFrameStalled,
  frameStallTimeoutMs = 8000,
  highlightQuotes,
  initialFontScale = 1,
  onFontScaleChange,
  faviconSrc,
  class: className,
}: ArticlePaneProps) {
  const targetUrl = post ? '' : (propUrl ?? doc?.finalUrl ?? doc?.url ?? record?.url ?? '');
  const displayTitle = post?.title ?? propTitle ?? doc?.title;

  const resolvedLink = useMemo(
    () =>
      post
        ? undefined
        : (propLink ?? (targetUrl ? resolveLink(targetUrl, displayTitle) : undefined)),
    [displayTitle, post, propLink, targetUrl],
  );

  const plan = useMemo<LadderPlan | undefined>(() => {
    if (post) return undefined;
    if (propPlan) return propPlan;
    return planReadingLadder({
      url: targetUrl,
      title: displayTitle,
      link: resolvedLink,
      settings: ladderSettings,
      capabilities: ladderCapabilities,
      articleStatus: record?.status,
    });
  }, [
    displayTitle,
    ladderCapabilities,
    ladderSettings,
    post,
    propPlan,
    record?.status,
    resolvedLink,
    targetUrl,
  ]);

  const [internalStep, setInternalStep] = useState<LadderStepKind>(
    () => defaultStep ?? plan?.primary.kind ?? 'reader',
  );
  const [fontScale, setFontScale] = useState<number>(() => clampFontScale(initialFontScale));
  const [frameStalled, setFrameStalled] = useState(false);
  const frameLoadedRef = useRef(false);

  const currentStep = controlledStep ?? internalStep;

  useEffect(() => {
    if (!post && controlledStep === undefined && defaultStep === undefined && plan) {
      setInternalStep(plan.primary.kind);
    }
  }, [controlledStep, defaultStep, plan, post, targetUrl]);

  const triggerStep = useCallback(
    (step: LadderStepKind) => {
      if (step === 'native-split') {
        if (targetUrl) onOpenNativeSplit?.(targetUrl);
        onStepChange?.(step);
        return;
      }
      if (step === 'side-panel') {
        if (targetUrl) onOpenSidePanel?.(targetUrl);
        onStepChange?.(step);
        return;
      }
      if (step === 'new-tab') {
        if (targetUrl) {
          if (onOpenNewTab) {
            onOpenNewTab(targetUrl);
          } else if (typeof window !== 'undefined') {
            window.open(targetUrl, '_blank', 'noopener,noreferrer');
          }
        }
        onStepChange?.(step);
        return;
      }
      if (controlledStep === undefined) {
        setInternalStep(step);
      }
      onStepChange?.(step);
    },
    [controlledStep, onOpenNativeSplit, onOpenNewTab, onOpenSidePanel, onStepChange, targetUrl],
  );

  const nextFallbackStep = useMemo<LadderStep | undefined>(() => {
    if (!plan) return undefined;
    const idx = plan.steps.findIndex((s) => s.kind === currentStep);
    if (idx >= 0 && idx + 1 < plan.steps.length) {
      return plan.steps[idx + 1];
    }
    return plan.steps.find((s) => s.kind !== currentStep);
  }, [currentStep, plan]);

  const postStats = useMemo(() => (post ? getTextPostStats(post.text) : undefined), [post]);

  // Live-frame stall timer: demote if iframe does not fire load within timeout.
  useEffect(() => {
    if (post || currentStep !== 'live-frame' || !targetUrl) {
      setFrameStalled(false);
      frameLoadedRef.current = false;
      return;
    }

    setFrameStalled(false);
    frameLoadedRef.current = false;

    const timer = window.setTimeout(() => {
      if (!frameLoadedRef.current) {
        setFrameStalled(true);
        onFrameStalled?.('stall', targetUrl);
      }
    }, frameStallTimeoutMs);

    return () => {
      window.clearTimeout(timer);
    };
  }, [currentStep, frameStallTimeoutMs, onFrameStalled, post, targetUrl]);

  const handleFontDelta = (delta: number) => {
    const next = clampFontScale(fontScale + delta);
    setFontScale(next);
    onFontScaleChange?.(next);
  };

  const renderedHtml = useMemo(() => {
    if (!doc?.html) return '';
    if (!highlightQuotes || highlightQuotes.length === 0) {
      return doc.html;
    }
    return highlightQuotesInHtml(doc.html, highlightQuotes);
  }, [doc?.html, highlightQuotes]);

  const domain = safeDomain(targetUrl);
  const qualityWarning = getQualityWarning(doc, record);
  const isNonArticleFallback =
    !doc && resolvedLink !== undefined && NON_ARTICLE_KINDS.has(resolvedLink.kind);

  const openSteps = plan ? plan.steps.filter((s) => OPEN_STEPS[s.kind]) : [];
  const viewSteps = plan ? plan.steps.filter((s) => !OPEN_STEPS[s.kind]) : [];

  const classes = ['nw-article-pane', className].filter(Boolean).join(' ');

  if (post) {
    const effectiveNow = nowMs ?? Date.now();
    return (
      <section class={classes} aria-label={COPY.split.postPaneAriaLabel}>
        <header class="nw-article-toolbar">
          <div class="nw-article-toolbar__meta">
            <span class="nw-article-toolbar__domain">{COPY.split.post}</span>
            {postStats && postStats.wordCount > 0 ? (
              <>
                <span class="nw-article-toolbar__sep" aria-hidden="true">
                  ·
                </span>
                <span class="nw-article-toolbar__time">
                  {postStats.readingMinutes} min read · {postStats.wordCount.toLocaleString()} words
                </span>
              </>
            ) : null}
          </div>

          <div class="nw-article-toolbar__controls">
            <div class="nw-font-controls" role="group" aria-label="Article font size">
              <button
                type="button"
                class="nw-font-controls__btn"
                aria-label="Decrease font size"
                disabled={fontScale <= MIN_FONT_SCALE}
                onClick={() => handleFontDelta(-FONT_STEP)}
              >
                A-
              </button>
              <button
                type="button"
                class="nw-font-controls__btn"
                aria-label="Increase font size"
                disabled={fontScale >= MAX_FONT_SCALE}
                onClick={() => handleFontDelta(FONT_STEP)}
              >
                A+
              </button>
            </div>

            {onCollapse ? (
              <Button variant="secondary" size="sm" onClick={onCollapse}>
                Collapse
              </Button>
            ) : null}

            {onClose ? (
              <IconButton aria-label="Close post pane" size="sm" onClick={onClose}>
                <CloseIcon size={15} />
              </IconButton>
            ) : null}
          </div>
        </header>

        <div class="nw-article-scroll">
          <article
            class="nw-reader-article"
            style={{ '--nw-reader-font-scale': String(fontScale) } as Record<string, string>}
          >
            <header class="nw-reader-header">
              <h1 class="nw-reader-title">{post.title}</h1>
              <div class="nw-reader-byline">
                {post.by ? (
                  <span>
                    by <strong>{post.by}</strong>
                  </span>
                ) : null}
                {typeof post.time === 'number' && post.time > 0 ? (
                  <span>{formatThreadRelativeTime(post.time, effectiveNow)}</span>
                ) : null}
                {typeof post.score === 'number' ? <span>{post.score} pts</span> : null}
              </div>
            </header>

            <div
              class="nw-reader-body nw-reader-body--post"
              // Story.text is sanitized SafeHtml from the HN parser or API adapter.
              dangerouslySetInnerHTML={{ __html: post.text }}
            />
          </article>
        </div>
      </section>
    );
  }

  return (
    <section class={classes} aria-label="Article pane">
      <header class="nw-article-toolbar">
        <div class="nw-article-toolbar__meta">
          {domain ? <Favicon domain={domain} src={faviconSrc} size={16} /> : null}
          {domain ? <span class="nw-article-toolbar__domain">{domain}</span> : null}
          {doc?.readingMinutes ? (
            <>
              <span class="nw-article-toolbar__sep" aria-hidden="true">
                ·
              </span>
              <span class="nw-article-toolbar__time">
                {doc.readingMinutes} min read
                {doc.wordCount ? ` · ${doc.wordCount.toLocaleString()} words` : ''}
              </span>
            </>
          ) : null}
        </div>

        <div class="nw-article-toolbar__controls">
          {viewSteps.length > 1 ? (
            <div class="nw-ladder-switcher" role="group" aria-label="Reading mode">
              {viewSteps.map((step) => (
                <button
                  key={step.kind}
                  type="button"
                  class="nw-ladder-step"
                  aria-pressed={currentStep === step.kind ? 'true' : 'false'}
                  onClick={() => triggerStep(step.kind)}
                >
                  {STEP_LABELS[step.kind]}
                </button>
              ))}
            </div>
          ) : null}

          {onSummarize ? (
            <Button
              variant="ghost"
              size="sm"
              class="nw-summarize-btn"
              loading={summaryLoading}
              aria-pressed={summaryOpen ? 'true' : 'false'}
              aria-label={hasSummary ? 'Summary (saved summary available)' : undefined}
              icon={hasSummary ? <CheckIcon size={14} /> : <SparklesIcon size={14} />}
              onClick={onSummarize}
            >
              {summaryLoading ? COPY.summary.summarizing : hasSummary ? 'Summary' : 'Summarize'}
            </Button>
          ) : null}

          <div class="nw-font-controls" role="group" aria-label="Article font size">
            <button
              type="button"
              class="nw-font-controls__btn"
              aria-label="Decrease font size"
              disabled={fontScale <= MIN_FONT_SCALE}
              onClick={() => handleFontDelta(-FONT_STEP)}
            >
              A-
            </button>
            <button
              type="button"
              class="nw-font-controls__btn"
              aria-label="Increase font size"
              disabled={fontScale >= MAX_FONT_SCALE}
              onClick={() => handleFontDelta(FONT_STEP)}
            >
              A+
            </button>
          </div>

          {openSteps.map((step) => (
            <IconButton
              key={step.kind}
              aria-label={OPEN_STEPS[step.kind]!.label}
              title={OPEN_STEPS[step.kind]!.label}
              size="sm"
              onClick={() => triggerStep(step.kind)}
            >
              {OPEN_STEPS[step.kind]!.icon}
            </IconButton>
          ))}

          {onCollapse ? (
            <Button variant="secondary" size="sm" onClick={onCollapse}>
              Collapse
            </Button>
          ) : null}

          {onClose ? (
            <IconButton aria-label="Close article pane" size="sm" onClick={onClose}>
              <CloseIcon size={15} />
            </IconButton>
          ) : null}
        </div>
      </header>

      {currentStep === 'live-frame' && targetUrl ? (
        <div class="nw-article-frame-wrap">
          {frameStalled ? (
            <div class="nw-article-banner nw-article-banner--danger" role="alert">
              <span>Live frame did not finish loading. This site may block framing.</span>
              <div class="nw-article-banner__actions">
                {nextFallbackStep ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => triggerStep(nextFallbackStep.kind)}
                  >
                    Open in {STEP_LABELS[nextFallbackStep.kind]}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
          <iframe
            class="nw-article-frame"
            src={targetUrl}
            title={displayTitle ?? domain ?? 'Live page'}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            referrerPolicy="no-referrer"
            onLoad={() => {
              frameLoadedRef.current = true;
              setFrameStalled(false);
            }}
            onError={() => {
              setFrameStalled(true);
              onFrameStalled?.('network-error', targetUrl);
            }}
          />
        </div>
      ) : (
        <div class="nw-article-scroll">
          {summarySlot}

          {loading ? (
            <div class="nw-reader-skeleton" role="status" aria-label={COPY.split.extractingArticle}>
              <Skeleton width="72%" height={28} />
              <Skeleton width="42%" height={14} />
              <Skeleton width="100%" height={16} />
              <Skeleton width="96%" height={16} />
              <Skeleton width="89%" height={16} />
              <Skeleton width="94%" height={16} />
            </div>
          ) : needsAccess && !doc && !isNonArticleFallback && currentStep === 'reader' ? (
            <AccessPrompt
              onGrant={onGrantAccess}
              extraActions={
                targetUrl ? (
                  <Button variant="secondary" size="sm" onClick={() => triggerStep('new-tab')}>
                    {COPY.common.openOriginal}
                  </Button>
                ) : undefined
              }
            />
          ) : error && !isNonArticleFallback ? (
            <ErrorState
              heading={COPY.split.fetchErrorHeading}
              body={error}
              onRetry={onRetry}
              extraActions={
                nextFallbackStep ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => triggerStep(nextFallbackStep.kind)}
                  >
                    Open in {STEP_LABELS[nextFallbackStep.kind]}
                  </Button>
                ) : undefined
              }
            />
          ) : currentStep === 'embed' || isNonArticleFallback ? (
            <NonArticleView
              url={targetUrl}
              title={displayTitle}
              link={resolvedLink}
              onOpenOriginal={onOpenNewTab}
              onOpenNativeSplit={onOpenNativeSplit}
            />
          ) : doc ? (
            <>
              {qualityWarning ? (
                <div
                  class={[
                    'nw-article-banner',
                    qualityWarning.tone === 'danger'
                      ? 'nw-article-banner--danger'
                      : 'nw-article-banner--warning',
                  ].join(' ')}
                  role="status"
                >
                  <span>{qualityWarning.message}</span>
                  <div class="nw-article-banner__actions">
                    {nextFallbackStep ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => triggerStep(nextFallbackStep.kind)}
                      >
                        {nextFallbackStep.kind === 'new-tab'
                          ? COPY.common.openOriginal
                          : `Try ${STEP_LABELS[nextFallbackStep.kind]}`}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <article
                class="nw-reader-article"
                dir={doc.dir}
                lang={doc.lang}
                style={{ '--nw-reader-font-scale': String(fontScale) } as Record<string, string>}
              >
                {displayTitle || doc.byline || doc.siteName ? (
                  <header class="nw-reader-header">
                    {displayTitle ? <h1 class="nw-reader-title">{displayTitle}</h1> : null}
                    <div class="nw-reader-byline">
                      {doc.siteName ? <span>{doc.siteName}</span> : null}
                      {doc.byline ? <span>{doc.byline}</span> : null}
                      {doc.publishedTime ? (
                        <span>{formatPublishedDate(doc.publishedTime)}</span>
                      ) : null}
                    </div>
                  </header>
                ) : null}

                <div
                  class="nw-reader-body"
                  // SafeHtml is already sanitized by DOMPurify in the reader extraction pipeline.
                  dangerouslySetInnerHTML={{ __html: renderedHtml }}
                />
              </article>
            </>
          ) : (
            <EmptyState
              heading="No article loaded"
              body="Reader view could not extract text for this link."
              actionLabel={
                nextFallbackStep ? `Open in ${STEP_LABELS[nextFallbackStep.kind]}` : undefined
              }
              onAction={nextFallbackStep ? () => triggerStep(nextFallbackStep.kind) : undefined}
            />
          )}
        </div>
      )}
    </section>
  );
}
