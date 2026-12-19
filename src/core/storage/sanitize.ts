/**
 * Privacy guard: HN action links and viewer state carry per-user tokens and must
 * never reach the offline cache (docs/CONTRACTS.md, "Conventions"). The IndexedDB
 * stores apply these on every write as a backstop; producers should strip first.
 */
import type { Comment, PollOption, Story, StoredStory, StoredThread, Thread } from '../types';

export function stripStory<T extends Story>(story: T): T {
  const { actions: _a, viewer: _v, pollOptions, ...rest } = story;
  const out = { ...rest } as T;
  if (pollOptions) {
    out.pollOptions = pollOptions.map((o): PollOption => {
      const { actions: _oa, viewer: _ov, ...r } = o;
      return r;
    });
  }
  return out;
}

export function stripComment<T extends Comment>(c: T): T {
  if (!('actions' in c) && !('viewer' in c)) return c;
  const { actions: _a, viewer: _v, ...rest } = c;
  return rest as T;
}

export function stripThread(thread: Thread): Thread {
  let dirty = 'actions' in thread.story || 'viewer' in thread.story;
  for (const c of thread.comments) {
    if ('actions' in c || 'viewer' in c) {
      dirty = true;
      break;
    }
  }
  if (!dirty && !thread.story.pollOptions?.some((o) => 'actions' in o || 'viewer' in o)) {
    return thread;
  }
  return {
    ...thread,
    story: stripStory(thread.story),
    comments: thread.comments.map(stripComment),
  };
}

export function stripStoredStory(s: StoredStory): StoredStory {
  return { ...s, story: stripStory(s.story) };
}

export function stripStoredThread(t: StoredThread): StoredThread {
  return { ...t, thread: stripThread(t.thread) };
}
