import type { ComponentChildren } from 'preact';
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';

export type TooltipPlacement = 'top' | 'bottom';

export interface TooltipProps {
  content: string;
  placement?: TooltipPlacement;
  children: ComponentChildren;
  class?: string;
}

/** Space between the tooltip and its button. */
const GAP = 6;
/** Closest the tooltip gets to the window edge. */
const EDGE = 4;

interface Box {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

/** Window coordinates for a tooltip: flips when it would leave the window, and stays inside it. */
export function placeTooltip(
  anchor: Box,
  tip: { width: number; height: number },
  view: { width: number; height: number },
  placement: TooltipPlacement,
): { top: number; left: number } {
  const above = anchor.top - GAP - tip.height;
  const below = anchor.bottom + GAP;
  const fitsAbove = above >= EDGE;
  const fitsBelow = below + tip.height <= view.height - EDGE;
  const useAbove = placement === 'top' ? fitsAbove || !fitsBelow : fitsAbove && !fitsBelow;
  const centred = anchor.left + anchor.width / 2 - tip.width / 2;
  return {
    top: useAbove ? above : below,
    left: Math.max(EDGE, Math.min(centred, view.width - EDGE - tip.width)),
  };
}

export function Tooltip({ content, placement = 'top', children, class: className }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const id = useId();
  const tooltipId = `nw-tooltip-${id}`;
  const shown = visible && content !== '';

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const tip = tipRef.current;
    if (!shown || !wrap || !tip) return;

    // The top layer sits outside every list, card and pane that clips its contents.
    tip.showPopover?.();
    const place = () => {
      const { top, left } = placeTooltip(
        wrap.getBoundingClientRect(),
        tip.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        placement,
      );
      tip.style.top = `${top}px`;
      tip.style.left = `${left}px`;
    };
    place();

    // Scroll events do not leave a shadow root, so listen inside it.
    const root = wrap.getRootNode();
    root.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      root.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [shown, content, placement]);

  return (
    <span
      ref={wrapRef}
      class={['nw-tooltip-wrap', className].filter(Boolean).join(' ')}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocusIn={() => setVisible(true)}
      onFocusOut={() => setVisible(false)}
      aria-describedby={shown ? tooltipId : undefined}
    >
      {children}
      {shown ? (
        <span ref={tipRef} id={tooltipId} role="tooltip" popover="manual" class="nw-tooltip">
          {content}
        </span>
      ) : null}
    </span>
  );
}
