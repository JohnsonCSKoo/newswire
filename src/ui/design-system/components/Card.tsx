import type {
  ComponentChildren,
  HTMLAttributes,
  KeyboardEventHandler,
  TargetedMouseEvent,
} from 'preact';

export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role'> {
  clickable?: boolean;
  padded?: boolean;
  as?: 'div' | 'article' | 'section';
  children?: ComponentChildren;
}

export function Card({
  clickable = false,
  padded = true,
  as = 'div',
  class: className,
  onClick,
  onKeyDown,
  tabIndex,
  children,
  ...rest
}: CardProps) {
  const isInteractive = clickable || Boolean(onClick);
  const classes = [
    'nw-card',
    isInteractive ? 'nw-card--clickable' : '',
    padded ? '' : 'nw-card--padded-none',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (onKeyDown) {
      onKeyDown(event);
    }
    if (isInteractive && onClick && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      onClick(event as unknown as TargetedMouseEvent<HTMLDivElement>);
    }
  };

  if (as === 'article') {
    return (
      <article
        class={classes}
        tabIndex={isInteractive ? (tabIndex ?? 0) : tabIndex}
        onClick={onClick as HTMLAttributes<HTMLElement>['onClick']}
        onKeyDown={
          (isInteractive ? handleKeyDown : onKeyDown) as HTMLAttributes<HTMLElement>['onKeyDown']
        }
        {...(rest as Omit<HTMLAttributes<HTMLElement>, 'role'>)}
      >
        {children}
      </article>
    );
  }

  if (as === 'section') {
    return (
      <section
        class={classes}
        tabIndex={isInteractive ? (tabIndex ?? 0) : tabIndex}
        onClick={onClick as HTMLAttributes<HTMLElement>['onClick']}
        onKeyDown={
          (isInteractive ? handleKeyDown : onKeyDown) as HTMLAttributes<HTMLElement>['onKeyDown']
        }
        {...(rest as Omit<HTMLAttributes<HTMLElement>, 'role'>)}
      >
        {children}
      </section>
    );
  }

  return (
    <div
      class={classes}
      role={isInteractive ? 'button' : undefined}
      tabIndex={isInteractive ? (tabIndex ?? 0) : tabIndex}
      onClick={onClick}
      onKeyDown={isInteractive ? handleKeyDown : onKeyDown}
      {...rest}
    >
      {children}
    </div>
  );
}
