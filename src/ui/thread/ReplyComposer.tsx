import { useEffect, useRef, useState } from 'preact/hooks';
import type { ReplyForm } from '@core/types';
import { Button, COPY } from '@ui/design-system';

export interface ReplyComposerProps {
  form: ReplyForm;
  onSubmitReply: (form: ReplyForm, text: string) => void | Promise<void>;
  onCancel: () => void;
  submitting?: boolean;
  initialText?: string;
  autoFocus?: boolean;
}

export function ReplyComposer({
  form,
  onSubmitReply,
  onCancel,
  submitting = false,
  initialText = '',
  autoFocus = true,
}: ReplyComposerProps) {
  const [text, setText] = useState(initialText);
  const [preview, setPreview] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (autoFocus && !preview) {
      textareaRef.current?.focus();
    }
  }, [autoFocus, preview]);

  const canSubmit = text.trim().length > 0 && !submitting;

  const submit = () => {
    if (!canSubmit) return;
    void onSubmitReply(form, text);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      submit();
    }
  };

  return (
    <div class="nw-reply-composer" data-reply-composer="true">
      {preview ? (
        <div class="nw-reply-composer__preview" aria-label="Reply preview">
          {text.trim() ? text : 'Nothing to preview yet.'}
        </div>
      ) : (
        <textarea
          ref={textareaRef}
          class="nw-reply-composer__textarea"
          aria-label={COPY.thread.writeReply}
          placeholder={COPY.thread.writeReply}
          value={text}
          disabled={submitting}
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
      )}

      <div class="nw-reply-composer__foot">
        <span class="nw-reply-composer__hint">
          {COPY.thread.replyHint} (Ctrl/⌘+Enter to post, Esc to cancel)
        </span>
        <div class="nw-reply-composer__actions">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setPreview((prev) => !prev)}
            disabled={submitting}
          >
            {preview ? 'Edit' : COPY.thread.preview}
          </Button>
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={submitting}>
            {COPY.common.cancel}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={submitting}
            disabled={!canSubmit}
            onClick={submit}
          >
            {COPY.thread.postReply}
          </Button>
        </div>
      </div>
    </div>
  );
}
