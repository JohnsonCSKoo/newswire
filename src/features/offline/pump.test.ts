import { describe, expect, it, vi } from 'vitest';
import { NetError } from '@core/adapters';
import { createTestServices } from '@core/testing';
import { PermanentJobError, createJobPump, createJobRegistry } from './pump';

describe('JobPump & JobRegistry', () => {
  it('runs due jobs respecting priority and concurrency, and broadcasts progress & finished events', async () => {
    const services = createTestServices();
    const registry = createJobRegistry();
    const events: unknown[] = [];
    services.platform.bus.onMessage((msg) => {
      events.push(msg);
    });

    let active = 0;
    let peak = 0;
    const order: number[] = [];

    registry.register('fetch-thread', async (job) => {
      active++;
      peak = Math.max(peak, active);
      if (job.payload.type === 'fetch-thread') order.push(job.payload.storyId);
      await Promise.resolve();
      active--;
    });

    await services.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 1, persist: true },
      { priority: 'background' },
    );
    await services.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 2, persist: true },
      { priority: 'interactive' },
    );
    await services.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 3, persist: true },
      { priority: 'prefetch' },
    );

    const pump = createJobPump(services, registry, { concurrency: 2 });
    const res = await pump.runOnce();
    expect(res).toEqual({ ran: 3, remaining: 0 });
    expect(peak).toBeLessThanOrEqual(2);
    // interactive (2) and prefetch (3) claimed before background (1)
    expect(order[0]).toBe(2);
    expect(order[1]).toBe(3);
    expect(order[2]).toBe(1);

    const finished = events.filter(
      (e): e is { event: string; ok: boolean } =>
        typeof e === 'object' && e !== null && (e as { event?: string }).event === 'job.finished',
    );
    expect(finished).toHaveLength(3);
    expect(finished.every((e) => e.ok)).toBe(true);
  });

  it('retries failed jobs with backoff, respects NetError retryAfter, and stops on PermanentJobError', async () => {
    const services = createTestServices();
    const registry = createJobRegistry();

    let attempts = 0;
    registry.register('fetch-thread', async () => {
      attempts++;
      if (attempts === 1) {
        throw new NetError({ kind: 'rate-limited', retryAfter: 5, message: '429' });
      }
    });
    registry.register('fetch-article', async () => {
      throw new PermanentJobError('unsupported scheme');
    });

    const jRetry = await services.storage.jobs.enqueue(
      { type: 'fetch-thread', storyId: 10, persist: true },
      { maxAttempts: 3 },
    );
    const jPerm = await services.storage.jobs.enqueue(
      { type: 'fetch-article', url: 'ftp://bad', persist: true },
      { maxAttempts: 3 },
    );

    const pump = createJobPump(services, registry, { concurrency: 2 });
    await pump.runOnce();

    // Permanent error -> failed immediately without retrying
    expect((await services.storage.jobs.get(jPerm.id))?.status).toBe('failed');
    expect((await services.storage.jobs.get(jPerm.id))?.attempts).toBe(1);

    // Rate-limited error -> queued with 5s retryAfter
    const mid = await services.storage.jobs.get(jRetry.id);
    expect(mid?.status).toBe('queued');
    expect(mid?.nextRunAt).toBe(services.clock.now() + 5_000);

    // Not due yet
    expect((await pump.runOnce()).ran).toBe(0);

    // Advance clock past retryAfter -> succeeds on attempt 2
    services.clock.advance(5_000);
    expect((await pump.runOnce()).ran).toBe(1);
    expect((await services.storage.jobs.get(jRetry.id))?.status).toBe('done');
  });

  it('automatically heartbeats long-running jobs so leases do not expire', async () => {
    const services = createTestServices();
    const registry = createJobRegistry();

    let finishJob!: () => void;
    const started = new Promise<void>((resolve) => {
      registry.register('fetch-thread', async () => {
        resolve();
        await new Promise<void>((r) => {
          finishJob = r;
        });
      });
    });

    const job = await services.storage.jobs.enqueue({
      type: 'fetch-thread',
      storyId: 77,
      persist: true,
    });

    const pump = createJobPump(services, registry, {
      leaseMs: 3_000,
      heartbeatIntervalMs: 1_000,
    });

    const runPromise = pump.runOnce();
    await started;

    const initialLease = (await services.storage.jobs.get(job.id))?.leaseUntil ?? 0;

    // Advance clock twice: heartbeat should extend leaseUntil beyond initialLease
    services.clock.advance(1_000);
    await Promise.resolve();
    await Promise.resolve();
    services.clock.advance(1_000);
    await Promise.resolve();
    await Promise.resolve();

    const renewedLease = (await services.storage.jobs.get(job.id))?.leaseUntil ?? 0;
    expect(renewedLease).toBeGreaterThan(initialLease);

    finishJob();
    await runPromise;
    expect((await services.storage.jobs.get(job.id))?.status).toBe('done');
  });

  it('aborts and defers in-flight jobs cleanly on graceful stop()', async () => {
    const services = createTestServices();
    const registry = createJobRegistry();
    const onAborted = vi.fn();

    let signalStarted!: () => void;
    const jobStarted = new Promise<void>((r) => {
      signalStarted = r;
    });

    registry.register('fetch-thread', async (_job, s, ctx) => {
      signalStarted();
      try {
        await s.clock.sleep(60_000, ctx.signal);
      } catch (e) {
        onAborted();
        throw e;
      }
    });

    const job = await services.storage.jobs.enqueue({
      type: 'fetch-thread',
      storyId: 99,
      persist: true,
    });

    const pump = createJobPump(services, registry, { pollIntervalMs: 10_000 });
    pump.start();
    await jobStarted;
    expect(pump.isRunning()).toBe(true);
    expect(pump.activeCount()).toBe(1);

    await pump.stop();
    expect(pump.isRunning()).toBe(false);
    expect(pump.activeCount()).toBe(0);
    expect(onAborted).toHaveBeenCalledTimes(1);

    // Deferred without spending an attempt so it can run again next time
    const after = await services.storage.jobs.get(job.id);
    expect(after?.status).toBe('queued');
    expect(after?.attempts).toBe(0);
  });
});
