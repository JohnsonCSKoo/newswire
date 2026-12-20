/**
 * Resolution of `defaults < active preset < user overrides` into effective
 * settings, effective preset, and `--nw-*` CSS custom properties matching
 * `docs/design/tokens.css`.
 */

import type {
  ColorToken,
  Density,
  EffectiveSettings,
  FontRole,
  MotionLevel,
  Preset,
  RadiusScale,
  Settings,
  SettingsGroupId,
  SettingsPatch,
  TokenMap,
} from '../types';
import { pickAccentText } from './contrast';
import {
  DEFAULT_KEYMAP,
  DEFAULT_PRESET_ID,
  defaultSettingsValues,
  resolveFontStack,
} from './defaults';
import { deepClone } from './issues';
import { findPreset, getBuiltinPreset } from './presets';

/** Unknown ids fall back to the default preset; retired ids resolve to their successor. */
function findActivePreset(settings: Settings): Preset {
  const requestedId = settings.overrides.appearance?.presetId ?? DEFAULT_PRESET_ID;
  return findPreset(requestedId, settings.userPresets) ?? getBuiltinPreset(DEFAULT_PRESET_ID)!;
}

/** 1:1 mapping from `COLOR_TOKENS` in `src/core/types.ts` to `--nw-*` CSS custom properties. */
export const COLOR_TOKEN_TO_CSS_VAR: Readonly<Record<ColorToken, string>> = {
  bg: '--nw-bg',
  surface: '--nw-surface',
  surfaceRaised: '--nw-surface-raised',
  text: '--nw-text',
  textMuted: '--nw-text-muted',
  accent: '--nw-accent',
  accentText: '--nw-accent-text',
  link: '--nw-link',
  linkVisited: '--nw-link-visited',
  border: '--nw-border',
  highlight: '--nw-highlight',
  danger: '--nw-danger',
  success: '--nw-success',
  focus: '--nw-focus',
};

const DENSITY_VARS: Readonly<Record<Density, TokenMap>> = {
  compact: {
    '--nw-density': '0.75',
    '--nw-row-py': '6px',
    '--nw-row-px': '12px',
    '--nw-row-gap': '4px',
    '--nw-card-pad': '12px',
    '--nw-section-gap': '16px',
    '--nw-nav-h': '44px',
    '--nw-comment-indent': '16px',
    '--nw-comment-gap': '8px',
    '--nw-rail-w': '1px',
  },
  comfortable: {
    '--nw-density': '1',
    '--nw-row-py': '12px',
    '--nw-row-px': '16px',
    '--nw-row-gap': '6px',
    '--nw-card-pad': '16px',
    '--nw-section-gap': '24px',
    '--nw-nav-h': '52px',
    '--nw-comment-indent': '20px',
    '--nw-comment-gap': '12px',
    '--nw-rail-w': '2px',
  },
  spacious: {
    '--nw-density': '1.3',
    '--nw-row-py': '18px',
    '--nw-row-px': '20px',
    '--nw-row-gap': '8px',
    '--nw-card-pad': '20px',
    '--nw-section-gap': '32px',
    '--nw-nav-h': '56px',
    '--nw-comment-indent': '26px',
    '--nw-comment-gap': '18px',
    '--nw-rail-w': '2px',
  },
};

const RADIUS_VARS: Readonly<Record<RadiusScale, TokenMap>> = {
  none: {
    '--nw-r-xs': '0px',
    '--nw-r-sm': '0px',
    '--nw-r-md': '0px',
    '--nw-r-lg': '0px',
    '--nw-r-btn': '0px',
  },
  sm: {
    '--nw-r-xs': '2px',
    '--nw-r-sm': '4px',
    '--nw-r-md': '4px',
    '--nw-r-lg': '6px',
    '--nw-r-btn': '4px',
  },
  md: {
    '--nw-r-xs': '4px',
    '--nw-r-sm': '6px',
    '--nw-r-md': '8px',
    '--nw-r-lg': '12px',
    '--nw-r-btn': '6px',
  },
  lg: {
    '--nw-r-xs': '6px',
    '--nw-r-sm': '8px',
    '--nw-r-md': '12px',
    '--nw-r-lg': '16px',
    '--nw-r-btn': '8px',
  },
};

