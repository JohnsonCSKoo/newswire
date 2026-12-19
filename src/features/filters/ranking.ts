import type { EpochMs, FeedSort, ItemId, ReadState, Story, TimeWindow } from '@core/types';

export type StorySort = FeedSort | 'hn';
export type StoryTimeWindow = TimeWindow | 'all';

/** Default age smoothing (in hours) for points-per-hour velocity calculation. */
export const DEFAULT_VELOCITY_SMOOTHING_HOURS = 2;

const WINDOW_SECONDS: Record<Exclude<StoryTimeWindow, 'all' | 'any'>, number> = {
  '6h': 6 * 3600,
  '24h': 24 * 3600,
  '3d': 3 * 24 * 3600,
  '7d': 7 * 24 * 3600,
  '30d': 30 * 24 * 3600,
};

/**
 * Computes smoothed points-per-hour velocity for a story.
 * Uses `(score) / (ageHours + smoothingHours)` so brand-new posts with 1–2 points
 * do not spike to infinity.
 */
export function computePointsPerHour(
  story: Story,
  nowMs: EpochMs,
  smoothingHours = DEFAULT_VELOCITY_SMOOTHING_HOURS,
): number {
  const score = story.score ?? 0;
  if (score <= 0) return 0;
  const nowSec = nowMs / 1000;
  const ageHours = Math.max(0, (nowSec - story.time) / 3600);
  const smoothing = Math.max(0.01, smoothingHours);
  return score / (ageHours + smoothing);
}

/**
 * Returns a new array of stories sorted according to `sort`.
 * Never mutates the input array.
 */
export function sortStories(
  stories: readonly Story[],
  sort: StorySort = 'hn',
  now?: EpochMs,
  opts?: { smoothingHours?: number },
): Story[] {
  const indexed = stories.map((story, index) => ({ story, index }));

  switch (sort) {
    case 'hn':
    case 'rank':
      indexed.sort((a, b) => {
        const ra = a.story.rank ?? Number.POSITIVE_INFINITY;
        const rb = b.story.rank ?? Number.POSITIVE_INFINITY;
        return ra - rb || a.index - b.index;
      });
      break;

    case 'points':
      indexed.sort((a, b) => {
        const diff = (b.story.score ?? 0) - (a.story.score ?? 0);
        return diff || b.story.time - a.story.time || b.story.id - a.story.id;
      });
      break;

    case 'comments':
      indexed.sort((a, b) => {
        const diff = (b.story.descendants ?? 0) - (a.story.descendants ?? 0);
        return (
          diff ||
          (b.story.score ?? 0) - (a.story.score ?? 0) ||
          b.story.time - a.story.time ||
          b.story.id - a.story.id
        );
      });
      break;

    case 'newest':
      indexed.sort((a, b) => b.story.time - a.story.time || b.story.id - a.story.id);
      break;

    case 'points-per-hour': {
      // If `now` is omitted, anchor to the newest story's timestamp so results stay deterministic.
      const refNowMs =
        now ?? (stories.length > 0 ? Math.max(...stories.map((s) => s.time)) * 1000 : 0);
      const smoothing = opts?.smoothingHours ?? DEFAULT_VELOCITY_SMOOTHING_HOURS;
      const velocities = new Map<ItemId, number>();
      for (const s of stories) {
        velocities.set(s.id, computePointsPerHour(s, refNowMs, smoothing));
      }
      indexed.sort((a, b) => {
        const va = velocities.get(a.story.id) ?? 0;
        const vb = velocities.get(b.story.id) ?? 0;
        return (
          vb - va ||
          (b.story.score ?? 0) - (a.story.score ?? 0) ||
          b.story.time - a.story.time ||
          b.story.id - a.story.id
        );
      });
      break;
    }
  }

  return indexed.map((entry) => entry.story);
}

/**
 * Filters stories to those posted within the given time window relative to `now` (epoch ms).
 */
export function filterByTimeWindow(
  stories: readonly Story[],
  window: StoryTimeWindow,
  now: EpochMs,
): Story[] {
  if (window === 'all' || window === 'any') {
    return [...stories];
  }
  const spanSec = WINDOW_SECONDS[window];
  const cutoffSec = now / 1000 - spanSec;
  return stories.filter((story) => story.time >= cutoffSec);
}

export type ReadStateLookup =
  ReadonlyMap<ItemId, ReadState> | readonly ReadState[] | Readonly<Record<number, ReadState>>;

export interface FilterUnreadOptions {
  /** Keep pinned stories even if marked read. Default false. */
  keepPinned?: boolean;
  /** Keep starred stories even if marked read. Default false. */
  keepStarred?: boolean;
  /** Keep saved stories even if marked read. Default false. */
  keepSaved?: boolean;
}

function toReadStateMap(lookup: ReadStateLookup): ReadonlyMap<ItemId, ReadState> {
  if (lookup instanceof Map) return lookup;
  const map = new Map<ItemId, ReadState>();
  if (Array.isArray(lookup)) {
    for (const rs of lookup) map.set(rs.storyId, rs);
  } else {
    for (const [k, rs] of Object.entries(lookup)) {
      if (rs) map.set(Number(k), rs);
    }
  }
  return map;
}

/**
 * Filters out stories marked as `read` in `readStates` (for auto-hide-read).
 */
export function filterUnread(
  stories: readonly Story[],
  readStates: ReadStateLookup,
  opts: FilterUnreadOptions = {},
): Story[] {
  const map = toReadStateMap(readStates);
  return stories.filter((story) => {
    const state = map.get(story.id);
    if (!state || !state.read) return true;
    if (opts.keepPinned && state.pinned) return true;
    if (opts.keepStarred && state.starred) return true;
    if (opts.keepSaved && state.saved) return true;
    return false;
  });
}
