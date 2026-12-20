import type { ComponentChildren } from 'preact';
import { useId, useRef } from 'preact/hooks';
import { COPY } from '../copy';
import { useModalFocus } from '../use-modal-focus';
import { IconButton } from './IconButton';
import { CloseIcon } from './Icons';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  footer?: ComponentChildren;
  closeOnBackdrop?: boolean;
  children?: ComponentChildren;
  class?: string;
}

export function Dialog({
  open,
  onClose,
  title,
  footer,
  closeOnBackdrop = true,
  children,
  class: className,
}: DialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = `nw-dialog-title-${useId()}`;

  useModalFocus(dialogRef, open, onClose);

  if (!open) return null;

  return (
    <div
      class="nw-dialog-backdrop"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        class={['nw-dialog', className].filter(Boolean).join(' ')}
      >
        <div class="nw-dialog-header">
          <h2 id={titleId} class="nw-dialog-title">
            {title}
          </h2>
          <IconButton aria-label={COPY.common.close} size="sm" onClick={onClose}>
            <CloseIcon size={16} />
          </IconButton>
        </div>
        <div class="nw-dialog-body">{children}</div>
        {footer ? <div class="nw-dialog-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
