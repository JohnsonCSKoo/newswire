// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHnParser } from '@core/hn/parse';
import type { RequestMap } from '@core/messages';
import { defaultSettings } from '@core/settings';
import type { SettingsPatch } from '@core/types';
import { clearToasts, COPY } from '@ui/design-system';
import { mountShell, type MountedShell } from './mount';
import { createMemoryRuntimeClient } from './runtime-client';

type ClientOptions = NonNullable<Parameters<typeof createMemoryRuntimeClient>[0]>;

const read = (name: string) => readFileSync(resolve('tests/fixtures/hn', name), 'utf8');
const parser = createHnParser({ clock: { now: () => 1_700_000_000_000 } });
const parseFront = () =>
  parser.parseHtml(read('front.html'), 'https://news.ycombinator.com/news').feed!.stories;
const parseSecond = () =>
  parser.parseHtml(read('front-p2.html'), 'https://news.ycombinator.com/news?p=2').feed!.stories;

let mounted: MountedShell | null = null;
let pageResponse: () => Response;
const pageRequests: string[] = [];

/** The list waits a moment for the feed's own filters, so tests wait for the outcome. */
const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 10 });
const $ = (selector: string) => mounted!.shadow.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...mounted!.shadow.querySelectorAll<HTMLElement>(selector)];
const button = (scope: string, name: string) =>
  $$(`${scope} button`).find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  ) as HTMLButtonElement | undefined;
const idsOf = (selector: string) => $$(selector).map((el) => Number(el.dataset.storyId));
const railIds = () => idsOf('.nw-feed-rail [data-story-id]');
const feedIds = () => idsOf('.nw-main-content li[data-story-id]');

async function mount(opts: ClientOptions = {}) {
  mounted = mountShell({
    parsed: parser.parseHtml(read('front.html'), 'https://news.ycombinator.com/news'),
    client: createMemoryRuntimeClient(opts),
    onNavigate: vi.fn(),
  });
  await until(() => expect(feedIds().length).toBeGreaterThan(0));
}

async function openSplit(id: number) {
  $(`.nw-main-content [data-story-id="${id}"] [aria-label="${COPY.feed.openSplitView}"]`)!.click();
  await until(() => expect($('.nw-split-overlay')).not.toBeNull());
}

beforeEach(() => {
  pageRequests.length = 0;
  pageResponse = () => new Response(read('front-p2.html'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!/[?&]p=2/.test(url)) return new Response('', { status: 503 });
      pageRequests.push(url);
      return pageResponse();
    }),
  );
  vi.stubGlobal('innerWidth', 1400);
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

describe('loading more stories in the split view', () => {
  const first = parseFront();
  const firstIds = first.map((s) => s.id);
  const added = parseSecond().filter((s) => !firstIds.includes(s.id));

  it('appends the next page to the list and to the feed behind it', async () => {
    await mount();
    await openSplit(firstIds[0]!);
    expect(railIds()).toEqual(firstIds);
    button('.nw-feed-rail', COPY.split.loadMoreStories)!.click();
    await until(() => expect(railIds()).toEqual([...firstIds, ...added.map((s) => s.id)]));
    expect(pageRequests).toHaveLength(1);
    expect(feedIds()).toEqual(railIds());
    expect($('.nw-split-overlay')!.getAttribute('aria-label')).toBe(first[0]!.title);
  });

  it('goes on to the next page from the last story', async () => {
    await mount();
    await openSplit(firstIds.at(-1)!);
    const next = button('.nw-split-overlay', 'Next story')!;
    expect(next.disabled).toBe(false);
    next.click();
    await until(() =>
      expect($('.nw-split-overlay')!.getAttribute('aria-label')).toBe(added[0]!.title),
    );
  });

  it('offers a retry when the page cannot be loaded', async () => {
    pageResponse = () => new Response('', { status: 503 });
    await mount();
    await openSplit(firstIds[0]!);
    button('.nw-feed-rail', COPY.split.loadMoreStories)!.click();
    await until(() => expect($('.nw-feed-rail')!.textContent).toContain(COPY.split.loadMoreError));
    pageResponse = () => new Response(read('front-p2.html'));
    button('.nw-feed-rail', COPY.common.retry)!.click();
    await until(() => expect(railIds()).toHaveLength(firstIds.length + added.length));
  });

  it('says so when the page added nothing', async () => {
    pageResponse = () => new Response(read('front.html'));
    await mount();
    await openSplit(firstIds[0]!);
    button('.nw-feed-rail', COPY.split.loadMoreStories)!.click();
    await until(() =>
      expect($('.nw-feed-rail')!.textContent).toContain(COPY.split.nothingNewLoaded),
    );
    expect(railIds()).toEqual(firstIds);
  });
});

describe('story topics', () => {
  const firstIds = parseFront().map((s) => s.id);
  const [aiStory, spaceStory] = firstIds as [number, number];
  const settingsWith = (ai: SettingsPatch['ai']) => {
    const settings = defaultSettings();
    settings.overrides.ai = { provider: 'ollama', useTopics: true, ...ai };
    return settings;
  };
  const answer = vi.fn((req: RequestMap['topics.get']['req']) => {
    const topics: Record<number, string[]> = {};
    if (!req.cachedOnly) {
      for (const { id } of req.stories) {
        topics[id] = id === aiStory ? ['ai'] : id === spaceStory ? ['space'] : [];
      }
    }
    return { topics };
  });
  const onMessage = ((type: string, req: unknown) => {
    if (type === 'topics.get') return answer(req as RequestMap['topics.get']['req']);
    throw new Error(`Unhandled ${type}`);
  }) as ClientOptions['onMessage'];
  const row = (id: number) => $(`.nw-main-content [data-story-id="${id}"]`)!;

  beforeEach(() => {
    answer.mockClear();
  });

  it('sends nothing until topics are turned on', async () => {
    await mount({ settings: settingsWith({ useTopics: false }), onMessage });
    await new Promise((done) => setTimeout(done, 100));
    expect(answer).not.toHaveBeenCalled();
  });

  it('sends only titles and sites, and tags rows', async () => {
    await mount({ settings: settingsWith({}), onMessage });
    await until(() => expect(row(spaceStory).textContent).toContain('Space'));
    const sent = answer.mock.calls.flatMap(([req]) => req.stories);
    expect([...new Set(sent.flatMap((s) => Object.keys(s)))].sort()).toEqual([
      'domain',
      'id',
      'title',
    ]);
  });

  it('limits the feed and the split view list to the chosen topics', async () => {
    await mount({ settings: settingsWith({ topicFilter: ['space'] }), onMessage });
    await until(() => expect(feedIds()).toEqual([spaceStory]));
    await openSplit(spaceStory);
    expect(railIds()).toEqual([spaceStory]);
  });

  it('ignores a filter for a topic that was turned off', async () => {
    const settings = settingsWith({ topicFilter: ['space'], topicsOff: ['space'] });
    await mount({ settings, onMessage });
    await until(() => expect(answer.mock.calls.some(([req]) => !req.cachedOnly)).toBe(true));
    expect(feedIds()).toEqual(firstIds);
  });

  it('keeps every story when tagging fails', async () => {
    const failing = (() => {
      throw new Error('Ollama is off.');
    }) as ClientOptions['onMessage'];
    await mount({ settings: settingsWith({ topicFilter: ['space'] }), onMessage: failing });
    await new Promise((done) => setTimeout(done, 100));
    expect(feedIds()).toEqual(firstIds);
  });
});
