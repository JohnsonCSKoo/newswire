# core/settings

**Purpose.** Settings schema defaults, built-in presets (Dense Grid, Classic+, Field Atlas, Star Atlas, Ruled Inlay, Factory Catalog, High-contrast/E-ink, Focus), validation (WCAG AA contrast enforced at save for custom themes), versioned migrations, preset share/import/export, and resolution of `preset + overrides` into effective values.

**Public API intent.** `defaultSettings()`, `BUILTIN_PRESETS`, `migrateSettings(raw)`, `resolveEffective(settings): EffectiveConfig`, `validatePreset(p)`, `exportPreset/importPreset`, and a `SettingsService` built on `StorageAdapter.settings` with change subscription. Keep the synced payload under 100 KB; secrets never live here.
