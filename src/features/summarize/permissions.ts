import type { PlatformAdapter } from '@core/adapters';
import type { AiProviderId } from '@core/types';

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_LLAMACPP_BASE_URL = 'http://localhost:9931/v1';

const STATIC_PROVIDER_ORIGINS: Record<
  Exclude<AiProviderId, 'chrome-builtin' | 'ollama' | 'llamacpp' | 'custom'>,
  string
> = {
  anthropic: 'https://api.anthropic.com/*',
  openai: 'https://api.openai.com/*',
  openrouter: 'https://openrouter.ai/*',
  google: 'https://generativelanguage.googleapis.com/*',
};

export interface ProviderPermissionOptions {
  ollamaBaseUrl?: string;
  customBaseUrl?: string;
  baseUrls?: Partial<Record<AiProviderId, string>>;
}

/**
 * Validate a user-entered http(s) server base URL.
 */
export function validateServerBaseUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter an http:// or https:// server address.' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, error: 'Address must start with http:// or https://.' };
    }
    if (!parsed.hostname) {
      return { ok: false, error: 'Enter a valid server address.' };
    }
    return { ok: true, url: trimmed };
  } catch {
    return { ok: false, error: 'Enter a valid http:// or https:// server address.' };
  }
}

/**
 * Returns true when the address uses unencrypted http:// and is not this computer
 * or a private network address.
 */
export function isUnencryptedRemoteUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.localhost')
  ) {
    return false;
  }
  if (host.endsWith('.local')) return false;
  // IPv4 private / loopback / link-local ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10) return false;
    if (a === 192 && b === 168) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 169 && b === 254) return false;
  }
  // IPv6 ULA / link-local
  if (host.includes(':') && (/^f[cd][0-9a-f]{2}:/i.test(host) || /^fe80:/i.test(host))) {
    return false;
  }
  return true;
}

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
 * or `null` when no host permission is needed (e.g. `chrome-builtin` or unset `custom`).
 */
export function getProviderOriginPermission(
  provider: AiProviderId,
  opts?: ProviderPermissionOptions,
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
  if (provider === 'llamacpp') {
    return originPatternFromUrl(opts?.baseUrls?.llamacpp || DEFAULT_LLAMACPP_BASE_URL);
  }
  if (provider === 'custom') {
    const url = opts?.baseUrls?.custom?.trim();
    return url ? originPatternFromUrl(url) : null;
  }
  return STATIC_PROVIDER_ORIGINS[provider];
}

/**
 * Check whether the extension currently holds the host permission required for `provider`.
 */
export async function hasProviderPermission(
  platform: PlatformAdapter,
  provider: AiProviderId,
  opts?: ProviderPermissionOptions,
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
  opts?: ProviderPermissionOptions,
): Promise<boolean> {
  const origin = getProviderOriginPermission(provider, opts);
  if (!origin) return true;
  return platform.permissions.request({ origins: [origin] });
}
