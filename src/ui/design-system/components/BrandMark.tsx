export interface BrandProps {
  href?: string;
  suffix?: string;
  class?: string;
  onClick?: (event: MouseEvent) => void;
}

/** Unified NEWSWIRE typographic wordmark shared across Topbar, Options, and Classic bar. */
export function Brand({ href, suffix, class: className, onClick }: BrandProps) {
  const classes = ['nw-brand', className].filter(Boolean).join(' ');
  const content = (
    <>
      <span class="nw-brand__name">Newswire</span>
      {suffix ? <span class="nw-brand__suffix">{suffix}</span> : null}
    </>
  );

  if (href) {
    return (
      <a class={classes} href={href} onClick={onClick}>
        {content}
      </a>
    );
  }

  return <div class={classes}>{content}</div>;
}
