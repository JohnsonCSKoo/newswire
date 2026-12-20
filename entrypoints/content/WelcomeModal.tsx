import { useEffect, useMemo, useRef } from 'preact/hooks';
import type {
  ColorScheme,
  Density,
  EffectiveSettings,
  Preset,
  ReadingMode,
  Story,
  SettingsPatch,
} from '@core/types';
import { Button, CheckIcon, CloseIcon, IconButton, useModalFocus } from '@ui/design-system';
import { StoryRow } from '@ui/feed';

export interface WelcomeModalProps {
  open: boolean;
  presets: readonly Preset[];
  activePresetId: string;
  scheme: 'light' | 'dark';
  settings: EffectiveSettings;
  onSelectPreset: (presetId: string) => void;
  onPatch: (patch: SettingsPatch) => void;
  onComplete: () => void;
  onSkip: () => void;
}

const SCHEME_CHOICES: readonly { value: ColorScheme; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const DENSITY_CHOICES: readonly { value: Density; label: string }[] = [
  { value: 'compact', label: 'Compact' },
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'spacious', label: 'Spacious' },
];

const READING_CHOICES: readonly { value: ReadingMode; label: string }[] = [
  { value: 'inpage-split', label: 'Split workspace' },
  { value: 'inline', label: 'Inline expand' },
  { value: 'newtab', label: 'New tab' },
];

const SCHEME_LABEL: Record<ColorScheme, string> = {
  auto: 'Auto',
  light: 'Light',
  dark: 'Dark',
};

const DENSITY_LABEL: Record<Density, string> = {
  compact: 'Compact',
  comfortable: 'Comfortable',
  spacious: 'Spacious',
};

const READING_LABEL: Record<ReadingMode, string> = {
  'inpage-split': 'Split workspace',
  inline: 'Inline expand',
  newtab: 'New tab',
  sidepanel: 'Side panel',
  'native-split': 'Chrome split',
};

const SAMPLE_NOW_MS = 1_760_000_000_000;
const SAMPLE_STORIES: readonly Story[] = [
  {
    id: 900_001,
    kind: 'story',
    rank: 1,
    title: 'SQLite on NVMe: Why fsync Latency Drops 4x with WAL2',
    url: 'https://example.com/wal2',
    domain: 'example.com',
    by: 'sample_user',
    score: 418,
    time: Math.floor(SAMPLE_NOW_MS / 1000) - 7_200,
    descendants: 184,
  },
  {
    id: 900_002,
    kind: 'story',
    rank: 2,
    title: 'Zero-Allocation JSON Streaming in 600 Lines of Zig',
    url: 'https://example.org/json',
    domain: 'example.org',
    by: 'another_user',
    score: 269,
    time: Math.floor(SAMPLE_NOW_MS / 1000) - 10_800,
    descendants: 74,
  },
];

interface SetupSnapshot {
  presetId: string;
  themeMode: ColorScheme;
  density: Density;
  openMode: ReadingMode;
  showFeedRail: boolean;
  scoresHidden: boolean;
}

interface ChangeEntry {
  label: string;
  from: string;
  to: string;
}

function takeSnapshot(activePresetId: string, settings: EffectiveSettings): SetupSnapshot {
  return {
    presetId: activePresetId,
    themeMode: settings.appearance.themeMode,
    density: settings.appearance.density,
    openMode: settings.reading.openMode,
    showFeedRail: settings.layout.showFeedRail,
    scoresHidden: settings.layout.scores === 'hidden',
  };
}

function getSwatchesForScheme(preset: Preset, scheme: 'light' | 'dark'): string[] {
  const preferred = { ...preset.tokens.all, ...preset.tokens[scheme] };
  return [
    preferred['--nw-chrome-bg'] ?? preferred['--nw-bg'] ?? '#EAECEF',
    preferred['--nw-surface'] ?? '#FFFFFF',
    preferred['--nw-text'] ?? '#111315',
    preferred['--nw-accent'] ?? '#C93B00',
  ];
}

function openModeCaption(openMode: ReadingMode, showFeedRail: boolean): string {
  if (openMode === 'inpage-split') {
    return showFeedRail ? 'Stories rail + article + comments' : 'Article + comments';
  }
  if (openMode === 'inline') return 'Expands article below the row';
  if (openMode === 'newtab') return 'Opens article in a new tab';
  return READING_LABEL[openMode];
}

