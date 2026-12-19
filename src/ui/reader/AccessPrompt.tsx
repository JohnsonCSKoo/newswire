import type { ComponentChildren } from 'preact';
import { Button, COPY } from '@ui/design-system';

/** Shown when Chrome has not been given access to article sites yet. */
export function AccessPrompt({
  onGrant,
  extraActions,
}: {
  onGrant?: () => void;
  extraActions?: ComponentChildren;
}) {
  return (
    <div class="nw-state-view" role="status">
      <h3 class="nw-state-view-title">{COPY.split.accessHeading}</h3>
      <p class="nw-state-view-body">{COPY.split.accessBody}</p>
      <div class="nw-state-view-actions">
        {onGrant ? (
          <Button variant="primary" size="sm" onClick={onGrant}>
            {COPY.split.grantSiteAccess}
          </Button>
        ) : null}
        {extraActions}
      </div>
    </div>
  );
}
