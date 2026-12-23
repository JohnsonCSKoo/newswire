/**
 * AI summaries & Ask AI configuration panel.
 * API keys are stored strictly in chrome.storage.local (Secrets), never synced or exported.
 */

import type { NetAdapter, NetResponse } from '@core/adapters';
import { resolveSettings } from '@core/settings';
import type { AiProviderId, Secrets, Settings, SettingsGroupId } from '@core/types';
import {
  DEFAULT_LLAMACPP_BASE_URL,
  DEFAULT_OLLAMA_BASE_URL,
  getProviderOriginPermission,
  validateServerBaseUrl,
} from '@features/summarize/permissions';
import { PROVIDER_META, PROVIDER_ORDER, fetchOpenAiModels } from '@features/summarize/providers';
import { Button, Card, Select, Tag, Toggle, pushToast } from '@ui/design-system';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { readExtensionOrigin } from './OllamaHelp';
import { ProviderConfigRows } from './ProviderConfigRows';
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

const CHAT_PROVIDER_OPTIONS = [
  { value: 'same', label: 'Same as summaries' },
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
  const [customBaseUrl, setCustomBaseUrl] = useState<string>(
    ai.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL,
  );
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<
    Partial<Record<'llamacpp' | 'custom', string>>
  >(() => ({
    llamacpp: ai.baseUrls?.llamacpp ?? DEFAULT_LLAMACPP_BASE_URL,
    custom: ai.baseUrls?.custom ?? '',
  }));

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
  const chatProviderId: AiProviderId | null = ai.chatProvider === 'same' ? null : ai.chatProvider;
  const effectiveChatProvider: AiProviderId | null = chatProviderId ?? activeProvider;
  const chatUsesDifferentProvider = Boolean(chatProviderId && chatProviderId !== activeProvider);

  const effectiveBaseUrls = useMemo(
    () => ({
      ...ai.baseUrls,
      llamacpp: baseUrlDrafts.llamacpp ?? DEFAULT_LLAMACPP_BASE_URL,
      custom: baseUrlDrafts.custom ?? '',
    }),
    [ai.baseUrls, baseUrlDrafts],
  );

  const originFor = useCallback(
    (id: AiProviderId) =>
      getProviderOriginPermission(id, {
        ollamaBaseUrl: customBaseUrl || DEFAULT_OLLAMA_BASE_URL,
        baseUrls: effectiveBaseUrls,
      }),
    [customBaseUrl, effectiveBaseUrls],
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
    const origin = originFor(providerId);
    if (!origin) return;
    const granted = await bridge.requestPermission({ origins: [origin] });
    setPermStatus((prev) => ({ ...prev, [providerId]: granted }));
    pushToast({
      message: granted ? `Granted access to ${origin}` : `Permission denied for ${origin}`,
      tone: granted ? 'success' : 'danger',
    });
  };

  const handleRevokeOrigin = async (providerId: AiProviderId) => {
    const origin = originFor(providerId);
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

  const handleOllamaBaseUrlCommit = (raw: string) => {
    onUpdateField('ai', 'ollamaBaseUrl', raw.trim() || DEFAULT_OLLAMA_BASE_URL);
  };

  const handleLocalBaseUrlCommit = (
    providerId: 'llamacpp' | 'custom',
    raw: string,
  ): string | null => {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (providerId === 'custom') {
        const nextBaseUrls = { ...ai.baseUrls };
        delete nextBaseUrls.custom;
        onUpdateField('ai', 'baseUrls', nextBaseUrls);
        return null;
      }
      setBaseUrlDrafts((prev) => ({ ...prev, llamacpp: DEFAULT_LLAMACPP_BASE_URL }));
      onUpdateField('ai', 'baseUrls', {
        ...ai.baseUrls,
        llamacpp: DEFAULT_LLAMACPP_BASE_URL,
      });
      return null;
    }
    const valid = validateServerBaseUrl(trimmed);
    if (!valid.ok) {
      return valid.error;
    }
    onUpdateField('ai', 'baseUrls', {
      ...ai.baseUrls,
      [providerId]: valid.url,
    });
    return null;
  };

  const handleFindModels = async (providerId: 'llamacpp' | 'custom'): Promise<string[]> => {
    const rawUrl = baseUrlDrafts[providerId] ?? '';
    const valid = validateServerBaseUrl(rawUrl);
    if (!valid.ok) {
      throw new Error(valid.error);
    }
    const origin = getProviderOriginPermission(providerId, { customBaseUrl: valid.url });
    if (origin && !(await bridge.hasPermission({ origins: [origin] }))) {
      throw new Error(`Grant access to ${origin} below first.`);
    }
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
      throw new Error(`${serverName} returned no models.`);
    }
    return list;
  };

  const activeMeta = activeProvider ? PROVIDER_META[activeProvider] : null;
  const activeModel = activeProvider ? (ai.models[activeProvider] ?? '') : '';

  const chatMeta = chatProviderId ? PROVIDER_META[chatProviderId] : null;
  const chatModel = chatProviderId ? (ai.chatModels[chatProviderId] ?? '') : '';
  const chatModelFallback = chatProviderId
    ? ai.models[chatProviderId]?.trim() || PROVIDER_META[chatProviderId].defaultModel
    : '';
  const chatProviderHint =
    ai.chatProvider === 'same'
      ? activeProvider === 'chrome-builtin'
        ? 'Questions use the same built-in model, which reads the text once for the first question.'
        : 'Right after a summary, the model can continue from the text it just read, so the first answer is quicker.'
      : chatUsesDifferentProvider
        ? `It reads the text once itself. ${chatMeta?.privacyNote ?? ''}`
        : 'It reads the text once itself. Uses the server address and key from above with its own model.';

  const chatMissingIssues = useMemo(() => {
    if (!ai.useChat) return { items: [] as string[], needsPermission: false };
    if (!effectiveChatProvider) {
      return {
        items: ['Choose a summary provider above or pick a chat provider here to use Ask AI.'],
        needsPermission: false,
      };
    }
    const meta = PROVIDER_META[effectiveChatProvider];
    const items: string[] = [];
    let needsPermission = false;

    if (effectiveChatProvider === 'custom') {
      const valid = validateServerBaseUrl(baseUrlDrafts.custom ?? '');
      if (!valid.ok) {
        items.push('Enter a server address for Custom server to use Ask AI.');
      }
    }

    if (meta.requiresApiKey && !secrets.apiKeys[effectiveChatProvider]) {
      const article = /^[aeiou]/i.test(meta.label) ? 'an' : 'a';
      items.push(`Save ${article} ${meta.label} API key to use Ask AI.`);
    }

    const origin = originFor(effectiveChatProvider);
    if (origin && !permStatus[effectiveChatProvider]) {
      needsPermission = true;
      items.push(`Grant host access for ${meta.label} (${origin}) to use Ask AI.`);
    }

    return { items, needsPermission };
  }, [
    ai.useChat,
    baseUrlDrafts.custom,
    effectiveChatProvider,
    originFor,
    permStatus,
    secrets.apiKeys,
  ]);

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">AI summaries &amp; Ask AI</h1>
          <p class="nw-opt-subtitle">
            Off until you pick a provider. Chrome&apos;s built-in model runs locally. Other
            providers receive the article or thread text you summarize, your Ask AI questions, and
            story titles for topics if turned on. API keys stay local, out of sync and exports.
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

        {activeProvider ? (
          <ProviderConfigRows
            provider={activeProvider}
            scope="summary"
            modelValue={activeModel}
            onModelChange={(value) =>
              onUpdateField('ai', 'models', {
                ...ai.models,
                [activeProvider]: value,
              })
            }
            ollamaBaseUrl={customBaseUrl}
            onOllamaBaseUrlInput={setCustomBaseUrl}
            onOllamaBaseUrlCommit={handleOllamaBaseUrlCommit}
            localBaseUrl={
              activeProvider === 'llamacpp' || activeProvider === 'custom'
                ? (baseUrlDrafts[activeProvider] ?? '')
                : ''
            }
            onLocalBaseUrlInput={(p, val) => setBaseUrlDrafts((prev) => ({ ...prev, [p]: val }))}
            onLocalBaseUrlCommit={handleLocalBaseUrlCommit}
            apiKeyDraft={apiKeyDrafts[activeProvider] ?? ''}
            onApiKeyDraftChange={(p, val) => setApiKeyDrafts((prev) => ({ ...prev, [p]: val }))}
            onSaveApiKey={handleSaveApiKey}
            onClearApiKey={handleClearApiKey}
            hostAccessGranted={Boolean(permStatus[activeProvider])}
            hostOrigin={originFor(activeProvider)}
            onRequestOrigin={handleRequestOrigin}
            onRevokeOrigin={handleRevokeOrigin}
            onFindModels={handleFindModels}
          />
        ) : null}
      </section>

      <section class="nw-setting-group" aria-label="Ask AI">
        <div class="nw-setting-group__head">Ask AI</div>

        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Ask AI</span>
            <span class="nw-setting-hint">
              Ask questions about an article or thread. Sends its text and your questions to the
              chosen chat provider.
            </span>
          </div>
          <Toggle
            checked={ai.useChat}
            aria-label="Ask AI"
            onChange={(v) => onUpdateField('ai', 'useChat', v)}
          />
        </div>

        {ai.useChat ? (
          <>
            <div class="nw-setting-row">
              <div class="nw-setting-info">
                <span class="nw-setting-label">Chat provider</span>
                <span class="nw-setting-hint">{chatProviderHint}</span>
              </div>
              <Select
                aria-label="Chat provider"
                value={ai.chatProvider}
                options={CHAT_PROVIDER_OPTIONS}
                onChange={(v) => onUpdateField('ai', 'chatProvider', v)}
              />
            </div>

            {chatProviderId ? (
              <ProviderConfigRows
                provider={chatProviderId}
                scope="chat"
                showConnectionFields={chatUsesDifferentProvider}
                showHostAccess={chatUsesDifferentProvider}
                modelValue={chatModel}
                modelFallback={chatModelFallback}
                onModelChange={(value) =>
                  onUpdateField('ai', 'chatModels', {
                    ...ai.chatModels,
                    [chatProviderId]: value,
                  })
                }
                ollamaBaseUrl={customBaseUrl}
                onOllamaBaseUrlInput={setCustomBaseUrl}
                onOllamaBaseUrlCommit={handleOllamaBaseUrlCommit}
                localBaseUrl={
                  chatProviderId === 'llamacpp' || chatProviderId === 'custom'
                    ? (baseUrlDrafts[chatProviderId] ?? '')
                    : ''
                }
                onLocalBaseUrlInput={(p, val) =>
                  setBaseUrlDrafts((prev) => ({ ...prev, [p]: val }))
                }
                onLocalBaseUrlCommit={handleLocalBaseUrlCommit}
                apiKeyDraft={apiKeyDrafts[chatProviderId] ?? ''}
                onApiKeyDraftChange={(p, val) => setApiKeyDrafts((prev) => ({ ...prev, [p]: val }))}
                onSaveApiKey={handleSaveApiKey}
                onClearApiKey={handleClearApiKey}
                hostAccessGranted={Boolean(permStatus[chatProviderId])}
                hostOrigin={originFor(chatProviderId)}
                onRequestOrigin={handleRequestOrigin}
                onRevokeOrigin={handleRevokeOrigin}
                onFindModels={handleFindModels}
              />
            ) : null}

            {chatMissingIssues.items.length > 0 ? (
              <div class="nw-setting-row nw-opt-chat-notice" role="status">
                <div class="nw-opt-alert nw-opt-alert--warn nw-opt-chat-notice__box">
                  <div class="nw-opt-chat-notice__text">
                    {chatMissingIssues.items.map((msg) => (
                      <span key={msg}>{msg}</span>
                    ))}
                  </div>
                  {chatMissingIssues.needsPermission &&
                  effectiveChatProvider &&
                  !chatUsesDifferentProvider ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleRequestOrigin(effectiveChatProvider)}
                    >
                      Grant access
                    </Button>
                  ) : null}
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
            const origin = originFor(id);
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
