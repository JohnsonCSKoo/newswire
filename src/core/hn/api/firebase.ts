/**
 * Hacker News official Firebase API client (`https://hacker-news.firebaseio.com/v0/`).
 *
 * Used for ranked story lists, individual items, users, updates, maxitem,
 * and as a fallback for `getThread` when Algolia fails or is incomplete.
 */

import type { Clock, NetAdapter } from '../../adapters';
import type {
  Comment,
  FeedKind,
  FeedRef,
  ItemId,
  PollOption,
  Story,
  Thread,
  User,
  Username,
} from '../../types';
import { sanitizeHtml } from '../parse/sanitize';
import { extractDomain, parseFlavor, parseTitleTags } from '../parse/text';

export const FIREBASE_BASE = 'https://hacker-news.firebaseio.com/v0';

export interface FirebaseItem {
  id: number;
  deleted?: boolean;
  type?: 'job' | 'story' | 'comment' | 'poll' | 'pollopt';
  by?: string;
  time?: number;
  text?: string;
  dead?: boolean;
  parent?: number;
  poll?: number;
  kids?: number[];
  url?: string;
  score?: number;
  title?: string;
  parts?: number[];
  descendants?: number;
}

export interface FirebaseUser {
  id: string;
  created: number;
  karma?: number;
  about?: string;
  submitted?: number[];
}

export interface FirebaseUpdates {
  items?: number[];
  profiles?: string[];
}

const FEED_LIST_ENDPOINT: Partial<Record<FeedKind, string>> = {
  top: 'topstories',
  new: 'newstories',
  best: 'beststories',
  ask: 'askstories',
  show: 'showstories',
  jobs: 'jobstories',
};

async function fetchJson<T>(net: NetAdapter, url: string): Promise<T | undefined> {
  const res = await net.fetch({ url });
  if (!res.ok) return undefined;
  const data = (await res.json<T | null>()) ?? undefined;
  return data === null ? undefined : data;
}

