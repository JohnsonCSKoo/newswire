import type { IDBPDatabase, IDBPTransaction } from 'idb';
import type { Clock, IdGenerator } from '../adapters';
import { isQuotaError, StorageQuotaError } from './db';
import { S } from './schema';
import type { StatKey } from './schema';

export type RwTx = IDBPTransaction<unknown, string[], 'readwrite'>;

/** Test seam: runs before every write batch; may throw to simulate IDB failures. */
export interface StorageHooks {
  beforeWrite?(label: string): void | Promise<void>;
}

/** Shared by all stores of one open database. */
export interface StorageCtx {
  readonly db: IDBPDatabase<unknown>;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** Debounce for LRU "touch" writes. */
  readonly touchMs: number;
  readonly gzipOverBytes: number;
  readonly hooks: StorageHooks;
  /**
   * Run a write. On QuotaExceededError, calls `onQuota` (emergency eviction) and
   * retries once; if it still fails throws StorageQuotaError.
   */
  write<T>(label: string, fn: () => Promise<T>): Promise<T>;
  onQuota?: () => Promise<void>;
}

export function createCtx(
  init: Pick<StorageCtx, 'db' | 'clock' | 'ids' | 'touchMs' | 'gzipOverBytes'> & {
    hooks?: StorageHooks;
  },
): StorageCtx {
  const ctx: StorageCtx = {
    ...init,
    hooks: init.hooks ?? {},
    async write(label, fn) {
      const attempt = async () => {
        await ctx.hooks.beforeWrite?.(label);
        return fn();
      };
      try {
        return await attempt();
      } catch (e) {
        if (!isQuotaError(e)) throw e;
        if (ctx.onQuota) {
          try {
            await ctx.onQuota();
            return await attempt();
          } catch (e2) {
            if (!isQuotaError(e2)) throw e2;
          }
        }
        throw new StorageQuotaError(`Quota exceeded while writing ${label}`);
      }
    },
  };
  return ctx;
}

/** Add to a size-accounting row inside an open transaction. */
export async function bump(tx: RwTx, key: StatKey, dBytes: number, dCount: number) {
  if (dBytes === 0 && dCount === 0) return;
  const store = tx.objectStore(S.stats);
  const row = (await store.get(key)) as { key: string; bytes: number; count: number } | undefined;
  const bytes = Math.max(0, (row?.bytes ?? 0) + dBytes);
  const count = Math.max(0, (row?.count ?? 0) + dCount);
  await store.put({ key, bytes, count });
}
