import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readFixture } from '@core/testing/fixtures';

const rule = (name: string) =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../../../public/rules/${name}`, import.meta.url)), 'utf8'),
  )[0];

function directives(csp: string): Map<string, string> {
  return new Map(
    csp
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [name, ...rest] = d.split(/\s+/);
        return [name!, rest.join(' ')] as [string, string];
      }),
  );
}

const observed = /content-security-policy: (.*)/.exec(readFixture('hn/headers.txt'))![1]!;
const valueOf = (name: string) => rule(name).action.responseHeaders[0].value as string;

describe('HN CSP relaxation rules', () => {
  it('only touch HN main_frame responses', () => {
    for (const f of ['hn-csp.json', 'hn-csp-frames.json']) {
      const r = rule(f);
      expect(r.condition.requestDomains).toEqual(['news.ycombinator.com']);
      expect(r.condition.resourceTypes).toEqual(['main_frame']);
      expect(r.action.type).toBe('modifyHeaders');
    }
  });

  it('leave script-src, style-src, default-src and frame-ancestors identical to HN', () => {
    const live = directives(observed);
    for (const f of ['hn-csp.json', 'hn-csp-frames.json']) {
      const ours = directives(valueOf(f));
      for (const d of ['default-src', 'script-src', 'style-src', 'frame-ancestors']) {
        expect(ours.get(d), `${f} ${d}`).toBe(live.get(d));
      }
    }
  });

  it('base rule relaxes images, fonts and media but not frames', () => {
    const ours = directives(valueOf('hn-csp.json'));
    expect(ours.get('img-src')).toContain('https:');
    expect(ours.get('img-src')).toContain('data:');
    expect(ours.get('img-src')).toContain('blob:');
    expect(ours.get('frame-src')).toBe(directives(observed).get('frame-src'));
  });

  it('frames rule adds https: to frame-src only', () => {
    const ours = directives(valueOf('hn-csp-frames.json'));
    expect(ours.get('frame-src')).toMatch(/ https:$/);
  });
});
