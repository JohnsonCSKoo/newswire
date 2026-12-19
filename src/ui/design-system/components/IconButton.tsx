import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { Tooltip } from './Tooltip';

export type IconButtonSize = 'sm' | 'md' | 'lg';

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'size' | 'aria-label'
> {
  'aria-label': string;
  size?: IconButtonSize;
  bordered?: boolean;
  active?: boolean;
  touchTarget?: boolean;
  tooltip?: string;
  children: ComponentChildren;
}

export function IconButton({
  'aria-label': ariaLabel,
  size = 'md',
  bordered = false,
  active = false,
  touchTarget = false,
  tooltip,
  type = 'button',
  class: className,
  children,
  ...rest
}: IconButtonProps) {
  const classes = [
    'nw-icon-btn',
    `nw-icon-btn--${size}`,
    bordered ? 'nw-icon-btn--bordered' : '',
    active ? 'nw-icon-btn--active' : '',
    touchTarget ? 'nw-icon-btn--touch' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const button = (
    <button
      type={type}
      class={classes}
      aria-label={ariaLabel}
      aria-pressed={active ? 'true' : undefined}
      {...rest}
    >
      {children}
    </button>
  );

  if (tooltip) {
    return <Tooltip content={tooltip}>{button}</Tooltip>;
  }
  return button;
}
