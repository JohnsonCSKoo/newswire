/**
 * IndexedDB schema and migrations.
 *
 * Rules for adding a migration:
 *  - Append to MIGRATIONS with the next integer version; never edit a shipped one.
 *  - `up` runs inside the versionchange transaction: only IDB calls may be awaited
 *    (anything else lets the transaction auto-commit and the upgrade silently half-applies).
 *  - Make it idempotent (check `db.objectStoreNames` / `store.indexNames` first) so a
 *    crash-and-retry of the upgrade is safe.
 */
import type { IDBPDatabase, IDBPTransaction } from 'idb';

export const DEFAULT_DB_NAME = 'newswire';

/** Names of every object store (v1). */
export const S = {
  stories: 'stories',
  threadMeta: 'thread_meta',
  threadBody: 'thread_body',
  articleMeta: 'article_meta',
  articleBody: 'article_body',
  summaries: 'summaries',
  readState: 'read_state',
  jobs: 'jobs',
  blobMeta: 'blob_meta',
  blobData: 'blob_data',
  filters: 'filters',
  userNotes: 'user_notes',
  lists: 'lists',
  savedQueries: 'saved_queries',
  meta: 'meta',
  stats: 'stats',
} as const;
export type StoreName = (typeof S)[keyof typeof S];

/** Stats row keys (size accounting) -> report category. */
export const STAT_KEYS = {
  stories: 'stories',
  threads: 'threads',
  articles: 'articles',
  blobs: 'assets',
  summaries: 'summaries',
  index: 'index',
  readState: 'other',
  filters: 'other',
  userNotes: 'other',
  lists: 'other',
  savedQueries: 'other',
  meta: 'other',
} as const;
export type StatKey = keyof typeof STAT_KEYS;

export const CATEGORIES = [
  'stories',
  'threads',
  'articles',
  'assets',
  'summaries',
  'index',
  'other',
] as const;

export type UpgradeDb = IDBPDatabase<unknown>;
export type UpgradeTx = IDBPTransaction<unknown, string[], 'versionchange'>;

export interface Migration {
  version: number;
  description: string;
  up(db: UpgradeDb, tx: UpgradeTx, oldVersion: number): void | Promise<void>;
}

function ensureStore(
  db: UpgradeDb,
  tx: UpgradeTx,
  name: string,
  opts: IDBObjectStoreParameters,
  indexes: Array<[name: string, keyPath: string | string[], opts?: IDBIndexParameters]> = [],
) {
  const store = db.objectStoreNames.contains(name)
    ? tx.objectStore(name)
    : db.createObjectStore(name, opts);
  for (const [iname, kp, iopts] of indexes) {
    if (!store.indexNames.contains(iname)) store.createIndex(iname, kp, iopts);
  }
  return store;
}

const v1: Migration = {
  version: 1,
  description: 'initial stores',
  up(db, tx) {
    ensureStore(db, tx, S.stories, { keyPath: 'story.id' }, [
      ['time', 'story.time'],
      ['domain', 'story.domain'],
      ['lastAccessedAt', 'lastAccessedAt'],
      ['lastFetchedAt', 'lastFetchedAt'],
    ]);
    ensureStore(db, tx, S.threadMeta, { keyPath: 'storyId' }, [
      ['lastAccessedAt', 'lastAccessedAt'],
    ]);
    ensureStore(db, tx, S.threadBody, { keyPath: 'storyId' });
    ensureStore(db, tx, S.articleMeta, { keyPath: 'key' }, [
      ['url', 'url'],
      ['finalUrl', 'finalUrl'],
      ['lastAccessedAt', 'lastAccessedAt'],
      ['storyIds', 'storyIds', { multiEntry: true }],
    ]);
    ensureStore(db, tx, S.articleBody, { keyPath: 'key' });
    ensureStore(db, tx, S.summaries, { keyPath: 'key' }, [['target', ['targetKind', 'targetId']]]);
    ensureStore(db, tx, S.readState, { keyPath: 'storyId' }, [
      ['tags', 'tags', { multiEntry: true }],
      ['updatedAt', 'updatedAt'],
    ]);
    ensureStore(db, tx, S.jobs, { keyPath: 'id' }, [
      ['dedupe', 'dedupeKey'],
      ['group', 'group'],
      ['status', 'status'],
      // claim(): due queued jobs by priority rank, then nextRunAt.
      ['queue', ['status', 'rank', 'nextRunAt']],
      // claim(): expired leases.
      ['lease', ['status', 'leaseUntil']],
    ]);
    ensureStore(db, tx, S.blobMeta, { keyPath: 'key' }, [['lastAccessedAt', 'lastAccessedAt']]);
    ensureStore(db, tx, S.blobData, { keyPath: 'key' });
    ensureStore(db, tx, S.filters, { keyPath: 'id' });
    ensureStore(db, tx, S.userNotes, { keyPath: 'user' });
    ensureStore(db, tx, S.lists, { keyPath: 'id' });
    ensureStore(db, tx, S.savedQueries, { keyPath: 'id' });
    ensureStore(db, tx, S.meta, { keyPath: 'key' });
    ensureStore(db, tx, S.stats, { keyPath: 'key' });
  },
};

/** Shipped migrations, oldest first. */
export const MIGRATIONS: readonly Migration[] = [v1];

export function latestVersion(migrations: readonly Migration[] = MIGRATIONS): number {
  return migrations.reduce((m, x) => Math.max(m, x.version), 0);
}
