import { useEffect, useRef, useState } from 'preact/hooks';
import type { AiProviderId, ItemId, Summary, SummaryTargetKind } from '@core/types';
import {
  Button,
  CloseIcon,
  COPY,
  ErrorState,
  IconButton,
  RefreshIcon,
  Skeleton,
  SparklesIcon,
  Tag,
} from '@ui/design-system';

const SLOW_SUMMARY_MS = 10_000;

export interface SummaryPanelProps {
  summary?: Summary | null;
  targetKind?: SummaryTargetKind;
  loading?: boolean;
  error?: string | null;
  /** Set to true once a request has been made, so a null result with no error shows Retry. */
  requested?: boolean;
  /** Set to false when no AI provider is configured yet. */
  configured?: boolean;
  /** Set to true when host permission is needed for the selected cloud/local provider. */
  needsPermission?: boolean;
  /** Optional provider label shown in the permission/privacy notice. */
  providerLabel?: string;
  onRequestPermission?: () => void;
  onConfigure?: () => void;
  onRefresh?: () => void;
  onClose?: () => void;
  onJumpToComment?: (commentId: ItemId) => void;
  title?: string;
  class?: string;
}

const PROVIDER_LABELS: Record<AiProviderId, string> = {
  'chrome-builtin': 'Chrome built-in',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
};

function formatProviderBadge(summary: Summary): string {
  const provider = PROVIDER_LABELS[summary.provider] ?? summary.provider;
  return summary.model ? `${provider} · ${summary.model}` : provider;
}

function defaultTitleFor(targetKind?: SummaryTargetKind): string {
  if (targetKind === 'article') return 'Article summary';
  if (targetKind === 'thread' || targetKind === 'subtree') return 'Thread summary';
  return 'Summary';
}

function loadingTextFor(targetKind?: SummaryTargetKind): string {
  if (targetKind === 'article') return COPY.summary.summarizingArticle;
  if (targetKind === 'thread' || targetKind === 'subtree') return COPY.summary.summarizingThread;
  return COPY.summary.summarizing;
}

