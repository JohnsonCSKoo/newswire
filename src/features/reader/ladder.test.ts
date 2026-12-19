import { describe, expect, it } from 'vitest';
import type { PreflightResult } from '@core/types';
import { buildFrameUnlockRule, planReadingLadder } from './ladder';
import { FRAME_FAILURE_TTL_MS, withFrameFailure, type SiteProfile } from './site-profile';

const FULL_CAPS = {
  nativeSplit: true,
  sidePanel: true,
  headerRewrite: true,
};

describe('ladder / planReadingLadder', () => {
  it('orders canonical fallbacks: reader -> live-frame -> native-split -> side-panel -> new-tab', () => {
    const preflight: PreflightResult = {
      url: 'https://blog.example.com/2026/01/great-post',
      finalUrl: 'https://blog.example.com/2026/01/great-post',
      status: 200,
      isDownload: false,
      embeddable: 'yes',
      checkedAt: 1000,
    };

    const plan = planReadingLadder({
      url: preflight.url,
      capabilities: FULL_CAPS,
      settings: {
        allowLiveFrames: true,
        frameOptInDomains: ['example.com'],
      },
      preflight,
      now: 2000,
    });

    expect(plan.steps.map((s) => s.kind)).toEqual([
      'reader',
      'live-frame',
      'native-split',
      'side-panel',
      'new-tab',
    ]);
    expect(plan.primary.kind).toBe('reader');
    expect(plan.steps[1]?.needsHeaderRelax).toBe(false);
  });

  it('skips live-frame when opt-in is disabled or domain is not opted in', () => {
    const disabled = planReadingLadder({
      url: 'https://blog.example.com/post',
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: false },
    });
    expect(disabled.steps.map((s) => s.kind)).toEqual([
      'reader',
      'native-split',
      'side-panel',
      'new-tab',
    ]);
    expect(disabled.skipped).toContainEqual({
      kind: 'live-frame',
      reason: 'live-frames-disabled',
    });

    const notOptedIn = planReadingLadder({
      url: 'https://other.org/post',
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: true, frameOptInDomains: ['example.com'] },
    });
    expect(notOptedIn.steps.map((s) => s.kind)).not.toContain('live-frame');
    expect(notOptedIn.skipped).toContainEqual({
      kind: 'live-frame',
      reason: 'domain-not-opted-in',
    });
  });

  it('demotes live-frame when blocked by XFO/CSP unless header relaxation is allowed', () => {
    const blockedPreflight: PreflightResult = {
      url: 'https://news.example.com/story',
      finalUrl: 'https://news.example.com/story',
      status: 200,
      isDownload: false,
      embeddable: 'needs-strip',
      checkedAt: 1000,
      frame: {
        blockedBy: ['x-frame-options'],
        xFrameOptions: 'DENY',
      },
    };

    const withoutRelax = planReadingLadder({
      url: blockedPreflight.url,
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: true, allowHeaderRelax: false },
      preflight: blockedPreflight,
    });
    expect(withoutRelax.steps.map((s) => s.kind)).not.toContain('live-frame');
    expect(withoutRelax.skipped).toContainEqual({
      kind: 'live-frame',
      reason: 'blocked-by-framing-headers',
    });

    const withRelax = planReadingLadder({
      url: blockedPreflight.url,
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: true, allowHeaderRelax: true },
      preflight: blockedPreflight,
    });
    const frameStep = withRelax.steps.find((s) => s.kind === 'live-frame');
    expect(frameStep).toBeDefined();
    expect(frameStep?.needsHeaderRelax).toBe(true);
  });

  it('demotes live-frame after repeated stalls and recovers after TTL expires', () => {
    let profile: SiteProfile = {
      origin: 'https://flaky.example.com',
      embeddable: 'yes',
      checkedAt: 1000,
    };
    profile = withFrameFailure(profile, 'stall', 10_000);
    profile = withFrameFailure(profile, 'stall', 20_000);

    const demoted = planReadingLadder({
      url: 'https://flaky.example.com/article',
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: true },
      siteProfile: profile,
      now: 25_000,
    });
    expect(demoted.steps.map((s) => s.kind)).not.toContain('live-frame');
    expect(demoted.skipped).toContainEqual({
      kind: 'live-frame',
      reason: 'stall-demoted',
    });

    const recovered = planReadingLadder({
      url: 'https://flaky.example.com/article',
      capabilities: FULL_CAPS,
      settings: { allowLiveFrames: true },
      siteProfile: profile,
      now: 20_000 + FRAME_FAILURE_TTL_MS + 1,
    });
    expect(recovered.steps.map((s) => s.kind)).toContain('live-frame');
  });

  it('respects non-article handlers (YouTube, PDF, image, GitHub, arXiv, Twitter)', () => {
    const yt = planReadingLadder({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      capabilities: { nativeSplitTab: true, sidePanel: false },
    });
    expect(yt.primary).toMatchObject({ kind: 'embed', handler: 'youtube' });
    expect(yt.steps.map((s) => s.kind)).toEqual(['embed', 'native-split', 'new-tab']);

    const pdf = planReadingLadder({
      url: 'https://example.org/paper.pdf',
      capabilities: FULL_CAPS,
    });
    expect(pdf.primary).toMatchObject({ kind: 'embed', handler: 'pdf' });

    const img = planReadingLadder({
      url: 'https://example.org/photo.png',
      capabilities: FULL_CAPS,
    });
    expect(img.primary).toMatchObject({ kind: 'embed', handler: 'image' });

    const gh = planReadingLadder({
      url: 'https://github.com/org/project',
      capabilities: FULL_CAPS,
    });
    expect(gh.primary).toMatchObject({ kind: 'reader', handler: 'github' });

    const arxiv = planReadingLadder({
      url: 'https://arxiv.org/abs/2303.08774',
      capabilities: FULL_CAPS,
    });
    expect(arxiv.primary).toMatchObject({ kind: 'reader', handler: 'arxiv' });

    const tweet = planReadingLadder({
      url: 'https://x.com/user/status/1234567890',
      capabilities: FULL_CAPS,
    });
    expect(tweet.primary.kind).toBe('native-split');
    expect(tweet.skipped).toContainEqual({ kind: 'reader', reason: 'non-article:social' });
  });

  it('skips reader when prior extraction hit paywall or js-rendered', () => {
    const plan = planReadingLadder({
      url: 'https://nytimes.com/2026/01/01/tech/story.html',
      capabilities: FULL_CAPS,
      articleStatus: 'paywall',
    });
    expect(plan.primary.kind).toBe('native-split');
    expect(plan.skipped).toContainEqual({ kind: 'reader', reason: 'article-paywall' });
  });

  it('builds a DNR frame-unlock HeaderRule stripping XFO and CSP frame-ancestors', () => {
    const rule = buildFrameUnlockRule('example.com', {
      id: 42,
      tabIds: [7],
      ttlMs: 60_000,
      csp: "default-src 'self'; frame-ancestors 'none'; img-src https:",
    });
    expect(rule.id).toBe(42);
    expect(rule.requestDomains).toEqual(['example.com']);
    expect(rule.removeHeaders).toEqual(['x-frame-options']);
    expect(rule.setHeaders?.['content-security-policy']).toBe("default-src 'self'; img-src https:");
    expect(rule.tabIds).toEqual([7]);
    expect(rule.ttlMs).toBe(60_000);
  });
});
