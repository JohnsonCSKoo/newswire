/**
 * Newswire Options Page & Offline Cache Manager.
 * Responsive sidebar layout with live preset preview and 7 configuration tabs.
 */

import {
  BUILTIN_PRESETS,
  CUSTOM_CSS_MAX_BYTES,
  DEFAULT_DARK_PALETTE,
  DEFAULT_LIGHT_PALETTE,
  DEFAULT_PRESET_ID,
  defaultSettings,
  duplicatePreset,
  importPreset,
  measureUtf8Bytes,
  resolveEffective,
  resolveSettings,
  serializePresetExport,
  validateAccentContrast,
  validateCustomCss,
  validateSettings,
} from '@core/settings';
import type { Preset, Secrets, Settings, SettingsGroupId, ThreadLayout } from '@core/types';
import {
  Brand,
  Button,
  Card,
  IconButton,
  MoonIcon,
  Select,
  Slider,
  SunIcon,
  Tag,
  Toggle,
  applyPresetToRoot,
  pushToast,
  useColorScheme,
} from '@ui/design-system';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AiPanel } from './AiPanel';
import { FiltersListsPanel, KeyboardPanel } from './FiltersKeyboardPanel';
import { OfflineCachePanel } from './OfflineCachePanel';
import { PermissionsBackupPanel } from './PermissionsBackupPanel';
import { PresetPreview, type PreviewTab } from './PresetPreview';
import { SettingsGroupPanel } from './SettingsGroupPanel';
import type { OptionsBridge } from './storage-bridge';

export type OptionsTabId =
  'presets' | 'settings' | 'offline' | 'ai' | 'filters' | 'keyboard' | 'permissions';

export interface OptionsAppProps {
  bridge: OptionsBridge;
  initialTab?: OptionsTabId;
}

const SAVE_INTERVAL_MS = 600;

const NAV_ITEMS: ReadonlyArray<{ id: OptionsTabId; label: string }> = [
  { id: 'presets', label: 'Presets & Appearance' },
  { id: 'settings', label: 'Settings (All Groups)' },
  { id: 'offline', label: 'Offline Cache' },
  { id: 'ai', label: 'AI & Summaries' },
  { id: 'filters', label: 'Filters & Lists' },
  { id: 'keyboard', label: 'Keyboard' },
  { id: 'permissions', label: 'Permissions & Backup' },
];

const THREAD_LAYOUT_OPTIONS: ReadonlyArray<{
  value: ThreadLayout;
  label: string;
  description: string;
}> = [
  {
    value: 'tree',
    label: 'Lines',
    description: 'Open rows joined by vertical depth rails.',
  },
  {
    value: 'blocks',
    label: 'Blocks',
    description: 'Each comment in its own bordered box.',
  },
  {
    value: 'cards',
    label: 'Cards',
    description: 'One card per top-level thread, rails inside.',
  },
  {
    value: 'flat',
    label: 'Flat',
    description: 'Full width with dividers and parent links.',
  },
];

