// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleDoc, Story, Summary } from '@core/types';
import {
  ArticlePane,
  FeedRail,
  InlineReader,
  NonArticleView,
  POST_PANE_MIN_CHARS,
  POST_PANE_MIN_WORDS,
  READER_UI_CSS,
  SplitReaderView,
  SummaryPanel,
  getTextPostStats,
  isLongTextPost,
  storyToTextPost,
  type SplitReaderViewProps,
  type StoryPager,
} from './index';

const here = dirname(fileURLToPath(import.meta.url));

let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => {
    render(null, container);
  });
  container.remove();
  vi.useRealTimers();
});

function makeDoc(overrides: Partial<ArticleDoc> = {}): ArticleDoc {
  return {
    schema: 1,
    url: 'https://sqlite.org/wal2.html',
    finalUrl: 'https://sqlite.org/wal2.html',
    kind: 'article',
    confidence: 0.95,
    title: 'SQLite on NVMe: WAL2 Checkpointing',
    byline: 'D. Richard Hipp',
    siteName: 'SQLite',
    wordCount: 1420,
    readingMinutes: 7,
    html: '<p>Write-ahead logging changed how embedded databases handle concurrent readers.</p><p>WAL2 keeps two log files on disk.</p>',
    text: 'Write-ahead logging changed how embedded databases handle concurrent readers. WAL2 keeps two log files on disk.',
    blocks: [
      {
        type: 'p',
        text: 'Write-ahead logging changed how embedded databases handle concurrent readers.',
      },
    ],
    contentHash: 'abc123',
    extractor: { name: 'readability', version: '1', method: 'readability' },
    quality: { flags: [] },
    assets: [],
    fetchedAt: 1_700_000_000_000,
    source: 'live',
    extraction: 'ok',
    ...overrides,
  };
}

function makeStory(overrides: Partial<Story> = {}): Story {
  return {
    id: 41290000,
    kind: 'story',
    title: 'Zero-Allocation JSON Streaming in Zig',
    url: 'https://ziglang.dev/json-stream',
    domain: 'ziglang.dev',
    by: 'm_keller',
    time: 1_700_000_000,
    score: 312,
    descendants: 97,
    ...overrides,
  };
}

function makeSummary(overrides: Partial<Summary> = {}): Summary {
  return {
    key: 'thread:41290000:keypoints:chrome-builtin:gemini-nano:v1:abc',
    targetKind: 'thread',
    targetId: '41290000',
    kind: 'keypoints',
    provider: 'chrome-builtin',
    model: 'gemini-nano',
    promptVersion: 'v1',
    contentHash: 'abc',
    text: 'Key takeaways from the discussion.',
    points: [
      {
        text: 'p99.9 latency dropped from 84ms to 19ms under WAL2.',
        citations: [{ commentId: 41290418, quote: 'p99.9 dropped from 84ms to 19ms' }],
      },
      {
        text: 'Replication daemons need dual-file support before upgrading.',
        citations: [{ commentId: 41290501 }],
      },
    ],
    createdAt: 1_700_000_100_000,
    ...overrides,
  };
}

describe('READER_UI_CSS', () => {
  it('exports Shadow-DOM-safe reader stylesheet string', () => {
    expect(typeof READER_UI_CSS).toBe('string');
    const css = readFileSync(resolve(here, 'reader.css'), 'utf8');
    expect(css).toContain('65ch');
    expect(css).toContain('.nw-reader-quote-mark');
    expect(css).toContain('.nw-summary-panel .nw-skeleton');
    expect(css).toContain('prefers-reduced-motion: reduce');
  });
});

describe('ArticlePane', () => {
  it('renders ArticleDoc title, reading time, byline, and sanitized HTML', () => {
    const doc = makeDoc();
    act(() => {
      render(<ArticlePane doc={doc} />, container);
    });

    expect(container.querySelector('.nw-reader-title')?.textContent).toBe(
      'SQLite on NVMe: WAL2 Checkpointing',
    );
    expect(container.textContent).toContain('7 min read');
    expect(container.textContent).toContain('D. Richard Hipp');
    expect(container.querySelector('.nw-reader-body')?.innerHTML).toContain(
      'WAL2 keeps two log files on disk.',
    );
    expect(container.querySelector('mark.nw-reader-quote-mark')).toBeNull();
  });

  it('renders paywall quality warning banner with fallback action', () => {
    const onOpenNewTab = vi.fn();
    const doc = makeDoc({
      quality: { flags: ['paywall'] },
    });
    act(() => {
      render(<ArticlePane doc={doc} onOpenNewTab={onOpenNewTab} />, container);
    });

    const banner = container.querySelector('.nw-article-banner--danger');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('paywalled');

    const fallbackBtn = banner?.querySelector('button');
    expect(fallbackBtn).not.toBeNull();
    act(() => {
      fallbackBtn?.click();
    });
    expect(onOpenNewTab).toHaveBeenCalledWith('https://sqlite.org/wal2.html');
  });

  it('highlights quoted passages only when highlightQuotes is provided', () => {
    const doc = makeDoc();
    act(() => {
      render(<ArticlePane doc={doc} highlightQuotes={['WAL2 keeps two log files']} />, container);
    });

    const mark = container.querySelector('mark.nw-reader-quote-mark');
    expect(mark).not.toBeNull();
    expect(mark?.textContent).toBe('WAL2 keeps two log files');
  });

  it('adjusts font scale with A+ / A- buttons', () => {
    const onFontScaleChange = vi.fn();
    const doc = makeDoc();
    act(() => {
      render(<ArticlePane doc={doc} onFontScaleChange={onFontScaleChange} />, container);
    });

    const inc = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Increase font size"]',
    );
    expect(inc).not.toBeNull();
    act(() => {
      inc?.click();
    });
    expect(onFontScaleChange).toHaveBeenCalledWith(1.1);
  });

  it('renders live-frame with stall timer and fires onFrameStalled when unloaded', () => {
    vi.useFakeTimers();
    const onFrameStalled = vi.fn();

    act(() => {
      render(
        <ArticlePane
          url="https://example.com/article"
          activeStep="live-frame"
          ladderSettings={{ allowLiveFrames: true }}
          frameStallTimeoutMs={3000}
          onFrameStalled={onFrameStalled}
        />,
        container,
      );
    });

    const iframe = container.querySelector('iframe.nw-article-frame');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('sandbox')).toContain('allow-scripts');

    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(onFrameStalled).toHaveBeenCalledWith('stall', 'https://example.com/article');
    expect(container.querySelector('.nw-article-banner--danger')).not.toBeNull();
  });

  it('renders loading skeleton and error state with fallback button', () => {
    const onOpenNewTab = vi.fn();
    act(() => {
      render(<ArticlePane url="https://example.com/post" loading />, container);
    });
    expect(container.querySelectorAll('.nw-skeleton').length).toBeGreaterThan(0);

    act(() => {
      render(
        <ArticlePane
          url="https://example.com/post"
          error="Network timeout"
          onOpenNewTab={onOpenNewTab}
        />,
        container,
      );
    });
    expect(container.textContent).toContain('Network timeout');
    const fallback = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open in New tab'),
    );
    expect(fallback).toBeDefined();
    act(() => {
      fallback?.click();
    });
    expect(onOpenNewTab).toHaveBeenCalledWith('https://example.com/post');
  });

  it('shows loading state on Summarize button when summaryLoading is true', () => {
    const onSummarize = vi.fn();
    act(() => {
      render(<ArticlePane doc={makeDoc()} onSummarize={onSummarize} summaryLoading />, container);
    });

    const btn = container.querySelector<HTMLButtonElement>('.nw-summarize-btn');
    expect(btn).not.toBeNull();
    expect(btn?.disabled).toBe(true);
    expect(btn?.getAttribute('aria-busy')).toBe('true');
    expect(btn?.textContent?.trim()).toBe('Summarizing');
    expect(btn?.querySelector('.nw-btn-spinner')).not.toBeNull();
  });
});

