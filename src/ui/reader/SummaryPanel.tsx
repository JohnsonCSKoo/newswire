import type { AiProviderId, ItemId, Summary } from '@core/types';
import {
  Button,
  CloseIcon,
  ErrorState,
  IconButton,
  RefreshIcon,
  Skeleton,
  SparklesIcon,
  Tag,
} from '@ui/design-system';

export interface SummaryPanelProps {
  summary?: Summary | null;
  loading?: boolean;
  error?: string | null;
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

function defaultTitleFor(summary?: Summary | null): string {
  if (!summary) return 'Summary';
  return summary.targetKind === 'article' ? 'Article summary' : 'Thread summary';
}

export function SummaryPanel({
  summary,
  loading = false,
  error = null,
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
  const heading = title ?? defaultTitleFor(summary);
  const classes = ['nw-summary-panel', className].filter(Boolean).join(' ');

  const citationCount =
    summary?.points?.reduce((acc, pt) => acc + (pt.citations?.length ?? 0), 0) ?? 0;

  return (
    <section class={classes} aria-label={heading} aria-busy={loading ? 'true' : undefined}>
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
          {onRefresh && !loading ? (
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

      {loading ? (
        <div class="nw-reader-skeleton" role="status" aria-label="Generating summary">
          <Skeleton width="88%" height={14} />
          <Skeleton width="76%" height={14} />
          <Skeleton width="64%" height={14} />
        </div>
      ) : error ? (
        <ErrorState
          heading="Could not generate summary."
          body={error}
          retryLabel="Retry summary"
          onRetry={onRefresh}
        />
      ) : !configured ? (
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
        <>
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
        </>
      ) : null}
    </section>
  );
}
