// Validates the built manifest (.output/chrome-mv3/manifest.json) and that every file it references exists.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', '.output', 'chrome-mv3');
const fail = (m) => {
  console.error('manifest check FAILED:', m);
  process.exit(1);
};
if (!existsSync(join(dir, 'manifest.json'))) fail('manifest.json missing; run npm run build');
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));

if (m.manifest_version !== 3) fail('manifest_version must be 3');
if (m.name !== 'Newswire') fail(`unexpected name ${m.name}`);
for (const p of [
  'storage',
  'alarms',
  'offscreen',
  'unlimitedStorage',
  'notifications',
  'sidePanel',
]) {
  if (!m.permissions?.includes(p)) fail(`missing permission ${p}`);
}
for (const h of [
  'https://news.ycombinator.com/*',
  'https://hn.algolia.com/*',
  'https://hacker-news.firebaseio.com/*',
]) {
  if (!m.host_permissions?.includes(h)) fail(`missing host permission ${h}`);
}
if (!m.optional_host_permissions?.includes('https://*/*')) fail('broad hosts must be optional');
if (m.host_permissions?.some((h) => /^(\*|<all_urls>|https?:\/\/\*\/)/.test(h)))
  fail('broad host in required permissions');
if (m.permissions?.includes('<all_urls>')) fail('<all_urls> must not be required');
if (m.content_security_policy?.extension_pages?.match(/https?:\/\/(?!localhost)/))
  fail('remote code origin in extension_pages CSP');

const files = [
  m.background?.service_worker,
  m.options_ui?.page,
  m.side_panel?.default_path,
  ...Object.values(m.icons ?? {}),
];
for (const cs of m.content_scripts ?? []) files.push(...(cs.js ?? []), ...(cs.css ?? []));
for (const r of m.declarative_net_request?.rule_resources ?? []) files.push(r.path);
for (const f of files.filter(Boolean))
  if (!existsSync(join(dir, f))) fail(`referenced file missing: ${f}`);

const cs = m.content_scripts?.find((c) => c.matches?.includes('https://news.ycombinator.com/*'));
if (!cs || cs.run_at !== 'document_start') fail('content script must match HN at document_start');
if (!existsSync(join(dir, 'offscreen.html'))) fail('offscreen.html missing from build');
console.log(
  `manifest OK: ${m.name} v${m.version}, ${files.filter(Boolean).length} referenced files present`,
);
