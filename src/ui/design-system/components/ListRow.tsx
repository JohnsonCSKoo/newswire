import type { ComponentChildren, HTMLAttributes } from 'preact';
import type { Density } from '../../../core/types';

export interface ListRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'role'> {
  density?: Density;
  interactive?: boolean;
  selected?: boolean;
  leading?: ComponentChildren;
  trailing?: ComponentChildren;
  as?: 'div' | 'li' | 'article';
  children?: ComponentChildren;
}

export function ListRow({
  density,
  interactive = false,
  selected = false,
  leading,
  trailing,
  as = 'div',
  class: className,
  onClick,
  children,
  ...rest
}: ListRowProps) {
  const isInteractive = interactive || Boolean(onClick);
  const classes = [
    'nw-list-row',
    density ? `nw-list-row--${density}` : '',
    isInteractive ? 'nw-list-row--interactive' : '',
    selected ? 'nw-list-row--selected' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const inner = (
    <>
      {leading ? <div class="nw-list-row-leading">{leading}</div> : null}
      <div class="nw-list-row-content">{children}</div>
      {trailing ? <div class="nw-list-row-trailing">{trailing}</div> : null}
    </>
  );

  if (as === 'li') {
    return (
      <li
        class={classes}
        data-density={density}
        aria-selected={selected ? 'true' : undefined}
        onClick={onClick as HTMLAttributes<HTMLLIElement>['onClick']}
        {...(rest as Omit<HTMLAttributes<HTMLLIElement>, 'role'>)}
      >
        {inner}
      </li>
    );
  }

  if (as === 'article') {
    return (
      <article
        class={classes}
        data-density={density}
        onClick={onClick as HTMLAttributes<HTMLElement>['onClick']}
        {...(rest as Omit<HTMLAttributes<HTMLElement>, 'role'>)}
      >
        {inner}
      </article>
    );
  }

  return (
    <div
      class={classes}
      data-density={density}
      aria-selected={selected ? 'true' : undefined}
      onClick={onClick}
      {...rest}
    >
      {inner}
    </div>
  );
}
