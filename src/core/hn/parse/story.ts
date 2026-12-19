/** Story rows (feeds, item-page header) and poll options. */

import type { PollOption, Story } from '../../types';
import { hasViewerState, scanActions } from './actions';
import { $, $$, numericId, ownText, textOf, type ParseCtx } from './dom';
import { sanitizeHtml } from './sanitize';
import {
  absolutize,
  extractDomain,
  parseAgeTitle,
  parseCommentCount,
  parseFlavor,
  parsePoints,
  parseTitleTags,
  relativeTimeToSeconds,
} from './text';

/** The row that holds `.subtext`: normally the next sibling `<tr>` of the `.athing` row. */
export function subRowOf(row: Element): Element | null {
  const next = row.nextElementSibling;
  if (next && $(next, '.subtext')) return next;
  return null;
}

function readTime(scope: Element | null, ctx: ParseCtx): number | undefined {
  if (!scope) return undefined;
  const age = $(scope, '.age');
  if (!age) return undefined;
  const fromTitle = parseAgeTitle(age.getAttribute('title'));
  if (fromTitle !== undefined) return fromTitle;
  return relativeTimeToSeconds(textOf(age), ctx.nowMs);
}

/**
 * Parse one `tr.athing.submission` plus its subtext row. Returns undefined (and warns)
 * when the row has no usable id/title, so one bad row never loses the page.
 *
 * @param opts.actionRegions extra regions that may hold this story's action links (item page).
 * @param opts.withBody read `.toptext` (Ask/Tell/job text) into `text` (item page only).
 */
export function parseStoryRow(
  row: Element,
  ctx: ParseCtx,
  opts: { sub?: Element | null; actionRegions?: Element[]; withBody?: boolean } = {},
): Story | undefined {
  const id = numericId(row.getAttribute('id'));
  if (id === undefined) {
    ctx.warnings.add('layout.row.no-id', 'Story row without a numeric id', 'tr.athing[id]');
    return undefined;
  }

  const titleline = $(row, '.titleline') ?? $(row, 'td.title > a.storylink')?.parentElement ?? null;
  let link: Element | null = null;
  if (titleline) {
    for (const child of Array.from(titleline.children)) {
      if (child.tagName === 'A') {
        link = child;
        break;
      }
    }
  }
  link ??= $(row, 'a.storylink');
  const title = textOf(link);
  if (!link || !title) {
    ctx.warnings.add('layout.row.no-title', 'Story row without a title link', '.titleline > a');
    return undefined;
  }

  const sub = opts.sub === undefined ? subRowOf(row) : opts.sub;
  if (!sub)
    ctx.warnings.add('layout.row.no-subtext', 'Story row without a subtext row', '.subtext');

  const href = link.getAttribute('href') ?? '';
  const isSelf = /^item\?id=\d+/.test(href);
  const url = isSelf ? undefined : absolutize(href);
  const siteText = textOf($(row, '.sitestr')).toLowerCase();
  const domain = siteText || extractDomain(url);

  const scoreEl = sub ? $(sub, '.score') : null;
  const score = scoreEl ? parsePoints(textOf(scoreEl)) : undefined;
  const byEl = sub ? $(sub, 'a[href^="user?id="]') : null;
  const by = byEl ? textOf(byEl) : undefined;

  let descendants: number | undefined;
  if (sub) {
    const anchors = $$(sub, 'a');
    for (let i = anchors.length - 1; i >= 0; i--) {
      const n = parseCommentCount(textOf(anchors[i]));
      if (n !== undefined) {
        descendants = n;
        break;
      }
    }
  }

  const time = readTime(sub, ctx);
  if (time === undefined)
    ctx.warnings.add('layout.row.no-time', 'Story row without a parseable age', '.age[title]');

  const rankText = textOf($(row, '.rank'));
  const rank = /^\d+/.test(rankText) ? parseInt(rankText, 10) : undefined;

  const story: Story = {
    id,
    kind: score === undefined && !by ? 'job' : 'story',
    title,
    time: time ?? 0,
  };
  const flavor = parseFlavor(title);
  if (flavor) story.flavor = flavor;
  if (url) story.url = url;
  if (domain) story.domain = domain;
  if (by) story.by = by;
  if (score !== undefined) story.score = score;
  if (descendants !== undefined) story.descendants = descendants;
  else if (story.kind === 'story' && sub) story.descendants = 0;
  if (rank !== undefined) story.rank = rank;
  const tags = parseTitleTags(title);
  if (tags.length) story.titleTags = tags;

  const marks = `${ownText($(row, '.titleline'))} ${textOf(sub)}`;
  if (/\[flagged\]/.test(marks)) {
    story.flagged = true;
    story.dead = true;
  } else if (/\[dead\]/.test(marks)) story.dead = true;
  if (/\[deleted\]/.test(marks)) story.deleted = true;

  const toptext = sub?.parentElement ? $(sub.parentElement, '.toptext') : null;
  const body = toptext && opts.withBody ? toptext.innerHTML : '';
  if (body.trim()) story.text = sanitizeHtml(body);

  if (ctx.loggedIn) {
    const scanned = scanActions([row, sub, ...(opts.actionRegions ?? [])], id);
    if (scanned.any) story.actions = scanned.actions;
    if (hasViewerState(scanned.viewer)) story.viewer = scanned.viewer;
  }
  return story;
}

/**
 * Poll options on an item page: nested `tr.athing` rows (no `submission`/`comtr` class) with a
 * `td.comment` body and a following `.comhead .score` row.
 */
export function parsePollOptions(fatitem: Element, ctx: ParseCtx): PollOption[] {
  const out: PollOption[] = [];
  for (const row of $$(fatitem, 'tr.athing')) {
    if (row.classList.contains('submission') || row.classList.contains('comtr')) continue;
    const id = numericId(row.getAttribute('id'));
    const body = $(row, 'td.comment');
    if (id === undefined || !body) continue;
    const opt: PollOption = { id, text: sanitizeHtml(body.innerHTML) };
    const next = row.nextElementSibling;
    const score = next ? parsePoints(textOf($(next, '.score'))) : undefined;
    if (score !== undefined) opt.score = score;
    if (ctx.loggedIn) {
      const scanned = scanActions([row, next], id);
      if (scanned.any) opt.actions = scanned.actions;
      if (hasViewerState(scanned.viewer)) opt.viewer = scanned.viewer;
    }
    out.push(opt);
  }
  return out;
}
