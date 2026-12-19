# entrypoints/background

MV3 service worker. Registers all listeners synchronously at top level, owns alarms and notifications routing, creates the offscreen document on demand, and answers typed requests from `core/messages.ts`.

It must hold no durable state in memory; anything that must survive a restart goes through `StorageAdapter` (job queue, settings).
