import { NetError, type NetAdapter } from '@core/adapters';
import type { AiProviderId } from '@core/types';
import {
  DEFAULT_LLAMACPP_BASE_URL,
  hasProviderPermission,
  validateServerBaseUrl,
} from '../permissions';
import { streamSse, withoutThinking } from './stream';
import {
  DEFAULT_MAX_OUTPUT_TOKENS,
  SummarizeError,
  toMessages,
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

const LOCAL_TIMEOUT_MS = 300_000;
const MODELS_TIMEOUT_MS = 15_000;

export interface OpenAiCompatConfig {
  id: Exclude<AiProviderId, 'chrome-builtin' | 'anthropic' | 'ollama'>;
  baseUrl: string;
  defaultModel: string;
  serverName?: string;
  requiresApiKey?: boolean;
  extraHeaders?: Record<string, string>;
}

interface ChatCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
  /** llama.cpp only: `cache_n` prompt tokens were reused, `prompt_n` were processed. */
  timings?: { cache_n?: number; prompt_n?: number; predicted_n?: number };
}

interface ChatCompletionChunk extends Omit<ChatCompletionResponse, 'choices'> {
  choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null } }>;
  error?: unknown;
}

async function readStream(
  chunks: AsyncIterable<ChatCompletionChunk>,
  serverName: string,
  provider: AiProviderId,
  onText: (text: string) => void,
): Promise<ChatCompletionResponse> {
  let raw = '';
  let finish: string | null | undefined;
  const out: ChatCompletionResponse = {};
  for await (const chunk of chunks) {
    if (chunk.error) {
      throw new SummarizeError('provider-error', `${serverName} stopped before finishing.`, {
        provider,
      });
    }
    const choice = chunk.choices?.[0];
    finish = choice?.finish_reason ?? finish;
    out.model = chunk.model ?? out.model;
    out.usage = chunk.usage ?? out.usage;
    out.timings = chunk.timings ?? out.timings;
    if (choice?.delta?.content) {
      raw += choice.delta.content;
      onText(withoutThinking(raw));
    }
  }
  return {
    ...out,
    choices: [{ finish_reason: finish, message: { content: withoutThinking(raw) } }],
  };
}

interface ModelsResponse {
  data?: Array<{ id?: unknown } | string>;
}

/**
 * Normalize an OpenAI-compatible server base URL so addresses with or without
 * `/v1`, `/chat/completions`, or `/models` resolve consistently.
 */
export function normalizeOpenAiBaseUrl(rawUrl: string): string {
  let trimmed = rawUrl.trim().replace(/\/+$/, '');
  let hadEndpointSuffix = false;
  if (trimmed.endsWith('/chat/completions')) {
    trimmed = trimmed.slice(0, -'/chat/completions'.length).replace(/\/+$/, '');
    hadEndpointSuffix = true;
  } else if (trimmed.endsWith('/models')) {
    trimmed = trimmed.slice(0, -'/models'.length).replace(/\/+$/, '');
    hadEndpointSuffix = true;
  }
  try {
    const parsed = new URL(trimmed);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!hadEndpointSuffix && (cleanPath === '' || cleanPath === '/')) {
      return `${parsed.origin}/v1`;
    }
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed;
  }
}

