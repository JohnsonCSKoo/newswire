import { useEffect, useRef, useState } from 'preact/hooks';
import type { ChatTargetKind, ItemId } from '@core/types';
import {
  Button,
  CloseIcon,
  COPY,
  ErrorState,
  IconButton,
  MessageQuestionIcon,
  Skeleton,
  Tag,
} from '@ui/design-system';
import { modelLabel } from './model-label';
import { ReplyText } from './ReplyText';
import type { ChatSession } from './use-chats';

export interface ChatPanelProps {
  chat: ChatSession;
  targetKind: ChatTargetKind;
  /** False when no AI provider is chosen. */
  configured?: boolean;
  /** Comments a reply may link to. */
  commentIds?: ReadonlySet<ItemId>;
  onJumpToComment?: (commentId: ItemId) => void;
  onConfigure?: () => void;
  onClose?: () => void;
}

const BOTTOM_THRESHOLD_PX = 24;

function isAtBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD_PX;
}

/** Give it a `key` per target: it stops a running answer when it goes away. */
export function ChatPanel({
  chat,
  targetKind,
  configured = true,
  commentIds,
  onJumpToComment,
  onConfigure,
  onClose,
}: ChatPanelProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;

  const stickToBottomRef = useRef(true);
  const actionHadFocusRef = useRef(false);
  const prevAnsweringRef = useRef(false);
  const [stoppedTurnIndex, setStoppedTurnIndex] = useState<number | null>(null);

  const answering = chat.status === 'answering';
  const opening = chat.status === 'opening';
  const coverage = chat.info?.coverage;
  const hasConversation = chat.turns.length > 0 || Boolean(chat.question) || answering;
  const isEmpty = !opening && !hasConversation && !chat.error;
  const canSend = Boolean(chat.draft.trim());

  useEffect(() => {
    if (!configured) return;
    inputRef.current?.focus({ preventScroll: true });
    chatRef.current.open();
    return () => chatRef.current.stop();
  }, [configured]);

  // Auto-grow the textarea up to CSS max-height without collapsing below one row.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
      // scrollHeight leaves out the border.
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      // Rounding can leave a pixel over; only show a scrollbar once the height limit is reached.
      el.style.overflowY = el.scrollHeight > el.clientHeight + 4 ? 'auto' : 'hidden';
    }
  }, [chat.draft, configured]);

  // Follow new text while the reader is at the bottom; never pull them down if they scrolled up.
  useEffect(() => {
    const el = logRef.current;
    if (!el || !stickToBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [chat.turns.length, chat.question, chat.partial, chat.status]);

  // Keep keyboard focus when Stop swaps back to a disabled Ask button.
  useEffect(() => {
    const wasAnswering = prevAnsweringRef.current;
    prevAnsweringRef.current = answering;
    if (wasAnswering && !answering && actionHadFocusRef.current && !canSend) {
      actionHadFocusRef.current = false;
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [answering, canSend]);

  const handleLogScroll = () => {
    const el = logRef.current;
    if (!el) return;
    stickToBottomRef.current = isAtBottom(el);
  };

  const askQuestion = (text: string) => {
    if (!text.trim() || answering) return;
    setStoppedTurnIndex(null);
    stickToBottomRef.current = true;
    chat.ask(text);
    // A clicked suggestion disappears and would take the focus with it.
    inputRef.current?.focus({ preventScroll: true });
  };

  const submit = () => askQuestion(chat.draft);

  const handleStop = () => {
    if (chat.partial) {
      setStoppedTurnIndex(chat.turns.length + 1);
    }
    chat.stop();
    queueMicrotask(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
  };

  const handleClear = () => {
    setStoppedTurnIndex(null);
    stickToBottomRef.current = true;
    chat.clear();
    inputRef.current?.focus({ preventScroll: true });
  };

  const reply = (text: string) => (
    <ReplyText text={text} commentIds={commentIds} onJumpToComment={onJumpToComment} />
  );

  return (
    <section
      class="nw-chat-panel"
      aria-label={COPY.chat.title(targetKind)}
      aria-busy={configured && (opening || answering) ? 'true' : undefined}
    >
      <header class="nw-chat-panel__header">
        <div class="nw-chat-panel__title-group">
          <MessageQuestionIcon size={15} />
          <h3 class="nw-chat-panel__title">{COPY.chat.title(targetKind)}</h3>
          {chat.info ? (
            <Tag tone="default">{modelLabel(chat.info.provider, chat.info.model)}</Tag>
          ) : null}
        </div>
        <div class="nw-chat-panel__actions">
          {chat.turns.length > 0 ? (
            <Button variant="ghost" size="sm" onClick={handleClear}>
              {COPY.chat.clear}
            </Button>
          ) : null}
          {onClose ? (
            <IconButton
              aria-label={COPY.chat.close}
              size="sm"
              onClick={onClose}
              tooltip={COPY.chat.close}
            >
              <CloseIcon size={14} />
            </IconButton>
          ) : null}
        </div>
      </header>

      {!configured ? (
        <div class="nw-chat-notice" role="status">
          <span>{COPY.chat.off}</span>
          {onConfigure ? (
            <Button variant="secondary" size="sm" onClick={onConfigure}>
              {COPY.chat.openSettings}
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          {coverage ? (
            <p class="nw-chat-panel__coverage">{COPY.chat.coverage(targetKind, coverage)}</p>
          ) : null}

          <div
            ref={logRef}
            class={['nw-chat-log', !hasConversation && !opening ? 'nw-chat-log--empty' : '']
              .filter(Boolean)
              .join(' ')}
            onScroll={handleLogScroll}
          >
            {opening && !hasConversation ? (
              <div class="nw-chat-opening" role="status">
                <span class="nw-btn-spinner" aria-hidden="true" />
                <span>{COPY.chat.reading(targetKind)}</span>
              </div>
            ) : null}

            {isEmpty ? (
              <div class="nw-chat-suggestions" role="group" aria-label={COPY.chat.suggestionsLabel}>
                {COPY.chat.suggestions(targetKind).map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    class="nw-chat-suggestion"
                    onClick={() => askQuestion(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            ) : null}

            {chat.turns.map((turn, i) => (
              <div key={i} class={`nw-chat-turn nw-chat-turn--${turn.role}`}>
                {turn.role === 'user' ? (
                  <p class="nw-chat-turn__question">{turn.text}</p>
                ) : (
                  <>
                    {reply(turn.text)}
                    {stoppedTurnIndex === i ? (
                      <p class="nw-chat-turn__stopped">{COPY.chat.stopped}</p>
                    ) : null}
                  </>
                )}
              </div>
            ))}

            {chat.question ? (
              <div class="nw-chat-turn nw-chat-turn--user">
                <p class="nw-chat-turn__question">{chat.question}</p>
              </div>
            ) : null}

            {answering ? (
              <div
                class={[
                  'nw-chat-turn',
                  'nw-chat-turn--assistant',
                  chat.partial ? 'nw-chat-turn--streaming' : 'nw-chat-turn--waiting',
                ].join(' ')}
                aria-busy="true"
              >
                {chat.partial ? (
                  <>
                    {reply(chat.partial)}
                    <span class="nw-chat-stream-caret" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <div class="nw-chat-waiting">
                      <span class="nw-btn-spinner" aria-hidden="true" />
                      <span>
                        {chat.turns.length === 0
                          ? COPY.chat.reading(targetKind)
                          : COPY.chat.answering}
                      </span>
                    </div>
                    <div class="nw-chat-skeleton" aria-hidden="true">
                      <Skeleton width="86%" height={13} />
                      <Skeleton width="68%" height={13} />
                    </div>
                  </>
                )}
              </div>
            ) : null}
          </div>

          {/* Read out whole when it is done, not word by word. */}
          <div class="nw-sr-only" role="status">
            {answering ? COPY.chat.answering : (chat.turns.at(-1)?.text ?? '')}
          </div>

          {chat.error ? (
            <ErrorState
              class="nw-chat-error"
              heading={COPY.chat.errorHeading}
              body={chat.error}
              retryLabel={COPY.chat.retry}
              onRetry={() => {
                setStoppedTurnIndex(null);
                stickToBottomRef.current = true;
                chat.retry();
              }}
              extraActions={
                onConfigure ? (
                  <Button variant="secondary" size="sm" onClick={onConfigure}>
                    {COPY.chat.openSettings}
                  </Button>
                ) : null
              }
            />
          ) : null}

          <form
            class="nw-chat-form"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              ref={inputRef}
              class="nw-chat-form__input"
              rows={1}
              aria-label={COPY.chat.placeholder(targetKind)}
              placeholder={COPY.chat.placeholder(targetKind)}
              value={chat.draft}
              onInput={(e) => chat.setDraft(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                  e.preventDefault();
                  if (!answering) submit();
                }
              }}
            />
            <Button
              type={answering ? 'button' : 'submit'}
              variant={answering ? 'secondary' : 'primary'}
              size="sm"
              class="nw-chat-form__action"
              disabled={!answering && !canSend}
              onFocus={() => {
                actionHadFocusRef.current = true;
              }}
              onBlur={() => {
                actionHadFocusRef.current = false;
              }}
              onClick={answering ? handleStop : undefined}
            >
              {answering ? COPY.chat.stop : COPY.chat.send}
            </Button>
          </form>
        </>
      )}
    </section>
  );
}
