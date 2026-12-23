import type { AiProviderId, AiSettings } from '@core/types';
import type { Services } from '@core/adapters';

export type SummarizeErrorCode =
  | 'disabled'
  | 'missing-api-key'
  | 'missing-permission'
  | 'provider-unavailable'
  | 'invalid-request'
  | 'rate-limited'
  | 'network'
  | 'provider-error'
  | 'parse-error';

/**
 * Typed error for summarization failures.
 * Never includes API keys or secret material in message or metadata.
 */
export class SummarizeError extends Error {
  readonly code: SummarizeErrorCode;
  readonly provider?: AiProviderId;
  readonly status?: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: SummarizeErrorCode,
    message: string,
    opts?: {
      provider?: AiProviderId;
      status?: number;
      retryAfterSeconds?: number;
      cause?: unknown;
    },
  ) {
    super(message, opts?.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'SummarizeError';
    this.code = code;
    this.provider = opts?.provider;
    this.status = opts?.status;
    this.retryAfterSeconds = opts?.retryAfterSeconds;
  }
}

export interface PromptTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ProviderGenerateRequest {
  systemPrompt: string;
  userPrompt: string;
  /** Rest of the conversation after `userPrompt`, ending with the question to answer. */
  followUps?: PromptTurn[];
  /** A later request will start with this same prompt; ask the provider to keep it if it must be told. */
  keepPrompt?: boolean;
  /** Streams the reply: called with the full text so far. Aborting `signal` stops it. */
  onText?: (text: string) => void;
  model: string;
  /** Caps the whole reply. Defaults to `DEFAULT_MAX_OUTPUT_TOKENS`. */
  maxTokens?: number;
  /** Hint that the model should return JSON when supported. */
  expectJson?: boolean;
  /** Summary length hint for providers like Chrome built-in Summarizer. */
  length?: AiSettings['summaryLength'];
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}

export interface ProviderGenerateResult {
  text: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
  /** Prompt tokens the provider says it did not have to process again. */
  tokensCached?: number;
}

export interface ProviderContext {
  services: Services;
  aiSettings: AiSettings;
  /** Optional custom base URL override (primarily for OpenAI-compatible or Ollama providers). */
  baseUrl?: string;
}

export interface SummaryProvider {
  readonly id: AiProviderId;
  readonly defaultModel: string;
  readonly requiresApiKey: boolean;
  isAvailable(ctx: ProviderContext): Promise<boolean>;
  generate(req: ProviderGenerateRequest, ctx: ProviderContext): Promise<ProviderGenerateResult>;
}

export function toMessages(req: ProviderGenerateRequest): PromptTurn[] {
  return [{ role: 'user', content: req.userPrompt }, ...(req.followUps ?? [])];
}

/** Summaries are short, but newer models also spend this budget on thinking. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 8192;
