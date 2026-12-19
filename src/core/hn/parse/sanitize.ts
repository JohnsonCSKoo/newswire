/**
 * DOM-free HTML sanitiser for HN comment/post/about markup.
 *
 * Runs anywhere (content script, service worker, offscreen, Node): it is a small
 * scanner, not a DOM walk. Output only ever contains the allowlisted tags below with
 * no attributes except a validated `href` and a fixed `rel` on `<a>`, and every other
 * character is escaped, so the result is safe to assign to innerHTML inside a Shadow DOM.
 *
 * Allowlist (docs/CONTRACTS.md): p, a, i, em, b, strong, pre, code, blockquote, br, ul, ol, li.
 * Links: href must be http:, https: or mailto: (after entity decoding and stripping control
 * characters); anything else drops the link and keeps its text.
 */

import type { SafeHtml } from '../../types';
import { decodeEntities } from './text';

const ALLOWED = new Set([
  'p',
  'a',
  'i',
  'em',
  'b',
  'strong',
  'pre',
  'code',
  'blockquote',
  'br',
  'ul',
  'ol',
  'li',
]);

/** Emitted as a bare marker and never tracked on the open-element stack (`<p>` is rarely closed on HN). */
const MARKERS = new Set(['p', 'br']);

/** Elements whose entire content is discarded (not just the tags). */
const DROP_CONTENT = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'noscript',
  'template',
  'textarea',
  'title',
  'svg',
  'math',
  'select',
  'option',
  'head',
  'frame',
  'frameset',
  'applet',
  'xmp',
  'plaintext',
  'noembed',
  'noframes',
  'button',
  'form',
  'canvas',
  'audio',
  'video',
]);

const MAX_STACK = 64;
const LINK_REL = 'noopener noreferrer nofollow';

const ENTITY_OK = /&(?!(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});)/g;

function escapeText(s: string): string {
  return s
    .split(String.fromCharCode(0))
    .join('')
    .replace(ENTITY_OK, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface RawTag {
  name: string;
  closing: boolean;
  /** Raw attribute text between the name and `>`. */
  attrs: string;
  selfClosing: boolean;
  /** Index just after the closing `>`. */
  end: number;
}

/** Read a tag starting at `input[lt] === '<'`. Returns null when it is not a well-formed tag. */
function readTag(input: string, lt: number): RawTag | null {
  let i = lt + 1;
  let closing = false;
  if (input[i] === '/') {
    closing = true;
    i++;
  }
  const nameStart = i;
  while (i < input.length && /[A-Za-z0-9:-]/.test(input[i]!)) i++;
  if (i === nameStart || !/[A-Za-z]/.test(input[nameStart]!)) return null;
  const name = input.slice(nameStart, i).toLowerCase();
  const attrStart = i;
  let quote: string | null = null;
  while (i < input.length) {
    const c = input[i]!;
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      const attrs = input.slice(attrStart, i);
      return { name, closing, attrs, selfClosing: /\/\s*$/.test(attrs), end: i + 1 };
    }
    i++;
  }
  return null;
}

// Characters URL parsers ignore or that hide a scheme: controls, whitespace, soft hyphen, zero-width.
const URL_JUNK = new RegExp(
  `[\x00-\x20\x7f-\x9f\xad${String.fromCharCode(0x200b)}-${String.fromCharCode(0x200f)}${String.fromCharCode(0x2028, 0x2029, 0x2060, 0xfeff)}]`,
  'g',
);

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function readHref(attrs: string): string | undefined {
  for (const m of attrs.matchAll(ATTR_RE)) {
    if (m[1]!.toLowerCase() === 'href') return m[2] ?? m[3] ?? m[4] ?? '';
  }
  return undefined;
}

/** Validate and clean a raw href attribute value. Returns undefined when it must be dropped. */
export function cleanHref(raw: string): string | undefined {
  // Decode first so `&#106;avascript:` cannot hide, then drop whitespace/control characters
  // the URL parser would ignore (`java\tscript:`) and zero-width/format characters.
  let h = decodeEntities(raw).replace(URL_JUNK, '');
  if (!h) return undefined;
  if (h.startsWith('//')) h = `https:${h}`;
  if (!/^(?:https?:\/\/|mailto:)/i.test(h)) return undefined;
  if (h.length > 4096) return undefined;
  return h;
}

/** Sanitise a fragment of HN-style HTML to the contract allowlist. Never throws. */
export function sanitizeHtml(input: string | null | undefined): SafeHtml {
  if (!input) return '';
  const src = String(input);
  let out = '';
  const stack: Array<{ name: string; emitted: boolean }> = [];
  let anchorOpen = false;
  let i = 0;
  const n = src.length;

  const closeTop = () => {
    const top = stack.pop()!;
    if (top.emitted) {
      out += `</${top.name}>`;
      if (top.name === 'a') anchorOpen = false;
    }
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt === -1) {
      out += escapeText(src.slice(i));
      break;
    }
    if (lt > i) out += escapeText(src.slice(i, lt));

    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    const next = src[lt + 1];
    if (next === '!' || next === '?') {
      const end = src.indexOf('>', lt + 2);
      i = end === -1 ? n : end + 1;
      continue;
    }

    const tag = readTag(src, lt);
    if (!tag) {
      out += '&lt;';
      i = lt + 1;
      continue;
    }
    i = tag.end;
    const { name } = tag;

    if (DROP_CONTENT.has(name)) {
      if (!tag.closing && !tag.selfClosing) {
        const re = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'i');
        const m = re.exec(src.slice(i));
        i = m ? i + m.index + m[0].length : n;
      }
      continue;
    }
    if (!ALLOWED.has(name)) continue; // unwrap: keep the text, drop the tag

    if (tag.closing) {
      if (MARKERS.has(name)) continue;
      let idx = -1;
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k]!.name === name) {
          idx = k;
          break;
        }
      }
      if (idx === -1) continue;
      while (stack.length > idx) closeTop();
      continue;
    }

    if (name === 'br') {
      out += '<br>';
      continue;
    }
    if (name === 'p') {
      out += '<p>';
      continue;
    }
    if (stack.length >= MAX_STACK) continue;

    if (name === 'a') {
      const href = anchorOpen ? undefined : cleanHref(readHref(tag.attrs) ?? '');
      if (href) {
        out += `<a href="${escapeAttr(href)}" rel="${LINK_REL}">`;
        stack.push({ name, emitted: true });
        anchorOpen = true;
      } else {
        stack.push({ name, emitted: false });
      }
      continue;
    }

    out += `<${name}>`;
    stack.push({ name, emitted: true });
  }

  while (stack.length) closeTop();
  return out;
}

/** Plain text of sanitised or raw HTML (entities decoded, tags removed, `<p>` -> blank line). */
export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<p\b[^>]*>/gi, '\n\n')
      .replace(/<[^>]*>/g, ''),
  ).trim();
}
