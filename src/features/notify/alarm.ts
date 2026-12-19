import type { NotificationSettings, Username } from '@core/types';
import type { PlatformAdapter, Services } from '@core/adapters';
import type { HnApi, JobHandler, JobRegistry } from '@core/services';
import { MIN_POLL_INTERVAL_MINUTES, pollReplies, type PollRepliesOptions } from './poller';

export const NOTIFY_ALARM_NAME = 'newswire:poll-replies';

export function notifyPeriodMinutes(settings: Pick<NotificationSettings, 'pollMinutes'>): number {
  return Math.max(MIN_POLL_INTERVAL_MINUTES, settings.pollMinutes);
}

/**
 * Synchronises the periodic reply-polling alarm with `NotificationSettings`.
 * Creates/updates the alarm when enabled, or clears it when disabled.
 */
export async function syncNotifyAlarm(
  platform: Pick<PlatformAdapter, 'capabilities' | 'alarms'>,
  settings: Pick<NotificationSettings, 'enabled' | 'pollMinutes'>,
): Promise<void> {
  if (!platform.capabilities.alarms) return;
  if (settings.enabled) {
    await platform.alarms.create(NOTIFY_ALARM_NAME, {
      periodMinutes: notifyPeriodMinutes(settings),
    });
  } else {
    await platform.alarms.clear(NOTIFY_ALARM_NAME);
  }
}

export interface PollRepliesJobDeps {
  api: Pick<HnApi, 'getUser' | 'getThread'>;
  getUsername: (services: Services) => Promise<Username | undefined> | Username | undefined;
  getSettings?: (
    services: Services,
  ) => Promise<NotificationSettings | undefined> | NotificationSettings | undefined;
  pollOptions?: Omit<PollRepliesOptions, 'settings'>;
}

/**
 * Creates a `JobHandler<'poll-replies'>` that runs `pollReplies` for the active user.
 */
export function createPollRepliesJobHandler(deps: PollRepliesJobDeps): JobHandler<'poll-replies'> {
  return async (_job, services, ctx) => {
    if (ctx.signal.aborted) return;
    const username = await deps.getUsername(services);
    if (!username || ctx.signal.aborted) return;

    const settings = deps.getSettings ? await deps.getSettings(services) : undefined;
    await pollReplies(services, deps.api, username, {
      ...deps.pollOptions,
      settings,
    });
    await ctx.heartbeat();
  };
}

/**
 * Registers the `'poll-replies'` job handler on a `JobRegistry`.
 */
export function registerNotifyJobs(
  registry: Pick<JobRegistry, 'register'>,
  deps: PollRepliesJobDeps,
): void {
  registry.register('poll-replies', createPollRepliesJobHandler(deps));
}
