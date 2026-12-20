/**
 * Same-origin Hacker News action executor.
 *
 * Security invariants:
 *  - NEVER fabricates HN URLs, auth tokens, or HMAC fields.
 *  - Only executes opaque hrefs (`ItemActions`) and opaque forms (`ReplyForm`)
 *    parsed directly from the live HN DOM or from a page one of those hrefs leads to.
 *  - Enforces same-origin requests with `credentials: 'include'` and
 *    `redirect: 'manual'` so cookies are sent only to HN itself.
 */

import { parseReplyForm } from '@core/hn/parse';
import type { OpaqueAction, ReplyForm } from '@core/types';

export interface HnActionResult {
  ok: boolean;
  status: number;
  redirected: boolean;
  error?: string;
}

export interface HnActionOptions {
  /** Base origin for resolving relative HN hrefs. Defaults to `window.location.origin`. */
  origin?: string;
  /** Injectable fetch implementation for tests. Defaults to `globalThis.fetch`. */
  fetchFn?: typeof fetch;
}

const DEFAULT_HN_ORIGIN = 'https://news.ycombinator.com';

function resolveBaseOrigin(opts?: HnActionOptions): string {
  if (opts?.origin) return opts.origin;
  if (
    typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.origin !== 'null'
  ) {
    return window.location.origin;
  }
  return DEFAULT_HN_ORIGIN;
}

function resolveSameOriginUrl(href: OpaqueAction, baseOrigin: string): URL | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, `${baseOrigin}/`);
    if (resolved.origin !== baseOrigin) return null;
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved;
  } catch {
    return null;
  }
}

/**
 * HN redirects back to the page once an action is done, which `redirect: 'manual'` reports as an
 * opaque redirect. A 200 is HN explaining why it refused: logged out, posting too fast, expired link.
 */
function isSuccessfulHnResponse(res: Response): boolean {
  return res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
}

function refusalMessage(res: Response): string {
  return res.ok
    ? 'Hacker News did not accept this. You may be logged out or posting too fast.'
    : `Hacker News returned an error (${res.status}).`;
}

/**
 * Executes an opaque HN action link (upvote, unvote, fave, hide, flag) using
 * the user's existing same-origin HN session cookies.
 */
export async function executeActionHref(
  href: OpaqueAction,
  opts?: HnActionOptions,
): Promise<HnActionResult> {
  const baseOrigin = resolveBaseOrigin(opts);
  const url = resolveSameOriginUrl(href, baseOrigin);
  if (!url) {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: 'Invalid or cross-origin HN action URL.',
    };
  }

  const fetchImpl = opts?.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: 'Fetch API is unavailable in this environment.',
    };
  }

  try {
    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      credentials: 'include',
      redirect: 'manual',
    });
    const redirected = res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
    const ok = isSuccessfulHnResponse(res);
    return {
      ok,
      status: res.status,
      redirected,
      ...(ok ? {} : { error: refusalMessage(res) }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: err instanceof Error ? err.message : 'Network error executing HN action.',
    };
  }
}

export type ReplyFormResult =
  { ok: true; form: ReplyForm } | { ok: false; error: string; loginUrl?: string };

/**
 * Loads the reply form behind a comment's reply link. HN only puts a link in the comment; the
 * form and its one-time fields live on the page it leads to, or a login page when signed out.
 */
export async function loadReplyForm(
  href: OpaqueAction,
  opts?: HnActionOptions,
): Promise<ReplyFormResult> {
  const url = resolveSameOriginUrl(href, resolveBaseOrigin(opts));
  if (!url) return { ok: false, error: 'Invalid or cross-origin HN reply link.' };
  const fetchImpl = opts?.fetchFn ?? globalThis.fetch;
  try {
    const res = await fetchImpl(url.toString(), { credentials: 'include', redirect: 'manual' });
    if (!res.ok) return { ok: false, error: refusalMessage(res) };
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const form = parseReplyForm(doc);
    if (form) return { ok: true, form };
    if (doc.querySelector('input[name="acct"]')) {
      return { ok: false, error: 'Log in to Hacker News to reply.', loginUrl: url.toString() };
    }
    return { ok: false, error: 'Hacker News does not allow replies to this comment.' };
  } catch {
    return { ok: false, error: 'Could not reach Hacker News.' };
  }
}

/**
 * Submits an opaque HN reply form (`ReplyForm`) with all original hidden fields
 * preserved verbatim plus the user's reply text.
 */
export async function submitReplyForm(
  form: ReplyForm,
  text: string,
  opts?: HnActionOptions,
): Promise<HnActionResult> {
  const trimmedText = text.trim();
  if (!trimmedText) {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: 'Reply text cannot be empty.',
    };
  }

  const baseOrigin = resolveBaseOrigin(opts);
  const url = resolveSameOriginUrl(form.action, baseOrigin);
  if (!url) {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: 'Invalid or cross-origin HN form action.',
    };
  }

  const fetchImpl = opts?.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: 'Fetch API is unavailable in this environment.',
    };
  }

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(form.hidden)) {
    params.append(key, value);
  }
  params.set(form.textField || 'text', text);

  try {
    const res = await fetchImpl(url.toString(), {
      method: 'POST',
      credentials: 'include',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: params.toString(),
    });
    const redirected = res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400);
    const ok = isSuccessfulHnResponse(res);
    return {
      ok,
      status: res.status,
      redirected,
      ...(ok ? {} : { error: refusalMessage(res) }),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      redirected: false,
      error: err instanceof Error ? err.message : 'Network error submitting reply.',
    };
  }
}
