# features/summarize

**Purpose.** Optional AI summaries of articles and comment threads with comment-ID citations: provider implementations (Chrome built-in Summarizer, bring-your-own-key cloud providers, Ollama), prompt templates and versions, thread chunking, prompt-injection hygiene, and a content-hash cache.

**Public API intent.** `createSummarizer(services): Summarizer` (see `core/services.ts`). Host permissions per provider are requested at runtime through `PlatformAdapter.permissions`. API keys come from `SettingsStore.getSecrets()` and never leave the device.
