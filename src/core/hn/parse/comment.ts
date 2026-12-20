/** Comment rows (item pages, /threads, /newcomments) and tree assembly. */

import type { Comment, ItemId } from '../../types';
import { hasViewerState, scanActions } from './actions';
import { $, $$, itemIdFromHref, numericId, ownText, textOf, type ParseCtx } from './dom';
import { sanitizeHtml } from './sanitize';
import { parseAgeTitle, parsePoints, relativeTimeToSeconds } from './text';

export interface RawComment {
  comment: Comment;
  /** Target of the "parent" nav link, if present (`#id` or `item?id=`). */
  navParent?: ItemId;
  /** Story the row says it is "on:" (comment feeds, permalink pages). */
  onStoryId?: ItemId;
  storyTitle?: string;
  /** Explicit `[n more]`/`[-]` toggle count: descendants + 1. */
  toggleN?: number;
}

const TOMBSTONE = /^\[(deleted|dead|flagged)\]$/i;

function readDepth(row: Element): number {
  const ind = $(row, 'td.ind');
  const raw = ind?.getAttribute('indent');
  if (raw !== null && raw !== undefined && /^\d+$/.test(raw)) return Number(raw);
  // Fallback for markup without `indent`: the spacer image is 40px per level.
  const w = Number($(ind ?? row, 'img')?.getAttribute('width'));
  return Number.isFinite(w) && w > 0 ? Math.round(w / 40) : 0;
}

/**
 * Parse one comment row. `storyId` is the root story (0 when unknown, e.g. comment feeds
 * before the "on:" link is read). `parent`, `order`, `childIds`, `descendantCount` are filled
 * later by the tree assembler; here `parent` is a best guess from the nav links.
 */
export function parseCommentRow(
  row: Element,
  ctx: ParseCtx,
  storyId: ItemId,
): RawComment | undefined {
  const id = numericId(row.getAttribute('id'));
  if (id === undefined) {
    ctx.warnings.add(
      'layout.comment.no-id',
      'Comment row without a numeric id',
      'tr.athing.comtr[id]',
    );
    return undefined;
  }
  const head = $(row, '.comhead');
  if (!head) ctx.warnings.add('layout.comment.no-head', 'Comment row without .comhead', '.comhead');

  const byEl = head ? $(head, 'a[href^="user?id="]') : null;
  const by = byEl ? textOf(byEl) : undefined;

  const age = head ? $(head, '.age') : null;
  let time = age ? parseAgeTitle(age.getAttribute('title')) : undefined;
  if (time === undefined && age) time = relativeTimeToSeconds(textOf(age), ctx.nowMs);
  if (time === undefined)
    ctx.warnings.add('layout.comment.no-time', 'Comment without a parseable age', '.age[title]');

  // Header marks sit outside the body, so a comment quoting "[dead]" is not mistaken for dead.
  const headMarks = `${ownText(head)} ${ownText($(head ?? row, '.navs'))}`;
  const bodyEl = $(row, '.commtext');
  const commentDiv = $(row, 'div.comment');
  const placeholder = bodyEl ? textOf(bodyEl) : ownText(commentDiv);
  const marker = TOMBSTONE.exec(placeholder)?.[1]?.toLowerCase();

  let deleted = /\[deleted\]/i.test(headMarks) || marker === 'deleted';
  let dead = /\[dead\]/i.test(headMarks) || marker === 'dead' || marker === 'flagged';
  if (!bodyEl && !marker && !deleted && !dead) {
    ctx.warnings.add('layout.comment.no-body', 'Comment without .commtext', '.commtext');
  }
  if (deleted && dead) dead = false;
  if (!by && !bodyEl && !dead) deleted = true;

  const tombstone = deleted || dead || (marker !== undefined && !bodyEl);
  const comment: Comment = {
    id,
    storyId,
    parent: storyId,
    depth: readDepth(row),
    order: 0,
    time: time ?? 0,
    html: !tombstone && bodyEl ? sanitizeHtml(bodyEl.innerHTML) : '',
  };
  if (by) comment.by = by;
  if (deleted) comment.deleted = true;
  if (dead) comment.dead = true;
  if (row.classList.contains('coll')) comment.collapsedByHn = true;

  const raw: RawComment = { comment };

  const toggle = head ? $(head, 'a.togg') : null;
  const n = numericId(toggle?.getAttribute('n'));
  if (n !== undefined) {
    raw.toggleN = n;
    comment.descendantCount = Math.max(0, n - 1);
  }

  if (head) {
    for (const a of $$(head, '.navs > a')) {
      if (textOf(a) === 'parent') {
        raw.navParent = itemIdFromHref(a.getAttribute('href'));
        break;
      }
    }
    const on = $(head, '.onstory a');
    if (on) {
      raw.onStoryId = itemIdFromHref(on.getAttribute('href'));
      raw.storyTitle = on.getAttribute('title') || textOf(on);
    }
    const pts = $(head, '.score');
    if (pts) {
      const s = parsePoints(textOf(pts));
      if (s !== undefined) comment.score = s;
    }
  }

  const scanned = scanActions([row], id);
  if (ctx.loggedIn) {
    if (scanned.any) comment.actions = scanned.actions;
    if (hasViewerState(scanned.viewer)) comment.viewer = scanned.viewer;
  } else if (scanned.actions.replyLink) {
    // HN shows this link to everyone; it leads to the login page first.
    comment.actions = { replyLink: scanned.actions.replyLink };
  }
  return raw;
}

