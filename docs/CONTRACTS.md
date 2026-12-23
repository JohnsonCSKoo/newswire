# Contracts

The shared surface between modules. The TypeScript is the source of truth; this file explains intent and rules.

| File                   | What                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/core/types.ts`    | Pure data types (no functions, no DOM, no `chrome.*`). Everything is `structuredClone`/JSON safe.                                                            |
| `src/core/adapters.ts` | `Clock`, `IdGenerator`, `StorageAdapter`, `NetAdapter`, `PlatformAdapter`, `SearchBackend`, `Services`.                                                      |
| `src/core/services.ts` | Interfaces the feature modules implement for each other: `HnParser`, `HnApi`, `ArticlePipeline`, `Summarizer`, `TextGenerator`, `JobHandler`, `JobRegistry`. |
| `src/core/messages.ts` | Typed runtime-message catalogue (requests and events) between content script, background, offscreen, side panel, options.                                    |
| `src/core/testing/*`   | In-memory fakes: `createTestServices()` returns a fresh `{clock, ids, storage, net, platform}`. Plus `readFixture()`.                                        |

Import with the aliases `@core/*`, `@features/*`, `@ui/*` (configured in `wxt.config.ts`, `vitest.config.ts`).

## Module dependency rules

```
core/types, core/adapters, core/services, core/messages      <- depend on nothing but each other
core/hn/parse   -> types                                      (pure; DOM passed in)
core/hn/api     -> types, adapters(NetAdapter, Clock)
core/settings   -> types, adapters(SettingsStore)
core/storage    -> types, adapters (implements StorageAdapter)
features/*      -> core/*, adapters, services (never another feature's internals; use the interface)
ui/*            -> core/types, core/messages, features' public interfaces, ui/design-system
entrypoints/*   -> everything; the only place that touches chrome.* and builds real adapters
```

- No `chrome.*`, `window` or `document` globals in `core/**` or `features/**` logic. DOM is passed in (a `Document`) or lives behind an adapter. UI and content-script code may use the DOM, never `chrome.*` directly beyond a thin wiring layer.
- Features receive a `Services` object, never construct adapters.
- A feature never imports another feature's files; cross-feature needs go through `core/services.ts` interfaces or `core/messages.ts`.
- If you need to change a contract: smallest edit to the TS, add a line to the Change log below.

## Conventions

- `ItemId` is a number; larger id is newer. `time` fields mirror HN and are epoch **seconds**; our own `...At` fields are epoch **milliseconds**.
- HTML from HN (comment bodies, `about`, post text) is **sanitised at parse/ingest** and typed `SafeHtml`. Allowlist: `p, a, i, em, b, strong, pre, code, blockquote, br, ul, ol, li`; `a[href]` only `http:`, `https:`, `mailto:`, plus `rel="noopener noreferrer nofollow"`. Anything else is stripped. UI still renders inside the Shadow DOM.
- HN action links and forms (vote, fave, hide, flag, reply, edit, delete) are stored as **opaque strings** in `ItemActions`. Never rebuild them from templates. They carry per-user tokens: never log, sync or export them, never persist them in the offline cache (strip `actions` and `viewer` before writing `StoredThread`/`StoredStory`).
- Parsers and API clients do not throw on drift or partial data: they return what they have plus `warnings` (parser) or fall back (API).
- Ranked order is `Comment.order`. Algolia returns children in its own order; the API layer must reconcile with HN's ranking (Firebase `kids` or the order scraped from HTML) when it can.

## Types tour (`types.ts`)

**HN model.** `Story` (also jobs and polls; `kind`), `Comment` (flat; `depth` from `td.ind[indent]`, `order` is the ranked DFS index, `descendantCount`, `deleted`/`dead` kept as tombstones so tree shape survives), `Thread` (`story` + flat `comments` + `source` (`html|algolia|firebase`) + `expectedCount` to detect stale copies + `moreHref` for HTML pagination), `User`, `Viewer` (logged-in user, parsed from the top bar), `ItemActions` / `ReplyForm` / `ViewerItemState`, `FeedKind` and `FeedRef`.

**Parser output.** `ParsedPage` = `{kind, url, viewer?, feed?, commentFeed?, thread?, user?, parserVersion, warnings}`. `FeedPage`, `CommentFeedPage`. Non-empty `warnings` means "layout drift: show the notice, keep going".

**Local state (ours, never HN's).** `ReadState` per story: `read`, `lastVisitAt`, `lastSeenMaxCommentId` (new = `comment.id > lastSeenMaxCommentId`, cheap because ids are monotonic), `lastSeenDescendants`, `collapsedIds`, `saved/pinned/starred/hidden`, `tags`, `note`. `UserNote`, `SavedList`, `SavedQuery`.

**Filters.** `FilterRule` = target (`title|url|domain|user|text|any`) x match mode (`contains|exact|glob|regex`) x action (`collapse|dim|hide|highlight|tag`), optional scope and expiry. Default action is collapse, not remove.

**Settings and presets.** `Preset` = `{density, theme: ThemeSpec, layout: LayoutSpec, behavior: BehaviorSpec}`, `PresetOverrides` (partial edits on top of the active preset), `Settings` (active preset id, user presets, overrides, keymap, offline, reader, ai, notifications, filters), `Secrets` (API keys, local only), `PresetExport` (shareable JSON envelope). `COLOR_TOKENS` lists the colour token names; the design system maps them to `--nw-*` CSS variables. This is a **skeleton**: team B owns the final shape and may extend it (additively; bump `schemaVersion` and add a migration). `Settings` must stay well under the 100 KB `storage.sync` cap, so no cached data and no keys in it.

**Articles.** `ArticleDoc` (versioned canonical extraction result: sanitised `html`, plain `text`, `blocks`, `contentHash`, `quality.flags`, `extractor`), `ArticleRecord` (persisted wrapper with `status`, `kind`, `confidence`, `evicted`), `ArticleKind`, `PreflightResult`. One pipeline feeds reader view, offline cache, summaries, TTS and search.

**Summaries.** `Summary` keyed by `targetKind:targetId:kind:provider:model:promptVersion:contentHash` (plus optional `:mode` and `:optionsHash` when settings vary); `points[]` carry `SummaryCitation` (`commentId`, `quote`). Optional `mode` (`'quick' | 'full'`) and `coverage` (`{ included, total }`). `AiProviderId` includes `chrome-builtin`, `openai`, `anthropic`, `google`, `openrouter`, `ollama`, `llamacpp`, `custom`. `AiSettings` includes `baseUrls`, `threadDetail` (`'auto' | 'quick' | 'full'`), and `showSavedSummaries`.

**Ask AI.** `AiSettings` has `useChat`, `chatProvider` (`'same'` or an `AiProviderId`) and `chatModels`. `ChatTargetKind` is `'article' | 'thread'`; `ChatTurn` is `{ role, text }`; `ChatInfo` is `{ provider, model, coverage? }`, with `coverage` (comments for threads, words for articles) only when the model reads part of the text. The page keeps the conversation and sends all of it with each question.

**Prompt reuse.** Summaries and chat share `READER_SYSTEM_PROMPT`, and the source text comes before the task. When chat uses the model that just wrote a single-call summary, it continues those exact messages, so a prompt cache can match them. Each request only adds to the end of the previous one. Changing the shared prompt or the order breaks reuse without any visible error; `src/features/chat/chat.test.ts` guards it.

**Jobs.** `Job` + `JobPayload` union (`fetch-thread`, `fetch-feed`, `fetch-article`, `summarize`, `index`, `refresh`, `poll-replies`). Add a new type by extending the union and registering a handler.

**Storage records and search.** `StoredStory`, `StoredThread`, `StorageUsage`, `EvictionPolicy/Report`, `SearchDoc/Filters/Hit`, `BackupChunk`.

## Adapters (`adapters.ts`)

- **`Clock`**: `now()` (ms) and `sleep(ms, signal)`. Never call `Date.now()` or `setTimeout` in logic that tests need to control.
- **`IdGenerator`**: `next()` for job, list and rule ids.
- **`StorageAdapter`**: typed stores, not a generic KV: `settings` (+ `getSecrets`), `meta` (KV), `stories`, `threads`, `articles`, `summaries`, `readState`, `jobs`, `blobs`, `filters`, `userNotes`, `lists`, `savedQueries`; plus `usage()`, `evict(policy)`, `exportAll()` / `importChunk()`, `close()`. Contract points:
  - Stores return **copies**; mutating a returned object never changes storage.
  - `threads`/`articles`/`blobs` are separate from `stories` so listings never deserialise bodies; `threads.has()` avoids loading.
  - `jobs`: `enqueue` is idempotent per `dedupeKey` while a job is queued or leased; `claim(limit, leaseMs, types?)` atomically leases due jobs ordered by priority (`interactive` > `prefetch` > `background`) then `nextRunAt`, and re-claims jobs whose lease expired; `fail` reschedules with backoff until `maxAttempts` then marks `failed`. Everything must survive the service worker being killed at any point.
  - `evict`: when used > `highWatermark x budget`, evict until < `lowWatermark x budget`, in order: blobs (LRU), article bodies, thread bodies. Never evict story metadata, summaries, read state, or anything `saved|pinned|starred`. Evicted records keep a tombstone (`evicted: true`).
  - `settings` uses `chrome.storage.sync` in the extension (100 KB cap); secrets use `storage.local`.
  - The in-memory implementation in `core/testing` is the behavioural reference; the IndexedDB one must pass the same contract tests.
- **`NetAdapter`**: `fetch(req)` returning `NetResponse` (`status, ok, url, headers (lowercase), text/json/arrayBuffer`). Non-2xx **resolves**; transport failure **rejects** with `NetError` (`kind: network|timeout|aborted|http|rate-limited|blocked`). Rate limiting, retry, caching and per-host policy belong to wrappers in `core/hn/api`, which take a `NetAdapter` and return one. HN action requests (same-origin, `credentials: 'include'`) are made from the content script only.
- **`PlatformAdapter`**: everything that is `chrome.*`: `capabilities`, `getUrl`, `bus` (messaging), `alarms`, `notifications`, `tabs` (`open`, `openSplit` for native split), `sidePanel.open` (needs a user gesture), `offscreen` (`ensure`, `close`, `has`), `permissions` (`has/request/remove`, request needs a gesture). Gate features on `capabilities`.
- **`SearchBackend`**: `add/remove/search/exportIndex/importIndex/size/clear`. MiniSearch first; swap-able.
- **`Services`** = `{clock, ids, storage, net, platform}`.

## Service interfaces (`services.ts`)

- `HnParser` (team A, `core/hn/parse`): `parseDocument(doc, url)`, `parseHtml(html, url)`, `version`. Synchronous and pure.
- `HnApi` (team A, `core/hn/api`): feed ids, stories, `getThread` (one Algolia call, Firebase fallback), user, updates, max item, search, "other discussions of this URL".
- `ArticlePipeline` (team D, `features/reader`): `resolve` (no network), `preflight`, `getArticle` (idempotent by url + extractor version; `persist` flag distinguishes in-memory from offline cache), `extract(html, finalUrl)` (needs a DOM, so it runs in offscreen or an extension page).
- `Summarizer`: `availableProviders`, `summarize`, `cached`.
- `ChatService` (`features/chat`): `prepare` (loads the text and checks the provider, asks the model nothing) and `ask` (streams one answer). Runs in the offscreen document.
- `JobHandler` / `JobRegistry`: the feature owning a job type registers the handler; the pump (team C, `features/offline`) runs them with a lease heartbeat.

## Messages (`messages.ts`)

`RequestMap` is `{ 'name': { req, res } }`; use `RequestOf<T>` / `ResponseOf<T>` helpers. Events (`EventMap`): `settings.changed`, `job.progress`, `job.finished`, `storage.changed`, `hn.layout-warning`. Messages must be structured-clone safe. The page-world HN document can never send these; only our content script and extension pages can.

Currently defined requests: `job.enqueue`, `job.status`, `job.pump`, `article.get`, `article.preflight`, `summary.get` (optional `detail: 'full'`), `summary.cached` (local cache only, returns `Summary | null`), `chat.prepare`, `reading.open-split`, `reading.open-sidepanel`, `headers.csp-mode` (implemented in the background in Phase 0), `feed.prefetch`. Only `headers.csp-mode` and a `ping` are implemented; the rest are contract only.

Answers do not fit request/response, so each question opens a `chrome.runtime.connect` port named `CHAT_PORT` straight to the offscreen document, after `chat.prepare` has made sure it exists. The page sends one `ChatPortRequest`, gets `ChatPortEvent`s back, and closes the port to stop the model.

## Execution contexts

| Context                  | Has DOM | Has `chrome.*`                 | Lifetime                | Use for                                                                                                       |
| ------------------------ | ------- | ------------------------------ | ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| Content script (HN page) | yes     | limited (`runtime`, `storage`) | page                    | parse the live page, render the UI in a Shadow DOM, HN actions with the user's cookies                        |
| Service worker           | no      | full                           | killed after ~30 s idle | alarms, message routing, DNR rules, create offscreen; **no durable in-memory state, no DOM, no long streams** |
| Offscreen document       | yes     | `runtime` only                 | long                    | job pump, Readability, DOMPurify, MiniSearch, big JSON flattening                                             |
| Options / side panel     | yes     | full                           | open                    | settings UI, side-panel thread view                                                                           |

## Permissions (manifest, see `wxt.config.ts`)

Required: `storage`, `unlimitedStorage`, `alarms`, `offscreen`, `notifications`, `sidePanel`, `declarativeNetRequestWithHostAccess`; hosts `news.ycombinator.com`, `hn.algolia.com`, `hacker-news.firebaseio.com`. Optional (requested at runtime from a user gesture): `https://*/*` and `http://*/*` (article caching, live frames), AI provider hosts (OpenAI, Anthropic, Google, OpenRouter, local Ollama). CSP for extension pages is `script-src 'self'`; no remote code, no CDN scripts.

