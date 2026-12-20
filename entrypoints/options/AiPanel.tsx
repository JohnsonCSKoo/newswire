/**
 * AI & Summaries configuration panel.
 * API keys are stored strictly in chrome.storage.local (Secrets), never synced or exported.
 */

import { resolveSettings } from '@core/settings';
import type { AiProviderId, Secrets, Settings, SettingsGroupId } from '@core/types';
import {
  DEFAULT_OLLAMA_BASE_URL,
  getProviderOriginPermission,
} from '@features/summarize/permissions';
import { PROVIDER_META, PROVIDER_ORDER } from '@features/summarize/providers';
import { Button, Card, Select, Tag, Toggle, pushToast } from '@ui/design-system';
import { useCallback, useEffect, useId, useMemo, useState } from 'preact/hooks';
import { OllamaHelp } from './OllamaHelp';
import type { OptionsBridge } from './storage-bridge';

export interface AiPanelProps {
  bridge: OptionsBridge;
  settings: Settings;
  secrets: Secrets;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
  onSaveSecrets: (next: Secrets) => Promise<void>;
}

const PROVIDER_OPTIONS = [
  { value: 'off', label: 'Off' },
  ...PROVIDER_ORDER.map((id) => ({ value: id, label: PROVIDER_META[id].label })),
];

