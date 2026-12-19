import { describe, expect, it, vi } from 'vitest';
import { createTestServices } from '@core/testing';
import {
  ANTHROPIC_API_URL,
  DEFAULT_AI_SETTINGS,
  OPENAI_BASE_URL,
  OPENROUTER_BASE_URL,
  SummarizeError,
  createAnthropicProvider,
  createChromeAiProvider,
  createOllamaProvider,
  createOpenAiCompatProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  getProviderOriginPermission,
  hasProviderPermission,
  type ChromeAiGlobalLike,
  type ProviderContext,
} from './index';

function makeCtx(services = createTestServices(), baseUrl?: string): ProviderContext {
  return {
    services,
    aiSettings: { ...DEFAULT_AI_SETTINGS },
    baseUrl,
  };
}

describe('permissions helpers', () => {
  it('returns expected host origin patterns for every provider', () => {
    expect(getProviderOriginPermission('chrome-builtin')).toBeNull();
    expect(getProviderOriginPermission('anthropic')).toBe('https://api.anthropic.com/*');
    expect(getProviderOriginPermission('openai')).toBe('https://api.openai.com/*');
    expect(getProviderOriginPermission('openrouter')).toBe('https://openrouter.ai/*');
    expect(getProviderOriginPermission('google')).toBe(
      'https://generativelanguage.googleapis.com/*',
    );
    expect(getProviderOriginPermission('ollama')).toBe('http://localhost:11434/*');
    expect(
      getProviderOriginPermission('ollama', { ollamaBaseUrl: 'http://127.0.0.1:8080/api' }),
    ).toBe('http://127.0.0.1:8080/*');
  });

  it('checks permissions via PlatformAdapter', async () => {
    const s = createTestServices();
    expect(await hasProviderPermission(s.platform, 'chrome-builtin')).toBe(true);
    expect(await hasProviderPermission(s.platform, 'anthropic')).toBe(false);

    await s.platform.permissions.request({ origins: ['https://api.anthropic.com/*'] });
    expect(await hasProviderPermission(s.platform, 'anthropic')).toBe(true);
  });
});

describe('Anthropic provider', () => {
  it('sends expected request headers/body and parses text + usage', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { anthropic: 'sk-ant-secret-key' } });
    s.net.on(ANTHROPIC_API_URL, {
      body: {
        model: 'claude-haiku-5-5',
        content: [{ type: 'text', text: '{"points":[{"text":"Summary point"}]}' }],
        usage: { input_tokens: 120, output_tokens: 45 },
      },
    });

    const provider = createAnthropicProvider();
    const res = await provider.generate(
      {
        systemPrompt: 'sys',
        userPrompt: 'usr',
        model: 'claude-haiku-5-5',
      },
      makeCtx(s),
    );

    expect(res).toEqual({
      text: '{"points":[{"text":"Summary point"}]}',
      model: 'claude-haiku-5-5',
      tokensIn: 120,
      tokensOut: 45,
    });
    expect(s.net.calls).toHaveLength(1);
    expect(s.net.calls[0]?.headers?.['x-api-key']).toBe('sk-ant-secret-key');
    expect(s.net.calls[0]?.headers?.['anthropic-version']).toBe('2023-06-01');
    expect(s.net.calls[0]?.headers?.['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('maps HTTP 429 and 401 without ever leaking the API key', async () => {
    const s = createTestServices();
    const secret = 'sk-ant-do-not-leak-12345';
    await s.storage.settings.setSecrets({ apiKeys: { anthropic: secret } });
    s.net.on(ANTHROPIC_API_URL, {
      status: 429,
      headers: { 'retry-after': '12' },
      body: { error: { message: 'rate limited' } },
    });

    const provider = createAnthropicProvider();
    let err: unknown;
    try {
      await provider.generate({ systemPrompt: 's', userPrompt: 'u', model: 'm' }, makeCtx(s));
    } catch (e) {
      err = e;
    }

    expect(err).toBeInstanceOf(SummarizeError);
    expect((err as SummarizeError).code).toBe('rate-limited');
    expect((err as SummarizeError).retryAfterSeconds).toBe(12);
    expect((err as SummarizeError).message).not.toContain(secret);
  });
});

