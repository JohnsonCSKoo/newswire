import { describe, expect, it } from 'vitest';
import { createTestServices } from '@core/testing';
import { deleteUserNote, getUserNote, listUserNotes, setUserNote } from './notes';

describe('filters/notes', () => {
  it('sets, merges, gets, lists, and deletes per-user notes', async () => {
    const services = createTestServices();
    services.clock.set(1_000);

    const n1 = await setUserNote(services, 'pg', {
      tags: ['founder', 'YC', 'founder', '  '],
      note: 'Co-founder of Y Combinator',
      color: '#ff6600',
    });
    expect(n1).toEqual({
      user: 'pg',
      tags: ['founder', 'YC'],
      note: 'Co-founder of Y Combinator',
      color: '#ff6600',
      updatedAt: 1_000,
    });

    // Partial update preserves existing fields
    services.clock.advance(500);
    const updated = await setUserNote(services, 'pg', { note: 'Updated bio' });
    expect(updated.tags).toEqual(['founder', 'YC']);
    expect(updated.color).toBe('#ff6600');
    expect(updated.note).toBe('Updated bio');
    expect(updated.updatedAt).toBe(1_500);

    services.clock.advance(500);
    await setUserNote(services, 'dang', { tags: ['mod'] });

    expect((await getUserNote(services, 'pg'))?.note).toBe('Updated bio');
    // Most recently updated first
    expect((await listUserNotes(services)).map((n) => n.user)).toEqual(['dang', 'pg']);

    await deleteUserNote(services, 'pg');
    expect(await getUserNote(services, 'pg')).toBeUndefined();
    expect((await listUserNotes(services)).map((n) => n.user)).toEqual(['dang']);
  });

  it('rejects empty usernames', async () => {
    const services = createTestServices();
    await expect(setUserNote(services, '   ', { note: 'x' })).rejects.toThrow();
    await expect(getUserNote(services, '')).rejects.toThrow();
  });
});
