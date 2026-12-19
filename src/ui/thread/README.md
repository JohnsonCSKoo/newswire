# ui/thread

**Purpose.** Comment-thread rendering: depth lines, collapse memory, next/prev top-level and parent navigation, new-since-last-visit highlighting, auto-collapse of threads with nothing new, in-thread search, ancestor popover, virtualised rendering for huge trees.

**Public API intent.** `<ThreadView thread={Thread} readState={ReadState} />`, `useThreadKeyboard()`, `computeNewComments(thread, readState)` (pure). Never injects comment HTML outside the Shadow DOM; bodies are already sanitised by the parser.
