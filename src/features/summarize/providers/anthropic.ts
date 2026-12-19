import { NetError } from '@core/adapters';
import { hasProviderPermission } from '../permissions';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  SummarizeError,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummaryProvider,
} from './types';

export const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
export const ANTHROPIC_DEFAULT_MODEL = 'claude-haiku-5-5';
const ANTHROPIC_API_VERSION = '2023-06-01';

interface AnthropicResponse {
  model?: string;
  stop_reason?: string;
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { type?: string; message?: string };
}

function parseRetryAfter(headerValue: string | undefined): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number.parseFloat(headerValue);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

export function createAnthropicProvider(opts?: { apiUrl?: string }): SummaryProvider {
  const apiUrl = opts?.apiUrl ?? ANTHROPIC_API_URL;

  return {
    id: 'anthropic',
    defaultModel: ANTHROPIC_DEFAULT_MODEL,
    requiresApiKey: true,

    async isAvailable(ctx: ProviderContext): Promise<boolean> {
      const secrets = await ctx.services.storage.settings.getSecrets();
      const key = secrets.apiKeys.anthropic?.trim();
      if (!key) return false;
      return hasProviderPermission(ctx.services.platform, 'anthropic', {
        customBaseUrl: opts?.apiUrl,
      });
    },

    async generate(
      req: ProviderGenerateRequest,
      ctx: ProviderContext,
    ): Promise<ProviderGenerateResult> {
      const secrets = await ctx.services.storage.settings.getSecrets();
      const apiKey = secrets.apiKeys.anthropic?.trim();
      if (!apiKey) {
        throw new SummarizeError(
          'missing-api-key',
          'Anthropic API key is not configured in local storage.',
          { provider: 'anthropic' },
        );
      }

      const model = req.model || ANTHROPIC_DEFAULT_MODEL;
      let res;
      try {
        res = await ctx.services.net.fetch({
          url: apiUrl,
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_API_VERSION,
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model,
            max_tokens: req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
            system: req.systemPrompt,
            messages: [{ role: 'user', content: req.userPrompt }],
          }),
          signal: req.signal,
          timeoutMs: 60_000,
        });
      } catch (cause) {
        if (cause instanceof NetError) {
          throw new SummarizeError('network', `Anthropic request failed: ${cause.info.kind}`, {
            provider: 'anthropic',
            status: cause.info.status,
            retryAfterSeconds: cause.info.retryAfter,
            cause,
          });
        }
        throw new SummarizeError('network', 'Anthropic network request failed.', {
          provider: 'anthropic',
          cause,
        });
      }

      if (!res.ok) {
        if (res.status === 429) {
          throw new SummarizeError('rate-limited', 'Anthropic rate limit exceeded.', {
            provider: 'anthropic',
            status: res.status,
            retryAfterSeconds: parseRetryAfter(res.headers['retry-after']),
          });
        }
        if (res.status === 401 || res.status === 403) {
          throw new SummarizeError(
            'provider-error',
            `Anthropic authentication failed (HTTP ${res.status}).`,
            { provider: 'anthropic', status: res.status },
          );
        }
        throw new SummarizeError('provider-error', `Anthropic API returned HTTP ${res.status}.`, {
          provider: 'anthropic',
          status: res.status,
        });
      }

      let data: AnthropicResponse;
      try {
        data = await res.json<AnthropicResponse>();
      } catch (cause) {
        throw new SummarizeError('parse-error', 'Anthropic returned invalid JSON.', {
          provider: 'anthropic',
          cause,
        });
      }

      if (data.stop_reason === 'refusal') {
        throw new SummarizeError('provider-error', 'Claude declined to summarise this text.', {
          provider: 'anthropic',
        });
      }

      const text = (data.content ?? [])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text as string)
        .join('\n')
        .trim();

      if (!text) {
        throw new SummarizeError('parse-error', 'Anthropic response contained no text content.', {
          provider: 'anthropic',
        });
      }

      req.onProgress?.(text);

      return {
        text,
        model: data.model || model,
        tokensIn: data.usage?.input_tokens,
        tokensOut: data.usage?.output_tokens,
      };
    },
  };
}
