import { describe, expect, it } from 'vitest';
import type { ReadState, Story } from '@core/types';
import { computePointsPerHour, filterByTimeWindow, filterUnread, sortStories } from './ranking';

const NOW_SEC = 1_700_000_000;
const NOW_MS = NOW_SEC * 1000;

function story(overrides: Partial<Story> & { id: number }): Story {
  return {
    kind: 'story',
    title: `Story ${overrides.id}`,
    time: NOW_SEC - 3600,
    score: 50,
    descendants: 10,
    ...overrides,
  };
}

describe('filters/ranking', () => {
  describe('sortStories', () => {
    const stories: Story[] = [
      story({ id: 1, rank: 2, score: 300, descendants: 50, time: NOW_SEC - 10 * 3600 }),
      story({ id: 2, rank: 1, score: 120, descendants: 200, time: NOW_SEC - 1 * 3600 }),
      story({ id: 3, rank: 3, score: 20, descendants: 5, time: NOW_SEC - 60 }),
    ];

    it('sorts by hn/rank default without mutating input', () => {
      const originalIds = stories.map((s) => s.id);
      const sorted = sortStories(stories, 'hn');
      expect(sorted.map((s) => s.id)).toEqual([2, 1, 3]);
      expect(stories.map((s) => s.id)).toEqual(originalIds);
      expect(sortStories(stories, 'rank').map((s) => s.id)).toEqual([2, 1, 3]);
    });

    it('sorts by points, comments, and newest', () => {
      expect(sortStories(stories, 'points').map((s) => s.id)).toEqual([1, 2, 3]);
      expect(sortStories(stories, 'comments').map((s) => s.id)).toEqual([2, 1, 3]);
      expect(sortStories(stories, 'newest').map((s) => s.id)).toEqual([3, 2, 1]);
    });

    it('sorts by points-per-hour velocity with age smoothing', () => {
      // With smoothing = 2h:
      // id=1: 300 / (10 + 2) = 25 pts/hr
      // id=2: 120 / (1 + 2)  = 40 pts/hr
      // id=3: 20  / (0.0167 + 2) ~= 9.9 pts/hr (smoothing stops brand-new low-score post from spiking!)
      expect(computePointsPerHour(stories[1]!, NOW_MS)).toBeCloseTo(40, 2);
      expect(computePointsPerHour(stories[0]!, NOW_MS)).toBeCloseTo(25, 2);
      expect(computePointsPerHour(stories[2]!, NOW_MS)).toBeLessThan(10);

      expect(sortStories(stories, 'points-per-hour', NOW_MS).map((s) => s.id)).toEqual([2, 1, 3]);
    });
  });

  describe('filterByTimeWindow', () => {
    const stories: Story[] = [
      story({ id: 1, time: NOW_SEC - 2 * 3600 }), // 2h ago
      story({ id: 2, time: NOW_SEC - 2 * 86400 }), // 2d ago
      story({ id: 3, time: NOW_SEC - 10 * 86400 }), // 10d ago
      story({ id: 4, time: NOW_SEC - 40 * 86400 }), // 40d ago
    ];

    it('filters by 24h, 7d, 30d, and all', () => {
      expect(filterByTimeWindow(stories, '24h', NOW_MS).map((s) => s.id)).toEqual([1]);
      expect(filterByTimeWindow(stories, '7d', NOW_MS).map((s) => s.id)).toEqual([1, 2]);
      expect(filterByTimeWindow(stories, '30d', NOW_MS).map((s) => s.id)).toEqual([1, 2, 3]);
      expect(filterByTimeWindow(stories, 'all', NOW_MS).map((s) => s.id)).toEqual([1, 2, 3, 4]);
      expect(filterByTimeWindow(stories, 'any', NOW_MS).map((s) => s.id)).toEqual([1, 2, 3, 4]);
    });
  });

  describe('filterUnread', () => {
    const stories: Story[] = [
      story({ id: 1 }),
      story({ id: 2 }),
      story({ id: 3 }),
      story({ id: 4 }),
    ];

    const states: ReadState[] = [
      { storyId: 1, read: true, updatedAt: NOW_MS },
      { storyId: 2, read: true, pinned: true, updatedAt: NOW_MS },
      { storyId: 3, read: false, updatedAt: NOW_MS },
    ];

    it('hides read stories and accepts array, Map, or Record lookups', () => {
      expect(filterUnread(stories, states).map((s) => s.id)).toEqual([3, 4]);

      const map = new Map(states.map((s) => [s.storyId, s]));
      expect(filterUnread(stories, map).map((s) => s.id)).toEqual([3, 4]);

      const record: Record<number, ReadState> = { 1: states[0]!, 2: states[1]! };
      expect(filterUnread(stories, record).map((s) => s.id)).toEqual([3, 4]);
    });

    it('optionally keeps pinned stories even when read', () => {
      expect(filterUnread(stories, states, { keepPinned: true }).map((s) => s.id)).toEqual([
        2, 3, 4,
      ]);
    });
  });
});
