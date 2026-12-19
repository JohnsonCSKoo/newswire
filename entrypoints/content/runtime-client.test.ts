// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRuntimeClient } from './runtime-client';

describe('openOptionsPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('asks the service worker and never opens the extension URL from the page', () => {
    const sendMessage = vi.fn(async () => ({ ok: true }));
    // What a content script really gets: no `openOptionsPage`.
    vi.stubGlobal('chrome', {
      runtime: { sendMessage, getURL: (path: string) => `chrome-extension://id/${path}` },
    });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);

    createRuntimeClient().openOptionsPage();

    expect(sendMessage).toHaveBeenCalledWith({ type: 'options.open' });
    expect(open).not.toHaveBeenCalled();
  });
});
