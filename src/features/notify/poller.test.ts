import { describe, expect, it } from 'vitest';
import type { Comment, NotificationSettings, Thread, User } from '@core/types';
import type { HnApi } from '@core/services';
import { createTestServices } from '@core/testing';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  getNotifyState,
  isInQuietHours,
  pollReplies,
} from './poller';

function makeSettings(overrides: Partial<NotificationSettings> = {}): NotificationSettings {
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    enabled: true,
    pollMinutes: 5,
    ...overrides,
  };
}

function makeComment(overrides: Partial<Comment> & { id: number; parent: number }): Comment {
  return {
    storyId: 100,
    depth: 1,
    order: 0,
    by: 'replier',
    time: 1_700_000_000,
    html: '<p>Great point!</p>',
    ...overrides,
  };
}

function makeFakeApi(
  user: User | undefined,
  threads: Record<number, Thread>,
): Pick<HnApi, 'getUser' | 'getThread'> {
  return {
    async getUser() {
      return user;
    },
    async getThread(id: number) {
      const t = threads[id];
      if (!t) throw new Error(`Thread ${id} not found`);
      return t;
    },
  };
}

describe('notify/poller', () => {
  it('establishes a baseline on first run without emitting notifications', async () => {
    const services = createTestServices();
    services.clock.set(100_000);

    const api = makeFakeApi(
      { id: 'alice', created: 1_600_000_000, submitted: [100] },
      {
        100: {
          story: {
            id: 100,
            kind: 'story',
            title: 'My Launch HN',
            by: 'alice',
            time: 1_700_000_000,
          },
          comments: [
            makeComment({ id: 500, parent: 100, by: 'bob', html: '<p>Old reply</p>' }),
            makeComment({ id: 505, parent: 100, by: 'carol', html: '<p>Another old reply</p>' }),
          ],
          source: 'algolia',
          fetchedAt: 100_000,
        },
      },
    );

    const res = await pollReplies(services, api, 'alice', { settings: makeSettings() });
    expect(res.baseline).toBe(true);
    expect(res.notified).toBe(0);
    expect(res.newReplies).toEqual([]);
    expect(res.lastNotifiedCommentId).toBe(505);

    const shown = services.platform.log.filter((e) => e.api === 'notifications.show');
    expect(shown).toHaveLength(0);

    const saved = await getNotifyState(services, 'alice');
    expect(saved?.lastNotifiedCommentId).toBe(505);
  });

  it('detects new replies, emits notifications, and deduplicates on subsequent polls', async () => {
    const services = createTestServices();
    services.clock.set(1_000_000);

    const thread: Thread = {
      story: {
        id: 100,
        kind: 'story',
        title: 'Show HN: Wireware',
        by: 'alice',
        time: 1_700_000_000,
      },
      comments: [makeComment({ id: 500, parent: 100, by: 'bob', html: '<p>Baseline reply</p>' })],
      source: 'algolia',
      fetchedAt: 1_000_000,
    };

    const api = makeFakeApi(
      { id: 'alice', created: 1_600_000_000, submitted: [100] },
      { 100: thread },
    );

    // 1. Baseline poll
    await pollReplies(services, api, 'alice', { settings: makeSettings() });

    // 2. Add new replies (including self-reply and deleted reply which must be ignored)
    thread.comments.push(
      makeComment({ id: 510, parent: 100, by: 'alice', html: '<p>My own reply</p>' }),
      makeComment({ id: 511, parent: 100, by: 'dave', deleted: true, html: '' }),
      makeComment({ id: 512, parent: 100, by: 'eve', html: '<p>Nice <b>project</b>!</p>' }),
    );

    services.clock.advance(5 * 60_000);
    const res2 = await pollReplies(services, api, 'alice', { settings: makeSettings() });
    expect(res2.baseline).toBe(false);
    expect(res2.newReplies.map((r) => r.comment.id)).toEqual([512]);
    expect(res2.notified).toBe(1);
    expect(res2.lastNotifiedCommentId).toBe(512);

    const shown = services.platform.log.filter((e) => e.api === 'notifications.show');
    expect(shown).toHaveLength(1);
    expect(shown[0]!.args[0]).toEqual({
      id: 'nw-reply-512',
      title: 'Reply from eve on "Show HN: Wireware"',
      message: 'Nice project !',
      url: 'https://news.ycombinator.com/item?id=512',
    });

    // 3. Another poll after interval with no new replies -> zero notifications (deduped)
    services.clock.advance(5 * 60_000);
    const res3 = await pollReplies(services, api, 'alice', { settings: makeSettings() });
    expect(res3.newReplies).toEqual([]);
    expect(res3.notified).toBe(0);
    expect(services.platform.log.filter((e) => e.api === 'notifications.show')).toHaveLength(1);
  });

  it('respects quiet hours (both overnight and daytime ranges)', async () => {
    const overnight = makeSettings({
      quietHoursEnabled: true,
      quietStartHour: 22,
      quietEndHour: 8,
    });
    expect(isInQuietHours(0, overnight, () => 23)).toBe(true);
    expect(isInQuietHours(0, overnight, () => 3)).toBe(true);
    expect(isInQuietHours(0, overnight, () => 8)).toBe(false);
    expect(isInQuietHours(0, overnight, () => 14)).toBe(false);

    const daytime = makeSettings({
      quietHoursEnabled: true,
      quietStartHour: 9,
      quietEndHour: 17,
    });
    expect(isInQuietHours(0, daytime, () => 12)).toBe(true);
    expect(isInQuietHours(0, daytime, () => 18)).toBe(false);

    const services = createTestServices();
    const api = makeFakeApi({ id: 'alice', created: 1_600_000_000, submitted: [100] }, {});
    const res = await pollReplies(services, api, 'alice', {
      settings: overnight,
      getHour: () => 23,
    });
    expect(res.skipped).toBe('quiet-hours');
    expect(res.notified).toBe(0);
  });

  it('enforces minimum poll interval and disabled setting', async () => {
    const services = createTestServices();
    services.clock.set(1_000_000);

    const api = makeFakeApi({ id: 'alice', created: 1_600_000_000, submitted: [] }, {});

    const disabled = await pollReplies(services, api, 'alice', {
      settings: makeSettings({ enabled: false }),
    });
    expect(disabled.skipped).toBe('disabled');

    // Run baseline
    await pollReplies(services, api, 'alice', { settings: makeSettings({ pollMinutes: 10 }) });

    // Too soon (only 3 minutes elapsed)
    services.clock.advance(3 * 60_000);
    const tooSoon = await pollReplies(services, api, 'alice', {
      settings: makeSettings({ pollMinutes: 10 }),
    });
    expect(tooSoon.skipped).toBe('interval');

    // After 10 minutes, allowed again
    services.clock.advance(7 * 60_000);
    const allowed = await pollReplies(services, api, 'alice', {
      settings: makeSettings({ pollMinutes: 10 }),
    });
    expect(allowed.skipped).toBeUndefined();
  });

  it('caps notifications per hour according to maxPerHour', async () => {
    const services = createTestServices();
    services.clock.set(1_000_000);

    const thread: Thread = {
      story: { id: 100, kind: 'story', title: 'Discussion', by: 'alice', time: 1_700_000_000 },
      comments: [],
      source: 'algolia',
      fetchedAt: 1_000_000,
    };
    const api = makeFakeApi(
      { id: 'alice', created: 1_600_000_000, submitted: [100] },
      { 100: thread },
    );
    const settings = makeSettings({ maxPerHour: 2, pollMinutes: 1 });

    // Baseline
    await pollReplies(services, api, 'alice', { settings });

    // 4 new replies arrive
    thread.comments.push(
      makeComment({ id: 601, parent: 100, by: 'u1', html: '<p>One</p>' }),
      makeComment({ id: 602, parent: 100, by: 'u2', html: '<p>Two</p>' }),
      makeComment({ id: 603, parent: 100, by: 'u3', html: '<p>Three</p>' }),
      makeComment({ id: 604, parent: 100, by: 'u4', html: '<p>Four</p>' }),
    );
    services.clock.advance(60_000);
    const res = await pollReplies(services, api, 'alice', { settings });
    expect(res.newReplies).toHaveLength(4);
    expect(res.notified).toBe(2);
    expect(res.lastNotifiedCommentId).toBe(604);
  });
});
