import type {
  ReadStateQuery,
  ReadStateStore,
  Store,
  StoryQuery,
  StoryStore,
  SummaryStore,
} from '../adapters';
import type { ItemId, ReadState, StoredStory, Summary } from '../types';
import { approxSize } from './codec';
import { bump } from './ctx';
import type { StorageCtx } from './ctx';
import { S } from './schema';
import type { StatKey, StoreName } from './schema';
import { stripStoredStory } from './sanitize';

export interface RecordStoreOptions<V> {
  /** Logical size of a record for accounting. Default: JSON length. */
  sizeOf?: (v: V) => number;
  /** Normalise before writing (strip private fields, fill sizes). */
  prepare?: (v: V) => V;
}

/** Generic keyed store over one object store (keyPath-based) with size accounting. */
export class IdbRecordStore<V, K extends string | number = string> implements Store<V, K> {
  constructor(
    protected ctx: StorageCtx,
    protected name: StoreName,
    protected stat: StatKey,
    protected keyOf: (v: V) => K,
    protected opts: RecordStoreOptions<V> = {},
  ) {}

  protected size(v: V): number {
    return this.opts.sizeOf ? this.opts.sizeOf(v) : approxSize(v);
  }

  async get(key: K): Promise<V | undefined> {
    return (await this.ctx.db.get(this.name, key)) as V | undefined;
  }

  async getMany(keys: readonly K[]): Promise<Array<V | undefined>> {
    if (keys.length === 0) return [];
    const store = this.ctx.db.transaction(this.name).store;
    return Promise.all(keys.map((k) => store.get(k) as Promise<V | undefined>));
  }

  async put(value: V): Promise<void> {
    await this.putMany([value]);
  }

  async putMany(values: readonly V[]): Promise<void> {
    if (values.length === 0) return;
    const prepared = this.opts.prepare ? values.map(this.opts.prepare) : values;
    await this.ctx.write(this.name, async () => {
      const tx = this.ctx.db.transaction([this.name, S.stats], 'readwrite');
      const store = tx.objectStore(this.name);
      let dBytes = 0;
      let dCount = 0;
      for (const v of prepared) {
        const old = (await store.get(this.keyOf(v))) as V | undefined;
        if (old === undefined) dCount += 1;
        else dBytes -= this.size(old);
        dBytes += this.size(v);
        await store.put(v);
      }
      await bump(tx, this.stat, dBytes, dCount);
      await tx.done;
    });
  }

  async delete(key: K): Promise<void> {
    const tx = this.ctx.db.transaction([this.name, S.stats], 'readwrite');
    const store = tx.objectStore(this.name);
    const old = (await store.get(key)) as V | undefined;
    if (old !== undefined) {
      await store.delete(key);
      await bump(tx, this.stat, -this.size(old), -1);
    }
    await tx.done;
  }

  async all(): Promise<V[]> {
    return (await this.ctx.db.getAll(this.name)) as V[];
  }

  async count(): Promise<number> {
    return this.ctx.db.count(this.name);
  }

  async clear(): Promise<void> {
    const tx = this.ctx.db.transaction([this.name, S.stats], 'readwrite');
    await tx.objectStore(this.name).clear();
    await tx.objectStore(S.stats).put({ key: this.stat, bytes: 0, count: 0 });
    await tx.done;
  }
}

export class IdbStoryStore extends IdbRecordStore<StoredStory, ItemId> implements StoryStore {
  constructor(ctx: StorageCtx) {
    super(ctx, S.stories, 'stories', (s) => s.story.id, {
      prepare: (s) => {
        const clean = stripStoredStory(s);
        return clean.sizeBytes > 0 ? clean : { ...clean, sizeBytes: approxSize(clean.story) };
      },
    });
  }

  async query(q: StoryQuery): Promise<StoredStory[]> {
    const orderBy = q.orderBy ?? 'time';
    const dir = q.direction ?? 'desc';
    const inRange = (r: StoredStory) =>
      (q.since === undefined || r.story.time >= q.since) &&
      (q.until === undefined || r.story.time <= q.until) &&
      (q.domain === undefined || r.story.domain === q.domain);
    const val = (r: StoredStory) => (orderBy === 'time' ? r.story.time : r[orderBy]);

    const store = this.ctx.db.transaction(S.stories).store;
    if (q.domain !== undefined) {
      const rows = ((await store.index('domain').getAll(q.domain)) as StoredStory[]).filter(
        inRange,
      );
      rows.sort((a, b) => val(a) - val(b));
      if (dir === 'desc') rows.reverse();
      return q.limit ? rows.slice(0, q.limit) : rows;
    }

    let range: IDBKeyRange | undefined;
    if (orderBy === 'time') {
      if (q.since !== undefined && q.until !== undefined) {
        range = IDBKeyRange.bound(q.since, q.until);
      } else if (q.since !== undefined) range = IDBKeyRange.lowerBound(q.since);
      else if (q.until !== undefined) range = IDBKeyRange.upperBound(q.until);
    }
    const out: StoredStory[] = [];
    let cursor = await store
      .index(orderBy === 'time' ? 'time' : orderBy)
      .openCursor(range, dir === 'desc' ? 'prev' : 'next');
    while (cursor) {
      const row = cursor.value as StoredStory;
      if (inRange(row)) {
        out.push(row);
        if (q.limit && out.length >= q.limit) break;
      }
      cursor = await cursor.continue();
    }
    return out;
  }
}

export class IdbReadStateStore extends IdbRecordStore<ReadState, ItemId> implements ReadStateStore {
  constructor(ctx: StorageCtx) {
    super(ctx, S.readState, 'readState', (r) => r.storyId);
  }

  async query(q: ReadStateQuery): Promise<ReadState[]> {
    const store = this.ctx.db.transaction(S.readState).store;
    const rows = (
      q.tag ? await store.index('tags').getAll(q.tag) : await store.getAll()
    ) as ReadState[];
    let out = rows;
    for (const f of ['saved', 'pinned', 'starred', 'read', 'hidden'] as const) {
      if (q[f] !== undefined) out = out.filter((r) => !!r[f] === q[f]);
    }
    return q.limit ? out.slice(0, q.limit) : out;
  }
}

export class IdbSummaryStore extends IdbRecordStore<Summary> implements SummaryStore {
  constructor(ctx: StorageCtx) {
    super(ctx, S.summaries, 'summaries', (s) => s.key);
  }
  async listForTarget(targetKind: Summary['targetKind'], targetId: string): Promise<Summary[]> {
    return (await this.ctx.db.getAllFromIndex(S.summaries, 'target', [
      targetKind,
      targetId,
    ])) as Summary[];
  }
}
