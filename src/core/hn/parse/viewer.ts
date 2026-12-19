import type { Viewer } from '../../types';
import { $, $$, hrefParam, textOf } from './dom';
import { parseCount } from './text';

/**
 * Logged-in state from the top bar: `<a id='me' href="user?id=NAME">NAME</a> (KARMA) |
 * <a id='logout' href='logout?auth=...'>logout</a>`. Logged out shows a `login` link instead.
 * The logout href is a token-bearing opaque string.
 */
export function parseViewer(doc: Document): Viewer | undefined {
  const logout = $(doc, '#logout, .pagetop a[href^="logout"]');
  const me = $(doc, '#me') ?? (logout ? findUserLink(doc) : null);
  if (!me && !logout) return undefined;
  const username = textOf(me) || hrefParam(me?.getAttribute('href'), 'id');
  if (!username) return undefined;

  const viewer: Viewer = { username };
  const container = me?.parentElement;
  if (container) {
    const m = /\((\d[\d,]*)\)/.exec(textOf(container));
    const karma = m ? parseCount(m[1]) : undefined;
    if (karma !== undefined) viewer.karma = karma;
  }
  const out = logout?.getAttribute('href');
  if (out) viewer.logout = out;
  return viewer;
}

function findUserLink(doc: Document): Element | null {
  const bars = $$(doc, '.pagetop');
  for (let i = bars.length - 1; i >= 0; i--) {
    const a = $(bars[i]!, 'a[href^="user?id="]');
    if (a) return a;
  }
  return null;
}
