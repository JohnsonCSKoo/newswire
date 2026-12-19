import { describe, expect, it } from 'vitest';
import { defaultSettings } from './defaults';
import { packSettings, readSyncSettings, SETTINGS_SYNC_KEY } from './sync-item';

const withCss = (customCss: string) => ({
  ...defaultSettings(1),
  overrides: { advanced: { customCssEnabled: true, customCss } },
});

/** Mimics Chrome: an item over 8,192 bytes rejects the whole write. */
function area() {
  const items: Record<string, unknown> = {};
  return {
    items,
    set(next: Record<string, unknown>) {
      for (const [k, v] of Object.entries(next)) {
        const bytes = new TextEncoder().encode(k + JSON.stringify(v)).byteLength;
        if (bytes > 8192) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
      }
      Object.assign(items, structuredClone(next));
    },
    get: async (keys: string | string[]) =>
      Object.fromEntries([keys].flat().flatMap((k) => (k in items ? [[k, items[k]]] : []))),
  };
}

describe('settings in chrome.storage.sync', () => {
  it('keeps small settings as one plain item', async () => {
    const sync = area();
    const settings = withCss('a{color:red}');
    sync.set(packSettings(settings, 1));
    expect(Object.keys(sync.items)).toEqual([SETTINGS_SYNC_KEY]);
    expect(await readSyncSettings(sync)).toEqual(settings);
  });

  it.each([
    ['ascii with quotes', '.a[data-x="1"]{content:"\\201C"}\n'.repeat(480)],
    ['wide characters', '/* 漢字🦊é */'.repeat(900)],
  ])('splits large settings and reads them back: %s', async (_name, css) => {
    const sync = area();
    const settings = withCss(css);
    sync.set(packSettings(settings, 1));
    expect(Object.keys(sync.items).length).toBeGreaterThan(2);
    expect(await readSyncSettings(sync)).toEqual(settings);

    const small = withCss('');
    sync.set(packSettings(small, 2));
    expect(await readSyncSettings(sync)).toEqual(small);
  });

  it('returns undefined when nothing was saved', async () => {
    expect(await readSyncSettings(area())).toBeUndefined();
  });
});