function normalizeCompletionsUrl(baseUrl: string, isLocal: boolean): string {
  if (isLocal) {
    return `${normalizeOpenAiBaseUrl(baseUrl)}/chat/completions`;
  }
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

function isLocalCompatId(id: OpenAiCompatConfig['id']): boolean {
  return id === 'llamacpp' || id === 'custom';
}

function getExtensionOriginHint(ctx: ProviderContext): string {
  try {
    const raw = ctx.services.platform.getUrl('');
    return raw.replace(/\/+$/, '') || 'chrome-extension://<id>';
  } catch {
    return 'chrome-extension://<id>';
  }
}

function localHttpErrorMessage(
  serverName: string,
  displayBaseUrl: string,
  status: number,
  extOrigin: string,
): string {
  if (status === 401 || status === 403) {
    return `${serverName} at ${displayBaseUrl} refused the request (HTTP ${status}). Check your API key, or allow ${extOrigin} on the server.`;
  }
  if (status === 404) {
    return `${serverName} at ${displayBaseUrl} returned HTTP 404. Check the address.`;
  }
  if (status === 400) {
    return `${serverName} at ${displayBaseUrl} rejected the request (HTTP 400). The text may be longer than the model's context size.`;
  }
  return `${serverName} at ${displayBaseUrl} returned HTTP ${status}.`;
}

function parseModelIds(data: unknown): string[] {
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as ModelsResponse).data)
      ? (data as ModelsResponse).data!
      : [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of list) {
    const id =
      typeof item === 'string'
        ? item.trim()
        : item && typeof item === 'object' && typeof item.id === 'string'
          ? item.id.trim()
          : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * List available model IDs from `GET {base}/models` on an OpenAI-compatible server.
 * Never includes response bodies in thrown error messages.
 */
export async function fetchOpenAiModels(
  net: NetAdapter,
  opts: {
    baseUrl: string;
    apiKey?: string;
    serverName?: string;
    providerId?: AiProviderId;
    extensionOrigin?: string;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<string[]> {
  const serverName = opts.serverName ?? 'server';
  const validation = validateServerBaseUrl(opts.baseUrl);
  if (!validation.ok) {
    throw new SummarizeError('invalid-request', validation.error, { provider: opts.providerId });
  }
  const normalizedBase = normalizeOpenAiBaseUrl(validation.url);
  const url = `${normalizedBase}/models`;
  const headers: Record<string, string> = {};
  if (opts.apiKey?.trim()) {
    headers.authorization = `Bearer ${opts.apiKey.trim()}`;
  }

  let res;
  try {
    res = await net.fetch({
      url,
      method: 'GET',
      headers,
      signal: opts.signal,
      timeoutMs: opts.timeoutMs ?? MODELS_TIMEOUT_MS,
      allowPrivate: true,
    });
  } catch (cause) {
    if (cause instanceof NetError && cause.info.kind === 'timeout') {
      throw new SummarizeError(
        'network',
        `${serverName} at ${normalizedBase} took too long to respond.`,
        { provider: opts.providerId, cause },
      );
    }
    throw new SummarizeError(
      'network',
      `Newswire could not reach ${serverName} at ${normalizedBase}. Check that the server is running.`,
      { provider: opts.providerId, cause },
    );
  }

  if (!res.ok) {
    throw new SummarizeError(
      'provider-error',
      localHttpErrorMessage(
        serverName,
        normalizedBase,
        res.status,
        opts.extensionOrigin || 'chrome-extension://<id>',
      ),
      { provider: opts.providerId, status: res.status },
    );
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch (cause) {
    throw new SummarizeError(
      'parse-error',
      `${serverName} at ${normalizedBase} returned invalid JSON from /models.`,
      { provider: opts.providerId, cause },
    );
  }

  return parseModelIds(data);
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
  const isLocal = isLocalCompatId(config.id);
  const requiresApiKey = config.requiresApiKey ?? !isLocal;
  const serverName = config.serverName ?? config.id;

  function resolveRawBaseUrl(ctx: ProviderContext): string {
    if (ctx.baseUrl !== undefined) return ctx.baseUrl;
    if (isLocal) {
      return ctx.aiSettings.baseUrls?.[config.id] || config.baseUrl;
    }
    return config.baseUrl;
  }

  return {
    id: config.id,
    defaultModel: config.defaultModel,
    requiresApiKey,

    async isAvailable(ctx: ProviderContext): Promise<boolean> {
      if (requiresApiKey) {
        const secrets = await ctx.services.storage.settings.getSecrets();
        const key = secrets.apiKeys[config.id]?.trim();
        if (!key) return false;
      }
      const rawBase = resolveRawBaseUrl(ctx);
      if (isLocal && !validateServerBaseUrl(rawBase).ok) {
        return false;
      }
      return hasProviderPermission(ctx.services.platform, config.id, {
        customBaseUrl: isLocal ? rawBase : ctx.baseUrl,
        baseUrls: ctx.aiSettings.baseUrls,
      });
    },

    async generate(
      req: ProviderGenerateRequest,
      ctx: ProviderContext,
    ): Promise<ProviderGenerateResult> {
      const secrets = await ctx.services.storage.settings.getSecrets();
      const apiKey = secrets.apiKeys[config.id]?.trim();
      if (requiresApiKey && !apiKey) {
        throw new SummarizeError(
          'missing-api-key',
          `API key for ${config.id} is not configured in local storage.`,
          { provider: config.id },
        );
      }

      const rawBaseUrl = resolveRawBaseUrl(ctx);
      if (isLocal) {
        const valid = validateServerBaseUrl(rawBaseUrl);
        if (!valid.ok) {
          throw new SummarizeError('invalid-request', valid.error, { provider: config.id });
        }
      }
      const displayBaseUrl = isLocal ? normalizeOpenAiBaseUrl(rawBaseUrl) : rawBaseUrl;
      const url = normalizeCompletionsUrl(rawBaseUrl, isLocal);

      let model = req.model.trim() || config.defaultModel;
      if (isLocal && !model) {
        try {
          const models = await fetchOpenAiModels(ctx.services.net, {
            baseUrl: rawBaseUrl,
            apiKey,
            serverName,
            providerId: config.id,
            extensionOrigin: getExtensionOriginHint(ctx),
            signal: req.signal,
          });
          model = models[0] || 'default';
        } catch {
          model = 'default';
        }
      }

      const buildPayload = (includeResponseFormat: boolean): Record<string, unknown> => {
        const payload: Record<string, unknown> = {
          model,
          // OpenAI's current models reject `max_tokens`; the compatible APIs expect it.
          [config.id === 'openai' ? 'max_completion_tokens' : 'max_tokens']:
            req.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
          messages: [{ role: 'system', content: req.systemPrompt }, ...toMessages(req)],
        };
        if (req.onText) {
          payload.stream = true;
          // Small local servers may reject options they do not know.
          if (!isLocal) payload.stream_options = { include_usage: true };
        }
        // The other hosted models reuse earlier prompts without being asked.
        if (req.keepPrompt && config.id === 'openrouter' && model.startsWith('anthropic/')) {
          payload.cache_control = { type: 'ephemeral' };
        }
        if (config.id === 'llamacpp') {
          payload.chat_template_kwargs = { enable_thinking: false };
        }
        if (includeResponseFormat) {
          payload.response_format = { type: 'json_object' };
        }
        return payload;
      };

      const headers: Record<string, string> = {
        'content-type': 'application/json',
        ...config.extraHeaders,
      };
      if (apiKey) {
        headers.authorization = `Bearer ${apiKey}`;
      }

      const doFetch = async (includeResponseFormat: boolean) => {
        try {
          return await ctx.services.net.fetch({
            url,
            method: 'POST',
            headers,
            body: JSON.stringify(buildPayload(includeResponseFormat)),
            signal: req.signal,
            timeoutMs: isLocal || req.onText ? LOCAL_TIMEOUT_MS : 60_000,
            ...(isLocal ? { allowPrivate: true } : {}),
          });
        } catch (cause) {
          if (isLocal) {
            if (cause instanceof NetError && cause.info.kind === 'timeout') {
              throw new SummarizeError(
                'network',
                `${serverName} at ${displayBaseUrl} took too long to respond. Try a smaller model.`,
                { provider: config.id, status: cause.info.status, cause },
              );
            }
            throw new SummarizeError(
              'network',
              `Newswire could not reach ${serverName} at ${displayBaseUrl}. Check that the server is running.`,
              {
                provider: config.id,
                status: cause instanceof NetError ? cause.info.status : undefined,
                cause,
              },
            );
          }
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
      };

      const sentResponseFormat = Boolean(req.expectJson);
      let res = await doFetch(sentResponseFormat);
      if (isLocal && sentResponseFormat && res.status === 400) {
        res = await doFetch(false);
      }

      if (!res.ok) {
        if (isLocal) {
          throw new SummarizeError(
            'provider-error',
            localHttpErrorMessage(
              serverName,
              displayBaseUrl,
              res.status,
              getExtensionOriginHint(ctx),
            ),
            { provider: config.id, status: res.status },
          );
        }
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
        data = req.onText
          ? await readStream(streamSse<ChatCompletionChunk>(res), serverName, config.id, req.onText)
          : await res.json<ChatCompletionResponse>();
      } catch (cause) {
        if (cause instanceof SummarizeError) throw cause;
        if (cause instanceof NetError) {
          throw new SummarizeError('network', `The connection to ${serverName} was lost.`, {
            provider: config.id,
            cause,
          });
        }
        throw new SummarizeError(
          'parse-error',
          isLocal ? `${serverName} returned invalid JSON.` : `${config.id} returned invalid JSON.`,
          { provider: config.id, cause },
        );
      }

      const choice = data.choices?.[0];
      const text = extractMessageText(choice?.message?.content);
      if (!text) {
        if (isLocal && choice?.finish_reason === 'length') {
          throw new SummarizeError(
            'provider-error',
            'The model ran out of room before it could answer. Try a model without thinking, or ask for less.',
            { provider: config.id },
          );
        }
        throw new SummarizeError(
          'parse-error',
          isLocal
            ? `${serverName} response contained no text content.`
            : `${config.id} response contained no text content.`,
          { provider: config.id },
        );
      }

      req.onProgress?.(text);

      return {
        text,
        model: data.model || model,
        tokensIn:
          data.usage?.prompt_tokens ??
          (data.timings ? (data.timings.cache_n ?? 0) + (data.timings.prompt_n ?? 0) : undefined),
        tokensOut: data.usage?.completion_tokens ?? data.timings?.predicted_n,
        tokensCached: data.usage?.prompt_tokens_details?.cached_tokens ?? data.timings?.cache_n,
      };
    },
  };
}

export function createLlamaCppProvider(): SummaryProvider {
  return createOpenAiCompatProvider({
    id: 'llamacpp',
    baseUrl: DEFAULT_LLAMACPP_BASE_URL,
    defaultModel: '',
    serverName: 'llama.cpp',
    requiresApiKey: false,
  });
}

export function createCustomServerProvider(): SummaryProvider {
  return createOpenAiCompatProvider({
    id: 'custom',
    baseUrl: '',
    defaultModel: '',
    serverName: 'Custom server',
    requiresApiKey: false,
  });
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
