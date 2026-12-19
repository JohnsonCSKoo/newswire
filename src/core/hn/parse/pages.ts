/** Page-level parsers: feed, comment feed, item, user. Each returns what it can plus warnings. */

import type {
  Comment,
  CommentFeedPage,
  FeedPage,
  FeedRef,
  ItemId,
  Story,
  Thread,
  User,
} from '../../types';
import { hasViewerState, parseReplyForm, scanActions } from './actions';
import { assembleTree, markOp, parseCommentRow, type RawComment } from './comment';
import { $, $$, hrefParam, itemIdFromHref, numericId, textOf, type ParseCtx } from './dom';
import { sanitizeHtml } from './sanitize';
import { parsePollOptions, parseStoryRow, subRowOf } from './story';
import { parseCount, relativeTimeToSeconds } from './text';

function moreLink(doc: Document): string | undefined {
  const a = $(doc, 'a.morelink');
  return a?.getAttribute('href') ?? undefined;
}

// ---------------------------------------------------------------------------
// Feeds
// ---------------------------------------------------------------------------

export function parseFeed(doc: Document, ref: FeedRef, ctx: ParseCtx): FeedPage {
  let rows = $$(doc, 'tr.athing.submission');
  if (rows.length === 0) rows = $$(doc, 'tr.athing').filter((r) => $(r, '.titleline'));
  const stories: Story[] = [];
  for (const row of rows) {
    const s = parseStoryRow(row, ctx);
    if (s) stories.push(s);
  }
  if (ref.kind === 'jobs') for (const s of stories) s.kind = 'job';
  const page: FeedPage = { ref, stories };
  const more = moreLink(doc);
  if (more) page.moreHref = more;
  return page;
}

export function parseCommentFeed(doc: Document, ref: FeedRef, ctx: ParseCtx): CommentFeedPage {
  const rows = $$(doc, 'tr.athing').filter((r) => !r.classList.contains('submission'));
  const comments: CommentFeedPage['comments'] = [];
  rows.forEach((row, index) => {
    const raw = parseCommentRow(row, ctx, 0);
    if (!raw) return;
    const c: CommentFeedPage['comments'][number] = raw.comment;
    c.order = index;
    c.storyId = raw.onStoryId ?? 0;
    c.parent = raw.navParent ?? c.storyId;
    if (raw.onStoryId !== undefined) c.onStoryId = raw.onStoryId;
    if (raw.storyTitle) c.storyTitle = raw.storyTitle;
    comments.push(c);
  });
  const page: CommentFeedPage = { ref, comments };
  const more = moreLink(doc);
  if (more) page.moreHref = more;
  return page;
}

// ---------------------------------------------------------------------------
// Item pages
// ---------------------------------------------------------------------------

