# Newswire

A configurable Chrome extension (Manifest V3) that rebuilds Hacker News into a split-pane, offline-capable reader.

[Project site](https://johnsoncskoo.github.io/newswire/) · [Chrome Web Store](https://chromewebstore.google.com/detail/newswire/ogjlebcnkolmghlgbgnkihoelipnfdme)

![Newswire split view showing the story list, extracted article, and Hacker News comments](site/assets/shots/split-dense-grid.png)

## Features

- **Split view and inline reading**: Read linked articles beside their comment threads with the story list docked alongside, open in Chrome split view with the HN tab showing only comments, or expand stories inline inside the feed.
- **Eight built-in presets**: Dense Grid (default), Classic+, Field Atlas, Star Atlas, Ruled Inlay, Factory Catalog, High-contrast / E-ink, and Focus, each in light and dark. Switch from the toolbar, preview in the setup dialog, or duplicate any preset in settings.
- **Comment thread controls**: Four thread layouts (lines, blocks, cards, flat), remembered branch collapses, new-since-last-visit markers, filters for New or OP comments, in-thread search, and top-level jump buttons.
- **Offline cache**: Cache the front page (threads and extracted articles) in one click and read without a connection.
- **Keyboard navigation and command palette**: Move with `j` and `k`, open split view with `v`, open reader view with `r`, and open the command palette with `Ctrl+K` / `Cmd+K`.
- **Filters, saved stories, and backup**: Filter by keywords, domains, and users; keep a Saved list; export and import settings.
- **Optional summaries**: Off by default. Summarize articles or threads using Chrome's built-in on-device model, a local Ollama instance, `llama.cpp` or another OpenAI-compatible server (coming in 0.1.1, available from source), or your own API key.
- **Ask AI**: Ask questions about an article or thread next to its summary. Answers stream in and link to the comments they cite. Chat uses the summary model unless you pick another one in settings.
- **Optional story topics**: Off by default. The same AI provider tags feed stories with topics (AI, Security, Space and 15 more, plus your own), and you choose which ones to see.
- **Classic HN toggle**: Return to the unmodified Hacker News page at any time from the top bar.

![Newswire Dense Grid front page](site/assets/shots/feed-dense-grid.png)

![Newswire command palette](site/assets/shots/palette-dense-grid.png)

## Install

Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/newswire/ogjlebcnkolmghlgbgnkihoelipnfdme).

## Install from source

Requires Node 22.11 or newer.

```bash
git clone https://github.com/JohnsonCSKoo/newswire.git
cd newswire
npm install
npm run build
```

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select `.output/chrome-mv3`.

## Summaries with local models

Ollama blocks requests from browser extensions by default, so you need to set one environment variable and restart Ollama before Newswire can use it. See [docs/OLLAMA.md](docs/OLLAMA.md) for Ollama setup, and [docs/LOCAL-MODELS.md](docs/LOCAL-MODELS.md) for `llama.cpp` and other OpenAI-compatible servers.

Large threads use a quick single-call summary by default on local models, with a **Summarize more** button to run a full split-and-merge summary.

**Ask AI** continues from the summary when both use the same model, so the model does not read the text again while it still has it in memory. A different chat model reads the text once, then reuses it for follow-up questions if the server caches prompts.

## Development

```bash
npm run dev        # Run extension in development mode
npm run build      # Build production Chrome MV3 bundle to .output/chrome-mv3
npm run zip        # Package extension archive
npm test           # Run Vitest suite
npm run typecheck  # Type-check with TypeScript
npm run lint       # Run ESLint and Prettier checks
```

## Permissions and privacy

- **No account, no server, no analytics**: Newswire runs locally in your browser and sends no telemetry. Settings (including hidden keywords and domains in settings and presets) use Chrome sync storage, so Google copies them to your other Chrome browsers if sync is on. API keys, reading history, notes, and cached pages are not synced, and API keys are left out of settings exports.
- **Required hosts**: `news.ycombinator.com`, `hn.algolia.com`, and `hacker-news.firebaseio.com` to render Hacker News feeds and threads.
- **Optional site access**: Reading or caching linked articles inside Hacker News requires an optional site-access permission that Chrome requests on first use.
- **Optional summaries**: Summaries are off by default. If you choose a cloud summary provider, only the text being summarised is sent to that provider (its host permission is requested when configured).
- **Ask AI**: The article or comments, a saved summary if there is one, your questions, and the answers so far are sent to the chat provider you chose. Conversations are kept in memory only.
- **Optional story topics**: Topics are off by default. While they are on, story titles and site names from the feeds you open are sent to the AI provider you chose.

- **Privacy policy**: https://johnsoncskoo.github.io/newswire/privacy.html

## Support

Newswire is free. If you find it useful, you can [support it on Ko-fi](https://ko-fi.com/johnsoncskoo).

## Licence

BSD 3-Clause Licence. Copyright Johnson Khoo.

The built-in topic list comes from [Harmonic for Hacker News](https://github.com/SimonHalvdansson/Harmonic-HN) (Apache License 2.0).

Newswire is an independent project and is not affiliated with Y Combinator or Hacker News.
