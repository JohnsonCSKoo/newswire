import type { Comment, ItemId, ReadState, Thread, ThreadSettings } from '@core/types';
import { stripHtmlToText } from '@features/filters';

const NEW_WINDOW_SECONDS = { '24h': 24 * 3600, '7d': 7 * 24 * 3600 } as const;

/**
 * Pure helper: computes the set of comment IDs posted since the user's last visit, or within a
 * fixed window. Because HN item IDs are strictly monotonic, `comment.id > lastSeenMaxCommentId`
 * accurately identifies every new comment in O(N).
 */
export function computeNewComments(
  thread: Pick<Thread, 'comments'>,
  readState?: Pick<ReadState, 'lastSeenMaxCommentId'>,
  since: ThreadSettings['newSince'] = 'last-visit',
  nowMs = Date.now(),
): Set<ItemId> {
  if (since !== 'last-visit') {
    const cutoff = nowMs / 1000 - NEW_WINDOW_SECONDS[since];
    return new Set(thread.comments.filter((c) => c.time >= cutoff).map((c) => c.id));
  }
  const newIds = new Set<ItemId>();
  const lastSeen = readState?.lastSeenMaxCommentId;
  if (lastSeen === undefined) return newIds;

  for (const comment of thread.comments) {
    if (comment.id > lastSeen) {
      newIds.add(comment.id);
    }
  }
  return newIds;
}

/**
 * Pure O(N) pass over DFS-ordered comments returning the set of comment IDs that are
 * either new themselves or have at least one new descendant.
 */
export function computeSubtreeHasNew(
  comments: readonly Comment[],
  newIds: ReadonlySet<ItemId>,
): Set<ItemId> {
  const hasNew = new Set<ItemId>();
  if (newIds.size === 0) return hasNew;

  // Walk in reverse DFS order so every child is processed before its parent.
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i]!;
    if (newIds.has(c.id) || hasNew.has(c.id)) {
      hasNew.add(c.id);
      if (c.parent !== c.storyId) {
        hasNew.add(c.parent);
      }
    }
  }
  return hasNew;
}

/**
 * Computes the IDs of top-level (or branch root) comments whose entire subtree has no new comments.
 */
export function computeUnchangedSubtreeRoots(
  comments: readonly Comment[],
  newIds: ReadonlySet<ItemId>,
): ItemId[] {
  if (newIds.size === 0) return [];
  const hasNew = computeSubtreeHasNew(comments, newIds);
  const toCollapse: ItemId[] = [];
  let skipUntilDepth = -1;

  for (const comment of comments) {
    if (skipUntilDepth !== -1) {
      if (comment.depth > skipUntilDepth) {
        continue;
      }
      skipUntilDepth = -1;
    }
    if (!hasNew.has(comment.id)) {
      toCollapse.push(comment.id);
      skipUntilDepth = comment.depth;
    }
  }
  return toCollapse;
}

export type CommentArrangement = Pick<ThreadSettings, 'commentSort' | 'showDeleted' | 'showDead'>;

/**
 * Sorts siblings and drops deleted or dead comments, keeping the DFS order the thread needs.
 * A dropped comment with replies stays as a placeholder, so no reply loses its parent.
 */
export function arrangeComments(
  comments: readonly Comment[],
  { commentSort, showDeleted, showDead }: CommentArrangement,
): readonly Comment[] {
  if (commentSort === 'ranked' && showDeleted && showDead) return comments;

  interface Node {
    comment: Comment;
    children: Node[];
  }
  const roots: Node[] = [];
  const path: Node[] = [];
  for (const comment of comments) {
    const node: Node = { comment, children: [] };
    path.length = Math.min(path.length, comment.depth);
    (path[path.length - 1]?.children ?? roots).push(node);
    path.push(node);
  }

  const compare = {
    ranked: undefined,
    newest: (a: Node, b: Node) => b.comment.time - a.comment.time,
    oldest: (a: Node, b: Node) => a.comment.time - b.comment.time,
    replies: (a: Node, b: Node) =>
      (b.comment.descendantCount ?? 0) - (a.comment.descendantCount ?? 0),
  }[commentSort];

  const out: Comment[] = [];
  /** Returns whether anything from the branch was kept. */
  const visit = (node: Node): boolean => {
    const at = out.length;
    out.push(node.comment);
    if (compare) node.children.sort(compare);
    let keptChild = false;
    for (const child of node.children) keptChild = visit(child) || keptChild;
    const unwanted =
      (node.comment.deleted && !showDeleted) || (node.comment.dead && !showDead) || false;
    if (unwanted && !keptChild) out.length = at;
    return out.length > at;
  };
  if (compare) roots.sort(compare);
  for (const root of roots) visit(root);
  return out;
}

