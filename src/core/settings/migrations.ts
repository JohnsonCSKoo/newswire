/**
 * Versioned schema migrations for persisted `Settings`.
 * Pure and deterministic: never throws on corrupt or legacy payloads.
 */

import type { EpochMs, Preset, Settings, SettingsPatch } from '../types';
import { CURRENT_SCHEMA_VERSION, defaultSettings } from './defaults';
import { FORBIDDEN_KEYS, deepClone, isPlainObject } from './issues';
import { isBuiltinPresetId } from './presets';

export interface MigrationResult {
  settings: Settings;
  migrated: boolean;
  warnings: string[];
}

const SECRET_FIELD_NAMES = new Set([
  'secrets',
  'apikeys',
  'api_keys',
  'apikey',
  'api_key',
  'token',
  'tokens_secret',
  'password',
  'auth',
]);

/** Recursively strips any accidentally persisted secret/token fields and records warnings. */
function stripSecretFields(obj: Record<string, unknown>, warnings: string[], path = ''): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_KEYS.has(key)) {
      delete obj[key];
      continue;
    }
    const lower = key.toLowerCase();
    // Do not strip Preset.tokens (which holds CSS design tokens)
    if (SECRET_FIELD_NAMES.has(lower)) {
      delete obj[key];
      warnings.push(`Stripped secret field "${path ? `${path}.${key}` : key}" from settings.`);
      continue;
    }
    const val = obj[key];
    if (isPlainObject(val)) {
      stripSecretFields(val, warnings, path ? `${path}.${key}` : key);
    } else if (Array.isArray(val)) {
      val.forEach((item, idx) => {
        if (isPlainObject(item)) {
          stripSecretFields(item, warnings, `${path ? `${path}.${key}` : key}[${idx}]`);
        }
      });
    }
  }
}

/**
 * A preset the user made may share its id with a built-in added by a later release.
 * Validation rejects that, which would block every later save, so the user's copy is renamed.
 */
function renameCollidingPresets(
  presets: Preset[],
  overrides: SettingsPatch,
  warnings: string[],
): { presets: Preset[]; overrides: SettingsPatch } {
  if (!presets.some((p) => isBuiltinPresetId(p?.id))) return { presets, overrides };
  const taken = new Set(presets.map((p) => p?.id));
  const renamed = new Map<string, string>();
  const nextPresets = presets.map((preset) => {
    if (!isBuiltinPresetId(preset?.id) || renamed.has(preset.id)) return preset;
    let id = `${preset.id}-custom`;
    for (let i = 2; taken.has(id); i++) id = `${preset.id}-custom-${i}`;
    taken.add(id);
    renamed.set(preset.id, id);
    warnings.push(`Renamed custom preset "${preset.id}" to "${id}"; the name is now built in.`);
    return { ...preset, id };
  });
  const activeId = renamed.get(overrides.appearance?.presetId ?? '');
  return {
    presets: nextPresets,
    overrides: activeId
      ? { ...overrides, appearance: { ...overrides.appearance, presetId: activeId } }
      : overrides,
  };
}

type MigrationStep = (data: Record<string, unknown>, warnings: string[]) => Record<string, unknown>;

/**
 * Step-by-step migration registry keyed by source schemaVersion.
 * - `0 -> 1`: converts pre-v1/flat payloads (e.g. `{ presetId, overrides, userPresets }`)
 *   into the v1 `{ schemaVersion: 1, updatedAt, userPresets, overrides }` shape.
 */
