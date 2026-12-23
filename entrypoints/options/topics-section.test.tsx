// @vitest-environment jsdom
import { defaultSettings, resolveSettings } from '@core/settings';
import type { AiSettings, SettingsGroupId } from '@core/types';
import { BUILTIN_TOPICS, customTopicId } from '@features/topics';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiPanel } from './AiPanel';
import { createMemoryOptionsBridge } from './storage-bridge';
import { TopicsSection } from './TopicsSection';

let container: HTMLDivElement;

function makeAi(overrides: Partial<AiSettings> = {}): AiSettings {
  return {
    ...resolveSettings(defaultSettings()).ai,
    provider: 'openai',
    useTopics: true,
    ...overrides,
  };
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
});

afterEach(() => {
  act(() => {
    render(null, container);
  });
  container.remove();
});

describe('TopicsSection', () => {
  it('disables the toggle and explains a provider is needed when provider is off', () => {
    const onUpdateField = vi.fn();
    act(() => {
      render(
        <TopicsSection ai={makeAi({ provider: 'off' })} onUpdateField={onUpdateField} />,
        container,
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(container.textContent).toContain('Choose a provider above');
    expect(container.querySelector('.nw-topics-opt__grid')).toBeNull();
  });

  it('toggles story topics on and off via onUpdateField', () => {
    const onUpdateField = vi.fn();
    act(() => {
      render(
        <TopicsSection
          ai={makeAi({ provider: 'openai', useTopics: false })}
          onUpdateField={onUpdateField}
        />,
        container,
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(container.querySelector('.nw-topics-opt__grid')).toBeNull();

    act(() => toggle.click());
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'useTopics', true);
  });

  it('shows all built-in descriptions without hover and toggles individual topics, All, and None', () => {
    const onUpdateField = vi.fn();
    act(() => {
      render(
        <TopicsSection ai={makeAi({ topicsOff: ['cars'] })} onUpdateField={onUpdateField} />,
        container,
      );
    });

    const grid = container.querySelector('.nw-topics-opt__grid')!;
    expect(grid).not.toBeNull();
    // Every built-in description is rendered visibly without hover
    for (const topic of BUILTIN_TOPICS) {
      expect(grid.textContent).toContain(topic.name);
      expect(grid.textContent).toContain(topic.description);
    }

    const findTile = (name: string) =>
      [...grid.querySelectorAll<HTMLButtonElement>('.nw-topics-opt__tile')].find(
        (b) => b.querySelector('.nw-topics-opt__tile-name')?.textContent === name,
      )!;

    // Cars starts off, Security starts on
    expect(findTile('Cars').getAttribute('aria-pressed')).toBe('false');
    expect(findTile('Security').getAttribute('aria-pressed')).toBe('true');

    // Toggle Security off
    act(() => findTile('Security').click());
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'topicsOff', ['cars', 'security']);

    // Toggle Cars back on
    act(() => findTile('Cars').click());
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'topicsOff', []);

    // Bulk None / All
    const btn = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === label,
      )!;

    act(() => btn('None').click());
    expect(onUpdateField).toHaveBeenCalledWith(
      'ai',
      'topicsOff',
      BUILTIN_TOPICS.map((t) => t.id),
    );

    act(() => btn('All').click());
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'topicsOff', []);
  });

  it('adds custom topics, rejects blank and duplicate names, and cleans up topicsOff and topicFilter on removal', () => {
    const onUpdateField = vi.fn((_g: SettingsGroupId, _f: string, _v: unknown) => {});
    const renderWith = (ai: AiSettings) =>
      act(() => {
        render(<TopicsSection ai={ai} onUpdateField={onUpdateField} />, container);
      });

    renderWith(makeAi({ customTopics: ['Databases'] }));

    const input = () =>
      container.querySelector<HTMLInputElement>('input[aria-label="Your topics"]')!;
    const form = () => container.querySelector<HTMLFormElement>('.nw-topics-opt__add-form')!;
    const submitValue = (val: string) => {
      act(() => {
        input().value = val;
        input().dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
    };

    // Reject blank
    submitValue('   ');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Enter a topic name');
    expect(onUpdateField).not.toHaveBeenCalled();

    // Reject duplicate built-in name (case-insensitive)
    submitValue('security');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('already in the list');
    expect(onUpdateField).not.toHaveBeenCalled();

    // Reject duplicate custom name (case-insensitive)
    submitValue('databases');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('already in the list');
    expect(onUpdateField).not.toHaveBeenCalled();

    // Accept valid custom topic (cleaned)
    submitValue('  Compilers,  Runtimes  ');
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'customTopics', [
      'Databases',
      'Compilers Runtimes',
    ]);

    // Remove custom topic and verify topicsOff + topicFilter drop its id
    onUpdateField.mockClear();
    const dbId = customTopicId('Databases');
    renderWith(
      makeAi({
        customTopics: ['Databases', 'Compilers'],
        topicsOff: ['cars', dbId],
        topicFilter: ['ai', dbId],
      }),
    );

    const removeBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove Databases"]',
    )!;
    expect(removeBtn).not.toBeNull();
    act(() => removeBtn.click());

    expect(onUpdateField).toHaveBeenCalledWith('ai', 'customTopics', ['Compilers']);
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'topicsOff', ['cars']);
    expect(onUpdateField).toHaveBeenCalledWith('ai', 'topicFilter', ['ai']);
  });

  it('renders inside AiPanel between Provider host access and Behavior', async () => {
    const settings = defaultSettings();
    settings.overrides.ai = { provider: 'openai', useTopics: true };
    const bridge = createMemoryOptionsBridge({ settings });

    await act(async () => {
      render(
        <AiPanel
          bridge={bridge}
          settings={settings}
          secrets={{ apiKeys: {} }}
          onUpdateField={vi.fn()}
          onSaveSecrets={vi.fn(async () => {})}
        />,
        container,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const hostCard = container.querySelector('section[aria-label="Provider host permissions"]')!;
    const topicsGroup = container.querySelector('section[aria-label="Story topics"]')!;
    const behaviorGroup = container.querySelector('section[aria-label="Summary behavior"]')!;
    expect(hostCard).not.toBeNull();
    expect(topicsGroup).not.toBeNull();
    expect(behaviorGroup).not.toBeNull();
    expect(
      hostCard.compareDocumentPosition(topicsGroup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      topicsGroup.compareDocumentPosition(behaviorGroup) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(container.querySelector('.nw-opt-subtitle')?.textContent).toContain('topics');
  });
});
