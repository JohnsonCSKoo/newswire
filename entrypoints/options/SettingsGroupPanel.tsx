/**
 * Renders every setting from SETTINGS_REGISTRY grouped by SETTINGS_GROUPS,
 * plus the chrome.storage.sync byte-usage indicator.
 */

import {
  SETTINGS_GROUPS,
  checkSyncSize,
  getSettingsByGroup,
  resolveSettings,
  type SettingMeta,
} from '@core/settings';
import type { Settings, SettingsGroupId } from '@core/types';
import { Card, Select, Slider, Tag, Toggle } from '@ui/design-system';
import { useMemo, useState } from 'preact/hooks';

export interface SettingsGroupPanelProps {
  settings: Settings;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
}

const ALL_GROUPS_ID = 'all';
/** Edited in their own tab, with a better control than the generic one. */
const OWN_PANEL_KEYS: ReadonlySet<string> = new Set([
  'keyboard.keymap',
  'ai.models',
  'ai.topicsOff',
  'ai.customTopics',
  'ai.topicFilter',
  'advanced.customCss',
]);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function SettingControl({
  meta,
  value,
  onChange,
}: {
  meta: SettingMeta;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  switch (meta.type) {
    case 'toggle':
      return (
        <Toggle
          checked={Boolean(value)}
          onChange={(checked) => onChange(checked)}
          aria-label={meta.label}
        />
      );

    case 'select': {
      const options = (meta.options ?? []).map((o) => ({ value: o.value, label: o.label }));
      return (
        <Select
          aria-label={meta.label}
          value={typeof value === 'string' ? value : String(meta.default ?? '')}
          options={options}
          onChange={(v) => onChange(v)}
        />
      );
    }

    case 'slider': {
      const num = typeof value === 'number' ? value : Number(meta.default ?? 0);
      const min = meta.min ?? 0;
      const max = meta.max ?? 100;
      const step = meta.step ?? 1;
      const unit = meta.unit ?? '';
      return (
        <div class="nw-opt-slider-wrap">
          <Slider
            label={meta.label}
            value={num}
            min={min}
            max={max}
            step={step}
            formatValue={(v) =>
              unit === '×' ? `${Math.round(v * 100)}%` : `${v}${unit ? ` ${unit}` : ''}`
            }
            onChange={(v) => onChange(v)}
          />
        </div>
      );
    }

    case 'number': {
      const num = typeof value === 'number' ? value : Number(meta.default ?? 0);
      return (
        <div class="nw-opt-inline-input">
          <input
            type="number"
            class="nw-input nw-opt-num-input"
            aria-label={meta.label}
            min={meta.min}
            max={meta.max}
            step={meta.step ?? 1}
            value={num}
            onInput={(e) => {
              const parsed = Number(e.currentTarget.value);
              if (Number.isFinite(parsed)) onChange(parsed);
            }}
          />
          {meta.unit ? <span class="nw-opt-unit">{meta.unit}</span> : null}
        </div>
      );
    }

    case 'color': {
      const str = typeof value === 'string' ? value : '';
      return (
        <div class="nw-opt-inline-input">
          <input
            type="color"
            class="nw-opt-color-swatch"
            aria-label={`${meta.label} picker`}
            value={str || meta.placeholder || '#BD3F00'}
            onInput={(e) => onChange(e.currentTarget.value)}
          />
          <input
            type="text"
            class="nw-input nw-opt-text-input"
            aria-label={meta.label}
            placeholder={meta.placeholder ?? 'Preset default'}
            value={str}
            onChange={(e) => onChange(e.currentTarget.value.trim())}
          />
        </div>
      );
    }

    case 'list': {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <input
          type="text"
          class="nw-input nw-opt-text-input"
          aria-label={meta.label}
          placeholder="Comma-separated values"
          value={arr.join(', ')}
          onChange={(e) => {
            const items = e.currentTarget.value
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            onChange(items);
          }}
        />
      );
    }

    case 'record': {
      const rec =
        value && typeof value === 'object' && !Array.isArray(value)
          ? (value as Record<string, string>)
          : {};
      if (meta.recordKeyOptions && meta.recordValueOptions) {
        const valOpts = meta.recordValueOptions.map((v) => ({ value: v, label: v }));
        return (
          <div class="nw-opt-record-grid">
            {meta.recordKeyOptions.map((k) => (
              <div key={k} class="nw-opt-record-row">
                <span class="nw-opt-record-key">{k}</span>
                <Select
                  aria-label={`${meta.label} ${k}`}
                  value={rec[k] ?? meta.recordValueOptions![0] ?? ''}
                  options={valOpts}
                  onChange={(nextVal) => onChange({ ...rec, [k]: nextVal })}
                />
              </div>
            ))}
          </div>
        );
      }
      return <span class="nw-setting-hint">Configured in dedicated tab</span>;
    }

    case 'text':
    default: {
      const str = typeof value === 'string' ? value : '';
      return (
        <input
          type="text"
          class="nw-input nw-opt-text-input"
          aria-label={meta.label}
          placeholder={meta.placeholder ?? ''}
          maxLength={meta.maxLength}
          value={str}
          onChange={(e) => onChange(e.currentTarget.value)}
        />
      );
    }
  }
}

