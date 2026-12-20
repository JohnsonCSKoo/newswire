import type { SummaryStore } from '@core/adapters';
import type { AiProviderId, Summary, SummaryKind, SummaryTargetKind } from '@core/types';

export interface SummaryCacheKeyParts {
  targetKind: SummaryTargetKind;
  targetId: string;
  kind: SummaryKind;
  provider: AiProviderId;
  model: string;
  promptVersion: string;
  contentHash: string;
  mode?: 'quick' | 'full';
  optionsHash?: string;
}

function sanitizeKeySegment(value: string): string {
  return value.trim().replaceAll(':', '_');
}

/**
 * Deterministic cache key matching `Summary.key` contract:
 * `${targetKind}:${targetId}:${kind}:${provider}:${model}:${promptVersion}:${contentHash}`
 * with optional `:${mode}` and `:${optionsHash}` suffixes when output settings vary.
 */
export function buildSummaryCacheKey(parts: SummaryCacheKeyParts): string {
  const segments = [
    parts.targetKind,
    sanitizeKeySegment(parts.targetId),
    parts.kind,
    parts.provider,
    sanitizeKeySegment(parts.model),
    sanitizeKeySegment(parts.promptVersion),
    sanitizeKeySegment(parts.contentHash),
  ];
  if (parts.mode) {
    segments.push(parts.mode);
  }
  if (parts.optionsHash) {
    segments.push(sanitizeKeySegment(parts.optionsHash));
  }
  return segments.join(':');
}

/**
 * Deterministic hex hash for summary content.
 * Uses Web Crypto SHA-256 when available, with a pure-JS FNV-1a 64-bit fallback.
 */
export async function hashSummaryContent(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await subtle.digest('SHA-256', bytes);
    const view = new Uint8Array(digest);
    let hex = '';
    for (const byte of view) {
      hex += byte.toString(16).padStart(2, '0');
    }
    return hex;
  }

  // Pure deterministic fallback when crypto.subtle is unavailable.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function getCachedSummaryByKey(
  store: SummaryStore,
  key: string,
): Promise<Summary | undefined> {
  return store.get(key);
}

export async function saveCachedSummary(store: SummaryStore, summary: Summary): Promise<void> {
  await store.put(summary);
}

/**
 * Find the best cached summary for a target and summary kind.
 * Prefers entries matching the active provider/model/promptVersion, then falls back to the newest.
 */
export async function findCachedSummaryForTarget(
  store: SummaryStore,
  query: {
    targetKind: SummaryTargetKind;
    targetId: string;
    kind: SummaryKind;
    provider?: AiProviderId;
    model?: string;
    promptVersion?: string;
  },
): Promise<Summary | undefined> {
  const entries = await store.listForTarget(query.targetKind, query.targetId);
  const matchingKind = entries.filter((s) => s.kind === query.kind);
  if (matchingKind.length === 0) return undefined;

  const exactConfig = matchingKind.filter(
    (s) =>
      (!query.provider || s.provider === query.provider) &&
      (!query.model || s.model === query.model) &&
      (!query.promptVersion || s.promptVersion === query.promptVersion),
  );
  const pool = exactConfig.length > 0 ? exactConfig : matchingKind;
  pool.sort((a, b) => b.createdAt - a.createdAt);
  return pool[0];
}
