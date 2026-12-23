import { NetError } from '@core/adapters';
import { hasProviderPermission } from '../permissions';
import { streamSse } from './stream';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  SummarizeError,
  toMessages,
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
  usage?: AnthropicUsage;
  error?: { type?: string; message?: string };
}

interface AnthropicUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

interface AnthropicStreamEvent {
  type?: string;
  message?: AnthropicResponse;
  delta?: { type?: string; text?: string; stop_reason?: string };
  usage?: AnthropicUsage;
}

async function readStream(
  events: AsyncIterable<AnthropicStreamEvent>,
  onText: (text: string) => void,
): Promise<AnthropicResponse> {
  let text = '';
  let out: AnthropicResponse = {};
  for await (const event of events) {
    if (event.type === 'message_start') out = { ...event.message };
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
      text += event.delta.text ?? '';
      onText(text);
    }
    if (event.type === 'message_delta') {
      out.stop_reason = event.delta?.stop_reason ?? out.stop_reason;
      out.usage = { ...out.usage, ...event.usage };
    }
    if (event.type === 'error') {
      throw new SummarizeError('provider-error', 'Anthropic stopped before finishing.', {
        provider: 'anthropic',
      });
    }
  }
  return { ...out, content: [{ type: 'text', text }] };
}

/** `input_tokens` leaves out whatever was read from or written to the prompt cache. */
function totalInputTokens(usage: AnthropicUsage | undefined): number | undefined {
  if (usage?.input_tokens === undefined) return undefined;
  return (
    usage.input_tokens +
    (usage.cache_read_input_tokens ?? 0) +
    (usage.cache_creation_input_tokens ?? 0)
  );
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
            messages: toMessages(req),
            ...(req.keepPrompt ? { cache_control: { type: 'ephemeral' } } : {}),
            ...(req.onText ? { stream: true } : {}),
          }),
          signal: req.signal,
          timeoutMs: req.onText ? 300_000 : 60_000,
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
        data = req.onText
          ? await readStream(streamSse<AnthropicStreamEvent>(res), req.onText)
          : await res.json<AnthropicResponse>();
      } catch (cause) {
        if (cause instanceof SummarizeError) throw cause;
        if (cause instanceof NetError) {
          throw new SummarizeError('network', 'The connection to Anthropic was lost.', {
            provider: 'anthropic',
            cause,
          });
        }
        throw new SummarizeError('parse-error', 'Anthropic returned invalid JSON.', {
          provider: 'anthropic',
          cause,
        });
      }

      if (data.stop_reason === 'refusal') {
        throw new SummarizeError('provider-error', 'Claude declined to answer for this text.', {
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
        tokensIn: totalInputTokens(data.usage),
        tokensOut: data.usage?.output_tokens,
        tokensCached: data.usage?.cache_read_input_tokens,
      };
    },
  };
}
