import type { PlatformAdapter } from '@core/adapters';
import type { AiProviderId } from '@core/types';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

const STATIC_PROVIDER_ORIGINS: Record<
  Exclude<AiProviderId, 'chrome-builtin' | 'ollama'>,
  string
> = {
  anthropic: 'https://api.anthropic.com/*',
  openai: 'https://api.openai.com/*',
  openrouter: 'https://openrouter.ai/*',
  google: 'https://generativelanguage.googleapis.com/*',
};

/**
 * Convert a base URL (e.g. `http://localhost:11434/api`) to a Chrome host permission origin
 * pattern (`http://localhost:11434/*`). Returns `null` if the URL is invalid or not http(s).
 */
export function originPatternFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

/**
 * Return the optional host permission origin pattern required by a provider,
 * or `null` when no host permission is needed (e.g. `chrome-builtin`).
 */
export function getProviderOriginPermission(
  provider: AiProviderId,
  opts?: { ollamaBaseUrl?: string; customBaseUrl?: string },
): string | null {
  if (provider === 'chrome-builtin') {
    return null;
  }
  if (opts?.customBaseUrl) {
    return originPatternFromUrl(opts.customBaseUrl);
  }
  if (provider === 'ollama') {
    return originPatternFromUrl(opts?.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL);
  }
  return STATIC_PROVIDER_ORIGINS[provider];
}

/**
 * Check whether the extension currently holds the host permission required for `provider`.
 */
export async function hasProviderPermission(
  platform: PlatformAdapter,
  provider: AiProviderId,
  opts?: { ollamaBaseUrl?: string; customBaseUrl?: string },
): Promise<boolean> {
  const origin = getProviderOriginPermission(provider, opts);
  if (!origin) return true;
  return platform.permissions.has({ origins: [origin] });
}

/**
 * Request the host permission required for `provider`. Must be called from a user gesture.
 */
export async function requestProviderPermission(
  platform: PlatformAdapter,
  provider: AiProviderId,
  opts?: { ollamaBaseUrl?: string; customBaseUrl?: string },
): Promise<boolean> {
  const origin = getProviderOriginPermission(provider, opts);
  if (!origin) return true;
  return platform.permissions.request({ origins: [origin] });
}
