/**
 * Settings in `chrome.storage.sync`. Chrome caps one item at 8 KB but the whole area at 100 KB,
 * so settings that outgrow one item (custom CSS, own presets) are stored as numbered text parts.
 */

import type { Settings } from '../types';

export const SETTINGS_SYNC_KEY = 'newswire.settings';

const ITEM_LIMIT_BYTES = 8_000;
/** At most three UTF-8 bytes per UTF-16 unit, so a part never passes the limit. */
const PART_CHARS = 2_500;

interface PartsMarker {
  parts: number;
  /** Changes with every save, so listeners fire even when only a part changed. */
  savedAt: number;
}

interface SyncReader {
  get(keys: string | string[]): Promise<Record<string, unknown>>;
}

const partKey = (key: string, index: number) => `${key}.${index}`;

/** True when the main item only points at parts, so reading it needs another `get`. */
export function isPartsMarker(value: unknown): value is PartsMarker {
  return typeof (value as PartsMarker | undefined)?.parts === 'number';
}

/** The items to write for `settings`, in one `set` call. */
export function packSettings(
  settings: Settings,
  savedAt: number,
  key = SETTINGS_SYNC_KEY,
): Record<string, unknown> {
  const json = JSON.stringify(settings);
  if (new TextEncoder().encode(json).byteLength + key.length <= ITEM_LIMIT_BYTES) {
    return { [key]: structuredClone(settings) };
  }
  const items: Record<string, unknown> = {};
  let parts = 0;
  for (let at = 0; at < json.length; parts++) {
    let end = Math.min(at + PART_CHARS, json.length);
    const last = json.charCodeAt(end - 1);
    if (end < json.length && last >= 0xd800 && last <= 0xdbff) end--;
    items[partKey(key, parts)] = json.slice(at, end);
    at = end;
  }
  items[key] = { parts, savedAt } satisfies PartsMarker;
  return items;
}

/** Turns the main item's value into raw settings, fetching the parts if there are any. */
export async function unpackSettings(
  value: unknown,
  area: SyncReader,
  key = SETTINGS_SYNC_KEY,
): Promise<unknown> {
  if (!isPartsMarker(value)) return value;
  const keys = Array.from({ length: value.parts }, (_, i) => partKey(key, i));
  const items = await area.get(keys);
  return JSON.parse(keys.map((k) => String(items[k] ?? '')).join(''));
}

/** Reads raw (unmigrated) settings; undefined when nothing was saved. */
export async function readSyncSettings(
  area: SyncReader,
  key = SETTINGS_SYNC_KEY,
): Promise<unknown> {
  return unpackSettings((await area.get(key))[key], area, key);
}