describe('NonArticleView', () => {
  it('renders click-to-load YouTube poster with no iframe until clicked', () => {
    act(() => {
      render(
        <NonArticleView url="https://www.youtube.com/watch?v=dQw4w9WgXcQ" title="Demo Talk" />,
        container,
      );
    });

    expect(container.querySelector('iframe')).toBeNull();
    const poster = container.querySelector('img.nw-video-poster');
    expect(poster).not.toBeNull();
    expect(poster?.getAttribute('src')).toContain('dQw4w9WgXcQ');

    const loadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Load YouTube video'),
    );
    expect(loadBtn).toBeDefined();
    act(() => {
      loadBtn?.click();
    });

    const iframe = container.querySelector('iframe.nw-video-iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });

  it('renders PDF card with object preview and Open PDF button', () => {
    const onOpenOriginal = vi.fn();
    act(() => {
      render(
        <NonArticleView
          url="https://example.com/whitepaper.pdf"
          title="Whitepaper"
          onOpenOriginal={onOpenOriginal}
        />,
        container,
      );
    });

    const obj = container.querySelector('object[type="application/pdf"]');
    expect(obj).not.toBeNull();
    expect(obj?.getAttribute('data')).toContain('whitepaper.pdf');

    const openBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open PDF'),
    );
    expect(openBtn).toBeDefined();
    act(() => {
      openBtn?.click();
    });
    expect(onOpenOriginal).toHaveBeenCalledWith('https://example.com/whitepaper.pdf');
  });

  it('renders arXiv paper card with Abstract, PDF, and HTML links', () => {
    act(() => {
      render(
        <NonArticleView url="https://arxiv.org/abs/2307.09288" title="Llama 2 Technical Report" />,
        container,
      );
    });

    const links = Array.from(container.querySelectorAll('a')).map((a) => ({
      text: a.textContent?.trim(),
      href: a.getAttribute('href'),
    }));
    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: 'Abstract', href: 'https://arxiv.org/abs/2307.09288' }),
        expect.objectContaining({ text: 'PDF', href: 'https://arxiv.org/pdf/2307.09288' }),
        expect.objectContaining({ text: 'HTML', href: 'https://arxiv.org/html/2307.09288' }),
      ]),
    );
  });

  it('renders zoomable image viewer, HTML5 audio player, GitHub repo, and social card', () => {
    act(() => {
      render(<NonArticleView url="https://example.com/diagram.png" title="Diagram" />, container);
    });
    const img = container.querySelector<HTMLImageElement>('img.nw-image-viewer');
    expect(img?.getAttribute('data-zoomed')).toBe('false');
    act(() => {
      img?.click();
    });
    expect(img?.getAttribute('data-zoomed')).toBe('true');

    act(() => {
      render(<NonArticleView url="https://example.com/episode.mp3" title="Episode 1" />, container);
    });
    const audio = container.querySelector('audio[controls]');
    expect(audio).not.toBeNull();

    act(() => {
      render(<NonArticleView url="https://github.com/sqlite/sqlite" title="SQLite" />, container);
    });
    expect(container.textContent).toContain('sqlite/sqlite');
    expect(container.textContent).toContain('Open on GitHub');

    act(() => {
      render(
        <NonArticleView url="https://x.com/dan_abramov/status/1234567890" title="Post" />,
        container,
      );
    });
    expect(container.textContent).toContain('@dan_abramov');
    expect(container.textContent).toContain('Open post');
  });
});

