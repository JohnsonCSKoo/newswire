import { NetError } from '@core/adapters';
import { estimateTokens } from '../chunk';
import { DEFAULT_OLLAMA_BASE_URL, hasProviderPermission } from '../permissions';
import { streamJsonLines, withoutThinking } from './stream';
import {
  SummarizeError,
  toMessages,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummaryProvider,
} from './types';

export const OLLAMA_DEFAULT_MODEL = 'llama3.2';
const OLLAMA_MIN_CTX = 8192;
const OLLAMA_MAX_CTX = 16384;
const OLLAMA_CTX_STEP = 4096;
/** Room for the reply and for the questions that may follow it. */
const OLLAMA_OUTPUT_RESERVE = 4096;

interface OllamaResponse {
  model?: string;
  done_reason?: string;
  message?: { role?: string; content?: string };
  response?: string;
  prompt_eval_count?: number;
  prompt_eval_cached_count?: number;
  error?: string;
  eval_count?: number;
}

export interface OllamaProviderOptions {
  endpoint?: 'chat' | 'generate';
}

function buildOllamaUrl(baseUrl: string, endpoint: 'chat' | 'generate'): string {
  const trimmed = (baseUrl || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
  if (trimmed.endsWith('/api/chat') || trimmed.endsWith('/api/generate')) {
    return trimmed;
  }
  return `${trimmed}/api/${endpoint}`;
}

/**
 * Depends only on the first message of a conversation: Ollama reloads the model, and forgets
 * everything it has read, whenever `num_ctx` changes.
 */
export function computeOllamaNumCtx(systemPrompt: string, userPrompt: string): number {
  const needed = estimateTokens(systemPrompt) + estimateTokens(userPrompt) + OLLAMA_OUTPUT_RESERVE;
  const rounded = Math.ceil(needed / OLLAMA_CTX_STEP) * OLLAMA_CTX_STEP;
  return Math.min(OLLAMA_MAX_CTX, Math.max(OLLAMA_MIN_CTX, rounded));
}

export function createOllamaProvider(opts?: OllamaProviderOptions): SummaryProvider {
  const endpoint = opts?.endpoint ?? 'chat';

  return {
    id: 'ollama',
    defaultModel: OLLAMA_DEFAULT_MODEL,
    requiresApiKey: false,

    async isAvailable(ctx: ProviderContext): Promise<boolean> {
      const baseUrl = ctx.baseUrl || ctx.aiSettings.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL;
      return hasProviderPermission(ctx.services.platform, 'ollama', { ollamaBaseUrl: baseUrl });
    },

    async generate(
      req: ProviderGenerateRequest,
      ctx: ProviderContext,
    ): Promise<ProviderGenerateResult> {
      const baseUrl = ctx.baseUrl || ctx.aiSettings.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL;
      const model = req.model || OLLAMA_DEFAULT_MODEL;
      const url = buildOllamaUrl(baseUrl, endpoint);
      const numCtx = computeOllamaNumCtx(req.systemPrompt, req.userPrompt);

      const buildBody = (includeThink: boolean): Record<string, unknown> =>
        endpoint === 'generate'
          ? {
              model,
              system: req.systemPrompt,
              prompt: req.userPrompt,
              stream: false,
              options: { num_ctx: numCtx },
              ...(includeThink ? { think: false } : {}),
              ...(req.expectJson ? { format: 'json' } : {}),
            }
          : {
              model,
              stream: Boolean(req.onText),
              options: {
                num_ctx: numCtx,
                ...(req.maxTokens ? { num_predict: req.maxTokens } : {}),
              },
              ...(includeThink ? { think: false } : {}),
              ...(req.expectJson ? { format: 'json' } : {}),
              messages: [{ role: 'system', content: req.systemPrompt }, ...toMessages(req)],
            };

      const displayBaseUrl = baseUrl.replace(/\/+$/, '');
      const doFetch = async (includeThink: boolean) => {
        try {
          return await ctx.services.net.fetch({
            url,
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(buildBody(includeThink)),
            signal: req.signal,
            timeoutMs: req.onText ? 300_000 : 120_000,
            allowPrivate: true,
          });
        } catch (cause) {
          if (cause instanceof NetError) {
            const message =
              cause.info.kind === 'timeout'
                ? 'Ollama took too long to respond. Try a smaller model.'
                : `Newswire could not reach Ollama at ${displayBaseUrl}. Check that Ollama is running.`;
            throw new SummarizeError('network', message, {
              provider: 'ollama',
              status: cause.info.status,
              cause,
            });
          }
          throw new SummarizeError(
            'network',
            `Newswire could not reach Ollama at ${displayBaseUrl}. Check that Ollama is running.`,
            {
              provider: 'ollama',
              cause,
            },
          );
        }
      };

      let res = await doFetch(true);
      if (res.status === 400) {
        res = await doFetch(false);
      }

      if (!res.ok) {
        const message =
          res.status === 403
            ? 'Ollama is blocking Newswire. Open AI settings and click Setup help.'
            : res.status === 404
              ? `Ollama does not have the model "${model}". Check the model name in AI settings.`
              : `Ollama returned HTTP ${res.status}.`;
        throw new SummarizeError('provider-error', message, {
          provider: 'ollama',
          status: res.status,
        });
      }

      let data: OllamaResponse = {};
      try {
        if (req.onText) {
          let raw = '';
          for await (const part of streamJsonLines<OllamaResponse>(res)) {
            if (part.error) {
              throw new SummarizeError('provider-error', 'Ollama stopped before finishing.', {
                provider: 'ollama',
              });
            }
            raw += part.message?.content ?? '';
            data = { ...part, message: { content: withoutThinking(raw) } };
            if (part.message?.content) req.onText(withoutThinking(raw));
          }
        } else {
          data = await res.json<OllamaResponse>();
        }
      } catch (cause) {
        if (cause instanceof SummarizeError) throw cause;
        if (cause instanceof NetError) {
          throw new SummarizeError('network', 'The connection to Ollama was lost.', {
            provider: 'ollama',
            cause,
          });
        }
        throw new SummarizeError('parse-error', 'Ollama returned invalid JSON.', {
          provider: 'ollama',
          cause,
        });
      }

      const text = (data.message?.content ?? data.response ?? '').trim();
      if (!text) {
        if (data.done_reason === 'length') {
          throw new SummarizeError(
            'provider-error',
            'The model ran out of room before it could answer. Try a model without thinking, or ask for less.',
            { provider: 'ollama' },
          );
        }
        throw new SummarizeError('parse-error', 'Ollama response contained no text content.', {
          provider: 'ollama',
        });
      }

      req.onProgress?.(text);

      return {
        text,
        model: data.model || model,
        tokensIn: data.prompt_eval_count,
        tokensOut: data.eval_count,
        tokensCached: data.prompt_eval_cached_count,
      };
    },
  };
}
