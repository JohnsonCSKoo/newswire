---
name: Newswire
description: Dense Utility Grid reading workstation for Hacker News, unified across eight Light/Dark presets.
colors:
  vermilion-signal: '#c93b00'
  vermilion-deep: '#a63000'
  vermilion-dark-mode: '#f06a2e'
  vermilion-wash: '#fcece5'
  canvas-gray: '#eaecef'
  pane-white: '#ffffff'
  rail-tint: '#f4f5f7'
  ink-carbon: '#111315'
  ink-slate: '#4e5560'
  hairline: '#cfd4dc'
  hairline-strong: '#7a828f'
  lead-obsidian: '#14171a'
  dark-canvas: '#0f1114'
  dark-pane: '#16191d'
  dark-raised: '#1f2329'
  dark-ink: '#eceef0'
  dark-muted: '#9ca3ae'
  link-cobalt: '#144d96'
  highlight-amber: '#fff2cc'
  success-pine: '#14663e'
  danger-crimson: '#b3261e'
typography:
  article-h1:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: '1.75rem'
    fontWeight: 700
    lineHeight: 1.22
    letterSpacing: '-0.02em'
  lead-title:
    fontFamily: "'Inter Variable', 'Inter', system-ui, sans-serif"
    fontSize: '1.375rem'
    fontWeight: 700
    lineHeight: 1.24
    letterSpacing: '-0.02em'
  article-body:
    fontFamily: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif"
    fontSize: '1.125rem'
    fontWeight: 400
    lineHeight: 1.7
    letterSpacing: '0em'
  story-title:
    fontFamily: "'Inter Variable', 'Inter', system-ui, sans-serif"
    fontSize: '0.9375rem'
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: '0em'
  ui-label:
    fontFamily: "'Inter Variable', 'Inter', system-ui, sans-serif"
    fontSize: '0.875rem'
    fontWeight: 500
    lineHeight: 1.38
    letterSpacing: '0em'
  tabular-data:
    fontFamily: "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace"
    fontSize: '0.75rem'
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: '-0.01em'
rounded:
  none: '0px'
  xs: '2px'
  sm: '2px'
  md: '4px'
  lg: '6px'
  btn: '2px'
spacing:
  s1: '4px'
  s2: '8px'
  s3: '12px'
  s4: '16px'
  s5: '24px'
  s6: '32px'
  pane-gap: '6px'
components:
  button-primary:
    backgroundColor: '{colors.vermilion-signal}'
    textColor: '{colors.pane-white}'
    typography: '{typography.ui-label}'
    rounded: '{rounded.btn}'
    padding: '4px 10px'
  button-primary-hover:
    backgroundColor: '{colors.vermilion-deep}'
  button-secondary:
    backgroundColor: '{colors.pane-white}'
    textColor: '{colors.ink-carbon}'
    typography: '{typography.ui-label}'
    rounded: '{rounded.btn}'
    padding: '4px 10px'
  lead-story-band:
    backgroundColor: '{colors.lead-obsidian}'
    textColor: '{colors.pane-white}'
    typography: '{typography.lead-title}'
    rounded: '{rounded.none}'
    padding: '16px'
  rank-tile-active:
    backgroundColor: '{colors.vermilion-signal}'
    textColor: '{colors.pane-white}'
    typography: '{typography.tabular-data}'
    rounded: '{rounded.xs}'
    height: '22px'
  nav-tab-active:
    backgroundColor: '{colors.ink-carbon}'
    textColor: '{colors.pane-white}'
    typography: '{typography.ui-label}'
    rounded: '{rounded.none}'
    padding: '0 12px'
---

# Design System: Newswire

## Overview

**Creative North Star: "The Precision Reading Workstation"**

Newswire treats Hacker News as a high-speed technical reading desk rather than a generic rounded-card web wrapper or a warm-cream broadsheet imitation. Anchored on the **Dense Utility Grid** visual world, the interface packs crisp, hairline-ruled work panes edge to edge over a cool architectural gray ground (`#EAECEF` light / `#0F1114` dark), giving every pixel to scannable story ranking, calm long-form reading, and deep comment-tree comprehension.

