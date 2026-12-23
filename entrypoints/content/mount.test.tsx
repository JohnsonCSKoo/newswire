// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHnParser } from '@core/hn/parse';
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, defaultSettings } from '@core/settings';
import type { FilterRule } from '@core/types';
import { clearToasts } from '@ui/design-system';
import { executeActionHref, submitReplyForm } from './hn-actions';
import { ACTIVE_CLASS, HOST_ID, mountShell, type MountedShell } from './mount';
import { createMemoryRuntimeClient, type RuntimeClient } from './runtime-client';

type MemoryClientOptions = NonNullable<Parameters<typeof createMemoryRuntimeClient>[0]>;
type OnMessage = NonNullable<MemoryClientOptions['onMessage']>;

function readFixture(relPath: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', relPath), 'utf8');
}

const parser = createHnParser({ clock: { now: () => 1_700_000_000_000 } });

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

describe('content script shell & App', () => {
  let mounted: MountedShell | null = null;

  async function mountThread(opts: MemoryClientOptions, client = createMemoryRuntimeClient(opts)) {
    const parsed = parser.parseHtml(
      readFixture('hn/item-8863.html'),
      'https://news.ycombinator.com/item?id=8863',
    );
    mounted = mountShell({ parsed, client });
    await flushMicrotasks();
    await flushMicrotasks();
    return { shadow: mounted.shadow, thread: parsed.thread! };
  }

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    clearToasts();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    document.documentElement.removeAttribute('data-nw-theme');
    document.body.innerHTML = '';
    try {
      window.sessionStorage.clear();
      window.localStorage.clear();
    } catch {
      // Ignore in restricted jsdom setups.
    }
  });

  it('mounts one shadow host under <html> with real front.html fixture and is idempotent', async () => {
    const html = readFixture('hn/front.html');
    const parsed = parser.parseHtml(html, 'https://news.ycombinator.com/news');
    expect(parsed.kind).toBe('feed');
    expect(parsed.feed?.stories.length).toBeGreaterThan(0);

    const client = createMemoryRuntimeClient();
    const a = mountShell({ parsed, client });
    mounted = a;
    const b = mountShell({ parsed, client });
    await flushMicrotasks();

    expect(a.host.id).toBe(HOST_ID);
    expect(a.host.parentElement).toBe(document.documentElement);
    expect(b.host).toBe(a.host);
    expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1);
    expect(document.documentElement.classList.contains(ACTIVE_CLASS)).toBe(true);

    const firstTitle = parsed.feed!.stories[0]!.title;
    expect(a.shadow.textContent).toContain(firstTitle);
    expect(a.rootEl.hasAttribute('data-nw-root')).toBe(true);
    expect(a.rootEl.getAttribute('data-preset')).toBe(DEFAULT_PRESET_ID);
  });

  it('switches presets via the topbar quick-picker and updates Shadow DOM root', async () => {
    const html = readFixture('hn/front.html');
    const parsed = parser.parseHtml(html, 'https://news.ycombinator.com/news');
    const client = createMemoryRuntimeClient();

    mounted = mountShell({ parsed, client });
    await flushMicrotasks();

    const select = mounted.shadow.querySelector(
      'select.nw-preset-select',
    ) as HTMLSelectElement | null;
    expect(select).not.toBeNull();

    const targetPreset = BUILTIN_PRESETS.find((p) => p.id !== select!.value) ?? BUILTIN_PRESETS[1]!;
    select!.value = targetPreset.id;
    select!.dispatchEvent(new Event('change', { bubbles: true }));
    await flushMicrotasks();

    expect(mounted.rootEl.getAttribute('data-preset')).toBe(targetPreset.id);
    const saved = await client.loadSettings();
    expect(saved.overrides.appearance?.presetId).toBe(targetPreset.id);
  });

  it('opens the Command Palette via trigger button and Ctrl+K shortcut', async () => {
    const html = readFixture('hn/front.html');
    const parsed = parser.parseHtml(html, 'https://news.ycombinator.com/news');
    const client = createMemoryRuntimeClient();

    mounted = mountShell({ parsed, client });
    await flushMicrotasks();

    const paletteBtn = mounted.shadow.querySelector(
      'button[aria-label="Command palette"]',
    ) as HTMLButtonElement | null;
    expect(paletteBtn).not.toBeNull();

    paletteBtn!.click();
    await flushMicrotasks();

    const dialog = mounted.shadow.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Switch to Classic HN');

    // Toggle closed with Ctrl+K
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }),
    );
    await flushMicrotasks();
    expect(mounted.shadow.querySelector('[role="dialog"]')).toBeNull();
  });

  it('toggles Classic HN mode off and back on, updating nw-active on <html>', async () => {
    const html = readFixture('hn/front.html');
    const parsed = parser.parseHtml(html, 'https://news.ycombinator.com/news');
    const client = createMemoryRuntimeClient();

    mounted = mountShell({ parsed, client });
    await flushMicrotasks();

    expect(document.documentElement.classList.contains(ACTIVE_CLASS)).toBe(true);

    const classicBtn = Array.from(mounted.shadow.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Classic HN'),
    );
    expect(classicBtn).toBeDefined();
    classicBtn!.click();
    await flushMicrotasks();

    expect(document.documentElement.classList.contains(ACTIVE_CLASS)).toBe(false);
    expect(mounted.shadow.querySelector('.nw-classic-bar')).not.toBeNull();

    const backBtn = Array.from(mounted.shadow.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Back to Newswire'),
    );
    expect(backBtn).toBeDefined();
    backBtn!.click();
    await flushMicrotasks();

    expect(document.documentElement.classList.contains(ACTIVE_CLASS)).toBe(true);
    expect(mounted.shadow.querySelector('.nw-classic-bar')).toBeNull();
  });

  it('renders a real thread fixture (item-8863.html) and shows layout-drift banner when warnings exist', async () => {
    const html = readFixture('hn/item-8863.html');
    const parsed = parser.parseHtml(html, 'https://news.ycombinator.com/item?id=8863');
    expect(parsed.kind).toBe('item');
    expect(parsed.thread?.story.id).toBe(8863);

    const withWarning = {
      ...parsed,
      warnings: [{ code: 'selector-miss', message: 'Test layout drift warning' }],
    };

    const client = createMemoryRuntimeClient();
    mounted = mountShell({ parsed: withWarning, client });
    await flushMicrotasks();

    expect(mounted.shadow.textContent).toContain(parsed.thread!.story.title);
    const banner = mounted.shadow.querySelector('.nw-drift-banner');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('View classic HN');
  });

  it('fetches the article once, even when it fails', async () => {
    const onMessage = vi.fn(async (type: string) => {
      if (type === 'article.get') throw new Error('Host unreachable');
      return {};
    });
    const { shadow } = await mountThread({ onMessage: onMessage as unknown as OnMessage });

    expect(onMessage.mock.calls.filter(([type]) => type === 'article.get')).toHaveLength(1);
    expect(shadow.textContent).toContain('Host unreachable');
  });

  it('asks for site access, then loads the article once it is granted', async () => {
    let granted = false;
    const onMessage = async (type: string) => {
      if (type === 'permissions.articles') {
        granted = true;
        return { granted };
      }
      if (type === 'article.get') {
        if (!granted) {
          const err = new Error('no access');
          err.name = 'PermissionRequiredError';
          throw err;
        }
        throw new Error('Loaded after grant');
      }
      return {};
    };
    const { shadow } = await mountThread({ onMessage: onMessage as unknown as OnMessage });

    const grant = Array.from(shadow.querySelectorAll('button')).find(
      (b) => b.textContent === 'Grant site access',
    );
    expect(grant).toBeDefined();
    grant!.click();
    await flushMicrotasks();
    expect(shadow.textContent).toContain('Loaded after grant');
  });

  it('keeps saved flags and marks comments that are new since the last visit', async () => {
    const client = createMemoryRuntimeClient({
      readStates: {
        8863: {
          storyId: 8863,
          read: true,
          saved: true,
          lastSeenMaxCommentId: 9000,
          updatedAt: 1,
        },
      },
    });
    const { shadow, thread } = await mountThread({}, client);

    const newest = Math.max(...thread.comments.map((c) => c.id));
    expect(newest).toBeGreaterThan(9000);
    const { readStates } = await client.loadState({ storyIds: [8863] });
    expect(readStates[8863]).toMatchObject({ saved: true, lastSeenMaxCommentId: newest });

    const expected = thread.comments.filter((c) => c.id > 9000).length;
    expect(shadow.querySelectorAll('[data-new="true"], .nw-comment--new')).toHaveLength(expected);
  });

  it('opens a story over the feed and returns to it', async () => {
    const parsed = parser.parseHtml(
      readFixture('hn/front.html'),
      'https://news.ycombinator.com/news',
    );
    const onNavigate = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    mounted = mountShell({ parsed, client: createMemoryRuntimeClient(), onNavigate });
    await flushMicrotasks();

    const story = parsed.feed!.stories.find((s) => s.url)!;
    const title = mounted.shadow.querySelector(
      `[data-story-id="${story.id}"] .nw-story__title`,
    ) as HTMLAnchorElement;
    title.click();
    await flushMicrotasks();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(mounted.shadow.querySelector('.nw-split-overlay')).not.toBeNull();

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushMicrotasks();
    expect(mounted.shadow.querySelector('.nw-split-overlay')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('passes through non-takeover pages (e.g. /login) without hiding classic HN', async () => {
    const parsed = parser.parseHtml(
      '<html><body><form>Login</form></body></html>',
      'https://news.ycombinator.com/login',
    );
    expect(parsed.kind).toBe('other');

    const client = createMemoryRuntimeClient();
    mounted = mountShell({ parsed, client });
    await flushMicrotasks();

    expect(document.documentElement.classList.contains(ACTIVE_CLASS)).toBe(false);
    expect(mounted.shadow.querySelector('.nw-classic-bar')).not.toBeNull();
  });
});

describe('classic bar styles', () => {
  it('uses the surface text colours, not the top bar ones', () => {
    const css = readFileSync(resolve(process.cwd(), 'entrypoints/content/base.css'), 'utf8');
    const rule = /\.nw-classic-bar \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('background: var(--nw-surface');
    expect(rule).toContain('--nw-chrome-text: var(--nw-text);');
    expect(rule).toContain('--nw-chrome-muted: var(--nw-text-muted);');
  });
});

describe('feed split workspace & first-run setup', () => {
  let mounted: MountedShell | null = null;

  /** Lets renders and effects finish: each can schedule the next, one task at a time. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 8; i++) await new Promise((done) => setTimeout(done, 0));
  }
  const front = () =>
    parser.parseHtml(readFixture('hn/front.html'), 'https://news.ycombinator.com/news');

  async function mountFront(
    opts: MemoryClientOptions = {},
    extra: Partial<Parameters<typeof mountShell>[0]> = {},
  ) {
    const parsed = front();
    const client = createMemoryRuntimeClient(opts);
    const onNavigate = vi.fn();
    mounted = mountShell({ parsed, client, onNavigate, ...extra });
    await settle();
    return { shadow: mounted.shadow, root: mounted.rootEl, client, stories: parsed.feed!.stories };
  }

  const $ = (selector: string) => mounted!.shadow.querySelector<HTMLElement>(selector);
  const $$ = (selector: string) => [...mounted!.shadow.querySelectorAll<HTMLElement>(selector)];
  const buttonIn = (selector: string, text: string) =>
    $$(`${selector} button`).find(
      (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
    );
  const click = async (el: HTMLElement | null | undefined) => {
    expect(el).toBeTruthy();
    el!.click();
    await settle();
  };
  const key = async (name: string, init: KeyboardEventInit = {}) => {
    (mounted!.shadow.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        composed: true,
        cancelable: true,
        ...init,
      }),
    );
    await settle();
  };
  const openTitle = (id: number) =>
    click($(`.nw-main-content [data-story-id="${id}"] .nw-story__title`));
  const splitTitle = () => $('.nw-split-overlay')?.getAttribute('aria-label');

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 503 })),
    );
    vi.stubGlobal('innerWidth', 1400);
    // Preact runs effects after a frame; a busy machine can make a real one late.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(0), 0),
    );
    vi.stubGlobal('cancelAnimationFrame', clearTimeout);
  });

  afterEach(() => {
    mounted?.unmount();
    mounted = null;
    clearToasts();
    vi.unstubAllGlobals();
    document.documentElement.className = '';
    document.documentElement.removeAttribute('style');
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('steps through the stories on screen and picks one from the rail', async () => {
    const { stories } = await mountFront();
    const [a, b, c] = stories.filter((s) => s.url);
    await openTitle(a!.id);
    expect(splitTitle()).toBe(a!.title);
    expect($$('.nw-feed-rail__item')).toHaveLength(stories.length);

    const at = stories.indexOf(a!);
    await click(buttonIn('.nw-split-overlay', 'Next story'));
    expect(splitTitle()).toBe(stories[at + 1]!.title);
    await click(buttonIn('.nw-split-overlay', 'Previous story'));
    expect(splitTitle()).toBe(a!.title);

    await click($(`.nw-feed-rail [data-story-id="${c!.id}"] button`));
    expect(splitTitle()).toBe(c!.title);
    await click($(`.nw-feed-rail [data-story-id="${b!.id}"] button`));
    await click(buttonIn('.nw-split-overlay', 'All stories'));
    expect($('.nw-split-overlay')).toBeNull();
  });

  it('keeps its place when reading a story hides it from the feed', async () => {
    const settings = defaultSettings();
    settings.overrides.threads = { autoHideRead: true };
    const { stories } = await mountFront({ settings });
    const story = stories.find((s) => s.url)!;
    await openTitle(story.id);
    expect($(`.nw-main-content [data-story-id="${story.id}"]`)).toBeNull();
    expect($('.nw-story-stepper__pos')?.textContent).toBe(
      `${stories.indexOf(story) + 1} / ${stories.length}`,
    );
    expect((buttonIn('.nw-split-overlay', 'Next story') as HTMLButtonElement).disabled).toBe(false);
  });

  it('leaves stories muted by a filter out of the rail', async () => {
    const stories = front().feed!.stories;
    const [muted, kept] = stories.filter((s) => s.url);
    const rule: FilterRule = {
      id: 'r1',
      enabled: true,
      name: 'mute',
      target: 'title',
      mode: 'contains',
      pattern: muted!.title,
      action: 'hide',
      createdAt: 1,
    };
    await mountFront({ filterRules: [rule] });
    await openTitle(kept!.id);
    expect($(`.nw-feed-rail [data-story-id="${muted!.id}"]`)).toBeNull();
    expect($$('.nw-feed-rail__item')).toHaveLength(stories.length - 1);
  });

  it('moves focus into the split view, blocks the page behind it, and gives focus back', async () => {
    const { shadow, stories } = await mountFront();
    const story = stories.find((s) => s.url)!;
    const title = $(`.nw-main-content [data-story-id="${story.id}"] .nw-story__title`)!;
    title.focus();
    await click(title);
    expect($('.nw-split-overlay')!.contains(shadow.activeElement)).toBe(true);
    expect($('.nw-main-content')!.hasAttribute('inert')).toBe(true);
    await key('Escape');
    expect($('.nw-split-overlay')).toBeNull();
    expect($('.nw-main-content')!.hasAttribute('inert')).toBe(false);
    expect(shadow.activeElement).toBe(title);
  });

  it('saves the rail state, and a width changed just before leaving', async () => {
    const { client, stories } = await mountFront();
    await openTitle(stories.find((s) => s.url)!.id);
    const divider = $('.nw-rail-divider')!;
    divider.focus();
    await key('ArrowRight');
    const width = Number(divider.getAttribute('aria-valuenow'));
    expect((await client.loadSettings()).overrides.layout?.feedRailWidthPx).toBeUndefined();
    window.dispatchEvent(new Event('pagehide'));
    expect((await client.loadSettings()).overrides.layout?.feedRailWidthPx).toBe(width);

    await click(buttonIn('.nw-feed-rail', 'Hide story list'));
    expect($('.nw-feed-rail')).toBeNull();
    expect((await client.loadSettings()).overrides.layout).toEqual({
      feedRailWidthPx: width,
      showFeedRail: false,
    });
  });

  it('offers no rail when the window is too narrow to show it', async () => {
    vi.stubGlobal('innerWidth', 900);
    const { stories } = await mountFront();
    await openTitle(stories.find((s) => s.url)!.id);
    expect($('.nw-feed-rail')).toBeNull();
    expect($('[data-rail-toggle]')).toBeNull();
    expect(buttonIn('.nw-split-overlay', 'Next story')).toBeTruthy();
  });

  it('ignores a late echo of an older save', async () => {
    const listeners: ((s: ReturnType<typeof defaultSettings>) => void)[] = [];
    const base = createMemoryRuntimeClient();
    const saved: ReturnType<typeof defaultSettings>[] = [];
    const client = {
      ...base,
      saveSettings: async (next: ReturnType<typeof defaultSettings>) => {
        saved.push(structuredClone(next));
      },
      subscribeSettings: (cb: (typeof listeners)[number]) => {
        listeners.push(cb);
        return () => undefined;
      },
    };
    const { root } = await mountFront({}, { client });
    const select = $('select.nw-preset-select') as HTMLSelectElement;
    for (const id of ['focus', 'star-atlas']) {
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    listeners.forEach((cb) => cb(saved[0]!));
    await settle();
    expect(root.getAttribute('data-preset')).toBe('star-atlas');

    // A change from another tab still comes through.
    const other = { ...saved[0]!, updatedAt: 7 };
    listeners.forEach((cb) => cb(other));
    await settle();
    expect(root.getAttribute('data-preset')).toBe('focus');
  });

  describe('welcome dialog', () => {
    const first = { enableFirstRunWelcome: true };
    const card = (name: string) =>
      $$('.nw-welcome__card').find((el) => el.textContent?.includes(name));
    const pressed = (group: string) =>
      $(`.nw-welcome [aria-label="${group}"] [aria-pressed="true"]`)?.textContent;

    it('opens on the first run only when enabled', async () => {
      await mountFront();
      expect($('.nw-welcome')).toBeNull();
      mounted!.unmount();
      const { shadow } = await mountFront({}, first);
      expect($('.nw-welcome')).not.toBeNull();
      expect($$('.nw-welcome__card')).toHaveLength(8);
      expect($('.nw-welcome')!.contains(shadow.activeElement)).toBe(true);
    });

    it.each([
      { updatedAt: 5, overrides: {} },
      { updatedAt: 0, overrides: { layout: { splitRatioHorizontal: 0.6 } } },
    ])('stays closed for someone who already has settings (%o)', async (patch) => {
      await mountFront({ settings: { ...defaultSettings(), ...patch } }, first);
      expect($('.nw-welcome')).toBeNull();
    });

    it('waits for Newswire to be shown when the session starts on Classic HN', async () => {
      window.sessionStorage.setItem('newswire.classicMode', '1');
      await mountFront({}, first);
      expect($('.nw-welcome')).toBeNull();
      await click(buttonIn('.nw-classic-bar', 'Back to Newswire'));
      expect($('.nw-welcome')).not.toBeNull();
    });

    it('previews a preset live and follows the scheme', async () => {
      const { root, client } = await mountFront({}, first);
      const swatch = () =>
        card('Dense Grid')!.querySelector<HTMLElement>('.nw-welcome__swatch')!.style
          .backgroundColor;
      const light = swatch();
      await click(card('Star Atlas'));
      expect(root.getAttribute('data-preset')).toBe('star-atlas');
      expect(root.getAttribute('data-theme')).toBe('dark');
      expect(pressed('Color scheme')).toBe('Dark');
      expect(card('Star Atlas')!.getAttribute('aria-pressed')).toBe('true');
      expect(swatch()).not.toBe(light);
      expect($('.nw-toast')).toBeNull();

      await click(buttonIn('.nw-welcome', 'Light'));
      expect(root.getAttribute('data-theme')).toBe('light');
      expect(root.getAttribute('data-preset')).toBe('star-atlas');
      expect(root.style.getPropertyValue('--nw-bg')).toBe(
        BUILTIN_PRESETS.find((p) => p.id === 'star-atlas')!.tokens.light!['--nw-bg'],
      );
      // A scheme the reader chose outlasts a preset that prefers another one.
      await click(card('Factory'));
      expect(root.getAttribute('data-theme')).toBe('light');
      expect((await client.loadSettings()).overrides.appearance).toEqual({
        presetId: 'factory-catalog',
        themeMode: 'light',
      });
    });

    it('applies density, rail, reading and score choices', async () => {
      const { root, client } = await mountFront({}, first);
      await click(buttonIn('.nw-welcome', 'Spacious'));
      expect(root.getAttribute('data-density')).toBe('spacious');
      expect(root.style.getPropertyValue('--nw-row-py')).toBe('18px');
      expect(pressed('Density')).toBe('Spacious');
      await click(buttonIn('.nw-welcome', 'Hidden'));
      expect(pressed('Story list rail')).toBe('Hidden');
      await click(buttonIn('.nw-welcome', 'Inline expand'));
      await click(buttonIn('.nw-welcome', 'Hide'));
      expect($('.nw-main-content .nw-story__rank')).toBeNull();
      expect((await client.loadSettings()).overrides).toEqual({
        appearance: { density: 'spacious' },
        layout: { showFeedRail: false, scores: 'hidden', showRank: false, showCommentCount: false },
        reading: { openMode: 'inline' },
      });
    });

    it.each(['Skip', 'Start reading', 'Skip setup', 'Escape'])(
      'is not shown again after %s',
      async (how) => {
        await mountFront({}, first);
        if (how === 'Escape') await key('Escape');
        else await click(buttonIn('.nw-welcome', how));
        expect($('.nw-welcome')).toBeNull();
        mounted!.unmount();
        await mountFront({}, first);
        expect($('.nw-welcome')).toBeNull();
      },
    );

    it('shows live preview, opening diagram, and what changed inside the dialog', async () => {
      await mountFront({}, first);
      expect($('.nw-welcome')!.textContent).not.toMatch(/behind this panel/i);
      expect($('.nw-welcome__preview-stage')?.hasAttribute('inert')).toBe(true);
      expect($$('.nw-welcome__preview-stage .nw-story')).toHaveLength(2);
      expect($('.nw-welcome__diagram--split')?.getAttribute('data-rail')).toBe('open');
      expect($('.nw-welcome__changes')!.textContent).toContain('None yet');

      await click(buttonIn('.nw-welcome', 'Spacious'));
      await click(buttonIn('.nw-welcome', 'Hidden'));
      expect($('.nw-welcome__diagram--split')?.getAttribute('data-rail')).toBe('hidden');
      await click(buttonIn('.nw-welcome', 'Inline expand'));
      expect($('.nw-welcome__diagram--inline')).not.toBeNull();
      await click(buttonIn('.nw-welcome', 'Hide'));
      expect($('.nw-welcome__preview-stage .nw-story__rank')).toBeNull();

      const changesText = $('.nw-welcome__changes')!.textContent ?? '';
      expect(changesText).toContain('Density');
      expect(changesText).toContain('Compact');
      expect(changesText).toContain('Spacious');
      expect(changesText).toContain('Open stories');
      expect(changesText).toContain('Inline expand');
      expect(changesText).toContain('Story list');
      expect(changesText).toContain('Scores');
    });

    it('keeps Tab inside and skips inert preview controls', async () => {
      const { shadow } = await mountFront({}, first);
      const inside = $$('.nw-welcome button').filter((el) => !el.closest('[inert]'));
      expect($$('.nw-welcome [inert] button, .nw-welcome [inert] a').length).toBeGreaterThan(0);
      inside.at(-1)!.focus();
      await key('Tab');
      expect(shadow.activeElement).toBe(inside[0]);
      await key('Tab', { shiftKey: true });
      expect(shadow.activeElement).toBe(inside.at(-1));

      await key('j');
      expect($('.nw-story[data-active="true"]')).toBeNull();
      await key('k', { ctrlKey: true });
      expect($('.nw-palette')).toBeNull();

      // Changing a setting re-renders the dialog; focus must not jump.
      await click(card('Focus'));
      expect(shadow.activeElement).toBe(inside.at(-1));
    });

    it('closes only itself with Escape on a thread page in split view', async () => {
      const parsed = parser.parseHtml(
        readFixture('hn/item-8863.html'),
        'https://news.ycombinator.com/item?id=8863',
      );
      await mountFront({}, { parsed, ...first });
      await settle();
      expect($('.nw-welcome')).not.toBeNull();
      expect($('.nw-split-reader')).not.toBeNull();
      await key('Escape');
      expect($('.nw-welcome')).toBeNull();
      expect($('.nw-split-reader')).not.toBeNull();
      await key('Escape');
      expect($('.nw-split-reader')).toBeNull();
    });

    it('reopens from the command palette, but not over Classic HN', async () => {
      await mountFront({}, first);
      await click(buttonIn('.nw-welcome', 'Skip'));
      const command = () =>
        $$('.nw-palette-item').find((el) => el.textContent?.includes('Open preset setup guide'));
      await key('k', { ctrlKey: true });
      await click(command());
      expect($('.nw-palette')).toBeNull();
      expect($('.nw-welcome')).not.toBeNull();
      await key('Escape');

      await click(buttonIn('.nw-topbar', 'Classic HN'));
      await key('k', { ctrlKey: true });
      expect($$('.nw-palette-item').length).toBeGreaterThan(0);
      expect(command()).toBeUndefined();
    });
  });

  describe('text post split view', () => {
    const askParsed = () =>
      parser.parseHtml(
        readFixture('hn/item-ask.html'),
        'https://news.ycombinator.com/item?id=50950000',
      );

    it('shows a long text post in two panes without duplicating text or fetching', async () => {
      const fetchSpy = vi.fn(async () => new Response('', { status: 500 }));
      vi.stubGlobal('fetch', fetchSpy);
      const onMessage = vi.fn(async (_type: string) => ({}));
      const parsed = askParsed();
      expect(parsed.thread?.story.url).toBeUndefined();
      expect(parsed.thread?.story.text).toBeTruthy();

      mounted = mountShell({
        parsed,
        client: createMemoryRuntimeClient({ onMessage: onMessage as unknown as OnMessage }),
      });
      await settle();

      const split = $('.nw-split-reader');
      expect(split).not.toBeNull();
      expect(split?.getAttribute('data-pane')).toBe('both');
      expect($('[aria-label="Post pane"] .nw-reader-body')?.textContent).toContain(
        'meet.hn creator here.',
      );
      expect($('[aria-label="Comments pane"] .nw-thread-header__text')).toBeNull();
      expect($('[aria-label="Post pane"] .nw-summarize-btn')).toBeNull();
      expect($('[aria-label="Post pane"] .nw-ladder-switcher')).toBeNull();

      // Article | Both | Comments are all enabled.
      const stepBtns = $$('.nw-split-reader__bar .nw-ladder-step') as HTMLButtonElement[];
      expect(stepBtns.map((b) => b.textContent)).toEqual(['Article', 'Both', 'Comments']);
      expect(stepBtns.every((b) => !b.disabled)).toBe(true);

      // No article fetch or network request made for the post pane.
      expect(onMessage.mock.calls.filter(([type]) => type === 'article.get')).toHaveLength(0);
      expect(fetchSpy).not.toHaveBeenCalled();

      // Switching to Comments brings the post text back into the thread header.
      await click(buttonIn('.nw-split-reader__bar', 'Comments'));
      expect(split?.getAttribute('data-pane')).toBe('secondary');
      expect($('[aria-label="Post pane"]')).toBeNull();
      expect($('[aria-label="Comments pane"] .nw-thread-header__text')?.textContent).toContain(
        'meet.hn creator here.',
      );

      // Switching back to Both hides the header copy again.
      await click(buttonIn('.nw-split-reader__bar', 'Both'));
      expect($('[aria-label="Post pane"]')).not.toBeNull();
      expect($('[aria-label="Comments pane"] .nw-thread-header__text')).toBeNull();
    });

    it('keeps short or no-text posts single-column', async () => {
      const parsed = askParsed();
      const shortParsed = {
        ...parsed,
        thread: {
          ...parsed.thread!,
          story: {
            ...parsed.thread!.story,
            text: '<p>Has anyone tried this on Linux yet?</p>',
          },
        },
      };
      mounted = mountShell({ parsed: shortParsed, client: createMemoryRuntimeClient() });
      await settle();
      expect($('.nw-split-reader')).toBeNull();
      expect($('.nw-thread-header__text')?.textContent).toContain('Linux');

      mounted.unmount();
      const noTextParsed = {
        ...parsed,
        thread: {
          ...parsed.thread!,
          story: {
            ...parsed.thread!.story,
            url: undefined,
            text: undefined,
          },
        },
      };
      mounted = mountShell({ parsed: noTextParsed, client: createMemoryRuntimeClient() });
      await settle();
      expect($('.nw-split-reader')).toBeNull();
    });

    it('keeps a long text post single-column on narrow windows', async () => {
      vi.stubGlobal('innerWidth', 600);
      mounted = mountShell({ parsed: askParsed(), client: createMemoryRuntimeClient() });
      await settle();
      expect($('.nw-split-reader')).toBeNull();
      expect($('[aria-label="Post pane"]')).toBeNull();
      expect($('.nw-thread-header__text')?.textContent).toContain('meet.hn creator here.');
    });

    it('upgrades a long text post in the feed overlay without fetching an article', async () => {
      const askThread = askParsed().thread!;
      const feed = front();
      const textStory = {
        ...askThread.story,
        url: undefined,
        domain: undefined,
        text: undefined,
      };
      const feedWithText = {
        ...feed,
        feed: {
          ...feed.feed!,
          stories: [textStory, ...feed.feed!.stories],
        },
      };
      const askHtml = readFixture('hn/item-ask.html');
      const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`item?id=${textStory.id}`)) return new Response(askHtml, { status: 200 });
        return new Response('', { status: 503 });
      });
      vi.stubGlobal('fetch', fetchSpy);
      const onMessage = vi.fn(async (_type: string) => ({}));

      mounted = mountShell({
        parsed: feedWithText,
        client: createMemoryRuntimeClient({ onMessage: onMessage as unknown as OnMessage }),
      });
      await settle();

      const splitBtn = $(`[data-story-id="${textStory.id}"] button[aria-label="Open split view"]`);
      await click(splitBtn);
      await settle();

      expect($('.nw-split-overlay')).not.toBeNull();
      expect(
        $('.nw-split-overlay [aria-label="Post pane"] .nw-reader-body')?.textContent,
      ).toContain('meet.hn creator here.');
      expect(
        $('.nw-split-overlay [aria-label="Comments pane"] .nw-thread-header__text'),
      ).toBeNull();
      expect(onMessage.mock.calls.filter(([type]) => type === 'article.get')).toHaveLength(0);

      await click(buttonIn('.nw-split-overlay .nw-split-reader__bar', 'Comments'));
      expect($('.nw-split-overlay [aria-label="Post pane"]')).toBeNull();
      expect(
        $('.nw-split-overlay [aria-label="Comments pane"] .nw-thread-header__text')?.textContent,
      ).toContain('meet.hn creator here.');
    });
  });

  describe('summaries', () => {
    const threadHtml = () =>
      parser.parseHtml(
        readFixture('hn/item-8863.html'),
        'https://news.ycombinator.com/item?id=8863',
      );

    it('never requests summaries when AI provider is off (thread, split, inline, palette)', async () => {
      const onMessage = vi.fn(async (_type: string) => ({}));
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'off' };
      settings.overrides.reading = { openMode: 'inpage-split' };
      mounted = mountShell({
        parsed: threadHtml(),
        client: createMemoryRuntimeClient({
          settings,
          onMessage: onMessage as unknown as OnMessage,
        }),
      });
      await settle();

      // Thread Summarize button
      await click(buttonIn('.nw-thread-header', 'Summarize thread'));
      expect($('.nw-summary-drawer')?.textContent).toContain('Summaries are off');

      // Article pane Summarize button
      await click(buttonIn('.nw-article-toolbar', 'Summarize'));
      expect($('.nw-article-scroll .nw-summary-panel')?.textContent).toContain('Summaries are off');

      // Palette command
      await key('k', { ctrlKey: true });
      const cmd = $$('.nw-palette-item').find((el) =>
        el.textContent?.includes('Summarize discussion thread'),
      );
      await click(cmd);

      expect(onMessage.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(0);

      // Inline reader shows "Summaries are off" when unconfigured and sends no request
      mounted.unmount();
      const inlineSettings = defaultSettings();
      inlineSettings.overrides.ai = { provider: 'off' };
      inlineSettings.overrides.layout = { inlineReader: 'button' };
      inlineSettings.overrides.reading = { openMode: 'inline' };
      const onInlineMsg = vi.fn(async (_type: string) => ({}));
      const { stories } = await mountFront({
        settings: inlineSettings,
        onMessage: onInlineMsg as unknown as OnMessage,
      });
      const story = stories.find((s) => s.url)!;
      const inlineBtn = $(`[data-story-id="${story.id}"] button[aria-label="Read inline"]`);
      await click(inlineBtn);
      await click(buttonIn('.nw-inline-reader__bar', 'Summarize'));
      expect($('.nw-inline-reader .nw-summary-panel')?.textContent).toContain('Summaries are off');
      expect(onInlineMsg.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(0);
    });

    it('reopening via palette while loading keeps the loading state without a second request', async () => {
      let resolveSummary!: (val: unknown) => void;
      const onMessage = vi.fn((type: string) => {
        if (type === 'summary.get') {
          return new Promise((res) => {
            resolveSummary = res;
          });
        }
        return Promise.resolve({});
      });
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'chrome-builtin' };
      settings.overrides.reading = { openMode: 'newtab' };
      mounted = mountShell({
        parsed: threadHtml(),
        client: createMemoryRuntimeClient({
          settings,
          onMessage: onMessage as unknown as OnMessage,
        }),
      });
      await settle();

      await click(buttonIn('.nw-thread-header', 'Summarize thread'));
      expect(onMessage.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(1);
      const sumBtn = $('.nw-thread-summarize-btn') as HTMLButtonElement;
      expect(sumBtn.disabled).toBe(true);
      expect(sumBtn.getAttribute('aria-busy')).toBe('true');
      expect(sumBtn.textContent?.trim()).toBe('Summarizing');
      expect($('.nw-summary-drawer')?.textContent).toContain('Summarizing thread');

      // Hide summary with X while still loading
      await click(buttonIn('.nw-summary-drawer', 'Hide summary'));
      expect($('.nw-summary-drawer')).toBeNull();

      // The button works again and reopens the same loading state -> no second request
      expect(sumBtn.disabled).toBe(false);
      await click(sumBtn);
      expect($('.nw-summary-drawer')?.textContent).toContain('Summarizing thread');
      expect(onMessage.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(1);
      await click(buttonIn('.nw-summary-drawer', 'Hide summary'));

      // Reopen via command palette while still loading -> no second request
      await key('k', { ctrlKey: true });
      const cmd = $$('.nw-palette-item').find((el) =>
        el.textContent?.includes('Summarize discussion thread'),
      );
      await click(cmd);
      expect($('.nw-summary-drawer')?.textContent).toContain('Summarizing thread');
      expect(onMessage.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(1);

      resolveSummary({
        key: 'thread:8863:tldr',
        targetKind: 'thread',
        targetId: '8863',
        kind: 'tldr',
        provider: 'chrome-builtin',
        promptVersion: 'v1',
        contentHash: 'h',
        text: 'Summary ready.',
        createdAt: 1,
      });
      await settle();
      expect($('.nw-summary-drawer')?.textContent).toContain('Summary ready.');
      expect(($('.nw-thread-summarize-btn') as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows error state with Retry when summary.get resolves to null', async () => {
      const onMessage = vi.fn(async (type: string) => {
        if (type === 'summary.get') return null;
        return {};
      });
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'chrome-builtin' };
      settings.overrides.reading = { openMode: 'newtab' };
      mounted = mountShell({
        parsed: threadHtml(),
        client: createMemoryRuntimeClient({
          settings,
          onMessage: onMessage as unknown as OnMessage,
        }),
      });
      await settle();

      await click(buttonIn('.nw-thread-header', 'Summarize thread'));
      expect($('.nw-summary-drawer')?.textContent).toContain('No summary was returned.');
      expect(buttonIn('.nw-summary-drawer', 'Retry summary')).toBeTruthy();
    });

    it('shows a saved summary again when its story is reopened, and never on another story', async () => {
      const release: Record<string, () => void> = {};
      const saved = (targetKind: string, targetId: string) => ({
        key: `${targetKind}:${targetId}`,
        targetKind,
        targetId,
        kind: 'tldr',
        provider: 'ollama',
        model: 'm',
        promptVersion: 'v2',
        contentHash: 'h',
        text: `Saved for ${targetId}`,
        createdAt: Date.now(),
      });
      let slowId = '';
      const onMessage = vi.fn(
        async (type: string, payload?: { targetKind: string; targetId: string }) => {
          if (type !== 'summary.cached' || payload?.targetKind !== 'article') return null;
          if (payload.targetId === slowId) {
            await new Promise<void>((resolve) => (release[slowId] = resolve));
          }
          return payload.targetId === firstUrl || payload.targetId === slowId
            ? saved('article', payload.targetId)
            : null;
        },
      );
      const links = front().feed!.stories.filter((s) => s.url);
      const firstUrl = links[0]!.url!;
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'off' };
      settings.overrides.reading = { openMode: 'inpage-split' };
      await mountFront({ settings, onMessage: onMessage as unknown as OnMessage });
      const panel = () => $('.nw-split-overlay .nw-article-scroll .nw-summary-panel');

      await openTitle(links[0]!.id);
      expect(panel()?.textContent).toContain(`Saved for ${firstUrl}`);
      await click(buttonIn('.nw-split-overlay', 'All stories'));
      await openTitle(links[0]!.id);
      expect(panel()?.textContent).toContain(`Saved for ${firstUrl}`);
      await click(buttonIn('.nw-split-overlay', 'All stories'));

      // A lookup that answers after the reader moved on must not open the next story's panel.
      slowId = links[1]!.url!;
      await openTitle(links[1]!.id);
      await click(buttonIn('.nw-split-overlay', 'All stories'));
      await openTitle(links[2]!.id);
      release[slowId]!();
      await settle();
      expect(panel()).toBeNull();
    });

    it('asks about a thread, shows replies as text and stops when the panel closes', async () => {
      const parsed = threadHtml();
      const stop = vi.fn();
      let emit!: Parameters<RuntimeClient['askChat']>[1];
      const onAskChat = vi.fn<RuntimeClient['askChat']>((_req, onEvent) => {
        emit = onEvent;
        return stop;
      });
      const onMessage = vi.fn(async (type: string) =>
        type === 'chat.prepare'
          ? { provider: 'ollama', model: 'gemma4:12b', coverage: { included: 3, total: 9 } }
          : null,
      );
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'ollama' };
      mounted = mountShell({
        parsed,
        client: createMemoryRuntimeClient({
          settings,
          onMessage: onMessage as unknown as OnMessage,
          onAskChat,
        }),
      });
      await settle();

      const askBtn = $('.nw-thread-header .nw-ask-ai-btn') as HTMLButtonElement;
      expect(askBtn.textContent?.trim()).toBe('Ask AI');
      await click(askBtn);
      const panel = () => $('.nw-chat-panel');
      expect(panel()?.textContent).toContain('3 of 9 comments');
      expect(onAskChat).not.toHaveBeenCalled();

      const type = async (text: string) => {
        const box = panel()!.querySelector('textarea')!;
        await act(async () => {
          box.value = text;
          box.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
          box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        await settle();
      };
      await type('Which one?');
      expect(onAskChat.mock.calls[0]![0]).toMatchObject({
        targetKind: 'thread',
        targetId: '8863',
        turns: [{ role: 'user', text: 'Which one?' }],
      });
      await act(async () => emit({ type: 'done', text: 'This <b>one</b>.', model: 'm' }));
      expect(panel()?.querySelector('.nw-chat-log b')).toBeNull();
      expect(panel()?.textContent).toContain('This <b>one</b>.');

      await type('And now?');
      await act(async () => emit({ type: 'text', text: 'Half' }));
      await click(askBtn);
      expect(panel()).toBeNull();
      expect(stop).toHaveBeenCalledOnce();

      // The conversation is still there when the panel opens again.
      await click(askBtn);
      expect(panel()?.textContent).toContain('And now?');
      expect(panel()?.textContent).toContain('Half');
    });

    it('hides Ask AI when it is turned off', async () => {
      const settings = defaultSettings();
      settings.overrides.ai = { provider: 'ollama', useChat: false };
      mounted = mountShell({
        parsed: threadHtml(),
        client: createMemoryRuntimeClient({ settings, onMessage: async () => null as never }),
      });
      await settle();
      expect($('.nw-thread-summarize-btn')).toBeTruthy();
      expect($('.nw-ask-ai-btn')).toBeNull();
    });

    it('auto-opens saved summaries without scrolling, stays hidden after close, marks and toggles all buttons', async () => {
      const savedThreadSummary = {
        key: 'thread:8863:tldr:ollama:gemma4_e2b:v2:h',
        targetKind: 'thread',
        targetId: '8863',
        kind: 'tldr',
        provider: 'ollama',
        model: 'gemma4:e2b',
        promptVersion: 'v2',
        contentHash: 'h',
        text: 'Saved thread summary text.',
        mode: 'quick',
        coverage: { included: 5, total: 10 },
        createdAt: Date.now() - 2 * 60 * 60 * 1000,
      };
      const savedArticleSummary = {
        ...savedThreadSummary,
        key: 'article:https://example.com:tldr',
        targetKind: 'article',
        text: 'Saved article summary text.',
        mode: undefined,
        coverage: undefined,
      };

      const scrollSpy = vi.fn();
      const origScroll = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scrollSpy;

      try {
        const onMessage = vi.fn(async (type: string, payload?: { targetKind?: string }) => {
          if (type === 'summary.cached') {
            return payload?.targetKind === 'article' ? savedArticleSummary : savedThreadSummary;
          }
          return {};
        });
        const settings = defaultSettings();
        // Even with provider Off, saved summary displays.
        settings.overrides.ai = { provider: 'off', showSavedSummaries: true };
        settings.overrides.reading = { openMode: 'inpage-split' };
        mounted = mountShell({
          parsed: threadHtml(),
          client: createMemoryRuntimeClient({
            settings,
            onMessage: onMessage as unknown as OnMessage,
          }),
        });
        await settle();

        // Thread + split article auto-open without scrolling.
        expect($('.nw-summary-drawer')?.textContent).toContain('Saved thread summary text.');
        expect($('.nw-article-scroll .nw-summary-panel')?.textContent).toContain(
          'Saved article summary text.',
        );
        expect(scrollSpy).not.toHaveBeenCalled();

        // Never calls summary.get automatically.
        expect(onMessage.mock.calls.filter(([type]) => type === 'summary.get')).toHaveLength(0);

        // Thread button keeps its name, says a summary is ready, has aria-pressed="true", and toggles closed.
        const threadBtn = $('.nw-thread-summarize-btn') as HTMLButtonElement;
        expect(threadBtn.textContent?.trim()).toBe('Summarize thread');
        expect(threadBtn.getAttribute('aria-label')).toContain('summary ready');
        expect(threadBtn.getAttribute('aria-pressed')).toBe('true');
        await click(threadBtn);
        expect($('.nw-summary-drawer')).toBeNull();
        expect(threadBtn.getAttribute('aria-pressed')).toBe('false');

        // Re-opening thread summary works via toggle click.
        await click(threadBtn);
        expect($('.nw-summary-drawer')?.textContent).toContain('Saved thread summary text.');

        // Closing via X keeps it hidden.
        await click(buttonIn('.nw-summary-drawer', 'Hide summary'));
        expect($('.nw-summary-drawer')).toBeNull();

        // Article button keeps its name, says a summary is ready, has aria-pressed="true", and toggles closed.
        const artBtn = $('.nw-article-toolbar .nw-summarize-btn') as HTMLButtonElement;
        expect(artBtn.textContent?.trim()).toBe('Summarize');
        expect(artBtn.getAttribute('aria-label')).toContain('summary ready');
        expect(artBtn.getAttribute('aria-pressed')).toBe('true');
        await click(artBtn);
        expect($('.nw-article-scroll .nw-summary-panel')).toBeNull();
        expect(artBtn.getAttribute('aria-pressed')).toBe('false');

        // Inline reader: no summary.cached lookup until expanded, then marks the button and toggles.
        mounted.unmount();
        const inlineSettings = defaultSettings();
        inlineSettings.overrides.ai = { provider: 'off', showSavedSummaries: true };
        inlineSettings.overrides.layout = { inlineReader: 'button' };
        inlineSettings.overrides.reading = { openMode: 'inline' };
        const onInlineMsg = vi.fn(async (type: string) => {
          if (type === 'summary.cached') return savedArticleSummary;
          return {};
        });
        const { stories } = await mountFront({
          settings: inlineSettings,
          onMessage: onInlineMsg as unknown as OnMessage,
        });
        expect(onInlineMsg.mock.calls.filter(([t]) => t === 'summary.cached')).toHaveLength(0);

        const story = stories.find((s) => s.url)!;
        await click($(`[data-story-id="${story.id}"] button[aria-label="Read inline"]`));
        await settle();
        expect($('.nw-inline-reader .nw-summary-panel')?.textContent).toContain(
          'Saved article summary text.',
        );
        const inlineSumBtn = $('.nw-inline-reader .nw-summarize-btn') as HTMLButtonElement;
        expect(inlineSumBtn.textContent?.trim()).toBe('Summarize');
        expect(inlineSumBtn.getAttribute('aria-label')).toContain('summary ready');
        expect(inlineSumBtn.getAttribute('aria-pressed')).toBe('true');
        await click(inlineSumBtn);
        expect($('.nw-inline-reader .nw-summary-panel')).toBeNull();
        expect(inlineSumBtn.getAttribute('aria-pressed')).toBe('false');
      } finally {
        Element.prototype.scrollIntoView = origScroll;
      }
    });
  });
});

describe('hn-actions same-origin executor', () => {
  it('executes opaque same-origin href with credentials include and manual redirect', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302 }));
    const res = await executeActionHref('vote?id=8863&how=up&auth=opaque123', {
      origin: 'https://news.ycombinator.com',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.redirected).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://news.ycombinator.com/vote?id=8863&how=up&auth=opaque123',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        redirect: 'manual',
      }),
    );
  });

  it('rejects cross-origin action hrefs', async () => {
    const fetchMock = vi.fn();
    const res = await executeActionHref('https://evil.example/vote?id=1', {
      origin: 'https://news.ycombinator.com',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('submits ReplyForm with verbatim hidden fields and reply text', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 302 }));
    const res = await submitReplyForm(
      {
        action: 'comment',
        hidden: { parent: '8863', goto: 'item?id=8863', hmac: 'abc987' },
        textField: 'text',
      },
      'Great point!',
      {
        origin: 'https://news.ycombinator.com',
        fetchFn: fetchMock as unknown as typeof fetch,
      },
    );

    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('https://news.ycombinator.com/comment');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.redirect).toBe('manual');
    const body = new URLSearchParams(String(init.body));
    expect(body.get('parent')).toBe('8863');
    expect(body.get('goto')).toBe('item?id=8863');
    expect(body.get('hmac')).toBe('abc987');
    expect(body.get('text')).toBe('Great point!');
  });
});
