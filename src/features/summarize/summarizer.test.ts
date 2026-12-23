import { describe, expect, it, vi } from 'vitest';
import { createTestServices } from '@core/testing';
import type { ArticleDoc, ArticleRecord, Comment, StoredThread, Thread } from '@core/types';
import {
  ANTHROPIC_API_URL,
  OPENAI_BASE_URL,
  SummarizeError,
  createSummarizeJobHandler,
  createSummarizer,
  createTextGenerator,
  resolveThreadDetailMode,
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
        text: 'Lock-free design improves throughput.',
        citations: [{ commentId: 10 }],
      },
      {
        text: 'Memory overhead remains a concern.',
        citations: [{ commentId: 20 }],
      },
    ]);
  });

  it('selects auto/quick/full thread detail and treats small single-call threads as full', async () => {
    expect(resolveThreadDetailMode('ollama', 'auto')).toBe('quick');
    expect(resolveThreadDetailMode('llamacpp', 'auto')).toBe('quick');
    expect(resolveThreadDetailMode('custom', 'auto')).toBe('quick');
    expect(resolveThreadDetailMode('chrome-builtin', 'auto')).toBe('quick');
    expect(resolveThreadDetailMode('openai', 'auto')).toBe('full');
    expect(resolveThreadDetailMode('anthropic', 'auto')).toBe('full');
    expect(resolveThreadDetailMode('ollama', 'full')).toBe('full');
    expect(resolveThreadDetailMode('openai', 'quick')).toBe('quick');
    expect(resolveThreadDetailMode('ollama', 'quick', 'full')).toBe('full');

    const s = createTestServices();
    await s.platform.permissions.request({ origins: ['http://localhost:11434/*'] });
    s.net.on('http://localhost:11434/api/chat', {
      body: {
        model: 'gemma4:e2b',
        message: { role: 'assistant', content: '{"points":[{"text":"Quick point"}]}' },
      },
    });

    // Small thread fits in one call -> counts as 'full' even on local auto.
    const smallThread = makeThread([
      makeComment(1, 0, 500, '<p>Short comment A</p>'),
      makeComment(2, 0, 500, '<p>Short comment B</p>'),
    ]);
    const summarizer = createSummarizer(s, { aiSettings: { provider: 'ollama' } });
    const smallSummary = await summarizer.summarize({
      targetKind: 'thread',
      targetId: '500',
      kind: 'tldr',
      thread: smallThread,
    });
    expect(smallSummary.mode).toBe('full');
    expect(smallSummary.coverage).toEqual({ included: 2, total: 2 });

    // Huge thread on local auto -> one call, 'quick' mode with partial coverage.
    const bigComments = Array.from({ length: 120 }, (_, i) =>
      makeComment(i + 1, 0, 500, `<p>${'long discussion text '.repeat(20)}</p>`),
    );
    const bigSummary = await summarizer.summarize({
      targetKind: 'thread',
      targetId: '501',
      kind: 'tldr',
      thread: makeThread(bigComments),
    });
    expect(bigSummary.mode).toBe('quick');
    expect(bigSummary.coverage!.included).toBeLessThan(120);
    expect(bigSummary.coverage!.total).toBe(120);
  });

  it('retries a bad map part once, skips it if still bad, fails if all fail, and never swallows network errors', async () => {
    const filler = 'allocator benchmark details '.repeat(25);
    const thread = makeThread([
      makeComment(10, 0, 500, `<p>Root A: ${filler}</p>`),
      makeComment(11, 1, 10, `<p>Reply A1: ${filler}</p>`),
      makeComment(20, 0, 500, `<p>Root B: ${filler}</p>`),
      makeComment(21, 1, 20, `<p>Reply B1: ${filler}</p>`),
    ]);

    // Case 1: Part 1 fails twice (skipped), Part 2 succeeds, reduce succeeds.
    const s1 = createTestServices();
    await s1.storage.settings.setSecrets({ apiKeys: { openai: 'sk-test' } });
    await s1.platform.permissions.request({ origins: ['https://api.openai.com/*'] });
    let call = 0;
    s1.net.on(`${OPENAI_BASE_URL}/chat/completions`, () => {
      call += 1;
      if (call <= 2) return { status: 500, body: 'boom' };
      return {
        body: {
          model: 'gpt-4o-mini',
          choices: [{ message: { content: '{"points":[{"text":"Part 2 ok [20]"}]}' } }],
        },
      };
    });
    const sum1 = await createSummarizer(s1, {
      aiSettings: { provider: 'openai' },
      maxTokensPerChunk: 380,
    }).summarize({ targetKind: 'thread', targetId: '500', kind: 'tldr', thread });
    expect(sum1.coverage).toEqual({ included: 2, total: 4 });
    expect(s1.net.calls).toHaveLength(4); // 2 bad + 1 good + 1 reduce

    // Case 2: Every part fails -> rejects.
    const s2 = createTestServices();
    await s2.storage.settings.setSecrets({ apiKeys: { openai: 'sk-test' } });
    await s2.platform.permissions.request({ origins: ['https://api.openai.com/*'] });
    s2.net.on(`${OPENAI_BASE_URL}/chat/completions`, { status: 500, body: 'boom' });
    await expect(
      createSummarizer(s2, {
        aiSettings: { provider: 'openai' },
        maxTokensPerChunk: 380,
      }).summarize({ targetKind: 'thread', targetId: '500', kind: 'tldr', thread }),
    ).rejects.toMatchObject({ code: 'provider-error' });

    // Case 3: Network error is never retried or swallowed.
    const s3 = createTestServices();
    await s3.storage.settings.setSecrets({ apiKeys: { openai: 'sk-test' } });
    await s3.platform.permissions.request({ origins: ['https://api.openai.com/*'] });
    s3.net.on(`${OPENAI_BASE_URL}/chat/completions`, { error: 'network' });
    await expect(
      createSummarizer(s3, {
        aiSettings: { provider: 'openai' },
        maxTokensPerChunk: 380,
      }).summarize({ targetKind: 'thread', targetId: '500', kind: 'tldr', thread }),
    ).rejects.toMatchObject({ code: 'network' });
    expect(s3.net.calls).toHaveLength(1);
  });

  it('splits long articles for local providers and keeps cloud articles in one call', async () => {
    const para = 'detailed systems engineering paragraph '.repeat(340); // ~3,315 tokens each
    const longText = Array.from({ length: 14 }, (_, i) => `Section ${i + 1}: ${para}`).join('\n\n');

    const sLocal = createTestServices();
    await sLocal.platform.permissions.request({ origins: ['http://localhost:11434/*'] });
    sLocal.net.on('http://localhost:11434/api/chat', {
      body: {
        model: 'gemma4:e2b',
        message: { role: 'assistant', content: '{"summary":"Part sum","points":[{"text":"Key"}]}' },
      },
    });
    const localSum = await createSummarizer(sLocal, {
      aiSettings: { provider: 'ollama' },
    }).summarize({
      targetKind: 'article',
      targetId: 'long-1',
      kind: 'tldr',
      article: makeArticle({ text: longText, blocks: [] }),
    });
    expect(sLocal.net.calls.length).toBeGreaterThan(2);
    expect(sLocal.net.calls.length).toBeLessThanOrEqual(13); // up to 12 map + 1 reduce
    expect(localSum.text).toContain('12 parts');

    const sCloud = createTestServices();
    await sCloud.storage.settings.setSecrets({ apiKeys: { openai: 'sk-test' } });
    await sCloud.platform.permissions.request({ origins: ['https://api.openai.com/*'] });
    sCloud.net.on(`${OPENAI_BASE_URL}/chat/completions`, {
      body: {
        model: 'gpt-4o-mini',
        choices: [{ message: { content: '{"summary":"One call","points":[{"text":"All"}]}' } }],
      },
    });
    await createSummarizer(sCloud, {
      aiSettings: { provider: 'openai' },
    }).summarize({
      targetKind: 'article',
      targetId: 'long-1',
      kind: 'tldr',
      article: makeArticle({ text: longText, blocks: [] }),
    });
    expect(sCloud.net.calls).toHaveLength(1);
  });

  it('reads old v1 cached summaries via cached() without calling provider or network', async () => {
    const s = createTestServices();
    await s.storage.summaries.put({
      key: 'thread:500:tldr:ollama:llama3.2:v1:oldhash',
      targetKind: 'thread',
      targetId: '500',
      kind: 'tldr',
      provider: 'ollama',
      model: 'llama3.2',
      promptVersion: 'v1',
      contentHash: 'oldhash',
      text: 'Old cached summary',
      createdAt: 1_700_000_000_000,
    });
    const summarizer = createSummarizer(s, { aiSettings: { provider: 'off' } });
    const found = await summarizer.cached({
      targetKind: 'thread',
      targetId: '500',
      kind: 'tldr',
    });
    expect(found?.text).toBe('Old cached summary');
    expect(s.net.calls).toHaveLength(0);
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

describe('createTextGenerator', () => {
  const ask = { systemPrompt: 'Sort.', userPrompt: '1. Title', expectJson: true };

  it('needs a provider, a key and access before it sends anything', async () => {
    const services = createTestServices();
    await expect(createTextGenerator(services).generate(ask)).rejects.toMatchObject({
      code: 'disabled',
    });
    await expect(
      createTextGenerator(services, { aiSettings: { provider: 'openai' } }).generate(ask),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^missing-/) as string });
  });

  it("uses Chrome's Prompt API rather than its summarizer", async () => {
    const services = createTestServices();
    const prompt = vi.fn(async () => '{"1": []}');
    const create = vi.fn(async () => ({ prompt }));
    const generator = createTextGenerator(services, {
      aiSettings: { provider: 'chrome-builtin' },
      getChromeAiGlobal: () => ({
        LanguageModel: { availability: async () => 'available', create },
      }),
    });
    expect(await generator.generate(ask)).toBe('{"1": []}');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ initialPrompts: [{ role: 'system', content: 'Sort.' }] }),
    );
  });

  it('explains when the built-in model is missing', async () => {
    const generator = createTextGenerator(createTestServices(), {
      aiSettings: { provider: 'chrome-builtin' },
      getChromeAiGlobal: () => ({}),
    });
    await expect(generator.generate(ask)).rejects.toThrow('Pick another provider');
  });
});
