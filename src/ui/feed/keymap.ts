import { useEffect, useRef } from 'preact/hooks';
import type { CommandId, KeyChord } from '@core/types';
import type { CommandItem } from '@ui/design-system';

/** Default keymap for feed, thread, and global navigation commands. */
export const DEFAULT_KEYMAP: Readonly<Record<CommandId, readonly KeyChord[]>> = {
  'feed.next': ['j'],
  'feed.prev': ['k'],
  'feed.open': ['Enter'],
  'feed.openArticle': ['o'],
  'feed.toggleInline': ['x'],
  'feed.save': ['s'],
  'feed.refresh': ['r'],
  'feed.openComments': ['c'],
  'search.focus': ['/'],
  'help.open': ['?'],
  'palette.open': ['Mod+k'],
  'thread.prevRoot': ['['],
  'thread.nextRoot': [']'],
  'thread.parent': ['p'],
  'thread.nextNew': ['n'],
  'nav.top': ['g t'],
  'nav.new': ['g n'],
  'nav.best': ['g b'],
  'nav.ask': ['g a'],
  'nav.show': ['g s'],
  'nav.jobs': ['g j'],
  'nav.saved': ['g v'],
  'nav.offline': ['g o'],
};

interface ParsedSingleKey {
  key: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  mod: boolean;
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'escape',
  return: 'enter',
  space: ' ',
  spacebar: ' ',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
};

function normalizeKeyName(raw: string): string {
  const lower = raw.toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
}

function parseSingleKey(token: string): ParsedSingleKey {
  const parts = token.split('+').filter(Boolean);
  let ctrl = false;
  let meta = false;
  let alt = false;
  let shift = false;
  let mod = false;
  let keyPart = '';

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const lower = part.toLowerCase();
    if (i < parts.length - 1) {
      if (lower === 'ctrl' || lower === 'control') {
        ctrl = true;
        continue;
      }
      if (lower === 'meta' || lower === 'cmd' || lower === 'command') {
        meta = true;
        continue;
      }
      if (lower === 'mod' || lower === 'cmdorctrl') {
        mod = true;
        continue;
      }
      if (lower === 'alt' || lower === 'option') {
        alt = true;
        continue;
      }
      if (lower === 'shift') {
        shift = true;
        continue;
      }
    }
    keyPart = part;
  }

  return {
    key: normalizeKeyName(keyPart),
    ctrl,
    meta,
    alt,
    shift,
    mod,
  };
}

/**
 * Returns true if the event target (or its composed shadow path) is an editable element
 * where single-character shortcuts should be ignored.
 */
export function isEditableTarget(event: KeyboardEvent): boolean {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path) {
    if (!node || typeof node !== 'object') continue;
    const el = node as Partial<HTMLElement>;
    const tag = el.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (el.isContentEditable) {
      return true;
    }
    if (typeof el.getAttribute === 'function') {
      const ce = el.getAttribute('contenteditable');
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') {
        return true;
      }
    }
  }
  return false;
}

/**
 * Matches a single KeyboardEvent against a single-step KeyChord (e.g. "j", "Enter", "Mod+k", "Shift+?").
 * For multi-key sequences like "g t", use `useKeyboardShortcuts` (or pass one step at a time).
 */
export function matchesBinding(event: KeyboardEvent, chord: KeyChord): boolean {
  const trimmed = chord.trim();
  if (!trimmed || trimmed.includes(' ')) return false;
  const parsed = parseSingleKey(trimmed);
  if (!parsed.key) return false;

  const eventKey = normalizeKeyName(event.key);
  if (eventKey !== parsed.key) return false;

  if (parsed.mod) {
    if (!(event.ctrlKey || event.metaKey)) return false;
  } else {
    if (event.ctrlKey !== parsed.ctrl) return false;
    if (event.metaKey !== parsed.meta) return false;
  }

  if (event.altKey !== parsed.alt) return false;

  // For shifted punctuation like "?" or "!", browsers report shiftKey=true even when chord is just "?"
  const isPunctuation = parsed.key.length === 1 && !/[a-z0-9]/.test(parsed.key);
  if (!isPunctuation && event.shiftKey !== parsed.shift) {
    return false;
  }

  return true;
}

