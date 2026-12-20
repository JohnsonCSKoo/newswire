# Newswire — UI Microcopy Deck

Voice: plain, specific, dry. Nouns in headings. Verb + object on buttons. Setting hints are one short line or omitted when the label is self-evident. Zero marketing adjectives.

---

## 1. Navigation & Global Chrome

- **Brand name:** Newswire
- **Feed tabs:** Top, New, Best, Ask, Show, Jobs, Saved
- **Header controls:**
  - `Open command palette` (`Ctrl+K` / `⌘K`)
  - `Switch preset` (`Alt+T`)
  - `Toggle dark mode`
  - `Open offline cache`
  - `Open settings`
- **Account menu (logged in):** `View profile`, `View submissions`, `View favorites`, `Sign out`
- **Account state (logged out):** `Sign in on HN`
- **Layout-drift banner:** `Hacker News markup changed. Some controls may be missing.` — Buttons: `Show details`, `View original page`, `Dismiss`

---

## 2. Front Page Feed

- **Sort selector:** `HN rank`, `Points`, `Newest`, `Comments`, `Velocity (pts/hr)`, `Heat (comments/pt)`
- **Time window:** `Now`, `24 hours`, `7 days`, `30 days`, `Past date`
- **Filter bar controls:** `Filter feed`, `Hide read`, `Show hidden (3)`, `Cache front page`
- **Story row controls:**
  - `Upvote story` / `Remove upvote`
  - `Read inline` (`x`) / `Collapse article` (`x`)
  - `Open split view` (`o`)
  - `Open thread` (`c`)
  - `Save story` (`s`) / `Remove from saved`
  - `Hide story` (`h`)
  - `Mute domain`
- **Story badges:** `+14 new`, `Cached`, `Read`, `Pinned`, `PDF`, `Repo`, `Video`, `Paper`
- **Collapsed filter row:** `Collapsed by rule "domain:medium.com"` — Button: `Show story`
- **Pagination:** `Load next page` (`More`)
- **Empty states:**
  - **All stories read:** Heading: `No unread stories` · Body: `Every story on this page is marked read.` · Button: `Show read stories`
  - **Filter hides everything:** Heading: `No matching stories` · Body: `Active mute rules hid all 30 items on this page.` · Button: `Clear feed filters`
  - **Saved list empty:** Heading: `No saved stories` · Body: `Press s on any story to keep it here.` · Button: `Go to Top`
- **Loading state:** `Loading stories` (skeleton rows)
- **Error state:** `Could not reach Hacker News.` · Body: `Showing the last cached front page from 18 minutes ago.` · Button: `Retry fetch`

---

## 3. Thread & Deep Comments

- **Thread header actions:** `Open article`, `Open split view`, `Open post in split view`, `Save thread`, `Cache offline`, `Summarize thread`, `Copy permalink`, `Watch replies`
- **Summary strip:**
  - Heading: `Thread summary`
  - Attribution line: `Generated on-device with Chrome Summarizer · 4 cited comments`
  - Footer metadata: `Summarized 3h ago`, `From 73 of 417 comments`, `25 new comments since`, `4 cited comments`
  - Buttons: `Regenerate summary`, `Hide summary`, `Summarize more` (after a quick summary)
  - Saved summary trigger button: `Summary` (accessible name: `Summary (saved summary available)`)
  - Loading state: `Summarizing thread` (button label: `Summarizing`)
  - Slow hint (after 10s): `Still working. Long text can take a minute.`
  - Empty result error: `No summary was returned.`
  - Citation chip tooltip: `Jump to comment #41290418`
- **Thread toolbar:**
  - Sort: `HN rank`, `Newest`, `Oldest`, `Most replies`
  - Filter pills: `All (184)`, `New (19)`, `OP (6)`, `Tagged users (3)`
  - Search input placeholder: `Search in thread`
  - Toggle: `Collapse unchanged`
