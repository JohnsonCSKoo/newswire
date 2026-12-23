// @vitest-environment jsdom
import { defaultSettings, serializeSettingsBackup } from '@core/settings';
import type { CacheEntry, Settings, StorageReport } from '@core/types';
import { ToastHost, clearToasts } from '@ui/design-system';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiPanel } from './AiPanel';
import {
  OllamaHelp,
  detectOllamaPlatform,
  getExtensionOrigin,
  getOllamaCommands,
  readExtensionOrigin,
} from './OllamaHelp';
import { OptionsApp } from './OptionsApp';
import { createMemoryOptionsBridge, type OptionsBridge } from './storage-bridge';

let container: HTMLDivElement;

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(node: Parameters<typeof render>[0]): Promise<void> {
  await act(async () => {
    render(node, container);
  });
  await flushMicrotasks();
}

function clickButtonByText(root: ParentNode, text: string): HTMLButtonElement {
  const buttons = [...root.querySelectorAll('button')];
  const match = buttons.find((b) => b.textContent?.trim() === text);
  if (!match) {
    throw new Error(
      `Button "${text}" not found. Available: ${buttons.map((b) => b.textContent?.trim()).join(', ')}`,
    );
  }
  act(() => {
    match.click();
  });
  return match;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  clearToasts();
});

afterEach(() => {
  act(() => {
    render(null, container);
  });
  container.remove();
  clearToasts();
});

