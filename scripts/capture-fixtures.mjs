// Captures public, logged-out HN pages and API responses into tests/fixtures.
// Polite: honours HN's robots.txt Crawl-delay (30 s) between HTML requests,
// uses a generic User-Agent, sends no cookies. Run: node scripts/capture-fixtures.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures');
const UA = 'Mozilla/5.0 (compatible; NewswireFixtureCapture/0.1; local-dev)';
const HN = 'https://news.ycombinator.com';
const HTML_DELAY_MS = 31_000;
const API_DELAY_MS = 1_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const log = [];
async function save(rel, body, url, status) {
  const path = join(root, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  log.push({ file: rel, url, status, bytes: Buffer.byteLength(body) });
  console.log(`saved ${rel} (${Buffer.byteLength(body)} bytes)`);
}
async function get(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*' },
    redirect: 'follow',
  });
  return { res, text: await res.text() };
}
async function capHtml(rel, path) {
  const url = HN + path;
  const { res, text } = await get(url);
  if (!res.ok) {
    console.warn(`skip ${url}: ${res.status}`);
    log.push({ file: rel, url, status: res.status, skipped: true });
    await sleep(HTML_DELAY_MS);
    return null;
  }
  await save(rel, text, url, res.status);
  await sleep(HTML_DELAY_MS);
  return text;
}
async function capApi(rel, url, transform) {
  const { res, text } = await get(url);
  if (!res.ok) {
    console.warn(`skip ${url}: ${res.status}`);
    log.push({ file: rel, url, status: res.status, skipped: true });
    await sleep(API_DELAY_MS);
    return null;
  }
  await save(rel, transform ? transform(text) : text, url, res.status);
  await sleep(API_DELAY_MS);
  return text;
}

// 1. Response headers (CSP evidence)
{
  const out = [];
  for (const p of ['/', '/item?id=8863', '/news', '/user?id=pg']) {
    const res = await fetch(HN + p, { headers: { 'User-Agent': UA } });
    out.push(`# GET ${HN + p} -> ${res.status}`);
    for (const [k, v] of res.headers) if (!/^(set-cookie|date)$/i.test(k)) out.push(`${k}: ${v}`);
    out.push('');
    await res.arrayBuffer();
    await sleep(HTML_DELAY_MS);
  }
  await save('hn/headers.txt', out.join('\n'), HN, 200);
}

// 2. HTML pages
const front = await capHtml('hn/front.html', '/');
await capHtml('hn/front-p2.html', '/?p=2');
await capHtml('hn/newest.html', '/newest');
const ask = await capHtml('hn/ask.html', '/ask');
await capHtml('hn/show.html', '/show');
const jobs = await capHtml('hn/jobs.html', '/jobs');
await capHtml('hn/newcomments.html', '/newcomments');
await capHtml('hn/item-8863.html', '/item?id=8863');

// most commented story currently on the front page
if (front) {
  const rows = [];
  const counts = [
    ...front.matchAll(/item\?id=(\d+)(?:&amp;[^'"]*)?['"]>(\d+)&nbsp;comments?<\/a>/g),
  ].map((m) => [m[1], Number(m[2])]);
  counts.sort((a, b) => b[1] - a[1]);
  if (counts[0]) await capHtml(`hn/item-deep-${counts[0][0]}.html`, `/item?id=${counts[0][0]}`);
  void rows;
}
if (ask) {
  const m = ask.match(/<tr class=['"]athing submission['"][^>]*id=['"](\d+)['"]/);
  if (m) await capHtml('hn/item-ask.html', `/item?id=${m[1]}`);
}
if (jobs) {
  const m = jobs.match(/href=['"]item\?id=(\d+)['"]/);
  if (m) await capHtml('hn/item-job.html', `/item?id=${m[1]}`);
}
await capHtml('hn/user-pg.html', '/user?id=pg');
await capHtml('hn/submitted-pg.html', '/submitted?id=pg');
await capHtml('hn/threads-pg.html', '/threads?id=pg');

// 3. Algolia
const A = 'https://hn.algolia.com/api/v1';
await capApi('algolia/item-8863.json', `${A}/items/8863`);
await capApi('algolia/search-front-page.json', `${A}/search?tags=front_page&hitsPerPage=10`);
await capApi(
  'algolia/search-by-date-comments.json',
  `${A}/search_by_date?tags=comment&hitsPerPage=5`,
);
await capApi('algolia/user-pg.json', `${A}/users/pg`);

// 4. Firebase
const F = 'https://hacker-news.firebaseio.com/v0';
const clip = (n) => (t) => JSON.stringify(JSON.parse(t).slice(0, n));
await capApi('firebase/topstories.json', `${F}/topstories.json`, clip(60));
await capApi('firebase/newstories.json', `${F}/newstories.json`, clip(60));
await capApi('firebase/askstories.json', `${F}/askstories.json`, clip(30));
await capApi('firebase/maxitem.json', `${F}/maxitem.json`);
await capApi('firebase/updates.json', `${F}/updates.json`);
await capApi('firebase/item-8863.json', `${F}/item/8863.json`);
await capApi('firebase/item-comment-8952.json', `${F}/item/8952.json`);
await capApi('firebase/user-pg.json', `${F}/user/pg.json`, (t) => {
  const u = JSON.parse(t);
  if (Array.isArray(u.submitted)) u.submitted = u.submitted.slice(0, 50);
  return JSON.stringify(u);
});

await save(
  'manifest.json',
  JSON.stringify({ capturedAt: new Date().toISOString(), userAgent: UA, files: log }, null, 2),
  '',
  0,
);
console.log('done');
