import { describe, expect, it } from 'vitest';
import type { SettingsStore } from '../adapters';
import {
  COLOR_TOKENS,
  type Preset,
  type Secrets,
  type Settings,
  type SettingsGroupId,
} from '../types';
import {
  BUILTIN_PRESETS,
  BUILTIN_PRESET_IDS,
  COLOR_TOKEN_TO_CSS_VAR,
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DARK_PALETTE,
  DEFAULT_KEYMAP,
  DEFAULT_LIGHT_PALETTE,
  DEFAULT_PRESET_ID,
  DEFAULT_SETTINGS_VALUES,
  LEGACY_PRESET_ALIASES,
  SETTINGS_GROUPS,
  SETTINGS_REGISTRY,
  SYNC_STORAGE_REJECT_BYTES,
  SYNC_STORAGE_WARN_BYTES,
  SettingsService,
  checkSyncSize,
  contrastRatio,
  defaultSettings,
  duplicatePreset,
  exportPreset,
  exportSettings,
  getBuiltinPreset,
  getSettingMeta,
  getSettingsByGroup,
  importPreset,
  importSettings,
  migrateSettings,
  presetToCssVars,
  resolveEffective,
  resolveEffectivePreset,
  resolveSettings,
  serializePresetExport,
  serializeSettingsBackup,
  validateCustomCss,
  validatePreset,
  validatePresetContrast,
  validateSettings,
  validateThemeContrast,
} from './index';

function createMemorySettingsStore(initial?: Settings): SettingsStore {
  let current: Settings | undefined = initial ? structuredClone(initial) : undefined;
  let secrets: Secrets = { apiKeys: {} };
  const listeners = new Set<(s: Settings) => void>();
  return {
    async get() {
      return current ? structuredClone(current) : undefined;
    },
    async set(next: Settings) {
      current = structuredClone(next);
      for (const cb of listeners) cb(structuredClone(next));
    },
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    async getSecrets() {
      return structuredClone(secrets);
    },
    async setSecrets(next: Secrets) {
      secrets = structuredClone(next);
    },
  };
}

