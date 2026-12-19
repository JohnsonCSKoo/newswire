import type { KeyValueStore } from '../adapters';
import { approxSize } from './codec';
import { bump } from './ctx';
import type { StorageCtx } from './ctx';
import { S } from './schema';
import type { StatKey } from './schema';

/** Keys under this prefix hold search-index shards and count as the "index" category. */
export const INDEX_PREFIX = 'idx:';

interface MetaRow {
  key: string;
  value: unknown;
}

const statOf = (key: string): StatKey => (key.startsWith(INDEX_PREFIX) ? 'index' : 'meta');

/** JSON key-value area on the `meta` object store. */
export class IdbKeyValueStore implements KeyValueStore {
  constructor(private ctx: StorageCtx) {}

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const row = (await this.ctx.db.get(S.meta, key)) as MetaRow | undefined;
    return row?.value as T | undefined;
  }

  async set<T = unknown>(key: string, value: T): Promise<void> {
    if (value === undefined) return this.delete(key);
    await this.ctx.write('meta', async () => {
      const tx = this.ctx.db.transaction([S.meta, S.stats], 'readwrite');
      const old = (await tx.objectStore(S.meta).get(key)) as MetaRow | undefined;
      await tx.objectStore(S.meta).put({ key, value });
      await bump(
        tx,
        statOf(key),
        approxSize(value) - (old ? approxSize(old.value) : 0),
        old ? 0 : 1,
      );
      await tx.done;
    });
  }

  async setMany(entries: ReadonlyArray<readonly [string, unknown]>): Promise<void> {
    if (entries.length === 0) return;
    await this.ctx.write('meta', async () => {
      const tx = this.ctx.db.transaction([S.meta, S.stats], 'readwrite');
      const d = new Map<StatKey, [number, number]>();
      for (const [key, value] of entries) {
        const old = (await tx.objectStore(S.meta).get(key)) as MetaRow | undefined;
        await tx.objectStore(S.meta).put({ key, value });
        const cur = d.get(statOf(key)) ?? [0, 0];
        cur[0] += approxSize(value) - (old ? approxSize(old.value) : 0);
        cur[1] += old ? 0 : 1;
        d.set(statOf(key), cur);
      }
      for (const [k, [b, c]] of d) await bump(tx, k, b, c);
      await tx.done;
    });
  }

  async delete(key: string): Promise<void> {
    const tx = this.ctx.db.transaction([S.meta, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.meta).get(key)) as MetaRow | undefined;
    if (old) {
      await tx.objectStore(S.meta).delete(key);
      await bump(tx, statOf(key), -approxSize(old.value), -1);
    }
    await tx.done;
  }

  async keys(prefix = ''): Promise<string[]> {
    const range = prefix ? IDBKeyRange.bound(prefix, prefix + '￿') : undefined;
    return (await this.ctx.db.getAllKeys(S.meta, range)) as string[];
  }
}
