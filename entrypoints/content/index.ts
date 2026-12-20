import { defineContentScript } from 'wxt/utils/define-content-script';
import { pageKindFromUrl } from '@core/hn/parse';
import { applyEarlyTheme, ensurePageHideStyle, mountShell, setClassicHnMode } from './mount';
import { readClassicModeHint } from './runtime-client';

/**
 * Runs on every HN page at `document_start`:
 *  1. Injects the page-hide CSS rule and applies the early theme hint before
 *     first paint to prevent white flash in dark presets.
 *  2. Once the live HN DOM is ready, parses it with `createHnParser` and mounts
 *     the Newswire Preact app inside a Shadow DOM host.
 */
export default defineContentScript({
  matches: ['https://news.ycombinator.com/*'],
  runAt: 'document_start',
  main() {
    ensurePageHideStyle(document);
    applyEarlyTheme(document);

    const kind = pageKindFromUrl(window.location.href);
    const shouldPreHide = (kind === 'feed' || kind === 'item') && !readClassicModeHint();
    if (shouldPreHide) {
      setClassicHnMode(false, document);
    }

    const mountWhenReady = () => {
      try {
        mountShell({ enableFirstRunWelcome: true });
      } catch (err) {
        console.error('[newswire] could not start, showing the original page', err);
        setClassicHnMode(true, document);
      }
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountWhenReady, { once: true });
    } else {
      mountWhenReady();
    }
  },
});
