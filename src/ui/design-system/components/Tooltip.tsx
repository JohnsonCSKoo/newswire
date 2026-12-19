import type { ComponentChildren } from 'preact';
import { useId, useState } from 'preact/hooks';

export type TooltipPlacement = 'top' | 'bottom';

export interface TooltipProps {
  content: string;
  placement?: TooltipPlacement;
  children: ComponentChildren;
  class?: string;
}

export function Tooltip({ content, placement = 'top', children, class: className }: TooltipProps) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  const tooltipId = `nw-tooltip-${id}`;

  return (
    <span
      class={['nw-tooltip-wrap', className].filter(Boolean).join(' ')}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocusIn={() => setVisible(true)}
      onFocusOut={() => setVisible(false)}
      aria-describedby={visible ? tooltipId : undefined}
    >
      {children}
      {visible && content ? (
        <span id={tooltipId} role="tooltip" class={`nw-tooltip nw-tooltip--${placement}`}>
          {content}
        </span>
      ) : null}
    </span>
  );
}