One unified structural shell and `--nw-*` token architecture governs every surface — Front Page Feed, Resizable & Collapsible 3-Pane Split Workspace (`Story Queue Rail | Article Reader | Comment Tree`), Inline Reader, Deep Threads, Command Palette, Options, and the First-Run Welcome Setup — while allowing eight distinct built-in presets (`Dense Grid`, `Classic+`, `Field Atlas`, `Star Atlas`, `Ruled Inlay`, `Factory Catalog`, `High-contrast / E-ink`, and `Focus`) to swap palette, chrome grammar, typography, and density cleanly in both Light and Dark color schemes.

We explicitly reject bloated rounded SaaS card feeds, decorative drop shadows at rest, warm-cream editorial clichés, violet/lavender accent hues (OKLCH 270°–330° excluded), and logo-only home navigation.

**Key Characteristics:**

- Edge-to-edge hairline-ruled panes separated by crisp 1px borders and compact 6px gutters (`--nw-pane-gap`) in the anchor preset.
- Unmistakable HN vermilion signal (`#C93B00` light / `#F06A2E` dark) reserved exclusively for active selection, rank #01, upvotes, `+N new` markers, and primary actions.
- Bold `#01` Lead Story hierarchy paired with fixed-column tabular rows (`#02`–`#30`) so the front page reads with immediate authority and velocity.
- Individually resizable and collapsible 3-pane split reading (`Story Queue | Article | Comments`) with explicit `← All stories`, `↑ Prev`, and `↓ Next` controls.
- Local-only bundled variable typography and mathematically verified WCAG 2.2 AA+ contrast across all eight presets in both Light and Dark schemes.

## Colors

Restrained architectural neutrals do 92% of the work; one calibrated HN vermilion accent carries active state and navigation signals across Light and Dark schemes.

### Primary

- **Vermilion Signal** (`#C93B00` light / `#F06A2E` dark): Rank `#01` tile, primary action buttons, active upvote states, `+N new` deltas, and instant focus outlines.
- **Vermilion Deep** (`#A63000` light / `#FF8047` dark): Hover fill for primary buttons and active links.
- **Vermilion Wash** (`#FCECE5` light / `#2B1910` dark): Tinted background for active tags, selected command-palette rows, and hovered split dividers.

### Neutral

- **Canvas Gray** (`#EAECEF` light / `#0F1114` dark): Outer workstation shell framing individual white/slate work panes.
- **Pane White** (`#FFFFFF` light / `#16191D` dark): Primary reading surface for story lists, extracted articles, comment trees, and controls.
- **Rail Tint** (`#F4F5F7` light / `#1F2329` dark): Toolbars, pane headers, alternating dense table rows, and code blocks.
- **Ink Carbon** (`#111315` light / `#ECEEF0` dark): Primary headings, story titles, comment bodies, and active navigation fills.
- **Ink Slate** (`#4E5560` light / `#9CA3AE` dark): Metadata, domains, timestamps, and secondary labels (>= 5.4:1 contrast on all three neutral surfaces).
- **Hairline / Strong Hairline** (`#CFD4DC` / `#7A828F` light; `#2B3038` / `#636C79` dark): Structural pane borders, row dividers, and control frames.
- **Lead Obsidian** (`#14171A` light / `#1D2229` dark): High-contrast inverted ground for the `#01` Lead Story band and active Story Queue row.

### Semantic Status

- **Link Cobalt** (`#144D96` light / `#74B8FF` dark): Inline article and comment links (visited links shift to neutral slate `#525C69` / `#97A2B0`, never purple).
- **Highlight Amber** (`#FFF2CC` with `#A86600` border light; `#332409` with `#E09B2D` border dark): New-since-last-visit markers, search hits, and non-blocking frame notices.
- **Success Pine** (`#14663E` light / `#4BC48B` dark): `Cached` offline indicators and passing WCAG contrast badges.
- **Danger Crimson** (`#B3261E` light / `#F2746E` dark): Error banners, destructive confirmations, and failing contrast alerts.

### Named Rules

**The Dual-Scheme WCAG Rule.** Every built-in preset defines complete Light and Dark token sets validated mathematically at >= 4.5:1 for normal text on `--nw-bg`, `--nw-surface`, and `--nw-surface-raised`, and >= 3.0:1 for accents and focus indicators. Light-mode accents on raised surfaces never drop below 4.5:1 (`#B83800` Field Atlas, `#B53700` Star Atlas, `#B33400` Factory Catalog).

