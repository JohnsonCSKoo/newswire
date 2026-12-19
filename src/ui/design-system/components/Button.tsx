import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ComponentChildren;
  children?: ComponentChildren;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled = false,
  icon,
  type = 'button',
  class: className,
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  const classes = ['nw-btn', `nw-btn--${variant}`, `nw-btn--${size}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      class={classes}
      disabled={isDisabled}
      aria-busy={loading ? 'true' : undefined}
      {...rest}
    >
      {loading ? <span class="nw-btn-spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  );
}
