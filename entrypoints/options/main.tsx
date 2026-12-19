import {
  DESIGN_SYSTEM_CSS,
  ToastHost,
  injectDesignSystemStyles,
  injectFonts,
} from '@ui/design-system';
import { render } from 'preact';
import { OptionsApp, isOptionsTab } from './OptionsApp';
import { createBrowserOptionsBridge } from './storage-bridge';
import './style.css';

// Inject the shared design system tokens, presets, and component styles.
if (DESIGN_SYSTEM_CSS) {
  injectDesignSystemStyles(document);
}

injectFonts();

const bridge = createBrowserOptionsBridge();
const hashTab = window.location.hash.slice(1);
const root = document.getElementById('app');
if (root) {
  render(
    <>
      <OptionsApp bridge={bridge} initialTab={isOptionsTab(hashTab) ? hashTab : undefined} />
      <ToastHost />
    </>,
    root,
  );
}