function prefersReducedMotion(el: HTMLElement): boolean {
  const motionEl = el.closest('[data-motion]');
  const motionAttr = motionEl?.getAttribute('data-motion');
  if (motionAttr === 'reduced' || motionAttr === 'off') return true;
  const host = (el.getRootNode() as ShadowRoot | undefined)?.host;
  const hostMotion = host?.getAttribute?.('data-motion');
  if (hostMotion === 'reduced' || hostMotion === 'off') return true;
  return Boolean(
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
}

export function SummaryPanel({
  summary,
  targetKind,
  loading = false,
  error = null,
  requested = false,
  configured = true,
  needsPermission = false,
  providerLabel,
  onRequestPermission,
  onConfigure,
  onRefresh,
  onClose,
  onJumpToComment,
  title,
  class: className,
}: SummaryPanelProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const [isSlow, setIsSlow] = useState(false);

  const resolvedTargetKind = targetKind ?? summary?.targetKind;
  const heading = title ?? defaultTitleFor(resolvedTargetKind);
  const loadingText = loadingTextFor(resolvedTargetKind);
  const classes = ['nw-summary-panel', className].filter(Boolean).join(' ');

  // Bring the panel into view once when opened, never when the result arrives.
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof el.scrollIntoView !== 'function') return;
    el.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion(el) ? 'auto' : 'smooth',
    });
  }, []);

  useEffect(() => {
    setIsSlow(false);
    if (!loading) return;
    const timer = window.setTimeout(() => {
      setIsSlow(true);
    }, SLOW_SUMMARY_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [loading, resolvedTargetKind]);

  const citationCount =
    summary?.points?.reduce((acc, pt) => acc + (pt.citations?.length ?? 0), 0) ?? 0;

  const renderSummaryBody = (dimmed: boolean) =>
    summary ? (
      <div class={dimmed ? 'nw-summary-content nw-summary-content--stale' : 'nw-summary-content'}>
        {summary.points && summary.points.length > 0 ? (
          <ul class="nw-summary-points">
            {summary.points.map((point, idx) => (
              <li key={idx}>
                <span>{point.text}</span>
                {point.citations && point.citations.length > 0 ? (
                  <span class="nw-summary-point__citations">
                    {point.citations.map((cit) => (
                      <button
                        key={cit.commentId}
                        type="button"
                        class="nw-summary-citation"
                        title={
                          cit.quote
                            ? `Jump to comment #${cit.commentId}: "${cit.quote}"`
                            : `Jump to comment #${cit.commentId}`
                        }
                        aria-label={`Jump to comment ${cit.commentId}`}
                        onClick={() => onJumpToComment?.(cit.commentId)}
                      >
                        [{cit.commentId}]
                      </button>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p class="nw-summary-text">{summary.text}</p>
        )}
        {citationCount > 0 ? (
          <footer class="nw-summary-panel__footer">
            {citationCount === 1 ? '1 cited comment' : `${citationCount} cited comments`}
          </footer>
        ) : null}
      </div>
    ) : null;

  return (
    <section
      ref={sectionRef}
      class={classes}
      aria-label={heading}
      aria-busy={configured && loading ? 'true' : undefined}
    >
      <header class="nw-summary-panel__header">
        <div class="nw-summary-panel__title-group">
          <SparklesIcon size={15} />
          <h3 class="nw-summary-panel__title">{heading}</h3>
          {summary ? (
            <Tag tone="default" data-testid="summary-provider-badge">
              {formatProviderBadge(summary)}
            </Tag>
          ) : null}
        </div>
        <div class="nw-summary-panel__actions">
          {onRefresh && !loading && configured ? (
            <IconButton
              aria-label="Regenerate summary"
              size="sm"
              onClick={onRefresh}
              tooltip="Regenerate summary"
            >
              <RefreshIcon size={14} />
            </IconButton>
          ) : null}
          {onClose ? (
            <IconButton
              aria-label="Hide summary"
              size="sm"
              onClick={onClose}
              tooltip="Hide summary"
            >
              <CloseIcon size={14} />
            </IconButton>
          ) : null}
        </div>
      </header>

      {!configured ? (
        <div class="nw-summary-notice" role="status">
          <span>
            Summaries are off. Use Chrome built-in on-device summarization or add your own API key
            in local storage. Nothing is sent without your selection.
          </span>
          {onConfigure ? (
            <Button variant="secondary" size="sm" onClick={onConfigure}>
              Configure summaries
            </Button>
          ) : null}
        </div>
      ) : loading ? (
        <>
          <div class="nw-summary-loading" role="status">
            <span class="nw-btn-spinner" aria-hidden="true" />
            <div class="nw-summary-loading__text">
              <span>{loadingText}</span>
              {isSlow ? (
                <span class="nw-summary-loading__slow">{COPY.summary.slowHint}</span>
              ) : null}
            </div>
          </div>
          {summary ? (
            renderSummaryBody(true)
          ) : (
            <div class="nw-summary-skeleton" aria-hidden="true">
              <Skeleton width="88%" height={14} />
              <Skeleton width="76%" height={14} />
              <Skeleton width="64%" height={14} />
            </div>
          )}
        </>
      ) : error ? (
        <ErrorState
          heading="Could not generate summary."
          body={error}
          retryLabel="Retry summary"
          onRetry={onRefresh}
        />
      ) : needsPermission ? (
        <div class="nw-summary-notice" role="status">
          <span>
            Host access for {providerLabel ?? 'the selected provider'} is required to send text for
            summarization. API keys stay in local storage.
          </span>
          {onRequestPermission ? (
            <Button variant="primary" size="sm" onClick={onRequestPermission}>
              Grant provider access
            </Button>
          ) : null}
        </div>
      ) : summary ? (
        renderSummaryBody(false)
      ) : requested ? (
        <ErrorState
          heading="Could not generate summary."
          body={COPY.summary.emptyError}
          retryLabel="Retry summary"
          onRetry={onRefresh}
        />
      ) : null}
    </section>
  );
}
