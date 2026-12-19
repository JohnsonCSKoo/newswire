/**
 * Reconcile Algolia comment trees with HN's ranked `kids` order (from Firebase or HTML).
 *
 * Algolia returns children in its own order (typically chronological or arbitrary).
 * Given a map of `parentId -> ordered child ids`, we reorder each parent's children
 * to match HN's ranking (preserving any unknown children after the ranked ones) and
 * re-emit the flattened DFS array with updated `order`, `childIds`, and `descendantCount`.
 */

import type { Comment, ItemId } from '../../types';

export function reconcileCommentOrder(
  comments: readonly Comment[],
  kidsByParent: ReadonlyMap<ItemId, readonly ItemId[]>,
  storyId: ItemId,
): Comment[] {
  if (comments.length === 0) return [];

  const byId = new Map<ItemId, Comment>();
  const childrenOf = new Map<ItemId, Comment[]>();

  for (const c of comments) {
    byId.set(c.id, { ...c });
  }

  for (const c of comments) {
    const copy = byId.get(c.id)!;
    const parentId = copy.parent;
    const list = childrenOf.get(parentId) ?? [];
    list.push(copy);
    childrenOf.set(parentId, list);
  }

  // Reorder children for each parent according to kidsByParent
  for (const [parentId, kids] of childrenOf.entries()) {
    const ranked = kidsByParent.get(parentId);
    if (!ranked || ranked.length === 0) continue;

    const rankIndex = new Map<ItemId, number>();
    ranked.forEach((kidId, idx) => rankIndex.set(kidId, idx));

    const originalIndex = new Map<ItemId, number>();
    kids.forEach((c, idx) => originalIndex.set(c.id, idx));

    kids.sort((a, b) => {
      const ra = rankIndex.get(a.id);
      const rb = rankIndex.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return (originalIndex.get(a.id) ?? 0) - (originalIndex.get(b.id) ?? 0);
    });
  }

  const out: Comment[] = [];
  const visited = new Set<ItemId>();

  function dfs(parentId: ItemId, depth: number): number {
    const kids = childrenOf.get(parentId);
    if (!kids || kids.length === 0) return 0;

    let totalDescendants = 0;
    for (const child of kids) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      child.depth = depth;
      child.order = out.length;
      const directKids = childrenOf.get(child.id);
      if (directKids && directKids.length > 0) {
        child.childIds = directKids.map((k) => k.id);
      } else {
        delete child.childIds;
      }
      out.push(child);
      const subCount = dfs(child.id, depth + 1);
      child.descendantCount = subCount;
      totalDescendants += 1 + subCount;
    }
    return totalDescendants;
  }

  dfs(storyId, 0);

  // Append any disconnected comments that weren't reachable from storyId so nothing is dropped
  for (const c of comments) {
    if (visited.has(c.id)) continue;
    const copy = byId.get(c.id)!;
    visited.add(copy.id);
    copy.order = out.length;
    out.push(copy);
  }

  return out;
}