export interface KeyboardShortcutsOptions {
  /** Custom user keymap overrides (`[]` unbinds a command). */
  keymap?: Readonly<Record<CommandId, readonly KeyChord[]>>;
  /** Disable all shortcuts when false. Default true. */
  enabled?: boolean;
  /** Timeout in ms between keys of a multi-key sequence (e.g. `g t`). Default 800. */
  chordTimeoutMs?: number;
  /** Event target to attach listener to. Defaults to `document`. */
  target?: EventTarget | null;
}

export type ShortcutHandlers = Partial<Record<CommandId, (event: KeyboardEvent) => void>>;

/**
 * Resolves the effective bindings for a command id by merging overrides over DEFAULT_KEYMAP.
 */
export function resolveCommandBindings(
  commandId: CommandId,
  overrides?: Readonly<Record<CommandId, readonly KeyChord[]>>,
): readonly KeyChord[] {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, commandId)) {
    return overrides[commandId] ?? [];
  }
  return DEFAULT_KEYMAP[commandId] ?? [];
}

/**
 * Attaches remappable keyboard shortcut handlers supporting single keys, modifier chords
 * (`Mod+k`, `Cmd/Ctrl+K`), and multi-key sequences (`g t`, `g n`).
 * Ignores events originating from inputs, textareas, selects, and contenteditable elements
 * (except modifier chords like `Mod+k`).
 */
export function useKeyboardShortcuts(
  handlers: ShortcutHandlers,
  options: KeyboardShortcutsOptions = {},
): void {
  const { keymap, enabled = true, chordTimeoutMs = 800, target } = options;
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  const keymapRef = useRef(keymap);
  keymapRef.current = keymap;

  useEffect(() => {
    if (!enabled) return;
    const listenTarget = target ?? (typeof document !== 'undefined' ? document : null);
    if (!listenTarget) return;

    let pendingPrefix: string | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const clearPending = () => {
      pendingPrefix = null;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    };

    const onKeyDown = (rawEvent: Event) => {
      const event = rawEvent as KeyboardEvent;
      if (event.defaultPrevented) return;

      // Ignore pure modifier presses
      if (
        event.key === 'Shift' ||
        event.key === 'Control' ||
        event.key === 'Alt' ||
        event.key === 'Meta'
      ) {
        return;
      }

      const editable = isEditableTarget(event);
      const currentHandlers = handlersRef.current;
      const currentKeymap = keymapRef.current;

      // Collect active (commandId, chords) pairs
      const entries: Array<{
        id: CommandId;
        chords: readonly KeyChord[];
        fn: (e: KeyboardEvent) => void;
      }> = [];
      for (const [id, fn] of Object.entries(currentHandlers)) {
        if (!fn) continue;
        const chords = resolveCommandBindings(id, currentKeymap);
        if (chords.length > 0) {
          entries.push({ id, chords, fn });
        }
      }

      // 1. If we have a pending sequence prefix (e.g. "g"), try completing two-key sequences first
      if (pendingPrefix !== null && !editable) {
        for (const entry of entries) {
          for (const chord of entry.chords) {
            const steps = chord.trim().split(/\s+/);
            if (
              steps.length === 2 &&
              steps[0] === pendingPrefix &&
              matchesBinding(event, steps[1]!)
            ) {
              clearPending();
              event.preventDefault();
              entry.fn(event);
              return;
            }
          }
        }
        clearPending();
      }

      // 2. Check if this key starts any multi-key sequence
      if (!editable) {
        for (const entry of entries) {
          for (const chord of entry.chords) {
            const steps = chord.trim().split(/\s+/);
            if (steps.length === 2 && matchesBinding(event, steps[0]!)) {
              pendingPrefix = steps[0]!;
              if (timerId !== null) clearTimeout(timerId);
              timerId = setTimeout(clearPending, chordTimeoutMs);
              event.preventDefault();
              return;
            }
          }
        }
      }

      // 3. Check single-step chords
      for (const entry of entries) {
        for (const chord of entry.chords) {
          const trimmed = chord.trim();
          if (trimmed.includes(' ')) continue;
          const hasModifier = /\b(mod|ctrl|control|meta|cmd|command|alt)\+/i.test(trimmed);
          if (editable && !hasModifier) continue;

          if (matchesBinding(event, trimmed)) {
            event.preventDefault();
            entry.fn(event);
            return;
          }
        }
      }
    };

    listenTarget.addEventListener('keydown', onKeyDown);
    return () => {
      clearPending();
      listenTarget.removeEventListener('keydown', onKeyDown);
    };
  }, [enabled, chordTimeoutMs, target]);
}