function ThreadLayoutSchematic({ layout }: { layout: ThreadLayout }) {
  if (layout === 'tree') {
    return (
      <svg
        class="nw-layout-schematic__svg"
        viewBox="0 0 148 76"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="10" y="8" width="2" height="44" fill="var(--nw-depth-0)" />
        <rect x="18" y="9" width="34" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="18"
          y="15.5"
          width="114"
          height="3"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="20" y="23" width="2" height="29" fill="var(--nw-depth-1)" />
        <rect x="28" y="24" width="28" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="28"
          y="30.5"
          width="96"
          height="3"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="30" y="38" width="2" height="14" fill="var(--nw-depth-2)" />
        <rect x="38" y="39" width="24" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="38"
          y="45.5"
          width="82"
          height="3"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <line x1="8" y1="57" x2="140" y2="57" stroke="var(--nw-border)" stroke-width="1" />
        <rect x="10" y="61" width="2" height="9" fill="var(--nw-depth-0)" />
        <rect x="18" y="63.5" width="76" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.65" />
      </svg>
    );
  }

  if (layout === 'blocks') {
    return (
      <svg
        class="nw-layout-schematic__svg"
        viewBox="0 0 148 76"
        aria-hidden="true"
        focusable="false"
      >
        <rect x="9" y="7" width="2" height="47" fill="var(--nw-depth-0)" />
        <rect
          x="16"
          y="7"
          width="124"
          height="14"
          rx="2"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect x="21" y="10.5" width="32" height="3" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="21"
          y="15.5"
          width="98"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="19" y="25" width="2" height="29" fill="var(--nw-depth-1)" />
        <rect
          x="26"
          y="25"
          width="114"
          height="14"
          rx="2"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect x="31" y="28.5" width="28" height="3" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="31"
          y="33.5"
          width="84"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="29" y="43" width="2" height="11" fill="var(--nw-depth-2)" />
        <rect
          x="36"
          y="43"
          width="104"
          height="11"
          rx="2"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect
          x="41"
          y="47"
          width="68"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.55"
        />

        <rect x="9" y="59" width="2" height="11" fill="var(--nw-depth-0)" />
        <rect
          x="16"
          y="59"
          width="124"
          height="11"
          rx="2"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect x="21" y="63" width="62" height="2.5" rx="1" fill="var(--nw-text)" opacity="0.65" />
      </svg>
    );
  }

  if (layout === 'cards') {
    return (
      <svg
        class="nw-layout-schematic__svg"
        viewBox="0 0 148 76"
        aria-hidden="true"
        focusable="false"
      >
        <rect
          x="8"
          y="6"
          width="132"
          height="47"
          rx="3"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect x="15" y="12" width="2" height="35" fill="var(--nw-depth-0)" />
        <rect x="22" y="13" width="32" height="3" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="22"
          y="18.5"
          width="104"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="24" y="25" width="2" height="22" fill="var(--nw-depth-1)" />
        <rect x="31" y="26" width="28" height="3" rx="1" fill="var(--nw-text)" opacity="0.72" />
        <rect
          x="31"
          y="31.5"
          width="88"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.45"
        />

        <rect x="33" y="38" width="2" height="9" fill="var(--nw-depth-2)" />
        <rect
          x="40"
          y="40.5"
          width="72"
          height="2.5"
          rx="1"
          fill="var(--nw-text-muted)"
          opacity="0.5"
        />

        <rect
          x="8"
          y="58"
          width="132"
          height="13"
          rx="3"
          fill="var(--nw-surface)"
          stroke="var(--nw-border)"
          stroke-width="1"
        />
        <rect x="15" y="61.5" width="2" height="6" fill="var(--nw-depth-0)" />
        <rect x="22" y="63" width="74" height="3" rx="1" fill="var(--nw-text)" opacity="0.65" />
      </svg>
    );
  }

  return (
    <svg class="nw-layout-schematic__svg" viewBox="0 0 148 76" aria-hidden="true" focusable="false">
      <rect x="10" y="9" width="32" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
      <rect
        x="10"
        y="15.5"
        width="124"
        height="3"
        rx="1"
        fill="var(--nw-text-muted)"
        opacity="0.45"
      />

      <line x1="10" y1="23.5" x2="138" y2="23.5" stroke="var(--nw-border)" stroke-width="1" />
      <rect x="10" y="28" width="28" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
      <rect x="43" y="28.5" width="30" height="2.5" rx="1" fill="var(--nw-link)" opacity="0.85" />
      <rect
        x="10"
        y="34.5"
        width="128"
        height="3"
        rx="1"
        fill="var(--nw-text-muted)"
        opacity="0.45"
      />

      <line x1="10" y1="42.5" x2="138" y2="42.5" stroke="var(--nw-border)" stroke-width="1" />
      <rect x="10" y="47" width="24" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.72" />
      <rect x="39" y="47.5" width="28" height="2.5" rx="1" fill="var(--nw-link)" opacity="0.85" />
      <rect
        x="10"
        y="53.5"
        width="116"
        height="3"
        rx="1"
        fill="var(--nw-text-muted)"
        opacity="0.45"
      />

      <line x1="10" y1="61.5" x2="138" y2="61.5" stroke="var(--nw-border)" stroke-width="1" />
      <rect x="10" y="66" width="68" height="3.5" rx="1" fill="var(--nw-text)" opacity="0.65" />
    </svg>
  );
}

export function isOptionsTab(id: string): id is OptionsTabId {
  return NAV_ITEMS.some((item) => item.id === id);
}

function getPresetSwatches(preset: Preset, scheme: 'light' | 'dark'): [string, string, string] {
  const palette = scheme === 'dark' ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE;
  const tokens = { ...preset.tokens.all, ...preset.tokens[scheme] };
  const bg = tokens['--nw-chrome-bg'] ?? tokens['--nw-bg'] ?? palette.bg;
  const text = tokens['--nw-text'] ?? palette.text;
  const accent = tokens['--nw-accent'] ?? palette.accent;
  return [bg, text, accent];
}

