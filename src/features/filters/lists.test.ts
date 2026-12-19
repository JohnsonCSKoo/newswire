import { describe, expect, it } from 'vitest';
import type { ReadState, Story, StoredStory } from '@core/types';
import { createTestServices } from '@core/testing';
import {
  addStoryToList,
  createList,
  deleteList,
  deleteQuery,
  getStoriesInList,
  listAllLists,
  listQueries,
  matchesQuery,
  removeStoryFromList,
  saveQuery,
} from './lists';

function makeStory(overrides: Partial<Story> & { id: number }): Story {
  return {
    kind: 'story',
    title: `Story ${overrides.id}`,
    domain: 'example.com',
    by: 'alice',
    time: 1_700_000_000,
    score: 100,
    ...overrides,
  };
}

function toStored(story: Story, now: number): StoredStory {
  return {
    story,
    firstSeenAt: now,
    lastFetchedAt: now,
    lastAccessedAt: now,
    sizeBytes: 256,
    domain: story.domain,
  };
}

describe('filters/lists', () => {
  describe('saved lists', () => {
    it('creates, updates, queries, lists, and deletes saved lists', async () => {
      const services = createTestServices();
      services.clock.set(1_000);

      const s1 = makeStory({ id: 101, title: 'First' });
      const s2 = makeStory({ id: 102, title: 'Second' });
      await services.storage.stories.putMany([toStored(s1, 1_000), toStored(s2, 1_000)]);

      const list = await createList(services, '  Weekend Reading  ', [101, 101]);
      expect(list.name).toBe('Weekend Reading');
      expect(list.storyIds).toEqual([101]);

      services.clock.advance(500);
      const updated = await addStoryToList(services, list.id, 102);
      expect(updated?.storyIds).toEqual([101, 102]);
      expect(updated?.updatedAt).toBe(1_500);

      // Idempotent add
      const same = await addStoryToList(services, list.id, 102);
      expect(same?.storyIds).toEqual([101, 102]);

      const stories = await getStoriesInList(services, list.id);
      expect(stories.map((s) => s.id)).toEqual([101, 102]);

      services.clock.advance(500);
      const afterRemove = await removeStoryFromList(services, list.id, 101);
      expect(afterRemove?.storyIds).toEqual([102]);
      expect((await getStoriesInList(services, list.id)).map((s) => s.id)).toEqual([102]);

      const all = await listAllLists(services);
      expect(all).toHaveLength(1);

      await deleteList(services, list.id);
      expect(await listAllLists(services)).toEqual([]);
      expect(await getStoriesInList(services, list.id)).toEqual([]);
    });

    it('rejects empty list names and returns undefined for missing list ids', async () => {
      const services = createTestServices();
      await expect(createList(services, '   ')).rejects.toThrow();
      expect(await addStoryToList(services, 'missing', 1)).toBeUndefined();
      expect(await removeStoryFromList(services, 'missing', 1)).toBeUndefined();
    });
  });

  describe('saved queries', () => {
    it('saves, lists, updates, and deletes queries', async () => {
      const services = createTestServices();
      services.clock.set(5_000);

      const q1 = await saveQuery(services, {
        name: 'Rust high-score',
        query: 'rust compiler',
        filters: { minPoints: 100 },
      });
      services.clock.advance(100);
      const q2 = await saveQuery(services, {
        name: 'Saved SQLite',
        query: 'sqlite',
        filters: { savedOnly: true },
      });

      expect((await listQueries(services)).map((q) => q.id)).toEqual([q1.id, q2.id]);

      await deleteQuery(services, q1.id);
      expect((await listQueries(services)).map((q) => q.id)).toEqual([q2.id]);
    });

    it('matches stories against query text and SearchFilters', async () => {
      const services = createTestServices();
      const q = await saveQuery(services, {
        name: 'Rust on GitHub',
        query: 'rust async',
        filters: {
          domain: 'github.com',
          author: 'alice',
          minPoints: 50,
          since: 1_699_999_000,
          until: 1_700_001_000,
          savedOnly: true,
          tags: ['systems'],
        },
      });

      const story = makeStory({
        id: 200,
        title: 'Async Runtime in Rust',
        domain: 'gist.github.com',
        by: 'alice',
        score: 75,
        time: 1_700_000_000,
      });
      const readState: ReadState = {
        storyId: 200,
        read: false,
        saved: true,
        tags: ['Systems', 'Backend'],
        updatedAt: 1_000,
      };

      expect(matchesQuery(story, q, readState)).toBe(true);
      expect(matchesQuery(story, q, { ...readState, saved: false })).toBe(false);
      expect(matchesQuery({ ...story, score: 10 }, q, readState)).toBe(false);
      expect(matchesQuery({ ...story, domain: 'gitlab.com' }, q, readState)).toBe(false);
      expect(matchesQuery({ ...story, title: 'Go Runtime' }, q, readState)).toBe(false);
    });
  });
});
