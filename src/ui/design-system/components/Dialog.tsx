import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef } from 'preact/hooks';
import { COPY } from '../copy';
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

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getActiveElement(node: HTMLElement): Element | null {
  const root = node.getRootNode();
  if (root instanceof ShadowRoot) {
    return root.activeElement;
  }
  return document.activeElement;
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
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const titleId = `nw-dialog-title-${useId()}`;

  useEffect(() => {
    if (!open) return;

    const dialogEl = dialogRef.current;
    if (!dialogEl) return;

    const active = getActiveElement(dialogEl);
    previousFocusRef.current = active instanceof HTMLElement ? active : null;

    const focusables = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (focusables[0]) {
      focusables[0].focus();
    } else {
      dialogEl.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key === 'Tab') {
        const items = Array.from(dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
        if (items.length === 0) {
          event.preventDefault();
          return;
        }
        const first = items[0]!;
        const last = items[items.length - 1]!;
        const current = getActiveElement(dialogEl);
        if (event.shiftKey) {
          if (current === first || !dialogEl.contains(current)) {
            event.preventDefault();
            last.focus();
          }
        } else if (current === last || !dialogEl.contains(current)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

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
