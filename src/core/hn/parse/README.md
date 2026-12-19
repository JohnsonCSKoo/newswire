# core/hn/parse

**Purpose.** Turn HN's server-rendered HTML (live `Document` or a string) into the `ParsedPage` model in `core/types.ts`: feeds, item pages with the full comment tree, user pages, submitted/threads/newcomments pages, the logged-in `Viewer`, and opaque action links (vote/fave/hide/flag/reply) captured exactly as found.

**Public API intent.** `createParser(): HnParser` (see `core/services.ts`), plus `parseHtml`/`parseDocument` helpers. Pure, synchronous, no network, no `chrome.*`. Never throws on layout drift: returns `warnings`. Guarded by fixture tests in `tests/fixtures/hn/*` and a layout-drift canary. Comment depth comes from `td.ind[indent]`; sanitise comment HTML at parse time.
