/**
 * Inline setup guide for allowing Newswire in local Ollama.
 */

import { Button, Tabs } from '@ui/design-system';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export type OllamaPlatform = 'windows' | 'mac' | 'linux';

export const OLLAMA_GUIDE_URL = 'https://github.com/JohnsonCSKoo/newswire/blob/main/docs/OLLAMA.md';

export interface OllamaCommandSnippet {
  id: string;
  label?: string;
  code: string;
  copyLabel: string;
}

export function getExtensionOrigin(extensionId?: string): string {
  const id = extensionId?.trim();
  return id ? `chrome-extension://${id}` : 'chrome-extension://*';
}

export function readExtensionOrigin(): string {
  try {
    if (typeof chrome !== 'undefined' && chrome?.runtime?.id) {
      return getExtensionOrigin(chrome.runtime.id);
    }
  } catch {
    // chrome.runtime may be unavailable in tests or plain dev previews.
  }
  return getExtensionOrigin();
}

export function detectOllamaPlatform(rawPlatform?: string): OllamaPlatform {
  const source =
    rawPlatform !== undefined
      ? rawPlatform
      : (() => {
          if (typeof navigator === 'undefined') return '';
          const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
          return nav.userAgentData?.platform || navigator.platform || '';
        })();

  const lower = source.toLowerCase();
  if (lower.includes('mac') || lower.includes('darwin')) return 'mac';
  if (lower.includes('win')) return 'windows';
  if (lower.includes('linux')) return 'linux';
  return 'windows';
}

export function getOllamaCommands(
  platform: OllamaPlatform,
  origin: string,
): OllamaCommandSnippet[] {
  if (platform === 'mac') {
    return [
      {
        id: 'mac-launchctl',
        label: 'Run this in Terminal:',
        code: `launchctl setenv OLLAMA_ORIGINS "${origin}"`,
        copyLabel: 'Copy Mac Terminal command',
      },
    ];
  }

  if (platform === 'linux') {
    return [
      {
        id: 'linux-edit',
        label: 'Open the service override file:',
        code: 'sudo systemctl edit ollama.service',
        copyLabel: 'Copy systemctl edit command',
      },
      {
        id: 'linux-override',
        label: 'Add these lines and save:',
        code: `[Service]\nEnvironment="OLLAMA_ORIGINS=${origin}"`,
        copyLabel: 'Copy systemd Environment lines',
      },
      {
        id: 'linux-reload',
        label: 'Reload systemd:',
        code: 'sudo systemctl daemon-reload',
        copyLabel: 'Copy daemon-reload command',
      },
      {
        id: 'linux-restart',
        label: 'Restart Ollama:',
        code: 'sudo systemctl restart ollama',
        copyLabel: 'Copy Ollama restart command',
      },
    ];
  }

  return [
    {
      id: 'win-setx',
      label: 'Run this in PowerShell:',
      code: `setx OLLAMA_ORIGINS "${origin}"`,
      copyLabel: 'Copy Windows PowerShell command',
    },
  ];
}

const PLATFORM_TABS: ReadonlyArray<{ id: OllamaPlatform; label: string }> = [
  { id: 'windows', label: 'Windows' },
  { id: 'mac', label: 'Mac' },
  { id: 'linux', label: 'Linux' },
];

type CopyStatus = 'idle' | 'copied' | 'fallback';

export interface OllamaHelpProps {
  id: string;
  hostAccessGranted: boolean;
  extensionId?: string;
  initialPlatform?: OllamaPlatform;
}

function selectElementText(el: HTMLElement | null): void {
  if (!el || typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Ignore environments without Range/Selection support.
  }
}

