import type { EffectiveSettings, ParsedPage, Story } from '@core/types';
import { hostMatchesDomain, stripTrackingParams } from '@features/reader';

/** The page with utm_* and similar removed from story links. Same object when nothing changed. */
export function withoutTracking(page: ParsedPage): ParsedPage {
  const clean = (story: Story): Story => {
    const url = story.url ? stripTrackingParams(story.url) : story.url;
    return url === story.url ? story : { ...story, url };
  };
  if (page.feed) {
    const stories = page.feed.stories.map(clean);
    return stories.every((s, i) => s === page.feed!.stories[i])
      ? page
      : { ...page, feed: { ...page.feed, stories } };
  }
  if (page.thread) {
    const story = clean(page.thread.story);
    return story === page.thread.story ? page : { ...page, thread: { ...page.thread, story } };
  }
  return page;
}

/** The quick hide rules from the Feeds settings. Job posts have no score or comments to judge. */
export function isHiddenBySettings(story: Story, feeds: EffectiveSettings['feeds']): boolean {
  if (story.kind === 'job') {
    if (feeds.hideJobs) return true;
  } else if (
    (story.score ?? 0) < feeds.hideMinPoints ||
    (story.descendants ?? 0) < feeds.hideMinComments
  ) {
    return true;
  }
  const { domain } = story;
  if (domain && feeds.hideDomains.some((d) => hostMatchesDomain(domain, d))) return true;
  const title = story.title.toLowerCase();
  return feeds.hideKeywords.some((k) => k.trim() !== '' && title.includes(k.trim().toLowerCase()));
}
