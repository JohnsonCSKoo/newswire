import { openDB } from 'idb';
import type { IDBPDatabase } from 'idb';
import { latestVersion, MIGRATIONS, S } from './schema';
import type { Migration } from './schema';

export class StorageVersionError extends Error {
  constructor(
    readonly found: number,
    readonly supported: number,
  ) {
    super(
      `Database is at schema v${found} but this build only understands up to v${supported}. ` +
        'Update the extension (downgrades are not supported).',
    );
    this.name = 'StorageVersionError';
  }
}

export class StorageQuotaError extends Error {
  constructor(message = 'Storage quota exceeded') {
    super(message);
    this.name = 'StorageQuotaError';
  }
}

export interface OpenDatabaseOptions {
  name: string;
  migrations?: readonly Migration[];
  /** Another context holds an older connection open and blocks the upgrade. */
  onBlocked?: () => void;
  /** This connection is blocking another context's upgrade: it will be closed. */
  onVersionChange?: () => void;
}

/** Opens (and migrates) the database. Throws StorageVersionError on a newer on-disk schema. */
export async function openDatabase(opts: OpenDatabaseOptions): Promise<IDBPDatabase<unknown>> {
  const migrations = [...(opts.migrations ?? MIGRATIONS)].sort((a, b) => a.version - b.version);
  const target = latestVersion(migrations);
  try {
    const db = await openDB<unknown>(opts.name, target, {
      async upgrade(db, oldVersion, _newVersion, tx) {
        for (const m of migrations) {
          if (m.version <= oldVersion) continue;
          await m.up(db, tx as never, oldVersion);
          if (db.objectStoreNames.contains(S.meta)) {
            await tx
              .objectStore(S.meta)
              .put({ key: 'schemaVersion', value: m.version, migratedAt: Date.now() });
          }
        }
      },
      blocked() {
        opts.onBlocked?.();
      },
      blocking() {
        opts.onVersionChange?.();
      },
    });
    db.addEventListener('versionchange', () => db.close());
    return db;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'VersionError') {
      // Open without a version to learn what is on disk.
      const probe = await openDB<unknown>(opts.name);
      const found = probe.version;
      probe.close();
      throw new StorageVersionError(found, target);
    }
    throw e;
  }
}

export function isQuotaError(e: unknown): boolean {
  return (
    (e instanceof DOMException && (e.name === 'QuotaExceededError' || e.code === 22)) ||
    (e instanceof Error && e.name === 'QuotaExceededError')
  );
}
