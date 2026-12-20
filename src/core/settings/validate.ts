/**
 * Validation & sanitization for Settings, Presets, PresetExport, SettingsBackup,
 * custom CSS, tokens, and chrome.storage.sync byte-size budget.
 */

import type {
  Preset,
  PresetExport,
  Settings,
  SettingsBackup,
  SettingsGroupId,
  SettingsPatch,
  TokenMap,
} from '../types';
import { parseCssColor, validateAccentContrast, validatePresetContrast } from './contrast';
import { CURRENT_SCHEMA_VERSION, isValidFontId } from './defaults';
import {
  FORBIDDEN_KEYS,
  fail,
  isPlainObject,
  issue,
  ok,
  type Result,
  type SettingsIssue,
} from './issues';
import { isBuiltinPresetId } from './presets';
import { SETTINGS_GROUPS, getSettingMeta, type SettingMeta } from './registry';

/** chrome.storage.sync hard cap is 100 KB (102,400 bytes). */
export const SYNC_STORAGE_CAP_BYTES = 100 * 1024;
export const SYNC_STORAGE_WARN_BYTES = 80 * 1024;
export const SYNC_STORAGE_REJECT_BYTES = 95 * 1024;
export const CUSTOM_CSS_MAX_BYTES = 16 * 1024;
export const MAX_USER_PRESETS = 20;
export const MAX_TOKENS_PER_MAP = 64;

const VALID_GROUPS = new Set<string>(SETTINGS_GROUPS.map((g) => g.id));
const PRESET_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;
const TOKEN_NAME_RE = /^--nw-[a-z0-9-]{1,48}$/;

const textEncoder = new TextEncoder();

/** Measures exact UTF-8 byte length of a string. */
export function measureUtf8Bytes(input: string): number {
  return textEncoder.encode(input).byteLength;
}

export interface SyncSizeCheck {
  bytes: number;
  capBytes: number;
  status: 'ok' | 'warn' | 'reject';
  issues: SettingsIssue[];
}

/** Checks serialized JSON byte size against the 100 KB `chrome.storage.sync` cap. */
export function checkSyncSize(settings: Settings): SyncSizeCheck {
  const bytes = measureUtf8Bytes(JSON.stringify(settings));
  if (bytes > SYNC_STORAGE_REJECT_BYTES) {
    return {
      bytes,
      capBytes: SYNC_STORAGE_CAP_BYTES,
      status: 'reject',
      issues: [
        issue(
          'too-large',
          'settings',
          `Settings payload is ${bytes} bytes, exceeding the ${SYNC_STORAGE_REJECT_BYTES}-byte safe sync limit (100 KB cap).`,
          { bytes, limit: SYNC_STORAGE_REJECT_BYTES, cap: SYNC_STORAGE_CAP_BYTES },
        ),
      ],
    };
  }
  if (bytes > SYNC_STORAGE_WARN_BYTES) {
    return {
      bytes,
      capBytes: SYNC_STORAGE_CAP_BYTES,
      status: 'warn',
      issues: [
        issue(
          'quota',
          'settings',
          `Settings payload is ${bytes} bytes (approaching the 100 KB sync cap; warning threshold is ${SYNC_STORAGE_WARN_BYTES} bytes).`,
          { bytes, warnAt: SYNC_STORAGE_WARN_BYTES, cap: SYNC_STORAGE_CAP_BYTES },
        ),
      ],
    };
  }
  return { bytes, capBytes: SYNC_STORAGE_CAP_BYTES, status: 'ok', issues: [] };
}

/**
 * Strips CSS block comments so hidden `@import` / `url(http...)` / `expression()`
 * cannot bypass pattern checks via comment splitting.
 */
function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

