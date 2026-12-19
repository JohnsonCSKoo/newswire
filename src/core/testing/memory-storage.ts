import type {
  ArticleMeta,
  ArticleStore,
  BlobMeta,
  BlobStore,
  Clock,
  EnqueueOptions,
  IdGenerator,
  JobSelector,
  JobStore,
  KeyValueStore,
  ReadStateQuery,
  ReadStateStore,
  SettingsStore,
  StorageAdapter,
  Store,
  StoryQuery,
  StoryStore,
  SummaryStore,
  ThreadMeta,
  ThreadStore,
  Unsubscribe,
} from '../adapters';
import type {
  ArticleRecord,
  BackupChunk,
  EvictionPolicy,
  EvictionReport,
  FilterRule,
  ItemId,
  Job,
  JobPayload,
  ReadState,
  SavedList,
  SavedQuery,
  Secrets,
  Settings,
  StorageUsage,
  StoredStory,
  StoredThread,
  Summary,
  UserNote,
} from '../types';

/** Generic in-memory keyed store. Values are structuredClone'd to mimic IndexedDB. */
export class MemoryStore<V, K extends string | number = string> implements Store<V, K> {
  protected map = new Map<K, V>();
  constructor(protected keyOf: (v: V) => K) {}

  async get(key: K) {
    const v = this.map.get(key);
    return v === undefined ? undefined : structuredClone(v);
  }
  async getMany(keys: readonly K[]) {
    return Promise.all(keys.map((k) => this.get(k)));
  }
  async put(value: V) {
    this.map.set(this.keyOf(value), structuredClone(value));
  }
  async putMany(values: readonly V[]) {
    for (const v of values) await this.put(v);
  }
  async delete(key: K) {
    this.map.delete(key);
  }
  async all() {
    return [...this.map.values()].map((v) => structuredClone(v));
  }
  async count() {
    return this.map.size;
  }
  async clear() {
    this.map.clear();
  }
  /** Approximate bytes (JSON length); good enough for eviction tests. */
  approxBytes(): number {
    let n = 0;
    for (const v of this.map.values()) n += JSON.stringify(v).length;
    return n;
  }
}

class MemoryStoryStore extends MemoryStore<StoredStory, ItemId> implements StoryStore {
  constructor() {
    super((s) => s.story.id);
  }
  async query(q: StoryQuery) {
    let rows = [...this.map.values()];
    if (q.domain) rows = rows.filter((r) => r.story.domain === q.domain);
    if (q.since !== undefined) rows = rows.filter((r) => r.story.time >= q.since!);
    if (q.until !== undefined) rows = rows.filter((r) => r.story.time <= q.until!);
    const key = q.orderBy ?? 'time';
    const val = (r: StoredStory) => (key === 'time' ? r.story.time : r[key]);
    rows.sort((a, b) => val(a) - val(b));
    if ((q.direction ?? 'desc') === 'desc') rows.reverse();
    if (q.limit) rows = rows.slice(0, q.limit);
    return rows.map((r) => structuredClone(r));
  }
}

/** Same debounce the IndexedDB implementation uses for LRU "touch". */
const TOUCH_MS = 60_000;

