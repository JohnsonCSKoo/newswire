/**
 * Algolia HN Search API client (`https://hn.algolia.com/api/v1/`).
 *
 * Used for single-request full threads (`items/:id`), story search (`search` / `search_by_date`),
 * and "other discussions of this URL".
 */

import type { NetAdapter } from '../../adapters';
import type { SearchStoriesOptions } from '../../services';
import type { Comment, EpochMs, ItemId, PollOption, Story, Thread } from '../../types';
import { sanitizeHtml } from '../parse/sanitize';
import { extractDomain, normalizeUrlForMatch, parseFlavor, parseTitleTags } from '../parse/text';

export const ALGOLIA_BASE = 'https://hn.algolia.com/api/v1';

export interface AlgoliaItem {
  id: number;
  created_at?: string;
  created_at_i?: number;
  type?: string;
  author?: string | null;
  title?: string | null;
  url?: string | null;
  text?: string | null;
  points?: number | null;
  parent_id?: number | null;
  story_id?: number | null;
  children?: AlgoliaItem[];
  options?: AlgoliaItem[];
}

export interface AlgoliaSearchHit {
  objectID: string;
  story_id?: number;
  title?: string | null;
  story_title?: string | null;
  url?: string | null;
  story_url?: string | null;
  story_text?: string | null;
  author?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at_i?: number;
  _tags?: string[];
}

export interface AlgoliaSearchResponse {
  hits: AlgoliaSearchHit[];
  nbHits: number;
  page: number;
  nbPages: number;
  hitsPerPage: number;
}

export async function fetchAlgoliaItem(
  net: NetAdapter,
  id: ItemId,
): Promise<AlgoliaItem | undefined> {
  const res = await net.fetch({ url: `${ALGOLIA_BASE}/items/${id}` });
  if (!res.ok) return undefined;
  const data = await res.json<AlgoliaItem | null>();
  if (!data || typeof data.id !== 'number') return undefined;
  return data;
}

function storyKindOf(type: string | undefined, tags?: string[]): Story['kind'] {
  if (type === 'job' || tags?.includes('job')) return 'job';
  if (type === 'poll' || tags?.includes('poll')) return 'poll';
  return 'story';
}

