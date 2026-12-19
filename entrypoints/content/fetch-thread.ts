import { createHnParser, sanitizeHtml } from '@core/hn/parse';
import type { Comment, ItemId, Story, Thread } from '@core/types';
import type { RuntimeClient } from './runtime-client';

interface AlgoliaNode {
  id: number;
  author?: string | null;
  created_at_i?: number;
  text?: string | null;
  children?: AlgoliaNode[];
}

async function fromHn(story: Story): Promise<Thread | undefined> {
  const url = `https://news.ycombinator.com/item?id=${story.id}`;
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) return undefined;
  return createHnParser({ clock: { now: () => Date.now() } }).parseHtml(await res.text(), url)
    .thread;
}

async function fromAlgolia(story: Story): Promise<Thread | undefined> {
  const res = await fetch(`https://hn.algolia.com/api/v1/items/${story.id}`);
  if (!res.ok) return undefined;
  const data = (await res.json()) as AlgoliaNode;
  const comments: Comment[] = [];
  const walk = (nodes: AlgoliaNode[] | undefined, parent: ItemId, depth: number) => {
    for (const node of nodes ?? []) {
      if (typeof node.id !== 'number') continue;
      comments.push({
        id: node.id,
        parent,
        storyId: story.id,
        by: node.author ?? undefined,
        time: node.created_at_i ?? Math.floor(Date.now() / 1000),
        html: node.text ? sanitizeHtml(node.text) : '',
        depth,
        order: comments.length,
        op: Boolean(story.by && node.author === story.by),
      });
      walk(node.children, node.id, depth + 1);
    }
  };
  walk(data.children, story.id, 0);
  return { story, comments, source: 'algolia', fetchedAt: Date.now() };
}

/** HN first (it has vote and reply links), then Algolia, then the offline copy. */
export async function fetchThread(client: RuntimeClient, story: Story): Promise<Thread> {
  const sources = [
    () => fromHn(story),
    () => fromAlgolia(story),
    async () => (await client.sendMessage('state.thread', { storyId: story.id })).thread,
  ];
  for (const source of sources) {
    const thread = await source().catch(() => undefined);
    if (thread) return thread;
  }
  throw new Error('Could not load comments.');
}
