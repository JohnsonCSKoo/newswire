# features/offline

**Purpose.** Bulk-cache feeds, threads and article bodies; background refresh using `updates` for invalidation; the job pump (claim, run handlers, heartbeat, budget); offline full-text search (MiniSearch behind `SearchBackend`) and index persistence.

**Public API intent.** `createJobPump(services, registry)`, job handlers for `fetch-thread`, `fetch-feed`, `refresh`, `index`; `createSearch(services): SearchBackend`; `cacheFeed(feed)`, `cacheStory(id)`, `searchOffline(query, filters)`. Long runs execute in the offscreen document; the service worker only coordinates.
