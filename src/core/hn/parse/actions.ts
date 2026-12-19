/**
 * Logged-in action links, captured as opaque strings.
 *
 * We classify a link only to decide WHICH slot it fills; the stored value is the `href`
 * attribute exactly as HN rendered it (entity-decoded by the HTML parser, nothing rebuilt).
 * These strings carry per-user tokens: callers must never log, sync, export or persist them.
 */

import type { ItemActions, ItemId, ReplyForm, ViewerItemState } from '../../types';
import { $, $$, hrefParam, textOf } from './dom';

const ACTION_HREF = /^(?:vote|fave|hide|flag|edit|delete-confirm|delete|reply)\?/;

export interface ScannedActions {
  actions: ItemActions;
  viewer: ViewerItemState;
  /** True when at least one action slot was filled. */
  any: boolean;
}

/**
 * Scan every `<a>` under `regions` for links that target item `id` and fill the matching
 * action slot. Links to other ids (neighbouring rows, poll options) are ignored.
 */
export function scanActions(
  regions: Array<Element | null | undefined>,
  id: ItemId,
): ScannedActions {
  const actions: ItemActions = {};
  const viewer: ViewerItemState = {};
  const want = String(id);

  for (const region of regions) {
    if (!region) continue;
    for (const a of $$(region, 'a[href]')) {
      const href = a.getAttribute('href') ?? '';
      if (!ACTION_HREF.test(href)) continue;
      if (hrefParam(href, 'id') !== want) continue;
      const path = href.slice(0, href.indexOf('?'));
      const label = textOf(a).toLowerCase();
      const un = hrefParam(href, 'un') === 't' || /^un-?\w/.test(label);

      switch (path) {
        case 'vote': {
          const how = hrefParam(href, 'how');
          if (how === 'up') actions.upvote ??= href;
          else if (how === 'down') actions.downvote ??= href;
          else if (how === 'un') {
            actions.unvote ??= href;
            viewer.vote = label.includes('undown') ? 'down' : 'up';
          }
          break;
        }
        case 'fave':
          if (un) {
            actions.unfave ??= href;
            viewer.faved = true;
          } else actions.fave ??= href;
          break;
        case 'hide':
          if (un) {
            actions.unhide ??= href;
            viewer.hidden = true;
          } else actions.hide ??= href;
          break;
        case 'flag':
          if (un) {
            actions.unflag ??= href;
            viewer.flagged = true;
          } else actions.flag ??= href;
          break;
        case 'edit':
          actions.edit ??= href;
          viewer.own = true;
          break;
        case 'delete-confirm':
        case 'delete':
          actions.delete ??= href;
          viewer.own = true;
          break;
        case 'reply':
          actions.replyLink ??= href;
          break;
      }
    }
  }

  const any = Object.keys(actions).length > 0;
  return { actions, viewer, any };
}

/** The inline "add comment" form on an item page: action, hidden fields, textarea name. */
export function parseReplyForm(root: ParentNode): ReplyForm | undefined {
  const form = $(root, 'form[action="comment"]');
  if (!form) return undefined;
  const hidden: Record<string, string> = {};
  for (const input of $$(form, 'input[type="hidden"][name]')) {
    hidden[input.getAttribute('name')!] = input.getAttribute('value') ?? '';
  }
  const area = $(form, 'textarea[name]');
  return {
    action: form.getAttribute('action') ?? 'comment',
    hidden,
    textField: area?.getAttribute('name') ?? 'text',
  };
}

/** Drop empty `viewer` objects so logged-out and no-state items stay lean. */
export function hasViewerState(v: ViewerItemState): boolean {
  return Object.keys(v).length > 0;
}
