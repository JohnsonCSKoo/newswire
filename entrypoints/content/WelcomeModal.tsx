import { useRef } from 'preact/hooks';
import type {
  ColorScheme,
  Density,
  EffectiveSettings,
  Preset,
  ReadingMode,
  SettingsPatch,
} from '@core/types';
import { Button, CheckIcon, CloseIcon, IconButton, useModalFocus } from '@ui/design-system';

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

function getSwatchesForScheme(preset: Preset, scheme: 'light' | 'dark'): string[] {
  const preferred = { ...preset.tokens.all, ...preset.tokens[scheme] };
  return [
    preferred['--nw-chrome-bg'] ?? preferred['--nw-bg'] ?? '#EAECEF',
    preferred['--nw-surface'] ?? '#FFFFFF',
    preferred['--nw-text'] ?? '#111315',
    preferred['--nw-accent'] ?? '#C93B00',
  ];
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
  useModalFocus(dialogRef, open, onSkip);

  if (!open) return null;

  const hideScores = settings.layout.scores === 'hidden';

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
              Pick a reading preset and tune your defaults. Every preset supports Light and Dark
              mode and previews live behind this panel.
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
              <span class="nw-welcome__hint">Fine-tune layout and reading flow now or later.</span>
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
