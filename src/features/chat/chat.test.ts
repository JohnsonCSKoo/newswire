import { describe, expect, it, vi } from 'vitest';
import { CHAT_PORT, type ChatPortEvent } from '@core/messages';
import { createTestServices } from '@core/testing';
import type { AiSettings, ArticleDoc, ChatTurn, Comment, Thread } from '@core/types';
import {
  ANTHROPIC_API_URL,
  OPENAI_BASE_URL,
  createSummarizer,
  type ChromeAiGlobalLike,
  createChromePromptProvider,
} from '@features/summarize';
import { defaultSettings } from '@core/settings';
import { createChatService, createExchangeMemory, serveChatPorts, type ChatSource } from './index';

interface OllamaBody {
  model: string;
  stream: boolean;
  options: { num_ctx: number };
  messages: Array<{ role: string; content: string }>;
}

const OLLAMA_CHAT = 'http://localhost:11434/api/chat';

function makeThread(count: number, commentText = 'Fast allocators matter.'): Thread {
  const comments: Comment[] = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    storyId: 500,
    parent: 500,
    depth: 0,
    order: i,
    by: `u${i}`,
    time: 1_700_000_000 + i,
    html: `${commentText} #${i}`,
  }));
  return {
    story: {
      id: 500,
      kind: 'story',
      title: 'Ask HN: Which allocator?',
      by: 'author',
      time: 1_700_000_000,
      text: '<p>I need one for a <i>long-lived</i> server.</p>' as Thread['story']['text'],
      score: 12,
      descendants: count,
    },
    comments,
    source: 'algolia',
    fetchedAt: 1_700_000_000_000,
  };
}

function makeArticle(text: string): ArticleDoc {
  return {
    schema: 1,
    url: 'https://example.com/post',
    finalUrl: 'https://example.com/post',
    kind: 'article',
    confidence: 1,
    title: 'Allocators',
    wordCount: 10,
    readingMinutes: 1,
    html: '',
    text,
    blocks: [],
    contentHash: 'h',
    extractor: { name: 'readability', version: '1', method: 'readability' },
    quality: { flags: [] },
    assets: [],
    fetchedAt: 0,
    source: 'live',
  } as unknown as ArticleDoc;
}

async function setup(ai: Partial<AiSettings>, source: ChatSource = { thread: makeThread(3) }) {
  const s = createTestServices();
  const settings = defaultSettings();
  settings.overrides = { ...settings.overrides, ai: { provider: 'ollama', ...ai } };
  await s.storage.settings.set(settings);
  await s.storage.settings.setSecrets({ apiKeys: { anthropic: 'k', openai: 'k' } });
  await s.platform.permissions.request({
    origins: [
      'http://localhost:11434/*',
      'https://api.anthropic.com/*',
      'https://api.openai.com/*',
    ],
  });
  s.net.on(OLLAMA_CHAT, (req) => {
    const body = JSON.parse(String(req.body)) as OllamaBody;
    return body.stream
      ? {
          chunks: [
            '{"message":{"content":"Use "}}\n{"mess',
            'age":{"content":"jemalloc [2]."}}\n',
            '{"model":"m","done":true,"message":{"content":""},"prompt_eval_count":90,"prompt_eval_cached_count":80,"eval_count":4}\n',
          ],
        }
      : { body: { model: 'm', message: { content: '{"summary":"S","points":[{"text":"P"}]}' } } };
  });
  const memory = createExchangeMemory(() => s.clock.now());
  const summarizer = createSummarizer(s, { onExchange: memory.remember });
  const loadSource = vi.fn(async () => source);
  const chat = createChatService(s, { memory, loadSource, cachedSummary: summarizer.cached });
  const bodies = () => s.net.calls.map((c) => JSON.parse(String(c.body)) as OllamaBody);
  return { s, chat, summarizer, loadSource, bodies };
}

const target = { conversationId: 'c1', targetKind: 'thread', targetId: '500' } as const;
const ask = (text: string): ChatTurn[] => [{ role: 'user', text }];

