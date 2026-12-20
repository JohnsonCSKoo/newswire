/**
 * Inline setup guide for allowing Newswire in local Ollama.
 */

import { Button, Tabs } from '@ui/design-system';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

export type OllamaPlatform = 'windows' | 'mac' | 'linux';

export const OLLAMA_GUIDE_URL = 'https://github.com/JohnsonCSKoo/newswire/blob/main/docs/OLLAMA.md';
export const LOCAL_MODELS_GUIDE_URL =
  'https://github.com/JohnsonCSKoo/newswire/blob/main/docs/LOCAL-MODELS.md';

export const CUSTOM_SERVER_EXAMPLES: ReadonlyArray<{ name: string; url: string }> = [
  { name: 'LM Studio', url: 'http://localhost:1234/v1' },
  { name: 'Jan', url: 'http://127.0.0.1:1337/v1' },
  { name: 'KoboldCpp', url: 'http://localhost:5001/v1' },
  { name: 'LocalAI', url: 'http://localhost:8080/v1' },
];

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

function useSnippetCopy() {
  const [copyStatus, setCopyStatus] = useState<Record<string, CopyStatus>>({});
  const codeRefs = useRef<Record<string, HTMLElement | null>>({});
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of Object.values(timers)) {
        clearTimeout(timer);
      }
    };
  }, []);

  const resetCopyStatus = () => setCopyStatus({});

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

  return { copyStatus, codeRefs, handleCopy, resetCopyStatus };
}

function CodeSnippetList({
  snippets,
  copyStatus,
  codeRefs,
  fallbackHint,
  onCopy,
}: {
  snippets: readonly OllamaCommandSnippet[];
  copyStatus: Record<string, CopyStatus>;
  codeRefs: { current: Record<string, HTMLElement | null> };
  fallbackHint: string;
  onCopy: (snippet: OllamaCommandSnippet) => void;
}) {
  return (
    <div class="nw-ollama-help__code-list">
      {snippets.map((snippet) => {
        const status = copyStatus[snippet.id] ?? 'idle';
        return (
          <div key={snippet.id} class="nw-ollama-help__code-item">
            {snippet.label ? <span class="nw-ollama-help__code-label">{snippet.label}</span> : null}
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
                onClick={() => onCopy(snippet)}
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
  );
}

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
  const { copyStatus, codeRefs, handleCopy, resetCopyStatus } = useSnippetCopy();

  const origin = useMemo(
    () => (extensionId !== undefined ? getExtensionOrigin(extensionId) : readExtensionOrigin()),
    [extensionId],
  );
  const commands = useMemo(() => getOllamaCommands(platform, origin), [platform, origin]);

  const handlePlatformChange = (next: OllamaPlatform) => {
    setPlatform(next);
    resetCopyStatus();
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
          <CodeSnippetList
            snippets={commands}
            copyStatus={copyStatus}
            codeRefs={codeRefs}
            fallbackHint={fallbackHint}
            onCopy={(snippet) => void handleCopy(snippet)}
          />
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

export interface LocalServerHelpProps {
  id: string;
  provider: 'llamacpp' | 'custom';
  hostAccessGranted: boolean;
}

const LLAMACPP_SNIPPETS: readonly OllamaCommandSnippet[] = [
  {
    id: 'llamacpp-start',
    label: 'Start llama-server with a model:',
    code: 'llama-server -m your-model.gguf --port 9931 -c 8192',
    copyLabel: 'Copy llama-server start command',
  },
];

export function LocalServerHelp({ id, provider, hostAccessGranted }: LocalServerHelpProps) {
  const { copyStatus, codeRefs, handleCopy } = useSnippetCopy();
  const platform = useMemo(() => detectOllamaPlatform(), []);
  const fallbackHint = platform === 'mac' ? 'Press Cmd+C to copy.' : 'Press Ctrl+C to copy.';

  if (provider === 'llamacpp') {
    return (
      <div id={id} class="nw-ollama-help" role="region" aria-label="llama.cpp setup help">
        <ol class="nw-ollama-help__steps">
          <li class="nw-ollama-help__step">
            <div class="nw-ollama-help__step-title">Start llama.cpp</div>
            <CodeSnippetList
              snippets={LLAMACPP_SNIPPETS}
              copyStatus={copyStatus}
              codeRefs={codeRefs}
              fallbackHint={fallbackHint}
              onCopy={(snippet) => void handleCopy(snippet)}
            />
            <p class="nw-ollama-help__note">
              Older versions of llama.cpp used port{' '}
              <code class="nw-ollama-help__inline-code">8080</code> instead of{' '}
              <code class="nw-ollama-help__inline-code">9931</code>.
            </p>
          </li>

          <li class="nw-ollama-help__step">
            <div class="nw-ollama-help__step-title">Set the address</div>
            <p class="nw-ollama-help__step-body">
              Use <code class="nw-ollama-help__inline-code">http://localhost:9931/v1</code> (or your
              server&apos;s address). Leaving the model blank picks the first model returned by the
              server.
            </p>
          </li>

          <li class="nw-ollama-help__step">
            <div class="nw-ollama-help__step-title">Grant access</div>
            <p class="nw-ollama-help__step-body">
              {hostAccessGranted
                ? 'Access to llama.cpp is already granted below.'
                : 'Click Grant access next to llama.cpp below.'}
            </p>
          </li>
        </ol>

        <a
          class="nw-ollama-help__link"
          href={LOCAL_MODELS_GUIDE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          Local server guide
        </a>
      </div>
    );
  }

  return (
    <div id={id} class="nw-ollama-help" role="region" aria-label="Custom server setup help">
      <div class="nw-ollama-help__step">
        <div class="nw-ollama-help__step-title">What the server must support</div>
        <p class="nw-ollama-help__step-body">
          OpenAI-style <code class="nw-ollama-help__inline-code">POST /chat/completions</code>. If
          it also supports <code class="nw-ollama-help__inline-code">GET /models</code>, Find models
          can list available models and a blank model uses the first one.
        </p>
      </div>

      <div class="nw-ollama-help__step">
        <div class="nw-ollama-help__step-title">Example addresses</div>
        <ul class="nw-ollama-help__examples">
          {CUSTOM_SERVER_EXAMPLES.map((ex) => (
            <li key={ex.name}>
              {ex.name}: <code class="nw-ollama-help__inline-code">{ex.url}</code>
            </li>
          ))}
        </ul>
        <p class="nw-ollama-help__note">
          These addresses are from each project&apos;s documentation and are untested by us.
        </p>
      </div>

      <a
        class="nw-ollama-help__link"
        href={LOCAL_MODELS_GUIDE_URL}
        target="_blank"
        rel="noopener noreferrer"
      >
        Local server guide
      </a>
    </div>
  );
}