**The Zero-Violet Rule.** Every color token and all eight comment depth-rail hues (`--nw-depth-0` through `--nw-depth-7`) sit strictly outside OKLCH 270°–330°; visited links use muted slate.

**The Inverted Monochrome Lead Rule.** On `High-contrast / E-ink`, where `--nw-lead-bg` and `--nw-accent` share pure ink (`#000000` light / `#FFFFFF` dark), rank tiles and tags inside the lead band and active rail row explicitly invert to maintain 21:1 legibility.

## Typography

**UI Sans:** `'Inter Variable', 'Inter', system-ui, sans-serif` — crisp neo-grotesk workhorse for navigation, story lists, toolbars, and controls.
**Reading Serif:** `'Source Serif 4 Variable', 'Source Serif 4', Georgia, serif` — calm, high-x-height optical serif for long-form extracted articles (and lead/comment prose in `Ruled Inlay` and `Focus`).
**Tabular Mono:** `'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace` — strictly for code blocks, rank tiles, scores, velocity, keycaps, and coordinates (`font-variant-numeric: tabular-nums`).
**Accessible Sans:** `'Atkinson Hyperlegible Next', system-ui, sans-serif` — dedicated to `High-contrast / E-ink` for unambiguous character recognition.

All fonts are bundled locally as `.woff2` variable fonts with zero remote network requests.

### Hierarchy

- **Article H1** (`700`, `1.75rem / 28px`, `1.22` line-height, `-0.02em` tracking): Extracted article headline inside Reader view.
- **Lead Story Title** (`700`, `1.375rem / 22px`, `1.24` line-height, `-0.02em` tracking): Emphatic `#01` front-page story band and thread title.
- **Article Body** (`400`, `1.125rem / 18px`, `1.70` line-height, `65–68ch` measure): Long-form extracted reading prose.
- **Story Title & Comment Body** (`600` / `400`, `0.9375rem / 15px`, `1.35` / `1.56` line-height): Primary feed scanning and thread reading.
- **UI Label & Controls** (`500`, `0.875rem / 14px`, `1.38` line-height): Tabs, buttons, selects, and setting labels.
- **Tabular Data & Tags** (`600`, `0.75rem–0.8125rem / 12–13px`, `1.3` line-height): Rank tiles, points, comment counts, timestamps, and compact tags.

## Layout

- **Shell & Z-Index Stack:** Full-viewport Shadow DOM app shell (`position: fixed; inset: 0`) with sticky topbar (`42px–50px` depending on preset/density). Layer order: sticky controls (`20`) < nav (`30`) < topbar/popovers (`40`) < split overlay (`60`) < welcome setup dialog (`70`) < command palette & modal dialogs (`80`) < toasts (`90`).
- **3-Pane Resizable & Collapsible Workspace:** Desktop (`> 960px`) renders `Story Queue Rail (240px–560px, default 340px–350px)` + `Article Reader` + `Comment Tree` separated by draggable, keyboard-operable (`ArrowLeft`/`ArrowRight`, `Home`/`End`, double-click reset) split dividers. Any pane can be collapsed independently (`Hide story list`, `Article | Both | Comments`).
- **Responsive Breakpoints:** At `<= 960px` (`RAIL_MIN_VIEWPORT_PX`), the docked Story Queue Rail hides automatically while `← All stories`, `↑ Prev`, and `↓ Next` stay available in the split bar. At `<= 640px`, interactive touch targets expand to a `44×44px` floor (`--nw-touch-min`), split view defaults to single-pane toggle, and feed rows reflow cleanly without horizontal overflow.
- **Spacing Rhythm:** Strict 4px grid (`4 / 8 / 12 / 16 / 24 / 32 / 48 / 64px`) with three user-configurable density modes (`compact`, `comfortable`, `spacious`) that scale row padding, comment indentation (`16–26px`), and nav height.

## Elevation & Depth

Flat 1px hairline borders and tonal surface stratification (`Canvas Gray` -> `Pane White` -> `Rail Tint`) carry all resting hierarchy. Resting cards, rows, and panes carry zero drop shadows.

