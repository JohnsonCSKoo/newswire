import { describe, expect, it } from 'vitest';
import { defaultSettingsValues } from '@core/settings';
import { nextHour, scheduledPlans } from './router';

describe('nextHour', () => {
  it('picks today or tomorrow', () => {
    const at = new Date(2026, 5, 1, 6, 30).getTime();
    expect(nextHour(7, at)).toBe(new Date(2026, 5, 1, 7).getTime());
    expect(nextHour(6, at)).toBe(new Date(2026, 5, 2, 6).getTime());
  });
});

describe('scheduledPlans', () => {
  const { offline } = defaultSettingsValues();

  it('follows the auto-cache rule', () => {
    expect(scheduledPlans({ ...offline, autoCacheRule: 'off' })).toEqual([]);
    expect(scheduledPlans({ ...offline, autoCacheRule: 'saved-only' })).toMatchObject([
      { kind: 'saved', include: ['saved', 'pinned'] },
    ]);
    expect(
      scheduledPlans({
        ...offline,
        autoCacheRule: 'top-n',
        autoCacheTopN: 10,
        cacheFeeds: ['top', 'ask'],
      }),
    ).toMatchObject([
      { kind: 'feed', feed: { kind: 'top' }, topN: 10 },
      { kind: 'feed', feed: { kind: 'ask' }, topN: 10 },
    ]);
  });
});
