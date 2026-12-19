import type { Comment, EpochMs, ItemId, NotificationSettings, Thread, Username } from '@core/types';
import type { Services } from '@core/adapters';
import type { HnApi } from '@core/services';

export const NOTIFY_META_KEY_PREFIX = 'notify:state:';
export const DEFAULT_MAX_SUBMITTED_TO_POLL = 20;
export const MIN_POLL_INTERVAL_MINUTES = 1;
const ONE_HOUR_MS = 3_600_000;
const MAX_SNIPPET_LENGTH = 140;

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  pollMinutes: 5,
  watchOwnComments: true,
  watchOwnStories: true,
  badge: true,
  desktop: true,
  quietHoursEnabled: false,
  quietStartHour: 22,
  quietEndHour: 8,
  maxPerHour: 10,
};

export interface NotifyState {
  lastNotifiedCommentId?: ItemId;
  lastPollAt?: EpochMs;
  /** Timestamps (epoch ms) of desktop notifications emitted in the last hour. */
  recentNotificationTimestamps: EpochMs[];
}

export interface DetectedReply {
  comment: Comment;
  /** The user's own item id (story or comment) that received this reply. */
  parentItemId: ItemId;
  /** Title of the root story, if known. */
  storyTitle?: string;
}

export interface PollRepliesOptions {
  /** Explicit settings override; when omitted, resolved from `services.storage.settings`. */
  settings?: NotificationSettings;
  /** Bypass the minimum poll interval check. */
  force?: boolean;
  /** Max number of recent user submissions to inspect per poll. */
  maxSubmitted?: number;
  /** Optional local-hour extractor for deterministic timezone-independent testing. */
  getHour?: (now: EpochMs) => number;
}

export type PollSkipReason = 'disabled' | 'quiet-hours' | 'interval' | 'no-user';

export interface PollRepliesResult {
  skipped?: PollSkipReason;
  /** True on the first poll when establishing a baseline without emitting notifications. */
  baseline: boolean;
  /** Replies with id > previous lastNotifiedCommentId (empty on baseline). */
  newReplies: DetectedReply[];
  /** Number of desktop notifications emitted during this poll. */
  notified: number;
  /** Updated high-water mark comment id. */
  lastNotifiedCommentId?: ItemId;
}

export function notifyMetaKey(username: Username): string {
  return `${NOTIFY_META_KEY_PREFIX}${username.trim().toLowerCase()}`;
}

export async function getNotifyState(
  services: Pick<Services, 'storage'>,
  username: Username,
): Promise<NotifyState | undefined> {
  return services.storage.meta.get<NotifyState>(notifyMetaKey(username));
}

/**
 * Checks whether `now` falls inside the configured quiet-hours window `[quietStartHour, quietEndHour)`.
 * Supports both same-day windows (e.g. 9..17) and overnight windows (e.g. 22..8).
 */
export function isInQuietHours(
  now: EpochMs,
  settings: Pick<NotificationSettings, 'quietHoursEnabled' | 'quietStartHour' | 'quietEndHour'>,
  getHour: (ms: EpochMs) => number = (ms) => new Date(ms).getHours(),
): boolean {
  if (!settings.quietHoursEnabled) return false;
  const start = ((Math.floor(settings.quietStartHour) % 24) + 24) % 24;
  const end = ((Math.floor(settings.quietEndHour) % 24) + 24) % 24;
  if (start === end) return false;
  const hour = ((Math.floor(getHour(now)) % 24) + 24) % 24;
  if (start < end) {
    return hour >= start && hour < end;
  }
  // Overnight window (e.g., 22 -> 8)
  return hour >= start || hour < end;
}

/**
 * Pure diff helper: returns replies strictly newer than `lastNotifiedCommentId`,
 * deduplicated by comment id and sorted ascending by id.
 */
export function diffReplies(
  replies: readonly DetectedReply[],
  lastNotifiedCommentId: ItemId,
): DetectedReply[] {
  const seen = new Set<ItemId>();
  const fresh: DetectedReply[] = [];
  for (const r of replies) {
    if (r.comment.id <= lastNotifiedCommentId) continue;
    if (seen.has(r.comment.id)) continue;
    seen.add(r.comment.id);
    fresh.push(r);
  }
  fresh.sort((a, b) => a.comment.id - b.comment.id);
  return fresh;
}

async function resolveNotificationSettings(
  services: Pick<Services, 'storage'>,
  override?: NotificationSettings,
): Promise<NotificationSettings> {
  if (override) return override;
  const stored = await services.storage.settings.get();
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...(stored?.overrides?.notifications ?? {}),
  };
}

