/**
 * Shareable preset export/import and full settings backup/restore.
 * Guarantees that secrets and API keys are NEVER exported or imported here.
 */

import type {
  AiProviderId,
  EpochMs,
  Preset,
  PresetExport,
  Settings,
  SettingsBackup,
  SettingsGroupId,
  SettingsPatch,
} from '../types';
import { CURRENT_SCHEMA_VERSION } from './defaults';
import {
  FORBIDDEN_KEYS,
  deepClone,
  fail,
  isPlainObject,
  issue,
  ok,
  type Result,
  type SettingsIssue,
} from './issues';
import { migrateSettings } from './migrations';
import { LEGACY_PRESET_ALIASES, isBuiltinPresetId } from './presets';
import { isPresettableField } from './registry';
import {
  validatePreset,
  validatePresetExport,
  validateSettings,
  validateSettingsBackup,
} from './validate';

const FORBIDDEN_EXPORT_KEYS = new Set([
  'secrets',
  'apikeys',
  'api_keys',
  'apikey',
  'api_key',
  'password',
  'auth',
  'authtoken',
  'auth_token',
  'accesstoken',
  'access_token',
  'cookie',
  'cookies',
]);

/** Deep-strips any secret/credential keys before serialization. */
function scrubSecrets<T>(value: T): T {
  const cloned = deepClone(value);
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isPlainObject(node)) return;
    for (const key of Object.keys(node)) {
      if (FORBIDDEN_KEYS.has(key) || FORBIDDEN_EXPORT_KEYS.has(key.toLowerCase())) {
        delete node[key];
      } else {
        walk(node[key]);
      }
    }
  };
  walk(cloned);
  return cloned;
}

/** An active preset is merged with every user override; only preset fields can be imported. */
function presettableOnly(patch: SettingsPatch): SettingsPatch {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [group, values] of Object.entries(patch)) {
    const kept = Object.entries(values ?? {}).filter(([field]) =>
      isPresettableField(group as SettingsGroupId, field),
    );
    if (kept.length > 0) out[group] = Object.fromEntries(kept);
  }
  return out as SettingsPatch;
}

/** Creates a shareable `PresetExport` envelope for one preset. */
export function exportPreset(preset: Preset, now: EpochMs = 0): PresetExport {
  const clean = scrubSecrets(preset);
  clean.settings = presettableOnly(clean.settings);
  // Exported presets are shareable copies, never marked as immutable built-ins
  const shareable: Preset = {
    ...clean,
    schema: 1,
    builtin: false,
  };

  return {
    format: 'newswire.preset',
    version: 1,
    exportedAt: now,
    preset: shareable,
  };
}

/** Serializes a preset export to formatted JSON. */
export function serializePresetExport(preset: Preset, now: EpochMs = 0): string {
  return JSON.stringify(exportPreset(preset, now), null, 2);
}

function resolveUniquePresetId(baseId: string, existingIds: ReadonlySet<string>): string {
  // A user preset under a retired built-in id would take over that id's alias.
  const isFree = (id: string) =>
    !existingIds.has(id) && !isBuiltinPresetId(id) && !Object.hasOwn(LEGACY_PRESET_ALIASES, id);
  const sanitized =
    baseId
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'custom-preset';

  if (isFree(sanitized)) {
    return sanitized;
  }

  let candidate = `${sanitized}-custom`;
  if (isFree(candidate)) {
    return candidate;
  }

  for (let i = 2; i < 1000; i++) {
    candidate = `${sanitized}-${i}`;
    if (isFree(candidate)) {
      return candidate;
    }
  }

  return `${sanitized}-${Date.now().toString(36)}`;
}

export interface ImportPresetOptions {
  existingIds?: readonly string[];
  now?: EpochMs;
}

/**
 * Parses and validates an imported preset (either a `PresetExport` JSON string/object
 * or a bare `Preset` object). Enforces custom CSS safety and WCAG AA contrast,
 * and resolves built-in or duplicate ID collisions automatically.
 */
