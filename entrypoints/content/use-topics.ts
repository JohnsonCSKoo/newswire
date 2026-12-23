import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ItemId, Story } from '@core/types';
import { TOPIC_BATCH_SIZE } from '@features/topics';
import type { RuntimeClient } from './runtime-client';

export interface StoryTopics {
  /** Topic ids per story. Stories that are missing have not been tagged yet. */
  topics: Record<ItemId, string[]>;
  status: 'idle' | 'loading' | 'error';
  error: string | null;
  retry(): void;
}

/**
 * Tags `stories` in small batches, so tags appear as the model works through the list.
 * `signature` changes when stored answers no longer apply (provider or topic list).
 */
export function useTopics(
  client: RuntimeClient,
  stories: readonly Story[],
  enabled: boolean,
  signature: string,
): StoryTopics {
  const [topics, setTopics] = useState<Record<ItemId, string[]>>({});
  const [status, setStatus] = useState<StoryTopics['status']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const known = useRef<Record<ItemId, string[]>>({});
  const storiesRef = useRef(stories);
  storiesRef.current = stories;

  // Declared first: it has to clear old answers before the next effect looks for missing ones.
  useEffect(() => {
    known.current = {};
    setTopics({});
  }, [signature]);

  const idsKey = stories.map((s) => s.id).join(',');
  useEffect(() => {
    if (!enabled) {
      setStatus('idle');
      setError(null);
      return;
    }
    let active = true;
    const missing = () =>
      storiesRef.current
        .filter((s) => !(s.id in known.current))
        .map(({ id, title, domain }) => ({ id, title, ...(domain ? { domain } : {}) }));
    const ask = async (list: ReturnType<typeof missing>, cachedOnly: boolean) => {
      const res = await client.sendMessage('topics.get', { stories: list, cachedOnly });
      if (!active) return;
      known.current = { ...known.current, ...res.topics };
      setTopics(known.current);
    };
    void (async () => {
      setError(null);
      try {
        if (missing().length > 0) await ask(missing(), true);
        const rest = missing();
        for (let i = 0; active && i < rest.length; i += TOPIC_BATCH_SIZE) {
          setStatus('loading');
          await ask(rest.slice(i, i + TOPIC_BATCH_SIZE), false);
        }
        if (active) setStatus('idle');
      } catch (err) {
        if (!active) return;
        setStatus('error');
        setError(err instanceof Error ? err.message : 'Could not tag stories.');
      }
    })();
    return () => {
      active = false;
    };
  }, [client, enabled, idsKey, signature, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { topics, status, error, retry };
}
