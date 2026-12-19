import { useId } from 'preact/hooks';
import type { GenericEventHandler } from 'preact';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  hint?: string;
  disabled?: boolean;
  id?: string;
  class?: string;
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  formatValue,
  hint,
  disabled = false,
  id,
  class: className,
}: SliderProps) {
  const autoId = useId();
  const inputId = id ?? `nw-slider-${autoId}`;
  const hintId = `${inputId}-hint`;
  const formatted = formatValue ? formatValue(value) : String(value);

  const handleInput: GenericEventHandler<HTMLInputElement> = (event) => {
    const next = Number(event.currentTarget.value);
    if (!Number.isNaN(next)) {
      onChange(next);
    }
  };

  return (
    <div class={['nw-slider', className].filter(Boolean).join(' ')}>
      <div class="nw-slider-header">
        <label class="nw-slider-label" for={inputId}>
          {label}
        </label>
        <output class="nw-slider-value" for={inputId}>
          {formatted}
        </output>
      </div>
      <input
        id={inputId}
        type="range"
        class="nw-slider-input"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        aria-valuetext={formatted}
        onInput={handleInput}
      />
      {hint ? (
        <span id={hintId} class="nw-slider-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}