function stripHtmlSnippet(html: string): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= MAX_SNIPPET_LENGTH) return text;
  return `${text.slice(0, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
}

function collectDirectReplies(
  thread: Thread,
  submittedId: ItemId,
  usernameLower: string,
  settings: NotificationSettings,
): DetectedReply[] {
  const commentNode = thread.comments.find((c) => c.id === submittedId);
  const isStorySubmission =
    !commentNode && thread.story.id === submittedId && thread.story.title.trim().length > 0;
  const isCommentSubmission =
    !!commentNode || (!isStorySubmission && thread.story.id === submittedId);

  if (isStorySubmission && !settings.watchOwnStories) return [];
  if (isCommentSubmission && !settings.watchOwnComments) return [];

  const storyTitle = thread.story.title.trim() || undefined;
  const replies: DetectedReply[] = [];

  for (const c of thread.comments) {
    if (c.parent !== submittedId) continue;
    if (c.deleted || c.dead) continue;
    if (c.by && c.by.toLowerCase() === usernameLower) continue;
    replies.push({
      comment: c,
      parentItemId: submittedId,
      storyTitle,
    });
  }

  return replies;
}

/**
 * Polls HN for new replies to `username`'s recent comments and submissions.
 *
 * - Establishes a baseline on first run (no notification spam).
 * - Respects `enabled`, quiet hours, minimum poll interval, `watchOwnComments`/`watchOwnStories`,
 *   `desktop`, and `maxPerHour`.
 * - Persists high-water mark (`lastNotifiedCommentId`) and rate-limit state in `storage.meta`.
 */
export async function pollReplies(
  services: Pick<Services, 'clock' | 'storage' | 'platform'>,
  api: Pick<HnApi, 'getUser' | 'getThread'>,
  username: Username,
  opts: PollRepliesOptions = {},
): Promise<PollRepliesResult> {
  const trimmedUser = username.trim();
  if (!trimmedUser) {
    return { skipped: 'no-user', baseline: false, newReplies: [], notified: 0 };
  }

  const settings = await resolveNotificationSettings(services, opts.settings);
  if (!settings.enabled) {
    return { skipped: 'disabled', baseline: false, newReplies: [], notified: 0 };
  }

  const now = services.clock.now();
  if (isInQuietHours(now, settings, opts.getHour)) {
    return { skipped: 'quiet-hours', baseline: false, newReplies: [], notified: 0 };
  }

  const key = notifyMetaKey(trimmedUser);
  const prevState = await services.storage.meta.get<NotifyState>(key);

  if (!opts.force && prevState?.lastPollAt !== undefined) {
    const minIntervalMs = Math.max(MIN_POLL_INTERVAL_MINUTES, settings.pollMinutes) * 60_000;
    if (now - prevState.lastPollAt < minIntervalMs) {
      return {
        skipped: 'interval',
        baseline: false,
        newReplies: [],
        notified: 0,
        lastNotifiedCommentId: prevState.lastNotifiedCommentId,
      };
    }
  }

  const user = await api.getUser(trimmedUser);
  const recentTimestamps = (prevState?.recentNotificationTimestamps ?? []).filter(
    (ts) => ts > now - ONE_HOUR_MS,
  );

  if (!user) {
    return {
      skipped: 'no-user',
      baseline: false,
      newReplies: [],
      notified: 0,
      lastNotifiedCommentId: prevState?.lastNotifiedCommentId,
    };
  }

  const maxSubmitted = Math.max(1, opts.maxSubmitted ?? DEFAULT_MAX_SUBMITTED_TO_POLL);
  const submittedIds = (user.submitted ?? []).slice(0, maxSubmitted);
  const usernameLower = trimmedUser.toLowerCase();

  // Deduplicate replies across all checked submissions
  const replyMap = new Map<ItemId, DetectedReply>();

  for (const itemId of submittedIds) {
    let thread: Thread;
    try {
      thread = await api.getThread(itemId);
    } catch {
      // Skip deleted/unfetchable items without aborting the poll
      continue;
    }
    for (const reply of collectDirectReplies(thread, itemId, usernameLower, settings)) {
      if (!replyMap.has(reply.comment.id)) {
        replyMap.set(reply.comment.id, reply);
      }
    }
  }

  const allReplies = [...replyMap.values()].sort((a, b) => a.comment.id - b.comment.id);
  const highestSeenId = allReplies.length > 0 ? allReplies[allReplies.length - 1]!.comment.id : 0;

  // First run: record baseline without spamming notifications
  if (prevState?.lastNotifiedCommentId === undefined) {
    const nextState: NotifyState = {
      lastNotifiedCommentId: highestSeenId,
      lastPollAt: now,
      recentNotificationTimestamps: recentTimestamps,
    };
    await services.storage.meta.set(key, nextState);
    return {
      baseline: true,
      newReplies: [],
      notified: 0,
      lastNotifiedCommentId: highestSeenId,
    };
  }

  const newReplies = diffReplies(allReplies, prevState.lastNotifiedCommentId);
  let notified = 0;

  if (newReplies.length > 0 && settings.desktop && services.platform.capabilities.notifications) {
    const budget = Math.max(0, settings.maxPerHour - recentTimestamps.length);
    const toEmit = newReplies.slice(0, budget);

    for (const reply of toEmit) {
      const author = reply.comment.by ?? 'someone';
      const title = reply.storyTitle
        ? `Reply from ${author} on "${reply.storyTitle}"`
        : `New reply from ${author}`;
      const message =
        stripHtmlSnippet(reply.comment.html) || 'Replied to your post on Hacker News.';
      await services.platform.notifications.show({
        id: `nw-reply-${reply.comment.id}`,
        title,
        message,
        url: `https://news.ycombinator.com/item?id=${reply.comment.id}`,
      });
      recentTimestamps.push(now);
      notified++;
    }
  }

  const nextHighWater = Math.max(prevState.lastNotifiedCommentId, highestSeenId);
  const nextState: NotifyState = {
    lastNotifiedCommentId: nextHighWater,
    lastPollAt: now,
    recentNotificationTimestamps: recentTimestamps,
  };
  await services.storage.meta.set(key, nextState);

  return {
    baseline: false,
    newReplies,
    notified,
    lastNotifiedCommentId: nextHighWater,
  };
}