- **Comment header & actions:**
  - Badges: `OP`, `New`, `You`, `New account`, `D1`..`D7` (E-ink)
  - Actions: `Upvote`, `Reply`, `Collapse thread`, `Show parent`, `Copy link`, `Tag user`, `Mute user`
  - Collapsed row: `[+14 replies]` · Button: `Expand branch`
  - Tombstones: `[deleted comment]`, `[flagged comment]` (Button: `Show anyway`)
- **Ancestor popover:** Heading: `Parent chain` · Buttons: `Jump to comment`, `Close`
- **Inline reply composer:**
  - Textarea label: `Write a reply`
  - Reply button while the form loads: `Opening`
  - Signed out: `Log in to Hacker News to reply.` · Button: `Log in`
  - Replies closed: `Hacker News does not allow replies to this comment.`
  - Buttons: `Post reply`, `Preview`, `Cancel`
  - Hint: `Sends through your signed-in HN session.`
- **Floating jump dock:** `Previous root` (`[`), `Next root` (`]`), `Next new` (`n`), `Parent` (`p`)
- **Empty / loading / error:**
  - **No comments:** Heading: `No comments yet` · Body: `Be the first to reply on Hacker News.` · Button: `Write a reply`
  - **No in-thread search hits:** Heading: `No matching comments` · Body: `Nothing in this thread matches "allocator".` · Button: `Clear search`
  - **Loading:** `Loading comment tree`
  - **Error:** `Could not load full thread.` · Body: `Algolia returned HTTP 429. Showing 30 comments parsed from the page.` · Button: `Retry Algolia`

---

## 4. Split View (Article | Comments)

- **Post pane (text-only stories):** Toolbar label: `Post` · Aria label: `Post pane`
- **Article pane toolbar:**
  - View switch: `Reader`, `Live page`, `Archive`
  - Actions: `Open original`, `Copy link`, `Summarize article`, `Read aloud`, `Swap panes`, `Expand pane`, `Close split`
- **Divider aria-label:** `Resize article and comments panes` (Double-click resets to preset ratio; arrow keys step 2%.)
- **Pane focus badges:** `Active pane` (subtle border emphasis, keyboard indicator)
- **Fallback banners (non-blocking):**
  - **Frame blocked:** `This site blocks framing. Showing reader view.` — Buttons: `Try live frame`, `Open original`
  - **Extraction thin:** `Reader view found little text on this page.` — Buttons: `Open native split`, `Open original`
  - **Paywall detected:** `This page looks gated or paywalled.` — Buttons: `Open original`, `Check archive`
  - **Non-article handlers:**
    - PDF: `PDF document` · Buttons: `Open in split tab`, `Extract text`
    - GitHub repo: `Repository README` · Buttons: `Open on GitHub`, `Open issues`
    - Video: `Embedded video` · Buttons: `Open on YouTube`, `Open transcript`
- **Loading state:** `Extracting article text`
- **Summary loading state:** `Summarizing article` (button label: `Summarizing`) · Slow hint: `Still working. Long text can take a minute.` · Empty result error: `No summary was returned.`
- **Error state:** `Could not fetch article.` · Body: `Host permission is required to read pages from lwn.net.` · Buttons: `Grant site access`, `Open original`

---

## 5. Inline Reader (Feed Expando)

- **Header bar:** Domain favicon + domain + reading time (`7 min read · 1,420 words`)
- **Buttons:** `Open split view`, `Summarize` (loading: `Summarizing`), `Save offline`, `Open original`, `Collapse` (`Esc`)
- **Summary loading state:** `Summarizing article` · Slow hint: `Still working. Long text can take a minute.` · Empty result error: `No summary was returned.`
- **Footer bar:** `Open 184 comments`, `Next story` (`j`), `Collapse` (`x`)
- **Extraction failure inside feed:** `Could not extract article inline.` — Buttons: `Open original`, `Open split view`, `Collapse`

---

## 6. Options Page & Settings

### Sections (sidebar)

`Presets`, `Appearance`, `Layout`, `Reading`, `Threads`, `Offline`, `AI summaries`, `Filters`, `Shortcuts`, `Backup`

### Header actions