const MIGRATIONS: Readonly<Record<number, MigrationStep>> = {
  0: (raw, warnings) => {
    const overrides: SettingsPatch = isPlainObject(raw.overrides)
      ? (deepClone(raw.overrides) as SettingsPatch)
      : {};

    // Legacy top-level `presetId` or `activePresetId`
    const legacyPresetId =
      typeof raw.presetId === 'string'
        ? raw.presetId
        : typeof raw.activePresetId === 'string'
          ? raw.activePresetId
          : undefined;
    if (legacyPresetId && !overrides.appearance?.presetId) {
      overrides.appearance = { ...(overrides.appearance ?? {}), presetId: legacyPresetId };
      warnings.push(
        `Migrated legacy presetId "${legacyPresetId}" into overrides.appearance.presetId.`,
      );
    }

    // Legacy top-level `theme` / `density` / `customCss`
    if (typeof raw.themeMode === 'string' && !overrides.appearance?.themeMode) {
      overrides.appearance = {
        ...(overrides.appearance ?? {}),
        themeMode: raw.themeMode as 'light' | 'dark' | 'auto',
      };
    }
    if (typeof raw.customCss === 'string' && !overrides.advanced?.customCss) {
      overrides.advanced = {
        ...(overrides.advanced ?? {}),
        customCssEnabled: raw.customCss.trim().length > 0,
        customCss: raw.customCss,
      };
    }

    const userPresets: Preset[] = Array.isArray(raw.userPresets)
      ? (deepClone(raw.userPresets) as Preset[])
      : [];

    return {
      schemaVersion: 1,
      updatedAt:
        typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
      userPresets,
      overrides,
    };
  },
};

/**
 * Migrates raw persisted settings data to `CURRENT_SCHEMA_VERSION`.
 * Returns clean defaults if input is absent or corrupt.
 */
export function migrateSettings(raw: unknown, now: EpochMs = 0): MigrationResult {
  if (raw === null || raw === undefined) {
    return { settings: defaultSettings(now), migrated: false, warnings: [] };
  }

  if (!isPlainObject(raw)) {
    return {
      settings: defaultSettings(now),
      migrated: true,
      warnings: ['Persisted settings were not an object; reset to defaults.'],
    };
  }

  const warnings: string[] = [];
  let current: Record<string, unknown> = deepClone(raw);
  stripSecretFields(current, warnings);

  let version =
    typeof current.schemaVersion === 'number' && Number.isInteger(current.schemaVersion)
      ? current.schemaVersion
      : 0;

  let migrated = false;

  if (version < 0) {
    warnings.push(`Invalid negative schemaVersion (${version}); treating as version 0.`);
    version = 0;
  }

  if (version > CURRENT_SCHEMA_VERSION) {
    warnings.push(
      `Settings schemaVersion (${version}) is newer than supported (${CURRENT_SCHEMA_VERSION}); preserving compatible fields.`,
    );
    migrated = true;
  }

  while (version < CURRENT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) {
      warnings.push(`No migration step found for schemaVersion ${version}; resetting to defaults.`);
      return { settings: defaultSettings(now), migrated: true, warnings };
    }
    current = step(current, warnings);
    version += 1;
    migrated = true;
  }

  const normalizedOverrides = isPlainObject(current.overrides)
    ? (current.overrides as SettingsPatch)
    : {};
  const normalizedUserPresets = Array.isArray(current.userPresets)
    ? (current.userPresets as Preset[])
    : [];
  const updatedAt =
    typeof current.updatedAt === 'number' &&
    Number.isFinite(current.updatedAt) &&
    current.updatedAt >= 0
      ? current.updatedAt
      : now;

  if (!isPlainObject(current.overrides) && current.overrides !== undefined) {
    warnings.push('Invalid overrides field in settings; reset overrides to empty.');
    migrated = true;
  }
  if (!Array.isArray(current.userPresets) && current.userPresets !== undefined) {
    warnings.push('Invalid userPresets field in settings; reset userPresets to empty.');
    migrated = true;
  }

  const unique = renameCollidingPresets(normalizedUserPresets, normalizedOverrides, warnings);
  if (unique.presets !== normalizedUserPresets) migrated = true;

  const settings: Settings = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    updatedAt: migrated && now > 0 ? now : updatedAt,
    userPresets: unique.presets,
    overrides: unique.overrides,
  };

  return { settings, migrated, warnings };
}
