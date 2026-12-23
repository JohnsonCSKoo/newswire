import { Button, COPY, MessageQuestionIcon, SparklesIcon } from '@ui/design-system';

export interface SummaryReadyMarkProps {
  class?: string;
}

/** Small geometric dot indicating a summary is already available to read. */
export function SummaryReadyMark({ class: className }: SummaryReadyMarkProps) {
  return (
    <span
      class={['nw-summary-ready-mark', className].filter(Boolean).join(' ')}
      aria-hidden="true"
    />
  );
}

export interface SummarizeButtonProps {
  /** Visible name, which never changes with the state. */
  label?: string;
  loading?: boolean;
  /** A summary is ready to read. */
  hasSummary?: boolean;
  open?: boolean;
  onClick: () => void;
  class?: string;
}

export function SummarizeButton({
  label = 'Summarize',
  loading = false,
  hasSummary = false,
  open = false,
  onClick,
  class: className,
}: SummarizeButtonProps) {
  const ready = hasSummary && !loading;

  return (
    <Button
      variant="ghost"
      size="sm"
      class={['nw-summarize-btn', className].filter(Boolean).join(' ')}
      loading={loading}
      data-ready={ready ? 'true' : undefined}
      aria-pressed={open ? 'true' : 'false'}
      aria-label={ready ? `${label} (summary ready)` : undefined}
      icon={
        <span class="nw-summarize-btn__icon">
          <SparklesIcon size={14} />
          {ready ? <SummaryReadyMark class="nw-summarize-btn__mark" /> : null}
        </span>
      }
      onClick={onClick}
    >
      {loading ? COPY.summary.summarizing : label}
    </Button>
  );
}

export interface AskAiButtonProps {
  open?: boolean;
  onClick: () => void;
  class?: string;
}

export function AskAiButton({ open = false, onClick, class: className }: AskAiButtonProps) {
  return (
    <Button
      variant="ghost"
      size="sm"
      class={['nw-ask-ai-btn', className].filter(Boolean).join(' ')}
      aria-pressed={open ? 'true' : 'false'}
      icon={<MessageQuestionIcon size={14} />}
      onClick={onClick}
    >
      {COPY.chat.askAi}
    </Button>
  );
}
