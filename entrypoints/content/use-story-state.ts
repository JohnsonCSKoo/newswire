import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { FilterRule, ItemId, ReadState, Story, Thread, UserNote } from '@core/types';
import type { RuntimeClient } from './runtime-client';

function mergeReadState(
  storyId: ItemId,
  base: ReadState | undefined,
  patch: Partial<ReadState>,
): ReadState {
  return { read: false, updatedAt: Date.now(), ...base, ...patch, storyId };
}

function maxCommentId(thread: Thread): ItemId | undefined {
  let max = 0;
  for (const c of thread.comments) if (c.id > max) max = c.id;
  return max || undefined;
}

export interface StoryState {
  /** False until the stored state has arrived; visits are only recorded after that. */
  loaded: boolean;
  readStates: Record<ItemId, ReadState>;
  filterRules: FilterRule[];
  userNotes: Record<string, UserNote>;
  update(storyId: ItemId, patch: Partial<ReadState>, story?: Story): void;
  /** Loads state for stories that were not on the page at first. */
  loadMore(storyIds: ItemId[]): Promise<void>;
  /** Marks a thread as visited and remembers what was new before this visit. */
  recordVisit(thread: Thread): void;
  /** Read state with "last seen" from before this visit, so new comments stay marked. */
  forThread(storyId: ItemId): ReadState | undefined;
}

export function useStoryState(
  client: RuntimeClient,
  initialIds: ItemId[],
  viewer: string | undefined,
): StoryState {
  const [loaded, setLoaded] = useState(false);
  const [readStates, setReadStates] = useState<Record<ItemId, ReadState>>({});
  const [filterRules, setFilterRules] = useState<FilterRule[]>([]);
  const [userNotes, setUserNotes] = useState<Record<string, UserNote>>({});
  const [beforeVisit, setBeforeVisit] = useState<Record<ItemId, ReadState | null>>({});

  const statesRef = useRef(readStates);
  const visitedRef = useRef(new Set<ItemId>());
  /** Changes made on this page win over whatever a late load returns. */
  const localPatches = useRef<Record<ItemId, Partial<ReadState>>>({});

  const commit = useCallback((next: Record<ItemId, ReadState>) => {
    statesRef.current = next;
    setReadStates(next);
  }, []);

  const mergeLoaded = useCallback(
    (stored: Record<ItemId, ReadState>) => {
      const next = { ...statesRef.current };
      for (const state of Object.values(stored)) {
        next[state.storyId] = mergeReadState(
          state.storyId,
          state,
          localPatches.current[state.storyId] ?? {},
        );
      }
      commit(next);
    },
    [commit],
  );

  const idsKey = initialIds.join(',');
  useEffect(() => {
    let active = true;
    const storyIds = idsKey ? idsKey.split(',').map(Number) : [];
    void client.loadState({ storyIds, ...(viewer ? { viewer } : {}) }).then((state) => {
      if (!active) return;
      mergeLoaded(state.readStates);
      setFilterRules(state.filterRules);
      setUserNotes(state.userNotes);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [client, idsKey, mergeLoaded, viewer]);

  const loadMore = useCallback(
    async (storyIds: ItemId[]) => {
      const state = await client.loadState({ storyIds });
      mergeLoaded(state.readStates);
    },
    [client, mergeLoaded],
  );

  const update = useCallback(
    (storyId: ItemId, patch: Partial<ReadState>, story?: Story) => {
      localPatches.current[storyId] = { ...localPatches.current[storyId], ...patch };
      commit({
        ...statesRef.current,
        [storyId]: mergeReadState(storyId, statesRef.current[storyId], patch),
      });
      void client.patchReadState(storyId, patch, story);
    },
    [client, commit],
  );

  const recordVisit = useCallback(
    (thread: Thread) => {
      const { story } = thread;
      if (visitedRef.current.has(story.id)) return;
      visitedRef.current.add(story.id);
      const previous = statesRef.current[story.id] ?? null;
      setBeforeVisit((prev) => ({ ...prev, [story.id]: previous }));

      const now = Date.now();
      const maxId = maxCommentId(thread);
      const count = story.descendants ?? thread.comments.length;
      update(
        story.id,
        {
          read: true,
          readAt: now,
          lastVisitAt: now,
          lastSeenDescendants: count,
          ...(maxId !== undefined ? { lastSeenMaxCommentId: maxId } : {}),
        },
        story,
      );
    },
    [update],
  );

  const forThread = useCallback(
    (storyId: ItemId): ReadState | undefined => {
      const current = readStates[storyId];
      const before = beforeVisit[storyId];
      if (before === undefined || !current) return current;
      return {
        ...current,
        lastSeenMaxCommentId: before?.lastSeenMaxCommentId,
        lastVisitAt: before?.lastVisitAt,
      };
    },
    [beforeVisit, readStates],
  );

  return {
    loaded,
    readStates,
    filterRules,
    userNotes,
    update,
    loadMore,
    recordVisit,
    forThread,
  };
}
