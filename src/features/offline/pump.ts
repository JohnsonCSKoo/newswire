/**
 * Durable job pump and handler registry.
 *
 * Claims due jobs from `storage.jobs`, runs registered handlers with bounded
 * concurrency and periodic lease heartbeats (via `services.clock.sleep`), and
 * broadcasts `job.progress` / `job.finished` events over `platform.bus`.
 */
import { NetError } from '@core/adapters';
import type { Services, Unsubscribe } from '@core/adapters';
import type { EventOf } from '@core/messages';
import type { JobHandler, JobRegistry } from '@core/services';
import type { Job, JobType } from '@core/types';

/** Thrown by a job handler when retrying cannot succeed (marks job permanently failed). */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentJobError';
  }
}

/** Create a typed JobRegistry mapping job types to handlers. */
export function createJobRegistry(): JobRegistry {
  const handlers = new Map<JobType, JobHandler>();
  return {
    register<T extends JobType>(type: T, handler: JobHandler<T>): void {
      handlers.set(type, handler as JobHandler);
    },
    get(type: JobType): JobHandler | undefined {
      return handlers.get(type);
    },
    types(): JobType[] {
      return [...handlers.keys()];
    },
  };
}

export interface JobPumpOptions {
  /** Max concurrent in-flight jobs. Default: 3. */
  concurrency?: number;
  /** Lease duration in ms. Default: 30_000. */
  leaseMs?: number;
  /** Interval between automatic lease renewals in ms. Default: floor(leaseMs / 3). */
  heartbeatIntervalMs?: number;
  /** Poll interval when idle in continuous `start()` mode. Default: 5_000. */
  pollIntervalMs?: number;
  /** Restrict claiming to these job types. Default: all types registered in `registry`. */
  types?: JobType[];
}

export interface RunOnceOptions {
  /** Stop claiming new jobs once this many ms have elapsed (checked via `clock.now()`). */
  budgetMs?: number;
  /** Stop claiming new jobs once this many jobs have been claimed in this call. */
  maxJobs?: number;
}

export interface PumpRunResult {
  ran: number;
  remaining: number;
}

export class JobPump {
  private readonly concurrency: number;
  private readonly leaseMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly pollIntervalMs: number;
  private readonly explicitTypes?: JobType[];

