/**
 * WCAG 2.1/2.2 contrast ratio calculation and theme palette validation.
 * Enforces >= 4.5:1 for normal text and >= 3.0:1 for large text / UI components.
 */

import type { ColorToken, Preset, TokenMap } from '../types';
import { DEFAULT_DARK_PALETTE, DEFAULT_LIGHT_PALETTE } from './defaults';
import { issue, type SettingsIssue } from './issues';

export const WCAG_AA_TEXT = 4.5;
export const WCAG_AA_UI = 3.0;
export const WCAG_AAA_TEXT = 7.0;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

const TOKEN_TO_VAR: Readonly<Record<ColorToken, string>> = {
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

/** Parse `#RGB`, `#RGBA`, `#RRGGBB`, or `#RRGGBBAA` hex color strings. */
export function parseHexColor(input: string): RgbColor | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('#')) return null;
  const hex = trimmed.slice(1);
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;

  if (hex.length === 3 || hex.length === 4) {
    const r = parseInt(hex[0]! + hex[0]!, 16);
    const g = parseInt(hex[1]! + hex[1]!, 16);
    const b = parseInt(hex[2]! + hex[2]!, 16);
    return { r, g, b };
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return { r, g, b };
  }
  return null;
}

/** Parse hex or `rgb(r, g, b)` / `rgb(r g b)` color strings. */
export function parseCssColor(input: string): RgbColor | null {
  const hex = parseHexColor(input);
  if (hex) return hex;

  const trimmed = input.trim().toLowerCase();
  const rgbMatch =
    /^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*[\d.%]+)?\s*\)$/.exec(
      trimmed,
    );
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    if (r <= 255 && g <= 255 && b <= 255) {
      return { r, g, b };
    }
  }
  return null;
}

