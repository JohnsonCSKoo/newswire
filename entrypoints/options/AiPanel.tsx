/**
 * AI & Summaries configuration panel.
 * API keys are stored strictly in chrome.storage.local (Secrets), never synced or exported.
 */

import type { NetAdapter, NetResponse } from '@core/adapters';
import { resolveSettings } from '@core/settings';
import type { AiProviderId, Secrets, Settings, SettingsGroupId } from '@core/types';
import {
  DEFAULT_LLAMACPP_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  getProviderOriginPermission,
  isUnencryptedRemoteUrl,
  validateServerBaseUrl,
} from '@features/summarize/permissions';
import { PROVIDER_META, PROVIDER_ORDER, fetchOpenAiModels } from '@features/summarize/providers';
import { Button, Card, Select, Tag, Toggle, pushToast } from '@ui/design-system';
import { useCallback, useEffect, useId, useMemo, useState } from 'preact/hooks';
import { LocalServerHelp, OllamaHelp, readExtensionOrigin } from './OllamaHelp';
import { TopicsSection } from './TopicsSection';
import type { OptionsBridge } from './storage-bridge';

export interface AiPanelProps {
  bridge: OptionsBridge;
  settings: Settings;
  secrets: Secrets;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
  onSaveSecrets: (next: Secrets) => Promise<void>;
  /** Optional custom model-list fetcher (useful in tests). */
  fetchModels?: (opts: {
    baseUrl: string;
    apiKey?: string;
    serverName: string;
    providerId: AiProviderId;
  }) => Promise<string[]>;
}

const PROVIDER_OPTIONS = [
  { value: 'off', label: 'Off' },
  ...PROVIDER_ORDER.map((id) => ({ value: id, label: PROVIDER_META[id].label })),
];

