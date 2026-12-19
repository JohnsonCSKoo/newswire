/**
 * Reading ladder: decides the ordered fallback sequence for opening a link:
 *   reader (or specialized embed) -> live-frame (opt-in, header-probed) ->
 *   native-split -> side-panel -> new-tab
 *
 * Pure function of link classification, platform capabilities, reading settings,
 * preflight headers, and learned site profiles (including stall demotion).
 */

import type { HeaderRule, PlatformCapabilities } from '@core/adapters';
import type { ResolvedLink } from '@core/services';
import type { ArticleStatus, PreflightResult, ReadingSettings } from '@core/types';
import { cspHasNonceOrHash, stripFrameAncestors } from './framing';
import { resolveLink } from './links';
import { shouldAvoidFrame, type SiteProfile } from './site-profile';
import { HN_HOST, hostMatchesDomain, hostOf } from './urls';

/** Reasons a live-frame attempt can fail and trigger demotion in SiteProfileStore. */
export type FrameFailure =
  'stall' | 'xfo-blocked' | 'csp-blocked' | 'network-error' | 'mixed-content' | 'blank' | 'other';

export type LadderStepKind =
  'reader' | 'embed' | 'live-frame' | 'native-split' | 'side-panel' | 'new-tab';

export interface LadderStep {
  kind: LadderStepKind;
  /** Short machine-readable reason why this step is included. */
  reason: string;
  /** Handler id for `reader` or `embed` steps (youtube, vimeo, pdf, github, arxiv, ...). */
  handler?: string;
  /** For `live-frame`: true when DNR header stripping must be armed before loading. */
  needsHeaderRelax?: boolean;
}

export interface LadderSkippedStep {
  kind: LadderStepKind;
  reason: string;
}

export interface LadderCapabilities extends Partial<PlatformCapabilities> {
  /** Alias for `PlatformCapabilities.nativeSplit`. */
  nativeSplitTab?: boolean;
}

export type LadderSettings = Partial<
  Pick<
    ReadingSettings,
    'allowLiveFrames' | 'frameOptInDomains' | 'allowHeaderRelax' | 'defaultArticleView' | 'openMode'
  >
>;

export interface LadderInput {
  url: string;
  title?: string;
  /** Pre-resolved link; if omitted, `resolveLink(url, title)` is called. */
  link?: ResolvedLink;
  capabilities?: LadderCapabilities;
  settings?: LadderSettings;
  preflight?: PreflightResult;
  siteProfile?: SiteProfile;
  /** Current epoch ms (from `Clock.now()`), used for site-profile demotion TTLs. */
  now?: number;
  /** Outcome of a prior extraction attempt, if any. */
  articleStatus?: ArticleStatus;
}

export interface LadderPlan {
  url: string;
  link: ResolvedLink;
  /** Ordered viable modes; `steps[0]` is the primary recommendation. */
  steps: LadderStep[];
  /** Modes considered and omitted, with reasons. */
  skipped: LadderSkippedStep[];
  /** Convenience alias for `steps[0]`. */
  primary: LadderStep;
}

const UNREADABLE_STATUSES = new Set<ArticleStatus>([
  'paywall',
  'blocked',
  'pdf',
  'nontext',
  'js-rendered',
  'error',
]);

function isDomainOptedIn(
  url: string,
  settings: LadderSettings | undefined,
  siteProfile: SiteProfile | undefined,
): boolean {
  if (siteProfile?.override?.mode === 'frame') return true;
  const domains = settings?.frameOptInDomains;
  // When caller does not pass an explicit domain list, treat allowLiveFrames=true as opted in.
  if (domains === undefined) return true;
  if (domains.length === 0) return false;
  const host = hostOf(url);
  if (!host) return false;
  return domains.some((d) => hostMatchesDomain(host, d));
}