export function importPreset(
  input: string | unknown,
  opts: ImportPresetOptions = {},
): Result<Preset> {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return fail([issue('invalid-format', 'import', 'Invalid JSON in preset import.')]);
    }
  }

  if (!isPlainObject(parsed)) {
    return fail([issue('invalid-format', 'import', 'Preset import must be a JSON object.')]);
  }

  const scrubbed = scrubSecrets(parsed);
  let presetResult: Result<Preset>;

  if (scrubbed.format === 'newswire.preset') {
    const envRes = validatePresetExport(scrubbed);
    if (!envRes.ok) return fail(envRes.errors, envRes.warnings);
    presetResult = ok(envRes.value.preset, envRes.warnings);
  } else {
    presetResult = validatePreset(scrubbed, {
      checkContrast: true,
      allowBuiltinId: true,
      path: 'preset',
    });
  }

  if (!presetResult.ok) return presetResult;

  const existing = new Set(opts.existingIds ?? []);
  const now = opts.now ?? 0;
  const original = presetResult.value;
  const resolvedId = resolveUniquePresetId(original.id, existing);

  const imported: Preset = {
    ...original,
    schema: 1,
    id: resolvedId,
    builtin: false,
    ...(resolvedId !== original.id && !original.baseId ? { baseId: original.id } : {}),
    updatedAt: now || original.updatedAt || 0,
  };

  return ok(imported, presetResult.warnings);
}

/**
 * Exports settings (`overrides` + `userPresets`) as a `SettingsBackup` envelope.
 * Explicitly strips any secrets/API keys so they are never exported.
 */
export function exportSettings(settings: Settings, now: EpochMs = 0): SettingsBackup {
  const cleanOverrides = scrubSecrets(settings.overrides);
  const cleanPresets = scrubSecrets(settings.userPresets).map((p) => ({
    ...p,
    builtin: false,
  }));

  return {
    format: 'newswire.settings',
    version: 1,
    exportedAt: now,
    schemaVersion: settings.schemaVersion || CURRENT_SCHEMA_VERSION,
    settings: {
      overrides: cleanOverrides,
      userPresets: cleanPresets,
    },
  };
}

/** Serializes a settings backup to formatted JSON. */
export function serializeSettingsBackup(settings: Settings, now: EpochMs = 0): string {
  return JSON.stringify(exportSettings(settings, now), null, 2);
}

/**
 * Imports settings from a `SettingsBackup` JSON string/object (or raw `Settings`).
 * Runs migrations, strips any secret fields, and validates schema, CSS, contrast,
 * and `chrome.storage.sync` byte-size limits.
 */
export function importSettings(input: string | unknown, now: EpochMs = 0): Result<Settings> {
  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return fail([issue('invalid-format', 'import', 'Invalid JSON in settings import.')]);
    }
  }

  if (!isPlainObject(parsed)) {
    return fail([issue('invalid-format', 'import', 'Settings import must be a JSON object.')]);
  }

  const scrubbed = scrubSecrets(parsed);
  let candidateRaw: Record<string, unknown>;

  if (scrubbed.format === 'newswire.settings') {
    const backupRes = validateSettingsBackup(scrubbed);
    if (!backupRes.ok) return fail(backupRes.errors, backupRes.warnings);
    candidateRaw = {
      schemaVersion: backupRes.value.schemaVersion,
      updatedAt: now || backupRes.value.exportedAt || 0,
      overrides: backupRes.value.settings.overrides,
      userPresets: backupRes.value.settings.userPresets,
    };
  } else {
    candidateRaw = scrubbed;
  }

  const migrated = migrateSettings(candidateRaw, now);
  const validated = validateSettings(migrated.settings);
  if (!validated.ok) return validated;

  // A shared file must not decide where the user's reading gets sent.
  const { ai } = validated.value.overrides;
  const addressWarnings: SettingsIssue[] = [];
  if (
    ai?.ollamaBaseUrl &&
    !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/i.test(ai.ollamaBaseUrl)
  ) {
    addressWarnings.push(
      issue(
        'invalid-value',
        'ai.ollamaBaseUrl',
        `Ollama address "${ai.ollamaBaseUrl}" was not imported. Enter it yourself if you trust it.`,
      ),
    );
    delete ai.ollamaBaseUrl;
  }

  for (const [id, url] of Object.entries(ai?.baseUrls ?? {})) {
    if (!url || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(url)) continue;
    addressWarnings.push(
      issue(
        'invalid-value',
        `ai.baseUrls.${id}`,
        `Server address "${url}" was not imported. Enter it yourself if you trust it.`,
      ),
    );
    delete ai!.baseUrls![id as AiProviderId];
  }

  const migrationWarnings = migrated.warnings.map((msg) => issue('corrupt', 'settings', msg));
  return ok(validated.value, [...addressWarnings, ...migrationWarnings, ...validated.warnings]);
}
