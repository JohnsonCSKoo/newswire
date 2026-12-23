// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatPortEvent, ChatPortRequest } from '@core/messages';
import type { ChatInfo } from '@core/types';
import type { ChatClient } from './client';
import { useChats, type ChatSession, type ChatTarget } from './use-chats';

const INFO: ChatInfo = { provider: 'ollama', model: 'm' };
const THREAD: ChatTarget = { kind: 'thread', id: '1' };

describe('useChats', () => {
  let container: HTMLDivElement;
  let chatWith: (target: ChatTarget) => ChatSession;
  let asked: Array<{ req: ChatPortRequest; emit: (e: ChatPortEvent) => void; stop: () => void }>;
  let prepare: ReturnType<typeof vi.fn<ChatClient['prepare']>>;

  const chat = () => chatWith(THREAD);
  const settle = () => act(async () => void (await Promise.resolve()));
  const run = async (fn: () => void) => {
    act(fn);
    await settle();
  };

  beforeEach(() => {
    container = document.createElement('div');
    asked = [];
    prepare = vi.fn<ChatClient['prepare']>(async () => INFO);
    const client: ChatClient = {
      prepare,
      ask(req, emit) {
        const stop = vi.fn();
        asked.push({ req, emit, stop });
        return stop;
      },
    };
    const Host = () => {
      chatWith = useChats(client);
      return null;
    };
    act(() => render(<Host />, container));
  });
  afterEach(() => act(() => render(null, container)));

  it('streams an answer and sends the conversation with the next question', async () => {
    await run(() => chat().open());
    expect(chat()).toMatchObject({ status: 'idle', info: INFO });

    await run(() => chat().ask(' Why? '));
    expect(chat()).toMatchObject({ status: 'answering', question: 'Why?', draft: '' });
    act(() => asked[0]!.emit({ type: 'text', text: 'Bec' }));
    expect(chat().partial).toBe('Bec');
    act(() => asked[0]!.emit({ type: 'done', text: 'Because.', model: 'm' }));
    expect(chat()).toMatchObject({ status: 'idle', partial: '', question: undefined });

    await run(() => chat().ask('And?'));
    expect(asked[1]!.req).toMatchObject({
      targetKind: 'thread',
      targetId: '1',
      conversationId: asked[0]!.req.conversationId,
      turns: [
        { role: 'user', text: 'Why?' },
        { role: 'assistant', text: 'Because.' },
        { role: 'user', text: 'And?' },
      ],
    });
  });

  it('stops the model, keeps what it wrote and ignores what arrives later', async () => {
    await run(() => chat().ask('Why?'));
    act(() => asked[0]!.emit({ type: 'text', text: 'Partly' }));
    act(() => chat().stop());
    expect(asked[0]!.stop).toHaveBeenCalledOnce();
    act(() => asked[0]!.emit({ type: 'done', text: 'Partly right', model: 'm' }));
    expect(chat().status).toBe('idle');
    expect(chat().turns.at(-1)).toEqual({ role: 'assistant', text: 'Partly' });
  });

  it('gives the question back when stopped before any words', async () => {
    await run(() => chat().ask('Why?'));
    act(() => chat().stop());
    expect(chat()).toMatchObject({ turns: [], question: undefined, draft: 'Why?' });
  });

  it('never asks the model when stopped while the text is still loading', async () => {
    let ready!: (info: ChatInfo) => void;
    prepare.mockReturnValueOnce(new Promise((resolve) => (ready = resolve)));
    await run(() => chat().ask('Why?'));
    act(() => chat().stop());
    await run(() => ready(INFO));
    expect(asked).toHaveLength(0);
  });

  it('retries a failed question without repeating it in the conversation', async () => {
    await run(() => chat().ask('Why?'));
    act(() => asked[0]!.emit({ type: 'error', code: 'network', message: 'Offline.' }));
    expect(chat()).toMatchObject({ status: 'idle', error: 'Offline.', question: 'Why?' });
    await run(() => chat().retry());
    expect(asked[1]!.req.turns).toEqual([{ role: 'user', text: 'Why?' }]);
    expect(chat().error).toBeUndefined();
  });

  it('retries loading after a missing permission', async () => {
    prepare.mockRejectedValueOnce(new Error('Grant access first.'));
    await run(() => chat().open());
    expect(chat()).toMatchObject({ status: 'idle', error: 'Grant access first.' });
    await run(() => chat().retry());
    expect(chat()).toMatchObject({ info: INFO, error: undefined });
  });

  it('starts a new conversation when cleared, and stops everything when it goes away', async () => {
    await run(() => chat().ask('Why?'));
    const first = asked[0]!;
    await run(() => chat().clear());
    expect(first.stop).toHaveBeenCalled();
    expect(chat().turns).toEqual([]);
    await run(() => chat().ask('New?'));
    expect(asked[1]!.req.conversationId).not.toBe(first.req.conversationId);
    act(() => render(null, container));
    expect(asked[1]!.stop).toHaveBeenCalled();
  });
});
