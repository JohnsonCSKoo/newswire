# Product

## Platform

web

## Users

Technical daily Hacker News readers (engineers and builders) on desktop Chrome who triage the front page, read linked articles beside comment discussions, follow long threads across return visits with remembered collapses and new-reply markers, and navigate primarily with keyboard shortcuts (`j/k`, `v`, `r`, `Ctrl+K`).

## Product Purpose

Newswire is a Chrome MV3 extension that rebuilds `news.ycombinator.com` in-tab while keeping the reader's signed-in Hacker News session intact for voting, replying, favoriting, and hiding. Success means faster daily triage, sustained long-form reading and discussion comprehension without tab sprawl, and reliable offline reading with full local control.

## Positioning

An in-tab rebuild of `news.ycombinator.com` combining resizable split-pane and inline article reading, eight structural presets, persistent per-thread read/collapse state, and IndexedDB offline caching with full-text search — with zero backend, zero account, zero remote code, and zero telemetry.

## Operating Context

- Runs as a Shadow DOM takeover inside `news.ycombinator.com` tabs (feed pages and item/thread pages), with a one-click Classic HN passthrough mode and a Chrome Side Panel plus an Options/Offline Cache page.
- Links out to arbitrary technical web pages, PDFs, GitHub repositories, papers, and videos via a reading ladder (local Mozilla Readability / Defuddle extraction, live frame, Chrome native Split View, Side Panel, or original tab).
- The project website is static HTML in `site/`, published to GitHub Pages on pushes to `main`. Keep it minimal: screenshots first, one line of copy per feature.
- Built with WXT, Preact, TypeScript, IndexedDB (`idb`), MiniSearch, and DOMPurify. Published on the [Chrome Web Store](https://chromewebstore.google.com/detail/newswire/ogjlebcnkolmghlgbgnkihoelipnfdme).

## Capabilities and Constraints

- **Confirmed capabilities:** Feed triage (Top, New, Best, Ask, Show, Jobs, Saved, Offline; sorting including velocity; time window; hide read; mute/highlight filter rules); deep thread navigation (persistent collapse memory, new-since-last-visit highlighting, collapse unchanged branches, parent-chain lookup, in-thread search, root/new jump dock, user tags/notes, inline signed-in reply composer); split-pane and inline article reading; 8 structural presets plus user-duplicated presets, token overrides, and scoped custom CSS; IndexedDB offline cache with budget/LRU eviction, pinning, and JSON/Markdown export; optional local-first AI summaries (Chrome built-in on-device Summarizer, Ollama, or user-supplied API key stored locally only); command palette (`Ctrl+K`) and customizable keyboard bindings.
- **Technical & privacy constraints:** No backend, no account, no analytics or telemetry, no remote font or script requests (all assets bundled locally), optional host permissions requested only on demand, API keys never synced or exported, strict HN CSP compatibility and graceful fallback if HN markup drifts.
- **Confirmed voice:** Plain, specific, dry (`docs/design/COPY.md`). Nouns in headings, verb + object on buttons, zero marketing hype.

## Brand Commitments

- **Name:** Newswire. Independent project, not affiliated with Y Combinator or Hacker News.
- **Logo:** The `NEWSWIRE` wordmark alone, identical in every preset, in settings and on the website (`BrandMark.tsx`). The toolbar icon is a white N on a vermilion square.
- **Voice:** Plain, specific, dry (`docs/design/COPY.md`); zero marketing adjectives or hype.
- **Non-negotiable functional anchors:** Signed-in HN session preserved; Classic HN passthrough always reachable; no backend, telemetry or remote code; WCAG 2.2 AA contrast validation on presets and user color overrides.

## Evidence on Hand

- Live extension source in `entrypoints/` (`content`, `options`, `sidepanel`, `background`, `offscreen`) and `src/ui/` (`design-system`, `feed`, `thread`, `reader`).
- Existing copy deck at `docs/design/COPY.md`, design specification at `docs/design/DESIGN.md`, preset definitions at `docs/design/presets.json` and `docs/design/presets.css`, and interactive HTML mocks + captures in `docs/design/mocks/` and `docs/design/shots/`.
- No user testimonials, adoption metrics, or Chrome Web Store reviews exist yet (do not fabricate).

## Product Principles

1. **Disappear into the task:** Reading, triaging, and following threads come first; chrome stays out of the way.
2. **Preserve HN's real session and speed:** Enhance Hacker News without breaking native actions, keyboard velocity, or instant fallback to Classic HN.
3. **Local-first and private by architecture:** All extraction, state, search, caching, and optional on-device summaries stay in the browser with zero external tracking.
4. **Structural flexibility, not mere reskinning:** Presets exist to serve distinct reading rituals (fast scanning, long-form reading, deep discussion, distraction-free focus, OLED/E-ink).
5. **Honest, explicit states:** Loading, empty, blocked-frame, rate-limit, and permission states state exact causes and offer immediate working escapes.

## Accessibility & Inclusion

- WCAG 2.2 AA contrast minimum (`>= 4.5:1` normal text, `>= 3.0:1` UI/borders), with automated contrast checking and OKLCH auto-fix in Options.
- Non-color state cues everywhere (text/shape badges paired with color, patterned depth rails + depth labels in High-contrast / E-ink).
- Dedicated High-contrast / E-ink preset (21:1 contrast, zero motion, legible typeface) and full `prefers-reduced-motion` / `prefers-contrast` support.
- Full keyboard navigation across feed, thread, split divider, and command palette; 44×44px touch target floor below 640px.