`Preview on HN`, `Save changes`, `Revert`

### Preset Picker

- Heading: `Presets`
- Buttons on card: `Apply preset`, `Duplicate`
- Buttons in bar: `Import preset`, `Export preset`, `Reset preset`
- **One-line preset descriptions:**
  - **Dense Grid (default):** `Full-width ruled rows with rank tiles and compact spacing.`
  - **Classic+:** `Soft slate frame, balanced spacing, and Hacker News orange.`
  - **Field Atlas:** `Dark slate-green top bar with contour lines for comment depth.`
  - **Star Atlas:** `Midnight blue with serif articles and dots sized by story score.`
  - **Ruled Inlay:** `Paper tones ruled in cobalt and vermilion, with serif articles.`
  - **Factory Catalog:** `Near-black index with large story numbers and serif articles.`
  - **High-contrast / E-ink:** `Pure black and white, Atkinson Hyperlegible, patterned depth lines, and no motion.`
  - **Focus:** `Hides scores, ranks, counters, and stories you have read.`

### Setting Names & Hints

| Section    | Setting label                                                                                                                        | Hint (omitted where obvious)                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Appearance | `Color scheme` (`Auto`, `Light`, `Dark`)                                                                                             |                                                                                                             |
| Appearance | `Density` (`Compact`, `Comfortable`, `Spacious`)                                                                                     |                                                                                                             |
| Appearance | `Font scale` (`80%–160%`)                                                                                                            | `Multiplies base rem sizes across feed, comments, and reader.`                                              |
| Appearance | `Reading measure` (`56ch–80ch`)                                                                                                      | `Max line length for extracted articles and Reader comments.`                                               |
| Appearance | `Corner radius` (`None`, `Small`, `Medium`, `Large`)                                                                                 |                                                                                                             |
| Appearance | `UI font` / `Heading font` / `Body font` / `Mono font`                                                                               | `Bundled locally; no network requests.`                                                                     |
| Appearance | `Reduce motion`                                                                                                                      | `Disables hover lifts, underlines, and load transitions.`                                                   |
| Appearance | `Color tokens`                                                                                                                       | `Must pass 4.5:1 WCAG AA before saving.`                                                                    |
| Appearance | `Auto-fix contrast` (button)                                                                                                         | `Adjusts lightness in OKLCH until AA passes.`                                                               |
| Appearance | `Custom CSS`                                                                                                                         | `Scoped inside the Newswire shadow root.`                                                                   |
| Layout     | `Feed layout` (`Table`, `List`, `Cards`)                                                                                             |                                                                                                             |
| Layout     | `Max content width`                                                                                                                  | `Leave blank for full window width.`                                                                        |
| Layout     | `Show rank numbers`                                                                                                                  |                                                                                                             |
| Layout     | `Show site favicons`                                                                                                                 |                                                                                                             |
| Layout     | `Show thumbnails`                                                                                                                    | `Fetches preview images lazily on visible cards.`                                                           |
| Layout     | `Hide scores and counters`                                                                                                           | `Removes points, rank, and comment totals from the feed.`                                                   |
| Reading    | `Default reading mode` (`In-page split`, `Inline expand`, `Native split`, `Side panel`, `New tab`)                                   |                                                                                                             |
| Reading    | `Default article view` (`Reader`, `Live page`, `Original tab`)                                                                       |                                                                                                             |
| Reading    | `Split orientation` (`Auto`, `Side by side`, `Stacked`)                                                                              | `Auto stacks panes below 900px container width.`                                                            |
| Reading    | `Default split ratio` (`15%–85%`)                                                                                                    | `Left or top pane width; remembered per window size.`                                                       |
| Reading    | `Allow framing header override`                                                                                                      | `Opt-in per-host session rule for sites that block iframes.`                                                |
| Threads    | `Depth rails` (`Off`, `Monochrome`, `Color`, `Patterned`)                                                                            |                                                                                                             |
| Threads    | `Comment indent` (`12px–32px`)                                                                                                       |                                                                                                             |
| Threads    | `Highlight new comments`                                                                                                             | `Marks comments posted since your last visit.`                                                              |
| Threads    | `Collapse unchanged branches`                                                                                                        | `Folds subtrees with no new comments on return.`                                                            |
| Threads    | `Auto-collapse depth` (`0–6`)                                                                                                        | `0 keeps all replies expanded on first load.`                                                               |
| Threads    | `Comments first`                                                                                                                     | `Opens threads instead of external links on row click.`                                                     |
| Offline    | `Background caching`                                                                                                                 | `Fetches selected feeds into IndexedDB on a schedule.`                                                      |
| Offline    | `Cache budget` (`50 MB–2000 MB`)                                                                                                     | `Oldest unpinned assets and articles evict first at 90%.`                                                   |
| Offline    | `Cache article bodies`                                                                                                               | `Requests host access to extract linked pages.`                                                             |
| Offline    | `Respect metered connections`                                                                                                        | `Skips background downloads when Save-Data is active.`                                                      |
| AI         | `Summary provider` (`Off`, `Chrome built-in`, `Ollama`, `llama.cpp`, `Custom server`, `OpenAI`, `Anthropic`, `Google`, `OpenRouter`) | `Runs on this device using Chrome's built-in model. Nothing is sent over the network.`                      |
| AI         | `Server address` (llama.cpp, Custom server)                                                                                          | `Default port is 9931. Older versions of llama.cpp used 8080.`                                              |
| AI         | `Find models` (button, llama.cpp and Custom server)                                                                                  | `Optional. Leave blank to use the first model returned by the server.`                                      |
| AI         | `Thread detail` (`Auto`, `Quick`, `Full`)                                                                                            | `Quick reads part of every discussion. Full reads more and takes longer. Auto uses quick for local models.` |
| AI         | `Show saved summaries`                                                                                                               | `Open saved summaries by default when you open a story or thread.`                                          |
| AI         | `Setup help` (button, Ollama only)                                                                                                   | `Ollama blocks extensions until you allow them.`                                                            |
| AI         | `API key`                                                                                                                            | `Stored in local storage only; never synced or exported.`                                                   |
| AI         | `Auto-summarize` (`Off`, `On demand`, `On open`)                                                                                     |                                                                                                             |
| Filters    | `Mute and highlight rules`                                                                                                           | `Collapsed items stay expandable in place.`                                                                 |
| Shortcuts  | `Keyboard bindings`                                                                                                                  | `Click a chord to rebind; Escape cancels.`                                                                  |
| Backup     | `Export settings` / `Import settings` / `Reset all settings`                                                                         | `API keys are excluded from exports.`                                                                       |

