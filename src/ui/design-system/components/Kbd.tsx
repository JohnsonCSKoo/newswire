import type { HTMLAttributes } from 'preact';

export interface KbdProps extends HTMLAttributes<HTMLElement> {
  /** Single key ("Esc") or chord ("Ctrl+K" / "g t"). */
  keys: string | string[];
}

export function Kbd({ keys, class: className, ...rest }: KbdProps) {
  const parts = Array.isArray(keys) ? keys : keys.trim().split(/\s+/).filter(Boolean);

  if (parts.length <= 1) {
    return (
      <kbd class={['nw-kbd', className].filter(Boolean).join(' ')} {...rest}>
        {parts[0] ?? ''}
      </kbd>
    );
  }

  return (
    <span class={['nw-kbd-group', className].filter(Boolean).join(' ')} {...rest}>
      {parts.map((part, idx) => (
        <kbd key={`${part}-${idx}`} class="nw-kbd">
          {part}
        </kbd>
      ))}
    </span>
  );
}