/**
 * Preset tokens win over the values its settings imply, so a setting the user changed
 * themselves has to take the matching tokens out of the way to have any effect.
 */
function dropOverriddenTokens(tokens: Preset['tokens'], overrides: SettingsPatch): void {
  const { appearance, layout, reading } = overrides;
  const drop = [
    ...(appearance?.density ? Object.keys(DENSITY_VARS[appearance.density] ?? {}) : []),
    ...(appearance?.radius ? Object.keys(RADIUS_VARS[appearance.radius] ?? {}) : []),
    ...(appearance?.lineHeight !== undefined ? ['--nw-lh-comment'] : []),
    ...(reading?.readerLineHeight !== undefined ? ['--nw-lh-read'] : []),
    ...(layout?.commentIndentPx !== undefined ? ['--nw-comment-indent'] : []),
    ...(layout?.threadLineWidthPx !== undefined ? ['--nw-rail-w'] : []),
  ];
  for (const map of [tokens.all, tokens.light, tokens.dark]) {
    if (map) for (const name of drop) delete map[name];
  }
}

function motionVars(motion: MotionLevel): TokenMap {
  if (motion === 'reduced' || motion === 'off') {
    return {
      '--nw-m-in': '0ms',
      '--nw-m-out': '0ms',
      '--nw-m-press': '0ms',
      '--nw-m-card': '0ms',
      '--nw-m-panel': '0ms',
      '--nw-m-enter': '0ms',
    };
  }
  return {};
}

function fontRoleVar(role: FontRole): string {
  if (role === 'heading') return 'var(--nw-font-heading)';
  if (role === 'body') return 'var(--nw-font-body)';
  return 'var(--nw-font-ui)';
}

function applyPatch(target: EffectiveSettings, patch: SettingsPatch | undefined): void {
  if (!patch) return;
  const groups = Object.keys(patch) as SettingsGroupId[];
  for (const group of groups) {
    const groupPatch = patch[group];
    if (!groupPatch || typeof groupPatch !== 'object') continue;
    const dest = target[group] as unknown as Record<string, unknown>;
    for (const [field, value] of Object.entries(groupPatch)) {
      if (value === undefined) continue;
      if (
        group === 'reading' &&
        field === 'autoOpen' &&
        typeof value === 'object' &&
        value !== null
      ) {
        dest[field] = { ...(dest[field] as Record<string, unknown>), ...deepClone(value) };
      } else if (
        group === 'keyboard' &&
        field === 'keymap' &&
        typeof value === 'object' &&
        value !== null
      ) {
        dest[field] = { ...(dest[field] as Record<string, unknown>), ...deepClone(value) };
      } else {
        dest[field] = deepClone(value);
      }
    }
  }
}

function mergePatches(base: SettingsPatch, overlay: SettingsPatch): SettingsPatch {
  const out = deepClone(base);
  const groups = Object.keys(overlay) as SettingsGroupId[];
  for (const group of groups) {
    const groupOverlay = overlay[group];
    if (!groupOverlay || typeof groupOverlay !== 'object') continue;
    const existing = (out[group] ?? {}) as Record<string, unknown>;
    const merged: Record<string, unknown> = { ...existing };
    for (const [field, value] of Object.entries(groupOverlay)) {
      if (value !== undefined) {
        merged[field] = deepClone(value);
      }
    }
    (out as Record<string, unknown>)[group] = merged;
  }
  return out;
}

/**
 * Resolves the active preset from `settings` and merges `settings.overrides`
 * on top of it, returning a single merged `Preset`.
 * In `safeMode`, falls back to the built-in default preset with no custom CSS.
 */
