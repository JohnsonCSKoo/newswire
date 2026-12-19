# core/hn/api

**Purpose.** Clients for Algolia (`items/:id`, search) and Firebase (story lists, `updates`, user submissions) that return `Story`/`Thread`/`User`. Includes rate limiting (Algolia 10k req/h/IP), retries with backoff, request dedupe, short-lived caching, and the Algolia-vs-Firebase ordering/staleness reconciliation.

**Public API intent.** `createHnApi(deps: { net: NetAdapter; clock: Clock }): HnApi` (see `core/services.ts`). Takes a `NetAdapter`, never calls `fetch` directly. Flattens Algolia's recursive tree to `Comment[]` in DFS order, merges rank order from Firebase `kids` where it matters, detects stale copies via `descendants` mismatch.
