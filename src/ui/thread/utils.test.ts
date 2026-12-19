import { describe, expect, it } from 'vitest';
import type { Comment } from '@core/types';
import { arrangeComments, computeAutoCollapsed, computeNewComments } from './utils';

const c = (id: number, depth: number, patch: Partial<Comment> = {}): Comment =>
  ({ id, depth, time: id, storyId: 0, parent: 0, html: '', ...patch }) as Comment;

const ids = (list: readonly Comment[]) => list.map((x) => x.id);
const all = { commentSort: 'ranked', showDeleted: true, showDead: true } as const;

describe('arrangeComments', () => {
  const tree = [c(1, 0), c(4, 1), c(5, 2), c(6, 1), c(2, 0), c(3, 0), c(7, 1)];

  it('leaves ranked threads alone', () => {
    expect(arrangeComments(tree, all)).toBe(tree);
  });

  it('sorts siblings and keeps replies under their parent', () => {
    expect(ids(arrangeComments(tree, { ...all, commentSort: 'newest' }))).toEqual([
      3, 7, 2, 1, 6, 4, 5,
    ]);
    expect(ids(arrangeComments(tree, { ...all, commentSort: 'oldest' }))).toEqual([
      1, 4, 5, 6, 2, 3, 7,
    ]);
  });

  it('drops unwanted comments only when no reply needs them', () => {
    const list = [
      c(1, 0, { deleted: true }),
      c(2, 1),
      c(3, 0, { deleted: true }),
      c(4, 0, { dead: true }),
      c(5, 1, { dead: true }),
      c(6, 0),
    ];
    expect(ids(arrangeComments(list, { ...all, showDeleted: false }))).toEqual([1, 2, 4, 5, 6]);
    expect(ids(arrangeComments(list, { ...all, showDead: false }))).toEqual([1, 2, 3, 6]);
  });
});

describe('computeAutoCollapsed', () => {
  const tree = [c(1, 0), c(2, 1), c(3, 2), c(4, 1), c(5, 0)];

  it('follows the setting', () => {
    expect(computeAutoCollapsed(tree, 'none', 1)).toEqual([]);
    expect(computeAutoCollapsed(tree, 'roots', 1)).toEqual([1, 5]);
    expect(computeAutoCollapsed(tree, 'beyond-depth', 1)).toEqual([2]);
    expect(computeAutoCollapsed(tree, 'all', 0)).toEqual([1, 2]);
  });
});

describe('computeNewComments', () => {
  it('supports a fixed window', () => {
    const now = 10 * 86_400_000;
    const comments = [c(1, 0, { time: 9.5 * 86_400 }), c(2, 0, { time: 5 * 86_400 })];
    expect([...computeNewComments({ comments }, undefined, '24h', now)]).toEqual([1]);
    expect([...computeNewComments({ comments }, undefined, '7d', now)]).toEqual([1, 2]);
    expect([...computeNewComments({ comments }, undefined, 'last-visit', now)]).toEqual([]);
  });
});
