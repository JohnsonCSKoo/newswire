# Spike: HN's Content-Security-Policy and the injected UI

Date: 2026-12-18. Status: done. Mechanism implemented in the scaffold.

## Question

HN sends a strict CSP and `X-Frame-Options: DENY`. Newswire renders its UI from a content script into a Shadow DOM on `news.ycombinator.com`. Which resource types does the page CSP block there (images, frames, fonts, styles, fetch), and what is the right fix?

## What HN sends (verified by test)

`curl` and Node `fetch` of `/`, `/item?id=8863`, `/news` and `/user?id=pg` all returned (saved in `tests/fixtures/hn/headers.txt`):

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://cdnjs.cloudflare.com/; frame-src 'self' https://www.google.com/recaptcha/; style-src 'self' 'unsafe-inline'; img-src 'self' https://account.ycombinator.com; frame-ancestors 'self'
X-Frame-Options: DENY
Referrer-Policy: origin
X-Content-Type-Options: nosniff
```

Consequences for a page script: `img-src` blocks remote, `data:` and `blob:` images; `default-src 'self'` covers `font-src`, `media-src`, `connect-src`; `frame-src` blocks arbitrary frames; inline styles are allowed (`style-src 'unsafe-inline'`). HN itself cannot be framed (irrelevant: we render comments ourselves).

## How we tested

A throwaway probe (since removed from the repo) launched the installed Chrome (159.0.8154.59, Windows 11, new headless) with a throwaway profile, loads the built extension with `puppeteer-core` (`enableExtensions`, which uses `Extensions.loadUnpacked`), opens one real HN page per configuration, and the content script runs `src/features/reader/csp-probe.ts` when the URL hash is `#nw-csp-probe`. The probe creates elements in the Shadow DOM and records `load`/`error` plus `securitypolicyviolation` events. Requests to the fake host `nw-probe.invalid` are fulfilled locally by request interception, so no third-party traffic occurs; the only real requests are the HN page itself and one Algolia API call. A control runs the same loads from the page's main world to prove that the CSP is actually enforced and that the DNR rules change it.

