# features/topics

**Purpose.** Tags feed stories with topics (AI, Security, Space, ...) through the AI provider set up for summaries, so the feed can show and filter by them. Off by default.

**How.** `createTopicClassifier` sends numbered titles and site names in batches of 15 through `TextGenerator`, reads back JSON, keeps only known topics (two per story at most) and caches the result per story in `storage.meta`. Turning topics on or off only changes what is shown; adding a topic makes stories be tagged again.

**Credit.** The built-in topic list comes from [Harmonic for Hacker News](https://github.com/SimonHalvdansson/Harmonic-HN) (Apache License 2.0), which sorts stories with an on-device embedding model.
