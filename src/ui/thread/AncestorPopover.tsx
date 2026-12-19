import type { Comment, ItemId } from '@core/types';
import { Button, COPY, Tag } from '@ui/design-system';
import { snippetFromHtml } from './utils';

export interface AncestorPopoverProps {
  ancestors: readonly Comment[];
  onJumpTo: (commentId: ItemId) => void;
  onClose: () => void;
}

export function AncestorPopover({ ancestors, onJumpTo, onClose }: AncestorPopoverProps) {
  if (ancestors.length === 0) return null;

  return (
    <aside class="nw-ancestor-popover" role="region" aria-label={COPY.thread.parentChain}>
      <div class="nw-ancestor-popover__head">
        <span>
          {COPY.thread.parentChain} ({ancestors.length}{' '}
          {ancestors.length === 1 ? 'level' : 'levels'})
        </span>
        <Button variant="ghost" size="sm" onClick={onClose}>
          {COPY.common.close}
        </Button>
      </div>

      {ancestors.map((ancestor) => (
        <div key={ancestor.id} class="nw-ancestor-row" data-ancestor-id={ancestor.id}>
          <div class="nw-ancestor-row__text">
            <strong>{ancestor.by ?? '[deleted]'}</strong>{' '}
            {ancestor.op ? <Tag tone="accent">OP</Tag> : null} <span>(D{ancestor.depth}):</span>{' '}
            <span>
              {ancestor.deleted
                ? COPY.thread.deletedTombstone
                : ancestor.dead
                  ? COPY.thread.flaggedTombstone
                  : snippetFromHtml(ancestor.html, 160)}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              onJumpTo(ancestor.id);
              onClose();
            }}
          >
            {COPY.thread.jumpToComment}
          </Button>
        </div>
      ))}
    </aside>
  );
}