function linearizeChannel(channel8Bit: number): number {
  const srgb = channel8Bit / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance in [0, 1]. */
export function relativeLuminance(rgb: RgbColor): number {
  const r = linearizeChannel(rgb.r);
  const g = linearizeChannel(rgb.g);
  const b = linearizeChannel(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * WCAG 2.1 contrast ratio between two CSS colors (hex or rgb).
 * Returns a number in [1, 21], or `null` if either color cannot be parsed.
 */
export function contrastRatio(color1: string, color2: string): number | null {
  const c1 = parseCssColor(color1);
  const c2 = parseCssColor(color2);
  if (!c1 || !c2) return null;
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

interface ContrastPairSpec {
  fg: string;
  bg: string;
  minRatio: number;
  role: 'text' | 'ui';
}

const CONTRAST_PAIRS: readonly ContrastPairSpec[] = [
  // Primary & muted text on all three surfaces
  { fg: '--nw-text', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-text', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-text', bg: '--nw-surface-raised', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-text-muted', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-text-muted', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-text-muted', bg: '--nw-surface-raised', minRatio: WCAG_AA_TEXT, role: 'text' },
  // Links
  { fg: '--nw-link', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-link', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-link-visited', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-link-visited', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  // Accent button text
  { fg: '--nw-accent-text', bg: '--nw-accent', minRatio: WCAG_AA_TEXT, role: 'text' },
  // Status text
  { fg: '--nw-danger', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-danger', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-success', bg: '--nw-bg', minRatio: WCAG_AA_TEXT, role: 'text' },
  { fg: '--nw-success', bg: '--nw-surface', minRatio: WCAG_AA_TEXT, role: 'text' },
  // UI components / focus ring (>= 3.0:1)
  { fg: '--nw-accent', bg: '--nw-bg', minRatio: WCAG_AA_UI, role: 'ui' },
  { fg: '--nw-accent', bg: '--nw-surface', minRatio: WCAG_AA_UI, role: 'ui' },
  { fg: '--nw-focus', bg: '--nw-bg', minRatio: WCAG_AA_UI, role: 'ui' },
  { fg: '--nw-focus', bg: '--nw-surface', minRatio: WCAG_AA_UI, role: 'ui' },
];

const CHECKED_COLOR_VARS = new Set<string>(Object.values(TOKEN_TO_VAR));

function baseTokensForScheme(scheme: 'light' | 'dark'): TokenMap {
  const palette = scheme === 'dark' ? DEFAULT_DARK_PALETTE : DEFAULT_LIGHT_PALETTE;
  const out: TokenMap = {};
  for (const [token, varName] of Object.entries(TOKEN_TO_VAR)) {
    out[varName] = palette[token as ColorToken];
  }
  return out;
}

/**
 * Validates all WCAG AA text (>= 4.5:1) and UI (>= 3.0:1) contrast pairs
 * for a token map layered on top of the default light or dark palette.
 */
export function validateThemeContrast(
  tokens: TokenMap,
  scheme: 'light' | 'dark',
  pathPrefix = `tokens.${scheme}`,
): SettingsIssue[] {
  const merged: TokenMap = { ...baseTokensForScheme(scheme), ...tokens };
  const issues: SettingsIssue[] = [];

  for (const pair of CONTRAST_PAIRS) {
    // Only report pairs where at least one side was customized (or if checking full palette)
    const fgColor = merged[pair.fg];
    const bgColor = merged[pair.bg];
    if (!fgColor || !bgColor) continue;

    const ratio = contrastRatio(fgColor, bgColor);
    if (ratio === null) {
      if (pair.fg in tokens) {
        issues.push(
          issue('invalid-value', `${pathPrefix}.${pair.fg}`, `Invalid color value "${fgColor}".`),
        );
      }
      if (pair.bg in tokens) {
        issues.push(
          issue('invalid-value', `${pathPrefix}.${pair.bg}`, `Invalid color value "${bgColor}".`),
        );
      }
      continue;
    }

    if (ratio < pair.minRatio) {
      const rounded = Math.round(ratio * 100) / 100;
      issues.push(
        issue(
          'contrast',
          `${pathPrefix}.${pair.fg}`,
          `Contrast ratio ${rounded}:1 between ${pair.fg} (${fgColor}) and ${pair.bg} (${bgColor}) is below WCAG AA ${pair.role === 'text' ? 'normal text' : 'UI'} minimum (${pair.minRatio}:1).`,
          {
            fg: pair.fg,
            bg: pair.bg,
            fgColor,
            bgColor,
            ratio: rounded,
            required: pair.minRatio,
            role: pair.role,
          },
        ),
      );
    }
  }

  return issues;
}

function hasColorTokens(map?: TokenMap): boolean {
  if (!map) return false;
  return Object.keys(map).some((k) => CHECKED_COLOR_VARS.has(k));
}

/** Validates contrast for a preset across its light and/or dark token overrides. */
export function validatePresetContrast(
  preset: Preset,
  pathPrefix = 'preset.tokens',
): SettingsIssue[] {
  const issues: SettingsIssue[] = [];
  const all = preset.tokens.all ?? {};
  const light = preset.tokens.light ?? {};
  const dark = preset.tokens.dark ?? {};

  const schemeMode = preset.settings.appearance?.themeMode ?? 'auto';
  const checkLight = schemeMode !== 'dark' && (hasColorTokens(all) || hasColorTokens(light));
  const checkDark = schemeMode !== 'light' && (hasColorTokens(all) || hasColorTokens(dark));

  if (checkLight) {
    issues.push(...validateThemeContrast({ ...all, ...light }, 'light', `${pathPrefix}.light`));
  }
  if (checkDark) {
    issues.push(...validateThemeContrast({ ...all, ...dark }, 'dark', `${pathPrefix}.dark`));
  }

  // Also check explicit appearance.accent override if present
  const accent = preset.settings.appearance?.accent;
  if (accent && accent.trim() !== '') {
    if (schemeMode !== 'dark') {
      issues.push(...validateAccentContrast(accent, 'light', { ...all, ...light }));
    }
    if (schemeMode !== 'light') {
      issues.push(...validateAccentContrast(accent, 'dark', { ...all, ...dark }));
    }
  }

  return issues;
}

/** Picks high-contrast `#FFFFFF` or `#111315` foreground text for a given accent color. */
export function pickAccentText(accent: string): string {
  const whiteRatio = contrastRatio('#FFFFFF', accent) ?? 0;
  const darkRatio = contrastRatio('#111315', accent) ?? 0;
  return whiteRatio >= darkRatio ? '#FFFFFF' : '#111315';
}

/** Validates a custom accent color against bg, surface, and its computed accent text. */
export function validateAccentContrast(
  accent: string,
  scheme: 'light' | 'dark',
  tokens: TokenMap = {},
  path = 'appearance.accent',
): SettingsIssue[] {
  if (!parseCssColor(accent)) {
    return [issue('invalid-value', path, `Invalid accent color "${accent}".`)];
  }
  const base = { ...baseTokensForScheme(scheme), ...tokens };
  const accentText = pickAccentText(accent);
  const issues: SettingsIssue[] = [];

  for (const bgVar of ['--nw-bg', '--nw-surface'] as const) {
    const bgColor = base[bgVar]!;
    const ratio = contrastRatio(accent, bgColor);
    if (ratio !== null && ratio < WCAG_AA_UI) {
      const rounded = Math.round(ratio * 100) / 100;
      issues.push(
        issue(
          'contrast',
          path,
          `Accent color ${accent} has ${rounded}:1 contrast on ${bgVar} (${bgColor}); WCAG AA UI requires at least ${WCAG_AA_UI}:1.`,
          {
            fg: '--nw-accent',
            bg: bgVar,
            fgColor: accent,
            bgColor,
            ratio: rounded,
            required: WCAG_AA_UI,
          },
        ),
      );
    }
  }

  const textRatio = contrastRatio(accentText, accent);
  if (textRatio !== null && textRatio < WCAG_AA_TEXT) {
    const rounded = Math.round(textRatio * 100) / 100;
    issues.push(
      issue(
        'contrast',
        path,
        `Accent color ${accent} cannot achieve ${WCAG_AA_TEXT}:1 text contrast (best ${rounded}:1 with ${accentText}).`,
        {
          fg: '--nw-accent-text',
          bg: '--nw-accent',
          fgColor: accentText,
          bgColor: accent,
          ratio: rounded,
          required: WCAG_AA_TEXT,
        },
      ),
    );
  }

  return issues;
}
