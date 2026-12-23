import {
  SummarizeError,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummaryProvider,
} from './types';

export interface ChromeSummarizerSession {
  summarize(input: string, options?: { context?: string; signal?: AbortSignal }): Promise<string>;
  destroy?(): void;
}

export interface ChromeSummarizerCreateOptions {
  type?: 'tl;dr' | 'key-points' | 'teaser' | 'headline';
  format?: 'markdown' | 'plain-text';
  length?: 'short' | 'medium' | 'long';
  sharedContext?: string;
  signal?: AbortSignal;
}

export interface ChromeBuiltinSummarizerApi {
  availability?(options?: ChromeSummarizerCreateOptions): Promise<string>;
  capabilities?(): Promise<{ available?: string }>;
  create(options?: ChromeSummarizerCreateOptions): Promise<ChromeSummarizerSession>;
}

/** Chrome's Prompt API (Gemini Nano), available to extensions from Chrome 138. */
export interface ChromeLanguageModelApi {
  availability(): Promise<string>;
  create(options?: {
    initialPrompts?: Array<{ role: 'system'; content: string }>;
    signal?: AbortSignal;
  }): Promise<{
    prompt(input: string, options?: { signal?: AbortSignal }): Promise<string>;
    destroy?(): void;
  }>;
}

export interface ChromeAiGlobalLike {
  LanguageModel?: ChromeLanguageModelApi;
  Summarizer?: ChromeBuiltinSummarizerApi;
  ai?: {
    summarizer?: ChromeBuiltinSummarizerApi;
  };
}

function getSummarizerApi(root: ChromeAiGlobalLike): ChromeBuiltinSummarizerApi | undefined {
  if (root.Summarizer && typeof root.Summarizer.create === 'function') {
    return root.Summarizer;
  }
  if (root.ai?.summarizer && typeof root.ai.summarizer.create === 'function') {
    return root.ai.summarizer;
  }
  return undefined;
}

async function checkApiAvailability(api: ChromeBuiltinSummarizerApi): Promise<boolean> {
  try {
    if (typeof api.availability === 'function') {
      const state = await api.availability({ type: 'key-points', format: 'plain-text' });
      return (
        state === 'available' ||
        state === 'readily' ||
        state === 'downloadable' ||
        state === 'downloading'
      );
    }
    if (typeof api.capabilities === 'function') {
      const caps = await api.capabilities();
      return caps?.available === 'readily' || caps?.available === 'after-download';
    }
    return true;
  } catch {
    return false;
  }
}

export function createChromeAiProvider(
  getGlobal: () => ChromeAiGlobalLike = () => globalThis as unknown as ChromeAiGlobalLike,
): SummaryProvider {
  return {
    id: 'chrome-builtin',
    defaultModel: 'chrome-summarizer',
    requiresApiKey: false,

    async isAvailable(_ctx: ProviderContext): Promise<boolean> {
      const api = getSummarizerApi(getGlobal());
      if (!api) return false;
      return checkApiAvailability(api);
    },

    async generate(
      req: ProviderGenerateRequest,
      _ctx: ProviderContext,
    ): Promise<ProviderGenerateResult> {
      const api = getSummarizerApi(getGlobal());
      if (!api || !(await checkApiAvailability(api))) {
        throw new SummarizeError(
          'provider-unavailable',
          'Chrome built-in Summarizer API is not available in this browser.',
          { provider: 'chrome-builtin' },
        );
      }

      if (req.signal?.aborted) {
        throw new SummarizeError('network', 'Summarization aborted.', {
          provider: 'chrome-builtin',
        });
      }

      let session: ChromeSummarizerSession | undefined;
      try {
        session = await api.create({
          type: 'key-points',
          format: 'plain-text',
          length: req.length ?? 'medium',
          sharedContext: req.systemPrompt,
          signal: req.signal,
        });
        const text = await session.summarize(req.userPrompt, {
          context: req.systemPrompt,
          signal: req.signal,
        });
        req.onProgress?.(text);
        return {
          text,
          model: req.model || 'chrome-summarizer',
        };
      } catch (cause) {
        if (cause instanceof SummarizeError) throw cause;
        throw new SummarizeError(
          'provider-error',
          'Chrome built-in Summarizer failed to generate a summary.',
          { provider: 'chrome-builtin', cause },
        );
      } finally {
        session?.destroy?.();
      }
    },
  };
}

export function createChromePromptProvider(
  getGlobal: () => ChromeAiGlobalLike = () => globalThis as unknown as ChromeAiGlobalLike,
): SummaryProvider {
  const isAvailable = async () => {
    try {
      const state = await getGlobal().LanguageModel?.availability();
      return state !== undefined && state !== 'unavailable';
    } catch {
      return false;
    }
  };
  return {
    id: 'chrome-builtin',
    defaultModel: 'chrome-prompt',
    requiresApiKey: false,
    isAvailable,

    async generate(req) {
      const api = getGlobal().LanguageModel;
      if (!api || !(await isAvailable())) {
        throw new SummarizeError(
          'provider-unavailable',
          "Chrome's built-in model cannot do this on this computer. Pick another provider in AI settings.",
          { provider: 'chrome-builtin' },
        );
      }
      let session: Awaited<ReturnType<ChromeLanguageModelApi['create']>> | undefined;
      try {
        session = await api.create({
          initialPrompts: [{ role: 'system', content: req.systemPrompt }],
          signal: req.signal,
        });
        const text = await session.prompt(req.userPrompt, { signal: req.signal });
        return { text, model: req.model };
      } catch (cause) {
        throw new SummarizeError('provider-error', "Chrome's built-in model failed to answer.", {
          provider: 'chrome-builtin',
          cause,
        });
      } finally {
        session?.destroy?.();
      }
    },
  };
}
