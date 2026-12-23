import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { ChatInfo, ChatTargetKind, ChatTurn } from '@core/types';
import type { ChatClient } from './client';

export interface ChatTarget {
  kind: ChatTargetKind;
  id: string;
}

export interface ChatState {
  /** Answered questions, oldest first: a question, its answer, and so on. */
  turns: ChatTurn[];
  /** The question being answered, or the one that failed. */
  question?: string;
  /** The answer so far. Empty until the first words arrive. */
  partial: string;
  /** 'opening' loads the text; 'answering' waits for or streams a reply. */
  status: 'idle' | 'opening' | 'answering';
  error?: string;
  info?: ChatInfo;
  draft: string;
}

export interface ChatSession extends ChatState {
  /** Loads the text ahead of the first question, so the panel can say what it covers. */
  open(): void;
  setDraft(text: string): void;
  ask(question: string): void;
  stop(): void;
  /** Repeats what failed: loading the text, or the last question. */
  retry(): void;
  /** Forgets the conversation and starts again from the text. */
  clear(): void;
}

const EMPTY: ChatState = { turns: [], partial: '', status: 'idle', draft: '' };

const messageOf = (err: unknown) =>
  err instanceof Error && err.message ? err.message : 'The model could not answer.';

interface Live {
  conversationId: string;
  state: ChatState;
  /** Changes whenever running work is replaced, so late results are ignored. */
  run: number;
  stop?: () => void;
}

/**
 * Conversations by target. They last as long as the page and are never stored. Each question sends
 * the whole conversation, so one still works after Chrome restarts the extension.
 */
export function useChats(client: ChatClient): (target: ChatTarget) => ChatSession {
  const [, rerender] = useState(0);
  const chats = useRef(new Map<string, Live>());
  const clientRef = useRef(client);
  clientRef.current = client;

  const liveFor = useCallback((target: ChatTarget): Live => {
    const key = `${target.kind}:${target.id}`;
    let live = chats.current.get(key);
    if (!live) {
      live = { conversationId: crypto.randomUUID(), state: EMPTY, run: 0 };
      chats.current.set(key, live);
    }
    return live;
  }, []);

  const update = useCallback((live: Live, patch: Partial<ChatState>) => {
    live.state = { ...live.state, ...patch };
    rerender((n) => n + 1);
  }, []);

  const halt = useCallback((live: Live) => {
    live.run += 1;
    live.stop?.();
    live.stop = undefined;
  }, []);

  useEffect(() => {
    const all = chats.current;
    return () => all.forEach(halt);
  }, [halt]);

  const open = useCallback(
    (target: ChatTarget) => {
      const live = liveFor(target);
      if (live.state.status !== 'idle' || live.state.info || live.state.question) return;
      halt(live);
      const { run, conversationId } = live;
      update(live, { status: 'opening', error: undefined });
      clientRef.current
        .prepare({ conversationId, targetKind: target.kind, targetId: target.id })
        .then(
          (info) => {
            if (live.run === run) update(live, { status: 'idle', info });
          },
          (err: unknown) => {
            if (live.run === run) update(live, { status: 'idle', error: messageOf(err) });
          },
        );
    },
    [halt, liveFor, update],
  );

  const ask = useCallback(
    (target: ChatTarget, text: string) => {
      const question = text.trim();
      const live = liveFor(target);
      if (!question || live.state.status === 'answering') return;
      halt(live);
      const { run, conversationId } = live;
      const request = { conversationId, targetKind: target.kind, targetId: target.id };
      update(live, { question, partial: '', status: 'answering', error: undefined, draft: '' });

      const fail = (message: string) =>
        update(live, { status: 'idle', partial: '', error: message });

      void (async () => {
        try {
          // Also restarts the offscreen document, which Chrome may have closed since.
          const info = await clientRef.current.prepare(request);
          if (live.run !== run) return;
          update(live, { info });
          const turns: ChatTurn[] = [...live.state.turns, { role: 'user', text: question }];
          live.stop = clientRef.current.ask({ ...request, turns }, (event) => {
            if (live.run !== run) return;
            if (event.type === 'text') {
              update(live, { partial: event.text });
              return;
            }
            live.stop = undefined;
            if (event.type === 'error') {
              fail(event.message);
              return;
            }
            update(live, {
              turns: [...turns, { role: 'assistant', text: event.text }],
              question: undefined,
              partial: '',
              status: 'idle',
            });
          });
        } catch (err) {
          if (live.run === run) fail(messageOf(err));
        }
      })();
    },
    [halt, liveFor, update],
  );

  const stop = useCallback(
    (target: ChatTarget) => {
      const live = liveFor(target);
      const { status, question, partial, turns, draft } = live.state;
      if (status === 'idle') return;
      halt(live);
      // Keep what was written. With nothing written yet, hand the question back for editing.
      update(live, {
        status: 'idle',
        question: undefined,
        partial: '',
        ...(question && partial
          ? {
              turns: [
                ...turns,
                { role: 'user', text: question },
                { role: 'assistant', text: partial },
              ],
            }
          : { draft: draft || question || '' }),
      });
    },
    [halt, liveFor, update],
  );

  const session = useCallback(
    (target: ChatTarget): ChatSession => {
      const live = liveFor(target);
      return {
        ...live.state,
        open: () => open(target),
        setDraft: (draft) => update(live, { draft }),
        ask: (question) => ask(target, question),
        stop: () => stop(target),
        retry: () => {
          if (live.state.question) ask(target, live.state.question);
          else open(target);
        },
        clear: () => {
          halt(live);
          live.conversationId = crypto.randomUUID();
          live.state = EMPTY;
          open(target);
        },
      };
    },
    [ask, halt, liveFor, open, stop, update],
  );

  return session;
}