Configurations: A = no relaxation (HN's CSP as served), B = `hn_csp` ruleset (img/font/media relaxed), C = `hn_csp_frames` ruleset (B plus `frame-src https:`).

## Results (verified by test; Chrome 159, content script in its isolated world)

| Load started by the content script                                     | A: as served          | B: `hn_csp` | C: `hn_csp_frames` |
| ---------------------------------------------------------------------- | --------------------- | ----------- | ------------------ |
| `img.src` remote https / data: / blob: / extension URL                 | loaded                | loaded      | loaded             |
| `iframe.src` remote https                                              | loaded                | loaded      | loaded             |
| `iframe` to extension page (web_accessible_resources)                  | loaded, script ran    | same        | same               |
| `<img>` inside `innerHTML` (HTML parser path)                          | not blocked           | not blocked | not blocked        |
| `FontFace()` and document-scope `@font-face` (remote or extension URL) | not blocked           | not blocked | not blocked        |
| `<style>` in shadow root; `adoptedStyleSheets`                         | applied               | applied     | applied            |
| `fetch()` to `hn.algolia.com` (host permission)                        | 200                   | 200         | 200                |
| **CSS `background-image: url(https://...)`**                           | **blocked (img-src)** | not blocked | not blocked        |
| **CSS `background-image: url(data:...)`**                              | **blocked (img-src)** | not blocked | not blocked        |
| CSS `background-image: url(chrome-extension://...)`                    | not blocked           | not blocked | not blocked        |

Control (same loads from the page's main world): in A the page CSP blocked remote `img`, `data:`, `blob:` and remote `iframe` and fonts; in B images were allowed but frames and fonts still blocked; in C frames were allowed too. So the CSP is enforced, and the DNR rulesets change it exactly as designed. (CDP reports the raw network header, not the DNR-modified one, so the header dump in the driver output looks identical across configurations; the control is the real evidence.)

### The finding that changes the plan

In Chrome 159, resource loads that a content script starts through script or the HTML parser (`img.src`, `iframe.src`, `innerHTML` images, `FontFace`) are **not** subject to the page's CSP: the content script's isolated world is exempt. Loads started by the style engine from CSS (`background-image`, and by extension `mask-image`, `border-image`, `list-style-image`, `content: url()`) **are** blocked when the URL is remote or `data:`. Extension-origin URLs are not blocked either way.

Not verified: the other CSS image properties (inferred from `background-image`, not run), images in `srcset`/`<picture>`, `<video poster>`, workers, and real third-party sites (probe-host responses were synthesized). The font tests show "no CSP violation", not "a font rendered", because the intercepted body was not a valid font.

## What is documentation versus test

- Tested above: everything in the table, on one Chrome build and OS, headless.
- From research and not re-verified here: the claim that `chrome-extension:` URLs bypass page CSP "normally" (consistent with our test), that the isolated-world exemption is intended behaviour (our test shows it today; the research marked this [M]), that `declarativeNetRequestWithHostAccess` has no install warning, DNR limits, and that about half of linked sites send XFO or `frame-ancestors`. No Chrome documentation pages were fetched this session (the brief limits network use to npm and public HN pages), so the isolated-world exemption should be treated as **observed Chromium behaviour, not a documented guarantee**.

## Recommendation

**Keep HN's CSP relaxed with a narrow static DNR rule (option A), and also follow rules that work without it.**

1. Ship `rules/hn-csp.json` enabled by default (`modifyHeaders` on `news.ycombinator.com` `main_frame`, `set` the CSP header to HN's own policy plus `img-src https: data: blob:`, `font-src 'self' data:`, `media-src https: blob:`). `script-src`, `default-src`, `style-src` and `frame-ancestors` are byte-identical to HN's, so no script surface is added. Reason: CSS-initiated image loads are blocked today, the script-initiated exemption is undocumented and could narrow, and the rule is one entry. Cost: reviewers see "modifies a site's CSP", limited to the one site we restyle; disclose it in the listing.
2. Keep `rules/hn-csp-frames.json` (adds `frame-src https:`) **disabled** as a fallback and for the opt-in live-frame feature. Today content-script iframes load without it. It is switched with `setCspMode()` (`src/features/reader/csp-mode.ts`) via the background message `headers.csp-mode`, driven by `settings.reader.allowHeaderRelax`. The two rulesets modify the same header, so exactly one is ever enabled.
3. UI rules for all teams, so the UI works even if DNR is off or the exemption narrows: render images as `<img>` elements (not CSS backgrounds); use extension URLs (`web_accessible_resources`) for bundled icons and CSS images; register fonts through `FontFace`/document-scope `@font-face` pointing at extension URLs (note: `@font-face` inside a shadow root does not work, it must be in document scope); keep all network I/O in the background/offscreen, not in the page.
4. Do not use option B (extension-origin iframe for the whole UI) now: it works (the extension frame loaded and ran, probe `frame-ext-ok`), but adds bridging cost (sizing, focus, keyboard, history) for no gain. It is the contingency if Chromium ever stops exempting content scripts AND DNR is rejected in review.
5. Do not use option C (fetch images as blobs via the background): `blob:` and `data:` images already load from the content script today, and under a CSP regression they would be blocked again unless DNR allows them, so blobs add no robustness over the rule.

## Drift protection

HN could change its policy; our rule `set`s a stale copy if it does. `npm run check:csp` (`scripts/check-hn-csp.mjs`) compares the live header to `HN_CSP_OBSERVED` in `scripts/build-csp-rules.mjs` and exits 1 on drift. After review, update the constant and run `npm run rules` to regenerate both rule files. `src/features/reader/hn-csp-rules.test.ts` asserts that the rule files differ from the captured header only in the directives we intend to relax.

## Confidence

- High (tested): HN's headers; that the DNR rule changes the enforced policy; that content-script `img`/`iframe`/`FontFace`/`fetch`/`innerHTML` loads work with or without it on Chrome 159; that CSS background images are blocked without it.
- Medium: longevity of the isolated-world exemption (Chromium behaviour; could change; mitigated by the rule and by the UI rules).
- Not tested: other Chrome versions or platforms, headed mode, real third-party framing (XFO/`frame-ancestors`, cookies in 3P frames; see research 9A.2), Web Store review outcome for the header modification.

## Related residuals

- Live frames of third-party pages additionally hit the target site's own XFO / `frame-ancestors`, which needs JIT session rules, not covered here. `HeaderRule` in `src/core/adapters.ts` and the `headers.frame-unlock` message are the contract for that; Phase 1 agent D implements it.
- HN also sets `Referrer-Policy: origin`; unaffected.
