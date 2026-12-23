// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedPage, FilterRule, ReadState, Story, UserNote } from '@core/types';
import { FEED_UI_CSS, FeedView, buildDefaultCommands, matchesBinding } from './index';
import type { FeedTopicFilter } from './FeedView';
import { StoryRow } from './StoryRow';

let container: HTMLDivElement;

const NOW_MS = 1_700_000_000_000;
const NOW_SEC = Math.floor(NOW_MS / 1000);

function makeStory(overrides: Partial<Story> & { id: number; title: string }): Story {
  return {
    kind: 'story',
    time: NOW_SEC - 3600,
    score: 100,
    descendants: 40,
    by: 'alice',
    domain: 'example.com',
    url: `https://example.com/${overrides.id}`,
    rank: 1,
    ...overrides,
  };
}

const SAMPLE_STORIES: Story[] = [
  makeStory({
    id: 101,
    rank: 1,
    title: 'SQLite WAL2 Checkpointing Deep Dive',
    domain: 'sqlite.org',
    url: 'https://sqlite.org/wal2',
    by: 'drh_fan',
    score: 200,
    descendants: 80,
    time: NOW_SEC - 10 * 3600, // older: 200 / (10 + 2) = 16.7 pts/hr
    actions: { upvote: 'vote?id=101&how=up&auth=tok1' },
  }),
  makeStory({
    id: 102,
    rank: 2,
    title: 'Show HN: Zero-Copy JSON Parser in Zig',
    flavor: 'show',
    domain: 'ziglang.dev',
    url: 'https://ziglang.dev/json',
    by: 'm_keller',
    score: 180,
    descendants: 52,
    time: NOW_SEC - 30 * 60, // very recent: 180 / (0.5 + 2) = 72 pts/hr (fastest velocity!)
    actions: { upvote: 'vote?id=102&how=up&auth=tok2' },
  }),
  makeStory({
    id: 103,
    rank: 3,
    title: 'Ten Productivity Habits for Staff Engineers',
    domain: 'medium.com',
    url: 'https://medium.com/habits',
    by: 'blogger',
    score: 50,
    descendants: 12,
    time: NOW_SEC - 4 * 3600,
  }),
];

const SAMPLE_PAGE: FeedPage = {
  ref: { kind: 'top', page: 1 },
  stories: SAMPLE_STORIES,
  moreHref: 'news?p=2',
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => {
    render(null, container);
  });
  container.remove();
});

