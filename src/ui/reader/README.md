# ui/reader

**Purpose.** In-page reading surfaces: resizable split view (article | comments) with accessible separator, inline Reddit-style expansion, reader pane rendering `ArticleDoc` in a nested shadow root, special-handler views (video card, repo card, PDF, image), side-panel host.

**Public API intent.** `<SplitView>`, `<ArticlePane doc={ArticleDoc} />`, `<InlineReader storyId />`, `useReadingLadder()`. Talks to the background via `core/messages.ts` only; frames are created only from a user click, one live frame at a time.
