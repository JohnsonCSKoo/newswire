# ui/feed

**Purpose.** Rendering of story lists (list/cards/table layouts), row actions, keyboard navigation (j/k, open, vote, hide), read tracking, new-comment badges, auto-hide-read, filter application, loading/empty/error states.

**Public API intent.** `<FeedView page={FeedPage} />`, `useFeedKeyboard()`, feed-level selectors. Consumes `ParsedPage`, `Settings`-derived effective config and `FilterRule`s; performs HN actions through opaque `ItemActions` from the content script.
