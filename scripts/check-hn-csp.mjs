// Canary: compares HN's live Content-Security-Policy with the copy our DNR rules were built from.
// Exit 1 on drift. One GET to news.ycombinator.com. Run: npm run check:csp
import { HN_CSP_OBSERVED } from './build-csp-rules.mjs';

const res = await fetch('https://news.ycombinator.com/', {
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NewswireCspCanary/0.1; local-dev)' },
});
const live = res.headers.get('content-security-policy');
await res.arrayBuffer();
if (live === HN_CSP_OBSERVED) {
  console.log('HN CSP unchanged since the rules were generated.');
} else {
  console.error('HN CSP DRIFT.\nlive:    ', live, '\nexpected:', HN_CSP_OBSERVED);
  console.error(
    'Review the change, update HN_CSP_OBSERVED in scripts/build-csp-rules.mjs, run `node scripts/build-csp-rules.mjs`.',
  );
  process.exit(1);
}
