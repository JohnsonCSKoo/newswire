import { FONT_FACES } from './fonts.generated';

const STYLE_ID = 'nw-fonts';

/** `@font-face` rules for the bundled fonts; `resolve` maps `fonts/x.woff2` to a URL. */
export function fontFaceCss(resolve: (path: string) => string): string {
  return FONT_FACES.map(
    (f) =>
      `@font-face{font-family:'${f.family}';font-style:${f.style};font-weight:${f.weight};` +
      `font-display:swap;src:url("${resolve(`fonts/${f.file}`)}") format('woff2');` +
      `unicode-range:${f.unicodeRange}}`,
  ).join('\n');
}

/**
 * Declares the bundled fonts on the document. Shadow roots ignore `@font-face`,
 * so this must go in the host page, not in the shadow stylesheet.
 */
export function injectFonts(doc: Document = document): void {
  if (doc.getElementById(STYLE_ID)) return;
  if (typeof chrome === 'undefined' || typeof chrome.runtime?.getURL !== 'function') return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = fontFaceCss((path) => chrome.runtime.getURL(path));
  (doc.head ?? doc.documentElement).append(style);
}
