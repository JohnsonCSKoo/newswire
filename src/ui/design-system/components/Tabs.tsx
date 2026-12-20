import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';
import { useId, useRef } from 'preact/hooks';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon?: ComponentChildren;
  disabled?: boolean;
  panel?: ComponentChildren;
}

export interface TabsProps<T extends string = string> {
  items: readonly TabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  class?: string;
}

export function Tabs<T extends string = string>({
  items,
  activeId,
  onChange,
  ariaLabel,
  class: className,
}: TabsProps<T>) {
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const enabledIndices = items
    .map((item, index) => (item.disabled ? -1 : index))
    .filter((index) => index >= 0);

  const focusTab = (index: number) => {
    const item = items[index];
    if (!item || item.disabled) return;
    onChange(item.id);
    tabRefs.current[index]?.focus();
  };

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (enabledIndices.length === 0) return;
    const pos = enabledIndices.indexOf(currentIndex);
    if (pos < 0) return;

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      const nextIndex = enabledIndices[(pos + 1) % enabledIndices.length]!;
      focusTab(nextIndex);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      const prevIndex = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]!;
      focusTab(prevIndex);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusTab(enabledIndices[0]!);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusTab(enabledIndices[enabledIndices.length - 1]!);
    }
  };

  const activeItem = items.find((item) => item.id === activeId);

  return (
    <div class={['nw-tabs', className].filter(Boolean).join(' ')}>
      <div role="tablist" aria-label={ariaLabel} class="nw-tab-list">
        {items.map((item, index) => {
          const selected = item.id === activeId;
          const tabId = `nw-tab-${baseId}-${item.id}`;
          const panelId = `nw-panel-${baseId}-${item.id}`;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              id={tabId}
              type="button"
              role="tab"
              aria-selected={selected ? 'true' : 'false'}
              aria-controls={item.panel !== undefined ? panelId : undefined}
              tabIndex={selected ? 0 : -1}
              disabled={item.disabled}
              class="nw-tab"
              onClick={() => onChange(item.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {item.icon}
              <span>{item.label}</span>
              {typeof item.count === 'number' ? <span class="nw-num">({item.count})</span> : null}
            </button>
          );
        })}
      </div>
      {activeItem?.panel !== undefined ? (
        <div
          id={`nw-panel-${baseId}-${activeItem.id}`}
          role="tabpanel"
          aria-labelledby={`nw-tab-${baseId}-${activeItem.id}`}
          class="nw-tab-panel"
        >
          {activeItem.panel}
        </div>
      ) : null}
    </div>
  );
}
