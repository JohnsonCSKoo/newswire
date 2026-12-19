import { useId } from 'preact/hooks';
import type { GenericEventHandler } from 'preact';
import { ChevronDownIcon } from './Icons';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  label?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  hint?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  class?: string;
}

export function Select<T extends string = string>({
  label,
  value,
  options,
  onChange,
  hint,
  disabled = false,
  id,
  'aria-label': ariaLabel,
  class: className,
}: SelectProps<T>) {
  const autoId = useId();
  const selectId = id ?? `nw-select-${autoId}`;
  const hintId = `${selectId}-hint`;

  const handleChange: GenericEventHandler<HTMLSelectElement> = (event) => {
    onChange(event.currentTarget.value as T);
  };

  return (
    <div class={['nw-select', className].filter(Boolean).join(' ')}>
      {label ? (
        <label class="nw-select-label" for={selectId}>
          {label}
        </label>
      ) : null}
      <div class="nw-select-wrap">
        <select
          id={selectId}
          class="nw-select-control"
          value={value}
          disabled={disabled}
          aria-label={!label ? ariaLabel : undefined}
          aria-describedby={hint ? hintId : undefined}
          onChange={handleChange}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))}
        </select>
        <span class="nw-select-chevron" aria-hidden="true">
          <ChevronDownIcon size={14} />
        </span>
      </div>
      {hint ? (
        <span id={hintId} class="nw-select-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
