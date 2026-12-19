/** URL <-> FeedRef, and page-kind routing from an HN URL. */

import type { FeedKind, FeedRef, PageKind } from '../../types';
import { HN_ORIGIN } from './text';

const PATH_TO_FEED = new Map<string, FeedKind>(
  Object.entries({
    '': 'top',
    news: 'top',
    newest: 'new',
    best: 'best',
    active: 'active',
    ask: 'ask',
    show: 'show',
    jobs: 'jobs',
    front: 'front',
    classic: 'classic',
    from: 'site',
    submitted: 'submitted',
    favorites: 'favorites',
    upvoted: 'upvoted',
    newcomments: 'newcomments',
    threads: 'threads',
  } as Record<string, FeedKind>),
);

const FEED_TO_PATH: Record<FeedKind, string> = {
  top: 'news',
  new: 'newest',
  best: 'best',
  active: 'active',
  ask: 'ask',
  show: 'show',
  jobs: 'jobs',
  front: 'front',
  classic: 'classic',
  site: 'from',
  submitted: 'submitted',
  favorites: 'favorites',
  upvoted: 'upvoted',
  newcomments: 'newcomments',
  threads: 'threads',
};

export const PAGE_SIZE = 30;

function toUrl(url: string): URL | undefined {
  try {
    return new URL(url, HN_ORIGIN);
  } catch {
    return undefined;
  }
}

/** True for pages whose rows are comments (not stories). */
export function isCommentFeedUrl(u: URL): boolean {
  const name = u.pathname.replace(/^\/+/, '');
  if (name === 'newcomments' || name === 'threads') return true;
  return (name === 'favorites' || name === 'upvoted') && u.searchParams.get('comments') === 't';
}

/** Build a FeedRef from an HN URL; undefined when the path is not a feed. */
export function feedRefFromUrl(url: string): FeedRef | undefined {
  const u = toUrl(url);
  if (!u) return undefined;
  const name = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  const kind = PATH_TO_FEED.get(name);
  if (!kind) return undefined;
  const ref: FeedRef = { kind };
  const p = Number(u.searchParams.get('p'));
  const n = Number(u.searchParams.get('n'));
  if (Number.isInteger(p) && p > 0) ref.page = p;
  else if (Number.isInteger(n) && n > PAGE_SIZE) ref.page = Math.floor((n - 1) / PAGE_SIZE) + 1;
  const day = u.searchParams.get('day');
  if (kind === 'front' && day) ref.day = day;
  const site = u.searchParams.get('site');
  if (kind === 'site' && site) ref.site = site;
  const user = u.searchParams.get('id');
  if (
    user &&
    (kind === 'submitted' || kind === 'favorites' || kind === 'upvoted' || kind === 'threads')
  ) {
    ref.user = user;
  }
  return ref;
}

/** FeedRef -> HN URL (inverse of `feedRefFromUrl` for the fields FeedRef carries). */
export function feedRefToUrl(ref: FeedRef): string {
  const u = new URL(`${HN_ORIGIN}/${FEED_TO_PATH[ref.kind]}`);
  if (ref.day) u.searchParams.set('day', ref.day);
  if (ref.site) u.searchParams.set('site', ref.site);
  if (ref.user) u.searchParams.set('id', ref.user);
  if (ref.page && ref.page > 1) u.searchParams.set('p', String(ref.page));
  return u.toString();
}

/** Which parser branch a URL should take. `other` for submit/login/etc. */
export function pageKindFromUrl(url: string): PageKind {
  const u = toUrl(url);
  if (!u) return 'other';
  const name = u.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  if (name === 'item') return 'item';
  if (name === 'user') return 'user';
  if (isCommentFeedUrl(u)) return 'comments';
  if (PATH_TO_FEED.has(name)) return 'feed';
  return 'other';
}