describe('FeedView & StoryRow', () => {
  it('exports Shadow-DOM-safe FEED_UI_CSS', () => {
    expect(typeof FEED_UI_CSS).toBe('string');
    const css = readFileSync(resolve(process.cwd(), 'src/ui/feed/feed.css'), 'utf8');
    expect(css).toContain('.nw-feed-root');
    expect(css).toContain('.nw-story--cards');
    expect(css).toContain('.nw-story--table');
  });

  it('renders list, cards/card, and table layouts cleanly', () => {
    for (const layout of ['list', 'cards', 'card', 'table'] as const) {
      const expected = layout === 'card' ? 'cards' : layout;
      act(() => {
        render(<FeedView page={SAMPLE_PAGE} layout={layout} nowMs={NOW_MS} />, container);
      });
      const root = container.querySelector('.nw-feed-root');
      expect(root?.getAttribute('data-feed-style')).toBe(expected);
      const rows = container.querySelectorAll('li.nw-story');
      expect(rows.length).toBe(3);
      expect(rows[0]?.getAttribute('data-layout')).toBe(expected);
    }
  });

  it('sorts by points-per-hour and displays velocity badges', () => {
    act(() => {
      render(
        <FeedView page={SAMPLE_PAGE} defaultSort="points-per-hour" nowMs={NOW_MS} />,
        container,
      );
    });

    const rows = Array.from(container.querySelectorAll('li.nw-story'));
    // Story 102 has highest velocity (72 pts/hr) vs Story 101 (16.7 pts/hr)
    expect(rows[0]?.getAttribute('data-story-id')).toBe('102');
    expect(rows[1]?.getAttribute('data-story-id')).toBe('101');
    expect(container.querySelector('[data-velocity="true"]')?.textContent).toContain('pts/hr');
  });

  it('collapses filtered stories into an expandable bar with reveal toggle', () => {
    const rules: FilterRule[] = [
      {
        id: 'r1',
        enabled: true,
        name: 'domain:medium.com',
        target: 'domain',
        mode: 'contains',
        pattern: 'medium.com',
        action: 'collapse',
        createdAt: NOW_MS,
      },
    ];

    act(() => {
      render(<FeedView page={SAMPLE_PAGE} filterRules={rules} nowMs={NOW_MS} />, container);
    });

    // Story 103 is collapsed out of main list into filtered bar
    expect(container.querySelectorAll('li.nw-story').length).toBe(2);
    const filteredSection = container.querySelector('.nw-feed-filtered-bar');
    expect(filteredSection?.textContent).toContain('1 filtered story');

    // Expand the filtered group
    const toggleBtn = filteredSection?.querySelector('button') as HTMLButtonElement;
    act(() => {
      toggleBtn.click();
    });
    expect(container.querySelector('[data-filtered-story-id="103"]')).not.toBeNull();

    // Reveal the individual collapsed story back into the feed
    const revealBtn = container.querySelector(
      '[data-filtered-story-id="103"] button',
    ) as HTMLButtonElement;
    act(() => {
      revealBtn.click();
    });
    expect(container.querySelectorAll('li.nw-story').length).toBe(3);
  });

  it('supports keyboard j/k selection, x inline reader toggle, s save, and g n sequence', () => {
    const onToggleSave = vi.fn();
    const onTabChange = vi.fn();

    act(() => {
      render(
        <FeedView
          page={SAMPLE_PAGE}
          nowMs={NOW_MS}
          onToggleSave={onToggleSave}
          onTabChange={onTabChange}
          renderInlineSlot={(story) => <div data-test-inline={story.id}>Inline reader</div>}
        />,
        container,
      );
    });

    // Press 'j' twice -> selects 2nd story (id 102)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    });
    expect(container.querySelector('li[data-active="true"]')?.getAttribute('data-story-id')).toBe(
      '101',
    );

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    });
    expect(container.querySelector('li[data-active="true"]')?.getAttribute('data-story-id')).toBe(
      '102',
    );

    // Press 'k' -> moves back to 1st story (id 101)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    });
    expect(container.querySelector('li[data-active="true"]')?.getAttribute('data-story-id')).toBe(
      '101',
    );

    // Press 'x' -> expands inline reader slot below story 101
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    });
    expect(container.querySelector('[data-test-inline="101"]')).not.toBeNull();

    // Press 'x' again -> collapses inline reader slot
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    });
    expect(container.querySelector('[data-test-inline="101"]')).toBeNull();

    // Press 's' -> invokes onToggleSave with active story
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    });
    expect(onToggleSave).toHaveBeenCalledWith(SAMPLE_STORIES[0]);

    // Multi-key sequence 'g' then 'n' -> switches to New tab
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    });
    expect(onTabChange).toHaveBeenCalledWith('new');

    // Shortcuts are ignored when typing inside the search input
    const searchInput = container.querySelector('.nw-feed-search-input') as HTMLInputElement;
    act(() => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    });
    expect(container.querySelector('li[data-active="true"]')?.getAttribute('data-story-id')).toBe(
      '101',
    );
  });

  it('filters unread stories, renders +N new badges, user notes, and opaque upvote action', () => {
    const onUpvote = vi.fn();
    const readStates = new Map<number, ReadState>([
      [
        101,
        {
          storyId: 101,
          read: true,
          lastSeenDescendants: 66,
          updatedAt: NOW_MS - 1000,
        },
      ],
    ]);
    const userNotes: Record<string, UserNote> = {
      drh_fan: { user: 'drh_fan', tags: ['SQLite'], updatedAt: NOW_MS },
    };

    act(() => {
      render(
        <FeedView
          page={SAMPLE_PAGE}
          readStates={readStates}
          userNotes={userNotes}
          onUpvote={onUpvote}
          nowMs={NOW_MS}
        />,
        container,
      );
    });

    // +14 new comments badge (80 - 66) and user note tag
    expect(container.querySelector('[data-new-comments="14"]')?.textContent).toBe('+14 new');
    expect(container.textContent).toContain('SQLite');

    // Click upvote on story 101 -> passes opaque action string
    const upvoteBtn = container.querySelector(
      'li[data-story-id="101"] .nw-story__vote',
    ) as HTMLButtonElement;
    act(() => {
      upvoteBtn.click();
    });
    expect(onUpvote).toHaveBeenCalledWith(SAMPLE_STORIES[0], 'vote?id=101&how=up&auth=tok1');

    // Toggle "Hide read" -> hides read story 101
    const hideReadBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Hide read',
    )!;
    act(() => {
      hideReadBtn.click();
    });
    expect(container.querySelectorAll('li.nw-story').length).toBe(2);
    expect(container.querySelector('li[data-story-id="101"]')).toBeNull();
  });

  it('puts the domain beside or above the title, as set', () => {
    const show = (domainDisplay: 'inline' | 'kicker' | 'hidden') => {
      act(() => {
        render(
          <StoryRow
            story={makeStory({ id: 1, title: 'a', domain: 'example.com' })}
            domainDisplay={domainDisplay}
            nowMs={NOW_MS}
          />,
          container,
        );
      });
      return {
        above: container.querySelector('.nw-story__kicker .nw-story__domain') !== null,
        beside: container.querySelector('.nw-story__title-row .nw-story__domain') !== null,
      };
    };
    expect(show('inline')).toEqual({ above: false, beside: true });
    expect(show('kicker')).toEqual({ above: true, beside: false });
    expect(show('hidden')).toEqual({ above: false, beside: false });
  });

  it('marks the first story as the lead, except in cards and while searching', () => {
    const leads = () =>
      [...container.querySelectorAll('[data-lead="true"]')].map((el) =>
        el.getAttribute('data-story-id'),
      );
    const show = (props: Partial<Parameters<typeof FeedView>[0]>) =>
      act(() => render(<FeedView page={SAMPLE_PAGE} nowMs={NOW_MS} {...props} />, container));

    show({ layout: 'table' });
    expect(leads()).toEqual(['101']);
    expect(container.querySelector('.nw-story--lead')?.getAttribute('data-story-id')).toBe('101');

    show({ layout: 'table', searchQuery: 'zig' });
    expect(container.querySelectorAll('li.nw-story')).toHaveLength(1);
    expect(leads()).toEqual([]);

    show({ layout: 'table', searchQuery: '  ' });
    expect(leads()).toEqual(['101']);

    show({ layout: 'cards', searchQuery: '' });
    expect(leads()).toEqual([]);
  });

  it('grades stories by score and speed and tags the top three ranks', () => {
    const stories = [
      makeStory({ id: 1, title: 'a', rank: 1, score: 250, time: NOW_SEC - 90 * 3600 }),
      makeStory({ id: 2, title: 'b', rank: 3, score: 100, time: NOW_SEC - 90 * 3600 }),
      makeStory({ id: 3, title: 'c', rank: 4, score: 99, time: NOW_SEC - 90 * 3600 }),
      makeStory({ id: 4, title: 'd', rank: undefined, score: undefined }),
      makeStory({ id: 5, title: 'e', rank: 9, score: 180, time: NOW_SEC - 30 * 60 }),
    ];
    const read = (attr: string) =>
      Object.fromEntries(
        [...container.querySelectorAll('li.nw-story')].map((el) => [
          el.getAttribute('data-story-id'),
          el.getAttribute(attr),
        ]),
      );
    const page: FeedPage = { ref: { kind: 'top' }, stories };

    act(() => render(<FeedView page={page} nowMs={NOW_MS} />, container));
    expect(read('data-heat')).toEqual({ 1: 'high', 2: 'mid', 3: 'low', 4: 'low', 5: 'mid' });
    expect(read('data-top3')).toEqual({ 1: 'true', 2: 'true', 3: null, 4: null, 5: null });

    // 72 points per hour counts as hot while speed is on show.
    act(() => render(<FeedView page={page} nowMs={NOW_MS} sort="points-per-hour" />, container));
    expect(read('data-heat')[5]).toBe('high');

    act(() =>
      render(
        <FeedView page={page} nowMs={NOW_MS} layoutSettings={{ scores: 'hidden' }} />,
        container,
      ),
    );
    expect(Object.values(read('data-heat'))).toEqual([null, null, null, null, null]);
  });

  it('reports the stories on screen in their sorted and filtered order', () => {
    const onVisible = vi.fn();
    const show = (searchQuery: string) =>
      act(() =>
        render(
          <FeedView
            page={SAMPLE_PAGE}
            nowMs={NOW_MS}
            sort="points-per-hour"
            searchQuery={searchQuery}
            onVisibleStoriesChange={onVisible}
          />,
          container,
        ),
      );
    const last = () => (onVisible.mock.lastCall![0] as Story[]).map((s) => s.id);
    show('');
    expect(last()).toEqual([102, 101, 103]);
    show('medium.com');
    expect(last()).toEqual([103]);
  });

  it('matches key bindings and builds default command palette commands', () => {
    const cmdK = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true });
    expect(matchesBinding(cmdK, 'Mod+k')).toBe(true);
    expect(matchesBinding(cmdK, 'k')).toBe(false);

    const onNavigateFeed = vi.fn();
    const commands = buildDefaultCommands({
      onNavigateFeed,
      presets: [{ id: 'focus', name: 'Focus' }],
      onSwitchPreset: vi.fn(),
    });
    expect(commands.some((c) => c.id === 'nav.top' && c.shortcut === 'g t')).toBe(true);
    expect(commands.some((c) => c.id === 'preset.focus')).toBe(true);
  });
});

