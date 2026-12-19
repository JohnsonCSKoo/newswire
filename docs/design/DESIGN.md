# Newswire — Design System

## Feel

Broadsheet editorial meets precision reading tool. 90–95% warm neutral surfaces and crisp hairlines; colour enters through one vermilion accent, known-site favicons, thumbnails (when enabled), and optional comment depth rails. One token system (`--nw-*`), one button pair (primary solid, secondary bordered), one card family, one radius scale, one link look.

## Typography

Bundled locally as subsetted Latin + Latin-ext `.woff2` variable fonts (zero remote font requests; declare `@font-face` in the document, list in `web_accessible_resources`).

| Role                                | Family                     | File                                               | Axes                           | Source                         | Licence     |
| ----------------------------------- | -------------------------- | -------------------------------------------------- | ------------------------------ | ------------------------------ | ----------- |
| UI (`--nw-font-ui`)                 | Inter Variable             | `InterVariable.woff2` (~95 KB)                     | `wght 100..900`, `opsz 14..32` | rsms.me/inter                  | SIL OFL 1.1 |
| Heading (`--nw-font-heading`)       | Newsreader Variable        | `Newsreader-Variable.woff2` (~85 KB)               | `opsz 6..72`, `wght 200..800`  | Production Type / Google Fonts | SIL OFL 1.1 |
| Body (`--nw-font-body`)             | Source Serif 4 Variable    | `SourceSerif4Variable-Roman.woff2` (~90 KB)        | `opsz 8..60`, `wght 200..900`  | Adobe                          | SIL OFL 1.1 |
| Mono (`--nw-font-mono`)             | JetBrains Mono Variable    | `JetBrainsMono-Variable.woff2` (~55 KB)            | `wght 100..800`                | JetBrains                      | SIL OFL 1.1 |
| Accessible (`--nw-font-accessible`) | Atkinson Hyperlegible Next | `AtkinsonHyperlegibleNext-Variable.woff2` (~45 KB) | `wght 200..800`                | Braille Institute              | SIL OFL 1.1 |

- **Scale (`rem * --nw-font-scale`):** `xs` 13px floor (never smaller), `sm` 14px UI/meta, `md` 15px feed title & comment text, `base` 16px body, `lg` 18px article body, `xl` 22px thread title, `2xl` 28px article H1.
- **Rules:** Sentence case everywhere (no tracked uppercase micro-labels); `font-variant-numeric: tabular-nums` on ranks, points, comment counts, sizes, timestamps; reading measure `--nw-measure: 66ch`; line-height 1.4 UI / 1.58 comments / 1.70 article body.

## Spacing, Density, Radius, Elevation

- **Spacing scale:** 4px grid (`--nw-s-1` 4px, `8`, `12`, `16`, `24`, `32`, `48`, `64`).
- **Density (`data-density`):** `compact` (0.75×, 6px row padding, 16px comment indent, 1px rail), `comfortable` (1×, 12px row padding, 20px indent, 2px rail), `spacious` (1.3×, 18px row padding, 26px indent).
- **Radius (`data-radius`):** `none` (0px), `sm` (2/4/6px), `md` (4/6/8/12px default), `lg` (6/8/12/16px).
- **Elevation:** Flat 1px hairlines at rest. Shadows only on hovered linked cards (`--nw-shadow-hover`), popovers (`--nw-shadow-popover`), and modal palette (`--nw-shadow-modal`). Zero shadows in Night/AMOLED and High-contrast/E-ink.
- **Touch floor:** Under 640px, all interactive targets >= 44×44px (`--nw-touch-min: 44px`).

## Colour Logic & WCAG 2.2 AA Verification

- Warm neutral paper light (`#FAF9F6`), deep slate dark (`#111315`), pure black AMOLED (`#000000`), pure paper E-ink (`#FFFFFF`).
- **One accent:** Vermilion (`#BD3F00` light / `#F07135` dark) — grounded in HN heritage, darkened from `#FF6600` to clear WCAG AA. Visited links use neutral slate (`#525E6B` / `#9AA5B1`), never purple.
- **Zero violet/lavender:** Every own token and all 8 depth-line hues sit strictly outside OKLCH 270°–330°.
- **Non-colour cues:** Every state pairs colour with shape or text (`OP`, `New`, `Cached`, `Evicted`, ▲ filled vs outline, patterned rails + `D1..D7` tags in E-ink).