### Shadow Vocabulary

- **Hover Card Lift** (`--nw-shadow-hover`: `0 4px 16px -4px rgb(17 19 21 / 0.12)`): Applied only to fine-pointer hovered card-layout stories; disabled (`none`) in `Factory Catalog` and `High-contrast / E-ink`.
- **Anchored Overlay** (`--nw-shadow-popover`: `0 12px 30px -6px rgb(17 19 21 / 0.16), 0 2px 6px rgb(17 19 21 / 0.08)`): Ancestor comment chain popovers, anchored thread jump dock, and toasts.
- **Modal Surface** (`--nw-shadow-modal`: `0 24px 56px -12px rgb(17 19 21 / 0.28), 0 4px 12px rgb(17 19 21 / 0.1)`): First-run Welcome Setup dialog and Command Palette (`Ctrl+K`).

## Shapes

Sharp architectural utility corners (`2px` default `--nw-r-xs` / `--nw-r-btn`, `4px` `--nw-r-md`) define the Dense Utility Grid anchor, reinforcing zero-waste precision. Radius scales cleanly across presets: `0px` (`Factory Catalog`, `High-contrast / E-ink`), `2px–4px` (`Dense Grid`, `Field Atlas`, `Star Atlas`, `Ruled Inlay`, `Focus`), and `6px–8px` (`Classic+`). Semantic status banners, toasts, and alerts use full 1px semantic borders and subtle background tints rather than one-sided accent stripes on rounded boxes.

## Components

- **Topbar (`Topbar.tsx`):** Semantic `--nw-chrome-*` surface carrying the `NEWSWIRE` wordmark (`BrandMark.tsx`: Inter 800, 13px, uppercase, `0.05em` tracking, identical in every preset), explicit `← Feed` back link on story pages, feed tabs (`Top..Offline`), preset quick-picker, Light/Dark scheme toggle, Classic HN escape, `Ctrl+K` Command Palette trigger, and Options button.
- **Lead Story & Tabular Story Row (`StoryRow.tsx`):** `#01` Lead Story band (`data-lead="true"`) anchors the front page with inverted/framed emphasis and bold typography; rows `#02`–`#30` align fixed-column tabular rank tiles (`#2`/`#3` dark tiles in `Dense Grid`, magnitude heat dots in `Star Atlas`, `NW` mono prefix in `Factory Catalog`), upvote scores, inline/kicker domains, `+N new` / `Cached` tags, hover-revealed quick tools, and comment counts. Read rows dim cleanly.
- **3-Pane Split Workspace & Story Queue Rail (`SplitReaderView.tsx`, `FeedRail.tsx`):** Top toolbar provides `← All stories`, Story Rail collapse toggle, `↑ Prev` / `1 / 30` / `↓ Next` stepper, `Article | Both | Comments` segmented switcher (disabling `Article`/`Both` on text-only stories), orientation toggle, and `Esc` close. Below, draggable dividers resize Pane 1 and the Article/Comments split.
- **Deep Comment Tree & Jump Dock (`ThreadView.tsx`, `CommentNode.tsx`):** Clickable depth rails (8 zero-violet hues, mono, or solid/dashed/dotted patterns with `D0..D7` tags in E-ink), `All / New / OP` filters, collapse-unchanged toggle, in-thread search, inline ancestor popover, signed-in reply composer, and sticky anchored `↑ / ↓ / N new` jump dock. `layout.threadView` picks the layout: `Lines` (default, open rows on rails), `Blocks` (each comment in its own box), `Cards` (one card per top-level thread, rails inside) or `Flat` (no indent, replies name their parent). The options preview renders the same `CommentNode` and CSS, never a copy.
- **Summarize & Ask AI (`src/ui/ai`):** Sibling ghost buttons in every reading toolbar. `Summarize` keeps its name in all states except while running. A saved summary adds a 6px accent dot on the sparkles icon (shape, not only colour) with no layout shift, and stays distinct from the pressed state (accent tint and border). `ChatPanel` shares the summary panel's raised shell: questions in bordered blocks, answers straight on the panel ground, cited comments as the same `[id]` buttons, and one Ask/Stop button. No avatars, bubbles or AI glow. Replies render as text nodes through `ReplyText`, never as HTML or links.
- **First-Run Welcome Setup (`WelcomeModal.tsx`):** Skippable modal with Light/Dark/Auto switcher, 8 preset cards with scheme-aware swatches, and 4 essential toggles (Density, Open mode, Story Queue rail, Scores visibility). A preview pane inside the dialog shows sample rows, how stories open, and a list of changes. Focus is trapped by `use-modal-focus.ts`.
- **Command Palette & Options (`CommandPalette.tsx`, `OptionsApp.tsx`):** Keyboard-first `Ctrl+K` launcher floating above all panes (`z-index: 80`), plus a live-previewing Options studio with WCAG AA contrast readouts and custom CSS validation.

