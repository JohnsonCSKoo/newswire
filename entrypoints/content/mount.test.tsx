// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHnParser } from '@core/hn/parse';
import { BUILTIN_PRESETS, defaultSettings } from '@core/settings';
import { clearToasts } from '@ui/design-system';
import { executeActionHref, submitReplyForm } from './hn-actions';
import { ACTIVE_CLASS, HOST_ID, mountShell, type MountedShell } from './mount';
import { createMemoryRuntimeClient } from './runtime-client';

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
    expect(a.rootEl.getAttribute('data-preset')).toBe(
      defaultSettings().overrides.appearance?.presetId ?? 'classic-plus',
    );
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