export function resolveEffectivePreset(settings: Settings): Preset {
  const safeMode = settings.overrides.advanced?.safeMode === true;
  if (safeMode) {
    const fallback = getBuiltinPreset(DEFAULT_PRESET_ID)!;
    return {
      ...fallback,
      customCss: undefined,
    };
  }

  const active = findActivePreset(settings);
  const mergedSettings = mergePatches(active.settings, settings.overrides);
  mergedSettings.appearance = { ...mergedSettings.appearance, presetId: active.id };
  const tokens = deepClone(active.tokens);
  dropOverriddenTokens(tokens, settings.overrides);

  // Reflect explicit accent override into tokens.all
  const accentOverride = settings.overrides.appearance?.accent;
  if (accentOverride && accentOverride.trim() !== '') {
    tokens.all = {
      ...(tokens.all ?? {}),
      '--nw-accent': accentOverride,
      '--nw-focus': accentOverride,
      '--nw-accent-text': pickAccentText(accentOverride),
    };
  }

  return {
    ...active,
    settings: mergedSettings,
    tokens,
  };
}

/**
 * Resolves `DEFAULT_SETTINGS_VALUES < active preset < settings.overrides`
 * into a complete `EffectiveSettings` object.
 */
export function resolveSettings(settings: Settings): EffectiveSettings {
  const effective = defaultSettingsValues();
  // Seed default keymap so overrides merge cleanly on top of it
  effective.keyboard.keymap = deepClone(DEFAULT_KEYMAP) as Record<string, string[]>;

  const safeMode = settings.overrides.advanced?.safeMode === true;
  const active = safeMode ? undefined : findActivePreset(settings);
  applyPatch(effective, active?.settings);
  applyPatch(effective, settings.overrides);
  // The stored id may be retired or deleted, and a copied preset still carries its source's id.
  effective.appearance.presetId = active?.id ?? DEFAULT_PRESET_ID;

  if (safeMode) {
    effective.advanced.customCssEnabled = false;
  }

  return effective;
}

/**
 * Maps a `Preset` (its tokens + typography/spacing/radius/layout settings)
 * to `--nw-*` CSS custom properties matching `docs/design/tokens.css`.
 */
