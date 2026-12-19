import { useId } from 'preact/hooks';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  hint?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  class?: string;
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled = false,
  id,
  'aria-label': ariaLabel,
  class: className,
}: ToggleProps) {
  const autoId = useId();
  const controlId = id ?? `nw-toggle-${autoId}`;
  const labelId = `${controlId}-label`;
  const hintId = `${controlId}-hint`;

  const toggle = () => {
    if (disabled) return;
    onChange(!checked);
  };

  return (
    <div
      class={['nw-toggle', disabled ? 'nw-toggle--disabled' : '', className]
        .filter(Boolean)
        .join(' ')}
    >
      {label || hint ? (
        <div class="nw-toggle-text" onClick={toggle}>
          {label ? (
            <span id={labelId} class="nw-toggle-label">
              {label}
            </span>
          ) : null}
          {hint ? (
            <span id={hintId} class="nw-toggle-hint">
              {hint}
            </span>
          ) : null}
        </div>
      ) : null}
      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked ? 'true' : 'false'}
        aria-label={!label ? ariaLabel : undefined}
        aria-labelledby={label ? labelId : undefined}
        aria-describedby={hint ? hintId : undefined}
        disabled={disabled}
        class="nw-toggle-btn"
        onClick={toggle}
      >
        <span class="nw-toggle-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}