const UNSAFE_CSS_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /@import\b/i, reason: '@import rules are not allowed in custom CSS.' },
  {
    pattern: /url\((?!\s*['"]?\s*(?:#|data:(?:image\/(?:png|jpe?g|gif|webp|avif)|font\/)))/i,
    reason:
      'Remote or script url(...) references are not allowed in custom CSS. Use a data: image.',
  },
  {
    pattern: /(?:image-set|\bsrc|\bimage|cross-fade)\(/i,
    reason: 'image-set(), image(), cross-fade() and src() are not allowed in custom CSS.',
  },
  { pattern: /expression\s*\(/i, reason: 'Legacy CSS expression() is not allowed.' },
  { pattern: /-moz-binding\s*:/i, reason: '-moz-binding is not allowed.' },
  { pattern: /behavior\s*:/i, reason: 'behavior: is not allowed.' },
  { pattern: /<\/style/i, reason: 'Closing </style> tag is not allowed in custom CSS.' },
];

/**
 * Validates and sanitizes custom CSS. Rejects remote `@import`, `url(http...)`,
 * `expression()`, and payloads exceeding `CUSTOM_CSS_MAX_BYTES`.
 */
export function validateCustomCss(css: unknown, path = 'advanced.customCss'): Result<string> {
  if (typeof css !== 'string') {
    return fail([issue('invalid-value', path, 'Custom CSS must be a string.')]);
  }

  // Normalize line endings and strip NUL bytes
  const cleaned = css.replace(/\0/g, '').replace(/\r\n?/g, '\n');
  const bytes = measureUtf8Bytes(cleaned);
  if (bytes > CUSTOM_CSS_MAX_BYTES) {
    return fail([
      issue(
        'too-large',
        path,
        `Custom CSS is ${bytes} bytes, exceeding the ${CUSTOM_CSS_MAX_BYTES}-byte maximum.`,
        { bytes, maxBytes: CUSTOM_CSS_MAX_BYTES },
      ),
    ]);
  }

  const decommented = stripCssComments(cleaned);
  // Also check with every CSS escape decoded: `\75rl(` and `u\rl(` are both `url(`.
  const normalized = decommented.replace(
    /\\(?:([0-9a-fA-F]{1,6})\s?|([^\n]))/g,
    (_, hex: string | undefined, char: string | undefined) => {
      if (hex === undefined) return char ?? '';
      const cp = parseInt(hex, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
    },
  );

  const errors: SettingsIssue[] = [];
  for (const check of UNSAFE_CSS_PATTERNS) {
    if (check.pattern.test(decommented) || check.pattern.test(normalized)) {
      errors.push(issue('unsafe-css', path, check.reason));
    }
  }

  if (errors.length > 0) return fail(errors);
  return ok(cleaned);
}

/** Validates a `--nw-*` token map for safe names and values. */
export function validateTokenMap(raw: unknown, path: string): Result<TokenMap> {
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-value', path, 'Token map must be a plain object.')]);
  }

  const entries = Object.entries(raw);
  if (entries.length > MAX_TOKENS_PER_MAP) {
    return fail([
      issue(
        'too-many',
        path,
        `Token map has ${entries.length} entries; maximum is ${MAX_TOKENS_PER_MAP}.`,
      ),
    ]);
  }

  const errors: SettingsIssue[] = [];
  const out: TokenMap = {};

  for (const [k, v] of entries) {
    if (FORBIDDEN_KEYS.has(k)) {
      errors.push(issue('unsafe-token', `${path}.${k}`, `Forbidden key "${k}".`));
      continue;
    }
    if (!TOKEN_NAME_RE.test(k)) {
      errors.push(
        issue('unsafe-token', `${path}.${k}`, `Token name "${k}" must match --nw-[a-z0-9-]+.`),
      );
      continue;
    }
    if (typeof v !== 'string' || v.length === 0 || v.length > 200) {
      errors.push(
        issue(
          'invalid-value',
          `${path}.${k}`,
          'Token value must be a non-empty string (<= 200 chars).',
        ),
      );
      continue;
    }
    if (
      /[;{}<>]/.test(v) ||
      /url\s*\(/i.test(v) ||
      /expression\s*\(/i.test(v) ||
      /@import/i.test(v)
    ) {
      errors.push(
        issue('unsafe-token', `${path}.${k}`, `Token value "${v}" contains disallowed CSS syntax.`),
      );
      continue;
    }
    out[k] = v.trim();
  }

  if (errors.length > 0) return fail(errors);
  return ok(out);
}

function validateSettingField(
  meta: SettingMeta,
  value: unknown,
  path: string,
  errors: SettingsIssue[],
  warnings: SettingsIssue[],
): unknown {
  switch (meta.type) {
    case 'toggle': {
      if (typeof value !== 'boolean') {
        errors.push(issue('invalid-value', path, `${meta.label} must be a boolean.`));
      }
      return value;
    }
    case 'select': {
      if (typeof value !== 'string') {
        errors.push(issue('invalid-value', path, `${meta.label} must be a string.`));
        return value;
      }
      if (
        meta.field === 'fontUi' ||
        meta.field === 'fontHeading' ||
        meta.field === 'fontBody' ||
        meta.field === 'fontMono'
      ) {
        if (!isValidFontId(value)) {
          errors.push(issue('invalid-value', path, `Invalid font id "${value}".`));
        }
        return value;
      }
      if (meta.options && !meta.options.some((o) => o.value === value)) {
        errors.push(issue('invalid-value', path, `Invalid option "${value}" for ${meta.label}.`));
      }
      return value;
    }
    case 'slider':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push(issue('invalid-value', path, `${meta.label} must be a finite number.`));
        return value;
      }
      if (meta.min !== undefined && value < meta.min) {
        errors.push(
          issue('invalid-value', path, `${meta.label} must be >= ${meta.min} (got ${value}).`),
        );
      }
      if (meta.max !== undefined && value > meta.max) {
        errors.push(
          issue('invalid-value', path, `${meta.label} must be <= ${meta.max} (got ${value}).`),
        );
      }
      return value;
    }
    case 'color': {
      if (typeof value !== 'string') {
        errors.push(issue('invalid-value', path, `${meta.label} must be a color string.`));
        return value;
      }
      const trimmed = value.trim();
      if (trimmed !== '' && !parseCssColor(trimmed)) {
        errors.push(issue('invalid-value', path, `Invalid color "${value}" for ${meta.label}.`));
      }
      return trimmed;
    }
    case 'text': {
      if (typeof value !== 'string') {
        errors.push(issue('invalid-value', path, `${meta.label} must be a string.`));
        return value;
      }
      if (meta.key === 'advanced.customCss') {
        const cssRes = validateCustomCss(value, path);
        if (!cssRes.ok) {
          errors.push(...cssRes.errors);
          return value;
        }
        return cssRes.value;
      }
      if (meta.key === 'ai.ollamaBaseUrl' && value !== '' && !/^https?:\/\/[^\s/]/i.test(value)) {
        errors.push(issue('invalid-value', path, `${meta.label} must be an http(s) address.`));
        return value;
      }
      if (meta.maxLength !== undefined && value.length > meta.maxLength) {
        errors.push(
          issue(
            'too-large',
            path,
            `${meta.label} exceeds maximum length of ${meta.maxLength} characters.`,
          ),
        );
      }
      return value;
    }
    case 'list': {
      if (!Array.isArray(value)) {
        errors.push(issue('invalid-value', path, `${meta.label} must be an array.`));
        return value;
      }
      if (meta.maxItems !== undefined && value.length > meta.maxItems) {
        errors.push(
          issue('too-many', path, `${meta.label} allows at most ${meta.maxItems} items.`),
        );
      }
      const out: string[] = [];
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (typeof item !== 'string') {
          errors.push(issue('invalid-value', `${path}[${i}]`, 'List items must be strings.'));
          continue;
        }
        if (meta.itemOptions && !meta.itemOptions.includes(item)) {
          errors.push(issue('invalid-value', `${path}[${i}]`, `Unknown item "${item}".`));
          continue;
        }
        if (meta.field === 'depthColors' && !parseCssColor(item)) {
          errors.push(issue('invalid-value', `${path}[${i}]`, `Invalid depth color "${item}".`));
          continue;
        }
        out.push(item);
      }
      return out;
    }
    case 'record': {
      if (!isPlainObject(value)) {
        errors.push(issue('invalid-value', path, `${meta.label} must be a plain object.`));
        return value;
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (FORBIDDEN_KEYS.has(k)) {
          errors.push(issue('invalid-value', `${path}.${k}`, `Forbidden key "${k}".`));
          continue;
        }
        if (meta.recordKeyOptions && !meta.recordKeyOptions.includes(k)) {
          warnings.push(issue('unknown-field', `${path}.${k}`, `Unknown key "${k}".`));
          continue;
        }
        if (meta.recordValueOptions) {
          if (typeof v !== 'string' || !meta.recordValueOptions.includes(v)) {
            errors.push(issue('invalid-value', `${path}.${k}`, `Invalid value for "${k}".`));
            continue;
          }
        } else if (meta.key === 'keyboard.keymap') {
          if (!Array.isArray(v) || !v.every((c) => typeof c === 'string' && c.length > 0)) {
            errors.push(
              issue('invalid-value', `${path}.${k}`, `Keybinding for "${k}" must be string[].`),
            );
            continue;
          }
        } else if (meta.key === 'advanced.experiments') {
          if (typeof v !== 'boolean') {
            errors.push(
              issue('invalid-value', `${path}.${k}`, `Experiment "${k}" must be boolean.`),
            );
            continue;
          }
        } else if (meta.key === 'ai.models') {
          if (typeof v !== 'string') {
            errors.push(issue('invalid-value', `${path}.${k}`, `Model for "${k}" must be string.`));
            continue;
          }
        } else if (meta.key === 'ai.baseUrls') {
          if (typeof v !== 'string') {
            errors.push(
              issue('invalid-value', `${path}.${k}`, `Base URL for "${k}" must be a string.`),
            );
            continue;
          }
          if (v !== '' && !/^https?:\/\/[^\s/]/i.test(v)) {
            errors.push(
              issue(
                'invalid-value',
                `${path}.${k}`,
                `Base URL for "${k}" must be an http(s) address.`,
              ),
            );
            continue;
          }
        }
        out[k] = v;
      }
      return out;
    }
  }
}

/** Validates a sparse `SettingsPatch` against the settings registry. */
export function validateSettingsPatch(
  raw: unknown,
  opts: { presetOnly?: boolean; path?: string } = {},
): Result<SettingsPatch> {
  const basePath = opts.path ?? 'overrides';
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-value', basePath, 'Settings patch must be a plain object.')]);
  }

  const errors: SettingsIssue[] = [];
  const warnings: SettingsIssue[] = [];
  const out: SettingsPatch = {};

  for (const [groupKey, groupVal] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(groupKey)) {
      errors.push(
        issue('invalid-value', `${basePath}.${groupKey}`, `Forbidden key "${groupKey}".`),
      );
      continue;
    }
    if (!VALID_GROUPS.has(groupKey)) {
      warnings.push(
        issue('unknown-field', `${basePath}.${groupKey}`, `Unknown settings group "${groupKey}".`),
      );
      continue;
    }
    if (groupVal === undefined) continue;
    if (!isPlainObject(groupVal)) {
      errors.push(
        issue(
          'invalid-value',
          `${basePath}.${groupKey}`,
          `Group "${groupKey}" must be a plain object.`,
        ),
      );
      continue;
    }

    const groupId = groupKey as SettingsGroupId;
    const cleanGroup: Record<string, unknown> = {};

    for (const [fieldKey, fieldVal] of Object.entries(groupVal)) {
      if (FORBIDDEN_KEYS.has(fieldKey)) {
        errors.push(
          issue(
            'invalid-value',
            `${basePath}.${groupKey}.${fieldKey}`,
            `Forbidden key "${fieldKey}".`,
          ),
        );
        continue;
      }
      if (fieldVal === undefined) continue;

      const meta = getSettingMeta(groupId, fieldKey);
      if (!meta) {
        warnings.push(
          issue(
            'unknown-field',
            `${basePath}.${groupKey}.${fieldKey}`,
            `Unknown setting "${groupKey}.${fieldKey}".`,
          ),
        );
        continue;
      }

      if (opts.presetOnly && !meta.preset) {
        errors.push(
          issue(
            'not-presettable',
            `${basePath}.${groupKey}.${fieldKey}`,
            `Setting "${groupKey}.${fieldKey}" cannot be modified by a preset.`,
          ),
        );
        continue;
      }

      cleanGroup[fieldKey] = validateSettingField(
        meta,
        fieldVal,
        `${basePath}.${groupKey}.${fieldKey}`,
        errors,
        warnings,
      );
    }

    if (Object.keys(cleanGroup).length > 0) {
      (out as Record<string, unknown>)[groupId] = cleanGroup;
    }
  }

  // Cross-field checks
  if (
    out.offline?.highWatermarkPct !== undefined &&
    out.offline?.lowWatermarkPct !== undefined &&
    out.offline.lowWatermarkPct >= out.offline.highWatermarkPct
  ) {
    errors.push(
      issue(
        'invalid-value',
        `${basePath}.offline.lowWatermarkPct`,
        'Low watermark must be strictly less than high watermark.',
      ),
    );
  }

  if (errors.length > 0) return fail(errors, warnings);
  return ok(out, warnings);
}

/** Validates a `Preset` including schema, tokens, custom CSS, and WCAG AA contrast. */
export function validatePreset(
  raw: unknown,
  opts: { checkContrast?: boolean; allowBuiltinId?: boolean; path?: string } = {},
): Result<Preset> {
  const path = opts.path ?? 'preset';
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-format', path, 'Preset must be a plain object.')]);
  }

  const errors: SettingsIssue[] = [];
  const warnings: SettingsIssue[] = [];

  if (raw.schema !== 1) {
    errors.push(issue('unsupported-version', `${path}.schema`, 'Preset schema must be 1.'));
  }

  if (typeof raw.id !== 'string' || !PRESET_ID_RE.test(raw.id)) {
    errors.push(
      issue(
        'invalid-value',
        `${path}.id`,
        'Preset id must be 1–64 lowercase alphanumeric/hyphen/underscore characters.',
      ),
    );
  } else if (!opts.allowBuiltinId && isBuiltinPresetId(raw.id) && raw.builtin !== true) {
    errors.push(
      issue(
        'builtin-immutable',
        `${path}.id`,
        `Preset id "${raw.id}" conflicts with a built-in preset.`,
      ),
    );
  }

  if (typeof raw.name !== 'string' || raw.name.trim().length === 0 || raw.name.length > 80) {
    errors.push(
      issue(
        'invalid-value',
        `${path}.name`,
        'Preset name must be a non-empty string (<= 80 chars).',
      ),
    );
  }

  if (
    raw.description !== undefined &&
    (typeof raw.description !== 'string' || raw.description.length > 300)
  ) {
    errors.push(
      issue(
        'invalid-value',
        `${path}.description`,
        'Preset description must be a string (<= 300 chars).',
      ),
    );
  }

  if (raw.author !== undefined && (typeof raw.author !== 'string' || raw.author.length > 80)) {
    errors.push(
      issue('invalid-value', `${path}.author`, 'Preset author must be a string (<= 80 chars).'),
    );
  }

  let settingsPatch: SettingsPatch = {};
  if (raw.settings !== undefined) {
    const patchRes = validateSettingsPatch(raw.settings, {
      presetOnly: true,
      path: `${path}.settings`,
    });
    warnings.push(...patchRes.warnings);
    if (!patchRes.ok) {
      errors.push(...patchRes.errors);
    } else {
      settingsPatch = patchRes.value;
    }
  } else {
    errors.push(
      issue('invalid-format', `${path}.settings`, 'Preset must include a settings object.'),
    );
  }

  const tokens: Preset['tokens'] = {};
  if (isPlainObject(raw.tokens)) {
    for (const bucket of ['all', 'light', 'dark'] as const) {
      if (raw.tokens[bucket] !== undefined) {
        const tRes = validateTokenMap(raw.tokens[bucket], `${path}.tokens.${bucket}`);
        if (!tRes.ok) {
          errors.push(...tRes.errors);
        } else if (Object.keys(tRes.value).length > 0) {
          tokens[bucket] = tRes.value;
        }
      }
    }
  } else {
    errors.push(issue('invalid-format', `${path}.tokens`, 'Preset must include a tokens object.'));
  }

  let customCss: string | undefined;
  if (raw.customCss !== undefined) {
    const cssRes = validateCustomCss(raw.customCss, `${path}.customCss`);
    if (!cssRes.ok) {
      errors.push(...cssRes.errors);
    } else if (cssRes.value.length > 0) {
      customCss = cssRes.value;
    }
  }

  if (errors.length > 0) return fail(errors, warnings);

  const preset: Preset = {
    schema: 1,
    id: raw.id as string,
    name: (raw.name as string).trim(),
    ...(raw.description !== undefined ? { description: raw.description as string } : {}),
    ...(raw.author !== undefined ? { author: raw.author as string } : {}),
    ...(typeof raw.builtin === 'boolean' ? { builtin: raw.builtin } : {}),
    ...(typeof raw.baseId === 'string' ? { baseId: raw.baseId } : {}),
    settings: settingsPatch,
    tokens,
    ...(customCss !== undefined ? { customCss } : {}),
    ...(typeof raw.createdAt === 'number' ? { createdAt: raw.createdAt } : {}),
    ...(typeof raw.updatedAt === 'number' ? { updatedAt: raw.updatedAt } : {}),
  };

  if (opts.checkContrast !== false) {
    const contrastIssues = validatePresetContrast(preset, `${path}.tokens`);
    if (contrastIssues.length > 0) {
      return fail(contrastIssues, warnings);
    }
  }

  return ok(preset, warnings);
}