describe('FeedView in a shadow root', () => {
  it('scrolls the story selected with j into view', () => {
    const scrolled: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-story-id'));
    };
    const root = container.attachShadow({ mode: 'open' });
    act(() => {
      render(<FeedView page={SAMPLE_PAGE} nowMs={NOW_MS} />, root as unknown as HTMLElement);
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    });
    expect(scrolled).toEqual(['101']);
    act(() => render(null, root as unknown as HTMLElement));
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
});

describe('StoryRow topics & TopicPicker in FeedView', () => {
  function makeTopicFilter(overrides: Partial<FeedTopicFilter> = {}): FeedTopicFilter {
    return {
      enabled: true,
      onEnable: vi.fn(),
      topics: [
        { id: 'ai', name: 'AI', count: 2 },
        { id: 'security', name: 'Security', count: 1 },
        { id: 'space', name: 'Space', count: 0 },
        { id: 'programming', name: 'Programming', count: 3 },
      ],
      selected: [],
      onChange: vi.fn(),
      status: 'idle',
      error: null,
      onRetry: vi.fn(),
      onManage: vi.fn(),
      ...overrides,
    };
  }

  it('shows up to two topic names in StoryRow metadata across list, cards, and table layouts without Tag badges', () => {
    for (const layout of ['list', 'cards', 'table'] as const) {
      act(() => {
        render(
          <FeedView
            page={SAMPLE_PAGE}
            layout={layout}
            nowMs={NOW_MS}
            storyTopics={{
              101: ['Programming', 'Security', 'Extra'],
              102: ['AI'],
            }}
          />,
          container,
        );
      });

      const meta101 = container.querySelector('li[data-story-id="101"] .nw-story__meta')!;
      const topics101 = meta101.querySelector('.nw-story__topics')!;
      expect(topics101).not.toBeNull();
      expect(topics101.querySelectorAll('.nw-story__topic')).toHaveLength(2);
      expect(topics101.textContent).toContain('Programming');
      expect(topics101.textContent).toContain('Security');
      expect(topics101.textContent).not.toContain('Extra');
      expect(topics101.classList.contains('nw-tag')).toBe(false);
      expect(topics101.querySelector('.nw-tag')).toBeNull();

      const meta103 = container.querySelector('li[data-story-id="103"] .nw-story__meta')!;
      expect(meta103.querySelector('.nw-story__topics')).toBeNull();
    }
  });

  it('hides the Topics button when topicFilter is omitted', () => {
    act(() => {
      render(<FeedView page={SAMPLE_PAGE} nowMs={NOW_MS} />, container);
    });
    expect(container.querySelector('.nw-topic-picker')).toBeNull();
  });

  it('shows opt-in explanation and Turn on topics button when enabled is false', () => {
    const topicFilter = makeTopicFilter({ enabled: false });
    act(() => {
      render(<FeedView page={SAMPLE_PAGE} nowMs={NOW_MS} topicFilter={topicFilter} />, container);
    });

    const trigger = container.querySelector<HTMLButtonElement>('.nw-topic-picker__trigger')!;
    expect(trigger.textContent?.trim()).toBe('Topics');
    act(() => trigger.click());

    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('story titles and site names');

    const enableBtn = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Turn on topics',
    )!;
    expect(enableBtn).toBeDefined();
    act(() => enableBtn.click());
    expect(topicFilter.onEnable).toHaveBeenCalledTimes(1);
  });

  it('supports multi-select, count labels, zero-count quiet rows, Clear, loading/error states, Edit topics, and focus return', () => {
    const onChange = vi.fn();
    const onRetry = vi.fn();
    const onManage = vi.fn();

    const show = (overrides: Partial<FeedTopicFilter> = {}) => {
      const tf = makeTopicFilter({ onChange, onRetry, onManage, ...overrides });
      act(() => {
        render(<FeedView page={SAMPLE_PAGE} nowMs={NOW_MS} topicFilter={tf} />, container);
      });
    };

    show();
    const trigger = () => container.querySelector<HTMLButtonElement>('.nw-topic-picker__trigger')!;
    expect(trigger().textContent?.trim()).toBe('Topics');

    // Open popover
    act(() => trigger().click());
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector('.nw-topic-picker__clear')).toBeNull();

    // Zero-count row is marked empty yet still selectable
    const rows = [...dialog()!.querySelectorAll<HTMLLabelElement>('.nw-topic-picker__row')];
    expect(rows).toHaveLength(4);
    const spaceRow = rows.find((r) => r.textContent?.includes('Space'))!;
    expect(spaceRow.classList.contains('nw-topic-picker__row--empty')).toBe(true);
    const spaceCheckbox = spaceRow.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(spaceCheckbox.disabled).toBe(false);
    act(() => spaceCheckbox.click());
    expect(onChange).toHaveBeenCalledWith(['space']);

    // Single selection updates button label to "Topics: Security" and shows Clear
    show({ selected: ['security'] });
    expect(trigger().textContent?.trim()).toBe('Topics: Security');
    const clearBtn = dialog()!.querySelector<HTMLButtonElement>('.nw-topic-picker__clear')!;
    expect(clearBtn.textContent?.trim()).toBe('Clear');
    act(() => clearBtn.click());
    expect(onChange).toHaveBeenLastCalledWith([]);

    // Multiple selection updates button label to "Topics: 3"
    show({ selected: ['ai', 'security', 'space'] });
    expect(trigger().textContent?.trim()).toBe('Topics: 3');

    // Loading status
    show({ status: 'loading' });
    expect(dialog()!.textContent).toContain('Tagging stories');

    // Error status with Retry
    show({ status: 'error', error: 'Provider timed out.' });
    expect(dialog()!.textContent).toContain('Provider timed out.');
    const retryBtn = [...dialog()!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Retry',
    )!;
    act(() => retryBtn.click());
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Escape closes popover and returns focus to trigger button
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger());

    // Outside click closes popover and returns focus to trigger button
    act(() => trigger().click());
    expect(dialog()).not.toBeNull();
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger());

    // Edit topics calls onManage and closes popover
    act(() => trigger().click());
    const editBtn = [...dialog()!.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Edit topics',
    )!;
    act(() => editBtn.click());
    expect(onManage).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it('clears the topic filter from the empty state when no stories match', () => {
    const topicFilter = makeTopicFilter({ selected: ['space'] });
    act(() => {
      render(
        <FeedView
          page={{ ref: { kind: 'top', page: 1 }, stories: [] }}
          nowMs={NOW_MS}
          topicFilter={topicFilter}
        />,
        container,
      );
    });

    expect(container.textContent).toContain('No matching stories');
    const clearBtn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Clear feed filters',
    )!;
    expect(clearBtn).toBeDefined();
    act(() => clearBtn.click());
    expect(topicFilter.onChange).toHaveBeenCalledWith([]);
  });
});
