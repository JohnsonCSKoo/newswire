/**
 * Durable job queue on IndexedDB.
 *
 * - Every state change is one readwrite transaction on `jobs`, so concurrent
 *   contexts (service worker, offscreen, options page) never double-claim.
 * - Leases: claim() sets `leaseUntil`; a worker that dies simply stops renewing
 *   and the next claim() re-leases the job. Each claim consumes an attempt, so a
 *   job that keeps killing its worker ends up `failed` instead of looping forever.
 * - Ordering: priority rank (interactive < prefetch < background), then nextRunAt.
 */
import type {
  Clock,
  EnqueueOptions,
  IdGenerator,
  JobSelector,
  JobStore,
  Unsubscribe,
} from '../adapters';
import type { Job, JobPayload, JobPriority } from '../types';
import type { StorageCtx } from './ctx';
import { S } from './schema';

const RANK: Record<JobPriority, number> = { interactive: 0, prefetch: 1, background: 2 };
const LIVE: Array<Job['status']> = ['queued', 'leased', 'paused'];
/** Exponential backoff base and cap. */
const BACKOFF_BASE_MS = 1000;
export const MAX_BACKOFF_MS = 30 * 60_000;

type JobRow = Job & { rank: number };

const toJob = ({ rank: _r, ...job }: JobRow): Job => job;

export function backoffMs(attempts: number): number {
  return Math.min(2 ** attempts * BACKOFF_BASE_MS, MAX_BACKOFF_MS);
}

export interface JobStoreOptions {
  /** Wake other contexts (offscreen pump) when jobs change. Off by default. */
  channelName?: string;
}

export class IdbJobStore implements JobStore {
  private subs = new Set<() => void>();
  private channel?: BroadcastChannel;
  private clock: Clock;
  private ids: IdGenerator;

  constructor(
    private ctx: StorageCtx,
    opts: JobStoreOptions = {},
  ) {
    this.clock = ctx.clock;
    this.ids = ctx.ids;
    if (opts.channelName && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(opts.channelName);
      this.channel.onmessage = () => this.fire();
    }
  }

  close() {
    this.channel?.close();
    this.channel = undefined;
    this.subs.clear();
  }

  private fire() {
    for (const cb of [...this.subs]) cb();
  }

  /** Notify local subscribers and other contexts. */
  private notify() {
    this.fire();
    try {
      this.channel?.postMessage(1);
    } catch {
      /* channel closed */
    }
  }

  private tx() {
    return this.ctx.db.transaction(S.jobs, 'readwrite');
  }

  async enqueue(payload: JobPayload, opts: EnqueueOptions = {}): Promise<Job> {
    const created = await this.ctx.write('jobs', async () => {
      const tx = this.tx();
      if (opts.dedupeKey) {
        const same = (await tx.store.index('dedupe').getAll(opts.dedupeKey)) as JobRow[];
        const live = same.find((j) => LIVE.includes(j.status));
        if (live) {
          await tx.done;
          return { job: toJob(live), fresh: false };
        }
      }
      const now = this.clock.now();
      const priority = opts.priority ?? 'background';
      const row: JobRow = {
        id: this.ids.next(),
        type: payload.type,
        payload,
        priority,
        rank: RANK[priority],
        status: 'queued',
        attempts: 0,
        maxAttempts: opts.maxAttempts ?? 3,
        nextRunAt: now + (opts.delayMs ?? 0),
        dedupeKey: opts.dedupeKey,
        group: opts.group,
        createdAt: now,
        updatedAt: now,
      };
      await tx.store.add(row);
      await tx.done;
      return { job: toJob(row), fresh: true };
    });
    if (created.fresh) this.notify();
    return created.job;
  }

  async claim(limit: number, leaseMs: number, types?: Array<Job['type']>): Promise<Job[]> {
    if (limit <= 0) return [];
    const claimed = await this.ctx.write('jobs', async () => {
      const tx = this.tx();
      const now = this.clock.now();
      const want = (j: JobRow) => !types || types.includes(j.type);
      const picked: JobRow[] = [];

      // Expired leases: poison jobs fail, the rest are reclaimable.
      const expired = (await tx.store
        .index('lease')
        .getAll(IDBKeyRange.bound(['leased', 0], ['leased', now]))) as JobRow[];
      for (const j of expired) {
        if (j.attempts >= j.maxAttempts) {
          await tx.store.put({
            ...j,
            status: 'failed',
            lastError: 'lease expired after max attempts',
            leaseUntil: undefined,
            updatedAt: now,
          });
        } else if (want(j)) {
          picked.push(j);
        }
      }

      for (let rank = 0; rank <= 2; rank++) {
        if (picked.length >= limit && !picked.some((j) => j.rank > rank)) {
          // Enough candidates, but a lower-priority expired lease could still be outranked.
        }
        let cursor = await tx.store
          .index('queue')
          .openCursor(IDBKeyRange.bound(['queued', rank, 0], ['queued', rank, now]));
        let taken = 0;
        while (cursor && taken < limit) {
          const j = cursor.value as JobRow;
          if (want(j)) {
            picked.push(j);
            taken++;
          }
          cursor = await cursor.continue();
        }
        if (picked.filter((j) => j.rank <= rank).length >= limit) break;
      }

      picked.sort((a, b) => a.rank - b.rank || a.nextRunAt - b.nextRunAt);
      const take = picked.slice(0, limit);
      const out: Job[] = [];
      for (const j of take) {
        const next: JobRow = {
          ...j,
          status: 'leased',
          leaseUntil: now + leaseMs,
          attempts: j.attempts + 1,
          updatedAt: now,
        };
        await tx.store.put(next);
        out.push(toJob(next));
      }
      await tx.done;
      return out;
    });
    return claimed;
  }