/** Comments to fold when a thread is opened for the first time. */
export function computeAutoCollapsed(
  comments: readonly Comment[],
  mode: ThreadSettings['collapseOnOpen'],
  depth: number,
): ItemId[] {
  if (mode === 'none') return [];
  return comments
    .filter((c, i) => {
      if (mode === 'roots') return c.depth === 0;
      const hasReplies = (comments[i + 1]?.depth ?? 0) > c.depth;
      return hasReplies && (mode === 'all' || c.depth === depth);
    })
    .map((c) => c.id);
}

export interface VisibleCommentRow {
  comment: Comment;
  collapsed: boolean;
  hiddenDescendantCount: number;
  /** Ancestor IDs from depth 0 down to this comment's own ID (length = depth + 1). */
  railIds: ItemId[];
}

/**
 * Pure O(N) pass over DFS-ordered comments that:
 *  - omits descendants of any collapsed comment
 *  - counts hidden descendants for each collapsed comment
 *  - attaches `railIds` so clicking any depth line collapses that exact ancestor
 */
export function computeVisibleComments(
  comments: readonly Comment[],
  collapsedIds: ReadonlySet<ItemId>,
): VisibleCommentRow[] {
  const rows: VisibleCommentRow[] = [];
  const stack: ItemId[] = [];
  let collapsedDepth = -1;
  let collapsedRow: VisibleCommentRow | null = null;

  for (const comment of comments) {
    if (collapsedDepth !== -1) {
      if (comment.depth > collapsedDepth) {
        if (collapsedRow) collapsedRow.hiddenDescendantCount++;
        continue;
      }
      collapsedDepth = -1;
      collapsedRow = null;
    }

    stack.length = comment.depth;
    stack[comment.depth] = comment.id;

    const isCollapsed = collapsedIds.has(comment.id);
    const row: VisibleCommentRow = {
      comment,
      collapsed: isCollapsed,
      hiddenDescendantCount: 0,
      railIds: stack.slice(0, comment.depth + 1),
    };
    rows.push(row);

    if (isCollapsed) {
      collapsedDepth = comment.depth;
      collapsedRow = row;
    }
  }

  return rows;
}

export function buildCommentMap(comments: readonly Comment[]): Map<ItemId, Comment> {
  const map = new Map<ItemId, Comment>();
  for (const c of comments) {
    map.set(c.id, c);
  }
  return map;
}

/**
 * Returns the ancestor chain for `commentId`, ordered from root (depth 0) down to immediate parent.
 */
export function buildAncestorChain(
  commentMap: ReadonlyMap<ItemId, Comment>,
  commentId: ItemId,
): Comment[] {
  const chain: Comment[] = [];
  const seen = new Set<ItemId>([commentId]);
  let current = commentMap.get(commentId);

  while (current && current.parent !== current.storyId) {
    const parent = commentMap.get(current.parent);
    if (!parent || seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.push(parent);
    current = parent;
  }

  chain.reverse();
  return chain;
}

export function getRootAncestorId(
  commentMap: ReadonlyMap<ItemId, Comment>,
  commentId: ItemId,
): ItemId | undefined {
  const chain = buildAncestorChain(commentMap, commentId);
  return chain.length > 0 ? chain[0]!.id : commentId;
}

export function snippetFromHtml(html: string, maxLen = 140): string {
  const text = stripHtmlToText(html);
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen).trimEnd()}…`;
}

export function formatThreadRelativeTime(epochSec: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor(nowMs / 1000 - epochSec));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}
