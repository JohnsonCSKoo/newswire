const DATE_ONLY_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]00:00(?::00(?:\.0+)?)?\s*(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

/**
 * Format an article's published date for the reader's language and region, e.g. `18 Dec 2026`.
 * Text that is not a full date is returned unchanged.
 */
export function formatPublishedDate(
  raw: string,
  locales: string | readonly string[] = globalThis.navigator?.languages ?? [],
): string {
  const text = raw.trim();
  const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' };
  let date: Date;

  // Midnight means the site gave a day without a time, so keep that day in every time zone.
  const day = DATE_ONLY_RE.exec(text);
  if (day) {
    date = new Date(`${day[1]}-${day[2]}-${day[3]}T00:00:00Z`);
    options.timeZone = 'UTC';
  } else {
    // `Date` guesses at loose text, so only trust strings with a year, month and day.
    const looksLikeDate = /\d{4}/.test(text) && text.split(/[^\p{L}\d]+/u).length >= 3;
    date = new Date(looksLikeDate ? text : NaN);
  }
  if (Number.isNaN(date.getTime())) return text;

  try {
    return new Intl.DateTimeFormat([...[locales].flat()], options).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }
}
