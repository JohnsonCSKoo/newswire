import { defineBackground } from 'wxt/utils/define-background';
import { createBackgroundRouter } from './router';

/**
 * Service worker. Coordinates only: durable work runs from the job queue in the
 * offscreen document. All listeners are registered synchronously at top level
 * (MV3 wakes the worker for events it can see registered on startup).
 */
export default defineBackground({
  type: 'module',
  main() {
    // API keys live in storage.local, which content scripts could otherwise read.
    void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

    const router = createBackgroundRouter();

    chrome.runtime.onInstalled.addListener((details) => {
      console.debug('[newswire] installed', details.reason);
      void router.syncAlarms();
    });

    chrome.runtime.onStartup?.addListener(() => {
      void router.syncAlarms();
    });

    chrome.alarms.onAlarm.addListener((alarm) => {
      void router.handleAlarm(alarm);
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      void router.handleTabRemoved(tabId);
    });

    chrome.storage.onChanged.addListener((changes, areaName) => {
      void router.handleStorageChanged(changes, areaName);
    });

    chrome.notifications.onClicked.addListener((id) => {
      void router.handleNotificationClicked(id);
    });

    // Toolbar button: HN in a tab, or the cached stories when there is no connection.
    chrome.action.onClicked.addListener(() => {
      const url = navigator.onLine
        ? 'https://news.ycombinator.com/'
        : chrome.runtime.getURL('options.html#offline');
      void chrome.tabs.create({ url });
    });

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) =>
      router.handleMessage(message, sender, sendResponse),
    );
  },
});