function evaluateLiveFrame(
  input: LadderInput,
  link: ResolvedLink,
): { step?: LadderStep; skipped?: LadderSkippedStep } {
  const { settings, capabilities, preflight, siteProfile } = input;
  const now = input.now ?? 0;

  if (
    link.kind === 'text-post' ||
    link.handler === 'invalid' ||
    link.handler === 'unsupported-scheme'
  ) {
    return { skipped: { kind: 'live-frame', reason: 'non-frameable-link' } };
  }

  if (!settings?.allowLiveFrames) {
    return { skipped: { kind: 'live-frame', reason: 'live-frames-disabled' } };
  }

  if (!isDomainOptedIn(input.url, settings, siteProfile)) {
    return { skipped: { kind: 'live-frame', reason: 'domain-not-opted-in' } };
  }

  if (shouldAvoidFrame(siteProfile, now)) {
    const reason =
      siteProfile?.failures?.lastReason === 'stall' ? 'stall-demoted' : 'demoted-after-failures';
    return { skipped: { kind: 'live-frame', reason } };
  }

  const embeddable = preflight?.embeddable ?? siteProfile?.embeddable ?? 'unknown';
  const frame = preflight?.frame ?? siteProfile?.frame;

  if (embeddable === 'no') {
    return { skipped: { kind: 'live-frame', reason: 'not-embeddable' } };
  }

  if (embeddable === 'needs-strip') {
    const canRewrite = Boolean(settings.allowHeaderRelax && capabilities?.headerRewrite);
    if (!canRewrite) {
      return { skipped: { kind: 'live-frame', reason: 'blocked-by-framing-headers' } };
    }
    if (frame?.blockedBy.includes('frame-ancestors') && frame.csp && cspHasNonceOrHash(frame.csp)) {
      return { skipped: { kind: 'live-frame', reason: 'csp-has-nonce-or-hash' } };
    }
    return {
      step: {
        kind: 'live-frame',
        reason: 'live-frame-header-relaxed',
        needsHeaderRelax: true,
      },
    };
  }

  return {
    step: {
      kind: 'live-frame',
      reason: embeddable === 'yes' ? 'live-frame-embeddable' : 'live-frame-unprobed',
      needsHeaderRelax: false,
    },
  };
}

function evaluatePrimaryContentStep(
  link: ResolvedLink,
  articleStatus: ArticleStatus | undefined,
): { step?: LadderStep; skipped?: LadderSkippedStep } {
  if (articleStatus && UNREADABLE_STATUSES.has(articleStatus)) {
    return { skipped: { kind: 'reader', reason: `article-${articleStatus}` } };
  }

  switch (link.kind) {
    case 'article':
      return { step: { kind: 'reader', reason: 'article-reader', handler: link.handler } };
    case 'text-post':
      return { step: { kind: 'reader', reason: 'text-post', handler: link.handler } };
    case 'repo':
      return { step: { kind: 'reader', reason: 'repo-reader', handler: link.handler } };
    case 'paper':
      return { step: { kind: 'reader', reason: 'paper-reader', handler: link.handler } };
    case 'pdf':
      return { step: { kind: 'embed', reason: 'pdf-viewer', handler: link.handler } };
    case 'image':
      return { step: { kind: 'embed', reason: 'image-viewer', handler: link.handler } };
    case 'video':
      if (link.details?.embedUrl || link.details?.mediaUrl) {
        return { step: { kind: 'embed', reason: 'video-embed', handler: link.handler } };
      }
      return { skipped: { kind: 'reader', reason: 'non-article:video' } };
    case 'audio':
      if (link.details?.mediaUrl) {
        return { step: { kind: 'embed', reason: 'audio-player', handler: link.handler } };
      }
      return { skipped: { kind: 'reader', reason: 'non-article:audio' } };
    case 'social':
      return { skipped: { kind: 'reader', reason: 'non-article:social' } };
    case 'app':
    case 'file':
    case 'unknown':
      return { skipped: { kind: 'reader', reason: `non-article:${link.kind}` } };
  }
}