/**
 * Assign `parent`, `order`, `childIds` and `descendantCount` for a flat DFS list of rows
 * whose `depth` values come from HN. Parent comes from the depth stack; the `parent` nav link
 * is only a fallback when depth skips a level (broken or truncated markup).
 */
export function assembleTree(
  raws: RawComment[],
  storyId: ItemId,
  ctx: ParseCtx,
  opts: { depthOffset?: number } = {},
): Comment[] {
  const off = opts.depthOffset ?? 0;
  const path: ItemId[] = [];
  const byId = new Map<ItemId, Comment>();
  const out: Comment[] = [];
  let skipped = 0;

  raws.forEach((raw, index) => {
    const c = raw.comment;
    c.storyId = storyId;
    c.depth += off;
    c.order = index;
    let parent: ItemId | undefined = c.depth === 0 ? storyId : path[c.depth - 1];
    if (parent === undefined) {
      skipped++;
      parent = raw.navParent !== undefined && byId.has(raw.navParent) ? raw.navParent : undefined;
      const pd = parent !== undefined ? byId.get(parent)!.depth : -1;
      if (parent === undefined) {
        parent = storyId;
        c.depth = 0;
      } else c.depth = pd + 1;
    }
    c.parent = parent;
    path.length = c.depth;
    path[c.depth] = c.id;
    const p = byId.get(parent);
    if (p) (p.childIds ??= []).push(c.id);
    byId.set(c.id, c);
    out.push(c);
  });
  if (skipped) {
    ctx.warnings.add(
      'layout.comment.depth-gap',
      'Comment depth skipped a level; re-parented',
      'td.ind[indent]',
    );
  }

  // Descendant counts from the tree itself, unless HN's own toggle count is present.
  for (let i = out.length - 1; i >= 0; i--) {
    const c = out[i]!;
    if (c.descendantCount === undefined) {
      let total = 0;
      for (const k of c.childIds ?? []) total += 1 + (byId.get(k)?.descendantCount ?? 0);
      c.descendantCount = total;
    }
  }
  return out;
}

/** Mark comments written by the story's author. Mutates. */
export function markOp(comments: Comment[], storyBy: string | undefined): void {
  if (!storyBy) return;
  for (const c of comments) if (c.by === storyBy) c.op = true;
}