export function WelcomeModal({
  open,
  presets,
  activePresetId,
  scheme,
  settings,
  onSelectPreset,
  onPatch,
  onComplete,
  onSkip,
}: WelcomeModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const initialRef = useRef<SetupSnapshot | null>(null);
  useModalFocus(dialogRef, open, onSkip);

  if (open && initialRef.current === null) {
    initialRef.current = takeSnapshot(activePresetId, settings);
  }

  useEffect(() => {
    if (!open) {
      initialRef.current = null;
    }
  }, [open]);

  const presetNames = useMemo(() => new Map(presets.map((p) => [p.id, p.name])), [presets]);

  if (!open) return null;

  const hideScores = settings.layout.scores === 'hidden';
  const current = takeSnapshot(activePresetId, settings);
  const base = initialRef.current ?? current;

  const changes: ChangeEntry[] = [];
  if (current.presetId !== base.presetId) {
    changes.push({
      label: 'Preset',
      from: presetNames.get(base.presetId) ?? base.presetId,
      to: presetNames.get(current.presetId) ?? current.presetId,
    });
  }
  if (current.themeMode !== base.themeMode) {
    changes.push({
      label: 'Theme',
      from: SCHEME_LABEL[base.themeMode],
      to: SCHEME_LABEL[current.themeMode],
    });
  }
  if (current.density !== base.density) {
    changes.push({
      label: 'Density',
      from: DENSITY_LABEL[base.density],
      to: DENSITY_LABEL[current.density],
    });
  }
  if (current.openMode !== base.openMode) {
    changes.push({
      label: 'Open stories',
      from: READING_LABEL[base.openMode],
      to: READING_LABEL[current.openMode],
    });
  }
  if (current.showFeedRail !== base.showFeedRail) {
    changes.push({
      label: 'Story list',
      from: base.showFeedRail ? 'Docked' : 'Hidden',
      to: current.showFeedRail ? 'Docked' : 'Hidden',
    });
  }
  if (current.scoresHidden !== base.scoresHidden) {
    changes.push({
      label: 'Scores',
      from: base.scoresHidden ? 'Hide' : 'Show',
      to: current.scoresHidden ? 'Hide' : 'Show',
    });
  }

  const activePresetName = presetNames.get(activePresetId) ?? activePresetId;
  const previewFeedLayout =
    settings.layout.feedStyle === 'cards' ? 'list' : settings.layout.feedStyle;
  const openMode = settings.reading.openMode;
  const isSplitMode = openMode === 'inpage-split';

  return (
    <div
      class="nw-welcome-backdrop"
      // Not `click`: a text selection that ends on the backdrop would close the dialog.
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onSkip();
      }}
    >
      <div
        ref={dialogRef}
        class="nw-welcome"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nw-welcome-title"
        tabIndex={-1}
      >
        <header class="nw-welcome__head">
          <div>
            <h2 id="nw-welcome-title" class="nw-welcome__title">
              Set up Newswire
            </h2>
            <p class="nw-welcome__sub">
              Pick a preset and defaults. Every preset works in Light and Dark mode.
            </p>
          </div>
          <div class="nw-welcome__head-tools">
            <div class="nw-welcome__seg" role="group" aria-label="Color scheme">
              {SCHEME_CHOICES.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  class="nw-welcome__seg-btn"
                  aria-pressed={settings.appearance.themeMode === opt.value ? 'true' : 'false'}
                  onClick={() => onPatch({ appearance: { themeMode: opt.value } })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <IconButton aria-label="Skip setup" size="sm" onClick={onSkip}>
              <CloseIcon size={16} />
            </IconButton>
          </div>
        </header>

        <div class="nw-welcome__body">
          <div class="nw-welcome__controls">
            <section class="nw-welcome__section" aria-label="Choose a preset">
              <div class="nw-welcome__section-head">
                <h3 class="nw-welcome__label">1. Preset</h3>
                <span class="nw-welcome__hint">Switch anytime from the top bar.</span>
              </div>

              <div class="nw-welcome__grid">
                {presets.map((preset) => {
                  const isSelected = preset.id === activePresetId;
                  const swatches = getSwatchesForScheme(preset, scheme);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      class={['nw-welcome__card', isSelected ? 'nw-welcome__card--active' : '']
                        .filter(Boolean)
                        .join(' ')}
                      aria-pressed={isSelected ? 'true' : 'false'}
                      onClick={() => onSelectPreset(preset.id)}
                    >
                      <div class="nw-welcome__card-top">
                        <span class="nw-welcome__card-name">
                          {preset.name}
                          {preset.id === 'dense-grid' ? (
                            <span class="nw-welcome__default-tag">Default</span>
                          ) : null}
                        </span>
                        <span class="nw-welcome__swatches" aria-hidden="true">
                          {swatches.map((hex, i) => (
                            <span
                              key={`${preset.id}-${i}`}
                              class="nw-welcome__swatch"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </span>
                      </div>
                      <span class="nw-welcome__card-desc">{preset.description}</span>
                      {isSelected ? (
                        <span class="nw-welcome__card-check">
                          <CheckIcon size={13} /> Active
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </section>

            <section class="nw-welcome__section" aria-label="Tweak essential defaults">
              <div class="nw-welcome__section-head">
                <h3 class="nw-welcome__label">2. Essentials</h3>
                <span class="nw-welcome__hint">Change anytime in Settings.</span>
              </div>

              <div class="nw-welcome__tweaks">
                <div class="nw-welcome__tweak">
                  <span class="nw-welcome__tweak-label">Density</span>
                  <div class="nw-welcome__seg" role="group" aria-label="Density">
                    {DENSITY_CHOICES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        class="nw-welcome__seg-btn"
                        aria-pressed={settings.appearance.density === opt.value ? 'true' : 'false'}
                        onClick={() => onPatch({ appearance: { density: opt.value } })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="nw-welcome__tweak">
                  <span class="nw-welcome__tweak-label">Open stories in</span>
                  <div class="nw-welcome__seg" role="group" aria-label="Default reading mode">
                    {READING_CHOICES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        class="nw-welcome__seg-btn"
                        aria-pressed={settings.reading.openMode === opt.value ? 'true' : 'false'}
                        onClick={() => onPatch({ reading: { openMode: opt.value } })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div class="nw-welcome__tweak">
                  <span class="nw-welcome__tweak-label">Story list rail in split view</span>
                  <div class="nw-welcome__seg" role="group" aria-label="Story list rail">
                    <button
                      type="button"
                      class="nw-welcome__seg-btn"
                      aria-pressed={settings.layout.showFeedRail ? 'true' : 'false'}
                      onClick={() => onPatch({ layout: { showFeedRail: true } })}
                    >
                      Docked
                    </button>
                    <button
                      type="button"
                      class="nw-welcome__seg-btn"
                      aria-pressed={!settings.layout.showFeedRail ? 'true' : 'false'}
                      onClick={() => onPatch({ layout: { showFeedRail: false } })}
                    >
                      Hidden
                    </button>
                  </div>
                </div>

                <div class="nw-welcome__tweak">
                  <span class="nw-welcome__tweak-label">Scores and counters</span>
                  <div class="nw-welcome__seg" role="group" aria-label="Scores display">
                    <button
                      type="button"
                      class="nw-welcome__seg-btn"
                      aria-pressed={!hideScores ? 'true' : 'false'}
                      onClick={() =>
                        onPatch({
                          layout: { scores: 'show', showRank: true, showCommentCount: true },
                        })
                      }
                    >
                      Show
                    </button>
                    <button
                      type="button"
                      class="nw-welcome__seg-btn"
                      aria-pressed={hideScores ? 'true' : 'false'}
                      onClick={() =>
                        onPatch({
                          layout: { scores: 'hidden', showRank: false, showCommentCount: false },
                        })
                      }
                    >
                      Hide
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>

          <aside class="nw-welcome__preview" aria-label="Selection preview">
            <div class="nw-welcome__preview-head">
              <span class="nw-welcome__label">Preview</span>
              <span class="nw-welcome__preview-meta nw-num">
                {activePresetName} · {scheme === 'dark' ? 'Dark' : 'Light'} ·{' '}
                {DENSITY_LABEL[settings.appearance.density]}
              </span>
            </div>

            <div
              class="nw-welcome__preview-stage"
              // Inert keeps keyboard focus out of the sample StoryRow buttons and links.
              inert
              aria-hidden="true"
            >
              <ol
                class={`nw-feed-list nw-feed-list--${previewFeedLayout} nw-welcome__preview-list`}
                data-feed-style={previewFeedLayout}
              >
                {SAMPLE_STORIES.map((story, idx) => (
                  <StoryRow
                    key={story.id}
                    story={story}
                    layout={previewFeedLayout}
                    lead={idx === 0}
                    nowMs={SAMPLE_NOW_MS}
                    showRank={settings.layout.showRank}
                    showFavicons={false}
                    domainDisplay={settings.layout.domainDisplay}
                    scores={settings.layout.scores}
                    showAuthor={settings.layout.showAuthor}
                    showAge={settings.layout.showAge}
                    showCommentCount={settings.layout.showCommentCount}
                    showVoteArrows={settings.layout.showVoteArrows}
                    readStyle="none"
                  />
                ))}
              </ol>
            </div>

            <div class="nw-welcome__diagram-card">
              <div class="nw-welcome__diagram-head">
                <span class="nw-welcome__diagram-label">Opening a story</span>
                <span class="nw-welcome__diagram-caption">
                  {openModeCaption(openMode, settings.layout.showFeedRail)}
                </span>
              </div>

              {isSplitMode ? (
                <div
                  class="nw-welcome__diagram nw-welcome__diagram--split"
                  data-rail={settings.layout.showFeedRail ? 'open' : 'hidden'}
                  aria-hidden="true"
                >
                  {settings.layout.showFeedRail ? (
                    <div class="nw-welcome__pane nw-welcome__pane--rail">
                      <span class="nw-welcome__pane-tag">Stories</span>
                      <span class="nw-welcome__pane-bar nw-welcome__pane-bar--accent" />
                      <span class="nw-welcome__pane-bar" />
                      <span class="nw-welcome__pane-bar" />
                    </div>
                  ) : null}
                  <div class="nw-welcome__pane nw-welcome__pane--article">
                    <span class="nw-welcome__pane-tag">Article</span>
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--strong" />
                    <span class="nw-welcome__pane-bar" />
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--short" />
                  </div>
                  <div class="nw-welcome__pane nw-welcome__pane--comments">
                    <span class="nw-welcome__pane-tag">Comments</span>
                    <span class="nw-welcome__pane-bar" />
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--indent" />
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--indent" />
                  </div>
                </div>
              ) : openMode === 'inline' ? (
                <div class="nw-welcome__diagram nw-welcome__diagram--inline" aria-hidden="true">
                  <div class="nw-welcome__inline-row nw-welcome__inline-row--open">
                    <span class="nw-welcome__pane-tag">Story row</span>
                    <div class="nw-welcome__inline-drawer">
                      <span class="nw-welcome__pane-tag">Article reader</span>
                      <span class="nw-welcome__pane-bar nw-welcome__pane-bar--strong" />
                      <span class="nw-welcome__pane-bar nw-welcome__pane-bar--short" />
                    </div>
                  </div>
                  <div class="nw-welcome__inline-row">
                    <span class="nw-welcome__pane-bar" />
                  </div>
                </div>
              ) : (
                <div class="nw-welcome__diagram nw-welcome__diagram--newtab" aria-hidden="true">
                  <div class="nw-welcome__pane">
                    <span class="nw-welcome__pane-tag">HN feed</span>
                    <span class="nw-welcome__pane-bar" />
                    <span class="nw-welcome__pane-bar" />
                  </div>
                  <span class="nw-welcome__diagram-arrow">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 16 16"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M3.5 8H12.5M8.5 4L12.5 8L8.5 12" />
                    </svg>
                  </span>
                  <div class="nw-welcome__pane nw-welcome__pane--article">
                    <span class="nw-welcome__pane-tag">New tab</span>
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--strong" />
                    <span class="nw-welcome__pane-bar nw-welcome__pane-bar--short" />
                  </div>
                </div>
              )}
            </div>

            <div class="nw-welcome__changes" aria-live="polite">
              <div class="nw-welcome__changes-head">
                <span class="nw-welcome__diagram-label">Changes</span>
                <span class="nw-welcome__diagram-caption nw-num">
                  {changes.length === 0
                    ? 'None yet'
                    : `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`}
                </span>
              </div>
              {changes.length === 0 ? (
                <p class="nw-welcome__changes-empty">
                  Select a preset or option to see what changes.
                </p>
              ) : (
                <ul class="nw-welcome__changes-list">
                  {changes.map((item) => (
                    <li key={item.label} class="nw-welcome__change-item">
                      <span class="nw-welcome__change-key">{item.label}</span>
                      <span class="nw-welcome__change-val">
                        <span class="nw-welcome__change-from">{item.from}</span>
                        <span class="nw-welcome__change-sep" aria-hidden="true">
                          →
                        </span>
                        <span class="nw-welcome__change-to">{item.to}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>

        <footer class="nw-welcome__foot">
          <span class="nw-welcome__foot-note">No account, no server, no telemetry.</span>
          <div class="nw-welcome__foot-actions">
            <Button variant="ghost" size="md" onClick={onSkip}>
              Skip
            </Button>
            <Button variant="primary" size="md" onClick={onComplete}>
              Start reading
            </Button>
          </div>
        </footer>
      </div>
    </div>
  );
}
