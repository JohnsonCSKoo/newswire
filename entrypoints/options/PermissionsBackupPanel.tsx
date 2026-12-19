/**
 * Permissions audit, HN CSP header mode selector, and Settings Backup export/import.
 */

import { defaultSettings, importSettings, serializeSettingsBackup } from '@core/settings';
import type { Settings } from '@core/types';
import type { CspMode } from '@features/reader/csp-mode';
import { Button, Card, EmptyState, Select, Tag, pushToast } from '@ui/design-system';
import { useCallback, useEffect, useState } from 'preact/hooks';
import type { GrantedPermissions, OptionsBridge } from './storage-bridge';

export interface PermissionsBackupPanelProps {
  bridge: OptionsBridge;
  settings: Settings;
  onReplaceSettings: (next: Settings) => Promise<void>;
}

const REQUIRED_ORIGINS = new Set([
  'https://news.ycombinator.com/*',
  'https://hn.algolia.com/*',
  'https://hacker-news.firebaseio.com/*',
]);

const REQUIRED_PERMS = new Set([
  'storage',
  'unlimitedStorage',
  'alarms',
  'offscreen',
  'notifications',
  'sidePanel',
  'declarativeNetRequestWithHostAccess',
]);

export function PermissionsBackupPanel({
  bridge,
  settings,
  onReplaceSettings,
}: PermissionsBackupPanelProps) {
  const [granted, setGranted] = useState<GrantedPermissions>({ permissions: [], origins: [] });
  const [cspMode, setCspMode] = useState<CspMode>('media');
  const [exportJson, setExportJson] = useState<string>('');
  const [importText, setImportText] = useState<string>('');
  const [importError, setImportError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [perms, mode] = await Promise.all([bridge.getPermissions(), bridge.getCspMode()]);
    setGranted(perms);
    setCspMode(mode);
  }, [bridge]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const optionalOrigins = granted.origins.filter((o) => !REQUIRED_ORIGINS.has(o));
  const optionalPerms = granted.permissions.filter((p) => !REQUIRED_PERMS.has(p));

  const handleRequestArticleAccess = async () => {
    const ok = await bridge.requestPermission({ origins: ['https://*/*', 'http://*/*'] });
    pushToast({
      message: ok ? 'Granted broad HTTPS article access' : 'Permission request declined',
      tone: ok ? 'success' : 'danger',
    });
    await refresh();
  };

  const handleRevokeOrigin = async (origin: string) => {
    const ok = await bridge.removePermission({ origins: [origin] });
    if (ok) {
      pushToast({ message: `Revoked ${origin}` });
      await refresh();
    }
  };

  const handleRevokePerm = async (permission: string) => {
    const ok = await bridge.removePermission({ permissions: [permission] });
    if (ok) {
      pushToast({ message: `Revoked ${permission}` });
      await refresh();
    }
  };

  const handleCspChange = async (next: string) => {
    const mode = next as CspMode;
    setCspMode(mode);
    const res = await bridge.setCspMode(mode);
    pushToast({
      message: `HN CSP mode set to ${mode} (${res.enabled.length} ruleset active)`,
      tone: 'success',
    });
  };

  const handleExport = () => {
    const json = serializeSettingsBackup(settings, Date.now());
    setExportJson(json);
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(json).catch(() => {});
    }
    pushToast({
      message: 'Settings exported (API keys excluded)',
      tone: 'success',
    });
  };

  const handleDownloadExport = () => {
    const json = serializeSettingsBackup(settings, Date.now());
    setExportJson(json);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'newswire-settings.json';
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ message: 'Settings exported to newswire-settings.json', tone: 'success' });
  };

  const handleImport = async () => {
    setImportError(null);
    const res = importSettings(importText, Date.now());
    if (!res.ok) {
      setImportError(res.errors.map((e) => e.message).join(' '));
      return;
    }
    await onReplaceSettings(res.value);
    setImportText('');
    pushToast({ message: 'Settings imported successfully', tone: 'success' });
  };

  const handleResetAll = async () => {
    await onReplaceSettings(defaultSettings(Date.now()));
    pushToast({ message: 'All settings reset to defaults' });
  };

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">Permissions &amp; backup</h1>
          <p class="nw-opt-subtitle">Site access, page security rules, and a settings backup.</p>
        </div>
      </div>

      {/* Optional Permissions Audit */}
      <section class="nw-setting-group" aria-label="Optional permissions">
        <div class="nw-setting-group__head">
          <span>Granted optional permissions</span>
          <Button size="sm" variant="secondary" onClick={() => void handleRequestArticleAccess()}>
            Allow article sites
          </Button>
        </div>

        {optionalOrigins.length === 0 && optionalPerms.length === 0 ? (
          <div class="nw-opt-pad">
            <EmptyState
              heading="No optional permissions granted"
              body="Newswire only accesses news.ycombinator.com, hn.algolia.com, and hacker-news.firebaseio.com by default."
            />
          </div>
        ) : (
          <>
            {optionalOrigins.map((origin) => (
              <div key={origin} class="nw-setting-row">
                <div class="nw-setting-info">
                  <span class="nw-setting-label nw-mono">{origin}</span>
                  <span class="nw-setting-hint">Optional host permission</span>
                </div>
                <Button size="sm" variant="danger" onClick={() => void handleRevokeOrigin(origin)}>
                  Revoke
                </Button>
              </div>
            ))}
            {optionalPerms.map((perm) => (
              <div key={perm} class="nw-setting-row">
                <div class="nw-setting-info">
                  <span class="nw-setting-label nw-mono">{perm}</span>
                  <span class="nw-setting-hint">Optional browser permission</span>
                </div>
                <Button size="sm" variant="danger" onClick={() => void handleRevokePerm(perm)}>
                  Revoke
                </Button>
              </div>
            ))}
          </>
        )}
      </section>

      {/* HN CSP Header Mode */}
      <section class="nw-setting-group" aria-label="HN CSP header mode">
        <div class="nw-setting-group__head">Hacker News page security rules</div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Header relaxation ruleset</span>
            <span class="nw-setting-hint">
              Narrow (media) relaxes only images/fonts/media. Frames (opt-in) also allows HTTPS
              iframes in split view.
            </span>
          </div>
          <Select
            aria-label="HN CSP header mode"
            value={cspMode}
            options={[
              { value: 'media', label: 'Narrow (media — default)' },
              { value: 'media+frames', label: 'Frames (media + HTTPS iframes, opt-in)' },
              { value: 'off', label: 'Off (leave HN CSP unchanged)' },
            ]}
            onChange={(v) => void handleCspChange(v)}
          />
        </div>
      </section>

      {/* Settings Backup Export / Import */}
      <Card as="section" aria-label="Settings backup">
        <div class="nw-opt-sync-head">
          <div>
            <strong>Settings backup</strong>
            <span class="nw-setting-hint">
              Exports overrides and custom presets. API keys are excluded from exports.
            </span>
          </div>
          <Tag tone="success">No secrets exported</Tag>
        </div>

        <div class="nw-opt-head-actions" style={{ marginTop: '12px' }}>
          <Button variant="primary" size="sm" onClick={handleExport}>
            Export settings JSON
          </Button>
          <Button variant="secondary" size="sm" onClick={handleDownloadExport}>
            Download JSON file
          </Button>
          <Button variant="danger" size="sm" onClick={() => void handleResetAll()}>
            Reset all settings
          </Button>
        </div>

        {exportJson ? (
          <div class="nw-opt-io-box">
            <label class="nw-setting-label" for="nw-export-output">
              Exported settings JSON
            </label>
            <textarea
              id="nw-export-output"
              data-testid="settings-export-json"
              class="nw-textarea nw-mono"
              rows={8}
              readOnly
              value={exportJson}
            />
          </div>
        ) : null}

        <div class="nw-opt-io-box">
          <label class="nw-setting-label" for="nw-import-input">
            Import settings JSON
          </label>
          <textarea
            id="nw-import-input"
            class="nw-textarea nw-mono"
            rows={5}
            placeholder='Paste a "newswire.settings" JSON backup here'
            value={importText}
            onInput={(e) => {
              setImportText(e.currentTarget.value);
              setImportError(null);
            }}
          />
          {importError ? (
            <div class="nw-opt-alert nw-opt-alert--danger" role="alert">
              {importError}
            </div>
          ) : null}
          <div class="nw-opt-head-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={!importText.trim()}
              onClick={() => void handleImport()}
            >
              Import settings
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