describe('SummaryPanel', () => {
  it('renders bullet points, provider/model badge, and fires onJumpToComment on citation click', () => {
    const onJumpToComment = vi.fn();
    const onRefresh = vi.fn();

    act(() => {
      render(
        <SummaryPanel
          summary={makeSummary()}
          onJumpToComment={onJumpToComment}
          onRefresh={onRefresh}
        />,
        container,
      );
    });

    expect(container.querySelector('[data-testid="summary-provider-badge"]')?.textContent).toBe(
      'Chrome built-in · gemini-nano',
    );
    expect(container.querySelectorAll('.nw-summary-points li')).toHaveLength(2);

    const citationBtn = container.querySelector<HTMLButtonElement>('.nw-summary-citation');
    expect(citationBtn?.textContent).toBe('[41290418]');
    act(() => {
      citationBtn?.click();
    });
    expect(onJumpToComment).toHaveBeenCalledWith(41290418);
  });

  it('renders loading skeleton, error state, and privacy notice when unconfigured or needing permission', () => {
    act(() => {
      render(<SummaryPanel loading />, container);
    });
    expect(container.querySelectorAll('.nw-skeleton').length).toBeGreaterThan(0);

    act(() => {
      render(<SummaryPanel error="Rate limit exceeded" />, container);
    });
    expect(container.textContent).toContain('Rate limit exceeded');

    const onConfigure = vi.fn();
    act(() => {
      render(<SummaryPanel configured={false} onConfigure={onConfigure} />, container);
    });
    expect(container.textContent).toContain('Summaries are off');
    act(() => {
      container.querySelector('button')?.click();
    });
    expect(onConfigure).toHaveBeenCalledTimes(1);

    const onRequestPermission = vi.fn();
    act(() => {
      render(
        <SummaryPanel
          needsPermission
          providerLabel="OpenAI"
          onRequestPermission={onRequestPermission}
        />,
        container,
      );
    });
    expect(container.textContent).toContain('Host access for OpenAI is required');
    act(() => {
      container.querySelector('button')?.click();
    });
    expect(onRequestPermission).toHaveBeenCalledTimes(1);
  });

  it('shows visible loading text, single status region, and aria-hidden spinner/skeletons', () => {
    const onClose = vi.fn();
    act(() => {
      render(<SummaryPanel loading targetKind="article" onClose={onClose} />, container);
    });

    const section = container.querySelector('section.nw-summary-panel');
    expect(section?.getAttribute('aria-busy')).toBe('true');

    const statusRegions = container.querySelectorAll('[role="status"]');
    expect(statusRegions).toHaveLength(1);
    expect(statusRegions[0]?.textContent).toContain('Summarizing article');

    const spinner = container.querySelector('.nw-summary-loading .nw-btn-spinner');
    expect(spinner?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('.nw-summary-skeleton')?.getAttribute('aria-hidden')).toBe(
      'true',
    );
    expect(container.querySelectorAll('.nw-skeleton')).toHaveLength(3);

    const closeBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Hide summary"]',
    );
    expect(closeBtn).not.toBeNull();
    act(() => {
      closeBtn?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    act(() => {
      render(<SummaryPanel loading targetKind="thread" />, container);
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Summarizing thread');

    act(() => {
      render(<SummaryPanel loading />, container);
    });
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Summarizing');
  });

  it('shows the slow hint after 10s, clears on completion/unmount, and restarts for a new request', () => {
    vi.useFakeTimers();

    act(() => {
      render(<SummaryPanel loading targetKind="article" />, container);
    });
    expect(container.textContent).not.toContain('Still working. Long text can take a minute.');

    act(() => {
      vi.advanceTimersByTime(9_999);
    });
    expect(container.textContent).not.toContain('Still working. Long text can take a minute.');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.textContent).toContain('Still working. Long text can take a minute.');

    // Finishing clears the slow state.
    act(() => {
      render(
        <SummaryPanel loading={false} summary={makeSummary()} targetKind="article" />,
        container,
      );
    });
    expect(container.textContent).not.toContain('Still working. Long text can take a minute.');

    // Starting a new request restarts the 10s timer from zero.
    act(() => {
      render(<SummaryPanel loading summary={makeSummary()} targetKind="article" />, container);
    });
    expect(container.textContent).not.toContain('Still working. Long text can take a minute.');
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(container.textContent).toContain('Still working. Long text can take a minute.');

    // Unmounting clears the timer without throwing.
    act(() => {
      render(null, container);
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the existing summary dimmed below the loading row when regenerating', () => {
    act(() => {
      render(<SummaryPanel loading summary={makeSummary()} targetKind="thread" />, container);
    });

    expect(container.querySelector('.nw-summary-loading')?.textContent).toContain(
      'Summarizing thread',
    );
    expect(container.querySelectorAll('.nw-skeleton')).toHaveLength(0);
    const stale = container.querySelector('.nw-summary-content--stale');
    expect(stale).not.toBeNull();
    expect(stale?.textContent).toContain('p99.9 latency dropped from 84ms to 19ms under WAL2.');
  });

  it('shows the unconfigured notice ahead of an error', () => {
    const onConfigure = vi.fn();
    act(() => {
      render(
        <SummaryPanel configured={false} error="Something failed" onConfigure={onConfigure} />,
        container,
      );
    });

    expect(container.textContent).toContain('Summaries are off');
    expect(container.textContent).not.toContain('Something failed');
    act(() => {
      container.querySelector<HTMLButtonElement>('button')?.click();
    });
    expect(onConfigure).toHaveBeenCalledTimes(1);
  });

  it('shows an error state with Retry when requested returned null, and not before a request', () => {
    act(() => {
      render(<SummaryPanel configured summary={null} error={null} />, container);
    });
    expect(container.querySelector('.nw-state-view--error')).toBeNull();

    const onRefresh = vi.fn();
    act(() => {
      render(
        <SummaryPanel configured requested summary={null} error={null} onRefresh={onRefresh} />,
        container,
      );
    });
    expect(container.querySelector('.nw-state-view--error')).not.toBeNull();
    expect(container.textContent).toContain('No summary was returned.');
    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry summary'),
    );
    expect(retryBtn).toBeDefined();
    act(() => {
      retryBtn?.click();
    });
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('scrolls into view once on open, not when result arrives, and respects reduced motion', () => {
    const scrollCalls: ScrollIntoViewOptions[] = [];
    Element.prototype.scrollIntoView = function (
      this: Element,
      arg?: boolean | ScrollIntoViewOptions,
    ) {
      scrollCalls.push(typeof arg === 'object' && arg ? arg : {});
    };

    try {
      act(() => {
        render(<SummaryPanel loading targetKind="article" />, container);
      });
      expect(scrollCalls).toHaveLength(1);
      expect(scrollCalls[0]).toEqual({ block: 'nearest', behavior: 'smooth' });

      // Result arriving must not scroll again.
      act(() => {
        render(
          <SummaryPanel loading={false} summary={makeSummary()} targetKind="article" />,
          container,
        );
      });
      expect(scrollCalls).toHaveLength(1);

      // Under data-motion="reduced", scroll behavior must be 'auto'.
      scrollCalls.length = 0;
      act(() => {
        render(null, container);
      });
      container.setAttribute('data-motion', 'reduced');
      act(() => {
        render(<SummaryPanel loading targetKind="article" />, container);
      });
      expect(scrollCalls).toHaveLength(1);
      expect(scrollCalls[0]).toEqual({ block: 'nearest', behavior: 'auto' });
      container.removeAttribute('data-motion');
    } finally {
      Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
    }
  });
});

describe('SplitReaderView', () => {
  it('toggles orientation, reports ratio changes per orientation, supports fullscreen/collapse, and Escape closes split', () => {
    const onRatioChange = vi.fn();
    const onOrientationChange = vi.fn();
    const onClose = vi.fn();

    act(() => {
      render(
        <SplitReaderView
          article={{ doc: makeDoc() }}
          ratioHorizontal={0.6}
          ratioVertical={0.4}
          onRatioChange={onRatioChange}
          onOrientationChange={onOrientationChange}
          onClose={onClose}
        >
          <div data-testid="comments-body">Comments list</div>
        </SplitReaderView>,
        container,
      );
    });

    // Starts horizontal with ratio 0.6 (60%)
    const separator = container.querySelector<HTMLDivElement>('[role="separator"]');
    expect(separator?.getAttribute('aria-valuenow')).toBe('60');

    // Keyboard resize in horizontal mode
    act(() => {
      separator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenCalledWith(0.62, 'horizontal');

    // Toggle orientation to vertical
    const orientBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Switch to vertical split"]',
    );
    expect(orientBtn).not.toBeNull();
    act(() => {
      orientBtn?.click();
    });
    expect(onOrientationChange).toHaveBeenCalledWith('vertical');
    expect(container.querySelector('.nw-split-reader')?.getAttribute('data-orientation')).toBe(
      'vertical',
    );
    expect(container.querySelector('[role="separator"]')?.getAttribute('aria-valuenow')).toBe('40');

    // Fullscreen article pane hides comments pane
    const expandArticle = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Article',
    );
    act(() => {
      expandArticle?.click();
    });
    expect(container.querySelector('[data-testid="comments-body"]')).toBeNull();

    // Restore split
    const restoreBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Both',
    );
    act(() => {
      restoreBtn?.click();
    });
    expect(container.querySelector('[data-testid="comments-body"]')).not.toBeNull();

    // Collapse article pane
    const hideArticle = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Comments',
    );
    act(() => {
      hideArticle?.click();
    });
    expect(container.querySelector('.nw-article-pane')).toBeNull();
    expect(container.querySelector('[data-testid="comments-body"]')).not.toBeNull();

    // Escape closes split
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows loading state on Summarize button and forwards configured/onConfigure to SummaryPanel', () => {
    const story = makeStory();
    const doc = makeDoc({ url: story.url!, finalUrl: story.url!, title: story.title });
    const onToggleSummary = vi.fn();
    const onConfigureSummary = vi.fn();

    act(() => {
      render(
        <InlineReader
          story={story}
          doc={doc}
          showSummary
          summaryLoading
          onToggleSummary={onToggleSummary}
        />,
        container,
      );
    });

    const sumBtn = container.querySelector<HTMLButtonElement>('.nw-summarize-btn');
    expect(sumBtn?.disabled).toBe(true);
    expect(sumBtn?.getAttribute('aria-busy')).toBe('true');
    expect(sumBtn?.textContent?.trim()).toBe('Summarizing');
    expect(sumBtn?.querySelector('.nw-btn-spinner')).not.toBeNull();

    act(() => {
      render(
        <InlineReader
          story={story}
          doc={doc}
          showSummary
          summaryConfigured={false}
          onConfigureSummary={onConfigureSummary}
          onToggleSummary={onToggleSummary}
        />,
        container,
      );
    });

    expect(container.textContent).toContain('Summaries are off');
    const cfgBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Configure summaries'),
    );
    expect(cfgBtn).toBeDefined();
    act(() => {
      cfgBtn?.click();
    });
    expect(onConfigureSummary).toHaveBeenCalledTimes(1);
  });
});

describe('SplitReaderView with the article in the next tab', () => {
  it('shows only the comments until the article is needed here again', () => {
    const show = (articleBeside: boolean) => {
      act(() => {
        render(
          <SplitReaderView article={{ doc: makeDoc() }} articleBeside={articleBeside}>
            <div>Comments</div>
          </SplitReaderView>,
          container,
        );
      });
      return container.querySelector('.nw-split-reader')?.getAttribute('data-pane');
    };
    expect(show(false)).toBe('both');
    expect(show(true)).toBe('secondary');
    const both = [...container.querySelectorAll<HTMLButtonElement>('.nw-ladder-step')].find(
      (b) => b.textContent === 'Both',
    )!;
    act(() => both.click());
    expect(show(true)).toBe('both');
    show(false);
    expect(show(true)).toBe('secondary');
  });
});

describe('SplitReaderView story rail', () => {
  const stories = [
    makeStory({ id: 1, title: 'First', rank: 1, score: 300, descendants: 12 }),
    makeStory({ id: 2, title: 'Second', rank: 2, score: 120, descendants: 30 }),
    makeStory({ id: 3, title: 'Third', rank: 3, score: 8, descendants: 0 }),
  ];

  function show(props: Partial<SplitReaderViewProps> = {}) {
    act(() => {
      render(
        <SplitReaderView
          article={{ doc: makeDoc() }}
          stories={stories}
          activeStoryId={2}
          onSelectStory={() => undefined}
          {...props}
        >
          <div data-testid="comments-body">Comments</div>
        </SplitReaderView>,
        container,
      );
    });
  }
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  const click = (el: HTMLElement | null | undefined) => {
    expect(el).toBeTruthy();
    act(() => el!.click());
  };
  const divider = () =>
    container.querySelector<HTMLElement>('[role="separator"][aria-label="Resize story list pane"]');
  const railPane = () => container.querySelector<HTMLElement>('.nw-split-reader__rail-pane');
  const width = () => Number(divider()!.getAttribute('aria-valuenow'));
  const press = (key: string, shiftKey = false) =>
    act(() => {
      divider()!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
    });

  it('resizes with the keyboard within its limits', () => {
    const onWidth = vi.fn();
    show({ feedRailWidthPx: 340, onFeedRailWidthChange: onWidth });
    expect(width()).toBe(340);

    press('ArrowRight');
    expect(width()).toBe(356);
    press('ArrowLeft', true);
    expect(width()).toBe(316);
    press('Home');
    expect(width()).toBe(240);
    press('ArrowLeft');
    expect(width()).toBe(240);
    press('End');
    expect(width()).toBe(560);
    press('Enter');
    expect(width()).toBe(340);
    expect(onWidth.mock.calls.map(([px]) => px)).toEqual([356, 316, 240, 240, 560, 340]);
    expect(railPane()!.style.flex).toContain('340px');
  });

  it('resizes by dragging, only between press and release', () => {
    const onWidth = vi.fn();
    show({ feedRailWidthPx: 340, onFeedRailWidthChange: onWidth });
    const move = (clientX: number) =>
      act(() => {
        window.dispatchEvent(new MouseEvent('pointermove', { clientX }));
      });
    const down = (init: MouseEventInit) =>
      act(() => {
        divider()!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, ...init }));
      });

    move(500);
    down({ button: 2 });
    move(500);
    expect(onWidth).not.toHaveBeenCalled();

    // Grabbing the divider anywhere on its width must not move it.
    down({ button: 0, clientX: 446 });
    move(446);
    expect(width()).toBe(340);
    move(506);
    expect(width()).toBe(400);
    move(5000);
    expect(width()).toBe(560);
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup'));
    });
    move(400);
    expect(width()).toBe(560);

    act(() => {
      divider()!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(width()).toBe(340);
  });

  it('collapses and reopens, moving focus to the toggle that brings it back', () => {
    const onToggle = vi.fn();
    show({ onToggleFeedRail: onToggle });
    const toggle = () => button('Story list');
    expect(toggle()?.getAttribute('aria-pressed')).toBe('true');

    button('Hide story list')!.focus();
    click(button('Hide story list'));
    expect(railPane()).toBeNull();
    expect(divider()).toBeNull();
    expect(onToggle).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(toggle());
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false');

    click(toggle());
    expect(railPane()).not.toBeNull();
    expect(onToggle).toHaveBeenLastCalledWith(true);
  });

  it('follows showFeedRail when it is controlled', () => {
    const onToggle = vi.fn();
    show({ showFeedRail: false, onToggleFeedRail: onToggle });
    expect(railPane()).toBeNull();
    click(button('Story list'));
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(railPane()).toBeNull();
    show({ showFeedRail: true, onToggleFeedRail: onToggle });
    expect(railPane()).not.toBeNull();
  });

  it('goes back to the feed, falling back to closing the split', () => {
    const back = () =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === 'All stories');
    const onBackToFeed = vi.fn();
    const onClose = vi.fn();
    show({ onBackToFeed, onClose });
    click(back());
    expect(onBackToFeed).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    show({ onBackToFeed: undefined, onClose });
    click(back());
    expect(onClose).toHaveBeenCalledTimes(1);
    show({ onBackToFeed: undefined, onClose: undefined });
    expect(back()).toBeUndefined();
  });

  it('steps between stories and disables the ends', () => {
    const onPrevStory = vi.fn();
    const onNextStory = vi.fn();
    show({
      onPrevStory,
      onNextStory,
      hasPrevStory: true,
      hasNextStory: true,
      storyPositionLabel: '2 / 3',
    });
    expect(container.textContent).toContain('2 / 3');
    click(button('Previous story'));
    click(button('Next story'));
    expect(onPrevStory).toHaveBeenCalledTimes(1);
    expect(onNextStory).toHaveBeenCalledTimes(1);

    show({ onPrevStory: undefined, onNextStory, hasPrevStory: false, hasNextStory: true });
    expect(button('Previous story')?.disabled).toBe(true);
    expect(button('Next story')?.disabled).toBe(false);
  });

  it('selects a story from the rail and keeps the active one in view', () => {
    const scrolled: (string | null)[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-story-id'));
    };
    const onSelectStory = vi.fn();
    show({ onSelectStory });
    const current = () =>
      container.querySelector('.nw-feed-rail [aria-current="true"]')?.textContent;
    expect(current()).toContain('Second');
    click(container.querySelector<HTMLElement>('.nw-feed-rail [data-story-id="3"] button'));
    expect(onSelectStory).toHaveBeenCalledWith(stories[2]);

    show({ onSelectStory, activeStoryId: 3 });
    expect(current()).toContain('Third');
    expect(scrolled).toEqual(['2', '3']);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('starts the next story at the top of both panes', () => {
    show();
    const scrollers = [
      ...container.querySelectorAll('.nw-article-scroll, .nw-split-reader__comments'),
    ];
    expect(scrollers).toHaveLength(2);
    for (const el of scrollers) el.scrollTop = 400;
    show();
    expect(scrollers.map((el) => el.scrollTop)).toEqual([400, 400]);
    show({ activeStoryId: 3 });
    expect(scrollers.map((el) => el.scrollTop)).toEqual([0, 0]);
  });

  it('gives nothing about scores or counts away when they are hidden', () => {
    show({ railShowScores: false, railShowCommentCount: false, railShowRank: false });
    const rail = container.querySelector('.nw-feed-rail__list')!;
    expect(rail.textContent).not.toMatch(/300|▲|cmt/);
    expect(rail.querySelector('[data-heat]')).toBeNull();
    expect(rail.querySelector('.nw-feed-rail__rank')).toBeNull();
  });

  it('shows only comments for a story without a link', () => {
    show({ commentsOnly: true });
    expect(container.querySelector('.nw-article-pane')).toBeNull();
    expect(container.querySelector('[data-testid="comments-body"]')).not.toBeNull();
    // The choice made for other stories comes back with the next article.
    show({ commentsOnly: false });
    expect(container.querySelector('.nw-article-pane')).not.toBeNull();
  });

  it('reports postPaneVisible for text posts across Both, Comments, Article, and commentsOnly', () => {
    const longHtml =
      '<p>Tell HN: we spent six months moving our primary queue off a managed broker onto a single Postgres table with advisory locks and SKIP LOCKED.</p>' +
      '<p>Throughput stayed well above our peak traffic, operational incidents dropped to zero, and our monthly bill fell by roughly four thousand dollars.</p>' +
      '<p>Here are the schema details, vacuum settings, and failure modes we hit along the way.</p>';
    const post = {
      title: 'Tell HN: Moving our job queue to Postgres',
      text: longHtml,
      by: 'pg_fan',
      time: 1_699_996_400,
      score: 184,
    };

    const states: boolean[] = [];
    const renderSplit = (commentsOnly = false) =>
      act(() => {
        render(
          <SplitReaderView article={{ post, nowMs: 1_700_000_000_000 }} commentsOnly={commentsOnly}>
            {({ postPaneVisible }) => {
              states.push(postPaneVisible);
              return (
                <div data-testid="comments-body">
                  {!postPaneVisible ? <div class="nw-thread-header__text">body</div> : null}
                </div>
              );
            }}
          </SplitReaderView>,
          container,
        );
      });

    renderSplit(false);
    expect(container.querySelector('[aria-label="Post pane"]')).not.toBeNull();
    expect(container.querySelector('.nw-thread-header__text')).toBeNull();
    expect(states.at(-1)).toBe(true);

    const paneBtn = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('.nw-ladder-step')].find(
        (b) => b.textContent === label,
      )!;
    expect(paneBtn('Article').disabled).toBe(false);
    expect(paneBtn('Both').disabled).toBe(false);
    expect(paneBtn('Comments').disabled).toBe(false);

    // Switching to Comments hides the post pane and exposes post text in the thread header.
    act(() => paneBtn('Comments').click());
    expect(container.querySelector('[aria-label="Post pane"]')).toBeNull();
    expect(container.querySelector('.nw-thread-header__text')).not.toBeNull();
    expect(states.at(-1)).toBe(false);

    // Switching to Article shows only the post pane.
    act(() => paneBtn('Article').click());
    expect(container.querySelector('[aria-label="Post pane"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="comments-body"]')).toBeNull();

    // Switching back to Both restores two panes with no duplicated text.
    act(() => paneBtn('Both').click());
    expect(container.querySelector('[aria-label="Post pane"]')).not.toBeNull();
    expect(container.querySelector('.nw-thread-header__text')).toBeNull();
    expect(states.at(-1)).toBe(true);

    // commentsOnly forces Comments view and reports postPaneVisible=false, then restores Both.
    renderSplit(true);
    expect(container.querySelector('[aria-label="Post pane"]')).toBeNull();
    expect(container.querySelector('.nw-thread-header__text')).not.toBeNull();
    expect(states.at(-1)).toBe(false);
    renderSplit(false);
    expect(container.querySelector('[aria-label="Post pane"]')).not.toBeNull();
    expect(states.at(-1)).toBe(true);
  });
});

