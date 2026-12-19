import { describe, expect, it, vi } from 'vitest';
import { createTestServices } from '@core/testing';
import type { ArticleDoc, ArticleRecord, Comment, StoredThread, Thread } from '@core/types';
import {
  ANTHROPIC_API_URL,
  OPENAI_BASE_URL,
  SummarizeError,
  createSummarizeJobHandler,
  createSummarizer,
} from './index';

function makeArticle(overrides?: Partial<ArticleDoc>): ArticleDoc {
  return {
    schema: 1,
    url: 'https://example.com/post',
    finalUrl: 'https://example.com/post',
    kind: 'article',
    confidence: 0.95,
    title: 'Fast Allocators',
    wordCount: 400,
    readingMinutes: 2,
    html: '<p>Fast allocators reduce fragmentation.</p>',
    text: 'Fast allocators reduce fragmentation across long-lived processes.',
    blocks: [
      { type: 'p', text: 'Fast allocators reduce fragmentation across long-lived processes.' },
    ],
    contentHash: 'article-hash-1',
    extractor: { name: 'readability', version: '1', method: 'readability' },
    quality: { flags: [] },
    assets: [],
    fetchedAt: 1_700_000_000_000,
    source: 'live',
    ...overrides,
  };
}

function makeComment(id: number, depth: number, parent: number, html: string): Comment {
  return {
    id,
    storyId: 500,
    parent,
    depth,
    order: id,
    by: `u${id}`,
    time: 1_700_000_000 + id,
    html,
  };
}

function makeThread(comments: Comment[]): Thread {
  return {
    story: {
      id: 500,
      kind: 'story',
      title: 'Show HN: Fast Allocator',
      url: 'https://example.com/post',
      domain: 'example.com',
      by: 'author',
      time: 1_700_000_000,
      score: 120,
      descendants: comments.length,
    },
    comments,
    source: 'algolia',
    fetchedAt: 1_700_000_000_000,
  };
}

