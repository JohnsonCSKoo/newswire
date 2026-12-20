/**
 * Barrel export for Newswire's settings engine (`src/core/settings`).
 */

export {
  FORBIDDEN_KEYS,
  deepClone,
  fail,
  hash32,
  isPlainObject,
  issue,
  ok,
  stableStringify,
  type IssueCode,
  type Result,
  type SettingsIssue,
} from './issues';

export {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DARK_PALETTE,
  DEFAULT_KEYMAP,
  DEFAULT_LIGHT_PALETTE,
  DEFAULT_PRESET_ID,
  DEFAULT_SETTINGS_VALUES,
  FONT_CATALOGUE,
  defaultSettings,
  defaultSettingsValues,
  isValidFontId,
  resolveFontStack,
  type FontCatalogueEntry,
} from './defaults';

export {
  isPartsMarker,
  packSettings,
  readSyncSettings,
  SETTINGS_SYNC_KEY,
  unpackSettings,
} from './sync-item';

export {
  BUILTIN_PRESETS,
  BUILTIN_PRESET_IDS,
  LEGACY_PRESET_ALIASES,
  duplicatePreset,
  findPreset,
  getBuiltinPreset,
  isBuiltinPresetId,
} from './presets';

export {
  SETTINGS_BY_KEY,
  SETTINGS_GROUPS,
  SETTINGS_REGISTRY,
  UNUSED_SETTINGS,
  getSettingMeta,
  getSettingsByGroup,
  isPresettableField,
  type SettingControlType,
  type SettingMeta,
  type SettingOption,
  type SettingsGroupMeta,
} from './registry';

export {
  WCAG_AAA_TEXT,
  WCAG_AA_TEXT,
  WCAG_AA_UI,
  contrastRatio,
  parseCssColor,
  parseHexColor,
  pickAccentText,
  relativeLuminance,
  validateAccentContrast,
  validatePresetContrast,
  validateThemeContrast,
  type RgbColor,
} from './contrast';

export {
  COLOR_TOKEN_TO_CSS_VAR,
  presetToCssVars,
  resolveEffective,
  resolveEffectivePreset,
  resolveSettings,
  type EffectiveConfig,
} from './resolve';

export {
  CUSTOM_CSS_MAX_BYTES,
  MAX_TOKENS_PER_MAP,
  MAX_USER_PRESETS,
  SYNC_STORAGE_CAP_BYTES,
  SYNC_STORAGE_REJECT_BYTES,
  SYNC_STORAGE_WARN_BYTES,
  checkSyncSize,
  measureUtf8Bytes,
  validateCustomCss,
  validatePreset,
  validatePresetExport,
  validateSettings,
  validateSettingsBackup,
  validateSettingsPatch,
  validateTokenMap,
  type SyncSizeCheck,
} from './validate';

export { migrateSettings, type MigrationResult } from './migrations';

export {
  exportPreset,
  exportSettings,
  importPreset,
  importSettings,
  serializePresetExport,
  serializeSettingsBackup,
  type ImportPresetOptions,
} from './io';

export { SettingsService, type SettingsServiceOptions } from './service';
