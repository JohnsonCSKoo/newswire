import { Component, render, type ComponentChildren } from 'preact';
import { createHnParser } from '@core/hn/parse';
import { resolveEffective, validateCustomCss } from '@core/settings';
import type { ParsedPage, Settings } from '@core/types';
import { DESIGN_SYSTEM_CSS, injectFonts } from '@ui/design-system';
import { FEED_UI_CSS } from '@ui/feed';
import { AI_UI_CSS } from '@ui/ai';
import { READER_UI_CSS } from '@ui/reader';
import { THREAD_UI_CSS } from '@ui/thread';
import { App } from './App';
import baseCss from './base.css?inline';
import { readEarlyThemeHint, type RuntimeClient } from './runtime-client';

export const HOST_ID = 'newswire-root';
export const PAGE_STYLE_ID = 'nw-page-hide';
export const ACTIVE_CLASS = 'nw-active';

const PAGE_HIDE_CSS = `
html.${ACTIVE_CLASS} > body > center,
html.${ACTIVE_CLASS} > body > table#hnmain {
  display: none !important;
}
html.${ACTIVE_CLASS} {
  overflow: hidden !important;
}
`.trim();

/**
 * Injects the tiny page-level stylesheet that hides original HN markup whenever
 * `html.nw-active` is present. Removing `nw-active` restores Classic HN instantly.
 */
export function ensurePageHideStyle(doc: Document = document): HTMLStyleElement {
  const existing = doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null;
  if (existing) return existing;
  const style = doc.createElement('style');
  style.id = PAGE_STYLE_ID;
  style.textContent = PAGE_HIDE_CSS;
  (doc.head ?? doc.documentElement).append(style);
  return style;
}

/**
 * Applies early theme attributes/background on `document.documentElement` at
 * `document_start` to prevent a white flash when a dark preset is active.
 */
export function applyEarlyTheme(doc: Document = document): void {
  const hint = readEarlyThemeHint();
  const root = doc.documentElement;
  if (!hint || !root) return;
  const prefersDark =
    hint.themeMode === 'dark' ||
    (hint.themeMode === 'auto' &&
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  root.setAttribute('data-nw-theme', prefersDark ? 'dark' : 'light');
  if (prefersDark) {
    root.style.colorScheme = 'dark';
    root.style.backgroundColor = hint.bg ?? '#121417';
  } else if (hint.bg) {
    root.style.colorScheme = 'light';
    root.style.backgroundColor = hint.bg;
  }
}

/** Toggles whether Newswire hides the original HN page (`nw-active` class on `<html>`). */
export function setClassicHnMode(classic: boolean, doc: Document = document): void {
  const root = doc.documentElement;
  if (!root) return;
  if (classic) {
    root.classList.remove(ACTIVE_CLASS);
    root.style.removeProperty('background-color');
    root.style.removeProperty('color-scheme');
  } else {
    ensurePageHideStyle(doc);
    root.classList.add(ACTIVE_CLASS);
  }
}

/** If rendering fails, Newswire steps aside and the original HN page comes back. */
class ErrorBoundary extends Component<{ onError(): void; children: ComponentChildren }> {
  override state = { failed: false };

  static override getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(err: unknown) {
    console.error('[newswire] stopped, showing the original page', err);
    this.props.onError();
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

export interface MountShellOptions {
  /** Pre-parsed HN page; if omitted, parses `document` synchronously. */
  parsed?: ParsedPage;
  /** URL override used when parsing `document`. Defaults to `window.location.href`. */
  url?: string;
  /** Injected runtime client (for tests). */
  client?: RuntimeClient;
  /** Optional initial settings (for tests). */
  initialSettings?: Settings;
  /** Optional navigation handler (for tests). */
  onNavigate?: (url: string) => void;
  /** Show the first-run welcome setup dialog when no setup choice is stored yet. */
  enableFirstRunWelcome?: boolean;
}

export interface MountedShell {
  host: HTMLElement;
  shadow: ShadowRoot;
  rootEl: HTMLElement;
  unmount: () => void;
}

/**
 * Creates (once) the Shadow DOM host under `<html>`, injects the Newswire
 * design system + feature stylesheets (and validated custom CSS), and mounts
 * the Preact `<App />` into it.
 */
export function mountShell(options: MountShellOptions = {}): MountedShell {
  ensurePageHideStyle(document);
  injectFonts(document);

  const existing = document.getElementById(HOST_ID);
  if (existing?.shadowRoot) {
    const existingRoot = existing.shadowRoot.querySelector('.nw-app') as HTMLElement | null;
    if (existingRoot) {
      return {
        host: existing,
        shadow: existing.shadowRoot,
        rootEl: existingRoot,
        unmount: () => {
          render(null, existingRoot);
          existing.remove();
          setClassicHnMode(true, document);
        },
      };
    }
  }

  const parsed =
    options.parsed ??
    createHnParser({ clock: { now: () => Date.now() } }).parseDocument(
      document,
      options.url ?? window.location.href,
    );

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483000;';
  const shadow = host.attachShadow({ mode: 'open' });

  const baseStyle = document.createElement('style');
  baseStyle.textContent = [
    baseCss,
    DESIGN_SYSTEM_CSS,
    FEED_UI_CSS,
    THREAD_UI_CSS,
    READER_UI_CSS,
    AI_UI_CSS,
  ].join('\n');
  shadow.append(baseStyle);

  const customCssEl = document.createElement('style');
  customCssEl.setAttribute('data-nw-custom-css', '');
  if (options.initialSettings) {
    const eff = resolveEffective(options.initialSettings);
    if (eff.customCss) {
      const validated = validateCustomCss(eff.customCss);
      if (validated.ok) customCssEl.textContent = validated.value;
    }
  }
  shadow.append(customCssEl);

  const mountPoint = document.createElement('div');
  mountPoint.className = 'nw-app';
  shadow.append(mountPoint);

  document.documentElement.append(host);

  const handleClassicModeChange = (classic: boolean) => {
    setClassicHnMode(classic, document);
  };

  const isTakeover =
    (parsed.kind === 'feed' && Boolean(parsed.feed)) ||
    (parsed.kind === 'item' && Boolean(parsed.thread));
  setClassicHnMode(!isTakeover, document);

  render(
    <ErrorBoundary onError={() => setClassicHnMode(true, document)}>
      <App
        parsed={parsed}
        rootEl={mountPoint}
        customCssEl={customCssEl}
        client={options.client}
        initialSettings={options.initialSettings}
        onClassicModeChange={handleClassicModeChange}
        onNavigate={options.onNavigate}
        enableFirstRunWelcome={options.enableFirstRunWelcome}
      />
    </ErrorBoundary>,
    mountPoint,
  );

  return {
    host,
    shadow,
    rootEl: mountPoint,
    unmount: () => {
      render(null, mountPoint);
      host.remove();
      setClassicHnMode(true, document);
    },
  };
}