### Ollama Setup Help (inline, shown when Ollama is selected)

- **Toggle button:** `Setup help`
- **Hint:** `Ollama blocks extensions until you allow them.`
- **Platform tabs:** `Windows`, `Mac`, `Linux`
- **Step 1:** `Allow Newswire in Ollama`
  - Windows label: `Run this in PowerShell:` · Copy label: `Copy Windows PowerShell command`
  - Mac label: `Run this in Terminal:` · Copy label: `Copy Mac Terminal command`
  - Linux labels: `Open the service override file:`, `Add these lines and save:`, `Reload systemd:`, `Restart Ollama:`
  - Linux copy labels: `Copy systemctl edit command`, `Copy systemd Environment lines`, `Copy daemon-reload command`, `Copy Ollama restart command`
  - Copy button states: `Copy`, `Copied` · Fallback hints: `Press Ctrl+C to copy.`, `Press Cmd+C to copy.`
  - Comma note: `If OLLAMA_ORIGINS is already set, add this after a comma instead of replacing it.`
- **Step 2:** `Quit and reopen Ollama`
  - Windows: `Quit Ollama from its system tray icon, then open it again from the Start menu. Closing the window is not enough.`
  - Mac: `Quit and reopen Ollama. This setting is lost when the Mac restarts, so run it again after restarting.`
  - Linux: `The restart command in step 1 restarts Ollama with the new setting.`
