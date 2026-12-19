import type { BlobMeta, BlobStore } from '../adapters';
import { bump } from './ctx';
import type { StorageCtx } from './ctx';
import { S } from './schema';

interface BlobMetaRow extends BlobMeta {
  key: string;
}

export class IdbBlobStore implements BlobStore {
  constructor(private ctx: StorageCtx) {}

  async put(
    key: string,
    data: Blob | ArrayBuffer,
    meta: Omit<BlobMeta, 'bytes' | 'lastAccessedAt'>,
  ): Promise<void> {
    const blob = data instanceof Blob ? data : new Blob([data]);
    await this.ctx.write('blobs', async () => {
      const tx = this.ctx.db.transaction([S.blobMeta, S.blobData, S.stats], 'readwrite');
      const old = (await tx.objectStore(S.blobMeta).get(key)) as BlobMetaRow | undefined;
      const row: BlobMetaRow = {
        key,
        mime: meta.mime,
        bytes: blob.size,
        lastAccessedAt: this.ctx.clock.now(),
        ...(meta.url !== undefined ? { url: meta.url } : {}),
        ...(meta.pinned !== undefined ? { pinned: meta.pinned } : {}),
      };
      await tx.objectStore(S.blobData).put({ key, data: blob });
      await tx.objectStore(S.blobMeta).put(row);
      await bump(tx, 'blobs', blob.size - (old?.bytes ?? 0), old ? 0 : 1);
      await tx.done;
    });
  }

  async get(key: string): Promise<{ data: Blob; meta: BlobMeta } | undefined> {
    const db = this.ctx.db;
    const row = (await db.get(S.blobMeta, key)) as BlobMetaRow | undefined;
    if (!row) return undefined;
    const body = (await db.get(S.blobData, key)) as { data: Blob } | undefined;
    if (!body) return undefined;
    const now = this.ctx.clock.now();
    if (now - row.lastAccessedAt > this.ctx.touchMs) {
      const tx = db.transaction(S.blobMeta, 'readwrite');
      const cur = (await tx.store.get(key)) as BlobMetaRow | undefined;
      if (cur) await tx.store.put({ ...cur, lastAccessedAt: now });
      await tx.done;
      row.lastAccessedAt = now;
    }
    const { key: _k, ...meta } = row;
    return { data: body.data, meta };
  }

  async has(key: string): Promise<boolean> {
    return (await this.ctx.db.count(S.blobMeta, key)) > 0;
  }

  async delete(key: string): Promise<void> {
    const tx = this.ctx.db.transaction([S.blobMeta, S.blobData, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.blobMeta).get(key)) as BlobMetaRow | undefined;
    if (old) {
      await tx.objectStore(S.blobMeta).delete(key);
      await tx.objectStore(S.blobData).delete(key);
      await bump(tx, 'blobs', -old.bytes, -1);
    }
    await tx.done;
  }

  async usage(): Promise<number> {
    const row = (await this.ctx.db.get(S.stats, 'blobs')) as { bytes: number } | undefined;
    return row?.bytes ?? 0;
  }

  /** Mark/unmark blobs as pinned (owners saved or pinned). Returns how many changed. */
  async setPinned(keys: readonly string[], pinned: boolean): Promise<number> {
    const tx = this.ctx.db.transaction(S.blobMeta, 'readwrite');
    let n = 0;
    for (const k of keys) {
      const row = (await tx.store.get(k)) as BlobMetaRow | undefined;
      if (row && !!row.pinned !== pinned) {
        await tx.store.put({ ...row, pinned });
        n++;
      }
    }
    await tx.done;
    return n;
  }

  /** Rows oldest-first (LRU order) without touching the blobs themselves. */
  async listLru(): Promise<BlobMetaRow[]> {
    return (await this.ctx.db.getAllFromIndex(S.blobMeta, 'lastAccessedAt')) as BlobMetaRow[];
  }
}
