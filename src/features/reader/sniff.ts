/** Content-type sniffing: revise a rule-based verdict with what the server actually sent. */

import type { ArticleKind } from '@core/types';
import type { ResolvedLink } from '@core/services';

export interface SniffResult {
  kind: ArticleKind;
  /** The body is HTML worth fetching and extracting. */
  html: boolean;
  /** The body is plain text we can show verbatim in a <pre>. */
  plainText: boolean;
  /** The browser will download rather than render it. */
  download: boolean;
}

export function mimeOf(contentType: string | undefined): string {
  return (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

const INLINE_TEXTUAL = /^(application\/(json|ld\+json|xml|rss\+xml|atom\+xml|javascript)|text\/)/;

export function sniffContentType(
  contentType: string | undefined,
  contentDisposition?: string,
): SniffResult {
  const mime = mimeOf(contentType);
  const attachment = /^\s*attachment\b/i.test(contentDisposition ?? '');
  if (!mime) {
    return { kind: 'unknown', html: false, plainText: false, download: attachment };
  }
  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    return { kind: 'article', html: !attachment, plainText: false, download: attachment };
  }
  if (mime === 'application/pdf')
    return { kind: 'pdf', html: false, plainText: false, download: attachment };
  if (mime.startsWith('image/'))
    return { kind: 'image', html: false, plainText: false, download: attachment };
  if (mime.startsWith('video/') || mime === 'application/vnd.apple.mpegurl') {
    return { kind: 'video', html: false, plainText: false, download: attachment };
  }
  if (mime.startsWith('audio/'))
    return { kind: 'audio', html: false, plainText: false, download: attachment };
  if (mime === 'text/plain' || mime === 'text/markdown') {
    return { kind: 'file', html: false, plainText: !attachment, download: attachment };
  }
  if (INLINE_TEXTUAL.test(mime)) {
    return { kind: 'file', html: false, plainText: false, download: attachment };
  }
  // octet-stream, zip, office documents, wasm, ...
  return { kind: 'file', html: false, plainText: false, download: true };
}

/**
 * Merge the rule verdict with the sniffed type. Rules win for known-domain handlers that
 * serve HTML (github, arxiv, wikipedia...). The wire wins for generic/extension guesses.
 */
export function reviseWithSniff(link: ResolvedLink, sniff: SniffResult): ResolvedLink {
  if (sniff.kind === 'unknown') return link;
  const ruleBased =
    link.handler !== 'generic' &&
    link.handler !== 'title-hint' &&
    link.handler !== 'show-hn' &&
    link.handler !== 'docs' &&
    link.handler !== 'app-host';
  const mimeSaysHtml = sniff.html;
  if (
    ruleBased &&
    link.kind !== 'file' &&
    link.kind !== 'pdf' &&
    link.kind !== 'image' &&
    link.kind !== 'video' &&
    link.kind !== 'audio'
  ) {
    return link; // github, arxiv, wikipedia, social...: the page is HTML by design
  }
  if (mimeSaysHtml) {
    if (link.kind === 'article' || link.kind === 'app') return link;
    // URL looked like a file (".pdf") but the server sent HTML (login wall, landing page).
    return { ...link, kind: 'article', handler: 'sniff:html', confidence: 0.6, details: undefined };
  }
  if (sniff.kind === link.kind) return { ...link, confidence: Math.max(link.confidence, 0.97) };
  return { url: link.url, kind: sniff.kind, handler: `sniff:${sniff.kind}`, confidence: 0.95 };
}
