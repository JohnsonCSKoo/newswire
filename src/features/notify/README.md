# features/notify

**Purpose.** Reply notifications: poll the user's recent comments/stories via Firebase and Algolia on a `chrome.alarms` schedule, diff child counts against the `seen` record, and raise notifications that deep-link to the comment.

**Public API intent.** `registerNotifyJobs(registry)` (handler for `poll-replies`), `startPolling(platform, settings)`, `diffReplies(prev, next)`. No long-lived streams in the service worker.