/**
 * Computes the ordered reading ladder for a URL.
 */
export function planReadingLadder(input: LadderInput): LadderPlan {
  const link = input.link ?? resolveLink(input.url, input.title);
  const steps: LadderStep[] = [];
  const skipped: LadderSkippedStep[] = [];

  const primaryContent = evaluatePrimaryContentStep(link, input.articleStatus);
  if (primaryContent.step) steps.push(primaryContent.step);
  if (primaryContent.skipped) skipped.push(primaryContent.skipped);

  const liveFrame = evaluateLiveFrame(input, link);
  if (liveFrame.step) steps.push(liveFrame.step);
  if (liveFrame.skipped) skipped.push(liveFrame.skipped);

  const hasNativeSplit = Boolean(
    input.capabilities?.nativeSplit || input.capabilities?.nativeSplitTab,
  );
  if (hasNativeSplit) {
    steps.push({ kind: 'native-split', reason: 'native-split-available' });
  } else {
    skipped.push({ kind: 'native-split', reason: 'unsupported:native-split' });
  }

  if (input.capabilities?.sidePanel) {
    steps.push({ kind: 'side-panel', reason: 'side-panel-available' });
  } else {
    skipped.push({ kind: 'side-panel', reason: 'unsupported:side-panel' });
  }

  const newTabStep: LadderStep = { kind: 'new-tab', reason: 'fallback' };
  steps.push(newTabStep);

  // Apply explicit per-site user override when viable.
  const override = input.siteProfile?.override?.mode;
  if (override === 'newtab') {
    const idx = steps.findIndex((s) => s.kind === 'new-tab');
    if (idx > 0) {
      const [item] = steps.splice(idx, 1);
      if (item) steps.unshift({ ...item, reason: 'site-override:newtab' });
    }
  } else if (override === 'frame') {
    const idx = steps.findIndex((s) => s.kind === 'live-frame');
    if (idx > 0) {
      const [item] = steps.splice(idx, 1);
      if (item) steps.unshift({ ...item, reason: 'site-override:frame' });
    }
  } else if (override === 'reader') {
    const idx = steps.findIndex((s) => s.kind === 'reader');
    if (idx > 0) {
      const [item] = steps.splice(idx, 1);
      if (item) steps.unshift({ ...item, reason: 'site-override:reader' });
    }
  }

  const primary = steps[0] ?? newTabStep;
  return {
    url: input.url,
    link,
    steps,
    skipped,
    primary,
  };
}

/**
 * Builds a DNR session HeaderRule to unlock framing of `host` inside HN's tab.
 * Strips X-Frame-Options and removes/rewrites CSP frame-ancestors.
 */
export function buildFrameUnlockRule(
  host: string,
  opts?: {
    id?: number;
    initiatorDomains?: string[];
    tabIds?: number[];
    ttlMs?: number;
    csp?: string;
  },
): HeaderRule {
  const removeHeaders = ['x-frame-options'];
  const setHeaders: Record<string, string> = {};

  if (opts?.csp !== undefined) {
    const stripped = stripFrameAncestors(opts.csp);
    if (stripped) {
      setHeaders['content-security-policy'] = stripped;
    } else {
      removeHeaders.push('content-security-policy');
    }
  } else {
    removeHeaders.push('content-security-policy');
  }

  const rule: HeaderRule = {
    id: opts?.id ?? 1001,
    initiatorDomains: opts?.initiatorDomains ?? [HN_HOST],
    requestDomains: [host.toLowerCase().replace(/\.$/, '')],
    resourceTypes: ['sub_frame'],
    removeHeaders,
  };
  if (Object.keys(setHeaders).length > 0) rule.setHeaders = setHeaders;
  if (opts?.tabIds) rule.tabIds = opts.tabIds;
  if (opts?.ttlMs !== undefined) rule.ttlMs = opts.ttlMs;
  return rule;
}
