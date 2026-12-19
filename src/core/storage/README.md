# core/storage

**Purpose.** The IndexedDB implementation of `StorageAdapter` (via `idb`): stores for stories, threads, articles, summaries, read state, jobs, blobs, filters, notes, lists; gzip for large bodies; LRU eviction with pinning; the durable job queue with leases; backup export/import; schema migrations.

**Public API intent.** `openStorage(opts): Promise<StorageAdapter>` plus `createSettingsStore()` backed by `chrome.storage` (injected, not imported, so the module stays testable). Must satisfy the same behavioural tests as `core/testing/MemoryStorage`; share a contract test suite between them.
