import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Button, COPY, Popover } from '@ui/design-system';
import type { FeedTopicFilter } from './FeedView';

export interface TopicPickerProps {
  topicFilter: FeedTopicFilter;
}

const POPOVER_MAX_WIDTH = 288;
const VIEWPORT_MARGIN = 12;

export function TopicPicker({ topicFilter }: TopicPickerProps) {
  const [open, setOpen] = useState(false);
  const [shiftPx, setShiftPx] = useState(0);
  const anchorWrapRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);

  const selectedSet = useMemo(() => new Set(topicFilter.selected), [topicFilter.selected]);
  const hasSelected = topicFilter.enabled && topicFilter.selected.length > 0;

  const buttonLabel = useMemo(() => {
    if (!hasSelected) return COPY.topics.button;
    if (topicFilter.selected.length === 1) {
      const id = topicFilter.selected[0]!;
      const match = topicFilter.topics.find((t) => t.id === id);
      return COPY.topics.buttonSelectedOne(match?.name ?? id);
    }
    return COPY.topics.buttonSelectedCount(topicFilter.selected.length);
  }, [hasSelected, topicFilter.selected, topicFilter.topics]);

  useEffect(() => {
    if (wasOpenRef.current && !open) {
      anchorWrapRef.current?.querySelector<HTMLButtonElement>('.nw-topic-picker__trigger')?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  const handleClose = useCallback(() => {
    setOpen(false);
  }, []);

  const handleToggleOpen = () => {
    if (!open && anchorWrapRef.current && typeof window !== 'undefined') {
      const rect = anchorWrapRef.current.getBoundingClientRect();
      const viewportW = window.innerWidth;
      if (viewportW > 0 && rect.width > 0) {
        const popW = Math.min(POPOVER_MAX_WIDTH, Math.max(200, viewportW - VIEWPORT_MARGIN * 2));
        const overflowRight = rect.left + popW - (viewportW - VIEWPORT_MARGIN);
        const maxShift = Math.max(0, rect.left - VIEWPORT_MARGIN);
        setShiftPx(overflowRight > 0 ? Math.min(maxShift, Math.ceil(overflowRight)) : 0);
      } else {
        setShiftPx(0);
      }
    }
    setOpen((prev) => !prev);
  };

  const handleToggleTopic = (id: string) => {
    const next = selectedSet.has(id)
      ? topicFilter.selected.filter((item) => item !== id)
      : [...topicFilter.selected, id];
    topicFilter.onChange(next);
  };

  return (
    <div
      ref={anchorWrapRef}
      class="nw-topic-picker"
      style={
        shiftPx > 0 ? ({ '--nw-tp-shift': `${shiftPx}px` } as Record<string, string>) : undefined
      }
    >
      <Popover
        open={open}
        onClose={handleClose}
        placement="bottom-start"
        ariaLabel={COPY.topics.popoverLabel}
        trigger={
          <Button
            variant={hasSelected ? 'primary' : 'secondary'}
            size="sm"
            class="nw-topic-picker__trigger"
            aria-expanded={open ? 'true' : 'false'}
            aria-haspopup="dialog"
            onClick={handleToggleOpen}
          >
            {buttonLabel}
          </Button>
        }
      >
        {!topicFilter.enabled ? (
          <div class="nw-topic-picker__enable">
            <p class="nw-topic-picker__enable-text">{COPY.topics.enableSummary}</p>
            <Button
              variant="primary"
              size="sm"
              class="nw-topic-picker__enable-btn"
              onClick={topicFilter.onEnable}
            >
              {COPY.topics.enableButton}
            </Button>
          </div>
        ) : (
          <div class="nw-topic-picker__panel">
            <div class="nw-topic-picker__head">
              <span class="nw-topic-picker__title">{COPY.topics.button}</span>
              {topicFilter.selected.length > 0 ? (
                <button
                  type="button"
                  class="nw-topic-picker__clear"
                  onClick={() => topicFilter.onChange([])}
                >
                  {COPY.common.clear}
                </button>
              ) : null}
            </div>

            {topicFilter.status === 'loading' ? (
              <div class="nw-topic-picker__status" role="status">
                <span class="nw-btn-spinner nw-topic-picker__spinner" aria-hidden="true" />
                <span>{COPY.topics.tagging}</span>
              </div>
            ) : topicFilter.status === 'error' ? (
              <div class="nw-topic-picker__status nw-topic-picker__status--error" role="alert">
                <span class="nw-topic-picker__error-text">
                  {topicFilter.error || COPY.topics.errorFallback}
                </span>
                <Button variant="secondary" size="sm" onClick={topicFilter.onRetry}>
                  {COPY.common.retry}
                </Button>
              </div>
            ) : null}

            <div class="nw-topic-picker__list" role="group" aria-label={COPY.topics.button}>
              {topicFilter.topics.map((topic) => {
                const checked = selectedSet.has(topic.id);
                const isEmpty = topic.count === 0;
                return (
                  <label
                    key={topic.id}
                    class={[
                      'nw-topic-picker__row',
                      checked ? 'nw-topic-picker__row--selected' : '',
                      isEmpty && !checked ? 'nw-topic-picker__row--empty' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <input
                      type="checkbox"
                      class="nw-topic-picker__checkbox"
                      checked={checked}
                      onChange={() => handleToggleTopic(topic.id)}
                    />
                    <span class="nw-topic-picker__name">{topic.name}</span>
                    <span class="nw-topic-picker__count nw-num">{topic.count}</span>
                  </label>
                );
              })}
            </div>

            <div class="nw-topic-picker__foot">
              <button
                type="button"
                class="nw-topic-picker__manage"
                onClick={() => {
                  setOpen(false);
                  topicFilter.onManage();
                }}
              >
                {COPY.topics.editTopics}
              </button>
            </div>
          </div>
        )}
      </Popover>
    </div>
  );
}
