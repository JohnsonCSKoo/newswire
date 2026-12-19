import { describe, expect, it } from 'vitest';
import { createTestServices } from './index';

describe('FakeClock', () => {
  it('releases sleepers on advance', async () => {
    const { clock } = createTestServices();
    let done = false;
    const p = clock.sleep(500).then(() => (done = true));
    await clock.advance(499);
    expect(done).toBe(false);
    await clock.advance(1);
    await p;
    expect(done).toBe(true);
  });
});