export function parseItem(
  doc: Document,
  url: URL,
  ctx: ParseCtx,
  fetchedAt: number,
): Thread | undefined {
  const fat = $(doc, 'table.fatitem');
  if (!fat) {
    ctx.warnings.add('layout.item.no-fatitem', 'Item page without table.fatitem', 'table.fatitem');
    return undefined;
  }

  const requestedId = numericId(url.searchParams.get('id'));
  const submission = $(fat, 'tr.athing.submission');
  let story: Story | undefined;
  let focal: RawComment | undefined;

  if (submission) {
    story = parseStoryRow(submission, ctx, {
      sub: subRowOf(submission),
      actionRegions: [fat],
      withBody: true,
    });
  } else {
    // Comment permalink: the fat item is a comment; the story is only known from "on: <title>".
    const row = $(fat, 'tr.athing');
    if (row) {
      focal = parseCommentRow(row, ctx, 0);
      const sid = focal?.onStoryId ?? hrefStoryId(fat);
      if (focal && sid !== undefined) {
        story = { id: sid, kind: 'story', title: focal.storyTitle ?? '', time: 0 };
        ctx.warnings.add(
          'info.item.comment-permalink',
          'Comment permalink: story header is partial; fetch the story for full metadata',
        );
      }
    }
  }
  if (!story) {
    ctx.warnings.add(
      'layout.item.no-story',
      'Item page without a parseable story or comment',
      'table.fatitem tr.athing',
    );
    return undefined;
  }

  const options = submission ? parsePollOptions(fat, ctx) : [];
  if (options.length) {
    story.kind = 'poll';
    story.pollOptions = options;
  }

  // Viewer state for the story already came from the fat item; the reply form too.
  if (ctx.loggedIn && submission) {
    const form = parseReplyForm(fat);
    if (form) story.actions = { ...(story.actions ?? {}), reply: form };
  }

  const treeRows = $$(doc, 'table.comment-tree tr.athing.comtr');
  const raws: RawComment[] = [];
  if (focal) {
    focal.comment.depth = 0;
    raws.push(focal);
  }
  for (const row of treeRows) {
    const raw = parseCommentRow(row, ctx, story.id);
    if (raw) raws.push(raw);
  }
  if (!treeRows.length && !focal && !$(doc, 'table.comment-tree')) {
    ctx.warnings.add(
      'layout.item.no-comment-tree',
      'Item page without table.comment-tree',
      'table.comment-tree',
    );
  }

  // In permalink mode the focal comment is the root: its replies sit one level below it.
  const comments: Comment[] = assembleTree(raws, story.id, ctx);
  if (focal) {
    // assembleTree treated every depth-0 row as top-level; push replies under the focal comment.
    const root = focal.comment;
    for (const c of comments) {
      if (c === root) continue;
      c.depth += 1;
      if (c.parent === story.id) {
        c.parent = root.id;
        (root.childIds ??= []).push(c.id);
      }
    }
    root.descendantCount = comments.length - 1;
  }
  markOp(comments, story.by);

  const thread: Thread = {
    story,
    comments,
    source: 'html',
    fetchedAt,
  };
  const p = Number(url.searchParams.get('p'));
  if (Number.isInteger(p) && p > 0) thread.page = p;
  const more = moreLink(doc);
  if (more) thread.moreHref = more;
  if (story.descendants !== undefined) thread.expectedCount = story.descendants;
  void requestedId;
  return thread;
}

function hrefStoryId(fat: Element): ItemId | undefined {
  return itemIdFromHref($(fat, '.onstory a')?.getAttribute('href'));
}

// ---------------------------------------------------------------------------
// User profile
// ---------------------------------------------------------------------------

export function parseUser(doc: Document, ctx: ParseCtx, fetchedAt: number): User | undefined {
  const rows = $$(doc, '#bigbox tr').filter((r) => r.children.length >= 2);
  const fields = new Map<string, Element>();
  for (const r of rows) {
    const label = textOf(r.children[0]).replace(/:$/, '').toLowerCase();
    if (['user', 'created', 'karma', 'about'].includes(label) && !fields.has(label)) {
      fields.set(label, r.children[1]!);
    }
  }
  const userCell = fields.get('user');
  const id =
    textOf(userCell) || hrefParam($(doc, 'link[rel="canonical"]')?.getAttribute('href'), 'id');
  if (!id) {
    ctx.warnings.add(
      'layout.user.no-user',
      'Profile page without a user row',
      '#bigbox tr "user:"',
    );
    return undefined;
  }

  let created = Number(userCell?.getAttribute('timestamp'));
  if (!Number.isFinite(created) || created <= 0) {
    created = relativeTimeToSeconds(textOf(fields.get('created')), ctx.nowMs) ?? 0;
    if (!created)
      ctx.warnings.add('layout.user.no-created', 'Profile without a created date', 'td[timestamp]');
  }

  const user: User = { id, created, fetchedAt };
  const karma = parseCount(textOf(fields.get('karma')));
  if (karma !== undefined) user.karma = karma;
  else ctx.warnings.add('layout.user.no-karma', 'Profile without karma', '"karma:" row');

  const aboutCell = fields.get('about');
  if (aboutCell) {
    const area = $(aboutCell, 'textarea');
    const raw = area ? (area.textContent ?? '') : aboutCell.innerHTML;
    const about = sanitizeHtml(raw);
    if (about) user.about = about;
  }
  return user;
}

export { hasViewerState, scanActions };
