import type { CSSProperties, HTMLAttributes } from 'preact';

export interface SkeletonProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'style'> {
  width?: string | number;
  height?: string | number;
  circle?: boolean;
  label?: string;
  style?: CSSProperties;
}

function toCssSize(value: string | number | undefined): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'number' ? `${value}px` : value;
}

export function Skeleton({
  width = '100%',
  height = 16,
  circle = false,
  label,
  class: className,
  style,
  ...rest
}: SkeletonProps) {
  const inlineStyle: CSSProperties = {
    ...style,
    width: toCssSize(width),
    height: toCssSize(height),
  };

  return (
    <span
      class={['nw-skeleton', circle ? 'nw-skeleton--circle' : '', className]
        .filter(Boolean)
        .join(' ')}
      style={inlineStyle}
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
      {...rest}
    />
  );
}