### Measured Contrast Ratios (WCAG 2.2 AA requires >= 4.5:1 text, >= 3.0:1 UI/borders)

| Palette                   | Pair                                                           |                  on `--nw-bg` |       on `--nw-surface` |      on `--nw-surface-raised` | Status    |
| ------------------------- | -------------------------------------------------------------- | ----------------------------: | ----------------------: | ----------------------------: | --------- |
| **Default Light**         | `text` `#181715` / `textMuted` `#595650`                       |                  17.02 / 6.95 |            17.91 / 7.31 |                  15.61 / 6.37 | AAA / AA+ |
|                           | `link` `#12529C` / `linkVisited` `#525E6B`                     |                   7.35 / 6.29 |             7.74 / 6.62 |                   6.75 / 5.77 | AA+       |
|                           | `accent` `#BD3F00` / `danger` `#B3261E` / `success` `#176640`  |            5.15 / 6.21 / 6.62 |      5.42 / 6.54 / 6.97 |            4.72 / 5.70 / 6.08 | AA        |
|                           | `accentText` `#FFFFFF` on `accent` / `accentHover` `#9E3400`   |                   5.42 / 7.13 |                       — |                             — | AA / AAA  |
| **Default Dark**          | `text` `#ECEAE4` / `textMuted` `#A4A096`                       |                  15.48 / 7.14 |            14.36 / 6.62 |                  12.80 / 5.90 | AAA / AA+ |
|                           | `link` `#73B7FF` / `linkVisited` `#9AA5B1`                     |                   8.82 / 7.44 |             8.18 / 6.90 |                   7.29 / 6.15 | AAA / AA+ |
|                           | `accent` `#F07135` / `danger` `#F2746E` / `success` `#4BC48B`  |            6.31 / 6.65 / 8.48 |      5.86 / 6.17 / 7.87 |            5.22 / 5.50 / 7.01 | AA+       |
|                           | `accentText` `#111315` on `accent` / `accentHover` `#FF874D`   |                   6.31 / 7.82 |                       — |                             — | AA+ / AAA |
| **Night / AMOLED**        | `text` `#E8E6E0` / `textMuted` `#9C9890`                       |                  16.83 / 7.31 |            15.68 / 6.81 |                  14.38 / 6.24 | AAA / AA+ |
|                           | `accent` `#EC6E32` / `accentText` `#000000` on `accent`        |                   6.84 / 6.84 |                6.38 / — |                      5.85 / — | AA+       |
| **High-contrast / E-ink** | `text` `#000000` / `textMuted` `#333333`                       |                 21.00 / 12.63 |           21.00 / 12.63 |                 18.73 / 11.27 | AAA       |
|                           | `link` `#003B8E` / `accent` `#000000` / `accentText` `#FFFFFF` |         10.42 / 21.00 / 21.00 |           10.42 / 21.00 |                  9.29 / 18.73 | AAA       |
| **Classic+ Light**        | `text` `#141412` / `textMuted` `#57574E` / `accent` `#B53B00`  |           16.99 / 6.72 / 5.39 |     18.44 / 7.30 / 5.85 |           15.51 / 6.14 / 4.92 | AA+       |
| **Reader Light**          | `text` `#1D1B18` / `textMuted` `#5C5850` / `accent` `#9E3A14`  |           16.60 / 6.84 / 6.61 |     17.18 / 7.08 / 6.84 |           15.23 / 6.28 / 6.07 | AA+       |
| **Focus Light / Dark**    | `text` / `textMuted` / `accent`                                |       15.94 / 6.49 / 8.94 (L) | 14.75 / 7.07 / 8.30 (D) |       14.85 / 6.05 / 8.33 (L) | AAA / AA+ |
| **Highlight banner**      | `highlightText` on `highlight` (Light / Dark / AMOLED / E-ink) | 11.41 / 11.95 / 12.73 / 17.41 |                       — |                             — | AAA       |
| **Depth rails (0–7)**     | Light (`#BD3F00`..`#526619`) / Dark (`#F07135`..`#A3BD57`)     | 5.15–7.35 (L) / 6.31–8.84 (D) |                       — | 4.72–6.75 (L) / 5.22–7.31 (D) | AA+       |

