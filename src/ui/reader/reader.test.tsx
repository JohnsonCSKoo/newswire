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
  InlineReader,
  NonArticleView,
  READER_UI_CSS,
  SplitReaderView,
  SummaryPanel,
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
});
