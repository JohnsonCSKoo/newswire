import type { ComponentChildren } from 'preact';
import { COPY } from '../copy';
import { Button } from './Button';

export interface EmptyStateProps {
  heading: string;
  body?: string;
  actionLabel?: string;
  onAction?: () => void;
  extraActions?: ComponentChildren;
  class?: string;
}

export function EmptyState({
  heading,
  body,
  actionLabel,
  onAction,
  extraActions,
  class: className,
}: EmptyStateProps) {
  return (
    <div class={['nw-state-view', className].filter(Boolean).join(' ')} role="status">
      <h3 class="nw-state-view-title">{heading}</h3>
      {body ? <p class="nw-state-view-body">{body}</p> : null}
      {actionLabel || extraActions ? (
        <div class="nw-state-view-actions">
          {actionLabel && onAction ? (
            <Button variant="secondary" size="sm" onClick={onAction}>
              {actionLabel}
            </Button>
          ) : null}
          {extraActions}
        </div>
      ) : null}
    </div>
  );
}

export interface ErrorStateProps {
  heading: string;
  body?: string;
  retryLabel?: string;
  onRetry?: () => void;
  extraActions?: ComponentChildren;
  class?: string;
}

export function ErrorState({
  heading,
  body,
  retryLabel = COPY.common.retry,
  onRetry,
  extraActions,
  class: className,
}: ErrorStateProps) {
  return (
    <div
      class={['nw-state-view', 'nw-state-view--error', className].filter(Boolean).join(' ')}
      role="alert"
    >
      <h3 class="nw-state-view-title">{heading}</h3>
      {body ? <p class="nw-state-view-body">{body}</p> : null}
      {onRetry || extraActions ? (
        <div class="nw-state-view-actions">
          {onRetry ? (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {retryLabel}
            </Button>
          ) : null}
          {extraActions}
        </div>
      ) : null}
    </div>
  );
}
