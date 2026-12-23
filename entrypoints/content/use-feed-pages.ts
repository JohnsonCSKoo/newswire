import { useCallback, useMemo, useRef, useState } from 'preact/hooks';
import { createHnParser } from '@core/hn/parse';
import type { FeedPage, ItemId, OpaqueAction, Story } from '@core/types';

const HN_ORIGIN = 'https://news.ycombinator.com';

export async function fetchFeedPage(href: OpaqueAction, baseUrl: string): Promise<FeedPage> {
  const url = new URL(href, baseUrl);
  if (url.origin !== HN_ORIGIN) throw new Error('Unexpected address for the next page.');
  const res = await fetch(url.href, { credentials: 'include' });
  if (!res.ok) throw new Error(`Hacker News returned HTTP ${res.status}.`);
  const parser = createHnParser({ clock: { now: () => Date.now() } });
  const { feed } = parser.parseHtml(await res.text(), url.href);
  if (!feed) throw new Error('Hacker News did not return a story list.');
  return feed;
}

export type FeedPagesStatus = 'idle' | 'loading' | 'error' | 'end';

export interface FeedPages {
  /** The page HN served plus everything loaded since. */
  feed: FeedPage | undefined;
  status: FeedPagesStatus;
  /** Appends the next page. Resolves with the stories that were not in the list yet. */
  loadNext(): Promise<Story[]>;
}

/** Appends HN's next pages to the feed in place. `prepare` runs before new stories are shown. */
export function useFeedPages(
  first: FeedPage | undefined,
  pageUrl: string,
  prepare: (storyIds: ItemId[]) => Promise<void>,
): FeedPages {
  const [extra, setExtra] = useState<Story[]>([]);
  const [moreHref, setMoreHref] = useState<OpaqueAction | undefined>(first?.moreHref);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const busy = useRef(false);

  const feed = useMemo<FeedPage | undefined>(() => {
    if (!first || (extra.length === 0 && moreHref === first.moreHref)) return first;
    return {
      ref: first.ref,
      stories: [...first.stories, ...extra],
      ...(moreHref ? { moreHref } : {}),
    };
  }, [first, extra, moreHref]);

  const loadNext = useCallback(async () => {
    if (!feed || !moreHref || busy.current) return [];
    busy.current = true;
    setStatus('loading');
    try {
      const page = await fetchFeedPage(moreHref, pageUrl);
      // Stories move between pages while you read, so the next page can repeat some.
      const seen = new Set(feed.stories.map((s) => s.id));
      const added = page.stories.filter((s) => !seen.has(s.id));
      if (added.length > 0) await prepare(added.map((s) => s.id));
      setExtra((prev) => [...prev, ...added]);
      setMoreHref(page.moreHref);
      setStatus('idle');
      return added;
    } catch {
      setStatus('error');
      return [];
    } finally {
      busy.current = false;
    }
  }, [feed, moreHref, pageUrl, prepare]);

  return { feed, status: status === 'idle' && !moreHref ? 'end' : status, loadNext };
}