describe('chat context', () => {
  it("continues the summary's own messages on the same model", async () => {
    const { chat, summarizer, bodies, loadSource } = await setup({});
    await summarizer.summarize({
      targetKind: 'thread',
      targetId: '500',
      kind: 'tldr',
      thread: makeThread(3),
    });
    const reply = await chat.ask({ ...target, turns: ask('Which one?') });

    const [summary, first] = bodies();
    expect(first!.messages.slice(0, 2)).toEqual(summary!.messages);
    expect(first!.messages[2]).toEqual({
      role: 'assistant',
      content: '{"summary":"S","points":[{"text":"P"}]}',
    });
    // A different context size would make Ollama reload the model and forget the text.
    expect(first!.options.num_ctx).toBe(summary!.options.num_ctx);
    expect(loadSource).not.toHaveBeenCalled();
    expect(reply).toMatchObject({ text: 'Use jemalloc [2].', tokensIn: 90, tokensCached: 80 });
  });

  it('only ever adds to the end of the previous request', async () => {
    const { chat, bodies } = await setup({});
    await chat.ask({ ...target, turns: ask('One?') });
    await chat.ask({
      ...target,
      turns: [...ask('One?'), { role: 'assistant', text: 'Yes.' }, ...ask('Two?')],
    });
    const [first, second] = bodies();
    expect(second!.messages.slice(0, 2)).toEqual(first!.messages);
    expect(second!.messages.slice(2)).toEqual([
      { role: 'assistant', content: 'Yes.' },
      { role: 'user', content: 'Two?' },
    ]);
  });

  it('reads the text fresh for a separate chat model, with the saved summary beside it', async () => {
    const { chat, summarizer, bodies, loadSource } = await setup({
      chatProvider: 'ollama',
      chatModels: { ollama: 'big' },
    });
    await summarizer.summarize({
      targetKind: 'thread',
      targetId: '500',
      kind: 'tldr',
      thread: makeThread(3),
    });
    await chat.ask({ ...target, turns: ask('Which one?') });
    const body = bodies()[1]!;
    expect(body.model).toBe('big');
    expect(loadSource).toHaveBeenCalledOnce();
    expect(body.messages).toHaveLength(2);
    expect(body.messages[1]!.content).toContain('Post: I need one for a long-lived server.');
    expect(body.messages[1]!.content).toContain('already seen this summary');
  });

  it('keeps the same text for the whole conversation', async () => {
    const { chat, loadSource } = await setup({});
    await chat.prepare(target);
    await chat.ask({ ...target, turns: ask('One?') });
    await chat.ask({ ...target, turns: ask('Two?') });
    expect(loadSource).toHaveBeenCalledOnce();
  });

  it('says how much of a long thread or article the model gets', async () => {
    const thread = await setup({}, { thread: makeThread(400, 'word '.repeat(60)) });
    const { coverage } = await thread.chat.prepare(target);
    expect(coverage!.included).toBeLessThan(400);
    expect(coverage!.total).toBe(400);
    await thread.chat.ask({ ...target, turns: ask('Who?') });
    expect(thread.bodies()[0]!.messages[1]!.content).toContain(
      `only ${coverage!.included} of 400 comments`,
    );

    const article = await setup({}, { article: makeArticle('Some words here.\n\n'.repeat(6000)) });
    const info = await article.chat.prepare({ ...target, targetKind: 'article' });
    expect(info.coverage!.total).toBe(18_000);
    expect(info.coverage!.included).toBeLessThan(18_000);

    const short = await setup({});
    expect((await short.chat.prepare(target)).coverage).toBeUndefined();
  });

  it('drops old exchanges in batches when a conversation outgrows the context', async () => {
    const { chat, bodies } = await setup({});
    const turns: ChatTurn[] = [];
    for (let i = 0; i < 40; i++) {
      turns.push(
        { role: 'user', text: `Q${i}?` },
        { role: 'assistant', text: 'word '.repeat(200) },
      );
    }
    await chat.ask({ ...target, turns: [...turns, ...ask('Last?')] });
    const { messages, options } = bodies()[0]!;
    const chars = messages.reduce((n, m) => n + m.content.length, 0);
    expect(chars / 4).toBeLessThan(options.num_ctx - 1024);
    expect(messages[0]!.role).toBe('system');
    expect(messages[1]!.content).toContain('Fast allocators matter.');
    expect(messages.at(-1)!.content).toBe('Last?');
  });

  it('leaves out questions that never got an answer', async () => {
    const { chat, bodies } = await setup({});
    await chat.ask({ ...target, turns: [...ask('Stopped?'), ...ask('Again?')] });
    expect(bodies()[0]!.messages).toHaveLength(2);
    expect(bodies()[0]!.messages[1]!.content).not.toContain('Stopped?');
  });

  it('reports a missing provider and missing access without calling anything', async () => {
    const off = await setup({ provider: 'off' });
    await expect(off.chat.prepare(target)).rejects.toMatchObject({ code: 'disabled' });
    const blocked = await setup({ chatProvider: 'google' });
    await expect(blocked.chat.ask({ ...target, turns: ask('Hi') })).rejects.toMatchObject({
      code: 'missing-permission',
    });
    expect(blocked.s.net.calls).toHaveLength(0);
  });
});