## Using the fakes

```ts
import { createTestServices, readFixture } from '@core/testing';
const s = createTestServices();
s.net.on('https://hn.algolia.com/api/v1/items/8863', {
  body: JSON.parse(readFixture('algolia/item-8863.json')),
});
// s.clock.advance(ms) releases sleepers and expires leases; s.platform.log records chrome.* calls;
// s.platform.fireAlarm('refresh'); s.storage is a complete in-memory StorageAdapter.
```

`@core/testing/fixtures` (`readFixture`) uses `node:fs`: tests only, never import it from extension runtime code.

## Toolchain decisions

- WXT 0.21.5, Vite 6.4.6, Vitest 4.1.12, TypeScript 5.9.3, ESLint 9.39.5 + typescript-eslint 8.76, Prettier 3.10.3, Preact 11.3.0, jsdom 26.1.0. Newer majors exist (Vite 8, TypeScript 7, ESLint 10, jsdom 31) but several require Node >= 22.12; typescript-eslint also caps TypeScript below 6.1. Revisit when Node is upgraded.
- No `@wxt-dev/module-preact` exists on npm; Preact is wired with `@preact/preset-vite` and `jsxImportSource: preact`.
- `srcDir` is the repo root with `entrypoints/` at the top; shared code is in `src/`.

## Commands

```
npm install            # also runs `wxt prepare`
npm run dev            # WXT dev server with HMR, opens Chrome with the extension
npm run build          # production build to .output/chrome-mv3
npm run check:manifest # validates the built manifest and referenced files
npm test               # Vitest (node + jsdom per file)
npm run typecheck      # tsc --noEmit
npm run lint           # eslint + prettier --check   (lint:fix / format to repair)
npm run zip            # .output/newswire-<version>-chrome.zip
npm run fixtures       # recapture HN fixtures (about 8 minutes, polite delay)
npm run check:csp      # canary: has HN's CSP changed?
npm run rules          # regenerate public/rules/*.json from scripts/build-csp-rules.mjs
```

Load in Chrome: `npm run build`, open `chrome://extensions`, enable Developer mode, "Load unpacked", choose `.output/chrome-mv3`.
