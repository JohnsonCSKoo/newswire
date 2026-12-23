// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseHtml } from '@core/hn/parse';
import type { ReadState, ReplyForm, Thread } from '@core/types';
import { THREAD_UI_CSS, ThreadView, computeNewComments } from './index';

let container: HTMLDivElement;

const NOW_MS = 1_700_000_000_000;

function loadThreadFixture(fixtureRel: string, url: string): Thread {
  const html = readFileSync(resolve(process.cwd(), 'tests/fixtures', fixtureRel), 'utf8');
  const parsed = parseHtml(html, url);
  if (!parsed.thread) {
    throw new Error(`Fixture ${fixtureRel} did not parse into a Thread`);
  }
  return parsed.thread;
}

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

describe('ThreadView & CommentNode', () => {
  it('exports Shadow-DOM-safe THREAD_UI_CSS with content-visibility optimization', () => {
    expect(typeof THREAD_UI_CSS).toBe('string');
    const css = readFileSync(resolve(process.cwd(), 'src/ui/thread/thread.css'), 'utf8');
    expect(css).toContain('content-visibility: auto');
    expect(css).toContain('contain-intrinsic-size: auto 96px');
    expect(css).toContain('--nw-depth-0');
  });

  it('renders the item-8863.html fixture cleanly', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    expect(thread.comments.length).toBeGreaterThan(0);

    act(() => {
      render(<ThreadView thread={thread} nowMs={NOW_MS} />, container);
    });

    expect(container.querySelector('.nw-thread-header__title')?.textContent).toContain(
      thread.story.title,
    );
    const renderedComments = container.querySelectorAll('article.nw-comment');
    expect(renderedComments.length).toBe(thread.comments.length);
  });

  it('stress-tests rendering the 571-comment item-deep-50936753.html fixture cleanly', () => {
    const thread = loadThreadFixture(
      'hn/item-deep-50936753.html',
      'https://news.ycombinator.com/item?id=50936753',
    );
    expect(thread.comments.length).toBeGreaterThanOrEqual(500);

    const t0 = performance.now();
    act(() => {
      render(<ThreadView thread={thread} nowMs={NOW_MS} />, container);
    });
    const renderMs = performance.now() - t0;

    const renderedComments = container.querySelectorAll('article.nw-comment');
    expect(renderedComments.length).toBe(thread.comments.length);
    // Log timing for visibility in test output
    console.debug(
      `[stress] Rendered ${thread.comments.length} comments from item-deep-50936753.html in ${renderMs.toFixed(1)}ms`,
    );
    expect(renderMs).toBeLessThan(10_000);
  });

  it('supports collapse/expand memory and depth-rail ancestor collapse', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const rootWithReplies = thread.comments.find(
      (c, i) => c.depth === 0 && thread.comments[i + 1]?.depth === 1,
    )!;
    expect(rootWithReplies).toBeDefined();

    const onCollapsedChange = vi.fn();
    const initialState: ReadState = {
      storyId: thread.story.id,
      read: true,
      collapsedIds: [],
      updatedAt: NOW_MS,
    };

    act(() => {
      render(
        <ThreadView
          thread={thread}
          readState={initialState}
          onCollapsedChange={onCollapsedChange}
          nowMs={NOW_MS}
        />,
        container,
      );
    });

    const initialCount = container.querySelectorAll('article.nw-comment').length;
    const rootEl = container.querySelector(`article[data-comment-id="${rootWithReplies.id}"]`)!;
    const railBtn = rootEl.querySelector('.nw-comment__rail-btn') as HTMLButtonElement;

    act(() => {
      railBtn.click();
    });

    // Descendants should be hidden and onCollapsedChange persisted
    const afterCollapseCount = container.querySelectorAll('article.nw-comment').length;
    expect(afterCollapseCount).toBeLessThan(initialCount);
    expect(onCollapsedChange).toHaveBeenCalledWith([rootWithReplies.id]);
    expect(
      container
        .querySelector(`article[data-comment-id="${rootWithReplies.id}"]`)
        ?.getAttribute('data-collapsed'),
    ).toBe('true');

    // Expand button restores descendants
    const expandBtn = container.querySelector(
      `article[data-comment-id="${rootWithReplies.id}"] button`,
    ) as HTMLButtonElement;
    // Click the "Expand" button inside the collapsed bar
    const expandBarBtn = Array.from(
      container.querySelectorAll(`article[data-comment-id="${rootWithReplies.id}"] button`),
    ).find((b) => b.textContent?.trim() === 'Expand') as HTMLButtonElement;
    expect(expandBarBtn ?? expandBtn).toBeDefined();

    act(() => {
      expandBarBtn.click();
    });
    expect(container.querySelectorAll('article.nw-comment').length).toBe(initialCount);
  });

  it('highlights new-since-last-visit comments and auto-collapses unchanged subtrees', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const sortedIds = thread.comments.map((c) => c.id).sort((a, b) => a - b);
    // Mark the newest 3 comments as new
    const cutoffId = sortedIds[sortedIds.length - 4]!;
    const readState: ReadState = {
      storyId: thread.story.id,
      read: true,
      lastSeenMaxCommentId: cutoffId,
      updatedAt: NOW_MS,
    };

    const newIds = computeNewComments(thread, readState);
    expect(newIds.size).toBe(3);

    act(() => {
      render(<ThreadView thread={thread} readState={readState} nowMs={NOW_MS} />, container);
    });

    const highlightedNew = container.querySelectorAll('article[data-new="true"]');
    expect(highlightedNew.length).toBe(3);

    // Click "Collapse unchanged" toggle -> collapses subtrees with no new comments
    const collapseUnchangedBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Collapse unchanged',
    ) as HTMLButtonElement;
    expect(collapseUnchangedBtn).toBeDefined();

    const beforeCount = container.querySelectorAll('article.nw-comment').length;
    act(() => {
      collapseUnchangedBtn.click();
    });
    const afterCount = container.querySelectorAll('article.nw-comment').length;
    expect(afterCount).toBeLessThan(beforeCount);
    // All 3 new comments remain visible!
    expect(container.querySelectorAll('article[data-new="true"]').length).toBe(3);
  });

  it('supports next/prev top-level (]/[), parent (p) navigation, and ancestor popover', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const roots = thread.comments.filter((c) => c.depth === 0);
    expect(roots.length).toBeGreaterThanOrEqual(2);

    const deepComment = thread.comments.find((c) => c.depth >= 2);
    expect(deepComment).toBeDefined();

    act(() => {
      render(<ThreadView thread={thread} nowMs={NOW_MS} />, container);
    });

    // Press ']' -> jumps to first root
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }));
    });
    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(roots[0]!.id),
    );

    // Press ']' again -> jumps to second root
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: ']', bubbles: true }));
    });
    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(roots[1]!.id),
    );

    // Press '[' -> jumps back to first root
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true }));
    });
    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(roots[0]!.id),
    );

    // Click deepComment then press 'p' -> jumps to its immediate parent
    const deepEl = container.querySelector(
      `article[data-comment-id="${deepComment!.id}"]`,
    ) as HTMLElement;
    act(() => {
      deepEl.click();
    });
    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(deepComment!.id),
    );

    // Open Parent chain popover on deepComment
    const parentChainBtn = Array.from(deepEl.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Parent chain',
    ) as HTMLButtonElement;
    act(() => {
      parentChainBtn.click();
    });
    expect(container.querySelector('.nw-ancestor-popover')).not.toBeNull();

    // Press 'p' -> jumps to immediate parent
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', bubbles: true }));
    });
    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(deepComment!.parent),
    );
  });

  it('supports in-thread search with match counter and prev/next navigation', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    act(() => {
      render(<ThreadView thread={thread} nowMs={NOW_MS} />, container);
    });

    const searchInput = container.querySelector('.nw-thread-search__input') as HTMLInputElement;
    act(() => {
      searchInput.value = 'dropbox';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const countEl = container.querySelector('.nw-thread-search__count');
    expect(countEl?.textContent).toMatch(/^1 \/ \d+$/);

    const nextBtn = container.querySelector('button[aria-label="Next match"]') as HTMLButtonElement;
    act(() => {
      nextBtn.click();
    });
    expect(countEl?.textContent).toMatch(/^2 \/ \d+$/);
  });

  it('submits inline ReplyComposer via Post reply and Ctrl+Enter', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const replyForm: ReplyForm = {
      action: 'comment',
      hidden: { parent: String(thread.comments[0]!.id), hmac: 'abc123' },
      textField: 'text',
    };
    const threadWithReply: Thread = {
      ...thread,
      comments: thread.comments.map((c, idx) =>
        idx === 0 ? { ...c, actions: { ...c.actions, reply: replyForm } } : c,
      ),
    };

    const onSubmitReply = vi.fn();
    act(() => {
      render(
        <ThreadView thread={threadWithReply} onSubmitReply={onSubmitReply} nowMs={NOW_MS} />,
        container,
      );
    });

    const firstCommentEl = container.querySelector(
      `article[data-comment-id="${thread.comments[0]!.id}"]`,
    )!;
    const replyBtn = Array.from(firstCommentEl.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Reply',
    ) as HTMLButtonElement;
    act(() => {
      replyBtn.click();
    });

    const textarea = container.querySelector('.nw-reply-composer__textarea') as HTMLTextAreaElement;
    expect(textarea).not.toBeNull();

    act(() => {
      textarea.value = 'Great point about rsync!';
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Submit with Ctrl+Enter
    act(() => {
      textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
      );
    });
    expect(onSubmitReply).toHaveBeenCalledWith(replyForm, 'Great point about rsync!');
  });

  it('loads the form behind a reply link, and hides Reply where HN offers none', async () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const [a, b] = thread.comments;
    const withLinks: Thread = {
      ...thread,
      comments: thread.comments.map((c) =>
        c === a ? { ...c, actions: { replyLink: 'reply?id=1' } } : { ...c, actions: undefined },
      ),
    };
    const form: ReplyForm = { action: 'comment', hidden: { hmac: 'h' }, textField: 'text' };
    const results = [null, form];
    const onLoadReplyForm = vi.fn(async () => results.shift()!);
    act(() => {
      render(
        <ThreadView
          thread={withLinks}
          onLoadReplyForm={onLoadReplyForm}
          onSubmitReply={vi.fn()}
          nowMs={NOW_MS}
        />,
        container,
      );
    });
    const reply = (id: number) =>
      [...container.querySelectorAll(`article[data-comment-id="${id}"] button`)].find(
        (el) => el.textContent?.trim() === 'Reply',
      ) as HTMLButtonElement | undefined;
    const press = () =>
      act(async () => {
        reply(a!.id)!.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    expect(reply(b!.id)).toBeUndefined();

    await press();
    expect(onLoadReplyForm).toHaveBeenCalledWith('reply?id=1');
    expect(container.querySelector('.nw-reply-composer')).toBeNull();
    await press();
    expect(
      container.querySelector(`article[data-comment-id="${a!.id}"] .nw-reply-composer`),
    ).not.toBeNull();
    await press();
    expect(container.querySelector('.nw-reply-composer')).toBeNull();
  });

  it('shows loading state on Summarize thread button when summaryLoading is true', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const onSummarize = vi.fn();

    act(() => {
      render(
        <ThreadView thread={thread} onSummarize={onSummarize} summaryLoading nowMs={NOW_MS} />,
        container,
      );
    });

    const btn = container.querySelector<HTMLButtonElement>('.nw-thread-summarize-btn');
    expect(btn).not.toBeNull();
    expect(btn?.disabled).toBe(true);
    expect(btn?.getAttribute('aria-busy')).toBe('true');
    expect(btn?.textContent?.trim()).toBe('Summarizing');
    expect(btn?.querySelector('.nw-btn-spinner')).not.toBeNull();
  });

  it('renders flat parent jump button on replies and jumps to the parent comment', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const byId = new Map(thread.comments.map((c) => [c.id, c]));
    const reply = thread.comments.find((c) => c.depth > 0 && byId.has(c.parent))!;
    const parent = byId.get(reply.parent)!;
    const root = thread.comments.find((c) => c.depth === 0)!;
    expect(reply).toBeDefined();
    expect(parent).toBeDefined();

    act(() => {
      render(
        <div data-nw-root="" data-thread-view="flat">
          <ThreadView thread={thread} nowMs={NOW_MS} />
        </div>,
        container,
      );
    });

    const rootEl = container.querySelector(`article[data-comment-id="${root.id}"]`)!;
    expect(rootEl.querySelector('.nw-comment__reply-to')).toBeNull();

    const replyEl = container.querySelector(`article[data-comment-id="${reply.id}"]`)!;
    const replyToBtn = replyEl.querySelector<HTMLButtonElement>('.nw-comment__reply-to');
    expect(replyToBtn).not.toBeNull();
    expect(replyToBtn?.textContent?.trim()).toBe(`Replying to ${parent.by ?? '[deleted]'}`);

    act(() => {
      replyToBtn!.click();
    });

    expect(container.querySelector('.nw-comment--active')?.getAttribute('data-comment-id')).toBe(
      String(parent.id),
    );
  });

  it('ships layout and hover-action rules in THREAD_UI_CSS', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/ui/thread/thread.css'), 'utf8');
    expect(css).toContain("[data-thread-view='blocks']");
    expect(css).toContain("[data-thread-view='cards']");
    expect(css).toContain("[data-thread-view='flat']");
    expect(css).toContain("[data-comment-actions='hover']");
  });
});

describe('ThreadView in a shadow root', () => {
  it('scrolls to the comment a jump selects', () => {
    const thread = loadThreadFixture(
      'hn/item-8863.html',
      'https://news.ycombinator.com/item?id=8863',
    );
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    const root = container.attachShadow({ mode: 'open' });
    act(() => {
      render(<ThreadView thread={thread} nowMs={NOW_MS} />, root as unknown as HTMLElement);
    });
    const next = root.querySelector<HTMLButtonElement>('.nw-thread-dock button:last-of-type')!;
    act(() => next.click());
    expect(scrolled).toEqual([root.querySelector('.nw-comment--active')!.id]);
    act(() => render(null, root as unknown as HTMLElement));
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
});