/** Validates a full persisted `Settings` object, including sync storage size cap. */
export function validateSettings(raw: unknown): Result<Settings> {
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-format', 'settings', 'Settings must be a plain object.')]);
  }

  const errors: SettingsIssue[] = [];
  const warnings: SettingsIssue[] = [];

  if (
    typeof raw.schemaVersion !== 'number' ||
    !Number.isInteger(raw.schemaVersion) ||
    raw.schemaVersion < 1 ||
    raw.schemaVersion > CURRENT_SCHEMA_VERSION
  ) {
    errors.push(
      issue(
        'unsupported-version',
        'schemaVersion',
        `Unsupported schemaVersion "${String(raw.schemaVersion)}". Expected ${CURRENT_SCHEMA_VERSION}.`,
      ),
    );
  }

  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt) || raw.updatedAt < 0) {
    errors.push(
      issue('invalid-value', 'updatedAt', 'updatedAt must be a non-negative epoch ms number.'),
    );
  }

  const userPresets: Preset[] = [];
  if (!Array.isArray(raw.userPresets)) {
    errors.push(issue('invalid-format', 'userPresets', 'userPresets must be an array.'));
  } else {
    if (raw.userPresets.length > MAX_USER_PRESETS) {
      errors.push(
        issue(
          'too-many',
          'userPresets',
          `At most ${MAX_USER_PRESETS} custom presets are supported (got ${raw.userPresets.length}).`,
        ),
      );
    }
    const seenIds = new Set<string>();
    for (let i = 0; i < raw.userPresets.length; i++) {
      const pRes = validatePreset(raw.userPresets[i], {
        checkContrast: true,
        allowBuiltinId: false,
        path: `userPresets[${i}]`,
      });
      warnings.push(...pRes.warnings);
      if (!pRes.ok) {
        errors.push(...pRes.errors);
      } else {
        if (seenIds.has(pRes.value.id)) {
          errors.push(
            issue(
              'invalid-value',
              `userPresets[${i}].id`,
              `Duplicate preset id "${pRes.value.id}".`,
            ),
          );
        } else {
          seenIds.add(pRes.value.id);
          userPresets.push({ ...pRes.value, builtin: false });
        }
      }
    }
  }

  let overrides: SettingsPatch = {};
  const patchRes = validateSettingsPatch(raw.overrides ?? {}, {
    presetOnly: false,
    path: 'overrides',
  });
  warnings.push(...patchRes.warnings);
  if (!patchRes.ok) {
    errors.push(...patchRes.errors);
  } else {
    overrides = patchRes.value;
  }

  // Enforce WCAG AA contrast if user overrides a custom accent color
  const customAccent = overrides.appearance?.accent;
  if (customAccent && customAccent.trim() !== '') {
    const schemeMode = overrides.appearance?.themeMode ?? 'auto';
    if (schemeMode !== 'dark') {
      errors.push(
        ...validateAccentContrast(customAccent, 'light', {}, 'overrides.appearance.accent'),
      );
    }
    if (schemeMode !== 'light') {
      errors.push(
        ...validateAccentContrast(customAccent, 'dark', {}, 'overrides.appearance.accent'),
      );
    }
  }

  if (errors.length > 0) return fail(errors, warnings);

  const settings: Settings = {
    schemaVersion: raw.schemaVersion as number,
    updatedAt: raw.updatedAt as number,
    userPresets,
    overrides,
  };

  const sizeCheck = checkSyncSize(settings);
  if (sizeCheck.status === 'reject') {
    return fail(sizeCheck.issues, warnings);
  }
  if (sizeCheck.status === 'warn') {
    warnings.push(...sizeCheck.issues);
  }

  return ok(settings, warnings);
}