export function SettingsGroupPanel({ settings, onUpdateField }: SettingsGroupPanelProps) {
  const [activeGroup, setActiveGroup] = useState<string>(ALL_GROUPS_ID);
  const effective = useMemo(() => resolveSettings(settings), [settings]);
  const syncSize = useMemo(() => checkSyncSize(settings), [settings]);

  const syncPct = Math.min(100, Math.round((syncSize.bytes / syncSize.capBytes) * 100));
  const syncTone =
    syncSize.status === 'reject' ? 'danger' : syncSize.status === 'warn' ? 'highlight' : 'success';

  const visibleGroups =
    activeGroup === ALL_GROUPS_ID
      ? SETTINGS_GROUPS
      : SETTINGS_GROUPS.filter((g) => g.id === activeGroup);

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">All settings</h1>
        </div>
      </div>

      <Card as="section" aria-label="Sync storage usage">
        <div class="nw-opt-sync-head">
          <div>
            <strong>Synced settings</strong>
            <span class="nw-setting-hint">
              Shared with your other signed-in Chrome browsers, up to 100 KB.
            </span>
          </div>
          <Tag tone={syncTone} numeric data-testid="sync-size-badge">
            {formatBytes(syncSize.bytes)} / {formatBytes(syncSize.capBytes)} ({syncPct}%)
          </Tag>
        </div>
        <div
          class="nw-meter"
          role="progressbar"
          aria-valuenow={syncPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            class={`nw-meter__seg nw-meter__seg--${syncSize.status}`}
            style={{ width: `${Math.max(2, syncPct)}%` }}
          />
        </div>
      </Card>

      <div class="nw-pill-group nw-opt-group-pills" role="group" aria-label="Filter settings group">
        <button
          type="button"
          class="nw-pill"
          aria-pressed={activeGroup === ALL_GROUPS_ID ? 'true' : 'false'}
          onClick={() => setActiveGroup(ALL_GROUPS_ID)}
        >
          All groups
        </button>
        {SETTINGS_GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            class="nw-pill"
            aria-pressed={activeGroup === g.id ? 'true' : 'false'}
            onClick={() => setActiveGroup(g.id)}
          >
            {g.label}
          </button>
        ))}
      </div>

      {visibleGroups.map((group) => {
        const items = getSettingsByGroup(group.id).filter((m) => !OWN_PANEL_KEYS.has(m.key));
        if (items.length === 0) return null;
        const groupValues = effective[group.id] as unknown as Record<string, unknown>;

        return (
          <section key={group.id} class="nw-setting-group" aria-label={group.label}>
            <div class="nw-setting-group__head">
              <span>{group.label}</span>
              <span class="nw-setting-group__desc">{group.description}</span>
            </div>
            {items.map((meta) => {
              const currentValue = groupValues[meta.field];
              const isStacked = meta.type === 'slider' || meta.type === 'record';
              return (
                <div
                  key={meta.key}
                  class={`nw-setting-row${isStacked ? ' nw-setting-row--stacked' : ''}`}
                >
                  <div class="nw-setting-info">
                    <span class="nw-setting-label">{meta.label}</span>
                    {meta.description ? (
                      <span class="nw-setting-hint">{meta.description}</span>
                    ) : null}
                  </div>
                  <div class="nw-setting-control">
                    <SettingControl
                      meta={meta}
                      value={currentValue}
                      onChange={(nextVal) => onUpdateField(meta.group, meta.field, nextVal)}
                    />
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
