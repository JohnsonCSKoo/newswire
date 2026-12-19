/** Small DOM helpers. Only touches the `Element`/`Document` objects passed in. */

import type { ParseWarning } from '../../types';
import { HN_ORIGIN, collapseWs } from './text';

export function $(root: ParentNode, selector: string): Element | null {
  return root.querySelector(selector);
}

export function $$(root: ParentNode, selector: string): Element[] {
  return Array.from(root.querySelectorAll(selector));
}

export function textOf(el: Element | null | undefined): string {
  return collapseWs(el?.textContent);
}

/** Text of the element's own text nodes only (children's text excluded). */
export function ownText(el: Element | null | undefined): string {
  if (!el) return '';
  let out = '';
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === 3) out += n.nodeValue ?? '';
  }
  return collapseWs(out);
}

export function numericId(value: string | null | undefined): number | undefined {
  if (!value || !/^\d{1,12}$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Query-string parameter of a (possibly relative) HN href. */
export function hrefParam(href: string | null | undefined, name: string): string | null {
  if (!href) return null;
  try {
    return new URL(href, HN_ORIGIN).searchParams.get(name);
  } catch {
    return null;
  }
}

/** `item?id=N`, `https://news.ycombinator.com/item?id=N#M` or `#M` -> the item id the link targets. */
export function itemIdFromHref(href: string | null | undefined): number | undefined {
  if (!href) return undefined;
  if (href.startsWith('#')) return numericId(href.slice(1));
  try {
    const u = new URL(href, HN_ORIGIN);
    if (u.pathname === '/item') return numericId(u.searchParams.get('id'));
  } catch {
    /* fall through */
  }
  return undefined;
}

/** Dedupes warnings by code and counts repeats ("12 occurrences"), keeping the first detail. */
export class Warnings {
  private map = new Map<string, { message: string; detail?: string; count: number }>();

  add(code: string, message: string, detail?: string): void {
    const cur = this.map.get(code);
    if (cur) cur.count++;
    else this.map.set(code, { message, detail, count: 1 });
  }

  get size(): number {
    return this.map.size;
  }

  toArray(): ParseWarning[] {
    return Array.from(this.map, ([code, w]) => {
      const out: ParseWarning = {
        code,
        message: w.count > 1 ? `${w.message} (${w.count} occurrences)` : w.message,
      };
      if (w.detail !== undefined) out.detail = w.detail;
      return out;
    });
  }
}

export interface ParseCtx {
  loggedIn: boolean;
  warnings: Warnings;
  nowMs: number;
}
