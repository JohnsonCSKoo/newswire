/**
 * Pure analysis of framing headers (X-Frame-Options, CSP frame-ancestors) for one embedder.
 * Chrome semantics: when any CSP policy has `frame-ancestors`, X-Frame-Options is ignored;
 * an unknown XFO value (ALLOW-FROM) is ignored; conflicting duplicate XFO values mean DENY.
 */

import { HN_ORIGIN } from './urls';

export type FramingBlocker = 'x-frame-options' | 'frame-ancestors';

export interface FramingAnalysis {
  blocked: boolean;
  blockedBy: FramingBlocker[];
  /** Raw XFO value, if the header was sent. */
  xFrameOptions?: string;
  /** Joined `frame-ancestors` source lists of every policy that has one. */
  frameAncestors?: string;
  /** The raw CSP header, only when it carries frame-ancestors (needed to rewrite it). */
  csp?: string;
}

interface Policy {
  directives: Map<string, string[]>;
}

/** Splits a (possibly comma-joined) CSP header into policies and directives. */
export function parseCsp(header: string): Policy[] {
  const policies: Policy[] = [];
  for (const rawPolicy of header.split(',')) {
    const directives = new Map<string, string[]>();
    for (const raw of rawPolicy.split(';')) {
      const parts = raw.trim().split(/\s+/).filter(Boolean);
      const name = parts.shift()?.toLowerCase();
      if (name && !directives.has(name)) directives.set(name, parts);
    }
    if (directives.size > 0) policies.push({ directives });
  }
  return policies;
}

function defaultPort(protocol: string): string {
  return protocol === 'https:' || protocol === 'wss:'
    ? '443'
    : protocol === 'http:' || protocol === 'ws:'
      ? '80'
      : '';
}

/** Does one frame-ancestors source expression match `embedder`, framing a doc at `target`? */
export function ancestorSourceMatches(source: string, embedder: URL, target: URL): boolean {
  const s = source.trim();
  const lower = s.toLowerCase();
  if (lower === "'none'") return false;
  if (lower === "'self'") return embedder.origin === target.origin;
  if (s === '*') return ['http:', 'https:', 'ws:', 'wss:', 'ftp:'].includes(embedder.protocol);
  const scheme = /^([a-z][a-z0-9+.-]*):$/.exec(lower);
  if (scheme?.[1]) {
    const p = `${scheme[1]}:`;
    if (p === embedder.protocol) return true;
    return p === 'http:' && embedder.protocol === 'https:';
  }
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:*]+|\*)(?::(\d+|\*))?(\/.*)?$/i.exec(s);
  if (!m) return false;
  const [, sch, wildSub, hostRaw, port] = m;
  if (hostRaw === '*' && !wildSub) {
    // "*" host with explicit scheme, e.g. "https://*"
    if (sch && `${sch.toLowerCase()}:` !== embedder.protocol) return false;
    return true;
  }
  const host = (hostRaw ?? '').toLowerCase();
  const eh = embedder.hostname.toLowerCase();
  const hostOk = wildSub ? eh.endsWith(`.${host}`) : eh === host;
  if (!hostOk) return false;
  if (sch) {
    const sp = `${sch.toLowerCase()}:`;
    if (sp !== embedder.protocol && !(sp === 'http:' && embedder.protocol === 'https:'))
      return false;
  } else if (
    embedder.protocol !== target.protocol &&
    !(target.protocol === 'http:' && embedder.protocol === 'https:')
  ) {
    return false;
  }
  if (port && port !== '*') {
    const ep = embedder.port || defaultPort(embedder.protocol);
    if (ep !== port) return false;
  } else if (!port && embedder.port && embedder.port !== defaultPort(embedder.protocol)) {
    return false;
  }
  return true;
}

function xfoTokens(value: string): string[] {
  return value
    .split(',')
    .map((t) =>
      t
        .trim()
        .replace(/^["']|["']$/g, '')
        .toLowerCase(),
    )
    .filter(Boolean);
}

export function analyzeFraming(
  headers: Record<string, string>,
  targetUrl: string,
  embedderOrigin: string = HN_ORIGIN,
): FramingAnalysis {
  const out: FramingAnalysis = { blocked: false, blockedBy: [] };
  let target: URL;
  let embedder: URL;
  try {
    target = new URL(targetUrl);
    embedder = new URL(embedderOrigin);
  } catch {
    return out;
  }

  const xfo = headers['x-frame-options'];
  if (xfo !== undefined) out.xFrameOptions = xfo;
  const csp = headers['content-security-policy'];
  const policies = csp ? parseCsp(csp) : [];
  const withAncestors = policies.filter((p) => p.directives.has('frame-ancestors'));

  if (withAncestors.length > 0) {
    out.frameAncestors = withAncestors
      .map((p) => (p.directives.get('frame-ancestors') ?? []).join(' '))
      .join(', ');
    out.csp = csp;
    // Every policy must allow the embedder (enforced policies intersect).
    const allowed = withAncestors.every((p) => {
      const sources = p.directives.get('frame-ancestors') ?? [];
      return sources.some((src) => ancestorSourceMatches(src, embedder, target));
    });
    if (!allowed) {
      out.blocked = true;
      out.blockedBy.push('frame-ancestors');
    }
    return out; // CSP wins; XFO is ignored by the browser when frame-ancestors exists.
  }

  if (xfo !== undefined) {
    const tokens = xfoTokens(xfo);
    const distinct = new Set(tokens);
    let blocked = false;
    if (distinct.size > 1)
      blocked = true; // conflicting values
    else if (distinct.has('deny')) blocked = true;
    else if (distinct.has('sameorigin')) blocked = embedder.origin !== target.origin;
    if (blocked) {
      out.blocked = true;
      out.blockedBy.push('x-frame-options');
    }
  }
  return out;
}

/** Removes the `frame-ancestors` directive from every policy; drops policies left empty. */
export function stripFrameAncestors(csp: string): string {
  const kept: string[] = [];
  for (const rawPolicy of csp.split(',')) {
    const dirs = rawPolicy
      .split(';')
      .map((d) => d.trim())
      .filter((d) => d && d.split(/\s+/)[0]?.toLowerCase() !== 'frame-ancestors');
    if (dirs.length > 0) kept.push(dirs.join('; '));
  }
  return kept.join(', ');
}

/** A nonce or hash source ties the policy to one specific response body. */
export function cspHasNonceOrHash(csp: string): boolean {
  return /'(nonce|sha256|sha384|sha512)-/i.test(csp);
}
