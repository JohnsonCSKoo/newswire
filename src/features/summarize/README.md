# features/summarize

**Purpose.** Optional AI summaries of articles and comment threads with comment-ID citations: provider implementations (Chrome built-in Summarizer, Ollama, llama.cpp, custom OpenAI-compatible servers, and bring-your-own-key cloud providers), prompt templates and versions, breadth-first thread chunking with quick/full modes and bad-part retries, long-article chunking for local models, prompt-injection hygiene, and a content-hash cache.

**Public API intent.** `createSummarizer(services): Summarizer` (see `core/services.ts`). Host permissions per provider are requested at runtime through `PlatformAdapter.permissions`. API keys come from `SettingsStore.getSecrets()` and never leave the device. `cached()` / `summary.cached` read only local storage and never call a model or the network.
