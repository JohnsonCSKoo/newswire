import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

export type PopoverPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  trigger: ComponentChildren;
  placement?: PopoverPlacement;
  ariaLabel?: string;
  children: ComponentChildren;
  class?: string;
}

export function Popover({
  open,
  onClose,
  trigger,
  placement = 'bottom-start',
  ariaLabel,
  children,
  class: className,
}: PopoverProps) {
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };

    const handlePointerDown = (event: MouseEvent) => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
      if (path.length > 0 ? !path.includes(anchor) : !anchor.contains(event.target as Node)) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, onClose]);

  return (
    <div ref={anchorRef} class={['nw-popover-anchor', className].filter(Boolean).join(' ')}>
      {trigger}
      {open ? (
        <div role="dialog" aria-label={ariaLabel} class={`nw-popover nw-popover--${placement}`}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