class MemoryThreadStore extends MemoryStore<StoredThread, ItemId> {
  constructor(private clock: Clock) {
    super((t) => t.storyId);
  }
  private live(t: StoredThread | undefined): t is StoredThread {
    return !!t && !t.evicted;
  }
  override async get(key: ItemId) {
    const t = this.map.get(key);
    if (!this.live(t)) return undefined;
    const now = this.clock.now();
    if (now - t.lastAccessedAt > TOUCH_MS) t.lastAccessedAt = now;
    return structuredClone(t);
  }
  override async all() {
    return [...this.map.values()].filter((t) => this.live(t)).map((t) => structuredClone(t));
  }
  override async count() {
    return [...this.map.values()].filter((t) => this.live(t)).length;
  }
  async has(storyId: ItemId) {
    return this.live(this.map.get(storyId));
  }
  async listMeta(): Promise<ThreadMeta[]> {
    return [...this.map.values()].map((t) => ({
      storyId: t.storyId,
      sizeBytes: t.sizeBytes,
      lastAccessedAt: t.lastAccessedAt,
      evicted: !!t.evicted,
      fetchedAt: t.thread?.fetchedAt ?? 0,
      commentCount: t.thread?.comments.length ?? 0,
      expectedCount: t.thread?.expectedCount,
    }));
  }
  /** Replace the body with a tombstone. */
  tombstone(storyId: ItemId) {
    const t = this.map.get(storyId);
    if (!t) return;
    this.map.set(storyId, {
      storyId,
      sizeBytes: 0,
      lastAccessedAt: t.lastAccessedAt,
      evicted: true,
      thread: { ...t.thread, comments: [] },
    });
  }
}

class MemoryReadStateStore extends MemoryStore<ReadState, ItemId> implements ReadStateStore {
  constructor() {
    super((r) => r.storyId);
  }
  async query(q: ReadStateQuery) {
    let rows = [...this.map.values()];
    for (const f of ['saved', 'pinned', 'starred', 'read', 'hidden'] as const) {
      if (q[f] !== undefined) rows = rows.filter((r) => !!r[f] === q[f]);
    }
    if (q.tag) rows = rows.filter((r) => r.tags?.includes(q.tag!));
    if (q.limit) rows = rows.slice(0, q.limit);
    return rows.map((r) => structuredClone(r));
  }
}

class MemoryArticleStore extends MemoryStore<ArticleRecord> implements ArticleStore {
  constructor(private clock: Clock) {
    super((a) => a.key);
  }
  private touch(a: ArticleRecord) {
    const now = this.clock.now();
    if (now - a.lastAccessedAt > TOUCH_MS) a.lastAccessedAt = now;
  }
  override async get(key: string) {
    const a = this.map.get(key);
    if (!a) return undefined;
    this.touch(a);
    return structuredClone(a);
  }
  async getByUrl(url: string) {
    for (const a of this.map.values())
      if (a.url === url || a.doc?.finalUrl === url) {
        this.touch(a);
        return structuredClone(a);
      }
    return undefined;
  }
  async listMeta(): Promise<ArticleMeta[]> {
    return [...this.map.values()].map((a) => ({
      key: a.key,
      url: a.url,
      finalUrl: a.doc?.finalUrl,
      storyIds: [...a.storyIds],
      status: a.status,
      kind: a.kind,
      sizeBytes: a.sizeBytes,
      fetchedAt: a.fetchedAt,
      lastAccessedAt: a.lastAccessedAt,
      evicted: !!a.evicted,
    }));
  }
}

class MemorySummaryStore extends MemoryStore<Summary> implements SummaryStore {
  constructor() {
    super((s) => s.key);
  }
  async listForTarget(targetKind: Summary['targetKind'], targetId: string) {
    return [...this.map.values()]
      .filter((s) => s.targetKind === targetKind && s.targetId === targetId)
      .map((s) => structuredClone(s));
  }
}

class MemoryKv implements KeyValueStore {
  private m = new Map<string, unknown>();
  async get<T>(key: string) {
    const v = this.m.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }
  async set<T>(key: string, value: T) {
    this.m.set(key, structuredClone(value));
  }
  async delete(key: string) {
    this.m.delete(key);
  }
  async keys(prefix = '') {
    return [...this.m.keys()].filter((k) => k.startsWith(prefix));
  }
}

