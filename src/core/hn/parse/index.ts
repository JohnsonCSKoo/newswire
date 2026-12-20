/**
 * HN HTML parser entry point.
 *
 * Pure and synchronous: takes a `Document` (content script or DOMParser) and produces
 * a `ParsedPage`. Never throws on layout drift; reports issues in `warnings`.
 */

import type { Clock } from '../../adapters';
import type { HnParser } from '../../services';
import type { ParsedPage } from '../../types';
import { Warnings, type ParseCtx } from './dom';
import { parseCommentFeed, parseFeed, parseItem, parseUser } from './pages';
import { HN_ORIGIN } from './text';
import { feedRefFromUrl, pageKindFromUrl } from './url';
import { parseViewer } from './viewer';

export const PARSER_VERSION = 1;

export interface HnParserOptions {
  /** Clock used for `fetchedAt` timestamps and relative-age fallbacks. Defaults to 0 if omitted. */
  clock?: Pick<Clock, 'now'>;
  /** Optional DOMParser instance for `parseHtml`. Falls back to `globalThis.DOMParser`. */
  domParser?: DOMParser;
}

/** Parse a `Document` into a `ParsedPage`. Pure and synchronous. */
export function parseDocument(
  doc: Document,
  url: string,
  opts: Pick<HnParserOptions, 'clock'> = {},
): ParsedPage {
  const nowMs = opts.clock ? opts.clock.now() : 0;
  const warnings = new Warnings();
  const viewer = parseViewer(doc);
  const ctx: ParseCtx = {
    loggedIn: viewer !== undefined,
    warnings,
    nowMs,
  };

  let parsedUrl: URL | undefined;
  try {
    parsedUrl = new URL(url, HN_ORIGIN);
  } catch {
    parsedUrl = undefined;
  }

  const kind = parsedUrl ? pageKindFromUrl(parsedUrl.toString()) : 'other';
  const result: ParsedPage = {
    kind,
    url,
    parserVersion: PARSER_VERSION,
    warnings: [],
  };
  if (viewer) result.viewer = viewer;

  if (parsedUrl) {
    switch (kind) {
      case 'feed': {
        const ref = feedRefFromUrl(parsedUrl.toString());
        if (ref) result.feed = parseFeed(doc, ref, ctx);
        break;
      }
      case 'comments': {
        const ref = feedRefFromUrl(parsedUrl.toString());
        if (ref) result.commentFeed = parseCommentFeed(doc, ref, ctx);
        break;
      }
      case 'item': {
        const thread = parseItem(doc, parsedUrl, ctx, nowMs);
        if (thread) result.thread = thread;
        break;
      }
      case 'user': {
        const user = parseUser(doc, ctx, nowMs);
        if (user) result.user = user;
        break;
      }
      case 'other':
        break;
    }
  }

  result.warnings = warnings.toArray();
  return result;
}

/** Parse raw HN HTML string into a `ParsedPage` using `DOMParser`. */
export function parseHtml(html: string, url: string, opts: HnParserOptions = {}): ParsedPage {
  const parser =
    opts.domParser ??
    (typeof globalThis.DOMParser === 'function' ? new globalThis.DOMParser() : undefined);
  if (!parser) {
    throw new Error('DOMParser is not available in this environment; pass opts.domParser');
  }
  const doc = parser.parseFromString(html, 'text/html');
  return parseDocument(doc, url, opts);
}

/** Create an `HnParser` service instance. */
export function createHnParser(opts: HnParserOptions = {}): HnParser {
  return {
    version: PARSER_VERSION,
    parseDocument: (doc, url) => parseDocument(doc, url, opts),
    parseHtml: (html, url) => parseHtml(html, url, opts),
  };
}

/** Alias matching README naming. */
export const createParser = createHnParser;

export { parseReplyForm } from './actions';
export { cleanHref, htmlToText, sanitizeHtml } from './sanitize';
export {
  HN_ORIGIN,
  extractDomain,
  normalizeUrlForMatch,
  parseFlavor,
  parseTitleTags,
} from './text';
export { PAGE_SIZE, feedRefFromUrl, feedRefToUrl, isCommentFeedUrl, pageKindFromUrl } from './url';
