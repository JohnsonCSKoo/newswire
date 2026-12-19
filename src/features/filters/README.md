# features/filters

**Purpose.** Mute/filter engine (keyword, domain, user; "collapse, don't remove"), per-user tags and notes, saved lists and saved queries, time-window and points-per-hour sorting, triage views.

**Public API intent.** `evaluate(rules, item): FilterDecision` (pure, fast, compiled rules cached), `compileRules(rules)`, CRUD helpers over `StorageAdapter.filters/userNotes/lists/savedQueries`. Pure logic first, UI lives in `ui/`.