export interface DefaultCommandCallbacks {
  onNavigateFeed?: (
    feed: 'top' | 'new' | 'best' | 'ask' | 'show' | 'jobs' | 'saved' | 'offline',
  ) => void;
  onSwitchPreset?: (presetId: string) => void;
  presets?: readonly { id: string; name: string }[];
  onToggleDarkMode?: () => void;
  onRefresh?: () => void;
  onToggleInline?: () => void;
  onBulkCache?: () => void;
  onOpenSettings?: () => void;
  onFocusSearch?: () => void;
}

/**
 * Builds the default CommandPalette command list wired to the user's effective keymap.
 */
export function buildDefaultCommands(
  callbacks: DefaultCommandCallbacks,
  keymap?: Readonly<Record<CommandId, readonly KeyChord[]>>,
): CommandItem[] {
  const items: CommandItem[] = [];
  const hintFor = (id: CommandId): string | undefined => resolveCommandBindings(id, keymap)[0];

  if (callbacks.onNavigateFeed) {
    const nav = callbacks.onNavigateFeed;
    const navItems: Array<{
      id: CommandId;
      label: string;
      feed: 'top' | 'new' | 'best' | 'ask' | 'show' | 'jobs' | 'saved' | 'offline';
    }> = [
      { id: 'nav.top', label: 'Go to Top', feed: 'top' },
      { id: 'nav.new', label: 'Go to New', feed: 'new' },
      { id: 'nav.best', label: 'Go to Best', feed: 'best' },
      { id: 'nav.ask', label: 'Go to Ask HN', feed: 'ask' },
      { id: 'nav.show', label: 'Go to Show HN', feed: 'show' },
      { id: 'nav.jobs', label: 'Go to Jobs', feed: 'jobs' },
      { id: 'nav.saved', label: 'Go to Saved', feed: 'saved' },
      { id: 'nav.offline', label: 'Go to Offline cache', feed: 'offline' },
    ];
    for (const item of navItems) {
      items.push({
        id: item.id,
        label: item.label,
        group: 'Navigation',
        shortcut: hintFor(item.id),
        onSelect: () => nav(item.feed),
      });
    }
  }

  if (callbacks.onSwitchPreset && callbacks.presets) {
    for (const preset of callbacks.presets) {
      items.push({
        id: `preset.${preset.id}`,
        label: `Switch preset: ${preset.name}`,
        group: 'Presets & layout',
        keywords: ['theme', 'preset', preset.id],
        onSelect: () => callbacks.onSwitchPreset?.(preset.id),
      });
    }
  }

  if (callbacks.onToggleDarkMode) {
    items.push({
      id: 'theme.toggle',
      label: 'Toggle dark mode',
      group: 'Presets & layout',
      shortcut: 'Alt+D',
      onSelect: callbacks.onToggleDarkMode,
    });
  }

  if (callbacks.onToggleInline) {
    items.push({
      id: 'feed.toggleInline',
      label: 'Expand article inline',
      group: 'Current page',
      shortcut: hintFor('feed.toggleInline'),
      onSelect: callbacks.onToggleInline,
    });
  }

  if (callbacks.onRefresh) {
    items.push({
      id: 'feed.refresh',
      label: 'Refresh feed',
      group: 'Current page',
      shortcut: hintFor('feed.refresh'),
      onSelect: callbacks.onRefresh,
    });
  }

  if (callbacks.onFocusSearch) {
    items.push({
      id: 'search.focus',
      label: 'Filter feed',
      group: 'Current page',
      shortcut: hintFor('search.focus'),
      onSelect: callbacks.onFocusSearch,
    });
  }

  if (callbacks.onBulkCache) {
    items.push({
      id: 'offline.cacheFeed',
      label: 'Cache front page',
      group: 'Offline & AI',
      onSelect: callbacks.onBulkCache,
    });
  }

  if (callbacks.onOpenSettings) {
    items.push({
      id: 'settings.open',
      label: 'Open settings',
      group: 'Current page',
      shortcut: ',',
      onSelect: callbacks.onOpenSettings,
    });
  }

  return items;
}
