import type { Services } from '../adapters';
import { FakeClock, SequentialIds } from './fake-clock';
import { FakeNet } from './fake-net';
import { FakePlatform } from './fake-platform';
import { MemoryStorage } from './memory-storage';

export { FakeClock, SequentialIds, systemClock } from './fake-clock';
export { FakeNet } from './fake-net';
export type { FakeReply, FakeRoute } from './fake-net';
export { FakePlatform } from './fake-platform';
export { MemoryStorage, MemoryStore } from './memory-storage';
export { readFixture, readFixtureJson } from './fixtures';

export interface TestServices extends Services {
  clock: FakeClock;
  ids: SequentialIds;
  storage: MemoryStorage;
  net: FakeNet;
  platform: FakePlatform;
}

/** Fresh, isolated service bundle for one test. */
export function createTestServices(): TestServices {
  const clock = new FakeClock();
  const ids = new SequentialIds('job');
  return {
    clock,
    ids,
    storage: new MemoryStorage(clock, ids),
    net: new FakeNet(),
    platform: new FakePlatform(),
  };
}
