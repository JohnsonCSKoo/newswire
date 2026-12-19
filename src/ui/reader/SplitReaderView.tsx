import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import {
  COPY,
  CloseIcon,
  IconButton,
  SplitIcon,
  SplitPane,
  StackIcon,
  type SplitPaneOrientation,
  type SplitPaneTarget,
} from '@ui/design-system';
import { ArticlePane, type ArticlePaneProps } from './ArticlePane';

export interface SplitReaderViewProps {
  /** Props forwarded to the primary `ArticlePane`. */
  article: ArticlePaneProps;
  /** Secondary pane content (typically the comments thread view). */
  children: ComponentChildren;
  /** Optional header element rendered above the comments pane. */
  commentsHeader?: ComponentChildren;
  /** Controlled split orientation. */
  orientation?: SplitPaneOrientation;
  /** Initial uncontrolled split orientation. Default `'horizontal'`. */
  defaultOrientation?: SplitPaneOrientation;
  onOrientationChange?: (orientation: SplitPaneOrientation) => void;
  /** Initial / controlled ratio for horizontal (side-by-side) split. Default 0.5. */
  ratioHorizontal?: number;
  /** Initial / controlled ratio for vertical (stacked) split. Default 0.5. */
  ratioVertical?: number;
  /** Fired whenever the divider moves, reporting the ratio and active orientation. */
  onRatioChange?: (ratio: number, orientation: SplitPaneOrientation) => void;
  onClose?: () => void;
  /** Shown in the toolbar, for split views that cover the page they came from. */
  title?: string;
  titleHref?: string;
  /** Show only this pane at first. Default: both. */
  defaultPane?: SplitPaneTarget | null;
  class?: string;
}

const PANE_CHOICES: readonly { pane: SplitPaneTarget | null; label: string }[] = [
  { pane: 'primary', label: 'Article' },
  { pane: null, label: 'Both' },
  { pane: 'secondary', label: 'Comments' },
];

/** Uses the composed path: inside a shadow root, `event.target` is only the host. */
function shouldIgnoreEscape(event: KeyboardEvent): boolean {
  return event.composedPath().some((node) => {
    if (!(node instanceof HTMLElement)) return false;
    return (
      node.isContentEditable ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) ||
      node.matches('.nw-dialog-backdrop, .nw-palette-backdrop')
    );
  });
}

export function SplitReaderView({
  article,
  children,
  commentsHeader,
  orientation: controlledOrientation,
  defaultOrientation = 'horizontal',
  onOrientationChange,
  ratioHorizontal = 0.5,
  ratioVertical = 0.5,
  onRatioChange,
  onClose,
  title,
  titleHref,
  defaultPane = null,
  class: className,
}: SplitReaderViewProps) {
  const [internalOrientation, setInternalOrientation] =
    useState<SplitPaneOrientation>(defaultOrientation);
  const [ratios, setRatios] = useState<Record<SplitPaneOrientation, number>>({
    horizontal: ratioHorizontal,
    vertical: ratioVertical,
  });
  const [onlyPane, setOnlyPane] = useState<SplitPaneTarget | null>(defaultPane);

  const orientation = controlledOrientation ?? internalOrientation;
  const activeRatio = ratios[orientation];

  useEffect(() => {
    setRatios((prev) => ({ ...prev, horizontal: ratioHorizontal }));
  }, [ratioHorizontal]);

  useEffect(() => {
    setRatios((prev) => ({ ...prev, vertical: ratioVertical }));
  }, [ratioVertical]);

  useEffect(() => {
    if (!onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || shouldIgnoreEscape(event)) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const handleToggleOrientation = useCallback(() => {
    const next: SplitPaneOrientation = orientation === 'horizontal' ? 'vertical' : 'horizontal';
    if (controlledOrientation === undefined) {
      setInternalOrientation(next);
    }
    onOrientationChange?.(next);
  }, [controlledOrientation, onOrientationChange, orientation]);

  const handleRatioChange = useCallback(
    (nextRatio: number, nextOrientation: SplitPaneOrientation) => {
      setRatios((prev) => ({ ...prev, [nextOrientation]: nextRatio }));
      onRatioChange?.(nextRatio, nextOrientation);
    },
    [onRatioChange],
  );

  const classes = ['nw-split-reader', className].filter(Boolean).join(' ');

  return (
    <div class={classes} data-orientation={orientation} data-pane={onlyPane ?? 'both'}>
      <div class="nw-split-reader__bar" role="toolbar" aria-label="Split view controls">
        {title ? (
          <a class="nw-split-reader__title" href={titleHref}>
            {title}
          </a>
        ) : null}
        <div class="nw-split-reader__group">
          <div class="nw-ladder-switcher" role="group" aria-label="Visible panes">
            {PANE_CHOICES.map(({ pane, label }) => (
              <button
                key={label}
                type="button"
                class="nw-ladder-step"
                aria-pressed={onlyPane === pane ? 'true' : 'false'}
                onClick={() => setOnlyPane(pane)}
              >
                {label}
              </button>
            ))}
          </div>

          <IconButton
            aria-label={
              orientation === 'horizontal'
                ? 'Switch to vertical split'
                : 'Switch to horizontal split'
            }
            size="sm"
            title={orientation === 'horizontal' ? 'Stack panes' : 'Panes side by side'}
            disabled={onlyPane !== null}
            onClick={handleToggleOrientation}
          >
            {orientation === 'horizontal' ? <StackIcon size={15} /> : <SplitIcon size={15} />}
          </IconButton>

          {onClose ? (
            <IconButton
              aria-label={COPY.split.closeSplit}
              size="sm"
              title={`${COPY.split.closeSplit} (Esc)`}
              onClick={onClose}
            >
              <CloseIcon size={16} />
            </IconButton>
          ) : null}
        </div>
      </div>

      <div class="nw-split-reader__body">
        <SplitPane
          orientation={orientation}
          ratio={activeRatio}
          defaultRatio={orientation === 'horizontal' ? ratioHorizontal : ratioVertical}
          onRatioChange={handleRatioChange}
          fullscreenPane={onlyPane}
          primary={
            <div class="nw-split-reader__pane">
              <ArticlePane {...article} />
            </div>
          }
          secondary={
            <section class="nw-split-reader__pane" aria-label="Comments pane">
              {commentsHeader}
              <div class="nw-split-reader__comments" tabIndex={-1}>
                {children}
              </div>
            </section>
          }
        />
      </div>
    </div>
  );
}
