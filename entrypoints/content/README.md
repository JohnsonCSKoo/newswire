# entrypoints/content

Content script for `https://news.ycombinator.com/*`, `document_start`. Mounts a Shadow DOM host (`#newswire-root`) under `<html>` and renders the Preact app into it.

Rules: no `chrome.*` calls outside a thin wiring layer; use `PlatformAdapter` and `core/messages.ts`. HN action requests (vote, fave, reply) are sent from here with `credentials: 'include'` using opaque links parsed from the page. Never construct HN action URLs.
