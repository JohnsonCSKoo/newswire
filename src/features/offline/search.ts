/**
 * Offline full-text search backed by MiniSearch, implementing SearchBackend.
 */
import MiniSearch from 'minisearch';
import type { Options as MiniSearchOptions } from 'minisearch';
import type { SearchBackend, StorageAdapter } from '@core/adapters';
import type {
  ArticleRecord,
  ItemId,
  ReadState,
  SearchDoc,
  SearchFilters,
  SearchHit,
  StoredStory,
  StoredThread,
} from '@core/types';

const MINISEARCH_OPTIONS: MiniSearchOptions<SearchDoc> = {
  idField: 'id',
  fields: ['title', 'text', 'author', 'domain'],
  storeFields: ['kind', 'storyId', 'domain', 'author', 'time', 'points'],
  searchOptions: {
    boost: { title: 2 },
    prefix: true,
    fuzzy: 0.2,
  },
};

export interface MiniSearchBackendOptions {
  /** Optional storage reference used to resolve `savedOnly` and `tags` filters via `readState`. */
  storage?: Pick<StorageAdapter, 'readState'>;
  /** Optional direct resolver for saved story ids (alternative to `storage`). */
  getSavedStoryIds?: () => Promise<Set<ItemId>>;
}

/** Strip HTML tags and decode basic entities to plain text for indexing. */
export function stripHtmlToText(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Build SearchDoc entries for a story and its cached thread, article, and user note. */
export function buildStorySearchDocs(parts: {
  story?: StoredStory;
  thread?: StoredThread;
  article?: ArticleRecord;
  readState?: ReadState;
}): SearchDoc[] {
  const docs: SearchDoc[] = [];
  const s = parts.story?.story ?? parts.thread?.thread.story;

  if (s) {
    docs.push({
      id: `story:${s.id}`,
      kind: 'story',
      storyId: s.id,
      title: s.title,
      domain: s.domain,
      author: s.by,
      text: s.text ? stripHtmlToText(s.text) : undefined,
      time: s.time,
      points: s.score,
    });
  }

  if (parts.thread && !parts.thread.evicted) {
    for (const c of parts.thread.thread.comments) {
      if (c.deleted || c.dead || !c.html) continue;
      const text = stripHtmlToText(c.html);
      if (!text) continue;
      docs.push({
        id: `comment:${c.id}`,
        kind: 'comment',
        storyId: parts.thread.storyId,
        author: c.by,
        text,
        time: c.time,
      });
    }
  }

  if (parts.article && !parts.article.evicted && parts.article.doc) {
    const storyId = s?.id ?? parts.article.storyIds[0];
    if (storyId !== undefined) {
      docs.push({
        id: `article:${parts.article.key}`,
        kind: 'article',
        storyId,
        title: parts.article.doc.title ?? s?.title,
        domain: s?.domain,
        author: parts.article.doc.byline,
        text: parts.article.doc.text,
        time: s?.time,
      });
    }
  }

  if (parts.readState && (parts.readState.note || parts.readState.tags?.length)) {
    const pieces = [parts.readState.note ?? '', ...(parts.readState.tags ?? [])].filter(Boolean);
    if (pieces.length) {
      docs.push({
        id: `note:${parts.readState.storyId}`,
        kind: 'note',
        storyId: parts.readState.storyId,
        title: s?.title,
        domain: s?.domain,
        text: pieces.join(' '),
        time: Math.floor(parts.readState.updatedAt / 1000),
      });
    }
  }

  return docs;
}

/** Create a SearchBackend powered by MiniSearch. */
export function createMiniSearchBackend(opts: MiniSearchBackendOptions = {}): SearchBackend {
  let index = new MiniSearch<SearchDoc>(MINISEARCH_OPTIONS);

  async function resolveFilterSets(filters?: SearchFilters): Promise<{
    savedIds?: Set<ItemId>;
    taggedIds?: Set<ItemId>;
  }> {
    let savedIds: Set<ItemId> | undefined;
    let taggedIds: Set<ItemId> | undefined;

    if (filters?.savedOnly) {
      if (opts.getSavedStoryIds) {
        savedIds = await opts.getSavedStoryIds();
      } else if (opts.storage) {
        const all = await opts.storage.readState.all();
        savedIds = new Set(
          all.filter((r) => r.saved || r.pinned || r.starred).map((r) => r.storyId),
        );
      } else {
        savedIds = new Set();
      }
    }

    if (filters?.tags && filters.tags.length > 0) {
      if (opts.storage) {
        const wanted = new Set(filters.tags.map((t) => t.toLowerCase()));
        const all = await opts.storage.readState.all();
        taggedIds = new Set(
          all.filter((r) => r.tags?.some((t) => wanted.has(t.toLowerCase()))).map((r) => r.storyId),
        );
      } else {
        taggedIds = new Set();
      }
    }

    return { savedIds, taggedIds };
  }

  return {
    async add(docs: readonly SearchDoc[]): Promise<void> {
      for (const doc of docs) {
        if (index.has(doc.id)) {
          index.replace(doc);
        } else {
          index.add(doc);
        }
      }
    },

    async remove(ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        if (index.has(id)) {
          index.discard(id);
        }
      }
    },

    async search(query: string, filters?: SearchFilters, limit?: number): Promise<SearchHit[]> {
      const trimmed = query.trim();
      if (!trimmed) return [];

      const { savedIds, taggedIds } = await resolveFilterSets(filters);
      const wantDomain = filters?.domain?.toLowerCase();
      const wantAuthor = filters?.author?.toLowerCase();

      const results = index.search(trimmed, {
        boost: { title: 2 },
        prefix: true,
        fuzzy: 0.2,
        filter: (result) => {
          if (!filters) return true;
          const kind = result['kind'] as SearchDoc['kind'];
          const storyId = result['storyId'] as ItemId;
          const domain = result['domain'] as string | undefined;
          const author = result['author'] as string | undefined;
          const time = result['time'] as number | undefined;
          const points = result['points'] as number | undefined;

          if (filters.kinds && filters.kinds.length > 0 && !filters.kinds.includes(kind)) {
            return false;
          }
          if (wantDomain !== undefined && (domain?.toLowerCase() ?? '') !== wantDomain) {
            return false;
          }
          if (wantAuthor !== undefined && (author?.toLowerCase() ?? '') !== wantAuthor) {
            return false;
          }
          if (filters.since !== undefined && (time === undefined || time < filters.since)) {
            return false;
          }
          if (filters.until !== undefined && (time === undefined || time > filters.until)) {
            return false;
          }
          if (
            filters.minPoints !== undefined &&
            (kind !== 'story' || points === undefined || points < filters.minPoints)
          ) {
            return false;
          }
          if (savedIds && !savedIds.has(storyId)) {
            return false;
          }
          if (taggedIds && !taggedIds.has(storyId)) {
            return false;
          }
          return true;
        },
      });

      const sliced = limit !== undefined && limit >= 0 ? results.slice(0, limit) : results;
      return sliced.map((r) => {
        const fieldSet = new Set<string>();
        for (const fields of Object.values(r.match)) {
          for (const f of fields) fieldSet.add(f);
        }
        return {
          id: String(r.id),
          kind: r['kind'] as SearchDoc['kind'],
          storyId: r['storyId'] as ItemId,
          score: r.score,
          matched: [...fieldSet],
        };
      });
    },

    async exportIndex(): Promise<string> {
      return JSON.stringify(index.toJSON());
    },

    async importIndex(serialised: string): Promise<void> {
      index = MiniSearch.loadJSON<SearchDoc>(serialised, MINISEARCH_OPTIONS);
    },

    async size(): Promise<number> {
      return index.documentCount;
    },

    async clear(): Promise<void> {
      index.removeAll();
    },
  };
}
