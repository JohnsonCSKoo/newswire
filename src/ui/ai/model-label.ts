import type { AiProviderId } from '@core/types';

const PROVIDER_LABELS: Record<AiProviderId, string> = {
  'chrome-builtin': 'Chrome built-in',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  openrouter: 'OpenRouter',
  ollama: 'Ollama',
  llamacpp: 'llama.cpp',
  custom: 'Custom server',
};

export function modelLabel(providerId: AiProviderId, fullModel: string): string {
  const provider = PROVIDER_LABELS[providerId] ?? providerId;
  // Chrome picks its own model; this name only stands for its Summarizer API.
  if (fullModel === 'chrome-summarizer') return provider;
  // llama.cpp names a model by its file path; the file name is enough.
  const model = providerId === 'llamacpp' ? fullModel.split(/[\\/]/).pop() : fullModel;
  return model ? `${provider} · ${model}` : provider;
}