/** Run `fn` over `items` with bounded concurrency, preserving order. */
async function mapConcurrent<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;

  async function worker(): Promise<void> {
    while (next < items.length) {
      const idx = next++;
      results[idx] = await fn(items[idx]!);
    }
  }

  const count = Math.min(concurrency, items.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

export async function fetchFirebaseFeedIds(net: NetAdapter, feed: FeedRef): Promise<ItemId[]> {
  const endpoint = FEED_LIST_ENDPOINT[feed.kind];
  if (endpoint) {
    const ids = await fetchJson<ItemId[]>(net, `${FIREBASE_BASE}/${endpoint}.json`);
    return Array.isArray(ids) ? ids : [];
  }
  if (feed.kind === 'submitted' && feed.user) {
    const user = await fetchJson<FirebaseUser>(
      net,
      `${FIREBASE_BASE}/user/${encodeURIComponent(feed.user)}.json`,
    );
    return Array.isArray(user?.submitted) ? user.submitted : [];
  }
  return [];
}

export async function fetchFirebaseItem(
  net: NetAdapter,
  id: ItemId,
): Promise<FirebaseItem | undefined> {
  const item = await fetchJson<FirebaseItem>(net, `${FIREBASE_BASE}/item/${id}.json`);
  if (!item || typeof item.id !== 'number') return undefined;
  return item;
}

export async function fetchFirebaseItems(
  net: NetAdapter,
  ids: readonly ItemId[],
  concurrency = 10,
): Promise<Array<FirebaseItem | undefined>> {
  if (ids.length === 0) return [];
  return mapConcurrent(ids, concurrency, (id) => fetchFirebaseItem(net, id).catch(() => undefined));
}

export function firebaseItemToStory(
  item: FirebaseItem,
  pollOptions?: PollOption[],
): Story | undefined {
  const kind =
    item.type === 'job'
      ? 'job'
      : item.type === 'poll'
        ? 'poll'
        : item.type === 'story'
          ? 'story'
          : undefined;
  if (!kind) return undefined;

  const title = item.title ?? '';
  const story: Story = {
    id: item.id,
    kind,
    title,
    time: item.time ?? 0,
  };

  const flavor = parseFlavor(title);
  if (flavor) story.flavor = flavor;
  if (item.url) {
    story.url = item.url;
    const domain = extractDomain(item.url);
    if (domain) story.domain = domain;
  }
  if (item.text) {
    const clean = sanitizeHtml(item.text);
    if (clean) story.text = clean;
  }
  if (item.by) story.by = item.by;
  if (typeof item.score === 'number') story.score = item.score;
  if (typeof item.descendants === 'number') story.descendants = item.descendants;
  const tags = parseTitleTags(title);
  if (tags.length > 0) story.titleTags = tags;
  if (item.dead) story.dead = true;
  if (item.deleted) story.deleted = true;
  if (pollOptions && pollOptions.length > 0) story.pollOptions = pollOptions;

  return story;
}

export async function fetchFirebaseStory(net: NetAdapter, id: ItemId): Promise<Story | undefined> {
  const item = await fetchFirebaseItem(net, id);
  if (!item) return undefined;
  let pollOptions: PollOption[] | undefined;
  if (item.type === 'poll' && item.parts && item.parts.length > 0) {
    const parts = await fetchFirebaseItems(net, item.parts, 10);
    pollOptions = parts
      .filter((p): p is FirebaseItem => Boolean(p && p.type === 'pollopt'))
      .map((p) => {
        const opt: PollOption = { id: p.id, text: sanitizeHtml(p.text ?? '') };
        if (typeof p.score === 'number') opt.score = p.score;
        return opt;
      });
  }
  return firebaseItemToStory(item, pollOptions);
}

export async function fetchFirebaseUser(
  net: NetAdapter,
  clock: Clock,
  name: Username,
): Promise<User | undefined> {
  const raw = await fetchJson<FirebaseUser>(
    net,
    `${FIREBASE_BASE}/user/${encodeURIComponent(name)}.json`,
  );
  if (!raw || !raw.id) return undefined;
  const user: User = {
    id: raw.id,
    created: raw.created ?? 0,
    fetchedAt: clock.now(),
  };
  if (typeof raw.karma === 'number') user.karma = raw.karma;
  if (raw.about) {
    const clean = sanitizeHtml(raw.about);
    if (clean) user.about = clean;
  }
  if (Array.isArray(raw.submitted)) user.submitted = raw.submitted;
  return user;
}

export async function fetchFirebaseUpdates(
  net: NetAdapter,
): Promise<{ items: ItemId[]; profiles: Username[] }> {
  const raw = await fetchJson<FirebaseUpdates>(net, `${FIREBASE_BASE}/updates.json`);
  return {
    items: Array.isArray(raw?.items) ? raw.items : [],
    profiles: Array.isArray(raw?.profiles) ? raw.profiles : [],
  };
}

export async function fetchFirebaseMaxItem(net: NetAdapter): Promise<ItemId> {
  const id = await fetchJson<number>(net, `${FIREBASE_BASE}/maxitem.json`);
  return typeof id === 'number' ? id : 0;
}

/**
 * Recursively fetch a complete thread from Firebase in ranked `kids` order.
 */
export async function fetchFirebaseThread(
  net: NetAdapter,
  clock: Clock,
  id: ItemId,
  opts: { concurrency?: number; maxComments?: number } = {},
): Promise<Thread> {
  const concurrency = opts.concurrency ?? 12;
  const maxComments = opts.maxComments ?? 2000;

  const root = await fetchFirebaseItem(net, id);
  if (!root) {
    return {
      story: { id, kind: 'story', title: '', time: 0, deleted: true },
      comments: [],
      source: 'firebase',
      fetchedAt: clock.now(),
    };
  }

  let pollOptions: PollOption[] | undefined;
  if (root.type === 'poll' && root.parts && root.parts.length > 0) {
    const parts = await fetchFirebaseItems(net, root.parts, concurrency);
    pollOptions = parts
      .filter((p): p is FirebaseItem => Boolean(p && p.type === 'pollopt'))
      .map((p) => {
        const opt: PollOption = { id: p.id, text: sanitizeHtml(p.text ?? '') };
        if (typeof p.score === 'number') opt.score = p.score;
        return opt;
      });
  }

  const story: Story = firebaseItemToStory(root, pollOptions) ?? {
    id: root.id,
    kind: 'story',
    title: root.title ?? '',
    time: root.time ?? 0,
  };

  // BFS fetch levels of kids so we can fetch each level in parallel, then assemble DFS order
  const byId = new Map<ItemId, FirebaseItem>();
  let frontier: ItemId[] = Array.isArray(root.kids) ? [...root.kids] : [];
  let fetchedCount = 0;

  while (frontier.length > 0 && fetchedCount < maxComments) {
    const batch = frontier.slice(0, maxComments - fetchedCount);
    const items = await fetchFirebaseItems(net, batch, concurrency);
    const nextFrontier: ItemId[] = [];
    for (const item of items) {
      if (!item) continue;
      byId.set(item.id, item);
      fetchedCount++;
      if (Array.isArray(item.kids) && item.kids.length > 0) {
        nextFrontier.push(...item.kids);
      }
    }
    frontier = nextFrontier;
  }

  const comments: Comment[] = [];

  function buildDfs(
    kidIds: readonly ItemId[] | undefined,
    parentId: ItemId,
    depth: number,
  ): number {
    if (!kidIds || kidIds.length === 0) return 0;
    let total = 0;
    for (const kidId of kidIds) {
      const item = byId.get(kidId);
      if (!item) continue;
      const tombstone = Boolean(item.deleted || item.dead);
      const comment: Comment = {
        id: item.id,
        storyId: story.id,
        parent: parentId,
        depth,
        order: comments.length,
        time: item.time ?? 0,
        html: !tombstone && item.text ? sanitizeHtml(item.text) : '',
      };
      if (item.by) {
        comment.by = item.by;
        if (story.by && item.by === story.by) comment.op = true;
      }
      if (item.deleted) comment.deleted = true;
      if (item.dead) comment.dead = true;

      const presentKids = (item.kids ?? []).filter((k) => byId.has(k));
      if (presentKids.length > 0) comment.childIds = presentKids;

      comments.push(comment);
      const subCount = buildDfs(item.kids, item.id, depth + 1);
      comment.descendantCount = subCount;
      total += 1 + subCount;
    }
    return total;
  }

  buildDfs(root.kids, story.id, 0);

  const thread: Thread = {
    story,
    comments,
    source: 'firebase',
    fetchedAt: clock.now(),
  };
  if (typeof root.descendants === 'number') thread.expectedCount = root.descendants;
  return thread;
}