describe('createSummarizer', () => {
  it('bypasses network on cache hit and regenerates on refresh', async () => {
    const s = createTestServices();
    s.clock.set(1_700_000_123_000);
    await s.storage.settings.setSecrets({ apiKeys: { anthropic: 'sk-ant-test' } });
    await s.platform.permissions.request({ origins: ['https://api.anthropic.com/*'] });

    let callCount = 0;
    s.net.on(ANTHROPIC_API_URL, () => {
      callCount += 1;
      return {
        body: {
          model: 'claude-haiku-5-5',
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                summary: `Summary call #${callCount}`,
                points: [{ text: `Point from call #${callCount}` }],
              }),
            },
          ],
          usage: { input_tokens: 50, output_tokens: 20 },
        },
      };
    });

    const summarizer = createSummarizer(s, {
      aiSettings: { provider: 'anthropic' },
    });

    const first = await summarizer.summarize({
      targetKind: 'article',
      targetId: 'art-1',
      kind: 'tldr',
      article: makeArticle(),
    });
    expect(first.text).toBe('Summary call #1');
    expect(first.createdAt).toBe(1_700_000_123_000);
    expect(s.net.calls).toHaveLength(1);

    // Second call with identical content should hit cache without any network call.
    const second = await summarizer.summarize({
      targetKind: 'article',
      targetId: 'art-1',
      kind: 'tldr',
      article: makeArticle(),
    });
    expect(second.key).toBe(first.key);
    expect(second.text).toBe('Summary call #1');
    expect(s.net.calls).toHaveLength(1);

    // cached() helper finds the stored summary.
    const found = await summarizer.cached({
      targetKind: 'article',
      targetId: 'art-1',
      kind: 'tldr',
    });
    expect(found?.key).toBe(first.key);

    // refresh: true bypasses cache and hits network again.
    const refreshed = await summarizer.summarize({
      targetKind: 'article',
      targetId: 'art-1',
      kind: 'tldr',
      article: makeArticle(),
      refresh: true,
    });
    expect(refreshed.text).toBe('Summary call #2');
    expect(s.net.calls).toHaveLength(2);
  });

  it('rejects with missing-permission before making network calls', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-openai-test' } });
    // Note: no host permission granted for api.openai.com

    const summarizer = createSummarizer(s, {
      aiSettings: { provider: 'openai' },
    });

    await expect(
      summarizer.summarize({
        targetKind: 'article',
        targetId: 'art-1',
        kind: 'tldr',
        article: makeArticle(),
      }),
    ).rejects.toMatchObject({ code: 'missing-permission', provider: 'openai' });
    expect(s.net.calls).toHaveLength(0);
  });

  it('rejects with missing-api-key when secret is absent', async () => {
    const s = createTestServices();
    await s.platform.permissions.request({ origins: ['https://api.openai.com/*'] });
    // Note: no API key stored in secrets

    const summarizer = createSummarizer(s, {
      aiSettings: { provider: 'openai' },
    });

    await expect(
      summarizer.summarize({
        targetKind: 'article',
        targetId: 'art-1',
        kind: 'tldr',
        article: makeArticle(),
      }),
    ).rejects.toMatchObject({ code: 'missing-api-key', provider: 'openai' });
    expect(s.net.calls).toHaveLength(0);
  });

  it('reports availableProviders based on permissions, keys, and Chrome AI', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-ok', anthropic: 'sk-no-perm' } });
    await s.platform.permissions.request({
      origins: ['https://api.openai.com/*', 'http://localhost:11434/*'],
    });

    const summarizer = createSummarizer(s, {
      getChromeAiGlobal: () => ({
        Summarizer: {
          availability: async () => 'available',
          create: async () => ({ summarize: async () => '- ok' }),
        },
      }),
    });

    const available = await summarizer.availableProviders();
    expect(available).toEqual(['chrome-builtin', 'ollama', 'openai']);
  });

  it('runs map-reduce over large threads and strips hallucinated citations', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-openai' } });
    await s.platform.permissions.request({ origins: ['https://api.openai.com/*'] });

    const filler = 'allocator benchmark details '.repeat(25);
    const thread = makeThread([
      makeComment(10, 0, 500, `<p>Root A: ${filler}</p>`),
      makeComment(11, 1, 10, `<p>Reply A1: ${filler}</p>`),
      makeComment(20, 0, 500, `<p>Root B: ${filler}</p>`),
      makeComment(21, 1, 20, `<p>Reply B1: ${filler}</p>`),
    ]);

    let reqIndex = 0;
    s.net.on(`${OPENAI_BASE_URL}/chat/completions`, () => {
      reqIndex += 1;
      if (reqIndex === 1) {
        // Map chunk 1 (comments 10, 11) — includes one hallucinated ID 999
        return {
          body: {
            model: 'gpt-4o-mini',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    points: [
                      {
                        text: 'Chunk 1 highlights lock-free design [10] [999].',
                        citations: [{ commentId: 10 }, { commentId: 999 }],
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 30 },
          },
        };
      }
      if (reqIndex === 2) {
        // Map chunk 2 (comments 20, 21)
        return {
          body: {
            model: 'gpt-4o-mini',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    points: [
                      {
                        text: 'Chunk 2 notes memory overhead [20].',
                        citations: [{ commentId: 20, quote: 'overhead' }],
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 110, completion_tokens: 25 },
          },
        };
      }
      // Reduce pass — also tries to hallucinate ID 777
      return {
        body: {
          model: 'gpt-4o-mini',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summary: 'Thread debates lock-free speed vs memory overhead.',
                  points: [
                    {
                      text: 'Lock-free design improves throughput [10].',
                      citations: [{ commentId: 10 }, { commentId: 777 }],
                    },
                    {
                      text: 'Memory overhead remains a concern [20].',
                      citations: [{ commentId: 20 }],
                    },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 40 },
        },
      };
    });

    const summarizer = createSummarizer(s, {
      aiSettings: { provider: 'openai' },
      maxTokensPerChunk: 380,
    });

    const summary = await summarizer.summarize({
      targetKind: 'thread',
      targetId: '500',
      kind: 'consensus',
      thread,
    });

    expect(s.net.calls).toHaveLength(3); // 2 map + 1 reduce
    expect(summary.tokensIn).toBe(290);
    expect(summary.tokensOut).toBe(95);
    expect(summary.points).toEqual([
      {
        text: 'Lock-free design improves throughput [10].',
        citations: [{ commentId: 10 }],
      },
      {
        text: 'Memory overhead remains a concern [20].',
        citations: [{ commentId: 20 }],
      },
    ]);
  });

  it('executes summarize jobs via createSummarizeJobHandler', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-job' } });
    await s.platform.permissions.request({ origins: ['https://api.openai.com/*'] });

    const articleRecord: ArticleRecord = {
      key: 'art-key-1',
      url: 'https://example.com/post',
      storyIds: [500],
      status: 'ok',
      kind: 'article',
      confidence: 0.95,
      doc: makeArticle(),
      fetchedAt: 1_700_000_000_000,
      lastAccessedAt: 1_700_000_000_000,
      sizeBytes: 512,
    };
    await s.storage.articles.put(articleRecord);

    const storedThread: StoredThread = {
      storyId: 500,
      thread: makeThread([makeComment(10, 0, 500, '<p>Solid benchmark</p>')]),
      sizeBytes: 256,
      lastAccessedAt: 1_700_000_000_000,
    };
    await s.storage.threads.put(storedThread);

    s.net.on(`${OPENAI_BASE_URL}/chat/completions`, {
      body: {
        model: 'gpt-4o-mini',
        choices: [
          {
            message: {
              content: JSON.stringify({
                summary: 'Job summary complete.',
                points: [{ text: 'Solid benchmark [10]', citations: [{ commentId: 10 }] }],
              }),
            },
          },
        ],
      },
    });

    const summarizer = createSummarizer(s, { aiSettings: { provider: 'openai' } });
    const handler = createSummarizeJobHandler(summarizer);
    const heartbeat = vi.fn(async () => {});
    const ac = new AbortController();

    const articleJob = await s.storage.jobs.enqueue({
      type: 'summarize',
      targetKind: 'article',
      targetId: 'art-key-1',
      kind: 'tldr',
    });
    await handler(articleJob as Parameters<typeof handler>[0], s, {
      signal: ac.signal,
      heartbeat,
    });

    const threadJob = await s.storage.jobs.enqueue({
      type: 'summarize',
      targetKind: 'thread',
      targetId: '500',
      kind: 'keypoints',
    });
    await handler(threadJob as Parameters<typeof handler>[0], s, {
      signal: ac.signal,
      heartbeat,
    });

    expect(heartbeat).toHaveBeenCalled();
    expect(
      (await summarizer.cached({ targetKind: 'article', targetId: 'art-key-1', kind: 'tldr' }))
        ?.text,
    ).toBe('Job summary complete.');
    expect(
      (await summarizer.cached({ targetKind: 'thread', targetId: '500', kind: 'keypoints' }))
        ?.points?.[0]?.citations,
    ).toEqual([{ commentId: 10 }]);

    // Missing cached target throws invalid-request
    const missingJob = await s.storage.jobs.enqueue({
      type: 'summarize',
      targetKind: 'article',
      targetId: 'does-not-exist',
      kind: 'tldr',
    });
    await expect(
      handler(missingJob as Parameters<typeof handler>[0], s, {
        signal: ac.signal,
        heartbeat,
      }),
    ).rejects.toBeInstanceOf(SummarizeError);
  });
});