## Iconography

- **UI icons:** Lucide Icons (`lucide-static`, ISC Licence) — 16px inline / 20px toolbar, 1.5px stroke, `currentColor`.
- **Site favicons:** Real full-colour icons via Chrome's `favicon` API (`_favicon/?pageUrl=...`) or cached site icons. Never monochrome or redrawn brand look-alikes.

## Motion

- One ease-out curve (`--nw-ease: cubic-bezier(0.2, 0.8, 0.2, 1)`), zero bounce, zero tilt, zero scroll-triggered reveals or parallax.
- **Load:** One quiet 320ms fade-settle on the main shell (`opacity` + `translateY(4px)`), then still.
- **Hover / press (fine pointer only):** Buttons step up `1px` and darken fill (`150ms in / 120ms out`); press sinks `1px` and scales `0.985` (`90ms`). Linked cards lift `2px` (`180ms`). Text links draw a `1px` underline left-to-right (`150ms`). Focus ring (`2px solid var(--nw-focus)`) appears instantaneously with zero transition.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` and `data-motion="reduced"` zero all duration tokens; colour and focus changes remain instant.

## Presets Matrix (see `presets.css` and `presets.json`)

| Preset                    | Feed Layout        | Width  | Density     | Type Scale / Faces                | Thumbnails & Favicons                            | Comment Indent & Rail                        | Split Default (Art \| Com)          | Motion  |
| ------------------------- | ------------------ | ------ | ----------- | --------------------------------- | ------------------------------------------------ | -------------------------------------------- | ----------------------------------- | ------- |
| **Classic+**              | `table`            | 1024px | compact     | 0.94× Inter / Mono                | No thumbs, no favicons, rank on                  | 24px, 1px mono rail                          | Horizontal 50 / 50                  | full    |
| **Compact**               | `table` (1-line)   | 100%   | compact     | 0.88× Inter / Mono                | No thumbs, 16px favicons, rank on                | 16px, 1px colour rail                        | Horizontal 55 / 45                  | full    |
| **Reader**                | `list` (editorial) | 680px  | spacious    | 1.13× Newsreader + Source Serif 4 | No thumbs, no favicons, no rank, scores on hover | 28px, 1px mono rail                          | Vertical 65 / 35 (inline default)   | full    |
| **Comments-first**        | `list` (count-led) | 960px  | comfortable | 1.00× Inter                       | No thumbs, favicons on, rank on                  | 22px, 2px colour rail, auto-collapse non-new | Horizontal 38 / 62                  | full    |
| **Content-first**         | `cards` (3-col)    | 1240px | comfortable | 1.00× Newsreader + Source Serif 4 | 16:9 thumbs + favicons + read time, no rank      | 18px, 1px mono rail                          | Horizontal 64 / 36                  | full    |
| **Night / AMOLED**        | `list`             | 1080px | comfortable | 1.00× Inter + Source Serif 4      | No thumbs (media dimmed 0.86), favicons on       | 20px, 2px colour rail                        | Horizontal 50 / 50                  | full    |
| **High-contrast / E-ink** | `list` (ruled)     | 880px  | spacious    | 1.13× Atkinson Hyperlegible Next  | No thumbs, no favicons, rank on                  | 24px, 2px patterned rail + `D1..D7` tags     | Horizontal 50 / 50                  | reduced |
| **Focus**                 | `list` (calm)      | 720px  | comfortable | 1.00× Inter + Source Serif 4      | No thumbs, no favicons, no rank, scores hidden   | 20px, 1px mono rail                          | Horizontal 55 / 45 (inline default) | reduced |

## Empty, Loading, and Error States

Every list and pane implements three explicit states:

1. **Loading:** Structural skeleton bars matching exact row/card height (static neutral tint under reduced motion; subtle opacity pulse otherwise) — never a lone spinner on a blank frame.
2. **Empty:** Plain noun heading + one concrete sentence + one verb-object action button (`Clear filters`, `Cache front page`, `Open HN`).
3. **Error / Blocked:** Inline surface-raised banner with `--nw-danger` 3px left border, exact cause (`Site blocks framing`, `Algolia rate limit reached`), and working escape buttons (`Open reader view`, `Open in tab`, `Retry`).
