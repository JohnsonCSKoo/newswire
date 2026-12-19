import type { ComponentChildren, HTMLAttributes } from 'preact';

export type TagTone = 'default' | 'accent' | 'highlight' | 'success' | 'danger';

export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: TagTone;
  numeric?: boolean;
  children?: ComponentChildren;
}

export function Tag({
  tone = 'default',
  numeric = false,
  class: className,
  children,
  ...rest
}: TagProps) {
  const classes = [
    'nw-tag',
    tone !== 'default' ? `nw-tag--${tone}` : '',
    numeric ? 'nw-tag--numeric' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span class={classes} {...rest}>
      {children}
    </span>
  );
}
