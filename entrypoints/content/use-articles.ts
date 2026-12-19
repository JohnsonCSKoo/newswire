import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ArticleRecord, ItemId } from '@core/types';
import type { RuntimeClient } from './runtime-client';

export interface ArticleFetchState {
  loading: boolean;
  record: ArticleRecord | null;
  error: string | null;
  /** Chrome has not been given access to the article's site yet. */
  needsAccess: boolean;
}

export interface Articles {
  get(url: string | undefined): ArticleFetchState | undefined;
  /** Loads once per URL. Failures are kept until the user retries with `force`. */
  load(url: string, storyId?: ItemId, force?: boolean): Promise<void>;
  /** Asks Chrome for site access. Call it straight from a click. */
  requestAccess(): Promise<boolean>;
}

export function useArticles(client: RuntimeClient): Articles {
  const [articles, setArticles] = useState<Record<string, ArticleFetchState>>({});
  const requested = useRef(new Set<string>());
  const blocked = useRef(new Map<string, ItemId | undefined>());

  const load = useCallback(
    async (url: string, storyId?: ItemId, force = false) => {
      if (!url || (!force && requested.current.has(url))) return;
      requested.current.add(url);
      const put = (patch: Partial<ArticleFetchState>) =>
        setArticles((prev) => ({
          ...prev,
          [url]: {
            record: prev[url]?.record ?? null,
            loading: false,
            error: null,
            needsAccess: false,
            ...patch,
          },
        }));

      put({ loading: true });
      try {
        const record = await client.sendMessage('article.get', {
          url,
          ...(storyId !== undefined ? { storyId } : {}),
          options: { persist: false, refresh: force },
        });
        blocked.current.delete(url);
        put({ record });
      } catch (err) {
        if (err instanceof Error && err.name === 'PermissionRequiredError') {
          blocked.current.set(url, storyId);
          put({ needsAccess: true });
        } else {
          put({ error: err instanceof Error ? err.message : 'Could not extract article.' });
        }
      }
    },
    [client],
  );

  const retryBlocked = useCallback(() => {
    const pending = [...blocked.current];
    blocked.current.clear();
    for (const [url, storyId] of pending) void load(url, storyId, true);
  }, [load]);

  const requestAccess = useCallback(async () => {
    try {
      const { granted } = await client.sendMessage('permissions.articles', {});
      if (granted) retryBlocked();
      return granted;
    } catch {
      return false;
    }
  }, [client, retryBlocked]);

  // Access may also be granted on the options page, in another tab.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && blocked.current.size > 0) retryBlocked();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [retryBlocked]);

  const get = useCallback(
    (url: string | undefined) => (url ? articles[url] : undefined),
    [articles],
  );

  return { get, load, requestAccess };
}
