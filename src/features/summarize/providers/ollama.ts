import { NetError } from '@core/adapters';
import { DEFAULT_OLLAMA_BASE_URL, hasProviderPermission } from '../permissions';
import {
  SummarizeError,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummaryProvider,
} from './types';

export const OLLAMA_DEFAULT_MODEL = 'llama3.2';

interface OllamaResponse {
  model?: string;
  message?: { role?: string; content?: string };
  response?: string;
  prompt_eval_count?: number;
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

      const body =
        endpoint === 'generate'
          ? {
              model,
              system: req.systemPrompt,
              prompt: req.userPrompt,
              stream: false,
              ...(req.expectJson ? { format: 'json' } : {}),
            }
          : {
              model,
              stream: false,
              ...(req.expectJson ? { format: 'json' } : {}),
              messages: [
                { role: 'system', content: req.systemPrompt },
                { role: 'user', content: req.userPrompt },
              ],
            };

      let res;
      try {
        res = await ctx.services.net.fetch({
          url,
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: req.signal,
          timeoutMs: 120_000,
          allowPrivate: true,
        });
      } catch (cause) {
        if (cause instanceof NetError) {
          throw new SummarizeError('network', `Ollama request failed: ${cause.info.kind}`, {
            provider: 'ollama',
            status: cause.info.status,
            cause,
          });
        }
        throw new SummarizeError('network', 'Could not reach local Ollama server.', {
          provider: 'ollama',
          cause,
        });
      }

      if (!res.ok) {
        throw new SummarizeError('provider-error', `Ollama returned HTTP ${res.status}.`, {
          provider: 'ollama',
          status: res.status,
        });
      }

      let data: OllamaResponse;
      try {
        data = await res.json<OllamaResponse>();
      } catch (cause) {
        throw new SummarizeError('parse-error', 'Ollama returned invalid JSON.', {
          provider: 'ollama',
          cause,
        });
      }

      const text = (data.message?.content ?? data.response ?? '').trim();
      if (!text) {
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
      };
    },
  };
}