describe('OptionsApp', () => {
  it('renders all 7 tabs and switches between them cleanly', async () => {
    const bridge = createMemoryOptionsBridge();
    await mount(
      <>
        <OptionsApp bridge={bridge} />
        <ToastHost />
      </>,
    );

    const tabLabels = [
      'Presets & Appearance',
      'Settings (All Groups)',
      'Offline Cache',
      'AI & Summaries',
      'Filters & Lists',
      'Keyboard',
      'Permissions & Backup',
    ];

    for (const label of tabLabels) {
      clickButtonByText(container, label);
      await flushMicrotasks();
      const tab = [...container.querySelectorAll('[role="tab"]')].find(
        (el) => el.textContent?.trim() === label,
      );
      expect(tab?.getAttribute('aria-selected')).toBe('true');
    }

    // Verify sync size badge renders on Settings tab
    clickButtonByText(container, 'Settings (All Groups)');
    await flushMicrotasks();
    const syncBadge = container.querySelector('[data-testid="sync-size-badge"]');
    expect(syncBadge?.textContent).toContain('100.0 KB');
  });

  it('switching presets updates PresetPreview and persists settings', async () => {
    const bridge = createMemoryOptionsBridge();
    const saveSpy = vi.spyOn(bridge, 'saveSettings');

    await mount(<OptionsApp bridge={bridge} />);

    const previewRoot = () => container.querySelector('[data-testid="preset-preview-root"]');
    expect(previewRoot()?.getAttribute('data-preset')).toBe('dense-grid');

    const ruledCardBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="preset-card-ruled-inlay"] button.nw-preset-card__select',
    );
    expect(ruledCardBtn).not.toBeNull();

    act(() => {
      ruledCardBtn!.click();
    });
    await flushMicrotasks();

    expect(previewRoot()?.getAttribute('data-preset')).toBe('ruled-inlay');
    expect(saveSpy).toHaveBeenCalled();
    const saved = await bridge.getSettings();
    expect(saved.overrides.appearance?.presetId).toBe('ruled-inlay');
  });

  it('shows working sample actions in the thread preview without saving anything', async () => {
    const bridge = createMemoryOptionsBridge();
    const saveSpy = vi.spyOn(bridge, 'saveSettings');
    await mount(<OptionsApp bridge={bridge} />);
    clickButtonByText(container, 'Thread');
    await flushMicrotasks();

    const vote = () => container.querySelector('.nw-preview-thread .nw-comment__action')!;
    expect(container.querySelector('.nw-preview-thread')?.textContent).toContain('Reply');
    expect(vote().textContent).toBe('Upvote');
    clickButtonByText(container, 'Upvote');
    await flushMicrotasks();
    expect(vote().textContent).toBe('Upvoted');
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('shows the successor as active when a retired preset id is stored', async () => {
    const settings = defaultSettings(1000);
    settings.overrides.appearance = { presetId: 'reader' };
    await mount(<OptionsApp bridge={createMemoryOptionsBridge({ settings })} />);

    const pressed = [
      ...container.querySelectorAll('.nw-preset-card__select[aria-pressed="true"]'),
    ].map((el) => el.parentElement?.getAttribute('data-testid'));
    expect(pressed).toEqual(['preset-card-ruled-inlay']);
  });

  it('falls back to the default preset when the active custom preset is deleted', async () => {
    const bridge = createMemoryOptionsBridge();
    await mount(<OptionsApp bridge={bridge} />);
    clickButtonByText(container, 'Duplicate');
    await flushMicrotasks();
    clickButtonByText(container, 'Delete');
    await flushMicrotasks();
    const root = container.querySelector('[data-testid="preset-preview-root"]');
    expect(root?.getAttribute('data-preset')).toBe('dense-grid');
  });

  it('shows only feed rows on the Feed tab, renders real CommentNode rows on Thread, and persists thread layout choices', async () => {
    const bridge = createMemoryOptionsBridge();
    await mount(<OptionsApp bridge={bridge} />);

    const previewRoot = () => container.querySelector('[data-testid="preset-preview-root"]')!;
    const threadTabBtn = () =>
      [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Preview view"] button')].find(
        (b) => b.textContent?.trim() === 'Thread',
      )!;
    const feedTabBtn = () =>
      [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Preview view"] button')].find(
        (b) => b.textContent?.trim() === 'Feed',
      )!;

    // Feed tab starts active and shows feed stories without any comments
    expect(feedTabBtn().getAttribute('aria-pressed')).toBe('true');
    expect(previewRoot().querySelectorAll('.nw-preview-story').length).toBeGreaterThan(0);
    expect(previewRoot().querySelectorAll('article.nw-comment')).toHaveLength(0);
    expect(previewRoot().querySelectorAll('.nw-preview-comment')).toHaveLength(0);

    // Picker lists Lines first, then Blocks, Cards, Flat
    const radios = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[role="radiogroup"][aria-label="Thread layout"] [role="radio"]',
      ),
    ];
    expect(
      radios.map((r) => r.querySelector('.nw-thread-layout-option__name')?.textContent?.trim()),
    ).toEqual(['Lines', 'Blocks', 'Cards', 'Flat']);
    expect(radios[0]?.getAttribute('aria-checked')).toBe('true');
    expect(previewRoot().getAttribute('data-thread-view')).toBe('tree');

    // Picking Blocks persists layout.threadView, updates preview attribute, and opens Thread tab
    const blocksBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="thread-layout-blocks"]',
    )!;
    act(() => {
      blocksBtn.click();
    });
    await flushMicrotasks();

    expect(previewRoot().getAttribute('data-thread-view')).toBe('blocks');
    expect(threadTabBtn().getAttribute('aria-pressed')).toBe('true');
    expect(previewRoot().querySelectorAll('.nw-preview-story')).toHaveLength(0);
    expect(previewRoot().querySelectorAll('.nw-preview-comment')).toHaveLength(0);

    // Thread tab renders real CommentNode rows (root, depth >= 2, OP, new, collapsed branch, 2nd root)
    const comments = [...previewRoot().querySelectorAll<HTMLElement>('article.nw-comment')];
    expect(comments.length).toBeGreaterThanOrEqual(5);
    expect(comments.some((c) => Number(c.getAttribute('data-depth')) >= 2)).toBe(true);
    expect(
      comments.filter((c) => c.getAttribute('data-depth') === '0').length,
    ).toBeGreaterThanOrEqual(2);
    expect(previewRoot().querySelector('article.nw-comment[data-new="true"]')).not.toBeNull();
    const collapsedRow = previewRoot().querySelector('article.nw-comment[data-collapsed="true"]');
    expect(collapsedRow).not.toBeNull();
    expect(previewRoot().textContent).toContain('OP');

    // Collapsing / expanding works interactively in the preview
    const expandBtn = [...collapsedRow!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Expand',
    )!;
    const countBeforeExpand = previewRoot().querySelectorAll('article.nw-comment').length;
    act(() => {
      expandBtn.click();
    });
    await flushMicrotasks();
    expect(previewRoot().querySelectorAll('article.nw-comment').length).toBeGreaterThan(
      countBeforeExpand,
    );

    const savedBlocks = await bridge.getSettings();
    expect(savedBlocks.overrides.layout?.threadView).toBe('blocks');

    // Picking Cards and Flat updates data-thread-view and persists
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="thread-layout-cards"]')!.click();
    });
    await flushMicrotasks();
    expect(previewRoot().getAttribute('data-thread-view')).toBe('cards');

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-testid="thread-layout-flat"]')!.click();
    });
    await flushMicrotasks();
    expect(previewRoot().getAttribute('data-thread-view')).toBe('flat');

    // Comment actions and rail style controls beside the picker update preview attributes
    const hoverBtn = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[role="group"][aria-label="Comment actions"] button',
      ),
    ].find((b) => b.textContent?.trim() === 'On hover')!;
    act(() => {
      hoverBtn.click();
    });
    await flushMicrotasks();
    expect(previewRoot().getAttribute('data-comment-actions')).toBe('hover');

    const railSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Depth rail style"]',
    )!;
    act(() => {
      railSelect.value = 'pattern';
      railSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushMicrotasks();
    expect(previewRoot().getAttribute('data-rails')).toBe('pattern');

    // Switching back to Feed removes comments from the preview
    act(() => {
      feedTabBtn().click();
    });
    await flushMicrotasks();
    expect(previewRoot().querySelectorAll('article.nw-comment')).toHaveLength(0);
    expect(previewRoot().querySelectorAll('.nw-preview-story').length).toBeGreaterThan(0);

    await vi.waitFor(async () => {
      const finalSaved = await bridge.getSettings();
      expect(finalSaved.overrides.layout?.threadView).toBe('flat');
      expect(finalSaved.overrides.layout?.commentActions).toBe('hover');
      expect(finalSaved.overrides.layout?.threadLineStyle).toBe('pattern');
    });
  });

  it('draws preset swatches for the scheme in use', async () => {
    const swatch = () =>
      container.querySelector<HTMLElement>(
        '[data-testid="preset-card-classic-plus"] .nw-swatch-dot',
      )!.style.background;
    await mount(<OptionsApp bridge={createMemoryOptionsBridge()} />);
    const light = swatch();
    act(() => {
      container.querySelector<HTMLButtonElement>('[aria-label="Toggle dark mode"]')!.click();
    });
    await flushMicrotasks();
    expect(swatch()).not.toBe(light);
  });

  it('rejects remote @import and url(https://...) in custom CSS with real-time errors', async () => {
    const bridge = createMemoryOptionsBridge();
    const saveSpy = vi.spyOn(bridge, 'saveSettings');

    await mount(<OptionsApp bridge={bridge} />);

    const editor = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="custom-css-editor"]',
    );
    expect(editor).not.toBeNull();

    // 1. Remote @import
    act(() => {
      editor!.value = '@import url("https://evil.example/a.css");';
      editor!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushMicrotasks();

    let errorBanner = container.querySelector('[data-testid="custom-css-error"]');
    expect(errorBanner?.textContent).toContain('@import');

    // Save button should be disabled when invalid
    const saveBtn = [...container.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Save custom CSS',
    );
    expect(saveBtn?.disabled).toBe(true);
    expect(saveSpy).not.toHaveBeenCalled();

    // 2. Remote url(https://...)
    act(() => {
      editor!.value = 'body { background: url(https://tracker.example/pixel.png); }';
      editor!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushMicrotasks();

    errorBanner = container.querySelector('[data-testid="custom-css-error"]');
    expect(errorBanner?.textContent).toContain('Remote or script url(...)');
    expect(saveBtn?.disabled).toBe(true);

    // 3. Valid CSS clears error and allows saving
    act(() => {
      editor!.value = '.nw-story-title { font-weight: 600; }';
      editor!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushMicrotasks();

    expect(container.querySelector('[data-testid="custom-css-error"]')).toBeNull();
    expect(saveBtn?.disabled).toBe(false);

    act(() => {
      saveBtn!.click();
    });
    await flushMicrotasks();

    const persisted = await bridge.getSettings();
    expect(persisted.overrides.advanced?.customCss).toBe('.nw-story-title { font-weight: 600; }');
  });

  it('saves API keys to secrets store and never includes them in exported settings JSON', async () => {
    const initial = defaultSettings(1000);
    initial.overrides.ai = { provider: 'openai' };
    const bridge = createMemoryOptionsBridge({ settings: initial });
    const saveSecretsSpy = vi.spyOn(bridge, 'saveSecrets');

    await mount(<OptionsApp bridge={bridge} initialTab="ai" />);

    const secretKey = 'sk-test-super-secret-key-9999';
    const keyInput = container.querySelector<HTMLInputElement>('[data-testid="ai-api-key-input"]');
    expect(keyInput).not.toBeNull();

    act(() => {
      keyInput!.value = secretKey;
      keyInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await flushMicrotasks();

    clickButtonByText(container, 'Save key');
    await flushMicrotasks();

    expect(saveSecretsSpy).toHaveBeenCalledWith({ apiKeys: { openai: secretKey } });
    const storedSecrets = await bridge.getSecrets();
    expect(storedSecrets.apiKeys.openai).toBe(secretKey);

    // Switch to Permissions & Backup tab and export settings JSON
    clickButtonByText(container, 'Permissions & Backup');
    await flushMicrotasks();

    clickButtonByText(container, 'Export settings JSON');
    await flushMicrotasks();

    const exportTextarea = container.querySelector<HTMLTextAreaElement>(
      '[data-testid="settings-export-json"]',
    );
    expect(exportTextarea).not.toBeNull();
    expect(exportTextarea!.value).toContain('"format": "newswire.settings"');
    expect(exportTextarea!.value).not.toContain(secretKey);

    // Also verify direct serializer never leaks secrets
    const persistedSettings = await bridge.getSettings();
    const serialized = serializeSettingsBackup(persistedSettings, 1000);
    expect(serialized).not.toContain(secretKey);
  });

  it('remaps keyboard shortcuts, detects conflicts, and resets cleanly to defaults', async () => {
    const bridge = createMemoryOptionsBridge();
    await mount(<OptionsApp bridge={bridge} initialTab="keyboard" />);

    const nextRow = container.querySelector('[data-testid="keymap-row-nav.next"]');
    expect(nextRow?.textContent).toContain('j');

    const recordBtn = nextRow?.querySelector<HTMLButtonElement>('button');
    expect(recordBtn?.textContent?.trim()).toBe('Record');

    // Start recording and press 'k' (which conflicts with nav.prev)
    act(() => {
      recordBtn!.click();
    });
    await flushMicrotasks();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    });
    await flushMicrotasks();

    // Conflict warning shown and binding updated
    const conflict = container.querySelector('[data-testid="keymap-conflict"]');
    expect(conflict?.textContent).toContain('already bound');
    let saved = await bridge.getSettings();
    expect(saved.overrides.keyboard?.keymap?.['nav.next']).toEqual(['k']);

    // Reset to defaults
    clickButtonByText(container, 'Reset to defaults');
    await vi.waitFor(async () => {
      saved = await bridge.getSettings();
      expect(saved.overrides.keyboard?.keymap).toEqual({});
    });
    expect(container.querySelector('[data-testid="keymap-conflict"]')).toBeNull();
  });

  it('renders offline cache stats and triggers pin, delete, front-page cache, and prune callbacks', async () => {
    const sampleEntries: CacheEntry[] = [
      {
        storyId: 101,
        title: 'SQLite WAL2 Benchmarks',
        domain: 'sqlite.org',
        url: 'https://sqlite.org/wal2',
        by: 'drh',
        time: 1_700_000_000,
        score: 418,
        descendants: 184,
        thread: { cached: true, bytes: 150 * 1024, commentCount: 184 },
        article: { cached: true, bytes: 250 * 1024 },
        totalBytes: 400 * 1024,
        pinned: false,
        saved: false,
        starred: false,
        lastAccessedAt: Date.now() - 600_000,
        lastFetchedAt: Date.now() - 600_000,
      },
      {
        storyId: 102,
        title: 'Zig Streaming JSON Parser',
        domain: 'ziglang.dev',
        url: 'https://ziglang.dev/json',
        by: 'm_keller',
        time: 1_700_000_100,
        score: 312,
        descendants: 97,
        thread: { cached: true, bytes: 100 * 1024, commentCount: 97 },
        article: { cached: false, bytes: 0 },
        totalBytes: 100 * 1024,
        pinned: true,
        saved: true,
        starred: false,
        lastAccessedAt: Date.now() - 3_600_000,
        lastFetchedAt: Date.now() - 3_600_000,
      },
    ];

    const sampleReport: StorageReport = {
      totalBytes: 50 * 1024 * 1024,
      budgetBytes: 500 * 1024 * 1024,
      budgetFraction: 0.1,
      level: 'ok',
      persisted: true,
      categories: [
        { id: 'threads', label: 'Threads', bytes: 20 * 1024 * 1024, count: 2, fraction: 0.4 },
        { id: 'articles', label: 'Articles', bytes: 30 * 1024 * 1024, count: 1, fraction: 0.6 },
      ],
      largest: [],
      generatedAt: Date.now(),
    };

    const bridge: OptionsBridge = createMemoryOptionsBridge({
      cacheEntries: sampleEntries,
      cacheReport: sampleReport,
    });
    const cacheActionSpy = vi.spyOn(bridge, 'cacheAction');
    const startFrontPageSpy = vi.spyOn(bridge, 'startFrontPageCache');
    const pruneSpy = vi.spyOn(bridge, 'pruneCache');

    await mount(<OptionsApp bridge={bridge} initialTab="offline" />);

    // Renders usage stats and story rows
    const summary = container.querySelector('[data-testid="cache-usage-summary"]');
    expect(summary?.textContent).toContain('50.0 MB');
    expect(container.textContent).toContain('SQLite WAL2 Benchmarks');
    expect(container.textContent).toContain('Zig Streaming JSON Parser');

    // Trigger "Cache front page now"
    clickButtonByText(container, 'Cache front page now');
    await flushMicrotasks();
    expect(startFrontPageSpy).toHaveBeenCalledWith({ topN: 30, includeArticles: true });

    // Trigger "Pin" on first unpinned item
    clickButtonByText(container, 'Pin');
    await flushMicrotasks();
    expect(cacheActionSpy).toHaveBeenCalledWith('pin', [101]);

    // Trigger "Delete" on first row
    clickButtonByText(container, 'Delete');
    await flushMicrotasks();
    expect(cacheActionSpy).toHaveBeenCalledWith('delete', [101]);

    // Trigger "Prune cache"
    clickButtonByText(container, 'Prune cache');
    await flushMicrotasks();
    expect(pruneSpy).toHaveBeenCalled();
  });

  it('shows Ollama Setup help button only when Ollama is selected and toggles inline panel', async () => {
    const bridge = createMemoryOptionsBridge();
    await mount(<OptionsApp bridge={bridge} initialTab="ai" />);

    const findSetupButton = () =>
      [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Setup help');

    expect(findSetupButton()).toBeUndefined();

    const providerSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Summary provider"]',
    );
    expect(providerSelect).not.toBeNull();

    // Non-Ollama provider does not show the button
    act(() => {
      providerSelect!.value = 'openai';
      providerSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushMicrotasks();
    expect(findSetupButton()).toBeUndefined();

    // Ollama shows the button and always-visible hint, closed by default
    act(() => {
      providerSelect!.value = 'ollama';
      providerSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flushMicrotasks();

    const setupBtn = findSetupButton();
    expect(setupBtn).toBeDefined();
    expect(container.textContent).toContain('Ollama blocks extensions until you allow them.');
    expect(setupBtn!.getAttribute('aria-expanded')).toBe('false');
    const panelId = setupBtn!.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    expect(container.querySelector(`#${panelId}`)).toBeNull();

    // Open inline panel above the Model row
    act(() => {
      setupBtn!.click();
    });
    await flushMicrotasks();
    expect(setupBtn!.getAttribute('aria-expanded')).toBe('true');
    const panel = container.querySelector(`#${panelId}`);
    expect(panel).not.toBeNull();
    expect(panel!.textContent).toContain('Allow Newswire in Ollama');
    expect(panel!.textContent).toContain('Quit and reopen Ollama');
    expect(panel!.textContent).toContain('Finish here');

    const modelInput = container.querySelector('input[aria-label="Model override"]');
    expect(modelInput).not.toBeNull();
    expect(
      panel!.compareDocumentPosition(modelInput!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Close panel again
    act(() => {
      setupBtn!.click();
    });
    await flushMicrotasks();
    expect(setupBtn!.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector(`#${panelId}`)).toBeNull();
  });

  it('detects platform and builds exact per-platform commands with extension origin', () => {
    expect(detectOllamaPlatform('Windows')).toBe('windows');
    expect(detectOllamaPlatform('Win32')).toBe('windows');
    expect(detectOllamaPlatform('macOS')).toBe('mac');
    expect(detectOllamaPlatform('MacIntel')).toBe('mac');
    expect(detectOllamaPlatform('Linux x86_64')).toBe('linux');
    expect(detectOllamaPlatform('UnknownOS')).toBe('windows');
    expect(detectOllamaPlatform('')).toBe('windows');

    expect(getExtensionOrigin('abcdef123456')).toBe('chrome-extension://abcdef123456');
    expect(getExtensionOrigin('')).toBe('chrome-extension://*');
    expect(getExtensionOrigin(undefined)).toBe('chrome-extension://*');

    const originalChrome = (globalThis as { chrome?: unknown }).chrome;
    try {
      vi.stubGlobal('chrome', { runtime: { id: 'realextid000' } });
      expect(readExtensionOrigin()).toBe('chrome-extension://realextid000');
      vi.stubGlobal('chrome', undefined);
      expect(readExtensionOrigin()).toBe('chrome-extension://*');
    } finally {
      vi.stubGlobal('chrome', originalChrome);
    }

    const originalUad = Object.getOwnPropertyDescriptor(navigator, 'userAgentData');
    const originalPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    try {
      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        value: { platform: 'macOS' },
      });
      Object.defineProperty(navigator, 'platform', {
        configurable: true,
        value: 'Win32',
      });
      expect(detectOllamaPlatform()).toBe('mac');

      Object.defineProperty(navigator, 'userAgentData', {
        configurable: true,
        value: undefined,
      });
      Object.defineProperty(navigator, 'platform', {
        configurable: true,
        value: 'Linux x86_64',
      });
      expect(detectOllamaPlatform()).toBe('linux');
    } finally {
      if (originalUad) Object.defineProperty(navigator, 'userAgentData', originalUad);
      else delete (navigator as unknown as { userAgentData?: unknown }).userAgentData;
      if (originalPlatform) Object.defineProperty(navigator, 'platform', originalPlatform);
    }

    const origin = getExtensionOrigin('testid999');
    expect(getOllamaCommands('windows', origin)).toEqual([
      {
        id: 'win-setx',
        label: 'Run this in PowerShell:',
        code: 'setx OLLAMA_ORIGINS "chrome-extension://testid999"',
        copyLabel: 'Copy Windows PowerShell command',
      },
    ]);
    expect(getOllamaCommands('mac', origin)).toEqual([
      {
        id: 'mac-launchctl',
        label: 'Run this in Terminal:',
        code: 'launchctl setenv OLLAMA_ORIGINS "chrome-extension://testid999"',
        copyLabel: 'Copy Mac Terminal command',
      },
    ]);
    const linux = getOllamaCommands('linux', origin);
    expect(linux.map((s) => s.code)).toEqual([
      'sudo systemctl edit ollama.service',
      '[Service]\nEnvironment="OLLAMA_ORIGINS=chrome-extension://testid999"',
      'sudo systemctl daemon-reload',
      'sudo systemctl restart ollama',
    ]);
    const copyLabels = linux.map((s) => s.copyLabel);
    expect(new Set(copyLabels).size).toBe(copyLabels.length);
  });

  it('uses distinct accessible names, handles copy success/failure, and reflects host access state', async () => {
    const originalClipboard = navigator.clipboard;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    try {
      // Not granted state
      await mount(
        <OllamaHelp
          id="ollama-help-test"
          hostAccessGranted={false}
          extensionId="ext123"
          initialPlatform="windows"
        />,
      );
      expect(container.textContent).toContain('click Grant access next to Ollama below.');
      expect(container.textContent).toContain('setx OLLAMA_ORIGINS "chrome-extension://ext123"');
      expect(container.textContent).toContain('system tray icon');

      const copyBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Copy Windows PowerShell command"]',
      );
      expect(copyBtn).not.toBeNull();

      await act(async () => {
        copyBtn!.click();
      });
      await flushMicrotasks();
      expect(writeText).toHaveBeenCalledWith('setx OLLAMA_ORIGINS "chrome-extension://ext123"');
      expect(copyBtn!.textContent?.trim()).toBe('Copied');

      // Switch to Linux and check distinct accessible names on all 4 copy buttons
      clickButtonByText(container, 'Linux');
      await flushMicrotasks();
      const linuxCopyButtons = [
        ...container.querySelectorAll<HTMLButtonElement>('.nw-ollama-help__copy-btn'),
      ];
      expect(linuxCopyButtons).toHaveLength(4);
      const labels = linuxCopyButtons.map((b) => b.getAttribute('aria-label'));
      expect(new Set(labels).size).toBe(4);
      expect(container.textContent).toContain('The restart command in step 1 restarts Ollama');

      // Switch to Mac and verify clipboard failure fallback selects text without showing "Copied"
      clickButtonByText(container, 'Mac');
      await flushMicrotasks();
      expect(container.textContent).toContain('lost when the Mac restarts');
      writeText.mockRejectedValueOnce(new Error('Permission denied'));

      const macCopyBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Copy Mac Terminal command"]',
      );
      expect(macCopyBtn).not.toBeNull();
      await act(async () => {
        macCopyBtn!.click();
      });
      await flushMicrotasks();
      expect(macCopyBtn!.textContent?.trim()).toBe('Copy');
      expect(container.textContent).toContain('Press Cmd+C to copy.');
      expect(window.getSelection()?.toString()).toBe(
        'launchctl setenv OLLAMA_ORIGINS "chrome-extension://ext123"',
      );

      // Re-mount with host access granted and check Windows fallback hint
      act(() => {
        render(null, container);
      });
      await mount(
        <OllamaHelp
          id="ollama-help-test"
          hostAccessGranted={true}
          extensionId="ext123"
          initialPlatform="windows"
        />,
      );
      expect(container.textContent).toContain('Access to Ollama is already granted below.');
      expect(container.textContent).not.toContain('click Grant access next to Ollama below.');

      writeText.mockRejectedValueOnce(new Error('Denied'));
      const winCopyBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="Copy Windows PowerShell command"]',
      );
      await act(async () => {
        winCopyBtn!.click();
      });
      await flushMicrotasks();
      expect(container.textContent).toContain('Press Ctrl+C to copy.');
      const link = container.querySelector<HTMLAnchorElement>('a.nw-ollama-help__link');
      expect(link?.getAttribute('href')).toBe(
        'https://github.com/JohnsonCSKoo/newswire/blob/main/docs/OLLAMA.md',
      );
      expect(link?.getAttribute('target')).toBe('_blank');
      expect(link?.getAttribute('rel')).toBe('noopener noreferrer');
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
    }
  });

  it('supports llama.cpp and Custom server settings, validation, warning, and Find models', async () => {
    const bridge = createMemoryOptionsBridge();
    const fetchModels = vi.fn(async () => ['model-a', 'model-b']);
    let currentSettings = defaultSettings();
    currentSettings.overrides.ai = { provider: 'llamacpp' };

    const onUpdateField = vi.fn((group: string, field: string, value: unknown) => {
      currentSettings = {
        ...currentSettings,
        overrides: {
          ...currentSettings.overrides,
          [group]: {
            ...(currentSettings.overrides as Record<string, Record<string, unknown>>)[group],
            [field]: value,
          },
        },
      };
    });

    await bridge.requestPermission({ origins: ['http://localhost:9931/*'] });
    await mount(
      <AiPanel
        bridge={bridge}
        settings={currentSettings}
        secrets={{ apiKeys: {} }}
        onUpdateField={onUpdateField}
        onSaveSecrets={vi.fn(async () => {})}
        fetchModels={fetchModels}
      />,
    );

    expect(container.textContent).toContain('Older versions of llama.cpp used 8080');
    expect(container.textContent).toContain('Thread detail');
    expect(container.textContent).toContain('Show saved summaries');

    clickButtonByText(container, 'Setup help');
    await flushMicrotasks();
    expect(container.textContent).toContain('llama-server -m your-model.gguf --port 9931 -c 8192');

    clickButtonByText(container, 'Find models');
    await flushMicrotasks();
    expect(fetchModels).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('model-a');
    clickButtonByText(container, 'model-b');
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'models', { llamacpp: 'model-b' });

    // Switch to Custom server with remote unencrypted http:// address
    const customSettings = defaultSettings();
    customSettings.overrides.ai = {
      provider: 'custom',
      baseUrls: { custom: 'http://remote.example.com:8080/v1' },
    };
    act(() => {
      render(null, container);
    });
    await mount(
      <AiPanel
        bridge={bridge}
        settings={customSettings}
        secrets={{ apiKeys: {} }}
        onUpdateField={onUpdateField}
        onSaveSecrets={vi.fn(async () => {})}
        fetchModels={fetchModels}
      />,
    );
    expect(container.textContent).toContain('travel unencrypted');
    clickButtonByText(container, 'Setup help');
    await flushMicrotasks();
    expect(container.textContent).toContain('LM Studio');
    expect(container.textContent).toContain('untested by us');
  });

  describe('Ask AI settings', () => {
    const renderAi = async (ai: NonNullable<Settings['overrides']['ai']>) => {
      const settings = defaultSettings();
      settings.overrides.ai = ai;
      const onUpdateField = vi.fn();
      await mount(
        <AiPanel
          bridge={createMemoryOptionsBridge()}
          settings={settings}
          secrets={{ apiKeys: {} }}
          onUpdateField={onUpdateField}
          onSaveSecrets={vi.fn(async () => {})}
        />,
      );
      return onUpdateField;
    };
    const section = () => container.querySelector<HTMLElement>('section[aria-label="Ask AI"]')!;
    const field = (label: string) =>
      section().querySelector<HTMLInputElement>(`[aria-label="${label}"]`);

    it('uses the summary model by default, with no fields of its own', async () => {
      const onUpdateField = await renderAi({ provider: 'ollama' });
      expect(field('Chat model')).toBeNull();
      act(() => field('Ask AI')!.click());
      expect(onUpdateField).toHaveBeenCalledWith('ai', 'useChat', false);
    });

    it('asks only for a model when chat uses the same provider', async () => {
      const onUpdateField = await renderAi({
        provider: 'ollama',
        models: { ollama: 'gemma4:e2b' },
        chatProvider: 'ollama',
      });
      const model = field('Chat model')!;
      expect(model.placeholder).toBe('gemma4:e2b');
      expect(field('Chat Ollama base URL')).toBeNull();
      act(() => {
        model.value = 'gemma4:12b';
        model.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(onUpdateField).toHaveBeenCalledWith('ai', 'chatModels', { ollama: 'gemma4:12b' });
    });

    it('offers key and access for another provider, and says what is missing', async () => {
      await renderAi({ provider: 'ollama', chatProvider: 'anthropic' });
      expect(field('Chat Anthropic API key')).toBeTruthy();
      expect(field('Grant chat host access for Anthropic')).toBeTruthy();
      expect(section().textContent).toContain('Save an Anthropic API key');
      expect(section().textContent).toContain('Grant host access for Anthropic');
    });
  });
});