- **Step 3:** `Finish here`
  - Not granted: `Enter the model name as ollama list shows it (for example gemma4:e2b; blank uses llama3.2), then click Grant access next to Ollama below.`
  - Granted: `Enter the model name as ollama list shows it (for example gemma4:e2b; blank uses llama3.2). Access to Ollama is already granted below.`
- **Link:** `Full guide and troubleshooting`
- **Error messages:**
  - HTTP 403: `Ollama is blocking Newswire. Open AI settings and click Setup help.`
  - HTTP 404: `Ollama does not have the model "<name>". Check the model name in AI settings.`
  - Network error: `Newswire could not reach Ollama at <address>. Check that Ollama is running.`
  - Timeout: `Ollama took too long to respond. Try a smaller model.`
  - Other HTTP status: `Ollama returned HTTP <status>.`

### Local Server Setup Help (inline, shown when llama.cpp or Custom server is selected)

- **llama.cpp command:** `llama-server -m your-model.gguf --port 9931 -c 8192`
- **llama.cpp port hint:** `Older versions of llama.cpp used port 8080 instead of 9931.`
- **Custom server hint:** `OpenAI-style POST /chat/completions. If it also supports GET /models, Find models can list available models and a blank model uses the first one.`
- **Custom examples note:** `These addresses are from each project's documentation and are untested by us.`
- **Unencrypted remote HTTP warning:** `This address uses http:// and is not this computer or a private network address. Text and any API key travel unencrypted.`
- **Link:** `Local server guide`
- **Error messages:**
  - Network error: `Newswire could not reach <server> at <address>. Check that the server is running.`
  - Timeout: `<server> at <address> took too long to respond. Try a smaller model.`
  - HTTP 401/403: `<server> at <address> refused the request (HTTP <status>). Check your API key, or allow chrome-extension://<id> on the server.`
  - HTTP 404: `<server> at <address> returned HTTP 404. Check the address.`
  - HTTP 400: `<server> at <address> rejected the request (HTTP 400). The text may be longer than the model's context size.`
  - Other HTTP status: `<server> at <address> returned HTTP <status>.`
  - Empty reply stopped for length: `The model ran out of room before writing a summary. Try a model without thinking or a shorter summary.`

### Live Preview Pane

- Heading: `Live preview`
- Tabs: `Feed`, `Thread`, `Split`
- Contrast badge pass: `5.4:1 AA` / `17.0:1 AAA`
- Contrast badge fail: `3.2:1 Fails AA` — Button: `Auto-fix`

---

## 7. Offline Cache Manager

- **Page heading:** `Offline cache`
- **Storage summary:** `142 MB of 500 MB used`
- **Category labels:** `Threads`, `Articles`, `Images`, `Summaries`, `Search index`
- **Primary actions:** `Cache front page`, `Export archive`, `Import archive`, `Purge unpinned`
- **Bulk cache control:** `Stories to cache` (`30`, `60`, `100`) · Checkbox: `Include article bodies` · Button: `Start cache job`
- **Search bar placeholder:** `Search cached stories, comments, and articles`
- **Filter tabs:** `All (128)`, `Pinned (14)`, `Articles (86)`, `Threads (128)`, `Evicted (6)`
- **Row actions:** `Open offline`, `Pin item` / `Unpin`, `Refresh copy`, `Export Markdown`, `Delete copy`
- **Status badges:** `Offline ready`, `Pinned`, `Text only`, `Evicted`, `Syncing 14/30`
- **Empty states:**
  - **Nothing cached:** Heading: `Offline cache is empty` · Body: `Cache the front page to read threads and articles without a connection.` · Button: `Cache front page`
  - **No search matches:** Heading: `No cached matches` · Body: `No stored thread or article contains "ringbuffer".` · Button: `Clear search`
- **Error state:** `Cache job paused.` · Body: `Storage quota reached 90%. Evict unpinned items or raise the budget.` · Buttons: `Purge unpinned`, `Open settings`

---

## 8. Command Palette