describe('built-in presets', () => {
  it('ships all 8 finalized design presets with expected IDs', () => {
    expect(BUILTIN_PRESET_IDS).toEqual([
      'dense-grid',
      'classic-plus',
      'field-atlas',
      'star-atlas',
      'ruled-inlay',
      'factory-catalog',
      'high-contrast-eink',
      'focus',
    ]);
    expect(DEFAULT_PRESET_ID).toBe('dense-grid');
    expect(resolveEffective(defaultSettings(1)).preset.id).toBe('dense-grid');
  });

  it.each(
    BUILTIN_PRESETS.flatMap((p) => (['light', 'dark'] as const).map((s) => [p.id, s] as const)),
  )('%s defines every color and passes WCAG AA in %s', (id, scheme) => {
    const { tokens } = getBuiltinPreset(id)!;
    const palette = { ...tokens.all, ...tokens[scheme] };
    // A missing color would fall back to the default palette and hide a gap.
    for (const token of COLOR_TOKENS) {
      expect(palette, token).toHaveProperty([COLOR_TOKEN_TO_CSS_VAR[token]]);
    }
    expect(validateThemeContrast(palette, scheme)).toEqual([]);
  });

  it.each([
    ['compact', 'dense-grid'],
    ['reader', 'ruled-inlay'],
    ['comments-first', 'field-atlas'],
    ['content-first', 'classic-plus'],
    ['night-amoled', 'factory-catalog'],
  ])('resolves the retired id %s to %s everywhere', (legacy, successor) => {
    expect(LEGACY_PRESET_ALIASES[legacy]).toBe(successor);
    expect(getBuiltinPreset(legacy)?.id).toBe(successor);
    const { preset, settings } = resolveEffective({
      ...defaultSettings(1),
      overrides: { appearance: { presetId: legacy } },
    });
    expect(preset.id).toBe(successor);
    expect(preset.settings.appearance?.presetId).toBe(successor);
    expect(settings.appearance.presetId).toBe(successor);
  });

  it('keeps a user preset that has a retired id', () => {
    const mine = duplicatePreset(getBuiltinPreset('focus')!, { id: 'reader', name: 'Mine' });
    const { preset } = resolveEffective({
      ...defaultSettings(1),
      userPresets: [mine],
      overrides: { appearance: { presetId: 'reader' } },
    });
    expect(preset.name).toBe('Mine');
  });

  it('every built-in preset passes full schema, CSS, and WCAG AA contrast validation', () => {
    for (const preset of BUILTIN_PRESETS) {
      const res = validatePreset(preset, { checkContrast: true, allowBuiltinId: true });
      expect(
        res.ok,
        `Preset "${preset.id}" failed: ${!res.ok ? JSON.stringify(res.errors) : ''}`,
      ).toBe(true);
      expect(validatePresetContrast(preset)).toEqual([]);
    }
  });

  it('gives each preset its defining layout', () => {
    const dense = getBuiltinPreset('dense-grid')!;
    expect(dense.settings.layout?.feedStyle).toBe('table');
    expect(dense.settings.appearance?.density).toBe('compact');
    expect(dense.settings.layout?.showFeedRail).toBe(true);

    for (const id of ['star-atlas', 'factory-catalog']) {
      expect(getBuiltinPreset(id)!.settings.appearance?.themeMode).toBe('dark');
    }

    const eink = getBuiltinPreset('high-contrast-eink')!;
    expect(eink.settings.appearance?.fontUi).toBe('atkinson');
    expect(eink.settings.appearance?.motion).toBe('reduced');
    expect(eink.settings.layout?.threadLineStyle).toBe('pattern');

    const focus = getBuiltinPreset('focus')!;
    expect(focus.settings.threads?.autoHideRead).toBe(true);
    expect(focus.settings.layout?.scores).toBe('hidden');
    expect(focus.settings.layout?.showFeedRail).toBe(false);
  });

  it('duplicatePreset creates an editable user copy with provenance', () => {
    const source = getBuiltinPreset('ruled-inlay')!;
    const copy = duplicatePreset(source, { id: 'my-reader', name: 'My Reader', now: 1234 });
    expect(copy.id).toBe('my-reader');
    expect(copy.name).toBe('My Reader');
    expect(copy.builtin).toBe(false);
    expect(copy.baseId).toBe('ruled-inlay');
    expect(copy.settings.appearance?.presetId).toBe('my-reader');
    expect(source.settings.appearance?.presetId).toBe('ruled-inlay');
    expect(copy.createdAt).toBe(1234);
  });
});

