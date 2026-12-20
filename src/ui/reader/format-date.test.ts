import { describe, expect, it } from 'vitest';
import { formatPublishedDate } from './format-date';

describe('formatPublishedDate', () => {
  it.each([
    ['en-US', 'Dec 18, 2026'],
    ['en-GB', '18 Dec 2026'],
    ['de-DE', '18.12.2026'],
    ['ja-JP', '2026/12/18'],
  ])('uses the %s format', (locale, expected) => {
    expect(formatPublishedDate('2026-12-18T00:00:00.000Z', locale)).toBe(expected);
  });

  it.each(['2026-12-18', '2026-12-18T00:00:00Z', '2026-12-18T00:00:00+13:00', '2026-12-18 00:00'])(
    'keeps the published day for %s in every time zone',
    (raw) => expect(formatPublishedDate(raw, 'en-US')).toBe('Dec 18, 2026'),
  );

  it('shows a timestamp as the local day', () => {
    const local = new Date(2026, 11, 18, 23, 30);
    expect(formatPublishedDate(local.toISOString(), 'en-US')).toBe('Dec 18, 2026');
  });

  it('reformats written dates', () => {
    expect(formatPublishedDate('December 18, 2026', 'en-GB')).toBe('18 Dec 2026');
  });

  it.each(['2026', '2026-12', 'Last Tuesday', '18 décembre 2026', '2026-13-45'])(
    'leaves %s unchanged',
    (raw) => expect(formatPublishedDate(raw, 'en-US')).toBe(raw),
  );

  it('falls back when the browser reports an invalid language', () => {
    expect(formatPublishedDate('2026-12-18', 'not_a_locale')).toContain('2026');
  });
});
