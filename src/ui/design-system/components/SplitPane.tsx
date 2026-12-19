import type { ComponentChildren, KeyboardEventHandler, PointerEventHandler } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { COPY } from '../copy';

export type SplitPaneOrientation = 'horizontal' | 'vertical';
export type SplitPaneTarget = 'primary' | 'secondary';

export interface SplitPaneProps {
  orientation?: SplitPaneOrientation;
  /** Controlled ratio for the primary pane (0..1). */
  ratio?: number;
  /** Default ratio for uncontrolled mode and double-click reset. */
  defaultRatio?: number;
  minRatio?: number;
  maxRatio?: number;
  step?: number;
  /** Called whenever the ratio changes, including orientation for per-orientation persistence. */
  onRatioChange?: (ratio: number, orientation: SplitPaneOrientation) => void;
  /** Hide one pane (effectively collapsing it while keeping the other full-size). */
  collapsedPane?: SplitPaneTarget | null;
  /** Expand one pane to fill 100% of the split container. */
  fullscreenPane?: SplitPaneTarget | null;
  dividerLabel?: string;
  primary: ComponentChildren;
  secondary: ComponentChildren;
  class?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundRatio(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function SplitPane({
  orientation = 'horizontal',
  ratio: controlledRatio,
  defaultRatio = 0.5,
  minRatio = 0.15,
  maxRatio = 0.85,
  step = 0.02,
  onRatioChange,
  collapsedPane = null,
  fullscreenPane = null,
  dividerLabel = COPY.split.dividerAriaLabel,
  primary,
  secondary,
  class: className,
}: SplitPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [internalRatio, setInternalRatio] = useState<number>(() =>
    clamp(defaultRatio, minRatio, maxRatio),
  );
  const draggingRef = useRef(false);

  const currentRatio = clamp(controlledRatio ?? internalRatio, minRatio, maxRatio);

  const commitRatio = useCallback(
    (next: number) => {
      const clamped = roundRatio(clamp(next, minRatio, maxRatio));
      if (controlledRatio === undefined) {
        setInternalRatio(clamped);
      }
      onRatioChange?.(clamped, orientation);
    },
    [controlledRatio, maxRatio, minRatio, onRatioChange, orientation],
  );

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (!draggingRef.current) return;
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (orientation === 'horizontal') {
        if (rect.width <= 0) return;
        commitRatio((event.clientX - rect.left) / rect.width);
      } else {
        if (rect.height <= 0) return;
        commitRatio((event.clientY - rect.top) / rect.height);
      }
    };

    const handlePointerUp = () => {
      draggingRef.current = false;
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [commitRatio, orientation]);

  const handlePointerDown: PointerEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault();
    draggingRef.current = true;
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors in synthetic test environments
      }
    }
  };

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    const delta = event.shiftKey ? step * 5 : step;
    const decKey = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    const incKey = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';

    if (event.key === decKey) {
      event.preventDefault();
      commitRatio(currentRatio - delta);
    } else if (event.key === incKey) {
      event.preventDefault();
      commitRatio(currentRatio + delta);
    } else if (event.key === 'Home') {
      event.preventDefault();
      commitRatio(minRatio);
    } else if (event.key === 'End') {
      event.preventDefault();
      commitRatio(maxRatio);
    } else if (event.key === 'Enter' || event.key === '0') {
      event.preventDefault();
      commitRatio(defaultRatio);
    }
  };

  const showPrimary = collapsedPane !== 'primary' && fullscreenPane !== 'secondary';
  const showSecondary = collapsedPane !== 'secondary' && fullscreenPane !== 'primary';
  const showDivider = showPrimary && showSecondary;

  const pct = Math.round(currentRatio * 100);
  const primaryStyle = showDivider ? { flex: `0 0 ${currentRatio * 100}%` } : { flex: '1 1 100%' };
  const secondaryStyle = { flex: '1 1 0%' };

  return (
    <div
      ref={containerRef}
      class={['nw-split', `nw-split--${orientation}`, className].filter(Boolean).join(' ')}
      data-orientation={orientation}
    >
      {showPrimary ? (
        <div class="nw-split-pane nw-split-pane--primary" style={primaryStyle}>
          {primary}
        </div>
      ) : null}

      {showDivider ? (
        <div
          role="separator"
          tabIndex={0}
          aria-label={dividerLabel}
          aria-orientation={orientation === 'horizontal' ? 'vertical' : 'horizontal'}
          aria-valuemin={Math.round(minRatio * 100)}
          aria-valuemax={Math.round(maxRatio * 100)}
          aria-valuenow={pct}
          class="nw-split-divider"
          onPointerDown={handlePointerDown}
          onDblClick={() => commitRatio(defaultRatio)}
          onKeyDown={handleKeyDown}
        >
          <span class="nw-split-divider-grip" aria-hidden="true" />
        </div>
      ) : null}

      {showSecondary ? (
        <div class="nw-split-pane nw-split-pane--secondary" style={secondaryStyle}>
          {secondary}
        </div>
      ) : null}
    </div>
  );
}