describe('registry completeness', () => {
  it('registers every field of every group in DEFAULT_SETTINGS_VALUES with matching default', () => {
    const groupIds = Object.keys(DEFAULT_SETTINGS_VALUES) as SettingsGroupId[];
    expect(SETTINGS_GROUPS.map((g) => g.id)).toEqual(groupIds);

    for (const group of groupIds) {
      const fields = Object.keys(DEFAULT_SETTINGS_VALUES[group]);
      for (const field of fields) {
        const meta = getSettingMeta(group, field);
        expect(meta, `Missing registry entry for ${group}.${field}`).toBeDefined();
        const expectedDefault = (
          DEFAULT_SETTINGS_VALUES[group] as unknown as Record<string, unknown>
        )[field];
        expect(meta?.default).toEqual(expectedDefault);
      }
    }

    // No duplicate keys in registry
    const keys = SETTINGS_REGISTRY.map((m) => m.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('resolution and CSS variable mapping', () => {
  it('merges defaults < active preset < user overrides', () => {
    const settings: Settings = {
      ...defaultSettings(1000),
      overrides: {
        appearance: { presetId: 'focus', fontScale: 1.25 },
        threads: { showDead: true },
        keyboard: { keymap: { 'nav.next': ['n'] } },
      },
    };

    const effective = resolveSettings(settings);
    // From the focus preset:
    expect(effective.appearance.density).toBe('spacious');
    expect(effective.layout.feedStyle).toBe('list');
    expect(effective.reading.openMode).toBe('inline');
    // From user override:
    expect(effective.appearance.fontScale).toBe(1.25);
    expect(effective.threads.showDead).toBe(true);
    // Keymap merges on top of DEFAULT_KEYMAP:
    expect(effective.keyboard.keymap['nav.next']).toEqual(['n']);
    expect(effective.keyboard.keymap['nav.prev']).toEqual(DEFAULT_KEYMAP['nav.prev']);
  });

  it('resolveEffectivePreset merges overrides and reflects custom accent', () => {
    const settings: Settings = {
      ...defaultSettings(1000),
      overrides: {
        appearance: { presetId: 'classic-plus', accent: '#12529C' },
        layout: { commentIndentPx: 30 },
      },
    };

    const merged = resolveEffectivePreset(settings);
    expect(merged.id).toBe('classic-plus');
    expect(merged.settings.layout?.commentIndentPx).toBe(30);
    expect(merged.tokens.all?.['--nw-accent']).toBe('#12529C');
    expect(merged.tokens.all?.['--nw-accent-text']).toBe('#FFFFFF');
  });

  it('lets a setting the user changed win over the preset tokens behind it', () => {
    const cssVars = (overrides: Settings['overrides']) =>
      resolveEffective({ ...defaultSettings(1), overrides }, 'light').cssVars;

    // Dense Grid ships its own radius, indent, rail and bar height tokens.
    expect(cssVars({})['--nw-r-md']).toBe('2px');
    expect(cssVars({ appearance: { radius: 'lg' } })['--nw-r-md']).toBe('12px');
    expect(cssVars({ layout: { commentIndentPx: 30 } })['--nw-comment-indent']).toBe('30px');
    expect(cssVars({ layout: { threadLineWidthPx: 4 } })['--nw-rail-w']).toBe('4px');
    expect(cssVars({ appearance: { density: 'spacious' } })['--nw-nav-h']).toBe('56px');
    const ruled = { presetId: 'ruled-inlay' };
    expect(cssVars({ appearance: ruled })['--nw-row-py']).toBe('13px');
    expect(cssVars({ appearance: { ...ruled, density: 'compact' } })['--nw-row-py']).toBe('6px');
    expect(cssVars({ appearance: { ...ruled, lineHeight: 1.4 } })['--nw-lh-comment']).toBe('1.4');
  });

  it('offers every thread layout and resolves the chosen one over the preset', () => {
    const shown = getSettingsByGroup('layout').map((m) => m.key);
    expect(shown).toContain('layout.threadView');
    expect(shown).toContain('layout.commentActions');
    expect(resolveSettings(defaultSettings(1)).layout.threadView).toBe('tree');
    for (const threadView of ['tree', 'blocks', 'cards', 'flat'] as const) {
      const settings = { ...defaultSettings(1), overrides: { layout: { threadView } } };
      expect(validateSettings(settings).ok).toBe(true);
      expect(resolveEffective(settings, 'light').preset.settings.layout?.threadView).toBe(
        threadView,
      );
    }
  });

  it('reports the default preset when the stored one no longer exists', () => {
    const settings = { ...defaultSettings(1), overrides: { appearance: { presetId: 'gone' } } };
    expect(resolveSettings(settings).appearance.presetId).toBe(DEFAULT_PRESET_ID);
    expect(resolveEffectivePreset(settings).id).toBe(DEFAULT_PRESET_ID);
  });

  it('validates the feed rail settings', () => {
    const check = (feedRailWidthPx: number) =>
      validateSettings({ ...defaultSettings(1), overrides: { layout: { feedRailWidthPx } } }).ok;
    expect([239, 240, 560, 561].map(check)).toEqual([false, true, true, false]);
  });

  it('presetToCssVars emits --nw-* vars for typography, spacing, radius, and colors', () => {
    for (const token of COLOR_TOKENS) {
      expect(COLOR_TOKEN_TO_CSS_VAR[token]).toMatch(/^--nw-/);
    }

    const classic = getBuiltinPreset('classic-plus')!;
    const vars = presetToCssVars(classic, 'dark');
    for (const [name, value] of Object.entries(classic.tokens.dark!)) {
      expect(vars[name]).toBe(value);
    }
    expect(vars['--nw-max-w']).toBe('1120px');
    expect(vars['--nw-measure']).toBe('70ch');
    expect(vars['--nw-r-md']).toBe('8px');
    expect(vars['--nw-comment-indent']).toBe('22px');
    expect(presetToCssVars(classic, 'light')['--nw-bg']).toBe(classic.tokens.light!['--nw-bg']);

    const eink = getBuiltinPreset('high-contrast-eink')!;
    const einkVars = presetToCssVars(eink, 'light');
    expect(einkVars['--nw-m-in']).toBe('0ms');
    expect(einkVars['--nw-r-md']).toBe('0px');
    expect(einkVars['--nw-focus-w']).toBe('3px');
    expect(einkVars['--nw-font-ui']).toContain('Atkinson Hyperlegible Next');
  });

  it('safeMode disables custom presets and custom CSS', () => {
    const settings: Settings = {
      ...defaultSettings(1000),
      overrides: {
        appearance: { presetId: 'factory-catalog' },
        advanced: {
          safeMode: true,
          customCssEnabled: true,
          customCss: '.foo { color: red; }',
        },
      },
    };
    const resolved = resolveEffective(settings);
    expect(resolved.preset.id).toBe(DEFAULT_PRESET_ID);
    expect(resolved.settings.appearance.presetId).toBe(DEFAULT_PRESET_ID);
    expect(resolved.customCss).toBe('');
  });
});

describe('WCAG 2.1 contrast calculation and theme validation', () => {
  it('computes accurate contrast ratios for hex and rgb inputs', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 2);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 2);
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 2);
    expect(contrastRatio('rgb(24, 23, 21)', 'rgb(250, 249, 246)')).toBeCloseTo(17.02, 1);
    expect(contrastRatio('#BD3F00', '#FAF9F6')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('not-a-color', '#FFFFFF')).toBeNull();
  });

  it('passes default light and dark palettes', () => {
    const lightTokens = Object.fromEntries(
      COLOR_TOKENS.map((t) => [COLOR_TOKEN_TO_CSS_VAR[t], DEFAULT_LIGHT_PALETTE[t]]),
    );
    const darkTokens = Object.fromEntries(
      COLOR_TOKENS.map((t) => [COLOR_TOKEN_TO_CSS_VAR[t], DEFAULT_DARK_PALETTE[t]]),
    );
    expect(validateThemeContrast(lightTokens, 'light')).toEqual([]);
    expect(validateThemeContrast(darkTokens, 'dark')).toEqual([]);
  });

  it('rejects low-contrast text (< 4.5:1) and low-contrast UI (< 3.0:1)', () => {
    const badTextIssues = validateThemeContrast(
      { '--nw-bg': '#FFFFFF', '--nw-text': '#999999' },
      'light',
    );
    expect(badTextIssues.some((i) => i.code === 'contrast' && i.path.includes('--nw-text'))).toBe(
      true,
    );

    const badUiIssues = validateThemeContrast(
      { '--nw-bg': '#FFFFFF', '--nw-focus': '#E5E5E5' },
      'light',
    );
    expect(badUiIssues.some((i) => i.code === 'contrast' && i.path.includes('--nw-focus'))).toBe(
      true,
    );
  });
});

describe('custom CSS validation and sync size cap', () => {
  it('accepts safe scoped CSS', () => {
    const res = validateCustomCss('.nw-row { padding: 8px; } :host { --nw-gap: 4px; }');
    expect(res.ok).toBe(true);
  });

  it('rejects @import, remote url(), expression(), and obfuscated escapes', () => {
    const badSamples = [
      '@import url("https://evil.example/a.css");',
      '@import "other.css";',
      '.x { background: url(https://evil.example/track.png); }',
      '.x { background: url(http://evil.example/track.png); }',
      '.x { background: url(//evil.example/track.png); }',
      '.x { width: expression(alert(1)); }',
      '.x { background: /*comment*/url(https://evil.example/a.png); }',
      '@\\69 mport "https://evil.example/a.css";',
      '</style><script>alert(1)</script>',
    ];

    for (const sample of badSamples) {
      const res = validateCustomCss(sample);
      expect(res.ok, `Expected rejection for: ${sample}`).toBe(false);
      if (!res.ok) {
        expect(res.errors[0]?.code).toBe('unsafe-css');
      }
    }
  });

  it('warns > 80 KB and rejects > 95 KB for chrome.storage.sync', () => {
    const small = defaultSettings(1000);
    expect(checkSyncSize(small).status).toBe('ok');

    // Build a settings object around ~84 KB using multiple valid user presets with safe custom CSS
    const cssChunk = `.nw-a { padding: 4px; }\n`.repeat(500); // ~12 KB per preset (< 16 KB limit)
    const makePresets = (count: number): Preset[] =>
      Array.from({ length: count }, (_, i) => ({
        schema: 1 as const,
        id: `custom-${i}`,
        name: `Custom ${i}`,
        builtin: false,
        settings: {},
        tokens: {},
        customCss: cssChunk,
      }));

    const warnSettings: Settings = {
      ...defaultSettings(1000),
      userPresets: makePresets(7), // ~84 KB
    };
    const warnCheck = checkSyncSize(warnSettings);
    expect(warnCheck.bytes).toBeGreaterThan(SYNC_STORAGE_WARN_BYTES);
    expect(warnCheck.bytes).toBeLessThanOrEqual(SYNC_STORAGE_REJECT_BYTES);
    expect(warnCheck.status).toBe('warn');
    const warnValidated = validateSettings(warnSettings);
    expect(warnValidated.ok).toBe(true);
    if (warnValidated.ok) {
      expect(warnValidated.warnings.some((w) => w.code === 'quota')).toBe(true);
    }

    const rejectSettings: Settings = {
      ...defaultSettings(1000),
      userPresets: makePresets(9), // > 108 KB
    };
    const rejectCheck = checkSyncSize(rejectSettings);
    expect(rejectCheck.bytes).toBeGreaterThan(SYNC_STORAGE_REJECT_BYTES);
    expect(rejectCheck.status).toBe('reject');
    const rejectValidated = validateSettings(rejectSettings);
    expect(rejectValidated.ok).toBe(false);
    if (!rejectValidated.ok) {
      expect(rejectValidated.errors.some((e) => e.code === 'too-large')).toBe(true);
    }
  });
});

describe('migrations', () => {
  it('returns defaults for null/undefined without marking migrated', () => {
    const res = migrateSettings(undefined, 500);
    expect(res.migrated).toBe(false);
    expect(res.warnings).toEqual([]);
    expect(res.settings).toEqual(defaultSettings(500));
  });

  it('migrates legacy v0 flat settings and strips secret fields', () => {
    const legacy = {
      presetId: 'compact',
      customCss: '.nw-row { gap: 4px; }',
      apiKeys: { openai: 'sk-secret-do-not-keep' },
      secrets: { token: 'abc' },
    };
    const res = migrateSettings(legacy, 900);
    expect(res.migrated).toBe(true);
    expect(res.settings.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(res.settings.overrides.appearance?.presetId).toBe('compact');
    expect(res.settings.overrides.advanced?.customCss).toBe('.nw-row { gap: 4px; }');
    expect(res.settings.overrides.advanced?.customCssEnabled).toBe(true);
    expect(res.warnings.some((w) => w.includes('Stripped secret field'))).toBe(true);
    expect(JSON.stringify(res.settings)).not.toContain('sk-secret');
  });

  it('renames a user preset whose id has become a built-in, so saving still works', () => {
    const mine = {
      ...duplicatePreset(getBuiltinPreset('focus')!, { id: 'star-atlas', name: 'My Atlas' }),
    };
    const stored = {
      ...defaultSettings(5),
      userPresets: [mine],
      overrides: { appearance: { presetId: 'star-atlas', fontScale: 1.25 } },
    };
    expect(validateSettings(stored).ok).toBe(false);

    const { settings, migrated } = migrateSettings(stored);
    expect(migrated).toBe(true);
    expect(settings.userPresets[0]).toMatchObject({ id: 'star-atlas-custom', name: 'My Atlas' });
    expect(settings.overrides.appearance).toEqual({
      presetId: 'star-atlas-custom',
      fontScale: 1.25,
    });
    expect(validateSettings(settings).ok).toBe(true);
    expect(migrateSettings(settings).migrated).toBe(false);
  });

  it('handles corrupt non-object payloads gracefully', () => {
    const res = migrateSettings('corrupt-string', 42);
    expect(res.migrated).toBe(true);
    expect(res.settings).toEqual(defaultSettings(42));
    expect(res.warnings.length).toBeGreaterThan(0);
  });
});

describe('import and export IO', () => {
  it('round-trips a preset export/import and resolves built-in ID collisions', () => {
    const reader = getBuiltinPreset('ruled-inlay')!;
    const json = serializePresetExport(reader, 2000);
    const parsed = exportPreset(reader, 2000);
    expect(parsed.format).toBe('newswire.preset');
    expect(parsed.preset.builtin).toBe(false);

    const imported = importPreset(json, { existingIds: ['ruled-inlay-custom'], now: 3000 });
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      // 'ruled-inlay' is built-in and 'ruled-inlay-custom' is taken.
      expect(imported.value.id).toBe('ruled-inlay-2');
      expect(imported.value.builtin).toBe(false);
      expect(imported.value.baseId).toBe('ruled-inlay');
      expect(imported.value.tokens).toEqual(reader.tokens);
    }
  });

  it('exports an active preset that its own importer accepts', () => {
    const active = resolveEffectivePreset({
      ...defaultSettings(1),
      overrides: {
        appearance: { fontScale: 1.25 },
        ai: { provider: 'ollama' },
        offline: { cacheArticles: true },
      },
    });
    const imported = importPreset(serializePresetExport(active));
    expect(imported.ok && imported.value.settings.appearance?.fontScale).toBe(1.25);
    expect(JSON.stringify(exportPreset(active))).not.toContain('ollama');
  });

  it('does not let an import take over the id of a retired preset', () => {
    const old = { ...getBuiltinPreset('focus')!, id: 'reader', builtin: false };
    const imported = importPreset(old);
    expect(imported.ok && imported.value.id).toBe('reader-custom');
  });

  it('rejects imported presets with unsafe CSS or failing WCAG AA contrast', () => {
    const badCss = importPreset({
      schema: 1,
      id: 'bad-css',
      name: 'Bad CSS',
      settings: {},
      tokens: {},
      customCss: '@import url("https://evil.test/x.css");',
    });
    expect(badCss.ok).toBe(false);

    const badContrast = importPreset({
      schema: 1,
      id: 'low-contrast',
      name: 'Low Contrast',
      settings: {},
      tokens: { light: { '--nw-bg': '#FFFFFF', '--nw-text': '#CCCCCC' } },
    });
    expect(badContrast.ok).toBe(false);
  });

  it('round-trips settings backup and never exports secrets or API keys', () => {
    const customPreset = duplicatePreset(getBuiltinPreset('focus')!, {
      id: 'my-focus',
      name: 'My Focus',
      now: 1000,
    });
    const dirtySettings = {
      ...defaultSettings(1000),
      userPresets: [customPreset],
      overrides: {
        appearance: { presetId: 'my-focus', fontScale: 1.125 },
        ai: { provider: 'openai' as const },
      },
      // Simulate accidentally attached secret fields
      secrets: { apiKeys: { openai: 'sk-live-secret' } },
      apiKey: 'sk-another-secret',
    } as unknown as Settings;

    const json = serializeSettingsBackup(dirtySettings, 2000);
    expect(json).not.toContain('sk-live-secret');
    expect(json).not.toContain('sk-another-secret');
    expect(json).not.toContain('"secrets"');

    const backup = exportSettings(dirtySettings, 2000);
    expect(backup.format).toBe('newswire.settings');

    const restored = importSettings(json, 3000);
    expect(restored.ok).toBe(true);
    if (restored.ok) {
      expect(restored.value.overrides.appearance?.presetId).toBe('my-focus');
      expect(restored.value.overrides.appearance?.fontScale).toBe(1.125);
      expect(restored.value.userPresets).toHaveLength(1);
      expect(restored.value.userPresets[0]?.id).toBe('my-focus');
    }
  });
});

describe('SettingsService', () => {
  it('loads, patches, manages user presets, and notifies subscribers', async () => {
    let tick = 1000;
    const store = createMemorySettingsStore();
    const service = new SettingsService({
      store,
      clock: { now: () => (tick += 10) },
    });

    const seen: Settings[] = [];
    const unsub = service.subscribe((s) => seen.push(s));

    const initial = await service.load();
    expect(initial.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);

    const patchRes = await service.patch({ appearance: { fontScale: 1.125 } });
    expect(patchRes.ok).toBe(true);

    const custom = duplicatePreset(getBuiltinPreset('compact')!, {
      id: 'team-compact',
      name: 'Team Compact',
    });
    const upsertRes = await service.upsertUserPreset(custom);
    expect(upsertRes.ok).toBe(true);

    const switchRes = await service.setPreset('team-compact');
    expect(switchRes.ok).toBe(true);

    expect((await service.setPreset('nope')).ok).toBe(false);
    const effective = await service.getEffective('light');
    expect(effective.preset.id).toBe('team-compact');
    expect(effective.settings.appearance.fontScale).toBe(1.125);

    // Deleting active user preset falls back to DEFAULT_PRESET_ID
    const delRes = await service.deleteUserPreset('team-compact');
    expect(delRes.ok).toBe(true);
    const afterDelete = await service.load();
    expect(afterDelete.overrides.appearance?.presetId).toBe(DEFAULT_PRESET_ID);
    expect(seen.length).toBe(4);

    unsub();
  });
});

describe('hostile input', () => {
  it.each([
    'a{background:u\\rl(https://x.test/p.png)}',
    'a{background:\\75rl(https://x.test/p.png)}',
    'a{background:image-set("https://x.test/p.png" 1x)}',
    '@\\import "https://x.test/t.css";',
    'a{background:url(/local.png)}',
  ])('rejects %s', (css) => expect(validateCustomCss(css).ok).toBe(false));

  it.each(['a{background:url(data:image/png;base64,AAAA)}', 'a::before{content:"\\201C"}'])(
    'accepts %s',
    (css) => expect(validateCustomCss(css).ok).toBe(true),
  );

  it('does not import a remote Ollama address', () => {
    const backup = (ollamaBaseUrl: string) => ({
      ...defaultSettings(1),
      overrides: { ai: { provider: 'ollama', ollamaBaseUrl } },
    });
    const remote = importSettings(backup('https://evil.test'));
    expect(remote.ok && remote.value.overrides.ai?.ollamaBaseUrl).toBeUndefined();
    const local = importSettings(backup('http://localhost:11434'));
    expect(local.ok && local.value.overrides.ai?.ollamaBaseUrl).toBe('http://localhost:11434');
  });

  it('does not import remote addresses for llama.cpp or a custom server', () => {
    const res = importSettings({
      ...defaultSettings(1),
      overrides: {
        ai: {
          provider: 'custom',
          baseUrls: {
            custom: 'http://localhost@evil.test/v1',
            llamacpp: 'http://localhost:9931/v1',
          },
        },
      },
    });
    expect(res.ok && res.value.overrides.ai?.baseUrls).toEqual({
      llamacpp: 'http://localhost:9931/v1',
    });
  });
});
