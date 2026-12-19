/** Shared error/warning objects for the settings engine. Plain data, JSON safe. */

export type IssueCode =
  | 'invalid-value'
  | 'unknown-field'
  | 'not-presettable'
  | 'invalid-format'
  | 'unsupported-version'
  | 'too-large'
  | 'too-many'
  | 'unsafe-css'
  | 'unsafe-token'
  | 'contrast'
  | 'key-conflict'
  | 'key-reserved'
  | 'read-only'
  | 'quota'
  | 'not-found'
  | 'builtin-immutable'
  | 'corrupt';

export interface SettingsIssue {
  code: IssueCode;
  /** Dotted path (`layout.feedStyle`, `preset.tokens.light.--nw-text`, ...). */
  path: string;
  /** English developer message; the UI maps `code` to its own copy. */
  message: string;
  detail?: unknown;
}

export type Result<T> =
  | { ok: true; value: T; warnings: SettingsIssue[] }
  | { ok: false; errors: SettingsIssue[]; warnings: SettingsIssue[] };

export function ok<T>(value: T, warnings: SettingsIssue[] = []): Result<T> {
  return { ok: true, value, warnings };
}

export function fail<T = never>(
  errors: SettingsIssue[],
  warnings: SettingsIssue[] = [],
): Result<T> {
  return { ok: false, errors, warnings };
}

export function issue(
  code: IssueCode,
  path: string,
  message: string,
  detail?: unknown,
): SettingsIssue {
  return detail === undefined ? { code, path, message } : { code, path, message, detail };
}

/** Own-property check that is safe for prototype-polluted input. */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Stable JSON: object keys sorted, so equal values give equal strings. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
}

/** FNV-1a 32-bit, hex. Used for change detection, not security. */
export function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function deepClone<T>(v: T): T {
  return structuredClone(v);
}
