/**
 * HN API client (`HnApi` implementation).
 *
 * Combines Algolia (`items/:id`, search, URL discussions) and Firebase (story lists,
 * individual items, users, updates, maxitem, fallback threads, and rank reconciliation).
 */

import type { Clock, NetAdapter } from '../../adapters';
import type { HnApi, SearchStoriesOptions } from '../../services';
import type { FeedRef, ItemId, Story, Thread, User, Username } from '../../types';
import {
  algoliaItemToThread,
  fetchAlgoliaItem,
  fetchDiscussionsForUrl,
  searchAlgoliaStories,
} from './algolia';
import {
  fetchFirebaseFeedIds,
  fetchFirebaseItem,
  fetchFirebaseItems,
  fetchFirebaseMaxItem,
  fetchFirebaseStory,
  fetchFirebaseThread,
  fetchFirebaseUpdates,
  fetchFirebaseUser,
  firebaseItemToStory,
} from './firebase';
import { createResilientNet, type ResilientNetOptions } from './rate-limit';
import { reconcileCommentOrder } from './reconcile';

export interface HnApiOptions extends ResilientNetOptions {
  /** Concurrency limit for batched Firebase fetches. Default: 10. */
  firebaseConcurrency?: number;
  /** Max comments fetched during Firebase thread fallback. Default: 2000. */
  maxFirebaseThreadComments?: number;
  /**
   * When Firebase reports more descendants than Algolia returned by at least this ratio
   * (and Algolia has 0 comments while Firebase has > 0), fall back to Firebase.
   */
  fallbackOnEmptyAlgolia?: boolean;
}

export function createHnApi(net: NetAdapter, clock: Clock, opts: HnApiOptions = {}): HnApi {
  const resilientNet = createResilientNet(net, clock, opts);
  const concurrency = opts.firebaseConcurrency ?? 10;
  const maxComments = opts.maxFirebaseThreadComments ?? 2000;
  const fallbackOnEmpty = opts.fallbackOnEmptyAlgolia ?? true;

  return {
    getFeedIds(feed: FeedRef): Promise<ItemId[]> {
      return fetchFirebaseFeedIds(resilientNet, feed);
    },

    getStory(id: ItemId): Promise<Story | undefined> {
      return fetchFirebaseStory(resilientNet, id);
    },

    async getStories(ids: readonly ItemId[]): Promise<Story[]> {
      const items = await fetchFirebaseItems(resilientNet, ids, concurrency);
      const stories: Story[] = [];
      for (const item of items) {
        if (!item) continue;
        const story = firebaseItemToStory(item);
        if (story) stories.push(story);
      }
      return stories;
    },

    async getThread(id: ItemId, threadOpts?: { forceFirebase?: boolean }): Promise<Thread> {
      if (threadOpts?.forceFirebase) {
        return fetchFirebaseThread(resilientNet, clock, id, { concurrency, maxComments });
      }

      // Fetch Algolia full tree and Firebase root metadata in parallel.
      const [algoliaRes, firebaseRootRes] = await Promise.allSettled([
        fetchAlgoliaItem(resilientNet, id),
        fetchFirebaseItem(resilientNet, id),
      ]);

      const algoliaItem = algoliaRes.status === 'fulfilled' ? algoliaRes.value : undefined;
      const fbRoot = firebaseRootRes.status === 'fulfilled' ? firebaseRootRes.value : undefined;

      if (!algoliaItem) {
        return fetchFirebaseThread(resilientNet, clock, id, { concurrency, maxComments });
      }

      const thread = algoliaItemToThread(algoliaItem, clock.now());

      if (fbRoot) {
        if (typeof fbRoot.descendants === 'number') {
          thread.expectedCount = fbRoot.descendants;
          thread.story.descendants = fbRoot.descendants;
        }
        if (typeof fbRoot.score === 'number') {
          thread.story.score = fbRoot.score;
        }

        // If Algolia missed comments completely while Firebase has them, fall back to Firebase.
        if (
          fallbackOnEmpty &&
          thread.comments.length === 0 &&
          ((fbRoot.kids?.length ?? 0) > 0 || (fbRoot.descendants ?? 0) > 0)
        ) {
          return fetchFirebaseThread(resilientNet, clock, id, { concurrency, maxComments });
        }

        // Reconcile top-level comment order with Firebase `kids` ranking.
        if (Array.isArray(fbRoot.kids) && fbRoot.kids.length > 0) {
          const kidsByParent = new Map<ItemId, readonly ItemId[]>([
            [storyIdOf(thread), fbRoot.kids],
          ]);
          thread.comments = reconcileCommentOrder(thread.comments, kidsByParent, storyIdOf(thread));
        }
      }

      return thread;
    },

    getUser(name: Username): Promise<User | undefined> {
      return fetchFirebaseUser(resilientNet, clock, name);
    },

    getUpdates(): Promise<{ items: ItemId[]; profiles: Username[] }> {
      return fetchFirebaseUpdates(resilientNet);
    },

    getMaxItem(): Promise<ItemId> {
      return fetchFirebaseMaxItem(resilientNet);
    },

    searchStories(
      searchOpts: SearchStoriesOptions,
    ): Promise<{ stories: Story[]; nbHits: number; page: number }> {
      return searchAlgoliaStories(resilientNet, searchOpts);
    },

    getDiscussionsForUrl(url: string): Promise<Story[]> {
      return fetchDiscussionsForUrl(resilientNet, url);
    },
  };
}

function storyIdOf(thread: Thread): ItemId {
  return thread.story.id;
}

export { ALGOLIA_BASE, algoliaHitToStory, algoliaItemToThread } from './algolia';
export { FIREBASE_BASE, firebaseItemToStory } from './firebase';
export { HostRateLimiter, createResilientNet, type ResilientNetOptions } from './rate-limit';
export { reconcileCommentOrder } from './reconcile';