/** Convert an Algolia `items/:id` response into a flattened DFS `Thread`. */
export function algoliaItemToThread(item: AlgoliaItem, fetchedAt: EpochMs): Thread {
  const title = item.title ?? '';
  const story: Story = {
    id: item.id,
    kind: storyKindOf(item.type),
    title,
    time: item.created_at_i ?? 0,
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
  if (item.author) story.by = item.author;
  if (typeof item.points === 'number') story.score = item.points;
  const tags = parseTitleTags(title);
  if (tags.length > 0) story.titleTags = tags;

  if (Array.isArray(item.options) && item.options.length > 0) {
    story.kind = 'poll';
    story.pollOptions = item.options.map((opt): PollOption => {
      const po: PollOption = { id: opt.id, text: sanitizeHtml(opt.text ?? '') };
      if (typeof opt.points === 'number') po.score = opt.points;
      return po;
    });
  }

  const comments: Comment[] = [];

  function flatten(
    children: readonly AlgoliaItem[] | undefined,
    parentId: ItemId,
    depth: number,
  ): number {
    if (!children || children.length === 0) return 0;
    let total = 0;

    for (const child of children) {
      if (typeof child.id !== 'number') continue;
      const deleted = !child.author && !child.text;
      const comment: Comment = {
        id: child.id,
        storyId: story.id,
        parent: child.parent_id ?? parentId,
        depth,
        order: comments.length,
        time: child.created_at_i ?? 0,
        html: deleted ? '' : sanitizeHtml(child.text ?? ''),
      };
      if (child.author) {
        comment.by = child.author;
        if (story.by && child.author === story.by) comment.op = true;
      }
      if (deleted) comment.deleted = true;

      const validKids = (child.children ?? []).filter((k) => typeof k.id === 'number');
      if (validKids.length > 0) {
        comment.childIds = validKids.map((k) => k.id);
      }

      comments.push(comment);
      const subCount = flatten(validKids, child.id, depth + 1);
      comment.descendantCount = subCount;
      total += 1 + subCount;
    }

    return total;
  }

  flatten(item.children, story.id, 0);
  story.descendants = comments.length;

  return {
    story,
    comments,
    source: 'algolia',
    fetchedAt,
  };
}

export function algoliaHitToStory(hit: AlgoliaSearchHit): Story | undefined {
  const id = typeof hit.story_id === 'number' ? hit.story_id : Number(hit.objectID);
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;

  const title = hit.title ?? hit.story_title ?? '';
  const story: Story = {
    id,
    kind: storyKindOf(undefined, hit._tags),
    title,
    time: hit.created_at_i ?? 0,
  };

  const flavor = parseFlavor(title);
  if (flavor) story.flavor = flavor;
  const url = hit.url ?? hit.story_url ?? undefined;
  if (url) {
    story.url = url;
    const domain = extractDomain(url);
    if (domain) story.domain = domain;
  }
  if (hit.story_text) {
    const clean = sanitizeHtml(hit.story_text);
    if (clean) story.text = clean;
  }
  if (hit.author) story.by = hit.author;
  if (typeof hit.points === 'number') story.score = hit.points;
  if (typeof hit.num_comments === 'number') story.descendants = hit.num_comments;
  const tags = parseTitleTags(title);
  if (tags.length > 0) story.titleTags = tags;

  return story;
}

export async function searchAlgoliaStories(
  net: NetAdapter,
  opts: SearchStoriesOptions,
): Promise<{ stories: Story[]; nbHits: number; page: number }> {
  const endpoint = opts.sort === 'date' ? 'search_by_date' : 'search';
  const params = new URLSearchParams();
  if (opts.query) params.set('query', opts.query);
  const tags = opts.tags && opts.tags.length > 0 ? opts.tags : ['story'];
  params.set('tags', tags.join(','));
  if (opts.numericFilters && opts.numericFilters.length > 0) {
    params.set('numericFilters', opts.numericFilters.join(','));
  }
  if (opts.page !== undefined) params.set('page', String(opts.page));
  if (opts.hitsPerPage !== undefined) params.set('hitsPerPage', String(opts.hitsPerPage));

  const res = await net.fetch({ url: `${ALGOLIA_BASE}/${endpoint}?${params.toString()}` });
  if (!res.ok) {
    return { stories: [], nbHits: 0, page: opts.page ?? 0 };
  }
  const data = await res.json<AlgoliaSearchResponse>();
  const stories: Story[] = [];
  for (const hit of data.hits ?? []) {
    const s = algoliaHitToStory(hit);
    if (s) stories.push(s);
  }
  return {
    stories,
    nbHits: data.nbHits ?? stories.length,
    page: data.page ?? opts.page ?? 0,
  };
}

/** Find all HN stories discussing the same normalized URL. */
export async function fetchDiscussionsForUrl(net: NetAdapter, url: string): Promise<Story[]> {
  const targetNorm = normalizeUrlForMatch(url);
  if (!targetNorm) return [];

  const params = new URLSearchParams({
    query: url,
    restrictSearchableAttributes: 'url',
    tags: 'story',
    hitsPerPage: '50',
  });

  const res = await net.fetch({ url: `${ALGOLIA_BASE}/search?${params.toString()}` });
  if (!res.ok) return [];
  const data = await res.json<AlgoliaSearchResponse>();

  const seen = new Set<ItemId>();
  const matches: Story[] = [];
  for (const hit of data.hits ?? []) {
    const hitUrl = hit.url ?? hit.story_url;
    if (!hitUrl || normalizeUrlForMatch(hitUrl) !== targetNorm) continue;
    const story = algoliaHitToStory(hit);
    if (!story || seen.has(story.id)) continue;
    seen.add(story.id);
    matches.push(story);
  }

  matches.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.time - a.time);
  return matches;
}
