import { NetError } from '@core/adapters';
import type { AiProviderId } from '@core/types';
import { hasProviderPermission } from '../permissions';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  SummarizeError,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummaryProvider,
} from './types';

export const OPENAI_DEFAULT_MODEL = 'gpt-6-luna';
export const OPENROUTER_DEFAULT_MODEL = 'anthropic/claude-haiku-5.5';
export const GOOGLE_DEFAULT_MODEL = 'gemini-3.8-flash';
export const OPENAI_BASE_URL = 'https://api.openai.com/v1';
export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const GOOGLE_OPENAI_COMPAT_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/openai';

export interface OpenAiCompatConfig {
  id: Exclude<AiProviderId, 'chrome-builtin' | 'anthropic' | 'ollama'>;
  baseUrl: string;
  defaultModel: string;
  extraHeaders?: Record<string, string>;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

function normalizeCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

function parseRetryAfter(headerValue: string | undefined): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number.parseFloat(headerValue);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function extractMessageText(
  content: string | Array<{ type?: string; text?: string }> | undefined,
): string {
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((p) => typeof p.text === 'string')
      .map((p) => p.text as string)
      .join('\n')
      .trim();
  }
  return '';
}

export function createOpenAiCompatProvider(config: OpenAiCompatConfig): SummaryProvider {
  return {
    id: config.id,
    defaultModel: config.defaultModel,
    requiresApiKey: true,

    async isAvailable(ctx: ProviderContext): Promise<boolean> {
      const secrets = await ctx.services.storage.settings.getSecrets();
      const key = secrets.apiKeys[config.id]?.trim();
      if (!key) return false;
      return hasProviderPermission(ctx.services.platform, config.id, {
        customBaseUrl: ctx.baseUrl,
      });
    },

    async generate(
      req: ProviderGenerateRequest,
      ctx: ProviderContext,
    ): Promise<ProviderGenerateResult> {
      const secrets = await ctx.services.storage.settings.getSecrets();
      const apiKey = secrets.apiKeys[config.id]?.trim();
      if (!apiKey) {
        throw new SummarizeError(
          'missing-api-key',
          `API key for ${config.id} is not configured in local storage.`,
          { provider: config.id },
        );
      }

      const model = req.model || config.defaultModel;
      const url = normalizeCompletionsUrl(ctx.baseUrl || config.baseUrl);
      const payload: Record<string, unknown> = {
        model,
        // OpenAI's current models reject `max_tokens`; the compatible APIs expect it.
        [config.id === 'openai' ? 'max_completion_tokens' : 'max_tokens']:
          req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
        messages: [
          { role: 'system', content: req.systemPrompt },
          { role: 'user', content: req.userPrompt },
        ],
      };
      if (req.expectJson) {
        payload.response_format = { type: 'json_object' };
      }

      let res;
      try {
        res = await ctx.services.net.fetch({
          url,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
            ...config.extraHeaders,
          },
          body: JSON.stringify(payload),
          signal: req.signal,
          timeoutMs: 60_000,
        });
      } catch (cause) {
        if (cause instanceof NetError) {
          throw new SummarizeError('network', `${config.id} request failed: ${cause.info.kind}`, {
            provider: config.id,
            status: cause.info.status,
            retryAfterSeconds: cause.info.retryAfter,
            cause,
          });
        }
        throw new SummarizeError('network', `${config.id} network request failed.`, {
          provider: config.id,
          cause,
        });
      }

      if (!res.ok) {
        if (res.status === 429) {
          throw new SummarizeError('rate-limited', `${config.id} rate limit exceeded.`, {
            provider: config.id,
            status: res.status,
            retryAfterSeconds: parseRetryAfter(res.headers['retry-after']),
          });
        }
        if (res.status === 401 || res.status === 403) {
          throw new SummarizeError(
            'provider-error',
            `${config.id} authentication failed (HTTP ${res.status}).`,
            { provider: config.id, status: res.status },
          );
        }
        throw new SummarizeError(
          'provider-error',
          `${config.id} API returned HTTP ${res.status}.`,
          { provider: config.id, status: res.status },
        );
      }

      let data: ChatCompletionResponse;
      try {
        data = await res.json<ChatCompletionResponse>();
      } catch (cause) {
        throw new SummarizeError('parse-error', `${config.id} returned invalid JSON.`, {
          provider: config.id,
          cause,
        });
      }

      const text = extractMessageText(data.choices?.[0]?.message?.content);
      if (!text) {
        throw new SummarizeError(
          'parse-error',
          `${config.id} response contained no text content.`,
          {
            provider: config.id,
          },
        );
      }

      req.onProgress?.(text);

      return {
        text,
        model: data.model || model,
        tokensIn: data.usage?.prompt_tokens,
        tokensOut: data.usage?.completion_tokens,
      };
    },
  };
}

export function createOpenAiProvider(): SummaryProvider {
  return createOpenAiCompatProvider({
    id: 'openai',
    baseUrl: OPENAI_BASE_URL,
    defaultModel: OPENAI_DEFAULT_MODEL,
  });
}

export function createOpenRouterProvider(): SummaryProvider {
  return createOpenAiCompatProvider({
    id: 'openrouter',
    baseUrl: OPENROUTER_BASE_URL,
    defaultModel: OPENROUTER_DEFAULT_MODEL,
    extraHeaders: {
      'x-title': 'Newswire',
    },
  });
}

export function createGoogleProvider(): SummaryProvider {
  return createOpenAiCompatProvider({
    id: 'google',
    baseUrl: GOOGLE_OPENAI_COMPAT_BASE_URL,
    defaultModel: GOOGLE_DEFAULT_MODEL,
  });
}
