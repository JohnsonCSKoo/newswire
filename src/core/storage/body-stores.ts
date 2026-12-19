/**
 * Threads and articles are split into a light `*_meta` row (listings, eviction,
 * staleness) and a `*_body` row (the big payload, optionally gzipped). Listings
 * and LRU scans never deserialise bodies.
 */
import type { ArticleMeta, ArticleStore, ThreadMeta, ThreadStore } from '../adapters';
import type { ArticleRecord, ItemId, StoredThread, Thread } from '../types';
import { approxSize, packJson, unpackJson } from './codec';
import type { PackedBody } from './codec';
import { bump } from './ctx';
import type { StorageCtx } from './ctx';
import { stripStoredThread } from './sanitize';
import { S } from './schema';

interface ThreadMetaRow extends ThreadMeta {
  /** Bytes actually stored for the body (compressed when compressed). */
  storedBytes: number;
}

interface BodyRow {
  enc: PackedBody['enc'];
  data: string | Uint8Array;
}

export class IdbThreadStore implements ThreadStore {
  constructor(private ctx: StorageCtx) {}

  async get(storyId: ItemId): Promise<StoredThread | undefined> {
    const db = this.ctx.db;
    const meta = (await db.get(S.threadMeta, storyId)) as ThreadMetaRow | undefined;
    if (!meta || meta.evicted) return undefined;
    const body = (await db.get(S.threadBody, storyId)) as
      (BodyRow & { storyId: ItemId }) | undefined;
    if (!body) return undefined;
    const thread = await unpackJson<Thread>(body);
    const lastAccessedAt = await this.touch(storyId, meta.lastAccessedAt);
    return { storyId, thread, sizeBytes: meta.sizeBytes, lastAccessedAt };
  }

  /** Debounced LRU touch. Re-reads the row so a concurrent put is never clobbered. */
  private async touch(storyId: ItemId, seen: number): Promise<number> {
    const now = this.ctx.clock.now();
    if (now - seen <= this.ctx.touchMs) return seen;
    const tx = this.ctx.db.transaction(S.threadMeta, 'readwrite');
    const row = (await tx.store.get(storyId)) as ThreadMetaRow | undefined;
    if (row && !row.evicted) await tx.store.put({ ...row, lastAccessedAt: now });
    await tx.done;
    return now;
  }

  async getMany(keys: readonly ItemId[]) {
    return Promise.all(keys.map((k) => this.get(k)));
  }

  async has(storyId: ItemId): Promise<boolean> {
    const meta = (await this.ctx.db.get(S.threadMeta, storyId)) as ThreadMetaRow | undefined;
    return !!meta && !meta.evicted;
  }

  async put(value: StoredThread): Promise<void> {
    await this.putMany([value]);
  }

  async putMany(values: readonly StoredThread[]): Promise<void> {
    for (const raw of values) {
      const v = stripStoredThread(raw);
      // Compress BEFORE the transaction: awaiting streams would auto-commit it.
      const packed = await packJson(v.thread, { gzipOverBytes: this.ctx.gzipOverBytes });
      await this.ctx.write('threads', async () => {
        const tx = this.ctx.db.transaction([S.threadMeta, S.threadBody, S.stats], 'readwrite');
        const old = (await tx.objectStore(S.threadMeta).get(v.storyId)) as
          ThreadMetaRow | undefined;
        const meta: ThreadMetaRow = {
          storyId: v.storyId,
          sizeBytes: v.sizeBytes > 0 ? v.sizeBytes : packed.rawBytes,
          storedBytes: packed.bytes,
          lastAccessedAt: v.lastAccessedAt,
          evicted: false,
          fetchedAt: v.thread.fetchedAt,
          commentCount: v.thread.comments.length,
          expectedCount: v.thread.expectedCount,
        };
        await tx
          .objectStore(S.threadBody)
          .put({ storyId: v.storyId, enc: packed.enc, data: packed.data });
        await tx.objectStore(S.threadMeta).put(meta);
        const oldLive = !!old && !old.evicted;
        await bump(tx, 'threads', packed.bytes - (oldLive ? old.storedBytes : 0), oldLive ? 0 : 1);
        await tx.done;
      });
    }
  }

  async delete(storyId: ItemId): Promise<void> {
    const tx = this.ctx.db.transaction([S.threadMeta, S.threadBody, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.threadMeta).get(storyId)) as ThreadMetaRow | undefined;
    if (old) {
      await tx.objectStore(S.threadMeta).delete(storyId);
      await tx.objectStore(S.threadBody).delete(storyId);
      if (!old.evicted) await bump(tx, 'threads', -old.storedBytes, -1);
    }
    await tx.done;
  }

  async all(): Promise<StoredThread[]> {
    const metas = (await this.ctx.db.getAll(S.threadMeta)) as ThreadMetaRow[];
    const out: StoredThread[] = [];
    for (const m of metas) {
      if (m.evicted) continue;
      const body = (await this.ctx.db.get(S.threadBody, m.storyId)) as BodyRow | undefined;
      if (!body) continue;
      out.push({
        storyId: m.storyId,
        thread: await unpackJson<Thread>(body),
        sizeBytes: m.sizeBytes,
        lastAccessedAt: m.lastAccessedAt,
      });
    }
    return out;
  }