class MemorySettings implements SettingsStore {
  private s: Settings | undefined;
  private secrets: Secrets = { apiKeys: {} };
  private subs = new Set<(s: Settings) => void>();
  async get() {
    return this.s ? structuredClone(this.s) : undefined;
  }
  async set(settings: Settings) {
    this.s = structuredClone(settings);
    for (const cb of this.subs) cb(structuredClone(settings));
  }
  subscribe(cb: (s: Settings) => void): Unsubscribe {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
  async getSecrets() {
    return structuredClone(this.secrets);
  }
  async setSecrets(secrets: Secrets) {
    this.secrets = structuredClone(secrets);
  }
}

class MemoryBlobs implements BlobStore {
  private m = new Map<string, { data: Blob; meta: BlobMeta }>();
  constructor(private clock: Clock) {}
  async put(
    key: string,
    data: Blob | ArrayBuffer,
    meta: Omit<BlobMeta, 'bytes' | 'lastAccessedAt'>,
  ) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    this.m.set(key, {
      data: blob,
      meta: { ...meta, bytes: blob.size, lastAccessedAt: this.clock.now() },
    });
  }
  async get(key: string) {
    const e = this.m.get(key);
    if (e) e.meta.lastAccessedAt = this.clock.now();
    return e;
  }
  async has(key: string) {
    return this.m.has(key);
  }
  async delete(key: string) {
    this.m.delete(key);
  }
  async usage() {
    let n = 0;
    for (const e of this.m.values()) n += e.meta.bytes;
    return n;
  }
  entries() {
    return this.m;
  }
}

const PRIORITY_RANK = { interactive: 0, prefetch: 1, background: 2 } as const;

class MemoryJobs implements JobStore {
  private jobs = new Map<string, Job>();
  private subs = new Set<() => void>();
  constructor(
    private clock: Clock,
    private ids: IdGenerator,
  ) {}

  private notify() {
    for (const cb of this.subs) cb();
  }

