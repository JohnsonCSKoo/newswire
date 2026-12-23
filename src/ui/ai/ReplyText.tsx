import { useMemo } from 'preact/hooks';
import type { ItemId } from '@core/types';
import { parseReply, type ReplySpan } from '@features/chat/format';

export interface ReplyTextProps {
  text: string;
  /** Comments that exist in this thread. A citation of anything else is dropped. */
  commentIds?: ReadonlySet<ItemId>;
  onJumpToComment?: (commentId: ItemId) => void;
}

/** Shows a model's reply as text nodes only. Never pass a reply to `innerHTML`. */
export function ReplyText({ text, commentIds, onJumpToComment }: ReplyTextProps) {
  const blocks = useMemo(
    () => parseReply(text, (id) => commentIds?.has(id) ?? false),
    [text, commentIds],
  );

  const renderSpans = (spans: ReplySpan[]) =>
    spans.map((span, i) => {
      switch (span.type) {
        case 'strong':
          return <strong key={i}>{span.text}</strong>;
        case 'em':
          return <em key={i}>{span.text}</em>;
        case 'code':
          return (
            <code key={i} class="nw-chat-reply__inline-code">
              {span.text}
            </code>
          );
        case 'cite':
          return (
            <button
              key={i}
              type="button"
              class="nw-summary-citation nw-chat-reply__cite"
              title={`Jump to comment #${span.commentId}`}
              aria-label={`Jump to comment ${span.commentId}`}
              onClick={() => onJumpToComment?.(span.commentId)}
            >
              [{span.commentId}]
            </button>
          );
        default:
          return span.text;
      }
    });

  return (
    <div class="nw-chat-reply">
      {blocks.map((block, i) => {
        if (block.type === 'code') {
          return (
            <pre key={i} class="nw-chat-reply__pre" tabIndex={0}>
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === 'list') {
          const items = block.items.map((spans, j) => <li key={j}>{renderSpans(spans)}</li>);
          return block.ordered ? (
            <ol key={i} start={block.start} class="nw-chat-reply__list">
              {items}
            </ol>
          ) : (
            <ul key={i} class="nw-chat-reply__list">
              {items}
            </ul>
          );
        }
        return (
          <p
            key={i}
            class={block.type === 'heading' ? 'nw-chat-reply__heading' : 'nw-chat-reply__p'}
          >
            {renderSpans(block.spans)}
          </p>
        );
      })}
    </div>
  );
}
