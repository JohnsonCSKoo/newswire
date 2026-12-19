/** Public API for the reader feature (Module D). */

export { createArticlePipeline } from './pipeline';
export type { ArticlePipelineOptions } from './pipeline';

export { buildFrameUnlockRule, planReadingLadder } from './ladder';
export type {
  FrameFailure,
  LadderCapabilities,
  LadderInput,
  LadderPlan,
  LadderSettings,
  LadderSkippedStep,
  LadderStep,
  LadderStepKind,
} from './ladder';

export { EXTRACTOR_NAME, EXTRACTOR_VERSION, extractArticle, sha256Hex } from './extract';
export type { ExtractOptions } from './extract';

export { classifyUrl, parseTitleHints, resolveLink } from './links';
export type { TitleHints } from './links';

export {
  ancestorSourceMatches,
  analyzeFraming,
  analyzeFraming as probeFraming,
  cspHasNonceOrHash,
  parseCsp,
  stripFrameAncestors,
} from './framing';
export type { FramingAnalysis, FramingBlocker } from './framing';

export { buildPreflightResult, createProbe } from './probe';
export type { Probe, ProbeConfig } from './probe';

export {
  FRAME_FAILURE_THRESHOLD,
  FRAME_FAILURE_TTL_MS,
  PROBE_FAILURE_TTL_MS,
  PROBE_TTL_MS,
  SITE_KEY_PREFIX,
  SiteProfileStore,
  isProbeFresh,
  shouldAvoidFrame,
  siteKey,
  withFrameFailure,
  withoutFrameFailures,
} from './site-profile';
export type { SiteOverride, SiteProfile } from './site-profile';

export { mimeOf, reviseWithSniff, sniffContentType } from './sniff';
export type { SniffResult } from './sniff';

export { DEFAULT_CSP_MODE, modeFromSettings, rulesetsFor, setCspMode } from './csp-mode';
export type { CspMode, DnrRulesetApi } from './csp-mode';

export {
  HN_HOST,
  HN_ORIGIN,
  bareHost,
  fileExtension,
  hostMatchesDomain,
  hostOf,
  isHttpUrl,
  lastPathSegment,
  normalizeDomainEntry,
  normalizeUrl,
  originOf,
  parseUrl,
  stripTrackingParams,
} from './urls';