- **Input placeholder:** `Type a command, preset, or story title`
- **Group headings:** `Navigation`, `Presets & layout`, `Current page`, `Offline & AI`, `Recent stories`
- **Commands:**
  - `Go to Top` (`g t`), `Go to New` (`g n`), `Go to Ask HN` (`g a`), `Go to Show HN` (`g s`), `Go to Saved` (`g v`)
  - `Switch preset: Dense Grid`, `Switch preset: Classic+`, `Switch preset: Field Atlas`, `Switch preset: Star Atlas`, `Switch preset: Ruled Inlay`, `Switch preset: Factory Catalog`, `Switch preset: High-contrast / E-ink`, `Switch preset: Focus`
  - `Toggle dark mode` (`Alt+D`), `Cycle split layout` (`l`), `Expand article inline` (`x`), `Collapse unchanged comments` (`z`), `Jump to next new comment` (`n`)
  - `Cache current thread offline`, `Summarize thread`, `Search offline archive` (`/`), `Open settings` (`,`)
- **Empty state:** `No commands match "xyz".`
- **Footer hints:** `↑↓ Navigate`, `↵ Run`, `Esc Close`

---

## 9. Toasts (transient, 4 seconds, dismissible)

- `Preset applied: Reader` (Action: `Undo`)
- `Story saved` (Action: `Undo`)
- `Story hidden` (Action: `Undo`)
- `Domain muted: medium.com` (Action: `Undo`)
- `Thread cached offline (184 comments, 148 KB)`
- `Copied permalink`
- `Summary ready`
- `Settings exported to newswire-settings.json`
- `Reply posted`
- `Action failed: HN session expired` (Action: `Sign in on HN`)
- `Rate limit reached on Algolia. Retrying in 12s.`

---

## 10. Chrome Web Store Listing

### Short description (128 characters — max 132)

Configurable Hacker News reader with presets, split-pane article view, inline reading, offline caching, and keyboard navigation.

### Long description

Newswire rebuilds news.ycombinator.com inside your browser tab while keeping your signed-in Hacker News session for voting, replying, favoriting, and hiding.

**Eight built-in presets**
Switch layouts in one keystroke (Alt+T) or duplicate any preset to edit its tokens, typography, and layout flags:

- Dense Grid: Full-width ruled rows with rank tiles and compact spacing.
- Classic+: Soft slate frame, balanced spacing, and Hacker News orange.
- Field Atlas: Dark slate-green top bar with contour lines for comment depth.
- Star Atlas: Midnight blue with serif articles and dots sized by story score.
- Ruled Inlay: Paper tones ruled in cobalt and vermilion, with serif articles.
- Factory Catalog: Near-black index with large story numbers and serif articles.
- High-contrast / E-ink: Pure black and white, Atkinson Hyperlegible, patterned depth lines, and no motion.
- Focus: Hides scores, ranks, counters, and stories you have read.

**Read without leaving Hacker News**
Open linked articles in a resizable split pane beside comments or expand them inline inside the feed. Newswire extracts readable articles locally via Mozilla Readability and Defuddle, handles PDFs, GitHub repositories, images, and videos, and supports Chrome native Split View and Side Panel when a site blocks framing.

**Thread navigation and state**
Highlight comments posted since your last visit, collapse unchanged branches, jump between root comments, look up parent chains inline, search within a thread, and add local tags or notes to usernames.

**Offline cache and full-text search**
Cache feeds, complete threads, and extracted articles in IndexedDB with a configurable storage budget, LRU eviction, pinning, MiniSearch full-text search, and JSON or Markdown export.

**Optional local-first summaries**
Summarize articles and comment threads with comment-ID citations using Chrome's built-in on-device Summarizer, a local Ollama instance, or your own API key (OpenAI, Anthropic, Google, OpenRouter). API keys stay in local storage and are never synced.

**Privacy and permissions**
No account, no analytics, no telemetry, and no remote code. Broad site access and AI provider hosts are optional permissions requested only when you enable article caching or a cloud summary provider.