  async count(): Promise<number> {
    return (await this.listMeta()).filter((m) => !m.evicted).length;
  }

  async clear(): Promise<void> {
    const tx = this.ctx.db.transaction([S.threadMeta, S.threadBody, S.stats], 'readwrite');
    await tx.objectStore(S.threadMeta).clear();
    await tx.objectStore(S.threadBody).clear();
    await tx.objectStore(S.stats).put({ key: 'threads', bytes: 0, count: 0 });
    await tx.done;
  }

  async listMeta(): Promise<ThreadMeta[]> {
    const rows = (await this.ctx.db.getAll(S.threadMeta)) as ThreadMetaRow[];
    return rows.map(({ storedBytes: _s, ...m }) => m);
  }

  /** Stored (possibly compressed) bytes per story, for eviction accounting. */
  async storedBytes(): Promise<Map<ItemId, number>> {
    const rows = (await this.ctx.db.getAll(S.threadMeta)) as ThreadMetaRow[];
    return new Map(rows.filter((r) => !r.evicted).map((r) => [r.storyId, r.storedBytes]));
  }

  /** Drop the body, keep a tombstone row. Returns freed stored bytes. */
  async tombstone(storyId: ItemId): Promise<number> {
    const tx = this.ctx.db.transaction([S.threadMeta, S.threadBody, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.threadMeta).get(storyId)) as ThreadMetaRow | undefined;
    if (!old || old.evicted) {
      await tx.done;
      return 0;
    }
    await tx.objectStore(S.threadBody).delete(storyId);
    await tx.objectStore(S.threadMeta).put({ ...old, evicted: true, sizeBytes: 0, storedBytes: 0 });
    await bump(tx, 'threads', -old.storedBytes, -1);
    await tx.done;
    return old.storedBytes;
  }
}

type ArticleMetaRow = ArticleMeta & {
  confidence: number;
  error?: string;
  storedBytes: number;
};

export class IdbArticleStore implements ArticleStore {
  constructor(private ctx: StorageCtx) {}

  private toRecord(meta: ArticleMetaRow, doc: ArticleRecord['doc']): ArticleRecord {
    const rec: ArticleRecord = {
      key: meta.key,
      url: meta.url,
      storyIds: meta.storyIds,
      status: meta.status,
      kind: meta.kind,
      confidence: meta.confidence,
      fetchedAt: meta.fetchedAt,
      lastAccessedAt: meta.lastAccessedAt,
      sizeBytes: meta.sizeBytes,
    };
    if (doc) rec.doc = doc;
    if (meta.error !== undefined) rec.error = meta.error;
    if (meta.evicted) rec.evicted = true;
    return rec;
  }

  async get(key: string): Promise<ArticleRecord | undefined> {
    const meta = (await this.ctx.db.get(S.articleMeta, key)) as ArticleMetaRow | undefined;
    if (!meta) return undefined;
    let doc: ArticleRecord['doc'];
    if (!meta.evicted) {
      const body = (await this.ctx.db.get(S.articleBody, key)) as BodyRow | undefined;
      if (body) doc = await unpackJson<NonNullable<ArticleRecord['doc']>>(body);
    }
    const now = this.ctx.clock.now();
    if (now - meta.lastAccessedAt > this.ctx.touchMs) {
      const tx = this.ctx.db.transaction(S.articleMeta, 'readwrite');
      const row = (await tx.store.get(key)) as ArticleMetaRow | undefined;
      if (row) await tx.store.put({ ...row, lastAccessedAt: now });
      await tx.done;
      meta.lastAccessedAt = now;
    }
    return this.toRecord(meta, doc);
  }

  async getMany(keys: readonly string[]) {
    return Promise.all(keys.map((k) => this.get(k)));
  }

  async getByUrl(url: string): Promise<ArticleRecord | undefined> {
    const db = this.ctx.db;
    const hit =
      ((await db.getFromIndex(S.articleMeta, 'url', url)) as ArticleMetaRow | undefined) ??
      ((await db.getFromIndex(S.articleMeta, 'finalUrl', url)) as ArticleMetaRow | undefined);
    return hit ? this.get(hit.key) : undefined;
  }

  async put(value: ArticleRecord): Promise<void> {
    await this.putMany([value]);
  }