function createBrowserNetAdapter(): NetAdapter {
  return {
    async fetch(req): Promise<NetResponse> {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), req.timeoutMs ?? 15_000);
      try {
        const res = await fetch(req.url, {
          method: req.method ?? 'GET',
          headers: req.headers,
          body: req.body,
          signal: req.signal ?? controller.signal,
        });
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        return {
          status: res.status,
          ok: res.ok,
          url: res.url,
          headers,
          text: () => res.text(),
          json: <T = unknown,>() => res.json() as Promise<T>,
          arrayBuffer: () => res.arrayBuffer(),
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

function isLocalOpenAiProvider(id: AiProviderId | null): id is 'llamacpp' | 'custom' {
  return id === 'llamacpp' || id === 'custom';
}

export function AiPanel({
  bridge,
  settings,
  secrets,
  onUpdateField,
  onSaveSecrets,
  fetchModels,
}: AiPanelProps) {
  const effective = useMemo(() => resolveSettings(settings), [settings]);
  const ai = effective.ai;

  const [permStatus, setPermStatus] = useState<Record<string, boolean>>({});
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Partial<Record<AiProviderId, string>>>({});
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(
    ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
  );
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<
    Partial<Record<'llamacpp' | 'custom', string>>
  >(() => ({
    llamacpp: ai.baseUrls?.llamacpp ?? DEFAULT_LLAMACPP_BASE_URL,
    custom: ai.baseUrls?.custom ?? '',
  }));
  const [urlError, setUrlError] = useState<string | null>(null);
  const [showOllamaHelp, setShowOllamaHelp] = useState(false);
  const [foundModels, setFoundModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const ollamaHelpId = `nw-ollama-help-${useId()}`;

  useEffect(() => {
    setApiKeyDrafts({ ...secrets.apiKeys });
  }, [secrets]);

  useEffect(() => {
    setCustomBaseUrl(ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL);
  }, [ai.ollamaBaseUrl]);

  useEffect(() => {
    setBaseUrlDrafts({
      llamacpp: ai.baseUrls?.llamacpp ?? DEFAULT_LLAMACPP_BASE_URL,
      custom: ai.baseUrls?.custom ?? '',
    });
  }, [ai.baseUrls]);

  const activeProvider: AiProviderId | null = ai.provider === 'off' ? null : ai.provider;

  useEffect(() => {
    setFoundModels([]);
    setModelsError(null);
    setUrlError(null);
  }, [activeProvider]);

  const effectiveBaseUrls = useMemo(
    () => ({
      ...ai.baseUrls,
      llamacpp: baseUrlDrafts.llamacpp ?? DEFAULT_LLAMACPP_BASE_URL,
      custom: baseUrlDrafts.custom ?? '',
    }),
    [ai.baseUrls, baseUrlDrafts],
  );

  const refreshPermissions = useCallback(async () => {
    const status: Record<string, boolean> = {};
    for (const id of PROVIDER_ORDER) {
      const origin = getProviderOriginPermission(id, {
        ollamaBaseUrl: ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
        baseUrls: effectiveBaseUrls,
      });
      if (!origin) {
        status[id] = id === 'chrome-builtin';
      } else {
        status[id] = await bridge.hasPermission({ origins: [origin] });
      }
    }
    setPermStatus(status);
  }, [bridge, ai.ollamaBaseUrl, effectiveBaseUrls]);

  useEffect(() => {
    void refreshPermissions();
  }, [refreshPermissions]);

  const handleRequestOrigin = async (providerId: AiProviderId) => {
    const origin = getProviderOriginPermission(providerId, {
      ollamaBaseUrl: customBaseUrl || DEFAULT_OLLAMA_BASE_URL,
      baseUrls: effectiveBaseUrls,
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
      baseUrls: effectiveBaseUrls,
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

  const handleBaseUrlCommit = (providerId: 'llamacpp' | 'custom', raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setUrlError(providerId === 'custom' ? null : 'Enter an http:// or https:// server address.');
      if (providerId === 'custom') {
        const nextBaseUrls = { ...ai.baseUrls };
        delete nextBaseUrls.custom;
        onUpdateField('ai', 'baseUrls', nextBaseUrls);
      } else {
        setBaseUrlDrafts((prev) => ({ ...prev, llamacpp: DEFAULT_LLAMACPP_BASE_URL }));
        onUpdateField('ai', 'baseUrls', {
          ...ai.baseUrls,
          llamacpp: DEFAULT_LLAMACPP_BASE_URL,
        });
        setUrlError(null);
      }
      return;
    }
    const valid = validateServerBaseUrl(trimmed);
    if (!valid.ok) {
      setUrlError(valid.error);
      return;
    }
    setUrlError(null);
    onUpdateField('ai', 'baseUrls', {
      ...ai.baseUrls,
      [providerId]: valid.url,
    });
  };

  const handleFindModels = async (providerId: 'llamacpp' | 'custom') => {
    const rawUrl = baseUrlDrafts[providerId] ?? '';
    const valid = validateServerBaseUrl(rawUrl);
    if (!valid.ok) {
      setModelsError(valid.error);
      setFoundModels([]);
      return;
    }
    const origin = getProviderOriginPermission(providerId, { customBaseUrl: valid.url });
    if (origin && !(await bridge.hasPermission({ origins: [origin] }))) {
      setModelsError(`Grant access to ${origin} below first.`);
      setFoundModels([]);
      return;
    }
    setModelsLoading(true);
    setModelsError(null);
    setFoundModels([]);
    try {
      const apiKey = (apiKeyDrafts[providerId] ?? secrets.apiKeys[providerId] ?? '').trim();
      const serverName = PROVIDER_META[providerId].label;
      const list = fetchModels
        ? await fetchModels({
            baseUrl: valid.url,
            apiKey: apiKey || undefined,
            serverName,
            providerId,
          })
        : await fetchOpenAiModels(createBrowserNetAdapter(), {
            baseUrl: valid.url,
            apiKey: apiKey || undefined,
            serverName,
            providerId,
            extensionOrigin: readExtensionOrigin(),
          });
      if (list.length === 0) {
        setModelsError(`${serverName} returned no models.`);
      } else {
        setFoundModels(list);
      }
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : 'Could not reach the server.');
    } finally {
      setModelsLoading(false);
    }
  };

  const activeMeta = activeProvider ? PROVIDER_META[activeProvider] : null;
  const activeModel = activeProvider ? (ai.models[activeProvider] ?? '') : '';
  const showSetupHelp = activeProvider === 'ollama' || isLocalOpenAiProvider(activeProvider);
  const activeLocalUrl = isLocalOpenAiProvider(activeProvider)
    ? (baseUrlDrafts[activeProvider] ?? '')
    : '';
  const showCustomHttpWarning =
    activeProvider === 'custom' && isUnencryptedRemoteUrl(activeLocalUrl);
  const showApiKeyRow =
    Boolean(activeMeta?.requiresApiKey) || isLocalOpenAiProvider(activeProvider);

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">AI summaries</h1>
          <p class="nw-opt-subtitle">
            Off until you pick a provider. Chrome&apos;s built-in model runs locally; cloud
            providers receive the text you summarize and, if turned on, story titles and site names
            for topics. API keys stay local, out of sync and exports.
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

        {showSetupHelp && activeProvider ? (
          <>
            <div class="nw-setting-row nw-opt-ollama-help-bar">
              <div class="nw-setting-info">
                <span class="nw-setting-hint">
                  {activeProvider === 'ollama'
                    ? 'Ollama blocks extensions until you allow them.'
                    : activeProvider === 'llamacpp'
                      ? 'Run llama-server with your model, then grant access below.'
                      : 'Use any server that supports OpenAI-style /chat/completions.'}
                </span>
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
              activeProvider === 'ollama' ? (
                <OllamaHelp id={ollamaHelpId} hostAccessGranted={Boolean(permStatus.ollama)} />
              ) : (
                <LocalServerHelp
                  id={ollamaHelpId}
                  provider={activeProvider}
                  hostAccessGranted={Boolean(permStatus[activeProvider])}
                />
              )
            ) : null}
          </>
        ) : null}

        {activeProvider && activeMeta ? (
          <>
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

            {isLocalOpenAiProvider(activeProvider) ? (
              <div class="nw-setting-row nw-setting-row--stacked">
                <div class="nw-setting-info">
                  <span class="nw-setting-label">Server address</span>
                  <span class="nw-setting-hint">
                    {activeProvider === 'llamacpp'
                      ? 'Default port is 9931. Older versions of llama.cpp used 8080.'
                      : 'Accepts addresses with or without /v1 or /chat/completions.'}
                  </span>
                </div>
                <input
                  type="url"
                  class="nw-input nw-opt-text-input"
                  aria-label="Server address"
                  placeholder={
                    activeProvider === 'llamacpp'
                      ? DEFAULT_LLAMACPP_BASE_URL
                      : 'http://localhost:1234/v1'
                  }
                  value={activeLocalUrl}
                  onInput={(e) => {
                    const nextVal = e.currentTarget.value;
                    setBaseUrlDrafts((prev) => ({ ...prev, [activeProvider]: nextVal }));
                    setUrlError(null);
                  }}
                  onChange={(e) => handleBaseUrlCommit(activeProvider, e.currentTarget.value)}
                />
                {urlError ? (
                  <span class="nw-setting-hint nw-opt-inline-error" role="alert">
                    {urlError}
                  </span>
                ) : null}
                {showCustomHttpWarning ? (
                  <span class="nw-setting-hint nw-opt-inline-warning" role="alert">
                    This address uses http:// and is not this computer or a private network address.
                    Text and any API key travel unencrypted.
                  </span>
                ) : null}
              </div>
            ) : null}

            <div class="nw-setting-row nw-setting-row--stacked">
              <div class="nw-setting-info">
                <span class="nw-setting-label">Model ({activeMeta.label})</span>
                <span class="nw-setting-hint">
                  {isLocalOpenAiProvider(activeProvider)
                    ? 'Optional. Leave blank to use the first model returned by the server.'
                    : `Leave blank to use default (${activeMeta.defaultModel}).`}
                </span>
              </div>
              <div class="nw-opt-key-row">
                <input
                  type="text"
                  class="nw-input nw-opt-text-input"
                  aria-label="Model override"
                  placeholder={
                    isLocalOpenAiProvider(activeProvider)
                      ? 'Optional (auto-detected)'
                      : activeMeta.defaultModel
                  }
                  value={activeModel}
                  onChange={(e) => {
                    const nextModels = {
                      ...ai.models,
                      [activeProvider]: e.currentTarget.value.trim(),
                    };
                    onUpdateField('ai', 'models', nextModels);
                  }}
                />
                {isLocalOpenAiProvider(activeProvider) ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={modelsLoading}
                    onClick={() => void handleFindModels(activeProvider)}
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
                <div class="nw-opt-model-choices" role="group" aria-label="Available models">
                  {foundModels.map((modelId) => (
                    <Button
                      key={modelId}
                      size="sm"
                      variant={activeModel === modelId ? 'primary' : 'secondary'}
                      onClick={() =>
                        onUpdateField('ai', 'models', {
                          ...ai.models,
                          [activeProvider]: modelId,
                        })
                      }
                    >
                      {modelId}
                    </Button>
                  ))}
                </div>
              ) : null}
            </div>

            {showApiKeyRow ? (
              <div class="nw-setting-row nw-setting-row--stacked">
                <div class="nw-setting-info">
                  <span class="nw-setting-label">
                    {isLocalOpenAiProvider(activeProvider)
                      ? `${activeMeta.label} API key (optional)`
                      : `${activeMeta.label} API key`}
                  </span>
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
                      placeholder={
                        isLocalOpenAiProvider(activeProvider) ? 'Optional API key' : 'Enter API key'
                      }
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
                      placeholder={
                        isLocalOpenAiProvider(activeProvider) ? 'Optional API key' : 'Enter API key'
                      }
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
              baseUrls: effectiveBaseUrls,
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
                    {origin ??
                      (id === 'custom'
                        ? 'Enter a server address above'
                        : 'On-device (no host permission required)')}
                  </span>
                </div>
                <div class="nw-opt-perm-actions">
                  {id === 'custom' && !origin ? null : (
                    <Tag tone={granted ? 'success' : 'default'}>
                      {origin ? (granted ? 'Granted' : 'Not granted') : 'Local'}
                    </Tag>
                  )}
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

      <TopicsSection ai={ai} onUpdateField={onUpdateField} />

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
            <span class="nw-setting-label">Thread detail</span>
            <span class="nw-setting-hint">
              Quick reads part of every discussion. Full reads more and takes longer. Auto uses
              quick for local models.
            </span>
          </div>
          <Select
            aria-label="Thread detail"
            value={ai.threadDetail}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'quick', label: 'Quick' },
              { value: 'full', label: 'Full' },
            ]}
            onChange={(v) => onUpdateField('ai', 'threadDetail', v)}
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
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Show saved summaries</span>
            <span class="nw-setting-hint">
              Open saved summaries by default when you open a story or thread.
            </span>
          </div>
          <Toggle
            checked={ai.showSavedSummaries}
            aria-label="Show saved summaries"
            onChange={(v) => onUpdateField('ai', 'showSavedSummaries', v)}
          />
        </div>
      </section>
    </div>
  );
}