function makeUniquePresetId(baseId: string, existing: readonly Preset[]): string {
  const existingIds = new Set([...BUILTIN_PRESETS.map((p) => p.id), ...existing.map((p) => p.id)]);
  const clean =
    baseId
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .slice(0, 48) || 'custom';
  for (let i = 1; i < 1000; i++) {
    const candidate = `${clean}-copy-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `${clean}-${Date.now().toString(36)}`;
}

export function OptionsApp({ bridge, initialTab = 'presets' }: OptionsAppProps) {
  const [activeTab, setActiveTab] = useState<OptionsTabId>(initialTab);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('feed');
  const [settings, setSettings] = useState<Settings>(() => defaultSettings(Date.now()));
  const [secrets, setSecrets] = useState<Secrets>({ apiKeys: {} });
  const [loaded, setLoaded] = useState(false);

  // Local draft state for custom CSS and accent validation
  const [cssDraft, setCssDraft] = useState('');
  const [cssErrors, setCssErrors] = useState<string[]>([]);
  const [accentDraft, setAccentDraft] = useState('');
  const [accentErrors, setAccentErrors] = useState<string[]>([]);

  // Preset rename / JSON import-export state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [presetExportJson, setPresetExportJson] = useState('');
  const [presetImportText, setPresetImportText] = useState('');
  const [presetImportError, setPresetImportError] = useState<string | null>(null);

  /** The newest change not yet written; echoes of older writes must not undo it. */
  const unsaved = useRef<Settings | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([bridge.getSettings(), bridge.getSecrets()]).then(([s, sec]) => {
      if (!active) return;
      setSettings(s);
      setSecrets(sec);
      setCssDraft(s.overrides.advanced?.customCss ?? '');
      setAccentDraft(s.overrides.appearance?.accent ?? '');
      setLoaded(true);
    });
    const unsub = bridge.subscribeSettings((next) => {
      if (!active || unsaved.current) return;
      setSettings(next);
      setCssDraft(next.overrides.advanced?.customCss ?? '');
      setAccentDraft(next.overrides.appearance?.accent ?? '');
    });
    return () => {
      active = false;
      unsub();
    };
  }, [bridge]);

  const scheme = useColorScheme(
    useMemo(() => resolveSettings(settings).appearance.themeMode, [settings]),
  );
  const effectiveConfig = useMemo(() => resolveEffective(settings, scheme), [settings, scheme]);
  const eff = effectiveConfig.settings;
  const activePreset = effectiveConfig.preset;

  // Apply active theme tokens to document root
  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      applyPresetToRoot(document.documentElement, activePreset, {
        scheme,
        extraTokens: effectiveConfig.cssVars,
      });
    }
  }, [activePreset, effectiveConfig.cssVars, scheme]);

  // Chrome limits how often synced settings may be written, and a slider sends many values.
  const lastSave = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flushSettings = useCallback(() => {
    clearTimeout(saveTimer.current);
    const next = unsaved.current;
    unsaved.current = null;
    if (!next) return;
    lastSave.current = Date.now();
    bridge.saveSettings(next).catch(() => {
      pushToast({ message: 'Chrome could not save your settings.', tone: 'danger' });
    });
  }, [bridge]);
  useEffect(() => {
    window.addEventListener('pagehide', flushSettings);
    return () => {
      window.removeEventListener('pagehide', flushSettings);
      flushSettings();
    };
  }, [flushSettings]);

  const persistSettings = useCallback(
    async (next: Settings): Promise<boolean> => {
      const stamped: Settings = { ...next, updatedAt: Date.now() };
      const check = validateSettings(stamped);
      if (!check.ok) {
        pushToast({
          message: check.errors[0]?.message ?? 'Invalid settings value',
          tone: 'danger',
        });
        return false;
      }
      setSettings(check.value);
      unsaved.current = check.value;
      clearTimeout(saveTimer.current);
      const wait = lastSave.current + SAVE_INTERVAL_MS - Date.now();
      if (wait <= 0) flushSettings();
      else saveTimer.current = setTimeout(flushSettings, wait);
      return true;
    },
    [flushSettings],
  );

  const handleUpdateField = useCallback(
    (group: SettingsGroupId, field: string, value: unknown) => {
      const next: Settings = {
        ...settings,
        overrides: {
          ...settings.overrides,
          [group]: {
            ...(settings.overrides[group] ?? {}),
            [field]: value,
          },
        },
      };
      void persistSettings(next);
    },
    [persistSettings, settings],
  );

  const handleSelectPreset = useCallback(
    (presetId: string) => {
      const next: Settings = {
        ...settings,
        overrides: {
          ...settings.overrides,
          appearance: {
            ...(settings.overrides.appearance ?? {}),
            presetId,
          },
        },
      };
      void persistSettings(next).then((ok) => {
        if (ok) {
          const picked =
            BUILTIN_PRESETS.find((p) => p.id === presetId) ??
            settings.userPresets.find((p) => p.id === presetId);
          pushToast({ message: `Preset applied: ${picked?.name ?? presetId}` });
        }
      });
    },
    [persistSettings, settings],
  );

  const handleDuplicatePreset = useCallback(
    (source: Preset) => {
      const id = makeUniquePresetId(source.id, settings.userPresets);
      const copy = duplicatePreset(source, {
        id,
        name: `${source.name} (Copy)`,
        now: Date.now(),
      });
      const next: Settings = {
        ...settings,
        userPresets: [...settings.userPresets, copy],
        overrides: {
          ...settings.overrides,
          appearance: {
            ...(settings.overrides.appearance ?? {}),
            presetId: copy.id,
          },
        },
      };
      void persistSettings(next).then((ok) => {
        if (ok) pushToast({ message: `Duplicated preset: ${copy.name}`, tone: 'success' });
      });
    },
    [persistSettings, settings],
  );

  const handleRenamePreset = useCallback(
    (id: string) => {
      const trimmed = renameDraft.trim();
      if (!trimmed) {
        setRenamingId(null);
        return;
      }
      const next: Settings = {
        ...settings,
        userPresets: settings.userPresets.map((p) =>
          p.id === id ? { ...p, name: trimmed, updatedAt: Date.now() } : p,
        ),
      };
      setRenamingId(null);
      void persistSettings(next).then((ok) => {
        if (ok) pushToast({ message: `Renamed preset to ${trimmed}`, tone: 'success' });
      });
    },
    [persistSettings, renameDraft, settings],
  );

  const handleDeletePreset = useCallback(
    (id: string) => {
      const remaining = settings.userPresets.filter((p) => p.id !== id);
      const needsReset = eff.appearance.presetId === id;
      const next: Settings = {
        ...settings,
        userPresets: remaining,
        overrides: needsReset
          ? {
              ...settings.overrides,
              appearance: {
                ...(settings.overrides.appearance ?? {}),
                presetId: DEFAULT_PRESET_ID,
              },
            }
          : settings.overrides,
      };
      void persistSettings(next).then((ok) => {
        if (ok) pushToast({ message: 'Deleted custom preset' });
      });
    },
    [eff.appearance.presetId, persistSettings, settings],
  );

  const handleCustomCssInput = (value: string) => {
    setCssDraft(value);
    const res = validateCustomCss(value);
    if (!res.ok) {
      setCssErrors(res.errors.map((e) => e.message));
    } else {
      setCssErrors([]);
    }
  };

  const handleSaveCustomCss = () => {
    const res = validateCustomCss(cssDraft);
    if (!res.ok) {
      setCssErrors(res.errors.map((e) => e.message));
      pushToast({ message: res.errors[0]?.message ?? 'Invalid custom CSS', tone: 'danger' });
      return;
    }
    setCssErrors([]);
    handleUpdateField('advanced', 'customCss', res.value);
    pushToast({ message: 'Custom CSS saved', tone: 'success' });
  };

  const handleAccentInput = (value: string) => {
    setAccentDraft(value);
    const trimmed = value.trim();
    if (!trimmed) {
      setAccentErrors([]);
      handleUpdateField('appearance', 'accent', '');
      return;
    }
    // Same rule as `validateSettings`, so a bad color is explained here instead of failing to save.
    const themeMode = settings.overrides.appearance?.themeMode ?? 'auto';
    const issues = [
      ...(themeMode !== 'dark'
        ? validateAccentContrast(trimmed, 'light', {}, 'appearance.accent')
        : []),
      ...(themeMode !== 'light'
        ? validateAccentContrast(trimmed, 'dark', {}, 'appearance.accent')
        : []),
    ];
    if (issues.length > 0) {
      setAccentErrors(issues.map((i) => i.message));
    } else {
      setAccentErrors([]);
      handleUpdateField('appearance', 'accent', trimmed);
    }
  };

  const handleExportActivePreset = () => {
    const json = serializePresetExport(activePreset, Date.now());
    setPresetExportJson(json);
    pushToast({ message: `Exported preset: ${activePreset.name}`, tone: 'success' });
  };

  const handleImportPreset = () => {
    setPresetImportError(null);
    const res = importPreset(presetImportText, {
      existingIds: settings.userPresets.map((p) => p.id),
      now: Date.now(),
    });
    if (!res.ok) {
      setPresetImportError(res.errors.map((e) => e.message).join(' '));
      return;
    }
    const next: Settings = {
      ...settings,
      userPresets: [...settings.userPresets, res.value],
      overrides: {
        ...settings.overrides,
        appearance: {
          ...(settings.overrides.appearance ?? {}),
          presetId: res.value.id,
        },
      },
    };
    setPresetImportText('');
    void persistSettings(next).then((ok) => {
      if (ok) pushToast({ message: `Imported preset: ${res.value.name}`, tone: 'success' });
    });
  };

  const handleSaveSecrets = useCallback(
    async (next: Secrets) => {
      setSecrets(next);
      await bridge.saveSecrets(next);
    },
    [bridge],
  );

  const handleReplaceSettings = useCallback(
    async (next: Settings) => {
      const ok = await persistSettings(next);
      if (ok) {
        setCssDraft(next.overrides.advanced?.customCss ?? '');
        setAccentDraft(next.overrides.appearance?.accent ?? '');
      }
    },
    [persistSettings],
  );

  const toggleDarkMode = () => {
    const nextMode = scheme === 'dark' ? 'light' : 'dark';
    handleUpdateField('appearance', 'themeMode', nextMode);
  };

  const showPreview = activeTab === 'presets' || activeTab === 'settings';
  const allPresets = [...BUILTIN_PRESETS, ...settings.userPresets];
  const cssBytes = measureUtf8Bytes(cssDraft);

  return (
    <div class="nw-opt-root" data-loaded={loaded ? 'true' : 'false'}>
      {/* Top Header Bar */}
      <header class="nw-topbar">
        <div class="nw-topbar__inner">
          <Brand suffix="Settings" />

          <div class="nw-topbar__tools">
            <Select
              aria-label="Quick preset switcher"
              value={eff.appearance.presetId}
              options={allPresets.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(id) => handleSelectPreset(id)}
            />
            <IconButton
              aria-label="Toggle dark mode"
              aria-pressed={scheme === 'dark' ? 'true' : 'false'}
              onClick={toggleDarkMode}
            >
              {scheme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            </IconButton>
            <Button variant="secondary" size="sm" onClick={() => void bridge.openPreviewTab()}>
              Preview on HN
            </Button>
          </div>
        </div>
      </header>

      {/* Main Responsive Layout */}
      <div class={`nw-opt-layout${showPreview ? ' nw-opt-layout--with-preview' : ''}`}>
        <nav class="nw-opt-nav" aria-label="Settings sections" role="tablist">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active ? 'true' : 'false'}
                aria-current={active ? 'page' : undefined}
                class={`nw-opt-nav-btn${active ? ' nw-opt-nav-btn--active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <main class="nw-opt-main">
          <div role="tabpanel">
            {activeTab === 'presets' ? (
              <div class="nw-opt-section-stack">
                <div class="nw-opt-page-head">
                  <div>
                    <h1 class="nw-opt-title">Presets &amp; appearance</h1>
                    <p class="nw-opt-subtitle">
                      Pick one of 8 built-in presets or duplicate to create your own.
                    </p>
                  </div>
                  <div class="nw-opt-head-actions">
                    <Button variant="secondary" size="sm" onClick={handleExportActivePreset}>
                      Export preset
                    </Button>
                  </div>
                </div>

                {/* Built-in Presets Grid */}
                <div class="nw-preset-grid" role="group" aria-label="Built-in presets">
                  {BUILTIN_PRESETS.map((preset) => {
                    const selected = eff.appearance.presetId === preset.id;
                    const [s1, s2, s3] = getPresetSwatches(preset, scheme);
                    return (
                      <div
                        key={preset.id}
                        class={`nw-preset-card${selected ? ' nw-preset-card--active' : ''}`}
                        data-testid={`preset-card-${preset.id}`}
                      >
                        <button
                          type="button"
                          class="nw-preset-card__select"
                          aria-pressed={selected ? 'true' : 'false'}
                          onClick={() => handleSelectPreset(preset.id)}
                        >
                          <div class="nw-preset-card__head">
                            <strong>{preset.name}</strong>
                            <div class="nw-swatch-bar" aria-hidden="true">
                              <span class="nw-swatch-dot" style={{ background: s1 }} />
                              <span class="nw-swatch-dot" style={{ background: s2 }} />
                              <span class="nw-swatch-dot" style={{ background: s3 }} />
                            </div>
                          </div>
                          <span class="nw-preset-card__desc">{preset.description}</span>
                          <div class="nw-preset-card__tags">
                            {preset.settings.layout?.feedStyle ? (
                              <Tag>{preset.settings.layout.feedStyle}</Tag>
                            ) : null}
                            {preset.settings.appearance?.density ? (
                              <Tag>{preset.settings.appearance.density}</Tag>
                            ) : null}
                            {selected ? <Tag tone="accent">Active</Tag> : null}
                          </div>
                        </button>
                        <div class="nw-preset-card__foot">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handleDuplicatePreset(preset)}
                          >
                            Duplicate
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* User Custom Presets */}
                <section class="nw-setting-group" aria-label="Custom presets">
                  <div class="nw-setting-group__head">
                    Custom presets ({settings.userPresets.length})
                  </div>
                  {settings.userPresets.length === 0 ? (
                    <div class="nw-setting-row">
                      <span class="nw-setting-hint">
                        Duplicate any built-in preset above or import a preset JSON to customize it.
                      </span>
                    </div>
                  ) : (
                    settings.userPresets.map((preset) => {
                      const selected = eff.appearance.presetId === preset.id;
                      const isRenaming = renamingId === preset.id;
                      return (
                        <div key={preset.id} class="nw-setting-row">
                          <div class="nw-setting-info">
                            {isRenaming ? (
                              <div class="nw-opt-inline-input">
                                <input
                                  type="text"
                                  class="nw-input"
                                  aria-label="Preset name"
                                  value={renameDraft}
                                  onInput={(e) => setRenameDraft(e.currentTarget.value)}
                                />
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => handleRenamePreset(preset.id)}
                                >
                                  Save
                                </Button>
                              </div>
                            ) : (
                              <span class="nw-setting-label">
                                {preset.name} {selected ? <Tag tone="accent">Active</Tag> : null}
                              </span>
                            )}
                            <span class="nw-setting-hint nw-mono">{preset.id}</span>
                          </div>
                          <div class="nw-cache-actions">
                            {!selected ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleSelectPreset(preset.id)}
                              >
                                Apply
                              </Button>
                            ) : null}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setRenamingId(preset.id);
                                setRenameDraft(preset.name);
                              }}
                            >
                              Rename
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDuplicatePreset(preset)}
                            >
                              Duplicate
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => handleDeletePreset(preset.id)}
                            >
                              Delete
                            </Button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </section>

                {/* Thread Layout */}
                <section class="nw-setting-group" aria-label="Thread layout">
                  <div class="nw-setting-group__head">Thread layout</div>
                  <div class="nw-setting-row nw-setting-row--stacked">
                    <div class="nw-thread-layout-grid" role="radiogroup" aria-label="Thread layout">
                      {THREAD_LAYOUT_OPTIONS.map((option, idx) => {
                        const selected = eff.layout.threadView === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={selected ? 'true' : 'false'}
                            tabIndex={selected ? 0 : -1}
                            class={`nw-thread-layout-option${
                              selected ? ' nw-thread-layout-option--active' : ''
                            }`}
                            data-testid={`thread-layout-${option.value}`}
                            onClick={() => {
                              handleUpdateField('layout', 'threadView', option.value);
                              setPreviewTab('thread');
                            }}
                            onKeyDown={(e) => {
                              const step =
                                e.key === 'ArrowRight' || e.key === 'ArrowDown'
                                  ? 1
                                  : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                                    ? -1
                                    : 0;
                              if (!step) return;
                              e.preventDefault();
                              const nextIdx =
                                (idx + step + THREAD_LAYOUT_OPTIONS.length) %
                                THREAD_LAYOUT_OPTIONS.length;
                              const nextOpt = THREAD_LAYOUT_OPTIONS[nextIdx]!;
                              handleUpdateField('layout', 'threadView', nextOpt.value);
                              setPreviewTab('thread');
                              const nextBtn =
                                e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                                  `[data-testid="thread-layout-${nextOpt.value}"]`,
                                );
                              nextBtn?.focus();
                            }}
                          >
                            <div class="nw-layout-schematic">
                              <ThreadLayoutSchematic layout={option.value} />
                            </div>
                            <div class="nw-thread-layout-option__head">
                              <span class="nw-thread-layout-option__name">{option.label}</span>
                              {selected ? <Tag tone="accent">Active</Tag> : null}
                            </div>
                            <span class="nw-thread-layout-option__desc">{option.description}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Depth rail style</span>
                      <span class="nw-setting-hint">Vertical lines beside nested comments.</span>
                    </div>
                    <Select
                      aria-label="Depth rail style"
                      value={eff.layout.threadLineStyle}
                      options={[
                        { value: 'none', label: 'None' },
                        { value: 'mono', label: 'Monochrome' },
                        { value: 'color', label: 'Color palette' },
                        { value: 'pattern', label: 'Patterned (E-ink / accessible)' },
                      ]}
                      onChange={(v) => {
                        handleUpdateField('layout', 'threadLineStyle', v);
                        setPreviewTab('thread');
                      }}
                    />
                  </div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Comment actions</span>
                      <span class="nw-setting-hint">
                        Show Upvote, Reply and Collapse always or on hover.
                      </span>
                    </div>
                    <div class="nw-pill-group" role="group" aria-label="Comment actions">
                      {(
                        [
                          { value: 'always', label: 'Always' },
                          { value: 'hover', label: 'On hover' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          class="nw-pill"
                          aria-pressed={eff.layout.commentActions === opt.value ? 'true' : 'false'}
                          onClick={() => {
                            handleUpdateField('layout', 'commentActions', opt.value);
                            setPreviewTab('thread');
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>

                {/* Appearance Overrides */}
                <section class="nw-setting-group" aria-label="Appearance overrides">
                  <div class="nw-setting-group__head">Appearance overrides</div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Color scheme</span>
                    </div>
                    <Select
                      aria-label="Color scheme"
                      value={eff.appearance.themeMode}
                      options={[
                        { value: 'auto', label: 'Auto (System)' },
                        { value: 'light', label: 'Light' },
                        { value: 'dark', label: 'Dark' },
                      ]}
                      onChange={(v) => handleUpdateField('appearance', 'themeMode', v)}
                    />
                  </div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Density</span>
                      <span class="nw-setting-hint">
                        Controls row padding, comment indent, and rail thickness.
                      </span>
                    </div>
                    <div class="nw-pill-group" role="group" aria-label="Density">
                      {(['compact', 'comfortable', 'spacious'] as const).map((d) => (
                        <button
                          key={d}
                          type="button"
                          class="nw-pill"
                          aria-pressed={eff.appearance.density === d ? 'true' : 'false'}
                          onClick={() => handleUpdateField('appearance', 'density', d)}
                        >
                          {d[0]!.toUpperCase() + d.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div class="nw-setting-row nw-setting-row--stacked">
                    <Slider
                      label="Font scale"
                      value={eff.appearance.fontScale}
                      min={0.75}
                      max={1.5}
                      step={0.0625}
                      formatValue={(v) => `${Math.round(v * 100)}%`}
                      hint="Multiplies base rem sizes across feed, comments, and reader."
                      onChange={(v) => handleUpdateField('appearance', 'fontScale', v)}
                    />
                  </div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Corner radius</span>
                    </div>
                    <Select
                      aria-label="Corner radius"
                      value={eff.appearance.radius}
                      options={[
                        { value: 'none', label: 'None (0px)' },
                        { value: 'sm', label: 'Small' },
                        { value: 'md', label: 'Medium' },
                        { value: 'lg', label: 'Large' },
                      ]}
                      onChange={(v) => handleUpdateField('appearance', 'radius', v)}
                    />
                  </div>
                  <div class="nw-setting-row nw-setting-row--stacked">
                    <div class="nw-opt-sync-head">
                      <div class="nw-setting-info">
                        <span class="nw-setting-label">Custom accent color</span>
                        <span class="nw-setting-hint">
                          Must pass WCAG AA contrast. Leave blank for preset default.
                        </span>
                      </div>
                      <div class="nw-opt-inline-input">
                        <input
                          type="color"
                          class="nw-opt-color-swatch"
                          aria-label="Accent color picker"
                          value={accentDraft || effectiveConfig.cssVars['--nw-accent']}
                          onInput={(e) => handleAccentInput(e.currentTarget.value)}
                        />
                        <input
                          type="text"
                          class="nw-input nw-opt-text-input"
                          aria-label="Custom accent color"
                          placeholder="Preset default"
                          value={accentDraft}
                          onChange={(e) => handleAccentInput(e.currentTarget.value)}
                        />
                      </div>
                    </div>
                    {accentErrors.length > 0 ? (
                      <div class="nw-opt-alert nw-opt-alert--danger" role="alert">
                        {accentErrors.join(' ')}
                      </div>
                    ) : null}
                  </div>
                </section>

                {/* Custom CSS Editor */}
                <section class="nw-setting-group" aria-label="Custom CSS">
                  <div class="nw-setting-group__head">
                    <span>Custom CSS</span>
                    <Tag tone={cssErrors.length > 0 ? 'danger' : 'default'} numeric>
                      {cssBytes} / {CUSTOM_CSS_MAX_BYTES} B
                    </Tag>
                  </div>
                  <div class="nw-setting-row">
                    <div class="nw-setting-info">
                      <span class="nw-setting-label">Enable custom CSS</span>
                      <span class="nw-setting-hint">
                        Scoped inside the Newswire shadow root. Remote @import and url(http...) are
                        blocked.
                      </span>
                    </div>
                    <Toggle
                      checked={eff.advanced.customCssEnabled}
                      aria-label="Enable custom CSS"
                      onChange={(v) => handleUpdateField('advanced', 'customCssEnabled', v)}
                    />
                  </div>
                  <div class="nw-setting-row nw-setting-row--stacked">
                    <textarea
                      class="nw-textarea nw-mono"
                      aria-label="Custom CSS editor"
                      data-testid="custom-css-editor"
                      rows={6}
                      placeholder="/* Scoped to Newswire shadow root */&#10;.nw-story-title { letter-spacing: -0.01em; }"
                      value={cssDraft}
                      onInput={(e) => handleCustomCssInput(e.currentTarget.value)}
                    />
                    {cssErrors.length > 0 ? (
                      <div
                        class="nw-opt-alert nw-opt-alert--danger"
                        role="alert"
                        data-testid="custom-css-error"
                      >
                        {cssErrors.join(' ')}
                      </div>
                    ) : null}
                    <div class="nw-opt-head-actions">
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={cssErrors.length > 0}
                        onClick={handleSaveCustomCss}
                      >
                        Save custom CSS
                      </Button>
                    </div>
                  </div>
                </section>

                {/* Preset JSON Import / Export */}
                <Card as="section" aria-label="Preset JSON import and export">
                  <div class="nw-opt-sync-head">
                    <strong>Import / Export preset JSON</strong>
                    <Button variant="secondary" size="sm" onClick={handleExportActivePreset}>
                      Export active preset
                    </Button>
                  </div>
                  {presetExportJson ? (
                    <div class="nw-opt-io-box">
                      <textarea
                        class="nw-textarea nw-mono"
                        aria-label="Exported preset JSON"
                        rows={6}
                        readOnly
                        value={presetExportJson}
                      />
                    </div>
                  ) : null}
                  <div class="nw-opt-io-box">
                    <textarea
                      class="nw-textarea nw-mono"
                      aria-label="Import preset JSON"
                      rows={4}
                      placeholder='Paste a "newswire.preset" JSON payload here'
                      value={presetImportText}
                      onInput={(e) => {
                        setPresetImportText(e.currentTarget.value);
                        setPresetImportError(null);
                      }}
                    />
                    {presetImportError ? (
                      <div class="nw-opt-alert nw-opt-alert--danger" role="alert">
                        {presetImportError}
                      </div>
                    ) : null}
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!presetImportText.trim()}
                      onClick={handleImportPreset}
                    >
                      Import preset
                    </Button>
                  </div>
                </Card>
              </div>
            ) : null}

            {activeTab === 'settings' ? (
              <SettingsGroupPanel settings={settings} onUpdateField={handleUpdateField} />
            ) : null}

            {activeTab === 'offline' ? (
              <OfflineCachePanel
                bridge={bridge}
                settings={settings}
                onUpdateField={handleUpdateField}
              />
            ) : null}

            {activeTab === 'ai' ? (
              <AiPanel
                bridge={bridge}
                settings={settings}
                secrets={secrets}
                onUpdateField={handleUpdateField}
                onSaveSecrets={handleSaveSecrets}
              />
            ) : null}

            {activeTab === 'filters' ? <FiltersListsPanel bridge={bridge} /> : null}

            {activeTab === 'keyboard' ? (
              <KeyboardPanel settings={settings} onUpdateField={handleUpdateField} />
            ) : null}

            {activeTab === 'permissions' ? (
              <PermissionsBackupPanel
                bridge={bridge}
                settings={settings}
                onReplaceSettings={handleReplaceSettings}
              />
            ) : null}
          </div>
        </main>

        {showPreview ? (
          <PresetPreview
            scheme={scheme}
            settings={settings}
            tab={previewTab}
            onTabChange={setPreviewTab}
            draftCustomCss={eff.advanced.customCssEnabled && cssErrors.length === 0 ? cssDraft : ''}
          />
        ) : null}
      </div>
    </div>
  );
}
