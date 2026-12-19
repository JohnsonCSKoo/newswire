// Generates public/rules/hn-csp*.json from HN's observed CSP (2026-12-18).
// Only response header `content-security-policy` on HN main_frame loads is set.
// script-src is kept byte-identical to HN's own, so no script surface is added.
// Run: node scripts/build-csp-rules.mjs  (re-run if scripts/check-hn-csp.mjs reports drift)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'rules');

export const HN_CSP_OBSERVED =
  "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://cdnjs.cloudflare.com/; frame-src 'self' https://www.google.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' https://account.ycombinator.com; frame-ancestors 'self'";

const IMG = "img-src 'self' https://account.ycombinator.com https: data: blob:";
const FONT = "font-src 'self' data:";
const MEDIA = "media-src 'self' https: blob:";

const base = HN_CSP_OBSERVED.replace(
  "img-src 'self' https://account.ycombinator.com",
  `${IMG}; ${FONT}; ${MEDIA}`,
);
const withFrames = base.replace(
  "frame-src 'self' https://www.google.com/recaptcha/",
  "frame-src 'self' https://www.google.com/recaptcha/ https:",
);

const rule = (id, priority, value) => [
  {
    id,
    priority,
    action: {
      type: 'modifyHeaders',
      responseHeaders: [{ header: 'content-security-policy', operation: 'set', value }],
    },
    condition: { requestDomains: ['news.ycombinator.com'], resourceTypes: ['main_frame'] },
  },
];

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'hn-csp.json'), `${JSON.stringify(rule(1, 1, base), null, 2)}\n`);
  writeFileSync(
    join(out, 'hn-csp-frames.json'),
    `${JSON.stringify(rule(2, 2, withFrames), null, 2)}\n`,
  );
  console.log('wrote rules');
}
