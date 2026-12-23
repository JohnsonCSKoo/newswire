import { CHAT_PORT, type ChatPortEvent, type ChatPortRequest } from '@core/messages';
import type { ChatService } from '@core/services';
import { SummarizeError } from '@features/summarize';

/**
 * One port per question: the page sends the request, text streams back, and closing the port
 * (Stop, a closed pane, a closed tab) stops the model.
 */
export function serveChatPorts(
  onConnect: Pick<typeof chrome.runtime.onConnect, 'addListener'>,
  getChat: () => Promise<ChatService>,
): void {
  onConnect.addListener((port) => {
    if (port.name !== CHAT_PORT) return;
    const controller = new AbortController();
    const send = (event: ChatPortEvent) => {
      if (!controller.signal.aborted) port.postMessage(event);
    };
    port.onDisconnect.addListener(() => controller.abort());
    port.onMessage.addListener((message: unknown) => {
      const request = message as ChatPortRequest;
      void (async () => {
        try {
          const chat = await getChat();
          const reply = await chat.ask({
            ...request,
            signal: controller.signal,
            onText: (text) => send({ type: 'text', text }),
          });
          send({ type: 'done', ...reply });
        } catch (err) {
          send({
            type: 'error',
            code: err instanceof SummarizeError ? err.code : 'unknown',
            message: err instanceof Error ? err.message : 'The model could not answer.',
          });
        }
      })();
    });
  });
}