  private async mutate(id: string, fn: (j: JobRow, now: number) => JobRow | undefined) {
    const changed = await this.ctx.write('jobs', async () => {
      const tx = this.tx();
      const row = (await tx.store.get(id)) as JobRow | undefined;
      let did = false;
      if (row) {
        const next = fn(row, this.clock.now());
        if (next) {
          await tx.store.put(next);
          did = true;
        }
      }
      await tx.done;
      return did;
    });
    return changed;
  }

  async heartbeat(id: string, leaseMs: number): Promise<void> {
    await this.mutate(id, (j, now) =>
      j.status === 'leased' ? { ...j, leaseUntil: now + leaseMs } : undefined,
    );
  }

  async complete(id: string): Promise<void> {
    const did = await this.mutate(id, (j, now) =>
      j.status === 'cancelled'
        ? undefined
        : { ...j, status: 'done', leaseUntil: undefined, updatedAt: now },
    );
    if (did) this.notify();
  }

  async fail(
    id: string,
    error: string,
    opts: { retryAfterMs?: number; permanent?: boolean } = {},
  ): Promise<void> {
    const did = await this.mutate(id, (j, now) => {
      if (j.status === 'cancelled') return undefined;
      const dead = opts.permanent || j.attempts >= j.maxAttempts;
      return {
        ...j,
        lastError: error,
        leaseUntil: undefined,
        updatedAt: now,
        status: dead ? 'failed' : 'queued',
        nextRunAt: dead ? j.nextRunAt : now + (opts.retryAfterMs ?? backoffMs(j.attempts)),
      };
    });
    if (did) this.notify();
  }

  async cancel(id: string): Promise<void> {
    const did = await this.mutate(id, (j, now) =>
      LIVE.includes(j.status)
        ? { ...j, status: 'cancelled', leaseUntil: undefined, updatedAt: now }
        : undefined,
    );
    if (did) this.notify();
  }

  async setProgress(id: string, done: number, total: number): Promise<void> {
    await this.mutate(id, (j, now) => ({ ...j, progress: { done, total }, updatedAt: now }));
  }

  async defer(id: string, delayMs: number, reason?: string): Promise<void> {
    const did = await this.mutate(id, (j, now) =>
      j.status !== 'leased'
        ? undefined
        : {
            ...j,
            status: 'queued',
            leaseUntil: undefined,
            attempts: Math.max(0, j.attempts - 1),
            nextRunAt: now + Math.max(0, delayMs),
            lastError: reason ?? j.lastError,
            updatedAt: now,
          },
    );
    if (did) this.notify();
  }

  private async select(tx: ReturnType<IdbJobStore['tx']>, sel: JobSelector): Promise<JobRow[]> {
    if (sel.id !== undefined) {
      const row = (await tx.store.get(sel.id)) as JobRow | undefined;
      if (!row) return [];
      if (sel.group !== undefined && row.group !== sel.group) return [];
      return [row];
    }
    if (sel.group !== undefined) {
      return (await tx.store.index('group').getAll(sel.group)) as JobRow[];
    }
    return [];
  }

  private async transition(
    sel: JobSelector,
    from: Array<Job['status']>,
    to: Job['status'],
  ): Promise<number> {
    const n = await this.ctx.write('jobs', async () => {
      const tx = this.tx();
      const now = this.clock.now();
      let n = 0;
      for (const j of await this.select(tx, sel)) {
        if (!from.includes(j.status)) continue;
        await tx.store.put({
          ...j,
          status: to,
          updatedAt: now,
          ...(to === 'cancelled' ? { leaseUntil: undefined } : {}),
        });
        n++;
      }
      await tx.done;
      return n;
    });
    if (n) this.notify();
    return n;
  }

  pause(sel: JobSelector): Promise<number> {
    return this.transition(sel, ['queued'], 'paused');
  }
  resume(sel: JobSelector): Promise<number> {
    return this.transition(sel, ['paused'], 'queued');
  }
  cancelMany(sel: JobSelector): Promise<number> {
    return this.transition(sel, LIVE, 'cancelled');
  }

  async get(id: string): Promise<Job | undefined> {
    const row = (await this.ctx.db.get(S.jobs, id)) as JobRow | undefined;
    return row ? toJob(row) : undefined;
  }

  async list(filter: { status?: Job['status']; type?: Job['type']; group?: string } = {}) {
    const db = this.ctx.db;
    let rows: JobRow[];
    if (filter.group !== undefined) {
      rows = (await db.getAllFromIndex(S.jobs, 'group', filter.group)) as JobRow[];
    } else if (filter.status !== undefined) {
      rows = (await db.getAllFromIndex(S.jobs, 'status', filter.status)) as JobRow[];
    } else {
      rows = (await db.getAll(S.jobs)) as JobRow[];
    }
    return rows
      .filter(
        (j) =>
          (!filter.status || j.status === filter.status) &&
          (!filter.type || j.type === filter.type) &&
          (!filter.group || j.group === filter.group),
      )
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
      .map(toJob);
  }

  async prune(olderThanMs: number): Promise<number> {
    const cutoff = this.clock.now() - olderThanMs;
    return this.ctx.write('jobs', async () => {
      const tx = this.tx();
      let n = 0;
      for (const status of ['done', 'failed', 'cancelled'] as const) {
        const rows = (await tx.store.index('status').getAll(status)) as JobRow[];
        for (const j of rows) {
          if (j.updatedAt < cutoff) {
            await tx.store.delete(j.id);
            n++;
          }
        }
      }
      await tx.done;
      return n;
    });
  }

  subscribe(cb: () => void): Unsubscribe {
    this.subs.add(cb);
    return () => this.subs.delete(cb);
  }
}