/** Validates a shareable `PresetExport` envelope. */
export function validatePresetExport(raw: unknown): Result<PresetExport> {
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-format', 'export', 'Preset export must be a JSON object.')]);
  }
  if (raw.format !== 'newswire.preset') {
    return fail([issue('invalid-format', 'format', 'Expected format "newswire.preset".')]);
  }
  if (raw.version !== 1) {
    return fail([
      issue(
        'unsupported-version',
        'version',
        `Unsupported preset export version "${String(raw.version)}".`,
      ),
    ]);
  }
  if (typeof raw.exportedAt !== 'number' || !Number.isFinite(raw.exportedAt)) {
    return fail([
      issue('invalid-value', 'exportedAt', 'exportedAt must be a finite epoch ms number.'),
    ]);
  }

  const presetRes = validatePreset(raw.preset, {
    checkContrast: true,
    allowBuiltinId: true,
    path: 'preset',
  });
  if (!presetRes.ok) return fail(presetRes.errors, presetRes.warnings);

  return ok(
    {
      format: 'newswire.preset',
      version: 1,
      exportedAt: raw.exportedAt,
      preset: presetRes.value,
    },
    presetRes.warnings,
  );
}

/** Validates a `SettingsBackup` envelope. */
export function validateSettingsBackup(raw: unknown): Result<SettingsBackup> {
  if (!isPlainObject(raw)) {
    return fail([issue('invalid-format', 'backup', 'Settings backup must be a JSON object.')]);
  }
  if (raw.format !== 'newswire.settings') {
    return fail([issue('invalid-format', 'format', 'Expected format "newswire.settings".')]);
  }
  if (raw.version !== 1) {
    return fail([
      issue(
        'unsupported-version',
        'version',
        `Unsupported backup version "${String(raw.version)}".`,
      ),
    ]);
  }
  if (typeof raw.exportedAt !== 'number' || !Number.isFinite(raw.exportedAt)) {
    return fail([
      issue('invalid-value', 'exportedAt', 'exportedAt must be a finite epoch ms number.'),
    ]);
  }
  if (typeof raw.schemaVersion !== 'number' || !Number.isInteger(raw.schemaVersion)) {
    return fail([issue('invalid-value', 'schemaVersion', 'schemaVersion must be an integer.')]);
  }
  if (!isPlainObject(raw.settings)) {
    return fail([issue('invalid-format', 'settings', 'Backup must include a settings object.')]);
  }

  return ok({
    format: 'newswire.settings',
    version: 1,
    exportedAt: raw.exportedAt,
    schemaVersion: raw.schemaVersion,
    settings: {
      overrides: isPlainObject(raw.settings.overrides)
        ? (raw.settings.overrides as SettingsPatch)
        : {},
      userPresets: Array.isArray(raw.settings.userPresets)
        ? (raw.settings.userPresets as Preset[])
        : [],
    },
  });
}
