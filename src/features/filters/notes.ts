import type { UserNote, Username } from '@core/types';
import type { Services } from '@core/adapters';

export interface UserNotePatch {
  tags?: string[];
  note?: string;
  color?: string;
}

function normalizeUsername(user: Username): Username {
  const trimmed = user.trim();
  if (!trimmed) {
    throw new Error('Username must not be empty');
  }
  return trimmed;
}

function normalizeTags(tags: readonly string[] | undefined): string[] | undefined {
  if (tags === undefined) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** Reads the local note/tags attached to a username. */
export async function getUserNote(
  services: Pick<Services, 'storage'>,
  user: Username,
): Promise<UserNote | undefined> {
  const key = normalizeUsername(user);
  return services.storage.userNotes.get(key);
}

/**
 * Creates or updates a user's note, tags, and/or color.
 * Provided fields overwrite existing values; omitted fields are preserved from any existing record.
 */
export async function setUserNote(
  services: Pick<Services, 'clock' | 'storage'>,
  user: Username,
  patch: UserNotePatch,
): Promise<UserNote> {
  const key = normalizeUsername(user);
  const existing = await services.storage.userNotes.get(key);
  const next: UserNote = {
    user: key,
    tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing?.tags,
    note: patch.note !== undefined ? patch.note : existing?.note,
    color: patch.color !== undefined ? patch.color : existing?.color,
    updatedAt: services.clock.now(),
  };
  await services.storage.userNotes.put(next);
  return next;
}

/** Deletes a user's local note/tags record. */
export async function deleteUserNote(
  services: Pick<Services, 'storage'>,
  user: Username,
): Promise<void> {
  const key = normalizeUsername(user);
  await services.storage.userNotes.delete(key);
}

/** Lists all user notes sorted by most recently updated first. */
export async function listUserNotes(services: Pick<Services, 'storage'>): Promise<UserNote[]> {
  const notes = await services.storage.userNotes.all();
  return notes.sort((a, b) => b.updatedAt - a.updatedAt || a.user.localeCompare(b.user));
}