describe('text post pane helpers & ArticlePane post mode', () => {
  const longText =
    '<p>Tell HN: we rebuilt our internal telemetry pipeline over the winter using flat files on object storage and DuckDB for ad-hoc queries.</p>' +
    '<p>The old cluster needed three engineers to keep healthy during traffic spikes. The new setup runs on two small machines and handles ten times the volume without breaking a sweat.</p>';

  it('distinguishes real text posts from short, empty, bare-URL, and link stories', () => {
    expect(isLongTextPost(null)).toBe(false);
    expect(isLongTextPost({ url: undefined, text: undefined })).toBe(false);
    expect(isLongTextPost({ url: undefined, text: '<p>   </p>' })).toBe(false);
    expect(
      isLongTextPost({
        url: undefined,
        text: '<p>Anyone using Postgres 17 in production yet? Any surprises?</p>',
      }),
    ).toBe(false);
    // Long single URL with only 1 word must not get a post pane.
    expect(
      isLongTextPost({
        url: undefined,
        text: `<p>https://example.com/${'a'.repeat(POST_PANE_MIN_CHARS)}</p>`,
      }),
    ).toBe(false);
    // Link stories with text stay unchanged.
    expect(isLongTextPost({ url: 'https://example.com/post', text: longText })).toBe(false);

    const stats = getTextPostStats(longText);
    expect(stats.charCount).toBeGreaterThanOrEqual(POST_PANE_MIN_CHARS);
    expect(stats.wordCount).toBeGreaterThanOrEqual(POST_PANE_MIN_WORDS);
    expect(isLongTextPost({ url: undefined, text: longText })).toBe(true);
    expect(storyToTextPost(makeStory({ url: undefined, text: longText }))).toMatchObject({
      title: 'Zero-Allocation JSON Streaming in Zig',
      text: longText,
    });
  });

  it('renders post metadata, body, and font controls without URL controls or fetches', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const onFontScaleChange = vi.fn();
    try {
      act(() => {
        render(
          <ArticlePane
            post={{
              title: 'Tell HN: Flat files beat our cluster',
              text: longText,
              by: 'quiet_ops',
              time: 1_699_996_400,
              score: 215,
            }}
            nowMs={1_700_000_000_000}
            onFontScaleChange={onFontScaleChange}
          />,
          container,
        );
      });

      const pane = container.querySelector('[aria-label="Post pane"]');
      expect(pane).not.toBeNull();
      expect(pane?.querySelector('.nw-reader-title')?.textContent).toBe(
        'Tell HN: Flat files beat our cluster',
      );
      expect(pane?.textContent).toContain('by quiet_ops');
      expect(pane?.textContent).toContain('1h ago');
      expect(pane?.textContent).toContain('215 pts');
      expect(pane?.querySelector('.nw-reader-body')?.textContent).toContain(
        'flat files on object storage',
      );
      expect(pane?.querySelector('.nw-article-toolbar__domain')?.textContent).toBe('Post');

      // Font controls still work.
      act(() => {
        pane?.querySelector<HTMLButtonElement>('button[aria-label="Increase font size"]')?.click();
      });
      expect(onFontScaleChange).toHaveBeenCalledWith(1.1);

      // No URL-only chrome, favicon, access prompt, ladder, summarize button, or network requests.
      expect(pane?.querySelector('.nw-favicon')).toBeNull();
      expect(pane?.querySelector('.nw-ladder-switcher')).toBeNull();
      expect(pane?.querySelector('.nw-summarize-btn')).toBeNull();
      expect(pane?.querySelector('iframe')).toBeNull();
      expect(pane?.textContent).not.toContain('Open original');
      expect(pane?.textContent).not.toContain('Grant site access');
      expect(pane?.textContent).not.toContain('Live frame');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('InlineReader', () => {
  it('renders article content and fires onOpenSplit and onClose', () => {
    const story = makeStory();
    const doc = makeDoc({
      url: story.url!,
      finalUrl: story.url!,
      title: story.title,
      readingMinutes: 5,
      wordCount: 1140,
      html: '<p>Streaming JSON with a 64-byte SIMD structural bitmask.</p>',
    });
    const onOpenSplit = vi.fn();
    const onClose = vi.fn();

    act(() => {
      render(
        <InlineReader story={story} doc={doc} onOpenSplit={onOpenSplit} onClose={onClose} />,
        container,
      );
    });

    expect(container.textContent).toContain('ziglang.dev');
    expect(container.textContent).toContain('5 min read');
    expect(container.textContent).toContain('64-byte SIMD structural bitmask');

    const splitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Open in Split View'),
    );
    expect(splitBtn).toBeDefined();
    act(() => {
      splitBtn?.click();
    });
    expect(onOpenSplit).toHaveBeenCalledWith(story);

    const closeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Collapse'),
    );
    expect(closeBtn).toBeDefined();
    act(() => {
      closeBtn?.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows loading state on Summarize button and forwards configured/onConfigure to SummaryPanel', () => {
    const story = makeStory();
    const doc = makeDoc({ url: story.url!, finalUrl: story.url!, title: story.title });
    const onToggleSummary = vi.fn();
    const onConfigureSummary = vi.fn();

    act(() => {
      render(
        <InlineReader
          story={story}
          doc={doc}
          showSummary
          summaryLoading
          onToggleSummary={onToggleSummary}
        />,
        container,
      );
    });

    const sumBtn = container.querySelector<HTMLButtonElement>('.nw-summarize-btn');
    expect(sumBtn?.disabled).toBe(true);
    expect(sumBtn?.getAttribute('aria-busy')).toBe('true');
    expect(sumBtn?.textContent?.trim()).toBe('Summarizing');
    expect(sumBtn?.querySelector('.nw-btn-spinner')).not.toBeNull();

    act(() => {
      render(
        <InlineReader
          story={story}
          doc={doc}
          showSummary
          summaryConfigured={false}
          onConfigureSummary={onConfigureSummary}
          onToggleSummary={onToggleSummary}
        />,
        container,
      );
    });

    expect(container.textContent).toContain('Summaries are off');
    const cfgBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Configure summaries'),
    );
    expect(cfgBtn).toBeDefined();
    act(() => {
      cfgBtn?.click();
    });
    expect(onConfigureSummary).toHaveBeenCalledTimes(1);
  });

  it('shows the file name when llama.cpp reports a model path', () => {
    act(() => {
      render(
        <SummaryPanel
          summary={makeSummary({ provider: 'llamacpp', model: 'D:\\models/qwen3-8b.gguf' })}
        />,
        container,
      );
    });
    expect(container.textContent).toContain('llama.cpp · qwen3-8b.gguf');
    expect(container.textContent).not.toContain('models');
  });

  it('shows coverage, growth line, relative age, Summarize more button, and skips scroll when autoOpened', () => {
    const scrollSpy = vi.fn();
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollSpy;
    const onSummarizeMore = vi.fn();

    try {
      const now = 1_700_010_800_000; // 3 hours after 1_700_000_000_000
      const quickSummary = makeSummary({
        targetKind: 'thread',
        mode: 'quick',
        coverage: { included: 73, total: 417 },
        createdAt: now - 3 * 60 * 60 * 1000,
        points: [
          {
            text: 'Speed improved [101].',
            citations: [{ commentId: 101 }],
          },
        ],
      });

      act(() => {
        render(
          <SummaryPanel
            summary={quickSummary}
            targetKind="thread"
            autoOpened
            currentCommentCount={442}
            nowMs={now}
            onSummarizeMore={onSummarizeMore}
          />,
          container,
        );
      });

      expect(scrollSpy).not.toHaveBeenCalled();
      expect(container.textContent).toContain('Summarized 3h ago');
      expect(container.textContent).toContain('From 73 of 417 comments');
      expect(container.textContent).toContain('25 new comments since');
      // Inline [101] marker stripped from displayed point text (still shown as citation chip button).
      const pointSpan = container.querySelector('.nw-summary-points li > span');
      expect(pointSpan?.textContent).toBe('Speed improved.');

      const moreBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Summarize more',
      );
      expect(moreBtn).toBeDefined();
      act(() => {
        moreBtn?.click();
      });
      expect(onSummarizeMore).toHaveBeenCalledTimes(1);

      // Saved summary still shows when provider is now off, without Regenerate or Summarize more.
      const onRefresh = vi.fn();
      act(() => {
        render(
          <SummaryPanel
            summary={quickSummary}
            targetKind="thread"
            configured={false}
            autoOpened
            currentCommentCount={442}
            nowMs={now}
            onRefresh={onRefresh}
            onSummarizeMore={onSummarizeMore}
          />,
          container,
        );
      });
      expect(container.textContent).toContain('Speed improved.');
      expect(container.querySelector('button[aria-label="Regenerate summary"]')).toBeNull();
      expect(
        Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Summarize more',
        ),
      ).toBeUndefined();
    } finally {
      Element.prototype.scrollIntoView = originalScroll;
    }
  });
});

describe('FeedRail pager and story topics', () => {
  const railStories = [
    makeStory({ id: 10, title: 'Alpha', rank: 1, score: 210, descendants: 40 }),
    makeStory({ id: 11, title: 'Beta', rank: 2, score: 90, descendants: 12 }),
  ];

  function renderRail(
    opts: {
      stories?: Story[];
      pager?: StoryPager;
      storyTopics?: Record<number, readonly string[]>;
    } = {},
  ) {
    act(() => {
      render(
        <FeedRail
          stories={opts.stories ?? railStories}
          activeStoryId={10}
          onSelectStory={() => undefined}
          pager={opts.pager}
          storyTopics={opts.storyTopics}
        />,
        container,
      );
    });
  }

  it('omits the footer when no pager is provided', () => {
    renderRail();
    expect(container.querySelector('.nw-feed-rail__footer')).toBeNull();
  });

  it('renders idle, loading, note, error, and end pager states outside the story list with a mounted live region', () => {
    const onLoadMore = vi.fn();

    // Idle state: footer is a sibling after <ol>, not inside <ol>
    renderRail({ pager: { status: 'idle', onLoadMore } });
    const ol = container.querySelector('ol.nw-feed-rail__list')!;
    const footer = container.querySelector('.nw-feed-rail__footer')!;
    expect(footer).not.toBeNull();
    expect(ol.contains(footer)).toBe(false);
    expect(ol.nextElementSibling).toBe(footer);

    const live = footer.querySelector('[role="status"][aria-live="polite"]')!;
    expect(live).not.toBeNull();
    expect(live.textContent).toBe('');

    const scroller = container.querySelector<HTMLElement>('.nw-feed-rail__scroll')!;
    scroller.scrollTop = 240;

    const btn = footer.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent?.trim()).toBe('Load more stories');
    expect(btn.disabled).toBe(false);
    btn.focus();
    act(() => btn.click());
    expect(onLoadMore).toHaveBeenCalledTimes(1);

    // Loading state: same button busy and disabled, live region announces loading
    renderRail({ pager: { status: 'loading', onLoadMore } });
    const loadingBtn = footer.querySelector<HTMLButtonElement>('button')!;
    expect(loadingBtn).toBe(btn);
    expect(loadingBtn.disabled).toBe(true);
    expect(loadingBtn.getAttribute('aria-busy')).toBe('true');
    expect(loadingBtn.textContent?.trim()).toBe('Load more stories');
    expect(footer.querySelector('[role="status"]')).toBe(live);
    expect(live.textContent).toContain('Loading more stories');

    // Finishing load with new stories keeps scroll position and restores focus to button
    const moreStories = [
      ...railStories,
      makeStory({ id: 12, title: 'Gamma', rank: 3, score: 50, descendants: 5 }),
    ];
    renderRail({
      stories: moreStories,
      pager: { status: 'idle', note: 'Nothing new to show from that page.', onLoadMore },
    });
    expect(scroller.scrollTop).toBe(240);
    expect(document.activeElement).toBe(footer.querySelector('button'));
    expect(footer.querySelector('.nw-feed-rail__pager-note')?.textContent).toBe(
      'Nothing new to show from that page.',
    );
    expect(live.textContent).toBe('Nothing new to show from that page.');

    // Error state: message + Retry button, live region announces error
    renderRail({ stories: moreStories, pager: { status: 'error', onLoadMore } });
    expect(footer.textContent).toContain('Could not load more stories.');
    expect(live.textContent).toBe('Could not load more stories.');
    const retryBtn = footer.querySelector<HTMLButtonElement>('button')!;
    expect(retryBtn.textContent?.trim()).toBe('Retry');
    act(() => retryBtn.click());
    expect(onLoadMore).toHaveBeenCalledTimes(2);

    // End state: quiet text, no button, live region stays mounted
    renderRail({ stories: moreStories, pager: { status: 'end', onLoadMore } });
    expect(footer.querySelector('button')).toBeNull();
    expect(footer.textContent).toContain('No more stories');
    expect(footer.querySelector('[role="status"]')).toBe(live);
  });

  it('renders up to two story topic names quietly in the rail metadata line', () => {
    renderRail({
      storyTopics: {
        10: ['Security', 'Programming', 'Hardware'],
      },
    });

    const firstMeta = container.querySelector('[data-story-id="10"] .nw-feed-rail__meta')!;
    const topicsEl = firstMeta.querySelector('.nw-feed-rail__topics')!;
    expect(topicsEl).not.toBeNull();
    expect(topicsEl.querySelectorAll('.nw-feed-rail__topic')).toHaveLength(2);
    expect(topicsEl.textContent).toContain('Security');
    expect(topicsEl.textContent).toContain('Programming');
    expect(topicsEl.textContent).not.toContain('Hardware');
    expect(topicsEl.closest('.nw-tag')).toBeNull();

    const secondMeta = container.querySelector('[data-story-id="11"] .nw-feed-rail__meta')!;
    expect(secondMeta.querySelector('.nw-feed-rail__topics')).toBeNull();
  });
});
