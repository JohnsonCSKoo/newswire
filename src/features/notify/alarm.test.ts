import { describe, expect, it } from 'vitest';
import type { Job, NotificationSettings, Thread } from '@core/types';
import type { HnApi, JobHandler, JobRegistry } from '@core/services';
import { createTestServices } from '@core/testing';
import {
  NOTIFY_ALARM_NAME,
  createPollRepliesJobHandler,
  registerNotifyJobs,
  syncNotifyAlarm,
} from './alarm';
import { DEFAULT_NOTIFICATION_SETTINGS, getNotifyState } from './poller';

describe('notify/alarm', () => {
  it('creates and clears the alarm based on NotificationSettings', async () => {
    const services = createTestServices();

    const enabled: NotificationSettings = {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      enabled: true,
      pollMinutes: 5,
    };
    await syncNotifyAlarm(services.platform, enabled);
    expect(await services.platform.alarms.has(NOTIFY_ALARM_NAME)).toBe(true);
    expect(services.platform.log.at(-1)).toEqual({
      api: 'alarms.create',
      args: [NOTIFY_ALARM_NAME, { periodMinutes: 5 }],
    });

    // Clamps sub-minute pollMinutes to 1
    await syncNotifyAlarm(services.platform, { ...enabled, pollMinutes: 0 });
    expect(services.platform.log.at(-1)).toEqual({
      api: 'alarms.create',
      args: [NOTIFY_ALARM_NAME, { periodMinutes: 1 }],
    });

    // Clears when disabled
    await syncNotifyAlarm(services.platform, { ...enabled, enabled: false });
    expect(await services.platform.alarms.has(NOTIFY_ALARM_NAME)).toBe(false);
  });

  it('does nothing when platform lacks alarms capability', async () => {
    const services = createTestServices();
    services.platform.capabilities.alarms = false;

    await syncNotifyAlarm(services.platform, {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      enabled: true,
      pollMinutes: 5,
    });
    expect(await services.platform.alarms.has(NOTIFY_ALARM_NAME)).toBe(false);
  });

  it('runs pollReplies via createPollRepliesJobHandler and registers on JobRegistry', async () => {
    const services = createTestServices();
    services.clock.set(50_000);

    const thread: Thread = {
      story: { id: 10, kind: 'story', title: 'Hello', by: 'alice', time: 1_700_000_000 },
      comments: [
        {
          id: 99,
          storyId: 10,
          parent: 10,
          depth: 0,
          order: 0,
          by: 'bob',
          time: 1_700_000_100,
          html: '<p>Hi</p>',
        },
      ],
      source: 'algolia',
      fetchedAt: 50_000,
    };

    const api: Pick<HnApi, 'getUser' | 'getThread'> = {
      async getUser() {
        return { id: 'alice', created: 1_600_000_000, submitted: [10] };
      },
      async getThread() {
        return thread;
      },
    };

    const registered = new Map<string, JobHandler>();
    const registry: Pick<JobRegistry, 'register'> = {
      register(type, handler) {
        registered.set(type, handler as JobHandler);
      },
    };

    registerNotifyJobs(registry, {
      api,
      getUsername: () => 'alice',
      getSettings: () => ({ ...DEFAULT_NOTIFICATION_SETTINGS, enabled: true }),
    });

    const handler =
      registered.get('poll-replies') ??
      createPollRepliesJobHandler({
        api,
        getUsername: () => 'alice',
      });

    const job: Job & { type: 'poll-replies' } = {
      id: 'job-1',
      type: 'poll-replies',
      payload: { type: 'poll-replies' },
      priority: 'background',
      status: 'leased',
      attempts: 1,
      maxAttempts: 3,
      nextRunAt: 50_000,
      createdAt: 50_000,
      updatedAt: 50_000,
    };

    let heartbeats = 0;
    await handler(job, services, {
      signal: new AbortController().signal,
      heartbeat: async () => {
        heartbeats++;
      },
    });

    expect(heartbeats).toBe(1);
    const state = await getNotifyState(services, 'alice');
    expect(state?.lastNotifiedCommentId).toBe(99);
  });
});