  async enqueue(payload: JobPayload, opts: EnqueueOptions = {}) {
    if (opts.dedupeKey) {
      for (const j of this.jobs.values()) {
        if (
          j.dedupeKey === opts.dedupeKey &&
          (j.status === 'queued' || j.status === 'leased' || j.status === 'paused')
        ) {
          return structuredClone(j);
        }
      }
    }
    const now = this.clock.now();
    const job: Job = {
      id: this.ids.next(),
      type: payload.type,
      payload,
      priority: opts.priority ?? 'background',
      status: 'queued',
      attempts: 0,
      maxAttempts: opts.maxAttempts ?? 3,
      nextRunAt: now + (opts.delayMs ?? 0),
      dedupeKey: opts.dedupeKey,
      group: opts.group,
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    this.notify();
    return structuredClone(job);
  }

  async claim(limit: number, leaseMs: number, types?: Array<Job['type']>) {
    const now = this.clock.now();
    // A lease that expired after the last allowed attempt is a poison job: fail it.
    for (const j of this.jobs.values()) {
      if (j.status === 'leased' && (j.leaseUntil ?? 0) <= now && j.attempts >= j.maxAttempts) {
        j.status = 'failed';
        j.lastError = 'lease expired after max attempts';
        j.leaseUntil = undefined;
        j.updatedAt = now;
      }
    }
    const due = [...this.jobs.values()]
      .filter((j) => !types || types.includes(j.type))
      .filter(
        (j) =>
          (j.status === 'queued' && j.nextRunAt <= now) ||
          (j.status === 'leased' && (j.leaseUntil ?? 0) <= now),
      )
      .sort(
        (a, b) =>
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.nextRunAt - b.nextRunAt,
      )
      .slice(0, limit);
    for (const j of due) {
      j.status = 'leased';
      j.leaseUntil = now + leaseMs;
      j.attempts += 1;
      j.updatedAt = now;
    }
    return due.map((j) => structuredClone(j));
  }

  async heartbeat(id: string, leaseMs: number) {
    const j = this.jobs.get(id);
    if (j && j.status === 'leased') j.leaseUntil = this.clock.now() + leaseMs;
  }
  async complete(id: string) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.status = 'done';
    j.leaseUntil = undefined;
    j.updatedAt = this.clock.now();
    this.notify();
  }
  async fail(id: string, error: string, opts: { retryAfterMs?: number; permanent?: boolean } = {}) {
    const j = this.jobs.get(id);
    if (!j) return;
    const now = this.clock.now();
    j.lastError = error;
    j.leaseUntil = undefined;
    j.updatedAt = now;
    if (opts.permanent || j.attempts >= j.maxAttempts) {
      j.status = 'failed';
    } else {
      j.status = 'queued';
      j.nextRunAt = now + (opts.retryAfterMs ?? 2 ** j.attempts * 1000);
    }
    this.notify();
  }
  async cancel(id: string) {
    const j = this.jobs.get(id);
    if (j && (j.status === 'queued' || j.status === 'leased' || j.status === 'paused')) {
      j.status = 'cancelled';
      j.leaseUntil = undefined;
      j.updatedAt = this.clock.now();
      this.notify();
    }
  }
  async setProgress(id: string, done: number, total: number) {
    const j = this.jobs.get(id);
    if (!j) return;
    j.progress = { done, total };
    j.updatedAt = this.clock.now();
  }
  async defer(id: string, delayMs: number, reason?: string) {
    const j = this.jobs.get(id);
    if (!j || j.status !== 'leased') return;
    const now = this.clock.now();
    j.status = 'queued';
    j.leaseUntil = undefined;
    j.attempts = Math.max(0, j.attempts - 1);
    j.nextRunAt = now + Math.max(0, delayMs);
    if (reason) j.lastError = reason;
    j.updatedAt = now;
    this.notify();
  }
  private select(sel: JobSelector, statuses: Array<Job['status']>) {
    return [...this.jobs.values()].filter(
      (j) =>
        statuses.includes(j.status) &&
        (sel.id !== undefined || sel.group !== undefined) &&
        (sel.id === undefined || j.id === sel.id) &&
        (sel.group === undefined || j.group === sel.group),
    );
  }
  async pause(sel: JobSelector) {
    const js = this.select(sel, ['queued']);
    for (const j of js) {
      j.status = 'paused';
      j.updatedAt = this.clock.now();
    }
    if (js.length) this.notify();
    return js.length;
  }
  async resume(sel: JobSelector) {
    const js = this.select(sel, ['paused']);
    for (const j of js) {
      j.status = 'queued';
      j.updatedAt = this.clock.now();
    }
    if (js.length) this.notify();
    return js.length;
  }
  async cancelMany(sel: JobSelector) {
    const js = this.select(sel, ['queued', 'leased', 'paused']);
    for (const j of js) {
      j.status = 'cancelled';
      j.leaseUntil = undefined;
      j.updatedAt = this.clock.now();
    }
    if (js.length) this.notify();
    return js.length;
  }
  async get(id: string) {
    const j = this.jobs.get(id);
    return j ? structuredClone(j) : undefined;
  }
  async list(filter: { status?: Job['status']; type?: Job['type']; group?: string } = {}) {
    return [...this.jobs.values()]
      .filter(
        (j) =>
          (!filter.status || j.status === filter.status) &&
          (!filter.type || j.type === filter.type) &&
          (!filter.group || j.group === filter.group),
      )
      .map((j) => structuredClone(j));
  }
  async prune(olderThanMs: number) {
    const cutoff = this.clock.now() - olderThanMs;
    let n = 0;
    for (const [id, j] of this.jobs) {
      if (
        (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') &&
        j.updatedAt < cutoff
      ) {
        this.jobs.delete(id);
        n++;
      }
    }
    return n;
  }
  subscribe(cb: () => void): Unsubscribe {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
}

/** Complete in-memory StorageAdapter for unit tests and the future PWA prototype. */
export class MemoryStorage implements StorageAdapter {
  readonly kind = 'memory';
  settings = new MemorySettings();
  meta = new MemoryKv();
  stories = new MemoryStoryStore();
  threads: ThreadStore;
  articles: MemoryArticleStore;
  summaries = new MemorySummaryStore();
  readState = new MemoryReadStateStore();
  jobs: JobStore;
  blobs: MemoryBlobs;
  filters = new MemoryStore<FilterRule>((r) => r.id);
  userNotes = new MemoryStore<UserNote>((n) => n.user);
  lists = new MemoryStore<SavedList>((l) => l.id);
  savedQueries = new MemoryStore<SavedQuery>((q) => q.id);

  constructor(
    private clock: Clock,
    ids: IdGenerator,
  ) {
    this.threads = new MemoryThreadStore(clock);
    this.articles = new MemoryArticleStore(clock);
    this.jobs = new MemoryJobs(clock, ids);
    this.blobs = new MemoryBlobs(clock);
  }

  async usage(): Promise<StorageUsage> {
    const byCategory = {
      stories: this.stories.approxBytes(),
      threads: (this.threads as MemoryThreadStore).approxBytes(),
      articles: this.articles.approxBytes(),
      assets: await this.blobs.usage(),
      summaries: this.summaries.approxBytes(),
    };
    return { totalBytes: Object.values(byCategory).reduce((a, b) => a + b, 0), byCategory };
  }

  /** Reference eviction order from docs/CONTRACTS.md: assets, articles, threads. */
  async evict(policy: EvictionPolicy): Promise<EvictionReport> {
    const report: EvictionReport = {
      freedBytes: 0,
      evicted: { assets: 0, articles: 0, threads: 0 },
    };
    const used = async () => (await this.usage()).totalBytes;
    if ((await used()) <= policy.highWatermark * policy.budgetBytes) return report;
    const target = policy.lowWatermark * policy.budgetBytes;
    const saved = new Set([
      ...(await this.readState.query({}))
        .filter((r) => r.saved || r.pinned || r.starred)
        .map((r) => r.storyId),
      ...(await this.lists.all()).flatMap((l) => l.storyIds),
    ]);

    const assets = [...this.blobs.entries()]
      .filter(([, e]) => !e.meta.pinned)
      .sort((a, b) => a[1].meta.lastAccessedAt - b[1].meta.lastAccessedAt);
    for (const [key, e] of assets) {
      if ((await used()) <= target) return report;
      await this.blobs.delete(key);
      report.freedBytes += e.meta.bytes;
      report.evicted.assets++;
    }
    const arts = (await this.articles.all())
      .filter((a) => !a.storyIds.some((id) => saved.has(id)) && !a.evicted)
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    for (const a of arts) {
      if ((await used()) <= target) return report;
      await this.articles.put({ ...a, doc: undefined, evicted: true, sizeBytes: 0 });
      report.freedBytes += a.sizeBytes;
      report.evicted.articles++;
    }
    const threads = (await this.threads.all())
      .filter((t) => !saved.has(t.storyId) && !t.evicted)
      .sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
    for (const t of threads) {
      if ((await used()) <= target) return report;
      (this.threads as MemoryThreadStore).tombstone(t.storyId);
      report.freedBytes += t.sizeBytes;
      report.evicted.threads++;
    }
    return report;
  }

  async *exportAll(): AsyncIterable<BackupChunk> {
    const exportedAt = this.clock.now();
    const stores: Array<[string, Store<unknown, never>]> = [
      ['stories', this.stories as never],
      ['threads', this.threads as never],
      ['articles', this.articles as never],
      ['summaries', this.summaries as never],
      ['readState', this.readState as never],
      ['filters', this.filters as never],
      ['userNotes', this.userNotes as never],
      ['lists', this.lists as never],
      ['savedQueries', this.savedQueries as never],
    ];
    for (const [store, s] of stores) {
      yield { format: 'newswire.backup', version: 1, store, exportedAt, records: await s.all() };
    }
  }

  async importChunk(chunk: BackupChunk) {
    const target = (this as unknown as Record<string, Store<unknown, never> | undefined>)[
      chunk.store
    ];
    if (!target || typeof target.putMany !== 'function')
      return { imported: 0, skipped: chunk.records.length };
    await target.putMany(chunk.records as never[]);
    return { imported: chunk.records.length, skipped: 0 };
  }

  async close() {}
}
