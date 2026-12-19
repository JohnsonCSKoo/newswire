import type { Clock, IdGenerator } from '../adapters';

interface Sleeper {
  at: number;
  resolve: () => void;
  reject: (e: unknown) => void;
}

/** Manually advanced clock. `sleep` resolves only when `advance()` passes its deadline. */
export class FakeClock implements Clock {
  private t: number;
  private sleepers: Sleeper[] = [];

  constructor(start = Date.UTC(2026, 11, 18, 12, 0, 0)) {
    this.t = start;
  }

  now(): number {
    return this.t;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const s: Sleeper = { at: this.t + ms, resolve, reject };
      this.sleepers.push(s);
      signal?.addEventListener('abort', () => {
        this.sleepers = this.sleepers.filter((x) => x !== s);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  }

  /** Move time forward and release due sleepers (in deadline order). */
  async advance(ms: number): Promise<void> {
    this.t += ms;
    const due = this.sleepers.filter((s) => s.at <= this.t).sort((a, b) => a.at - b.at);
    this.sleepers = this.sleepers.filter((s) => s.at > this.t);
    for (const s of due) {
      s.resolve();
      await Promise.resolve();
    }
  }

  set(ms: number): void {
    this.t = ms;
  }
}

/** Deterministic ids: id-1, id-2, ... */
export class SequentialIds implements IdGenerator {
  private n = 0;
  constructor(private prefix = 'id') {}
  next(): string {
    this.n += 1;
    return `${this.prefix}-${this.n}`;
  }
}

/** Real clock for non-test composition roots (kept here so tests and prod share the shape). */
export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const h = setTimeout(resolve, ms);
      signal?.addEventListener('abort', () => {
        clearTimeout(h);
        reject(new DOMException('Aborted', 'AbortError'));
      });
    }),
};
