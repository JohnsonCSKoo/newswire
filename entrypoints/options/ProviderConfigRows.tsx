/**
 * Reusable provider configuration rows (setup help, server address, model + Find models,
 * API key, and optional host access) shared by the summary and Ask AI sections.
 */

import type { AiProviderId } from '@core/types';
import {
  DEFAULT_LLAMACPP_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  isUnencryptedRemoteUrl,
  validateServerBaseUrl,
} from '@features/summarize/permissions';
import { PROVIDER_META } from '@features/summarize/providers';
import { Button, Tag } from '@ui/design-system';
import { useEffect, useId, useState } from 'preact/hooks';
import { LocalServerHelp, OllamaHelp } from './OllamaHelp';

export function isLocalOpenAiProvider(id: AiProviderId | null): id is 'llamacpp' | 'custom' {
  return id === 'llamacpp' || id === 'custom';
}

export interface ProviderConfigRowsProps {
  provider: AiProviderId;
  /** Distinguishes summary fields from chat fields for aria-labels and test ids. */
  scope: 'summary' | 'chat';
  /** False when chat uses the same provider as summaries (shows only the model row). */
  showConnectionFields?: boolean;
  /** Show an inline host-access row right in this section (for a separate chat provider). */
  showHostAccess?: boolean;
  modelValue: string;
  /** Fallback model shown as placeholder when modelValue is blank (summary model, then default). */
  modelFallback?: string;
  onModelChange: (value: string) => void;
  ollamaBaseUrl: string;
  onOllamaBaseUrlInput: (value: string) => void;
  onOllamaBaseUrlCommit: (value: string) => void;
  localBaseUrl: string;
  onLocalBaseUrlInput: (provider: 'llamacpp' | 'custom', value: string) => void;
  onLocalBaseUrlCommit: (provider: 'llamacpp' | 'custom', value: string) => string | null;
  apiKeyDraft: string;
  onApiKeyDraftChange: (provider: AiProviderId, value: string) => void;
  onSaveApiKey: (provider: AiProviderId) => Promise<void>;
  onClearApiKey: (provider: AiProviderId) => Promise<void>;
  hostAccessGranted: boolean;
  hostOrigin: string | null;
  onRequestOrigin: (provider: AiProviderId) => Promise<void>;
  onRevokeOrigin: (provider: AiProviderId) => Promise<void>;
  onFindModels: (provider: 'llamacpp' | 'custom') => Promise<string[]>;
}

