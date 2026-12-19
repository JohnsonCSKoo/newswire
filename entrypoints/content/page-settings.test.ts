import { describe, expect, it } from 'vitest';
import { defaultSettingsValues } from '@core/settings';
import type { ParsedPage, Story } from '@core/types';
import { isHiddenBySettings, withoutTracking } from './page-settings';

const story = (patch: Partial<Story> = {}): Story =>
  ({
    id: 1,
    kind: 'story',
    title: 'A Rust rewrite',
    url: 'https://blog.example.com/a?id=2',
    domain: 'blog.example.com',
    time: 1,
    score: 50,
    descendants: 10,
    ...patch,
  }) as Story;

describe('isHiddenBySettings', () => {
  const feeds = defaultSettingsValues().feeds;

  it('keeps everything by default', () => {
    expect(isHiddenBySettings(story(), feeds)).toBe(false);
    expect(isHiddenBySettings(story({ kind: 'job', score: undefined }), feeds)).toBe(false);
  });

  it('applies each rule', () => {
    expect(isHiddenBySettings(story(), { ...feeds, hideMinPoints: 51 })).toBe(true);
    expect(isHiddenBySettings(story(), { ...feeds, hideMinComments: 11 })).toBe(true);
    expect(isHiddenBySettings(story(), { ...feeds, hideDomains: ['example.com'] })).toBe(true);
    expect(isHiddenBySettings(story(), { ...feeds, hideDomains: ['ample.com'] })).toBe(false);
    expect(isHiddenBySettings(story(), { ...feeds, hideKeywords: ['RUST', ' '] })).toBe(true);
    expect(isHiddenBySettings(story(), { ...feeds, hideKeywords: [' '] })).toBe(false);
  });

  it('does not judge job posts by score', () => {
    const job = story({ kind: 'job', score: undefined, descendants: undefined });
    expect(isHiddenBySettings(job, { ...feeds, hideMinPoints: 10 })).toBe(false);
    expect(isHiddenBySettings(job, { ...feeds, hideJobs: true })).toBe(true);
  });
});

describe('withoutTracking', () => {
  const page = (url: string) =>
    ({ kind: 'feed', feed: { ref: { kind: 'top' }, stories: [story({ url })] } }) as ParsedPage;

  it('removes tracking parameters and nothing else', () => {
    const out = withoutTracking(page('https://a.com/p?utm_source=x&id=2&fbclid=3#top'));
    expect(out.feed?.stories[0]?.url).toBe('https://a.com/p?id=2#top');
  });

  it('returns the same page when there is nothing to remove', () => {
    const clean = page('https://a.com/p?q=a%20b');
    expect(withoutTracking(clean)).toBe(clean);
  });
});
