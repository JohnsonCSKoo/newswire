/**
 * Story topics configuration section, rendered inside AiPanel.
 */

import type { AiSettings, SettingsGroupId } from '@core/types';
import {
  MAX_CUSTOM_TOPICS,
  MAX_TOPIC_NAME_LENGTH,
  allTopics,
  cleanTopicName,
  customTopicId,
} from '@features/topics';
import { Button, CheckIcon, CloseIcon, COPY, Toggle } from '@ui/design-system';
import { useMemo, useState } from 'preact/hooks';

export interface TopicsSectionProps {
  ai: AiSettings;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
}

export function TopicsSection({ ai, onUpdateField }: TopicsSectionProps) {
  const [draft, setDraft] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const providerOff = ai.provider === 'off';
  const topicsEnabled = !providerOff && ai.useTopics;

  const topics = useMemo(() => allTopics(ai.customTopics), [ai.customTopics]);
  const offSet = useMemo(() => new Set(ai.topicsOff), [ai.topicsOff]);
  const enabledCount = topics.filter((t) => !offSet.has(t.id)).length;

  const handleToggleTopic = (id: string) => {
    const next = new Set(ai.topicsOff);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onUpdateField('ai', 'topicsOff', [...next]);
  };

  const handleEnableAll = () => {
    onUpdateField('ai', 'topicsOff', []);
  };

  const handleDisableAll = () => {
    onUpdateField(
      'ai',
      'topicsOff',
      topics.map((t) => t.id),
    );
  };

  const handleAddTopic = (event: Event) => {
    event.preventDefault();
    const cleaned = cleanTopicName(draft);
    if (!cleaned) {
      setCustomError(COPY.topics.errorBlank);
      return;
    }
    if (ai.customTopics.length >= MAX_CUSTOM_TOPICS) {
      setCustomError(COPY.topics.errorLimit(MAX_CUSTOM_TOPICS));
      return;
    }
    const lower = cleaned.toLowerCase();
    if (topics.some((t) => t.name.toLowerCase() === lower)) {
      setCustomError(COPY.topics.errorDuplicate);
      return;
    }
    setCustomError(null);
    setDraft('');
    onUpdateField('ai', 'customTopics', [...ai.customTopics, cleaned]);
  };

  const handleRemoveTopic = (name: string) => {
    const id = customTopicId(name);
    onUpdateField(
      'ai',
      'customTopics',
      ai.customTopics.filter((item) => item !== name),
    );
    if (ai.topicsOff.includes(id)) {
      onUpdateField(
        'ai',
        'topicsOff',
        ai.topicsOff.filter((item) => item !== id),
      );
    }
    if (ai.topicFilter.includes(id)) {
      onUpdateField(
        'ai',
        'topicFilter',
        ai.topicFilter.filter((item) => item !== id),
      );
    }
  };

  return (
    <section class="nw-setting-group" aria-label={COPY.topics.settingsHeading}>
      <div class="nw-setting-group__head">{COPY.topics.settingsHeading}</div>

      <div class="nw-setting-row">
        <div class="nw-setting-info">
          <span class="nw-setting-label">{COPY.topics.settingsToggleLabel}</span>
          <span class="nw-setting-hint">
            {providerOff ? COPY.topics.providerRequiredHint : COPY.topics.settingsToggleHint}
          </span>
        </div>
        <Toggle
          checked={topicsEnabled}
          disabled={providerOff}
          aria-label={COPY.topics.settingsToggleLabel}
          onChange={(v) => onUpdateField('ai', 'useTopics', v)}
        />
      </div>

      {topicsEnabled ? (
        <>
          <div class="nw-setting-row nw-setting-row--stacked">
            <div class="nw-topics-opt__head">
              <div class="nw-setting-info">
                <span class="nw-setting-label">{COPY.topics.topicsListLabel}</span>
                <span class="nw-setting-hint nw-num">
                  {enabledCount} of {topics.length} on
                </span>
              </div>
              <div class="nw-topics-opt__bulk">
                <Button size="sm" variant="secondary" onClick={handleEnableAll}>
                  {COPY.topics.allButton}
                </Button>
                <Button size="sm" variant="secondary" onClick={handleDisableAll}>
                  {COPY.topics.noneButton}
                </Button>
              </div>
            </div>

            <div class="nw-topics-opt__grid" role="group" aria-label={COPY.topics.topicsListLabel}>
              {topics.map((topic) => {
                const isOn = !offSet.has(topic.id);
                return (
                  <button
                    key={topic.id}
                    type="button"
                    class={['nw-topics-opt__tile', isOn ? 'nw-topics-opt__tile--on' : '']
                      .filter(Boolean)
                      .join(' ')}
                    aria-pressed={isOn ? 'true' : 'false'}
                    onClick={() => handleToggleTopic(topic.id)}
                  >
                    <span class="nw-topics-opt__tile-head">
                      <span class="nw-topics-opt__tile-name">{topic.name}</span>
                      <span class="nw-topics-opt__tile-check" aria-hidden="true">
                        {isOn ? <CheckIcon size={14} /> : null}
                      </span>
                    </span>
                    {topic.description ? (
                      <span class="nw-topics-opt__tile-desc">{topic.description}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div class="nw-setting-row nw-setting-row--stacked">
            <div class="nw-setting-info">
              <span class="nw-setting-label">{COPY.topics.yourTopicsHeading}</span>
              <span class="nw-setting-hint">{COPY.topics.yourTopicsHint}</span>
            </div>

            <form class="nw-topics-opt__add-form" onSubmit={handleAddTopic}>
              <input
                type="text"
                class="nw-input nw-opt-text-input"
                aria-label={COPY.topics.yourTopicsHeading}
                placeholder={COPY.topics.addPlaceholder}
                maxLength={MAX_TOPIC_NAME_LENGTH}
                value={draft}
                onInput={(e) => {
                  setDraft(e.currentTarget.value);
                  if (customError) setCustomError(null);
                }}
              />
              <Button type="submit" size="sm" variant="secondary">
                {COPY.topics.addButton}
              </Button>
            </form>

            {customError ? (
              <span class="nw-setting-hint nw-opt-inline-error" role="alert">
                {customError}
              </span>
            ) : null}

            {ai.customTopics.length > 0 ? (
              <div
                class="nw-topics-opt__custom-list"
                role="list"
                aria-label={COPY.topics.yourTopicsHeading}
              >
                {ai.customTopics.map((name) => (
                  <span key={name} class="nw-topics-opt__custom-chip" role="listitem">
                    <span class="nw-topics-opt__custom-name">{name}</span>
                    <button
                      type="button"
                      class="nw-topics-opt__remove-btn"
                      aria-label={COPY.topics.removeTopic(name)}
                      onClick={() => handleRemoveTopic(name)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
