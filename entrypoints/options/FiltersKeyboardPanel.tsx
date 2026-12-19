/**
 * Filters & Lists panel and Keyboard Shortcuts remapper panel.
 */

import { DEFAULT_KEYMAP, resolveSettings } from '@core/settings';
import type {
  CommandId,
  FilterAction,
  FilterMatchMode,
  FilterRule,
  FilterTarget,
  KeyChord,
  SavedList,
  Settings,
  SettingsGroupId,
  UserNote,
} from '@core/types';
import { Button, Card, EmptyState, Kbd, Select, Tag, Toggle, pushToast } from '@ui/design-system';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { OptionsBridge } from './storage-bridge';

// ---------------------------------------------------------------------------
// Filters & Lists Panel
// ---------------------------------------------------------------------------

export interface FiltersListsPanelProps {
  bridge: OptionsBridge;
}

export function FiltersListsPanel({ bridge }: FiltersListsPanelProps) {
  const [filters, setFilters] = useState<FilterRule[]>([]);
  const [lists, setLists] = useState<SavedList[]>([]);
  const [notes, setNotes] = useState<UserNote[]>([]);

  const [target, setTarget] = useState<FilterTarget>('domain');
  const [mode, setMode] = useState<FilterMatchMode>('contains');
  const [action, setAction] = useState<FilterAction>('collapse');
  const [pattern, setPattern] = useState('');

  const refresh = useCallback(async () => {
    const [f, l, n] = await Promise.all([
      bridge.listFilters(),
      bridge.listSavedLists(),
      bridge.listUserNotes(),
    ]);
    setFilters(f);
    setLists(l);
    setNotes(n);
  }, [bridge]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleAddRule = async (e: Event) => {
    e.preventDefault();
    const trimmed = pattern.trim();
    if (!trimmed) return;
    const rule: FilterRule = {
      id: `rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      enabled: true,
      target,
      mode,
      pattern: trimmed,
      action,
      createdAt: Date.now(),
    };
    await bridge.saveFilter(rule);
    setPattern('');
    pushToast({ message: `Added filter rule for "${trimmed}"`, tone: 'success' });
    await refresh();
  };

  const handleToggleRule = async (rule: FilterRule, enabled: boolean) => {
    await bridge.saveFilter({ ...rule, enabled });
    await refresh();
  };

  const handleDeleteRule = async (id: string) => {
    await bridge.deleteFilter(id);
    pushToast({ message: 'Deleted filter rule' });
    await refresh();
  };

  const handleDeleteList = async (id: string) => {
    await bridge.deleteSavedList(id);
    pushToast({ message: 'Deleted saved list' });
    await refresh();
  };

  const handleDeleteNote = async (user: string) => {
    await bridge.deleteUserNote(user);
    pushToast({ message: `Removed note for ${user}` });
    await refresh();
  };

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">Filters &amp; lists</h1>
          <p class="nw-opt-subtitle">
            Collapse, dim or highlight stories and comments. Collapsed items can still be opened.
          </p>
        </div>
      </div>

      <Card as="section" aria-label="Add filter rule">
        <form class="nw-opt-filter-form" onSubmit={(e) => void handleAddRule(e)}>
          <Select
            label="Target"
            value={target}
            options={[
              { value: 'domain', label: 'Domain' },
              { value: 'title', label: 'Title / keyword' },
              { value: 'user', label: 'User' },
              { value: 'url', label: 'URL' },
              { value: 'text', label: 'Comment text' },
              { value: 'any', label: 'Any field' },
            ]}
            onChange={(v) => setTarget(v as FilterTarget)}
          />
          <Select
            label="Match"
            value={mode}
            options={[
              { value: 'contains', label: 'Contains' },
              { value: 'exact', label: 'Exact' },
              { value: 'glob', label: 'Glob' },
              { value: 'regex', label: 'Regex' },
            ]}
            onChange={(v) => setMode(v as FilterMatchMode)}
          />
          <Select
            label="Action"
            value={action}
            options={[
              { value: 'collapse', label: 'Collapse' },
              { value: 'dim', label: 'Dim' },
              { value: 'hide', label: 'Hide' },
              { value: 'highlight', label: 'Highlight' },
              { value: 'tag', label: 'Tag' },
            ]}
            onChange={(v) => setAction(v as FilterAction)}
          />
          <div class="nw-opt-filter-pattern">
            <label class="nw-select-label" for="nw-filter-pattern">
              Pattern
            </label>
            <input
              id="nw-filter-pattern"
              type="text"
              class="nw-input"
              placeholder="e.g. medium.com or crypto"
              value={pattern}
              onInput={(e) => setPattern(e.currentTarget.value)}
            />
          </div>
          <Button type="submit" variant="primary" size="sm">
            Add rule
          </Button>
        </form>
      </Card>

      <section class="nw-setting-group" aria-label="Filter rules">
        <div class="nw-setting-group__head">Filter rules ({filters.length})</div>
        {filters.length === 0 ? (
          <div class="nw-opt-pad">
            <EmptyState
              heading="No filter rules"
              body="Add a keyword, domain, or user rule above to collapse or highlight matching items."
            />
          </div>
        ) : (
          filters.map((rule) => (
            <div key={rule.id} class="nw-setting-row">
              <div class="nw-setting-info">
                <span class="nw-setting-label">
                  <code>
                    {rule.target}:{rule.pattern}
                  </code>{' '}
                  <Tag>{rule.mode}</Tag> <Tag tone="accent">{rule.action}</Tag>
                </span>
                {rule.name ? <span class="nw-setting-hint">{rule.name}</span> : null}
              </div>
              <div class="nw-opt-perm-actions">
                <Toggle
                  checked={rule.enabled}
                  aria-label={`Toggle rule ${rule.pattern}`}
                  onChange={(v) => void handleToggleRule(rule, v)}
                />
                <Button size="sm" variant="danger" onClick={() => void handleDeleteRule(rule.id)}>
                  Delete
                </Button>
              </div>
            </div>
          ))
        )}
      </section>

      <section class="nw-setting-group" aria-label="Saved lists">
        <div class="nw-setting-group__head">Saved lists ({lists.length})</div>
        {lists.length === 0 ? (
          <div class="nw-opt-pad">
            <EmptyState
              heading="No saved lists"
              body="Stories you group into custom reading lists will appear here."
            />
          </div>
        ) : (
          lists.map((list) => (
            <div key={list.id} class="nw-setting-row">
              <div class="nw-setting-info">
                <span class="nw-setting-label">{list.name}</span>
                <span class="nw-setting-hint">{list.storyIds.length} stories</span>
              </div>
              <Button size="sm" variant="danger" onClick={() => void handleDeleteList(list.id)}>
                Delete
              </Button>
            </div>
          ))
        )}
      </section>

      <section class="nw-setting-group" aria-label="User notes">
        <div class="nw-setting-group__head">User notes ({notes.length})</div>
        {notes.length === 0 ? (
          <div class="nw-opt-pad">
            <EmptyState
              heading="No user notes"
              body="Local tags and notes you attach to HN usernames will appear here."
            />
          </div>
        ) : (
          notes.map((n) => (
            <div key={n.user} class="nw-setting-row">
              <div class="nw-setting-info">
                <span class="nw-setting-label">
                  {n.user}{' '}
                  {(n.tags ?? []).map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
                </span>
                {n.note ? <span class="nw-setting-hint">{n.note}</span> : null}
              </div>
              <Button size="sm" variant="danger" onClick={() => void handleDeleteNote(n.user)}>
                Delete
              </Button>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Keyboard Shortcuts Remapper Panel
// ---------------------------------------------------------------------------

export interface KeyboardPanelProps {
  settings: Settings;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
}

const COMMAND_LABELS: Record<string, string> = {
  'nav.next': 'Next story / comment',
  'nav.prev': 'Previous story / comment',
  'nav.nextRoot': 'Next root comment',
  'nav.prevRoot': 'Previous root comment',
  'nav.nextNew': 'Next new comment',
  'nav.prevNew': 'Previous new comment',
  'nav.top': 'Jump to top',
  'nav.bottom': 'Jump to bottom',
  'item.open': 'Open selected item',
  'item.openArticle': 'Open linked article',
  'item.openComments': 'Open comments thread',
  'item.toggleCollapse': 'Collapse / expand branch',
  'item.upvote': 'Upvote item',
  'item.save': 'Save story',
  'item.toggleRead': 'Toggle read state',
  'view.toggleSplit': 'Toggle split view',
  'view.toggleReader': 'Toggle reader view',
  'view.commandPalette': 'Open command palette',
  'view.search': 'Focus search',
  'view.help': 'Show keyboard help',
};

function eventToChord(e: KeyboardEvent): KeyChord | null {
  const key = e.key;
  if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') {
    return null;
  }
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  const lower = key.length === 1 ? key.toLowerCase() : key.toLowerCase();
  if (e.shiftKey && key.length === 1 && /[a-z]/i.test(key)) {
    parts.push('shift');
  }
  const normalized =
    lower === ' ' ? 'space' : lower === 'arrowdown' ? 'down' : lower === 'arrowup' ? 'up' : lower;
  parts.push(normalized);
  return parts.join('+');
}

export function KeyboardPanel({ settings, onUpdateField }: KeyboardPanelProps) {
  const effective = useMemo(() => resolveSettings(settings), [settings]);
  const kb = effective.keyboard;
  const [recordingCommand, setRecordingCommand] = useState<CommandId | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);

  const commands = useMemo(() => {
    const keys = new Set<string>([...Object.keys(DEFAULT_KEYMAP), ...Object.keys(kb.keymap)]);
    return [...keys];
  }, [kb.keymap]);

  const applyBinding = useCallback(
    (cmd: CommandId, chords: KeyChord[]) => {
      const nextOverrides: Record<CommandId, KeyChord[]> = {
        ...(settings.overrides.keyboard?.keymap ?? {}),
        [cmd]: chords,
      };
      onUpdateField('keyboard', 'keymap', nextOverrides);
    },
    [onUpdateField, settings.overrides.keyboard?.keymap],
  );

  useEffect(() => {
    if (!recordingCommand) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingCommand(null);
        setConflictMsg(null);
        return;
      }
      const chord = eventToChord(e);
      if (!chord) return;

      // Conflict check against other commands
      const conflicting = commands.find(
        (other) => other !== recordingCommand && (kb.keymap[other] ?? []).includes(chord),
      );
      if (conflicting) {
        setConflictMsg(
          `Key "${chord}" is already bound to "${COMMAND_LABELS[conflicting] ?? conflicting}".`,
        );
      } else {
        setConflictMsg(null);
      }

      applyBinding(recordingCommand, [chord]);
      setRecordingCommand(null);
      pushToast({
        message: `Bound "${COMMAND_LABELS[recordingCommand] ?? recordingCommand}" to ${chord}`,
        tone: conflicting ? 'default' : 'success',
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recordingCommand, commands, kb.keymap, applyBinding]);

  const handleResetDefaults = () => {
    onUpdateField('keyboard', 'keymap', {});
    setConflictMsg(null);
    setRecordingCommand(null);
    pushToast({ message: 'Keyboard shortcuts reset to defaults', tone: 'success' });
  };

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">Keyboard shortcuts</h1>
          <p class="nw-opt-subtitle">Click Record to press a new key chord; Escape cancels.</p>
        </div>
        <Button variant="secondary" size="sm" onClick={handleResetDefaults}>
          Reset to defaults
        </Button>
      </div>

      <section class="nw-setting-group" aria-label="Keyboard preferences">
        <div class="nw-setting-group__head">General</div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Enable keyboard shortcuts</span>
          </div>
          <Toggle
            checked={kb.enabled}
            aria-label="Enable keyboard shortcuts"
            onChange={(v) => onUpdateField('keyboard', 'enabled', v)}
          />
        </div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Show shortcut hints</span>
          </div>
          <Toggle
            checked={kb.showHints}
            aria-label="Show shortcut hints"
            onChange={(v) => onUpdateField('keyboard', 'showHints', v)}
          />
        </div>
      </section>

      {conflictMsg ? (
        <div class="nw-opt-alert nw-opt-alert--warn" role="alert" data-testid="keymap-conflict">
          {conflictMsg}
        </div>
      ) : null}

      <table class="nw-cache-table" aria-label="Keyboard bindings">
        <thead>
          <tr>
            <th>Command</th>
            <th>Binding</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {commands.map((cmd) => {
            const chords = kb.keymap[cmd] ?? [];
            const isRecording = recordingCommand === cmd;
            const defaultChords = DEFAULT_KEYMAP[cmd] ?? [];
            const isCustom =
              settings.overrides.keyboard?.keymap !== undefined &&
              cmd in settings.overrides.keyboard.keymap;

            return (
              <tr key={cmd} data-testid={`keymap-row-${cmd}`}>
                <td>
                  <div class="nw-setting-label">{COMMAND_LABELS[cmd] ?? cmd}</div>
                  <div class="nw-setting-hint nw-mono">{cmd}</div>
                </td>
                <td>
                  {isRecording ? (
                    <Tag tone="highlight">Press any key... (Esc to cancel)</Tag>
                  ) : chords.length > 0 ? (
                    <div class="nw-opt-chords">
                      {chords.map((c) => (
                        <Kbd key={c} keys={c} />
                      ))}
                      {isCustom ? <Tag tone="accent">Custom</Tag> : null}
                    </div>
                  ) : (
                    <span class="nw-setting-hint">Unbound</span>
                  )}
                </td>
                <td>
                  <div class="nw-cache-actions">
                    <Button
                      size="sm"
                      variant={isRecording ? 'primary' : 'secondary'}
                      onClick={() => setRecordingCommand(isRecording ? null : cmd)}
                    >
                      {isRecording ? 'Cancel' : 'Record'}
                    </Button>
                    {isCustom ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => applyBinding(cmd, [...defaultChords])}
                      >
                        Reset
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
