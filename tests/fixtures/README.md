# Fixtures

Captured **2026-12-18** (UTC, about 15:19 to 15:27) from public, logged-out pages. No cookies were sent, no login was used, the User-Agent was a generic `Mozilla/5.0 (compatible; NewswireFixtureCapture/0.1; local-dev)`, and HTML requests were spaced 31 s apart (HN's `robots.txt` asks for `Crawl-delay: 30`). `scripts/capture-fixtures.mjs` is the reproducible capture script (`npm run fixtures`); `manifest.json` records every URL, status and size.

Contents are public Hacker News content (usernames, titles, comments). Nothing here is account data: tests assert there is no `logout` link and no `auth=` tokens. Do not hand-edit these files; recapture instead and review the diff.

## `hn/` (HTML, and headers)

| File | Source | Why it is here |
|---|---|---|
| `front.html`, `front-p2.html` | `/`, `/?p=2` | front page and pagination ("More" link) |
| `newest.html` | `/newest` | new feed (no rank, mixed types) |
| `ask.html`, `show.html` | `/ask`, `/show` | Ask/Show feeds (text posts without domains) |
| `jobs.html` | `/jobs` | job rows (no score/comments) |
| `newcomments.html` | `/newcomments` | comment feed with story context |
| `item-8863.html` | `/item?id=8863` | classic story with external URL, first comment page |
| `item-deep-50936753.html` | `/item?id=50936753` | the most-commented live story at capture time: 571 comment rows, indent up to 9, good for depth, collapse and performance tests |
| `item-ask.html` | `/item?id=50950472` | Ask HN with body text and replies |
| `item-job.html` | `/item?id=50950255` | job item page (no comments) |
| `user-pg.html` | `/user?id=pg` | public user profile |
| `submitted-pg.html` | `/submitted?id=pg` | a user's submissions list |
| `threads-pg.html` | `/threads?id=pg` | a user's comment threads, indent up to 11 |
| `headers.txt` | response headers of four HN pages | evidence for `docs/SPIKE-hn-csp.md` (set-cookie and date removed) |

Logged-in-only markup (vote `auth` tokens, reply forms, `logout`) is NOT covered here. Tests that need it use hand-written markup with fake tokens.

## `algolia/` (`https://hn.algolia.com/api/v1/`)

`item-8863.json` (whole comment tree in one response), `search-front-page.json`, `search-by-date-comments.json`, `user-pg.json`.

## `firebase/` (`https://hacker-news.firebaseio.com/v0/`)

`topstories.json` and `newstories.json` (first 60 ids), `askstories.json` (first 30), `maxitem.json`, `updates.json`, `item-8863.json` (story), `item-comment-8952.json` (comment), `user-pg.json` (submitted truncated to 50). List files are truncated by the capture script to keep the repo small; the shape is unchanged.

## Refreshing

`npm run fixtures` takes about 8 minutes because of the 31 s crawl delay. Only run it when the parser canary reports drift, then re-run the parser tests and review diffs.