describe('streaming', () => {
  it('reads Anthropic events and marks the prompt for caching', async () => {
    const { s, chat } = await setup({ provider: 'anthropic' });
    const event = (data: object) => `event: x\ndata: ${JSON.stringify(data)}\n\n`;
    s.net.on(ANTHROPIC_API_URL, {
      chunks: [
        event({
          type: 'message_start',
          message: { model: 'claude', usage: { input_tokens: 5, cache_read_input_tokens: 900 } },
        }),
        event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } }),
        event({ type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } }),
        event({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn' },
          usage: { output_tokens: 2 },
        }),
      ],
    });
    const seen: string[] = [];
    const reply = await chat.ask({ ...target, turns: ask('Hi?'), onText: (t) => seen.push(t) });
    expect(seen).toEqual(['Hel', 'Hello']);
    expect(reply).toMatchObject({ text: 'Hello', tokensIn: 905, tokensCached: 900, tokensOut: 2 });
    expect(JSON.parse(String(s.net.calls[0]!.body))).toMatchObject({
      stream: true,
      cache_control: { type: 'ephemeral' },
    });
  });

  it('reads OpenAI-style events and hides thinking', async () => {
    const { s, chat } = await setup({ provider: 'openai' });
    const delta = (content: string) =>
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    s.net.on(`${OPENAI_BASE_URL}/chat/completions`, {
      chunks: [
        delta('<think>hm'),
        delta('m</think>'),
        delta('Yes.'),
        'data: {"choices":[],"usage":{"prompt_tokens":50,"prompt_tokens_details":{"cached_tokens":40}}}\n\ndata: [DONE]\n\n',
      ],
    });
    const seen: string[] = [];
    const reply = await chat.ask({ ...target, turns: ask('Hi?'), onText: (t) => seen.push(t) });
    expect(seen).toEqual(['', '', 'Yes.']);
    expect(reply).toMatchObject({ text: 'Yes.', tokensIn: 50, tokensCached: 40 });
  });

  it("keeps Chrome's session for the next question and drops it for another conversation", async () => {
    const create = vi.fn(async () => ({
      prompt: async () => 'A',
      async *promptStreaming() {
        yield 'A';
        yield '1';
      },
      destroy: vi.fn(),
    }));
    const provider = createChromePromptProvider(
      () =>
        ({
          LanguageModel: { availability: async () => 'available', create },
        }) as unknown as ChromeAiGlobalLike,
    );
    const ctx = {} as Parameters<typeof provider.generate>[1];
    const base = { systemPrompt: 's', userPrompt: 'text', model: '', onText: () => undefined };
    await provider.generate(base, ctx);
    await provider.generate(
      {
        ...base,
        followUps: [
          { role: 'assistant', content: 'A1' },
          { role: 'user', content: 'next' },
        ],
      },
      ctx,
    );
    expect(create).toHaveBeenCalledTimes(1);
    await provider.generate({ ...base, userPrompt: 'other' }, ctx);
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('serveChatPorts', () => {
  function connect(ask: Parameters<typeof serveChatPorts>[1]) {
    let onConnect!: (port: chrome.runtime.Port) => void;
    serveChatPorts({ addListener: (cb: typeof onConnect) => (onConnect = cb) } as never, ask);
    const events: ChatPortEvent[] = [];
    let onMessage!: (m: unknown) => void;
    let onDisconnect!: () => void;
    onConnect({
      name: CHAT_PORT,
      postMessage: (e: ChatPortEvent) => events.push(e),
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
      onDisconnect: { addListener: (cb: typeof onDisconnect) => (onDisconnect = cb) },
    } as unknown as chrome.runtime.Port);
    return {
      events,
      send: () => onMessage({ ...target, turns: ask_('Q') }),
      close: () => onDisconnect(),
    };
  }
  const ask_ = ask;

  it('streams text, then the result', async () => {
    const { chat } = await setup({});
    const port = connect(async () => chat);
    port.send();
    await vi.waitFor(() => expect(port.events.at(-1)?.type).toBe('done'));
    expect(port.events[0]).toEqual({ type: 'text', text: 'Use ' });
  });

  it('passes the error code on', async () => {
    const { chat } = await setup({ provider: 'off' });
    const port = connect(async () => chat);
    port.send();
    await vi.waitFor(() => expect(port.events).toHaveLength(1));
    expect(port.events[0]).toMatchObject({ type: 'error', code: 'disabled' });
  });

  it('stops the model when the page closes the port, and says nothing more', async () => {
    let signal: AbortSignal | undefined;
    const port = connect(async () => ({
      prepare: vi.fn(),
      ask: (req) => {
        signal = req.signal;
        return new Promise((_, reject) =>
          req.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
        );
      },
    }));
    port.send();
    await vi.waitFor(() => expect(signal).toBeDefined());
    port.close();
    expect(signal!.aborted).toBe(true);
    await Promise.resolve();
    expect(port.events).toEqual([]);
  });
});
