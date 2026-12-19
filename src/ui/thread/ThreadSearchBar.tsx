import type { RefObject } from 'preact';
import {
  Button,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  COPY,
  IconButton,
  SearchIcon,
} from '@ui/design-system';

export interface ThreadSearchBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  matchCount: number;
  activeMatchIndex: number;
  onPrevMatch: () => void;
  onNextMatch: () => void;
  onClear: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
}

export function ThreadSearchBar({
  query,
  onQueryChange,
  matchCount,
  activeMatchIndex,
  onPrevMatch,
  onNextMatch,
  onClear,
  inputRef,
}: ThreadSearchBarProps) {
  const hasQuery = query.trim().length > 0;

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClear();
      return;
    }
    if (event.key === 'Enter' && matchCount > 0) {
      event.preventDefault();
      if (event.shiftKey) onPrevMatch();
      else onNextMatch();
    }
  };

  return (
    <div class="nw-thread-search" role="search" aria-label="Search in thread">
      <div class="nw-thread-search__input-wrap">
        <span class="nw-thread-search__icon" aria-hidden="true">
          <SearchIcon size={14} />
        </span>
        <input
          ref={inputRef}
          type="search"
          class="nw-thread-search__input"
          aria-label={COPY.thread.searchPlaceholder}
          placeholder={COPY.thread.searchPlaceholder}
          value={query}
          onInput={(e) => onQueryChange(e.currentTarget.value)}
          onKeyDown={handleKeyDown}
        />
      </div>

      {hasQuery ? (
        <>
          <span class="nw-thread-search__count" role="status" aria-live="polite">
            {matchCount > 0 ? `${activeMatchIndex + 1} / ${matchCount}` : '0 matches'}
          </span>

          <IconButton
            aria-label="Previous match"
            size="sm"
            bordered
            disabled={matchCount === 0}
            onClick={onPrevMatch}
          >
            <ChevronUpIcon size={14} />
          </IconButton>

          <IconButton
            aria-label="Next match"
            size="sm"
            bordered
            disabled={matchCount === 0}
            onClick={onNextMatch}
          >
            <ChevronDownIcon size={14} />
          </IconButton>

          <Button variant="ghost" size="sm" icon={<CloseIcon size={12} />} onClick={onClear}>
            {COPY.common.clear}
          </Button>
        </>
      ) : null}
    </div>
  );
}
