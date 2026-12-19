import { describe, expect, it } from 'vitest';
import type { Comment } from '../../types';
import { reconcileCommentOrder } from './reconcile';

function makeComment(id: number, parent: number, depth: number, order: number): Comment {
  return {
    id,
    storyId: 100,
    parent,
    depth,
    order,
    time: 1000 + id,
    html: `comment ${id}`,
  };
}

describe('reconcileCommentOrder', () => {
  it('reorders top-level and nested subtrees to match Firebase kids order', () => {
    // Algolia order: 1 (with children 10, 11), 2, 3 (with child 30)
    const comments: Comment[] = [
      makeComment(1, 100, 0, 0),
      makeComment(10, 1, 1, 1),
      makeComment(11, 1, 1, 2),
      makeComment(2, 100, 0, 3),
      makeComment(3, 100, 0, 4),
      makeComment(30, 3, 1, 5),
    ];

    // Firebase ranking: top-level [3, 1] (2 is unranked -> goes after), under 1: [11, 10]
    const kidsByParent = new Map<number, number[]>([
      [100, [3, 1]],
      [1, [11, 10]],
    ]);

    const result = reconcileCommentOrder(comments, kidsByParent, 100);
    expect(result.map((c) => c.id)).toEqual([3, 30, 1, 11, 10, 2]);
    expect(result.map((c) => c.order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(result.find((c) => c.id === 1)?.childIds).toEqual([11, 10]);
    expect(result.find((c) => c.id === 1)?.descendantCount).toBe(2);
    expect(result.find((c) => c.id === 3)?.descendantCount).toBe(1);
    expect(result.find((c) => c.id === 2)?.descendantCount).toBe(0);
  });

  it('handles empty comment lists', () => {
    expect(reconcileCommentOrder([], new Map(), 100)).toEqual([]);
  });
});
