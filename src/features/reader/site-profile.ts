/**
 * Per-origin facts the reader learns: framing headers (probe, TTL), frame failures (demotion)
 * and user overrides. Stored as JSON in `storage.meta` under `reader:site:<origin>`.
 * Logic is pure (`*Pure` helpers) so the ladder tests do not need storage.
 */

import type { Clock, KeyValueStore } from '@core/adapters';
import type { PreflightResult } from '@core/types';
import type { FrameFailure } from './ladder';

export const SITE_KEY_PREFIX = 'reader:site:';
/** Framing headers rarely change; re-probe after a day. */
export const PROBE_TTL_MS = 24 * 3600_000;
/** Failed probes are cached briefly only, so a blip does not stick. */
export const PROBE_FAILURE_TTL_MS = 60_000;
/** Frame failures make us skip the frame for a week. */
export const FRAME_FAILURE_TTL_MS = 7 * 24 * 3600_000;
/** Failures needed before the frame is skipped automatically. */
export const FRAME_FAILURE_THRESHOLD = 2;

export type SiteOverride = 'reader' | 'frame' | 'newtab';

export interface SiteProfile {
  origin: string;
  embeddable: PreflightResult['embeddable'];
  frame?: PreflightResult['frame'];
  /** Origin the probe finally landed on, when it redirected elsewhere. */
  finalOrigin?: string;
  checkedAt: number;
  failures?: { count: number; lastAt: number; lastReason: FrameFailure };
  override?: { mode: SiteOverride; at: number };
}

export const siteKey = (origin: string): string => `${SITE_KEY_PREFIX}${origin}`;

export function isProbeFresh(p: SiteProfile | undefined, now: number): boolean {
  if (!p) return false;
  const ttl = p.embeddable === 'unknown' ? PROBE_FAILURE_TTL_MS : PROBE_TTL_MS;
  return now - p.checkedAt < ttl;
}

/** Frame failures that are recent enough, and numerous enough, to skip the frame. */
export function shouldAvoidFrame(p: SiteProfile | undefined, now: number): boolean {
  const f = p?.failures;
  if (!f) return false;
  return f.count >= FRAME_FAILURE_THRESHOLD && now - f.lastAt < FRAME_FAILURE_TTL_MS;
}

export function withFrameFailure(p: SiteProfile, reason: FrameFailure, now: number): SiteProfile {
  const prev = p.failures;
  const stale = !prev || now - prev.lastAt >= FRAME_FAILURE_TTL_MS;
  return {
    ...p,
    failures: { count: stale ? 1 : prev.count + 1, lastAt: now, lastReason: reason },
  };
}

export function withoutFrameFailures(p: SiteProfile): SiteProfile {
  const { failures: _failures, ...rest } = p;
  return rest;
}

export class SiteProfileStore {
  constructor(
    private readonly kv: KeyValueStore,
    private readonly clock: Clock,
  ) {}

  async get(origin: string): Promise<SiteProfile | undefined> {
    return this.kv.get<SiteProfile>(siteKey(origin));
  }

  async list(): Promise<SiteProfile[]> {
    const keys = await this.kv.keys(SITE_KEY_PREFIX);
    const all = await Promise.all(keys.map((k) => this.kv.get<SiteProfile>(k)));
    return all.filter((p): p is SiteProfile => !!p);
  }

  /** Record probe facts, keeping failures and overrides the user or ladder already set. */
  async putProbe(
    origin: string,
    facts: Pick<SiteProfile, 'embeddable' | 'frame' | 'finalOrigin'>,
  ): Promise<SiteProfile> {
    const prev = await this.get(origin);
    const next: SiteProfile = {
      ...(prev ?? {}),
      origin,
      embeddable: facts.embeddable,
      checkedAt: this.clock.now(),
    };
    if (facts.frame) next.frame = facts.frame;
    else delete next.frame;
    if (facts.finalOrigin && facts.finalOrigin !== origin) next.finalOrigin = facts.finalOrigin;
    else delete next.finalOrigin;
    await this.kv.set(siteKey(origin), next);
    return next;
  }

  async recordFrameFailure(origin: string, reason: FrameFailure): Promise<SiteProfile> {
    const prev = (await this.get(origin)) ?? {
      origin,
      embeddable: 'unknown' as const,
      checkedAt: 0,
    };
    const next = withFrameFailure(prev, reason, this.clock.now());
    await this.kv.set(siteKey(origin), next);
    return next;
  }

  async setOverride(origin: string, mode: SiteOverride | undefined): Promise<void> {
    const prev = (await this.get(origin)) ?? {
      origin,
      embeddable: 'unknown' as const,
      checkedAt: 0,
    };
    const next: SiteProfile = { ...prev };
    if (mode) next.override = { mode, at: this.clock.now() };
    else delete next.override;
    await this.kv.set(siteKey(origin), next);
  }

  async clearFailures(origin: string): Promise<void> {
    const prev = await this.get(origin);
    if (prev) await this.kv.set(siteKey(origin), withoutFrameFailures(prev));
  }

  async forget(origin: string): Promise<void> {
    await this.kv.delete(siteKey(origin));
  }
}
