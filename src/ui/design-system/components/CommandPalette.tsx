import type { KeyboardEventHandler } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { COPY } from '../copy';
import { SearchIcon } from './Icons';
import { Kbd } from './Kbd';

export interface CommandItem {
  id: string;
  label: string;
  group: string;
  hint?: string;
  shortcut?: string | string[];
  keywords?: string[];
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: readonly CommandItem[];
  placeholder?: string;
  /** Optional global Cmd/Ctrl+K shortcut to open/toggle the palette. */
  onToggleShortcut?: () => void;
  class?: string;
}

function scoreCommand(cmd: CommandItem, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const haystack = [cmd.label, cmd.group, cmd.hint ?? '', ...(cmd.keywords ?? [])]
    .join(' ')
    .toLowerCase();

  // Exact prefix on label ranks highest
  if (cmd.label.toLowerCase().startsWith(q)) return 100;
  // Substring match
  if (haystack.includes(q)) return 60;

  // Ordered fuzzy character match
  let qi = 0;
  for (let i = 0; i < haystack.length && qi < q.length; i++) {
    if (haystack[i] === q[qi]) qi++;
  }
  return qi === q.length ? 20 : 0;
}

export function CommandPalette({
  open,
  onClose,
  commands,
  placeholder = COPY.palette.placeholder,
  onToggleShortcut,
  class: className,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!onToggleShortcut) return;
    const handleGlobalKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onToggleShortcut();
      }
    };
    document.addEventListener('keydown', handleGlobalKey);
    return () => document.removeEventListener('keydown', handleGlobalKey);
  }, [onToggleShortcut]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    inputRef.current?.focus();
  }, [open]);

  const filtered = useMemo(() => {
    if (!query.trim()) return [...commands];
    return commands
      .map((cmd) => ({ cmd, score: scoreCommand(cmd, query) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.cmd);
  }, [commands, query]);

  const grouped = useMemo(() => {
    const groups = new Map<string, CommandItem[]>();
    for (const cmd of filtered) {
      const list = groups.get(cmd.group);
      if (list) {
        list.push(cmd);
      } else {
        groups.set(cmd.group, [cmd]);
      }
    }
    return Array.from(groups.entries());
  }, [filtered]);

  const flatOrder = useMemo(() => grouped.flatMap(([, items]) => items), [grouped]);

  useEffect(() => {
    setActiveIndex((prev) => {
      if (flatOrder.length === 0) return 0;
      return Math.min(prev, flatOrder.length - 1);
    });
  }, [flatOrder.length]);

  const runCommand = (cmd: CommandItem | undefined) => {
    if (!cmd) return;
    onClose();
    cmd.onSelect();
  };

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (flatOrder.length > 0) {
        setActiveIndex((prev) => (prev + 1) % flatOrder.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (flatOrder.length > 0) {
        setActiveIndex((prev) => (prev - 1 + flatOrder.length) % flatOrder.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runCommand(flatOrder[activeIndex]);
    }
  };

  if (!open) return null;

  let runningIndex = 0;

  return (
    <div
      class="nw-palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={COPY.nav.openCommandPalette}
        class={['nw-palette', className].filter(Boolean).join(' ')}
        onKeyDown={handleKeyDown}
      >
        <div class="nw-palette-search">
          <SearchIcon size={16} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="nw-palette-listbox"
            aria-activedescendant={
              flatOrder[activeIndex] ? `nw-cmd-${flatOrder[activeIndex]!.id}` : undefined
            }
            class="nw-palette-input"
            placeholder={placeholder}
            value={query}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              setActiveIndex(0);
            }}
          />
          <Kbd keys="Esc" />
        </div>

        <div id="nw-palette-listbox" role="listbox" class="nw-palette-list">
          {flatOrder.length === 0 ? (
            <div class="nw-palette-empty">{COPY.palette.noMatches(query)}</div>
          ) : (
            grouped.map(([groupName, items]) => (
              <div key={groupName} role="group" aria-label={groupName}>
                <div class="nw-palette-group-label">{groupName}</div>
                {items.map((cmd) => {
                  const idx = runningIndex++;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={cmd.id}
                      id={`nw-cmd-${cmd.id}`}
                      type="button"
                      role="option"
                      aria-selected={isActive ? 'true' : 'false'}
                      class={['nw-palette-item', isActive ? 'nw-palette-item--active' : '']
                        .filter(Boolean)
                        .join(' ')}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => runCommand(cmd)}
                    >
                      <span class="nw-palette-item-main">
                        <span>{cmd.label}</span>
                        {cmd.hint ? <span class="nw-palette-item-hint">{cmd.hint}</span> : null}
                      </span>
                      {cmd.shortcut ? <Kbd keys={cmd.shortcut} /> : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div class="nw-palette-footer" aria-hidden="true">
          <span>
            <Kbd keys="↑↓" /> {COPY.palette.navigateHint}
          </span>
          <span>
            <Kbd keys="↵" /> {COPY.palette.runHint}
          </span>
          <span>
            <Kbd keys="Esc" /> {COPY.palette.closeHint}
          </span>
        </div>
      </div>
    </div>
  );
}