  private running = false;
  private stopController: AbortController | undefined;
  private wakeController: AbortController | undefined;
  private unsubJobs: Unsubscribe | undefined;
  private loopPromise: Promise<void> | undefined;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly services: Services,
    private readonly registry: JobRegistry,
    opts: JobPumpOptions = {},
  ) {
    this.concurrency = Math.max(1, opts.concurrency ?? 3);
    this.leaseMs = Math.max(100, opts.leaseMs ?? 30_000);
    this.heartbeatIntervalMs = Math.max(
      50,
      opts.heartbeatIntervalMs ?? Math.floor(this.leaseMs / 3),
    );
    this.pollIntervalMs = Math.max(50, opts.pollIntervalMs ?? 5_000);
    this.explicitTypes = opts.types;
  }

  isRunning(): boolean {
    return this.running;
  }

  activeCount(): number {
    return this.inFlight.size;
  }

  private claimTypes(): JobType[] | undefined {
    if (this.explicitTypes) return this.explicitTypes;
    const registered = this.registry.types();
    return registered.length > 0 ? registered : undefined;
  }

  private emit<T extends 'job.progress' | 'job.finished'>(event: EventOf<T>): void {
    this.services.platform.bus.broadcast(event);
  }

  private async runJob(job: Job, parentSignal?: AbortSignal): Promise<void> {
    const handler = this.registry.get(job.type);
    if (!handler) {
      await this.services.storage.jobs.fail(job.id, `No handler registered for ${job.type}`, {
        permanent: true,
      });
      this.emit({ event: 'job.finished', jobId: job.id, ok: false });
      return;
    }

    const jobController = new AbortController();
    const onParentAbort = () => jobController.abort();
    if (parentSignal) {
      if (parentSignal.aborted) {
        jobController.abort();
      } else {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }
    }

    const hbController = new AbortController();
    const heartbeatLoop = (async () => {
      while (!hbController.signal.aborted && !jobController.signal.aborted) {
        try {
          await this.services.clock.sleep(this.heartbeatIntervalMs, hbController.signal);
        } catch {
          return;
        }
        if (hbController.signal.aborted || jobController.signal.aborted) return;
        try {
          await this.services.storage.jobs.heartbeat(job.id, this.leaseMs);
        } catch {
          return;
        }
      }
    })();

    const ctx = {
      signal: jobController.signal,
      heartbeat: () => this.services.storage.jobs.heartbeat(job.id, this.leaseMs),
    };

    this.emit({ event: 'job.progress', jobId: job.id, done: 0, total: 1 });

    try {
      await handler(job as Job & { type: typeof job.type }, this.services, ctx);
      const current = await this.services.storage.jobs.get(job.id);
      if (current && current.status === 'leased') {
        await this.services.storage.jobs.complete(job.id);
      }
      this.emit({ event: 'job.progress', jobId: job.id, done: 1, total: 1 });
      this.emit({ event: 'job.finished', jobId: job.id, ok: true });
    } catch (err) {
      if (jobController.signal.aborted) {
        await this.services.storage.jobs.defer(job.id, 0, 'aborted');
        this.emit({ event: 'job.finished', jobId: job.id, ok: false });
      } else {
        const message = err instanceof Error ? err.message : String(err);
        const failOpts: { retryAfterMs?: number; permanent?: boolean } = {};
        if (err instanceof PermanentJobError) {
          failOpts.permanent = true;
        } else if (err instanceof NetError && err.info.retryAfter !== undefined) {
          failOpts.retryAfterMs = err.info.retryAfter * 1000;
        }
        await this.services.storage.jobs.fail(job.id, message, failOpts);
        this.emit({ event: 'job.finished', jobId: job.id, ok: false });
      }
    } finally {
      hbController.abort();
      if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
      await heartbeatLoop;
    }
  }

  /**
   * Drain due jobs until the queue has no more immediately runnable work,
   * `maxJobs` is reached, `budgetMs` elapses, or `stop()` is called.
   */
  async runOnce(opts: RunOnceOptions = {}): Promise<PumpRunResult> {
    const startedAt = this.services.clock.now();
    const maxJobs = opts.maxJobs ?? Infinity;
    const budgetMs = opts.budgetMs ?? Infinity;
    const stopSignal = this.stopController?.signal;
    let ran = 0;

    const canClaimMore = () => {
      if (stopSignal?.aborted) return false;
      if (ran >= maxJobs) return false;
      if (Number.isFinite(budgetMs) && this.services.clock.now() - startedAt >= budgetMs) {
        return false;
      }
      return true;
    };

    const batchInFlight = new Set<Promise<void>>();

    while (true) {
      while (canClaimMore() && this.inFlight.size < this.concurrency) {
        const slots = Math.min(this.concurrency - this.inFlight.size, maxJobs - ran);
        const claimed = await this.services.storage.jobs.claim(
          slots,
          this.leaseMs,
          this.claimTypes(),
        );
        if (claimed.length === 0) break;

        for (const job of claimed) {
          ran += 1;
          const p = this.runJob(job, stopSignal).finally(() => {
            this.inFlight.delete(p);
            batchInFlight.delete(p);
          });
          this.inFlight.add(p);
          batchInFlight.add(p);
        }
      }

      if (batchInFlight.size === 0) break;
      await Promise.race(batchInFlight);
      if (!canClaimMore()) {
        await Promise.all(batchInFlight);
        break;
      }
    }

    const queued = await this.services.storage.jobs.list({ status: 'queued' });
    const leased = await this.services.storage.jobs.list({ status: 'leased' });
    return { ran, remaining: queued.length + leased.length };
  }

  /** Start continuously pumping due jobs until `stop()` is called. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.stopController = new AbortController();
    const stopSignal = this.stopController.signal;

    this.unsubJobs = this.services.storage.jobs.subscribe(() => {
      this.wakeController?.abort();
    });

    this.loopPromise = (async () => {
      while (!stopSignal.aborted) {
        await this.runOnce();
        if (stopSignal.aborted) break;
        this.wakeController = new AbortController();
        const wakeSignal = this.wakeController.signal;
        const onStop = () => this.wakeController?.abort();
        stopSignal.addEventListener('abort', onStop, { once: true });
        try {
          await this.services.clock.sleep(this.pollIntervalMs, wakeSignal);
        } catch {
          // Woken by new job or stop()
        } finally {
          stopSignal.removeEventListener('abort', onStop);
          this.wakeController = undefined;
        }
      }
    })();
  }

  /** Gracefully stop the pump: abort in-flight jobs, unsubscribe, and wait for cleanup. */
  async stop(): Promise<void> {
    if (!this.running && this.inFlight.size === 0) return;
    this.running = false;
    this.unsubJobs?.();
    this.unsubJobs = undefined;
    this.stopController?.abort();
    this.wakeController?.abort();
    if (this.loopPromise) {
      await this.loopPromise;
      this.loopPromise = undefined;
    }
    if (this.inFlight.size > 0) {
      await Promise.all([...this.inFlight]);
    }
    this.stopController = undefined;
  }
}

export function createJobPump(
  services: Services,
  registry: JobRegistry,
  opts?: JobPumpOptions,
): JobPump {
  return new JobPump(services, registry, opts);
}