## Built-in Presets Matrix

| Preset                     | ID                   | Default Mode        | Feed & Density               | Signature Character                                                                                |
| -------------------------- | -------------------- | ------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| **Dense Grid** _(default)_ | `dense-grid`         | Auto (Light/Dark)   | Table · Compact · Full width | Hairline-ruled 6px-gapped modules, inverted `#01` lead, black `#2/#3` rank tiles                   |
| **Classic+**               | `classic-plus`       | Auto (Light/Dark)   | List · Comfortable · 1120px  | Clean modern slate shell, 6px/8px corners, familiar HN orange cues                                 |
| **Field Atlas**            | `field-atlas`        | Auto (Light/Dark)   | List · Comfortable · 1180px  | Dark slate-spruce chrome rail over mineral-white sheets, contour depth rails                       |
| **Star Atlas**             | `star-atlas`         | Dark (Light avail.) | List · Comfortable · 1120px  | Midnight-indigo ground, warm stardust serif prose, magnitude-scaled heat dots                      |
| **Ruled Inlay**            | `ruled-inlay`        | Light (Dark avail.) | List · Spacious · 1080px     | Archival paper ruled in deep cobalt + vermilion, generous serif reading                            |
| **Factory Catalog**        | `factory-catalog`    | Dark (Light avail.) | List · Comfortable · 1180px  | Matte obsidian ground, `NW 01` mono indexing, vermilion right-edge tabs, 0px radius                |
| **High-contrast / E-ink**  | `high-contrast-eink` | Light (Dark avail.) | Table · Spacious · 980px     | 21:1 monochrome tabular grid, Atkinson Hyperlegible, patterned depth rails + `D0..D7`, zero motion |
| **Focus**                  | `focus`              | Auto (Light/Dark)   | List · Spacious · 780px      | Calm sage-mineral reading sanctuary, scores/ranks/counters hidden, auto-hide read, serif measure   |

## Do's and Don'ts

### Do:

- **Do** keep every component CSS rule inside `@layer nw.components` so preset overrides in `@layer nw.preset` and user custom CSS in `@layer nw.user` cascade predictably.
- **Do** validate every light and dark palette pair against WCAG 2.2 AA (`>= 4.5:1` normal text on `--nw-bg`, `--nw-surface`, and `--nw-surface-raised`; `>= 3.0:1` UI/focus).
- **Do** pair every color state with text or shape (`OP`, `New`, `Cached`, `D0..D7`, patterned depth rails) and maintain instant, non-animated `:focus-visible` outlines (`--nw-focus-w solid var(--nw-focus)`).
- **Do** preserve keyboard velocity, tabular numerals (`font-variant-numeric: tabular-nums`), and explicit `← All stories` / `Prev` / `Next` navigation across every view.
- **Do** keep `RAIL_MIN_VIEWPORT_PX` in `entrypoints/content/App.tsx` synced with the `960px` breakpoint in `src/ui/reader/reader.css`.

### Don't:

- **Don't** introduce violet or lavender hues (OKLCH 270°–330°), purple visited links, or remote font/script requests.
- **Don't** place unlayered styles in `entrypoints/content/base.css` or put one-sided accent bars on rounded containers (use full semantic borders or tints).
- **Don't** obscure `CommandPalette` or `ToastHost` under overlays (`--nw-z-modal: 80` and `--nw-z-toast: 90` must stay above `.nw-split-overlay: 60` and `.nw-welcome-backdrop: 70`).
- **Don't** sacrifice scan density for decorative whitespace, or expose `data-heat` / score cues when `layout.scores === 'hidden'`.