  async putMany(values: readonly ArticleRecord[]): Promise<void> {
    for (const v of values) {
      const hasBody = !!v.doc && !v.evicted;
      const packed = hasBody
        ? await packJson(v.doc, { gzipOverBytes: this.ctx.gzipOverBytes })
        : undefined;
      await this.ctx.write('articles', async () => {
        const tx = this.ctx.db.transaction([S.articleMeta, S.articleBody, S.stats], 'readwrite');
        const old = (await tx.objectStore(S.articleMeta).get(v.key)) as ArticleMetaRow | undefined;
        const meta: ArticleMetaRow = {
          key: v.key,
          url: v.url,
          finalUrl: v.doc?.finalUrl,
          storyIds: [...v.storyIds],
          status: v.status,
          kind: v.kind,
          confidence: v.confidence,
          error: v.error,
          sizeBytes: v.sizeBytes > 0 ? v.sizeBytes : (packed?.rawBytes ?? approxSize(v)),
          storedBytes: packed?.bytes ?? 0,
          fetchedAt: v.fetchedAt,
          lastAccessedAt: v.lastAccessedAt,
          evicted: !!v.evicted,
        };
        if (packed) {
          await tx
            .objectStore(S.articleBody)
            .put({ key: v.key, enc: packed.enc, data: packed.data });
        } else {
          await tx.objectStore(S.articleBody).delete(v.key);
        }
        await tx.objectStore(S.articleMeta).put(meta);
        const oldBytes = old?.storedBytes ?? 0;
        await bump(
          tx,
          'articles',
          meta.storedBytes - oldBytes,
          (packed ? 1 : 0) - (oldBytes > 0 ? 1 : 0),
        );
        await tx.done;
      });
    }
  }

  async delete(key: string): Promise<void> {
    const tx = this.ctx.db.transaction([S.articleMeta, S.articleBody, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.articleMeta).get(key)) as ArticleMetaRow | undefined;
    if (old) {
      await tx.objectStore(S.articleMeta).delete(key);
      await tx.objectStore(S.articleBody).delete(key);
      if (old.storedBytes > 0) await bump(tx, 'articles', -old.storedBytes, -1);
    }
    await tx.done;
  }

  async all(): Promise<ArticleRecord[]> {
    const metas = (await this.ctx.db.getAll(S.articleMeta)) as ArticleMetaRow[];
    const out: ArticleRecord[] = [];
    for (const m of metas) {
      let doc: ArticleRecord['doc'];
      if (!m.evicted) {
        const body = (await this.ctx.db.get(S.articleBody, m.key)) as BodyRow | undefined;
        if (body) doc = await unpackJson<NonNullable<ArticleRecord['doc']>>(body);
      }
      out.push(this.toRecord(m, doc));
    }
    return out;
  }

  async count(): Promise<number> {
    return this.ctx.db.count(S.articleMeta);
  }

  async clear(): Promise<void> {
    const tx = this.ctx.db.transaction([S.articleMeta, S.articleBody, S.stats], 'readwrite');
    await tx.objectStore(S.articleMeta).clear();
    await tx.objectStore(S.articleBody).clear();
    await tx.objectStore(S.stats).put({ key: 'articles', bytes: 0, count: 0 });
    await tx.done;
  }

  async listMeta(): Promise<ArticleMeta[]> {
    const rows = (await this.ctx.db.getAll(S.articleMeta)) as ArticleMetaRow[];
    return rows.map((r) => ({
      key: r.key,
      url: r.url,
      finalUrl: r.finalUrl,
      storyIds: r.storyIds,
      status: r.status,
      kind: r.kind,
      sizeBytes: r.sizeBytes,
      fetchedAt: r.fetchedAt,
      lastAccessedAt: r.lastAccessedAt,
      evicted: r.evicted,
    }));
  }

  /** Stored bytes per key (live bodies only). */
  async storedBytes(): Promise<Map<string, number>> {
    const rows = (await this.ctx.db.getAll(S.articleMeta)) as ArticleMetaRow[];
    return new Map(rows.filter((r) => r.storedBytes > 0).map((r) => [r.key, r.storedBytes]));
  }

  /** Drop the body, keep the metadata with `evicted: true`. Returns freed stored bytes. */
  async tombstone(key: string): Promise<number> {
    const tx = this.ctx.db.transaction([S.articleMeta, S.articleBody, S.stats], 'readwrite');
    const old = (await tx.objectStore(S.articleMeta).get(key)) as ArticleMetaRow | undefined;
    if (!old || old.evicted) {
      await tx.done;
      return 0;
    }
    await tx.objectStore(S.articleBody).delete(key);
    await tx
      .objectStore(S.articleMeta)
      .put({ ...old, evicted: true, sizeBytes: 0, storedBytes: 0 });
    if (old.storedBytes > 0) await bump(tx, 'articles', -old.storedBytes, -1);
    await tx.done;
    return old.storedBytes;
  }

  /** Doc `assets` keys for the given records (protects images of saved articles). */
  async assetKeys(keys: readonly string[]): Promise<Set<string>> {
    const out = new Set<string>();
    for (const k of keys) {
      const body = (await this.ctx.db.get(S.articleBody, k)) as BodyRow | undefined;
      if (!body) continue;
      const doc = await unpackJson<{ assets?: string[] }>(body);
      for (const a of doc.assets ?? []) out.add(a);
    }
    return out;
  }
}
