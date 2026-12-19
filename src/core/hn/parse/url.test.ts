import { describe, expect, it } from 'vitest';
import {
  extractDomain,
  feedRefFromUrl,
  feedRefToUrl,
  normalizeUrlForMatch,
  pageKindFromUrl,
  parseFlavor,
  parseTitleTags,
} from './index';

describe('url helpers', () => {
  it('classifies HN page kinds', () => {
    expect(pageKindFromUrl('https://news.ycombinator.com/')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/news?p=2')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/newest')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/ask')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/show')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/jobs')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/submitted?id=pg')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/favorites?id=pg')).toBe('feed');
    expect(pageKindFromUrl('https://news.ycombinator.com/favorites?id=pg&comments=t')).toBe(
      'comments',
    );
    expect(pageKindFromUrl('https://news.ycombinator.com/newcomments')).toBe('comments');
    expect(pageKindFromUrl('https://news.ycombinator.com/threads?id=pg')).toBe('comments');
    expect(pageKindFromUrl('https://news.ycombinator.com/item?id=8863')).toBe('item');
    expect(pageKindFromUrl('https://news.ycombinator.com/user?id=pg')).toBe('user');
    expect(pageKindFromUrl('https://news.ycombinator.com/submit')).toBe('other');
    expect(pageKindFromUrl('https://news.ycombinator.com/login')).toBe('other');
  });

  it('round-trips FeedRef <-> URL', () => {
    expect(feedRefFromUrl('https://news.ycombinator.com/')).toEqual({ kind: 'top' });
    expect(feedRefFromUrl('https://news.ycombinator.com/news?p=2')).toEqual({
      kind: 'top',
      page: 2,
    });
    expect(feedRefFromUrl('https://news.ycombinator.com/newest?next=123&n=61')).toEqual({
      kind: 'new',
      page: 3,
    });
    expect(feedRefFromUrl('https://news.ycombinator.com/front?day=2026-12-18')).toEqual({
      kind: 'front',
      day: '2026-12-18',
    });
    expect(feedRefFromUrl('https://news.ycombinator.com/from?site=github.com')).toEqual({
      kind: 'site',
      site: 'github.com',
    });
    expect(feedRefFromUrl('https://news.ycombinator.com/submitted?id=pg&p=2')).toEqual({
      kind: 'submitted',
      user: 'pg',
      page: 2,
    });

    expect(feedRefToUrl({ kind: 'top' })).toBe('https://news.ycombinator.com/news');
    expect(feedRefToUrl({ kind: 'top', page: 2 })).toBe('https://news.ycombinator.com/news?p=2');
    expect(feedRefToUrl({ kind: 'front', day: '2026-12-18' })).toBe(
      'https://news.ycombinator.com/front?day=2026-12-18',
    );
    expect(feedRefToUrl({ kind: 'site', site: 'example.com' })).toBe(
      'https://news.ycombinator.com/from?site=example.com',
    );
    expect(feedRefToUrl({ kind: 'threads', user: 'pg' })).toBe(
      'https://news.ycombinator.com/threads?id=pg',
    );
  });
});

describe('text helpers', () => {
  it('extracts normalized domains', () => {
    expect(extractDomain('https://www.Example.COM/path')).toBe('example.com');
    expect(extractDomain('http://sub.domain.org:8080/x')).toBe('sub.domain.org');
    expect(extractDomain('')).toBeUndefined();
  });

  it('normalizes URLs for discussion matching', () => {
    expect(
      normalizeUrlForMatch('https://www.Example.com/post/?utm_source=hn&fbclid=1&id=5#top'),
    ).toBe('example.com/post?id=5');
    expect(normalizeUrlForMatch('http://example.com/post/')).toBe('example.com/post');
  });

  it('parses story flavor and title tags', () => {
    expect(parseFlavor('Ask HN: How do you test?')).toBe('ask');
    expect(parseFlavor('Show HN: Newswire')).toBe('show');
    expect(parseFlavor('Tell HN – Something')).toBe('tell');
    expect(parseFlavor('Launch HN: Foo (YC S26)')).toBe('launch');
    expect(parseFlavor('Regular title')).toBeUndefined();

    expect(parseTitleTags('Some Paper [pdf] [video] (2019)')).toEqual(['pdf', 'video', '2019']);
    expect(parseTitleTags('No tags here')).toEqual([]);
  });
});
