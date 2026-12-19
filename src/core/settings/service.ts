/**
 * `SettingsService`: high-level coordinator over `SettingsStore` handling
 * load + migration, validation, patching, user preset CRUD, and change subscriptions.
 */

import type { Clock, SettingsStore, Unsubscribe } from '../adapters';
import type { Preset, Settings, SettingsGroupId, SettingsPatch } from '../types';
import { DEFAULT_PRESET_ID, defaultSettings } from './defaults';
import { deepClone, fail, issue, ok, type Result } from './issues';
import { migrateSettings } from './migrations';
import { isBuiltinPresetId } from './presets';
import { resolveEffective, type EffectiveConfig } from './resolve';
import { validatePreset, validateSettings } from './validate';

export interface SettingsServiceOptions {
  store: SettingsStore;
  clock?: Pick<Clock, 'now'>;
}

export class SettingsService {
  private readonly store: SettingsStore;
  private readonly now: () => number;

  constructor(opts: SettingsServiceOptions) {
    this.store = opts.store;
    this.now = opts.clock ? () => opts.clock!.now() : () => 0;
  }

  /** Loads persisted settings, running schema migrations if needed. */
  async load(): Promise<Settings> {
    const raw = await this.store.get();
    const { settings } = migrateSettings(raw, this.now());
    return settings;
  }

  /** Loads and resolves effective settings, preset, CSS vars, and active custom CSS. */
  async getEffective(scheme?: 'light' | 'dark'): Promise<EffectiveConfig> {
    const settings = await this.load();
    return resolveEffective(settings, scheme);
  }

  /** Validates and persists a complete `Settings` object. */
  async save(next: Settings): Promise<Result<Settings>> {
    const stamped: Settings = {
      ...deepClone(next),
      updatedAt: this.now() || next.updatedAt || 0,
    };
    const validated = validateSettings(stamped);
    if (!validated.ok) return validated;
    await this.store.set(validated.value);
    return ok(validated.value, validated.warnings);
  }

  /** Merges a sparse `SettingsPatch` into `overrides`, validates, and persists. */
  async patch(delta: SettingsPatch): Promise<Result<Settings>> {
    const current = await this.load();
    const mergedOverrides: SettingsPatch = deepClone(current.overrides);

    for (const group of Object.keys(delta) as SettingsGroupId[]) {
      const groupDelta = delta[group];
      if (!groupDelta) continue;
      const existing = (mergedOverrides[group] ?? {}) as Record<string, unknown>;
      const nextGroup: Record<string, unknown> = { ...existing };
      for (const [field, val] of Object.entries(groupDelta)) {
        if (val === undefined) {
          delete nextGroup[field];
        } else {
          nextGroup[field] = deepClone(val);
        }
      }
      if (Object.keys(nextGroup).length > 0) {
        (mergedOverrides as Record<string, unknown>)[group] = nextGroup;
      } else {
        delete (mergedOverrides as Record<string, unknown>)[group];
      }
    }

    return this.save({
      ...current,
      overrides: mergedOverrides,
    });
  }

  /** Switches the active preset by id. */
  async setPreset(presetId: string): Promise<Result<Settings>> {
    const current = await this.load();
    const exists =
      isBuiltinPresetId(presetId) || current.userPresets.some((p) => p.id === presetId);
    if (!exists) {
      return fail([issue('not-found', 'appearance.presetId', `Preset "${presetId}" not found.`)]);
    }
    return this.patch({ appearance: { presetId } });
  }

  /** Adds or updates a user preset (built-in presets cannot be overwritten). */
  async upsertUserPreset(preset: Preset): Promise<Result<Settings>> {
    if (isBuiltinPresetId(preset.id)) {
      return fail([
        issue(
          'builtin-immutable',
          'preset.id',
          `Cannot modify built-in preset "${preset.id}"; duplicate it with a new id instead.`,
        ),
      ]);
    }
    const validatedPreset = validatePreset(
      { ...preset, builtin: false },
      { checkContrast: true, allowBuiltinId: false },
    );
    if (!validatedPreset.ok) return fail(validatedPreset.errors, validatedPreset.warnings);

    const current = await this.load();
    const nextPresets = current.userPresets.filter((p) => p.id !== validatedPreset.value.id);
    nextPresets.push({
      ...validatedPreset.value,
      builtin: false,
      updatedAt: this.now() || validatedPreset.value.updatedAt || 0,
    });

    return this.save({
      ...current,
      userPresets: nextPresets,
    });
  }

  /** Deletes a user preset by id. If it was active, falls back to the default preset. */
  async deleteUserPreset(presetId: string): Promise<Result<Settings>> {
    if (isBuiltinPresetId(presetId)) {
      return fail([
        issue('builtin-immutable', 'preset.id', `Cannot delete built-in preset "${presetId}".`),
      ]);
    }
    const current = await this.load();
    const exists = current.userPresets.some((p) => p.id === presetId);
    if (!exists) {
      return fail([issue('not-found', 'preset.id', `User preset "${presetId}" not found.`)]);
    }

    const nextPresets = current.userPresets.filter((p) => p.id !== presetId);
    const nextOverrides = deepClone(current.overrides);
    if (nextOverrides.appearance?.presetId === presetId) {
      nextOverrides.appearance = {
        ...nextOverrides.appearance,
        presetId: DEFAULT_PRESET_ID,
      };
    }

    return this.save({
      ...current,
      userPresets: nextPresets,
      overrides: nextOverrides,
    });
  }

  /** Resets all settings to defaults and persists. */
  async reset(): Promise<Settings> {
    const fresh = defaultSettings(this.now());
    await this.store.set(fresh);
    return fresh;
  }

  /** Subscribes to cross-context settings changes, migrating incoming payloads. */
  subscribe(cb: (settings: Settings) => void): Unsubscribe {
    return this.store.subscribe((raw) => {
      const { settings } = migrateSettings(raw, this.now());
      cb(settings);
    });
  }
}
