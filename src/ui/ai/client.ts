import {
  CHAT_PORT,
  type ChatPortEvent,
  type ChatPortRequest,
  type RequestMap,
} from '@core/messages';
import type { ChatInfo } from '@core/types';

export interface ChatClient {
  /** Loads the text and checks the provider, without asking the model anything. */
  prepare(req: RequestMap['chat.prepare']['req']): Promise<ChatInfo>;
  /** Streams one answer. The returned function stops the model. */
  ask(req: ChatPortRequest, onEvent: (event: ChatPortEvent) => void): () => void;
}

/** Streams one answer over an extension port; closing the port stops the model. */
export const askOverPort: ChatClient['ask'] = (req, onEvent) => {
  const port = chrome.runtime.connect({ name: CHAT_PORT });
  let finished = false;
  port.onMessage.addListener((event: ChatPortEvent) => {
    if (finished) return;
    if (event.type !== 'text') {
      finished = true;
      port.disconnect();
    }
    onEvent(event);
  });
  // Fires only when the other side goes away, never for our own disconnect().
  port.onDisconnect.addListener(() => {
    // Reading lastError keeps Chrome from logging it as unchecked.
    void chrome.runtime.lastError;
    if (finished) return;
    finished = true;
    onEvent({ type: 'error', code: 'network', message: 'The connection to the model closed.' });
  });
  port.postMessage(req);
  return () => {
    if (finished) return;
    finished = true;
    port.disconnect();
  };
};