export function presetToCssVars(preset: Preset, scheme?: 'light' | 'dark'): Record<string, string> {
  const vars: Record<string, string> = {};
  const appearance = preset.settings.appearance;
  const layout = preset.settings.layout;
  const reading = preset.settings.reading;

  // 1. Density & radius hooks from preset settings
  if (appearance?.density) {
    Object.assign(vars, DENSITY_VARS[appearance.density]);
  }
  if (appearance?.radius) {
    Object.assign(vars, RADIUS_VARS[appearance.radius]);
  }
  if (appearance?.motion) {
    Object.assign(vars, motionVars(appearance.motion));
  }

  // 2. Typography & geometry from preset settings
  if (appearance?.fontUi) vars['--nw-font-ui'] = resolveFontStack(appearance.fontUi, 'sans');
  if (appearance?.fontHeading)
    vars['--nw-font-heading'] = resolveFontStack(appearance.fontHeading, 'serif');
  if (appearance?.fontBody) vars['--nw-font-body'] = resolveFontStack(appearance.fontBody, 'serif');
  if (appearance?.fontMono) vars['--nw-font-mono'] = resolveFontStack(appearance.fontMono, 'mono');

  if (appearance?.titleFontRole) vars['--nw-font-title'] = fontRoleVar(appearance.titleFontRole);
  if (appearance?.commentFontRole)
    vars['--nw-font-comment'] = fontRoleVar(appearance.commentFontRole);
  if (reading?.readerFontRole) vars['--nw-font-article'] = fontRoleVar(reading.readerFontRole);

  if (appearance?.titleScale !== undefined)
    vars['--nw-title-scale'] = String(appearance.titleScale);
  if (appearance?.commentScale !== undefined)
    vars['--nw-comment-scale'] = String(appearance.commentScale);
  if (reading?.readerScale !== undefined) vars['--nw-reader-scale'] = String(reading.readerScale);
  if (reading?.readerParagraphSpacing !== undefined)
    vars['--nw-reader-paragraph-gap'] = `${reading.readerParagraphSpacing}em`;
  if (preset.settings.threads?.newHighlightColor)
    vars['--nw-new-color'] = preset.settings.threads.newHighlightColor;

  if (appearance?.fontScale !== undefined) vars['--nw-font-scale'] = String(appearance.fontScale);
  if (appearance?.lineHeight !== undefined) vars['--nw-lh-comment'] = String(appearance.lineHeight);
  if (reading?.readerLineHeight !== undefined)
    vars['--nw-lh-read'] = String(reading.readerLineHeight);
  if (appearance?.letterSpacing !== undefined)
    vars['--nw-letter-spacing'] = `${appearance.letterSpacing}em`;
  if (appearance?.measureCh !== undefined) vars['--nw-measure'] = `${appearance.measureCh}ch`;
  if (appearance?.contentWidthPx !== undefined) {
    vars['--nw-max-w'] =
      appearance.contentWidthPx === 0 ? '100%' : `${appearance.contentWidthPx}px`;
  }

  // 3. Layout geometry
  if (layout?.commentIndentPx && layout.commentIndentPx > 0) {
    vars['--nw-comment-indent'] = `${layout.commentIndentPx}px`;
  }
  if (layout?.maxIndentLevels !== undefined) {
    vars['--nw-comment-max-depth'] = String(layout.maxIndentLevels);
  }
  if (layout?.threadLineWidthPx && layout.threadLineWidthPx > 0) {
    vars['--nw-rail-w'] = `${layout.threadLineWidthPx}px`;
  }
  if (layout?.threadLineColor) vars['--nw-rail-mono'] = layout.threadLineColor;
  if (layout?.splitRatioHorizontal !== undefined) {
    vars['--nw-split'] = String(layout.splitRatioHorizontal);
  }
  if (layout?.depthColors && layout.depthColors.length > 0) {
    layout.depthColors.slice(0, 8).forEach((color, idx) => {
      if (color) vars[`--nw-depth-${idx}`] = color;
    });
  }

  // 4. Explicit preset tokens (`all`, then scheme-specific `light` or `dark`)
  const effectiveScheme: 'light' | 'dark' =
    scheme ?? (appearance?.themeMode === 'dark' ? 'dark' : 'light');

  if (preset.tokens.all) {
    Object.assign(vars, preset.tokens.all);
  }
  const schemeTokens = effectiveScheme === 'dark' ? preset.tokens.dark : preset.tokens.light;
  if (schemeTokens) {
    Object.assign(vars, schemeTokens);
  }

  // 5. Explicit accent override in appearance (if set)
  if (appearance?.accent && appearance.accent.trim() !== '') {
    const accent = appearance.accent;
    vars['--nw-accent'] = accent;
    vars['--nw-focus'] = accent;
    vars['--nw-lead-border'] = accent;
    vars['--nw-accent-text'] = pickAccentText(accent);
    vars['--nw-accent-hover'] =
      effectiveScheme === 'dark'
        ? `color-mix(in srgb, ${accent} 85%, #ffffff)`
        : `color-mix(in srgb, ${accent} 84%, #000000)`;
    vars['--nw-accent-subtle'] = `color-mix(in srgb, ${accent} 14%, var(--nw-surface))`;
  }

  return vars;
}

export interface EffectiveConfig {
  settings: EffectiveSettings;
  preset: Preset;
  cssVars: Record<string, string>;
  customCss: string;
}

/** One-shot resolution of settings + active preset + CSS variables + active custom CSS. */
export function resolveEffective(settings: Settings, scheme?: 'light' | 'dark'): EffectiveConfig {
  const resolvedSettings = resolveSettings(settings);
  const resolvedPreset = resolveEffectivePreset(settings);
  const effectiveScheme: 'light' | 'dark' =
    scheme ?? (resolvedSettings.appearance.themeMode === 'dark' ? 'dark' : 'light');
  const cssVars = presetToCssVars(resolvedPreset, effectiveScheme);

  const safeMode = resolvedSettings.advanced.safeMode;
  const cssParts: string[] = [];
  if (!safeMode && resolvedPreset.customCss) {
    cssParts.push(resolvedPreset.customCss);
  }
  if (
    !safeMode &&
    resolvedSettings.advanced.customCssEnabled &&
    resolvedSettings.advanced.customCss
  ) {
    cssParts.push(resolvedSettings.advanced.customCss);
  }

  return {
    settings: resolvedSettings,
    preset: resolvedPreset,
    cssVars,
    customCss: cssParts.join('\n').trim(),
  };
}
