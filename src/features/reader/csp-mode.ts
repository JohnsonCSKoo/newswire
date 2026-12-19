/**
 * Selects which static DNR ruleset rewrites HN's Content-Security-Policy header.
 * See docs/SPIKE-hn-csp.md. The two rulesets modify the same header, so at most
 * one may be enabled; this helper keeps that invariant.
 *
 *  - 'off'           HN's own CSP is left alone.
 *  - 'media'         (default) img-src/font-src/media-src relaxed (rules/hn-csp.json).
 *  - 'media+frames'  additionally frame-src https: (rules/hn-csp-frames.json); opt-in.
 */
export type CspMode = 'off' | 'media' | 'media+frames';

export const DEFAULT_CSP_MODE: CspMode = 'media';

const RULESET_IDS = { media: 'hn_csp', frames: 'hn_csp_frames' } as const;

/** The slice of chrome.declarativeNetRequest we use (injectable for tests). */
export interface DnrRulesetApi {
  updateEnabledRulesets(opts: {
    enableRulesetIds?: string[];
    disableRulesetIds?: string[];
  }): Promise<void>;
  getEnabledRulesets(): Promise<string[]>;
}

export function rulesetsFor(mode: CspMode): { enable: string[]; disable: string[] } {
  switch (mode) {
    case 'off':
      return { enable: [], disable: [RULESET_IDS.media, RULESET_IDS.frames] };
    case 'media':
      return { enable: [RULESET_IDS.media], disable: [RULESET_IDS.frames] };
    case 'media+frames':
      return { enable: [RULESET_IDS.frames], disable: [RULESET_IDS.media] };
  }
}

/** Applies `mode`; returns the enabled static rulesets afterwards. */
export async function setCspMode(dnr: DnrRulesetApi, mode: CspMode): Promise<string[]> {
  const { enable, disable } = rulesetsFor(mode);
  await dnr.updateEnabledRulesets({ enableRulesetIds: enable, disableRulesetIds: disable });
  return dnr.getEnabledRulesets();
}

export function modeFromSettings(allowHeaderRelax: boolean): CspMode {
  return allowHeaderRelax ? 'media+frames' : DEFAULT_CSP_MODE;
}