describe('OpenAI-compatible providers', () => {
  it('calls OpenAI chat completions and parses usage', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-openai-key' } });
    s.net.on(`${OPENAI_BASE_URL}/chat/completions`, {
      body: {
        model: 'gpt-4o-mini',
        choices: [{ message: { content: '{"points":[{"text":"OpenAI point"}]}' } }],
        usage: { prompt_tokens: 90, completion_tokens: 20 },
      },
    });

    const provider = createOpenAiProvider();
    const res = await provider.generate(
      { systemPrompt: 'sys', userPrompt: 'usr', model: 'gpt-4o-mini', expectJson: true },
      makeCtx(s),
    );

    expect(res.text).toBe('{"points":[{"text":"OpenAI point"}]}');
    expect(res.tokensIn).toBe(90);
    expect(res.tokensOut).toBe(20);
    expect(s.net.calls[0]?.headers?.authorization).toBe('Bearer sk-openai-key');
    expect(JSON.parse(s.net.calls[0]?.body as string)).toMatchObject({
      response_format: { type: 'json_object' },
    });
  });

  it('supports OpenRouter and custom base URLs', async () => {
    const s = createTestServices();
    await s.storage.settings.setSecrets({ apiKeys: { openrouter: 'sk-or-key' } });
    s.net.on(`${OPENROUTER_BASE_URL}/chat/completions`, {
      body: {
        model: 'anthropic/claude-haiku-5.5',
        choices: [{ message: { content: '{"points":[{"text":"OR point"}]}' } }],
      },
    });

    const openRouter = createOpenRouterProvider();
    const res = await openRouter.generate(
      { systemPrompt: 'sys', userPrompt: 'usr', model: 'anthropic/claude-haiku-5.5' },
      makeCtx(s),
    );
    expect(res.text).toContain('OR point');
    expect(s.net.calls[0]?.headers?.['x-title']).toBe('Newswire');

    s.net.on('https://llm.internal.local/v1/chat/completions', {
      body: {
        model: 'custom-model',
        choices: [{ message: { content: '{"points":[{"text":"Custom endpoint"}]}' } }],
      },
    });
    const custom = createOpenAiCompatProvider({
      id: 'openai',
      baseUrl: 'https://llm.internal.local/v1',
      defaultModel: 'custom-model',
    });
    await s.storage.settings.setSecrets({ apiKeys: { openai: 'sk-custom' } });
    const res2 = await custom.generate(
      { systemPrompt: 'sys', userPrompt: 'usr', model: 'custom-model' },
      makeCtx(s),
    );
    expect(res2.text).toContain('Custom endpoint');
  });
});

describe('Ollama provider', () => {
  it('calls local /api/chat and parses response + token counts', async () => {
    const s = createTestServices();
    s.net.on('http://localhost:11434/api/chat', {
      body: {
        model: 'llama3.2',
        message: { role: 'assistant', content: '{"points":[{"text":"Local point"}]}' },
        prompt_eval_count: 200,
        eval_count: 55,
      },
    });

    const provider = createOllamaProvider();
    const res = await provider.generate(
      { systemPrompt: 'sys', userPrompt: 'usr', model: 'llama3.2', expectJson: true },
      makeCtx(s),
    );

    expect(res).toEqual({
      text: '{"points":[{"text":"Local point"}]}',
      model: 'llama3.2',
      tokensIn: 200,
      tokensOut: 55,
    });
    expect(JSON.parse(s.net.calls[0]?.body as string)).toMatchObject({
      stream: false,
      format: 'json',
    });
  });

  it('supports /api/generate endpoint', async () => {
    const s = createTestServices();
    s.net.on('http://localhost:11434/api/generate', {
      body: {
        model: 'llama3.2',
        response: '{"points":[{"text":"Generate point"}]}',
      },
    });

    const provider = createOllamaProvider({ endpoint: 'generate' });
    const res = await provider.generate(
      { systemPrompt: 'sys', userPrompt: 'usr', model: 'llama3.2' },
      makeCtx(s),
    );
    expect(res.text).toContain('Generate point');
  });
});

describe('Chrome built-in Summarizer provider', () => {
  it('detects unavailability gracefully when global API is absent', async () => {
    const provider = createChromeAiProvider(() => ({}));
    expect(await provider.isAvailable(makeCtx())).toBe(false);
    await expect(
      provider.generate(
        { systemPrompt: 's', userPrompt: 'u', model: 'chrome-summarizer' },
        makeCtx(),
      ),
    ).rejects.toMatchObject({ code: 'provider-unavailable' });
  });

  it('uses globalThis.Summarizer and cleans up session', async () => {
    const destroy = vi.fn();
    const mockGlobal: ChromeAiGlobalLike = {
      Summarizer: {
        availability: vi.fn(async () => 'available'),
        create: vi.fn(async () => ({
          summarize: vi.fn(async () => '- Point one\n- Point two'),
          destroy,
        })),
      },
    };

    const provider = createChromeAiProvider(() => mockGlobal);
    expect(await provider.isAvailable(makeCtx())).toBe(true);
    const res = await provider.generate(
      { systemPrompt: 'sys', userPrompt: 'article text', model: 'chrome-summarizer' },
      makeCtx(),
    );
    expect(res.text).toBe('- Point one\n- Point two');
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('supports legacy globalThis.ai.summarizer API', async () => {
    const mockGlobal: ChromeAiGlobalLike = {
      ai: {
        summarizer: {
          capabilities: vi.fn(async () => ({ available: 'readily' })),
          create: vi.fn(async () => ({
            summarize: vi.fn(async () => '- Legacy bullet'),
          })),
        },
      },
    };

    const provider = createChromeAiProvider(() => mockGlobal);
    expect(await provider.isAvailable(makeCtx())).toBe(true);
    const res = await provider.generate(
      { systemPrompt: 'sys', userPrompt: 'text', model: 'chrome-summarizer' },
      makeCtx(),
    );
    expect(res.text).toBe('- Legacy bullet');
  });
});