export function OllamaHelp({
  id,
  hostAccessGranted,
  extensionId,
  initialPlatform,
}: OllamaHelpProps) {
  const [platform, setPlatform] = useState<OllamaPlatform>(
    () => initialPlatform ?? detectOllamaPlatform(),
  );
  const [copyStatus, setCopyStatus] = useState<Record<string, CopyStatus>>({});
  const codeRefs = useRef<Record<string, HTMLElement | null>>({});
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const origin = useMemo(
    () => (extensionId !== undefined ? getExtensionOrigin(extensionId) : readExtensionOrigin()),
    [extensionId],
  );
  const commands = useMemo(() => getOllamaCommands(platform, origin), [platform, origin]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of Object.values(timers)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const handlePlatformChange = (next: OllamaPlatform) => {
    setPlatform(next);
    setCopyStatus({});
  };

  const handleCopy = async (snippet: OllamaCommandSnippet) => {
    const existing = timersRef.current[snippet.id];
    if (existing) {
      clearTimeout(existing);
      delete timersRef.current[snippet.id];
    }

    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(snippet.code);
      setCopyStatus((prev) => ({ ...prev, [snippet.id]: 'copied' }));
      timersRef.current[snippet.id] = setTimeout(() => {
        setCopyStatus((prev) => ({ ...prev, [snippet.id]: 'idle' }));
        delete timersRef.current[snippet.id];
      }, 2000);
    } catch {
      selectElementText(codeRefs.current[snippet.id] ?? null);
      setCopyStatus((prev) => ({ ...prev, [snippet.id]: 'fallback' }));
    }
  };

  const fallbackHint = platform === 'mac' ? 'Press Cmd+C to copy.' : 'Press Ctrl+C to copy.';

  return (
    <div id={id} class="nw-ollama-help" role="region" aria-label="Ollama setup help">
      <div class="nw-ollama-help__head">
        <Tabs
          items={PLATFORM_TABS}
          activeId={platform}
          onChange={handlePlatformChange}
          ariaLabel="Operating system"
        />
      </div>

      <ol class="nw-ollama-help__steps">
        <li class="nw-ollama-help__step">
          <div class="nw-ollama-help__step-title">Allow Newswire in Ollama</div>
          <div class="nw-ollama-help__code-list">
            {commands.map((snippet) => {
              const status = copyStatus[snippet.id] ?? 'idle';
              return (
                <div key={snippet.id} class="nw-ollama-help__code-item">
                  {snippet.label ? (
                    <span class="nw-ollama-help__code-label">{snippet.label}</span>
                  ) : null}
                  <div class="nw-ollama-help__code-box">
                    <pre class="nw-ollama-help__pre" tabIndex={0}>
                      <code
                        ref={(el) => {
                          codeRefs.current[snippet.id] = el;
                        }}
                      >
                        {snippet.code}
                      </code>
                    </pre>
                    <Button
                      size="sm"
                      variant="secondary"
                      class="nw-ollama-help__copy-btn"
                      aria-label={
                        status === 'copied' ? `Copied: ${snippet.copyLabel}` : snippet.copyLabel
                      }
                      onClick={() => void handleCopy(snippet)}
                    >
                      {status === 'copied' ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                  {status === 'fallback' ? (
                    <span class="nw-ollama-help__status" role="status" aria-live="polite">
                      {fallbackHint}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
          <p class="nw-ollama-help__note">
            If <code class="nw-ollama-help__inline-code">OLLAMA_ORIGINS</code> is already set, add
            this after a comma instead of replacing it.
          </p>
        </li>

        <li class="nw-ollama-help__step">
          <div class="nw-ollama-help__step-title">Quit and reopen Ollama</div>
          <p class="nw-ollama-help__step-body">
            {platform === 'windows'
              ? 'Quit Ollama from its system tray icon, then open it again from the Start menu. Closing the window is not enough.'
              : platform === 'mac'
                ? 'Quit and reopen Ollama. This setting is lost when the Mac restarts, so run it again after restarting.'
                : 'The restart command in step 1 restarts Ollama with the new setting.'}
          </p>
        </li>

        <li class="nw-ollama-help__step">
          <div class="nw-ollama-help__step-title">Finish here</div>
          <p class="nw-ollama-help__step-body">
            Enter the model name as <code class="nw-ollama-help__inline-code">ollama list</code>{' '}
            shows it (for example <code class="nw-ollama-help__inline-code">gemma4:e2b</code>; blank
            uses <code class="nw-ollama-help__inline-code">llama3.2</code>)
            {hostAccessGranted
              ? '. Access to Ollama is already granted below.'
              : ', then click Grant access next to Ollama below.'}
          </p>
        </li>
      </ol>

      <a
        class="nw-ollama-help__link"
        href={OLLAMA_GUIDE_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Full guide and troubleshooting
      </a>
    </div>
  );
}
