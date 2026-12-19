import { describe, expect, it } from 'vitest';
import { setCspMode, rulesetsFor, modeFromSettings, type DnrRulesetApi } from './csp-mode';

function fakeDnr(initial: string[]): DnrRulesetApi & { enabled: Set<string> } {
  const enabled = new Set(initial);
  return {
    enabled,
    async updateEnabledRulesets({ enableRulesetIds = [], disableRulesetIds = [] }) {
      for (const id of disableRulesetIds) enabled.delete(id);
      for (const id of enableRulesetIds) enabled.add(id);
    },
    async getEnabledRulesets() {
      return [...enabled];
    },
  };
}

describe('csp mode', () => {
  it('never enables both rulesets', async () => {
    const dnr = fakeDnr(['hn_csp']);
    expect(await setCspMode(dnr, 'media+frames')).toEqual(['hn_csp_frames']);
    expect(await setCspMode(dnr, 'media')).toEqual(['hn_csp']);
    expect(await setCspMode(dnr, 'off')).toEqual([]);
  });

  it('maps the opt-in setting', () => {
    expect(modeFromSettings(false)).toBe('media');
    expect(modeFromSettings(true)).toBe('media+frames');
    expect(rulesetsFor('off').enable).toEqual([]);
  });
});
