import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';

// HN's own origin plus the two public data APIs. Everything else is optional
// and requested at runtime (see docs/CONTRACTS.md, "Permissions").
const REQUIRED_HOSTS = [
  'https://news.ycombinator.com/*',
  'https://hn.algolia.com/*',
  'https://hacker-news.firebaseio.com/*',
];

export default defineConfig({
  srcDir: '.',
  alias: {
    '@core': 'src/core',
    '@features': 'src/features',
    '@ui': 'src/ui',
  },
  vite: () => ({ plugins: [preact()] }),
  manifest: {
    name: 'Newswire',
    short_name: 'Newswire',
    description:
      'A configurable, offline-capable reader for Hacker News. Local-first; no tracking; no remote code.',
    minimum_chrome_version: '114',
    permissions: [
      'storage',
      'unlimitedStorage',
      'alarms',
      'offscreen',
      'notifications',
      'sidePanel',
      'declarativeNetRequestWithHostAccess',
    ],
    host_permissions: REQUIRED_HOSTS,
    // Broad access and AI providers are granted by the user at runtime via
    // chrome.permissions.request (article caching, summaries, live frames).
    optional_host_permissions: [
      'https://*/*',
      'http://*/*',
      'https://api.openai.com/*',
      'https://api.anthropic.com/*',
      'https://generativelanguage.googleapis.com/*',
      'https://openrouter.ai/*',
      'http://localhost:11434/*',
      'http://127.0.0.1:11434/*',
    ],
    optional_permissions: ['webNavigation', 'scripting', 'favicon'],
    declarative_net_request: {
      rule_resources: [
        // Exactly one of these may be enabled at a time (both rewrite the same header).
        { id: 'hn_csp', enabled: true, path: 'rules/hn-csp.json' },
        { id: 'hn_csp_frames', enabled: false, path: 'rules/hn-csp-frames.json' },
      ],
    },
    web_accessible_resources: [
      {
        resources: ['icon/*', 'fonts/*'],
        matches: ['https://news.ycombinator.com/*'],
      },
    ],
    action: { default_title: 'Newswire' },
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      96: 'icon/96.png',
      128: 'icon/128.png',
    },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    },
  },
});
