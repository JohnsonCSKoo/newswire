import type { ItemId, ReadState, SavedList, SavedQuery, SearchFilters, Story } from '@core/types';
import type { Services } from '@core/adapters';
import { stripHtmlToText } from './engine';

// ---------------------------------------------------------------------------
// Saved lists
// ---------------------------------------------------------------------------

/** Creates and persists a new saved list. */
export async function createList(
  services: Pick<Services, 'clock' | 'ids' | 'storage'>,
  name: string,
  initialStoryIds: readonly ItemId[] = [],
): Promise<SavedList> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('List name must not be empty');
  }
  const now = services.clock.now();
  const deduped = [...new Set(initialStoryIds)];
  const list: SavedList = {
    id: services.ids.next(),
    name: trimmed,
    storyIds: deduped,
    createdAt: now,
    updatedAt: now,
  };
  await services.storage.lists.put(list);
  return list;
}

/** Adds a story id to a saved list (idempotent). Returns undefined if the list does not exist. */
export async function addStoryToList(
  services: Pick<Services, 'clock' | 'storage'>,
  listId: string,
  storyId: ItemId,
): Promise<SavedList | undefined> {
  const list = await services.storage.lists.get(listId);
  if (!list) return undefined;
  if (list.storyIds.includes(storyId)) return list;
  const updated: SavedList = {
    ...list,
    storyIds: [...list.storyIds, storyId],
    updatedAt: services.clock.now(),
  };
  await services.storage.lists.put(updated);
  return updated;
}

/** Removes a story id from a saved list. Returns undefined if the list does not exist. */
export async function removeStoryFromList(
  services: Pick<Services, 'clock' | 'storage'>,
  listId: string,
  storyId: ItemId,
): Promise<SavedList | undefined> {
  const list = await services.storage.lists.get(listId);
  if (!list) return undefined;
  if (!list.storyIds.includes(storyId)) return list;
  const updated: SavedList = {
    ...list,
    storyIds: list.storyIds.filter((id) => id !== storyId),
    updatedAt: services.clock.now(),
  };
  await services.storage.lists.put(updated);
  return updated;
}

/** Loads all cached Story objects belonging to a saved list, preserving list order. */
export async function getStoriesInList(
  services: Pick<Services, 'storage'>,
  listId: string,
): Promise<Story[]> {
  const list = await services.storage.lists.get(listId);
  if (!list || list.storyIds.length === 0) return [];
  const rows = await services.storage.stories.getMany(list.storyIds);
  const stories: Story[] = [];
  for (const row of rows) {
    if (row) stories.push(row.story);
  }
  return stories;
}

/** Returns all saved lists ordered by creation time ascending. */
export async function listAllLists(services: Pick<Services, 'storage'>): Promise<SavedList[]> {
  const lists = await services.storage.lists.all();
  return lists.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Deletes a saved list by id. */
export async function deleteList(
  services: Pick<Services, 'storage'>,
  listId: string,
): Promise<void> {
  await services.storage.lists.delete(listId);
}

// ---------------------------------------------------------------------------
// Saved queries
// ---------------------------------------------------------------------------

export interface SaveQueryInput {
  id?: string;
  name: string;
  query: string;
  filters?: SearchFilters;
}

/** Creates or updates a saved query. */
export async function saveQuery(
  services: Pick<Services, 'clock' | 'ids' | 'storage'>,
  input: SaveQueryInput,
): Promise<SavedQuery> {
  const trimmedName = input.name.trim();
  if (!trimmedName) {
    throw new Error('Saved query name must not be empty');
  }
  const existing = input.id ? await services.storage.savedQueries.get(input.id) : undefined;
  const record: SavedQuery = {
    id: input.id ?? services.ids.next(),
    name: trimmedName,
    query: input.query.trim(),
    filters: input.filters,
    createdAt: existing?.createdAt ?? services.clock.now(),
  };
  await services.storage.savedQueries.put(record);
  return record;
}

/** Returns all saved queries ordered by creation time ascending. */
export async function listQueries(services: Pick<Services, 'storage'>): Promise<SavedQuery[]> {
  const queries = await services.storage.savedQueries.all();
  return queries.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Deletes a saved query by id. */
export async function deleteQuery(services: Pick<Services, 'storage'>, id: string): Promise<void> {
  await services.storage.savedQueries.delete(id);
}

function matchesDomain(storyDomain: string | undefined, filterDomain: string): boolean {
  if (!storyDomain) return false;
  const d = storyDomain.toLowerCase();
  const target = filterDomain.toLowerCase().replace(/^www\./, '');
  return d === target || d.endsWith(`.${target}`);
}

/**
 * Pure matcher that checks whether a `Story` (and optional `ReadState`) matches a `SavedQuery`.
 */
export function matchesQuery(story: Story, savedQuery: SavedQuery, readState?: ReadState): boolean {
  const filters = savedQuery.filters;
  if (filters) {
    if (filters.kinds && filters.kinds.length > 0 && !filters.kinds.includes('story')) {
      return false;
    }
    if (filters.domain && !matchesDomain(story.domain, filters.domain)) {
      return false;
    }
    if (filters.author) {
      if (!story.by || story.by.toLowerCase() !== filters.author.toLowerCase()) {
        return false;
      }
    }
    if (filters.since !== undefined && story.time < filters.since) {
      return false;
    }
    if (filters.until !== undefined && story.time > filters.until) {
      return false;
    }
    if (filters.minPoints !== undefined && (story.score ?? 0) < filters.minPoints) {
      return false;
    }
    if (filters.savedOnly && !readState?.saved) {
      return false;
    }
    if (filters.tags && filters.tags.length > 0) {
      const storyTags = new Set((readState?.tags ?? []).map((t) => t.toLowerCase()));
      for (const required of filters.tags) {
        if (!storyTags.has(required.toLowerCase())) return false;
      }
    }
  }

  const rawQuery = savedQuery.query.trim();
  if (!rawQuery) return true;

  const terms = rawQuery.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const haystack = [
    story.title,
    story.domain ?? '',
    story.by ?? '',
    story.url ?? '',
    stripHtmlToText(story.text),
    readState?.note ?? '',
    ...(readState?.tags ?? []),
  ]
    .join(' ')
    .toLowerCase();

  return terms.every((term) => haystack.includes(term));
}
