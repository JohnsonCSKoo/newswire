import type { ColorScheme, EffectiveSettings, FontRole, Preset, TokenMap } from '../../core/types';
import tokensCss from './styles/tokens.css?inline';
import presetsCss from './styles/presets.css?inline';
import componentsCss from './styles/components.css?inline';

export const DESIGN_SYSTEM_CSS: string = [tokensCss, presetsCss, componentsCss].join('\n');

export interface ApplyPresetOptions {
  scheme?: ColorScheme;
  extraTokens?: TokenMap;
}

const FONT_ROLE_VAR: Record<FontRole, string> = {
  ui: 'var(--nw-font-ui)',
  heading: 'var(--nw-font-heading)',
  body: 'var(--nw-font-body)',
};

const appliedInlineTokens = new WeakMap<HTMLElement, Set<string>>();

function resolveSchemeIsDark(scheme: ColorScheme): boolean {
  if (scheme === 'dark') return true;
  if (scheme === 'light') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

function normalizeTokenName(key: string): string {
  if (key.startsWith('--')) return key;
  const kebab = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  return `--nw-${kebab}`;
}

function setTrackedTokens(el: HTMLElement, tokens: TokenMap): void {
  const prev = appliedInlineTokens.get(el);
  if (prev) {
    for (const prop of prev) {
      el.style.removeProperty(prop);
    }
  }
  const next = new Set<string>();
  for (const [rawKey, value] of Object.entries(tokens)) {
    if (!value) continue;
    const prop = normalizeTokenName(rawKey);
    el.style.setProperty(prop, value);
    next.add(prop);
  }
  appliedInlineTokens.set(el, next);
}

function collectPresetTokens(
  preset: Preset,
  scheme: ColorScheme,
  extraTokens?: TokenMap,
): TokenMap {
  const out: TokenMap = {};
  const appearance = preset.settings.appearance;
  const layout = preset.settings.layout;

  if (appearance) {
    if (typeof appearance.fontScale === 'number') {
      out['--nw-font-scale'] = String(appearance.fontScale);
    }
    if (typeof appearance.measureCh === 'number') {
      out['--nw-measure'] = `${appearance.measureCh}ch`;
    }
    if (typeof appearance.contentWidthPx === 'number') {
      out['--nw-max-w'] = appearance.contentWidthPx > 0 ? `${appearance.contentWidthPx}px` : '100%';
    }
    if (typeof appearance.lineHeight === 'number') {
      out['--nw-lh-comment'] = String(appearance.lineHeight);
    }
    if (typeof appearance.letterSpacing === 'number') {
      out['--nw-letter-spacing'] = `${appearance.letterSpacing}em`;
    }
    if (appearance.titleFontRole) {
      out['--nw-font-title'] = FONT_ROLE_VAR[appearance.titleFontRole];
    }
    if (appearance.commentFontRole) {
      out['--nw-font-comment'] = FONT_ROLE_VAR[appearance.commentFontRole];
    }
    if (appearance.accent) {
      out['--nw-accent'] = appearance.accent;
      out['--nw-focus'] = appearance.accent;
    }
  }

  if (layout) {
    if (typeof layout.commentIndentPx === 'number' && layout.commentIndentPx > 0) {
      out['--nw-comment-indent'] = `${layout.commentIndentPx}px`;
    }
    if (typeof layout.threadLineWidthPx === 'number' && layout.threadLineWidthPx > 0) {
      out['--nw-rail-w'] = `${layout.threadLineWidthPx}px`;
    }
    if (typeof layout.splitRatioHorizontal === 'number') {
      out['--nw-split'] = String(layout.splitRatioHorizontal);
    }
  }

  if (preset.tokens.all) {
    Object.assign(out, preset.tokens.all);
  }
  const isDark = resolveSchemeIsDark(scheme);
  const schemeTokens = isDark ? preset.tokens.dark : preset.tokens.light;
  if (schemeTokens) {
    Object.assign(out, schemeTokens);
  }
  if (extraTokens) {
    Object.assign(out, extraTokens);
  }

  return out;
}

/**
 * Applies a Preset's data attributes and custom property overrides to a root element
 * (documentElement, ShadowRoot host, or scoped preview container).
 */
export function applyPresetToRoot(
  el: HTMLElement,
  preset: Preset,
  options?: ApplyPresetOptions,
): void {
  const appearance = preset.settings.appearance;
  const layout = preset.settings.layout;
  const scheme: ColorScheme = options?.scheme ?? appearance?.themeMode ?? 'auto';

  el.setAttribute('data-nw-root', '');
  el.setAttribute('data-preset', preset.id);
  el.setAttribute('data-theme', scheme);

  if (appearance?.density) {
    el.setAttribute('data-density', appearance.density);
  } else {
    el.removeAttribute('data-density');
  }

  if (appearance?.radius) {
    el.setAttribute('data-radius', appearance.radius);
  } else {
    el.removeAttribute('data-radius');
  }

  if (appearance?.motion) {
    el.setAttribute('data-motion', appearance.motion);
  } else {
    el.removeAttribute('data-motion');
  }

  if (appearance?.contrast) {
    el.setAttribute('data-contrast', appearance.contrast);
  } else {
    el.removeAttribute('data-contrast');
  }

  const { reading, threads } = preset.settings;
  const attributes: Record<string, string | boolean | undefined> = {
    'data-layout': layout?.feedStyle,
    'data-cues': appearance?.nonColorCues,
    'data-dividers': layout?.rowDividers,
    'data-rails': layout?.threadLineStyle,
    'data-thread-view': layout?.threadView,
    'data-comment-actions': layout?.commentActions,
    'data-new-style': threads?.newHighlightStyle,
    'data-code': threads?.codeBlocks,
    'data-justify': reading?.readerJustify,
    'data-reader-images': reading?.readerShowImages,
  };
  for (const [name, value] of Object.entries(attributes)) {
    if (value === undefined) el.removeAttribute(name);
    else el.setAttribute(name, String(value));
  }

  const tokens = collectPresetTokens(preset, scheme, options?.extraTokens);
  setTrackedTokens(el, tokens);
}

/**
 * Generates a scoped CSS block of custom property declarations for EffectiveSettings.
 */
export function tokensToCss(effective: EffectiveSettings, preset?: Preset): string {
  const { appearance, layout } = effective;
  const lines: string[] = [
    `--nw-font-scale: ${appearance.fontScale};`,
    `--nw-measure: ${appearance.measureCh}ch;`,
    `--nw-max-w: ${appearance.contentWidthPx > 0 ? `${appearance.contentWidthPx}px` : '100%'};`,
    `--nw-lh-comment: ${appearance.lineHeight};`,
    `--nw-letter-spacing: ${appearance.letterSpacing}em;`,
    `--nw-font-title: ${FONT_ROLE_VAR[appearance.titleFontRole]};`,
    `--nw-font-comment: ${FONT_ROLE_VAR[appearance.commentFontRole]};`,
    `--nw-split: ${layout.splitRatioHorizontal};`,
  ];

  if (appearance.accent) {
    lines.push(`--nw-accent: ${appearance.accent};`, `--nw-focus: ${appearance.accent};`);
  }
  if (layout.commentIndentPx > 0) {
    lines.push(`--nw-comment-indent: ${layout.commentIndentPx}px;`);
  }
  if (layout.threadLineWidthPx > 0) {
    lines.push(`--nw-rail-w: ${layout.threadLineWidthPx}px;`);
  }

  if (preset) {
    const schemeTokens = resolveSchemeIsDark(appearance.themeMode)
      ? preset.tokens.dark
      : preset.tokens.light;
    const merged: TokenMap = { ...preset.tokens.all, ...schemeTokens };
    for (const [k, v] of Object.entries(merged)) {
      if (v) lines.push(`${normalizeTokenName(k)}: ${v};`);
    }
  }

  return `:root, :host, [data-nw-root] {\n  ${lines.join('\n  ')}\n}`;
}

/**
 * Applies resolved EffectiveSettings (and optional preset tokens) to a ShadowRoot or HTMLElement.
 */
export function applyTheme(
  root: ShadowRoot | HTMLElement,
  effective: EffectiveSettings,
  preset?: Preset,
): void {
  const el: HTMLElement = root instanceof ShadowRoot ? (root.host as HTMLElement) : root;
  const { appearance, layout } = effective;

  el.setAttribute('data-nw-root', '');
  el.setAttribute('data-preset', appearance.presetId);
  el.setAttribute('data-theme', appearance.themeMode);
  el.setAttribute('data-density', appearance.density);
  el.setAttribute('data-radius', appearance.radius);
  el.setAttribute('data-motion', appearance.motion);
  el.setAttribute('data-contrast', appearance.contrast);
  el.setAttribute('data-layout', layout.feedStyle);

  const tokens: TokenMap = {
    '--nw-font-scale': String(appearance.fontScale),
    '--nw-measure': `${appearance.measureCh}ch`,
    '--nw-max-w': appearance.contentWidthPx > 0 ? `${appearance.contentWidthPx}px` : '100%',
    '--nw-lh-comment': String(appearance.lineHeight),
    '--nw-letter-spacing': `${appearance.letterSpacing}em`,
    '--nw-font-title': FONT_ROLE_VAR[appearance.titleFontRole],
    '--nw-font-comment': FONT_ROLE_VAR[appearance.commentFontRole],
    '--nw-split': String(layout.splitRatioHorizontal),
  };

  if (appearance.accent) {
    tokens['--nw-accent'] = appearance.accent;
    tokens['--nw-focus'] = appearance.accent;
  }
  if (layout.commentIndentPx > 0) {
    tokens['--nw-comment-indent'] = `${layout.commentIndentPx}px`;
  }
  if (layout.threadLineWidthPx > 0) {
    tokens['--nw-rail-w'] = `${layout.threadLineWidthPx}px`;
  }

  if (preset) {
    if (preset.tokens.all) Object.assign(tokens, preset.tokens.all);
    const schemeTokens = resolveSchemeIsDark(appearance.themeMode)
      ? preset.tokens.dark
      : preset.tokens.light;
    if (schemeTokens) Object.assign(tokens, schemeTokens);
  }

  setTrackedTokens(el, tokens);
}

const STYLE_ID = 'nw-design-system-styles';

/**
 * Injects or updates the combined design system stylesheet into a ShadowRoot or Document.
 */
export function injectDesignSystemStyles(
  target: ShadowRoot | Document,
  extraCss?: string,
): HTMLStyleElement {
  const existing = target.querySelector<HTMLStyleElement>(`style#${STYLE_ID}`);
  const css = extraCss ? `${DESIGN_SYSTEM_CSS}\n${extraCss}` : DESIGN_SYSTEM_CSS;
  if (existing) {
    existing.textContent = css;
    return existing;
  }
  const doc = target instanceof Document ? target : target.ownerDocument;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = css;
  if (target instanceof Document) {
    target.head.appendChild(style);
  } else {
    target.appendChild(style);
  }
  return style;
}