export function AiPanel({ bridge, settings, secrets, onUpdateField, onSaveSecrets }: AiPanelProps) {
  const effective = useMemo(() => resolveSettings(settings), [settings]);
  const ai = effective.ai;

  const [permStatus, setPermStatus] = useState<Record<string, boolean>>({});
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Partial<Record<AiProviderId, string>>>({});
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(
    ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
  );
  const [showOllamaHelp, setShowOllamaHelp] = useState(false);
  const ollamaHelpId = `nw-ollama-help-${useId()}`;

  useEffect(() => {
    setApiKeyDrafts({ ...secrets.apiKeys });
  }, [secrets]);

  useEffect(() => {
    setCustomBaseUrl(ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL);
  }, [ai.ollamaBaseUrl]);

  const refreshPermissions = useCallback(async () => {
    const status: Record<string, boolean> = {};
    for (const id of PROVIDER_ORDER) {
      const origin = getProviderOriginPermission(id, {
        ollamaBaseUrl: ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
      });
      if (!origin) {
        status[id] = true;
      } else {
        status[id] = await bridge.hasPermission({ origins: [origin] });
      }
    }
    setPermStatus(status);
  }, [bridge, ai.ollamaBaseUrl]);

  useEffect(() => {
    void refreshPermissions();
  }, [refreshPermissions]);

  const handleRequestOrigin = async (providerId: AiProviderId) => {
    const origin = getProviderOriginPermission(providerId, {
      ollamaBaseUrl: customBaseUrl || DEFAULT_OLLAMA_BASE_URL,
    });
    if (!origin) return;
    const granted = await bridge.requestPermission({ origins: [origin] });
    setPermStatus((prev) => ({ ...prev, [providerId]: granted }));
    pushToast({
      message: granted ? `Granted access to ${origin}` : `Permission denied for ${origin}`,
      tone: granted ? 'success' : 'danger',
    });
  };

  const handleRevokeOrigin = async (providerId: AiProviderId) => {
    const origin = getProviderOriginPermission(providerId, {
      ollamaBaseUrl: customBaseUrl || DEFAULT_OLLAMA_BASE_URL,
    });
    if (!origin) return;
    const removed = await bridge.removePermission({ origins: [origin] });
    if (removed) {
      setPermStatus((prev) => ({ ...prev, [providerId]: false }));
      pushToast({ message: `Revoked access to ${origin}` });
    }
  };

  const handleSaveApiKey = async (providerId: AiProviderId) => {
    const val = (apiKeyDrafts[providerId] ?? '').trim();
    const nextKeys: Partial<Record<AiProviderId, string>> = { ...secrets.apiKeys };
    if (val) {
      nextKeys[providerId] = val;
    } else {
      delete nextKeys[providerId];
    }
    await onSaveSecrets({ apiKeys: nextKeys });
    pushToast({
      message: val
        ? `Saved ${PROVIDER_META[providerId].label} API key locally`
        : `Cleared ${PROVIDER_META[providerId].label} API key`,
      tone: 'success',
    });
  };

  const handleClearApiKey = async (providerId: AiProviderId) => {
    const nextKeys: Partial<Record<AiProviderId, string>> = { ...secrets.apiKeys };
    delete nextKeys[providerId];
    setApiKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
    await onSaveSecrets({ apiKeys: nextKeys });
    pushToast({ message: `Cleared ${PROVIDER_META[providerId].label} API key` });
  };

  const activeProvider: AiProviderId | null = ai.provider === 'off' ? null : ai.provider;
  const activeMeta = activeProvider ? PROVIDER_META[activeProvider] : null;
  const activeModel = activeProvider ? (ai.models[activeProvider] ?? '') : '';

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">AI summaries</h1>
          <p class="nw-opt-subtitle">
            Off until you pick a provider. Chrome&apos;s built-in model runs locally; cloud
            providers receive the text you summarize. API keys stay local, out of sync and exports.
          </p>
        </div>
      </div>

      <section class="nw-setting-group" aria-label="Summary provider">
        <div class="nw-setting-group__head">Provider &amp; model</div>

        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Summary provider</span>
            <span class="nw-setting-hint">
              {activeMeta
                ? activeMeta.privacyNote
                : 'Summaries are disabled until you choose a provider.'}
            </span>
          </div>
          <Select
            aria-label="Summary provider"
            value={ai.provider}
            options={PROVIDER_OPTIONS}
            onChange={(v) => onUpdateField('ai', 'provider', v)}
          />
        </div>

        {activeProvider === 'ollama' ? (
          <>
            <div class="nw-setting-row nw-opt-ollama-help-bar">
              <div class="nw-setting-info">
                <span class="nw-setting-hint">Ollama blocks extensions until you allow them.</span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                aria-expanded={showOllamaHelp}
                aria-controls={ollamaHelpId}
                onClick={() => setShowOllamaHelp((open) => !open)}
              >
                Setup help
              </Button>
            </div>
            {showOllamaHelp ? (
              <OllamaHelp id={ollamaHelpId} hostAccessGranted={Boolean(permStatus.ollama)} />
            ) : null}
          </>
        ) : null}

        {activeProvider && activeMeta ? (
          <>
            <div class="nw-setting-row">
              <div class="nw-setting-info">
                <span class="nw-setting-label">Model ({activeMeta.label})</span>
                <span class="nw-setting-hint">
                  Leave blank to use default ({activeMeta.defaultModel}).
                </span>
              </div>
              <input
                type="text"
                class="nw-input nw-opt-text-input"
                aria-label="Model override"
                placeholder={activeMeta.defaultModel}
                value={activeModel}
                onChange={(e) => {
                  const nextModels = {
                    ...ai.models,
                    [activeProvider]: e.currentTarget.value.trim(),
                  };
                  onUpdateField('ai', 'models', nextModels);
                }}
              />
            </div>

            {activeProvider === 'ollama' ? (
              <div class="nw-setting-row">
                <div class="nw-setting-info">
                  <span class="nw-setting-label">Base URL</span>
                  <span class="nw-setting-hint">Address of your Ollama server.</span>
                </div>
                <input
                  type="url"
                  class="nw-input nw-opt-text-input"
                  aria-label="Ollama base URL"
                  placeholder={DEFAULT_OLLAMA_BASE_URL}
                  value={customBaseUrl}
                  onInput={(e) => setCustomBaseUrl(e.currentTarget.value)}
                  onChange={(e) =>
                    onUpdateField(
                      'ai',
                      'ollamaBaseUrl',
                      e.currentTarget.value.trim() || DEFAULT_OLLAMA_BASE_URL,
                    )
                  }
                />
              </div>
            ) : null}

            {activeMeta.requiresApiKey ? (
              <div class="nw-setting-row nw-setting-row--stacked">
                <div class="nw-setting-info">
                  <span class="nw-setting-label">{activeMeta.label} API key</span>
                  <span class="nw-setting-hint">
                    Stored in chrome.storage.local only; never synced or included in backups.
                  </span>
                </div>
                <div class="nw-opt-key-row">
                  {revealedKeys[activeProvider] ? (
                    <input
                      type="text"
                      class="nw-input nw-opt-key-input"
                      aria-label={`${activeMeta.label} API key`}
                      data-testid="ai-api-key-input"
                      placeholder="Enter API key"
                      value={apiKeyDrafts[activeProvider] ?? ''}
                      onInput={(e) =>
                        setApiKeyDrafts((prev) => ({
                          ...prev,
                          [activeProvider]: e.currentTarget.value,
                        }))
                      }
                    />
                  ) : (
                    <input
                      type="password"
                      class="nw-input nw-opt-key-input"
                      aria-label={`${activeMeta.label} API key`}
                      data-testid="ai-api-key-input"
                      placeholder="Enter API key"
                      value={apiKeyDrafts[activeProvider] ?? ''}
                      onInput={(e) =>
                        setApiKeyDrafts((prev) => ({
                          ...prev,
                          [activeProvider]: e.currentTarget.value,
                        }))
                      }
                    />
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setRevealedKeys((prev) => ({
                        ...prev,
                        [activeProvider]: !prev[activeProvider],
                      }))
                    }
                  >
                    {revealedKeys[activeProvider] ? 'Hide' : 'Show'}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => void handleSaveApiKey(activeProvider)}
                  >
                    Save key
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void handleClearApiKey(activeProvider)}
                  >
                    Clear
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      {/* Host permissions per provider */}
      <Card as="section" aria-label="Provider host permissions">
        <div class="nw-opt-sync-head">
          <div>
            <strong>Provider host access</strong>
            <span class="nw-setting-hint">
              Cloud and local hosts are optional permissions requested only when needed.
            </span>
          </div>
        </div>
        <div class="nw-opt-perm-list">
          {PROVIDER_ORDER.map((id) => {
            const meta = PROVIDER_META[id];
            const origin = getProviderOriginPermission(id, {
              ollamaBaseUrl: customBaseUrl || DEFAULT_OLLAMA_BASE_URL,
            });
            const granted = Boolean(permStatus[id]);
            const hasKey = Boolean(secrets.apiKeys[id]);

            return (
              <div key={id} class="nw-opt-perm-row">
                <div class="nw-setting-info">
                  <span class="nw-setting-label">
                    {meta.label}{' '}
                    {meta.requiresApiKey ? (
                      <Tag tone={hasKey ? 'success' : 'default'}>
                        {hasKey ? 'Key saved' : 'No key'}
                      </Tag>
                    ) : null}
                  </span>
                  <span class="nw-setting-hint">
                    {origin ?? 'On-device (no host permission required)'}
                  </span>
                </div>
                <div class="nw-opt-perm-actions">
                  <Tag tone={granted ? 'success' : 'default'}>
                    {origin ? (granted ? 'Granted' : 'Not granted') : 'Local'}
                  </Tag>
                  {origin ? (
                    granted ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleRevokeOrigin(id)}
                      >
                        Revoke
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleRequestOrigin(id)}
                      >
                        Grant access
                      </Button>
                    )
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Summary behavior */}
      <section class="nw-setting-group" aria-label="Summary behavior">
        <div class="nw-setting-group__head">Behavior</div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Summary length</span>
          </div>
          <Select
            aria-label="Summary length"
            value={ai.summaryLength}
            options={[
              { value: 'short', label: 'Short' },
              { value: 'medium', label: 'Medium' },
              { value: 'long', label: 'Long' },
            ]}
            onChange={(v) => onUpdateField('ai', 'summaryLength', v)}
          />
        </div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Cache summaries locally</span>
            <span class="nw-setting-hint">Reuse a summary until the text changes.</span>
          </div>
          <Toggle
            checked={ai.cacheSummaries}
            aria-label="Cache summaries locally"
            onChange={(v) => onUpdateField('ai', 'cacheSummaries', v)}
          />
        </div>
      </section>
    </div>
  );
}
