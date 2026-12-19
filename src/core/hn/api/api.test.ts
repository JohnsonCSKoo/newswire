import { describe, expect, it } from 'vitest';
import { createTestServices, readFixtureJson } from '@core/testing';
import { ALGOLIA_BASE, FIREBASE_BASE, createHnApi } from './index';

describe('HnApi (Algolia + Firebase)', () => {
  it('fetches Firebase feed lists, updates, maxitem, and user profiles', async () => {
    const { net, clock } = createTestServices();
    const topIds = readFixtureJson<number[]>('firebase/topstories.json');
    const newIds = readFixtureJson<number[]>('firebase/newstories.json');
    const askIds = readFixtureJson<number[]>('firebase/askstories.json');
    const updates = readFixtureJson<{ items: number[]; profiles: string[] }>(
      'firebase/updates.json',
    );
    const maxItem = readFixtureJson<number>('firebase/maxitem.json');
    const userPg = readFixtureJson<Record<string, unknown>>('firebase/user-pg.json');

    net.on(`${FIREBASE_BASE}/topstories.json`, { body: topIds });
    net.on(`${FIREBASE_BASE}/newstories.json`, { body: newIds });
    net.on(`${FIREBASE_BASE}/askstories.json`, { body: askIds });
    net.on(`${FIREBASE_BASE}/updates.json`, { body: updates });
    net.on(`${FIREBASE_BASE}/maxitem.json`, { body: String(maxItem) });
    net.on(`${FIREBASE_BASE}/user/pg.json`, { body: userPg });

    const api = createHnApi(net, clock, { maxRetries: 0 });

    expect(await api.getFeedIds({ kind: 'top' })).toEqual(topIds);
    expect(await api.getFeedIds({ kind: 'new' })).toEqual(newIds);
    expect(await api.getFeedIds({ kind: 'ask' })).toEqual(askIds);
    expect(await api.getFeedIds({ kind: 'submitted', user: 'pg' })).toEqual(userPg.submitted);
    expect(await api.getFeedIds({ kind: 'classic' })).toEqual([]);

    expect(await api.getUpdates()).toEqual(updates);
    expect(await api.getMaxItem()).toBe(maxItem);

    const user = await api.getUser('pg');
    expect(user).toEqual({
      id: 'pg',
      created: 1160418092,
      karma: 157316,
      about: 'Bug fixer.',
      submitted: userPg.submitted,
      fetchedAt: clock.now(),
    });
  });

  it('fetches individual and batched stories from Firebase', async () => {
    const { net, clock } = createTestServices();
    const story8863 = readFixtureJson<Record<string, unknown>>('firebase/item-8863.json');

    net.on(`${FIREBASE_BASE}/item/8863.json`, { body: story8863 });
    net.on(`${FIREBASE_BASE}/item/999999999.json`, { body: 'null' });

    const api = createHnApi(net, clock, { maxRetries: 0 });

    const s = await api.getStory(8863);
    expect(s).toMatchObject({
      id: 8863,
      kind: 'story',
      by: 'dhouston',
      domain: 'getdropbox.com',
      score: 104,
      descendants: 71,
    });
    expect(await api.getStory(999999999)).toBeUndefined();

    const batch = await api.getStories([8863, 999999999]);
    expect(batch).toHaveLength(1);
    expect(batch[0]!.id).toBe(8863);
  });

  it('fetches a thread via Algolia and reconciles top-level order with Firebase kids', async () => {
    const { net, clock } = createTestServices();
    const algolia8863 = readFixtureJson<Record<string, unknown>>('algolia/item-8863.json');
    const fb8863 = readFixtureJson<{ kids: number[]; descendants: number; score: number }>(
      'firebase/item-8863.json',
    );

    net.on(`${ALGOLIA_BASE}/items/8863`, { body: algolia8863 });
    net.on(`${FIREBASE_BASE}/item/8863.json`, { body: fb8863 });

    const api = createHnApi(net, clock, { maxRetries: 0 });
    const thread = await api.getThread(8863);

    expect(thread.source).toBe('algolia');
    expect(thread.fetchedAt).toBe(clock.now());
    expect(thread.story.id).toBe(8863);
    expect(thread.story.by).toBe('dhouston');
    expect(thread.expectedCount).toBe(fb8863.descendants);
    expect(thread.comments.length).toBeGreaterThan(50);

    // Top-level comment order must match Firebase `kids` (9224 is first in Firebase, whereas 8865 is first in Algolia)
    const topLevelIds = thread.comments.filter((c) => c.depth === 0).map((c) => c.id);
    expect(topLevelIds[0]).toBe(fb8863.kids[0]);
    expect(topLevelIds[1]).toBe(fb8863.kids[1]);

    // OP comments marked
    const opComments = thread.comments.filter((c) => c.by === 'dhouston');
    expect(opComments.length).toBeGreaterThan(0);
    for (const c of opComments) expect(c.op).toBe(true);

    // Sequential DFS order
    thread.comments.forEach((c, idx) => expect(c.order).toBe(idx));
  });

  it('falls back to Firebase when Algolia fails or forceFirebase is set', async () => {
    const { net, clock } = createTestServices();
    const comment8952 = readFixtureJson<Record<string, unknown>>('firebase/item-comment-8952.json');

    net.on(`${ALGOLIA_BASE}/items/8863`, { status: 500, body: 'server error' });
    net.on(`${FIREBASE_BASE}/item/8863.json`, {
      body: {
        id: 8863,
        type: 'story',
        by: 'dhouston',
        title: 'Dropbox',
        time: 1175714200,
        score: 104,
        descendants: 2,
        kids: [8952, 9999],
      },
    });
    net.on(`${FIREBASE_BASE}/item/8952.json`, { body: comment8952 });
    net.on(`${FIREBASE_BASE}/item/9153.json`, {
      body: {
        id: 9153,
        type: 'comment',
        by: 'dhouston',
        parent: 8952,
        time: 1175773721,
        text: 'Reply with <script>alert(1)</script><a href="javascript:evil()">bad</a>',
      },
    });
    net.on(`${FIREBASE_BASE}/item/9999.json`, {
      body: { id: 9999, type: 'comment', parent: 8863, time: 1175774000, deleted: true },
    });

    const api = createHnApi(net, clock, { maxRetries: 0, cacheTtlMs: 0 });
    const thread = await api.getThread(8863);

    expect(thread.source).toBe('firebase');
    expect(thread.expectedCount).toBe(2);
    expect(thread.comments.map((c) => c.id)).toEqual([8952, 9153, 9999]);
    expect(thread.comments[1]!.depth).toBe(1);
    expect(thread.comments[1]!.op).toBe(true);
    expect(thread.comments[1]!.html).toBe('Reply with bad');
    expect(thread.comments[2]!.deleted).toBe(true);
    expect(thread.comments[2]!.html).toBe('');
  });

  it('searches stories via Algolia and sanitizes story_text', async () => {
    const { net, clock } = createTestServices();
    const searchFixture = readFixtureJson<Record<string, unknown>>(
      'algolia/search-front-page.json',
    );

    net.on(/hn\.algolia\.com\/api\/v1\/search\?/, { body: searchFixture });
    net.on(/hn\.algolia\.com\/api\/v1\/search_by_date\?/, { body: searchFixture });

    const api = createHnApi(net, clock, { maxRetries: 0 });
    const res = await api.searchStories({ query: 'phone', tags: ['front_page'], hitsPerPage: 10 });
    expect(res.nbHits).toBe(30);
    expect(res.stories.length).toBeGreaterThan(0);
    expect(res.stories[0]!.title).toBe('Own Your Phone');
    expect(res.stories[0]!.domain).toBe('ownyourphone.org');

    const byDate = await api.searchStories({ query: 'phone', sort: 'date' });
    expect(byDate.stories.length).toBeGreaterThan(0);
    expect(net.calls.some((c) => c.url.includes('/search_by_date?'))).toBe(true);
  });

  it('finds other discussions of a URL with normalized matching', async () => {
    const { net, clock } = createTestServices();
    net.on(/hn\.algolia\.com\/api\/v1\/search\?/, {
      body: {
        nbHits: 3,
        page: 0,
        nbPages: 1,
        hitsPerPage: 50,
        hits: [
          {
            objectID: '100',
            story_id: 100,
            title: 'Original Post',
            url: 'https://www.Example.com/article/?utm_source=twitter',
            author: 'alice',
            points: 50,
            num_comments: 10,
            created_at_i: 1700000000,
            _tags: ['story'],
          },
          {
            objectID: '200',
            story_id: 200,
            title: 'Bigger Discussion',
            url: 'http://example.com/article#section-2',
            author: 'bob',
            points: 300,
            num_comments: 80,
            created_at_i: 1700001000,
            _tags: ['story'],
          },
          {
            objectID: '300',
            story_id: 300,
            title: 'Different Path Same Domain',
            url: 'https://example.com/other-article',
            author: 'carol',
            points: 999,
            num_comments: 200,
            created_at_i: 1700002000,
            _tags: ['story'],
          },
        ],
      },
    });

    const api = createHnApi(net, clock, { maxRetries: 0 });
    const discussions = await api.getDiscussionsForUrl('https://example.com/article/');

    expect(discussions.map((s) => s.id)).toEqual([200, 100]);
  });
});
