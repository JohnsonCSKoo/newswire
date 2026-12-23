import type { AiProviderId } from '@core/types';
import { ANTHROPIC_DEFAULT_MODEL, createAnthropicProvider } from './anthropic';
import { createChromeAiProvider, type ChromeAiGlobalLike } from './chrome-ai';
import { createOllamaProvider, OLLAMA_DEFAULT_MODEL } from './ollama';
import {
  createCustomServerProvider,
  createGoogleProvider,
  createLlamaCppProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  GOOGLE_DEFAULT_MODEL,
  OPENAI_DEFAULT_MODEL,
  OPENROUTER_DEFAULT_MODEL,
} from './openai-compat';
import type { SummaryProvider } from './types';

export {
  SummarizeError,
  type PromptTurn,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type SummarizeErrorCode,
  type SummaryProvider,
} from './types';
export {
  createChromeAiProvider,
  createChromePromptProvider,
  type ChromeAiGlobalLike,
  type ChromeBuiltinSummarizerApi,
  type ChromeSummarizerCreateOptions,
  type ChromeSummarizerSession,
} from './chrome-ai';
export { ANTHROPIC_API_URL, ANTHROPIC_DEFAULT_MODEL, createAnthropicProvider } from './anthropic';
export {
  GOOGLE_OPENAI_COMPAT_BASE_URL,
  OPENAI_BASE_URL,
  OPENROUTER_BASE_URL,
  createCustomServerProvider,
  createGoogleProvider,
  createLlamaCppProvider,
  createOpenAiCompatProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  fetchOpenAiModels,
  normalizeOpenAiBaseUrl,
  type OpenAiCompatConfig,
} from './openai-compat';
export {
  OLLAMA_DEFAULT_MODEL,
  computeOllamaNumCtx,
  createOllamaProvider,
  type OllamaProviderOptions,
} from './ollama';

export interface ProviderMeta {
  id: AiProviderId;
  label: string;
  privacyNote: string;
  requiresApiKey: boolean;
  defaultModel: string;
}

/** Provider labels and privacy notes aligned with docs/design/COPY.md. */
export const PROVIDER_META: Record<AiProviderId, ProviderMeta> = {
  'chrome-builtin': {
    id: 'chrome-builtin',
    label: 'Chrome built-in',
    privacyNote:
      "Runs on this device using Chrome's built-in model. Nothing is sent over the network.",
    requiresApiKey: false,
    defaultModel: 'chrome-summarizer',
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    privacyNote:
      'Sends the article or comments you summarize or ask about to the Ollama address entered below (by default, your own computer).',
    requiresApiKey: false,
    defaultModel: OLLAMA_DEFAULT_MODEL,
  },
  llamacpp: {
    id: 'llamacpp',
    label: 'llama.cpp',
    privacyNote:
      'Sends the article or comments you summarize or ask about to the address entered below.',
    requiresApiKey: false,
    defaultModel: '',
  },
  custom: {
    id: 'custom',
    label: 'Custom server',
    privacyNote:
      'Sends the article or comments you summarize or ask about to the address entered below.',
    requiresApiKey: false,
    defaultModel: '',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    privacyNote:
      'Sends the article or comments you summarize or ask about, plus your API key, directly to Anthropic.',
    requiresApiKey: true,
    defaultModel: ANTHROPIC_DEFAULT_MODEL,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    privacyNote:
      'Sends the article or comments you summarize or ask about, plus your API key, directly to OpenAI.',
    requiresApiKey: true,
    defaultModel: OPENAI_DEFAULT_MODEL,
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    privacyNote:
      'Sends the article or comments you summarize or ask about, plus your API key, directly to OpenRouter.',
    requiresApiKey: true,
    defaultModel: OPENROUTER_DEFAULT_MODEL,
  },
  google: {
    id: 'google',
    label: 'Google',
    privacyNote:
      'Sends the article or comments you summarize or ask about, plus your API key, directly to Google.',
    requiresApiKey: true,
    defaultModel: GOOGLE_DEFAULT_MODEL,
  },
};

export const PROVIDER_ORDER: readonly AiProviderId[] = [
  'chrome-builtin',
  'ollama',
  'llamacpp',
  'custom',
  'anthropic',
  'openai',
  'openrouter',
  'google',
];

export function createDefaultProviders(opts?: {
  getChromeAiGlobal?: () => ChromeAiGlobalLike;
}): Record<AiProviderId, SummaryProvider> {
  return {
    'chrome-builtin': createChromeAiProvider(opts?.getChromeAiGlobal),
    ollama: createOllamaProvider(),
    llamacpp: createLlamaCppProvider(),
    custom: createCustomServerProvider(),
    anthropic: createAnthropicProvider(),
    openai: createOpenAiProvider(),
    openrouter: createOpenRouterProvider(),
    google: createGoogleProvider(),
  };
}
