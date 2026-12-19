# entrypoints/offscreen

The single offscreen document. Hosts the job pump, article extraction (needs a DOM), JSON flattening of large Algolia payloads and the search index. Created by the service worker via `PlatformAdapter.offscreen.ensure`; reports progress with `runtime.sendMessage` events.

Page is `offscreen.html` (an unlisted page; not in the manifest). It cannot use any `chrome.*` API other than `chrome.runtime`.