export function ProviderConfigRows({
  provider,
  scope,
  showConnectionFields = true,
  showHostAccess = false,
  modelValue,
  modelFallback,
  onModelChange,
  ollamaBaseUrl,
  onOllamaBaseUrlInput,
  onOllamaBaseUrlCommit,
  localBaseUrl,
  onLocalBaseUrlInput,
  onLocalBaseUrlCommit,
  apiKeyDraft,
  onApiKeyDraftChange,
  onSaveApiKey,
  onClearApiKey,
  hostAccessGranted,
  hostOrigin,
  onRequestOrigin,
  onRevokeOrigin,
  onFindModels,
}: ProviderConfigRowsProps) {
  const [showHelp, setShowHelp] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [foundModels, setFoundModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [keyRevealed, setKeyRevealed] = useState(false);
  const helpId = `nw-provider-help-${useId()}`;

  useEffect(() => {
    setFoundModels([]);
    setModelsError(null);
    setUrlError(null);
    setShowHelp(false);
    setKeyRevealed(false);
  }, [provider]);

  const meta = PROVIDER_META[provider];
  const isChat = scope === 'chat';
  const isLocalOpenAi = isLocalOpenAiProvider(provider);
  const showSetupHelp = showConnectionFields && (provider === 'ollama' || isLocalOpenAi);
  const showCustomHttpWarning =
    showConnectionFields && provider === 'custom' && isUnencryptedRemoteUrl(localBaseUrl);
  const showApiKeyRow = showConnectionFields && (meta.requiresApiKey || isLocalOpenAi);

  const fallback = (modelFallback ?? meta.defaultModel).trim();
  const modelPlaceholder = isLocalOpenAi
    ? fallback || 'Optional (auto-detected)'
    : fallback || meta.defaultModel;

  const modelHint = isChat
    ? fallback
      ? `Leave blank to use ${fallback}.`
      : 'Optional. Leave blank to use the first model returned by the server.'
    : isLocalOpenAi
      ? 'Optional. Leave blank to use the first model returned by the server.'
      : `Leave blank to use default (${meta.defaultModel}).`;

  const handleFindModelsClick = async () => {
    if (!isLocalOpenAi) return;
    const valid = validateServerBaseUrl(localBaseUrl);
    if (!valid.ok) {
      setModelsError(valid.error);
      setFoundModels([]);
      return;
    }
    setModelsLoading(true);
    setModelsError(null);
    setFoundModels([]);
    try {
      const list = await onFindModels(provider);
      setFoundModels(list);
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Could not reach the server.');
    } finally {
      setModelsLoading(false);
    }
  };

  return (
    <>
      {showSetupHelp ? (
        <>
          <div class="nw-setting-row nw-opt-ollama-help-bar">
            <div class="nw-setting-info">
              <span class="nw-setting-hint">
                {provider === 'ollama'
                  ? 'Ollama blocks extensions until you allow them.'
                  : provider === 'llamacpp'
                    ? 'Run llama-server with your model, then grant access below.'
                    : 'Use any server that supports OpenAI-style /chat/completions.'}
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              aria-expanded={showHelp}
              aria-controls={helpId}
              aria-label={isChat ? `Chat ${meta.label} setup help` : undefined}
              onClick={() => setShowHelp((open) => !open)}
            >
              Setup help
            </Button>
          </div>
          {showHelp ? (
            provider === 'ollama' ? (
              <OllamaHelp id={helpId} hostAccessGranted={hostAccessGranted} />
            ) : (
              <LocalServerHelp
                id={helpId}
                provider={provider}
                hostAccessGranted={hostAccessGranted}
              />
            )
          ) : null}
        </>
      ) : null}

      {showConnectionFields && provider === 'ollama' ? (
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Base URL</span>
            <span class="nw-setting-hint">Address of your Ollama server.</span>
          </div>
          <input
            type="url"
            class="nw-input nw-opt-text-input"
            aria-label={isChat ? 'Chat Ollama base URL' : 'Ollama base URL'}
            placeholder={DEFAULT_OLLAMA_BASE_URL}
            value={ollamaBaseUrl}
            onInput={(e) => onOllamaBaseUrlInput(e.currentTarget.value)}
            onChange={(e) => onOllamaBaseUrlCommit(e.currentTarget.value)}
          />
        </div>
      ) : null}

      {showConnectionFields && isLocalOpenAi ? (
        <div class="nw-setting-row nw-setting-row--stacked">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Server address</span>
            <span class="nw-setting-hint">
              {provider === 'llamacpp'
                ? 'Default port is 9931. Older versions of llama.cpp used 8080.'
                : 'Accepts addresses with or without /v1 or /chat/completions.'}
            </span>
          </div>
          <input
            type="url"
            class="nw-input nw-opt-text-input"
            aria-label={isChat ? 'Chat server address' : 'Server address'}
            placeholder={
              provider === 'llamacpp' ? DEFAULT_LLAMACPP_BASE_URL : 'http://localhost:1234/v1'
            }
            value={localBaseUrl}
            onInput={(e) => {
              onLocalBaseUrlInput(provider, e.currentTarget.value);
              setUrlError(null);
            }}
            onChange={(e) => {
              const err = onLocalBaseUrlCommit(provider, e.currentTarget.value);
              setUrlError(err);
            }}
          />
          {urlError ? (
            <span class="nw-setting-hint nw-opt-inline-error" role="alert">
              {urlError}
            </span>
          ) : null}
          {showCustomHttpWarning ? (
            <span class="nw-setting-hint nw-opt-inline-warning" role="alert">
              This address uses http:// and is not this computer or a private network address. Text
              and any API key travel unencrypted.
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Chrome chooses its own chat model. */}
      {isChat && provider === 'chrome-builtin' ? null : (
        <div class="nw-setting-row nw-setting-row--stacked">
          <div class="nw-setting-info">
            <span class="nw-setting-label">
              {isChat ? `Chat model (${meta.label})` : `Model (${meta.label})`}
            </span>
            <span class="nw-setting-hint">{modelHint}</span>
          </div>
          <div class="nw-opt-key-row">
            <input
              type="text"
              class="nw-input nw-opt-text-input"
              aria-label={isChat ? 'Chat model' : 'Model override'}
              placeholder={modelPlaceholder}
              value={modelValue}
              onChange={(e) => onModelChange(e.currentTarget.value.trim())}
            />
            {isLocalOpenAi ? (
              <Button
                size="sm"
                variant="secondary"
                loading={modelsLoading}
                aria-label={isChat ? 'Find chat models' : undefined}
                onClick={() => void handleFindModelsClick()}
              >
                Find models
              </Button>
            ) : null}
          </div>
          {modelsError ? (
            <span class="nw-setting-hint nw-opt-inline-error" role="alert">
              {modelsError}
            </span>
          ) : null}
          {foundModels.length > 0 ? (
            <div
              class="nw-opt-model-choices"
              role="group"
              aria-label={isChat ? 'Available chat models' : 'Available models'}
            >
              {foundModels.map((modelId) => (
                <Button
                  key={modelId}
                  size="sm"
                  variant={modelValue === modelId ? 'primary' : 'secondary'}
                  onClick={() => onModelChange(modelId)}
                >
                  {modelId}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      )}

      {showApiKeyRow ? (
        <div class="nw-setting-row nw-setting-row--stacked">
          <div class="nw-setting-info">
            <span class="nw-setting-label">
              {isLocalOpenAi ? `${meta.label} API key (optional)` : `${meta.label} API key`}
            </span>
            <span class="nw-setting-hint">
              Stored in chrome.storage.local only. Never synced or included in backups.
            </span>
          </div>
          <div class="nw-opt-key-row">
            {keyRevealed ? (
              <input
                type="text"
                class="nw-input nw-opt-key-input"
                aria-label={isChat ? `Chat ${meta.label} API key` : `${meta.label} API key`}
                data-testid={isChat ? 'chat-api-key-input' : 'ai-api-key-input'}
                placeholder={isLocalOpenAi ? 'Optional API key' : 'Enter API key'}
                value={apiKeyDraft}
                onInput={(e) => onApiKeyDraftChange(provider, e.currentTarget.value)}
              />
            ) : (
              <input
                type="password"
                class="nw-input nw-opt-key-input"
                aria-label={isChat ? `Chat ${meta.label} API key` : `${meta.label} API key`}
                data-testid={isChat ? 'chat-api-key-input' : 'ai-api-key-input'}
                placeholder={isLocalOpenAi ? 'Optional API key' : 'Enter API key'}
                value={apiKeyDraft}
                onInput={(e) => onApiKeyDraftChange(provider, e.currentTarget.value)}
              />
            )}
            <Button
              size="sm"
              variant="secondary"
              aria-label={
                isChat
                  ? keyRevealed
                    ? `Hide chat ${meta.label} API key`
                    : `Show chat ${meta.label} API key`
                  : undefined
              }
              onClick={() => setKeyRevealed((prev) => !prev)}
            >
              {keyRevealed ? 'Hide' : 'Show'}
            </Button>
            <Button
              size="sm"
              variant="primary"
              aria-label={isChat ? `Save chat ${meta.label} API key` : undefined}
              onClick={() => void onSaveApiKey(provider)}
            >
              Save key
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={isChat ? `Clear chat ${meta.label} API key` : undefined}
              onClick={() => void onClearApiKey(provider)}
            >
              Clear
            </Button>
          </div>
        </div>
      ) : null}

      {showHostAccess && hostOrigin ? (
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Host access ({meta.label})</span>
            <span class="nw-setting-hint">{hostOrigin}</span>
          </div>
          <div class="nw-opt-perm-actions">
            <Tag tone={hostAccessGranted ? 'success' : 'default'}>
              {hostAccessGranted ? 'Granted' : 'Not granted'}
            </Tag>
            {hostAccessGranted ? (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Revoke chat host access for ${meta.label}`}
                onClick={() => void onRevokeOrigin(provider)}
              >
                Revoke
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                aria-label={`Grant chat host access for ${meta.label}`}
                onClick={() => void onRequestOrigin(provider)}
              >
                Grant access
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
