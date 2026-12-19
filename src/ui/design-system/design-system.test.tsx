// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { placeTooltip } from './components/Tooltip';
import type { Preset } from '../../core/types';
import {
  Button,
  Card,
  CommandPalette,
  DESIGN_SYSTEM_CSS,
  Dialog,
  EmptyState,
  ErrorState,
  Favicon,
  IconButton,
  Kbd,
  ListRow,
  Popover,
  SearchIcon,
  Select,
  Skeleton,
  Slider,
  SplitPane,
  Tabs,
  Tag,
  ToastHost,
  Toggle,
  Tooltip,
  applyPresetToRoot,
  clearToasts,
  injectDesignSystemStyles,
  pushToast,
  type CommandItem,
} from './index';

let container: HTMLDivElement;

const here = dirname(fileURLToPath(import.meta.url));

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  clearToasts();
});

afterEach(() => {
  act(() => {
    render(null, container);
  });
  container.remove();
  clearToasts();
});

describe('Design system CSS & theme helpers', () => {
  it('exports DESIGN_SYSTEM_CSS and ships Shadow DOM safe stylesheets with reduced-motion', () => {
    expect(typeof DESIGN_SYSTEM_CSS).toBe('string');

    const tokensCss = readFileSync(resolve(here, 'styles/tokens.css'), 'utf8');
    const presetsCss = readFileSync(resolve(here, 'styles/presets.css'), 'utf8');
    const componentsCss = readFileSync(resolve(here, 'styles/components.css'), 'utf8');

    expect(tokensCss).toContain(':host');
    expect(tokensCss).toContain('--nw-bg');
    expect(tokensCss).toContain('prefers-reduced-motion: reduce');
    expect(presetsCss).toContain("data-preset='high-contrast-eink'");
    expect(componentsCss).toContain('prefers-reduced-motion: reduce');
    expect(componentsCss).toContain(':focus-visible');
  });

  it('applies preset attributes and token overrides via applyPresetToRoot and cleans up on switch', () => {
    const root = document.createElement('div');
    const readerPreset: Preset = {
      schema: 1,
      id: 'reader',
      name: 'Reader',
      builtin: true,
      settings: {
        appearance: {
          themeMode: 'light',
          density: 'spacious',
          radius: 'md',
          motion: 'full',
          fontScale: 1.125,
          measureCh: 66,
          contentWidthPx: 680,
        },
        layout: {
          feedStyle: 'list',
          splitRatioHorizontal: 0.65,
        },
      },
      tokens: {
        all: { '--nw-rail-w': '1px' },
        light: { '--nw-bg': '#FCFBF8' },
        dark: { '--nw-bg': '#111315' },
      },
    };

    applyPresetToRoot(root, readerPreset);

    expect(root.getAttribute('data-nw-root')).toBe('');
    expect(root.getAttribute('data-preset')).toBe('reader');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(root.getAttribute('data-density')).toBe('spacious');
    expect(root.getAttribute('data-radius')).toBe('md');
    expect(root.getAttribute('data-layout')).toBe('list');
    expect(root.style.getPropertyValue('--nw-bg')).toBe('#FCFBF8');
    expect(root.style.getPropertyValue('--nw-font-scale')).toBe('1.125');
    expect(root.style.getPropertyValue('--nw-rail-w')).toBe('1px');

    const minimalPreset: Preset = {
      schema: 1,
      id: 'night-amoled',
      name: 'Night / AMOLED',
      settings: {
        appearance: {
          themeMode: 'dark',
          density: 'comfortable',
          motion: 'reduced',
        },
      },
      tokens: {
        dark: { '--nw-bg': '#000000' },
      },
    };

    applyPresetToRoot(root, minimalPreset);
    expect(root.getAttribute('data-preset')).toBe('night-amoled');
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.getAttribute('data-motion')).toBe('reduced');
    expect(root.style.getPropertyValue('--nw-bg')).toBe('#000000');
    // Stale token from previous preset should be removed
    expect(root.style.getPropertyValue('--nw-rail-w')).toBe('');
  });

  it('injects design system styles into a ShadowRoot idempotently', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const first = injectDesignSystemStyles(shadow);
    const second = injectDesignSystemStyles(shadow, '.custom { color: red; }');
    expect(first).toBe(second);
    expect(shadow.querySelectorAll('style')).toHaveLength(1);
    expect(second.textContent).toContain('.custom { color: red; }');
  });
});

describe('Primitive components & accessibility', () => {
  it('renders Button variants, loading state, and IconButton aria-label', () => {
    const onClick = vi.fn();
    act(() => {
      render(
        <div>
          <Button variant="primary" loading onClick={onClick}>
            Save
          </Button>
          <IconButton aria-label="Search stories" touchTarget onClick={onClick}>
            <SearchIcon />
          </IconButton>
        </div>,
        container,
      );
    });

    const buttons = container.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0]?.disabled).toBe(true);
    expect(buttons[0]?.getAttribute('aria-busy')).toBe('true');

    expect(buttons[1]?.getAttribute('aria-label')).toBe('Search stories');
    expect(buttons[1]?.className).toContain('nw-icon-btn--touch');
    buttons[1]?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('renders Toggle with role="switch" and toggles aria-checked', () => {
    const onChange = vi.fn();
    act(() => {
      render(<Toggle label="Reduce motion" checked={false} onChange={onChange} />, container);
    });

    const sw = container.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(sw).not.toBeNull();
    expect(sw?.getAttribute('aria-checked')).toBe('false');
    sw?.click();
    expect(onChange).toHaveBeenCalledWith(true);

    act(() => {
      render(<Toggle label="Reduce motion" checked={true} onChange={onChange} />, container);
    });
    expect(sw?.getAttribute('aria-checked')).toBe('true');
  });

  it('renders Slider, Select, Card, ListRow, Tag, Skeleton, Kbd, Favicon, Tooltip, StateView', () => {
    const onRetry = vi.fn();
    const onSlider = vi.fn();
    const onSelect = vi.fn();

    act(() => {
      render(
        <div>
          <Slider
            label="Font scale"
            value={100}
            min={80}
            max={160}
            formatValue={(v) => `${v}%`}
            onChange={onSlider}
          />
          <Select
            label="Sort"
            value="rank"
            options={[
              { value: 'rank', label: 'HN rank' },
              { value: 'newest', label: 'Newest' },
            ]}
            onChange={onSelect}
          />
          <Card clickable>Story card</Card>
          <ListRow
            density="compact"
            leading={<span>1.</span>}
            trailing={<Tag tone="accent">New</Tag>}
          >
            Row title
          </ListRow>
          <Skeleton width={120} height={14} label="Loading" />
          <Kbd keys="Ctrl K" />
          <Favicon domain="lwn.net" />
          <Tooltip content="Helpful tip">
            <button type="button">Hover me</button>
          </Tooltip>
          <EmptyState heading="No saved stories" body="Press s to save." />
          <ErrorState heading="Could not fetch article." onRetry={onRetry} />
        </div>,
        container,
      );
    });

    expect(container.querySelector('output')?.textContent).toBe('100%');
    expect(container.querySelector('select')?.value).toBe('rank');
    expect(container.querySelector('.nw-card--clickable')).not.toBeNull();
    expect(container.querySelector('.nw-list-row--compact')).not.toBeNull();
    expect(container.querySelector('.nw-tag--accent')?.textContent).toBe('New');
    expect(container.querySelector('.nw-skeleton')?.getAttribute('role')).toBe('status');
    expect(container.querySelectorAll('kbd')).toHaveLength(2);
    expect(container.querySelector('.nw-favicon-fallback')?.textContent).toBe('L');

    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Retry',
    );
    retryBtn?.click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the tooltip in the top layer, outside clipping parents', () => {
    const showPopover = vi.fn();
    HTMLElement.prototype.showPopover = showPopover;
    try {
      act(() => {
        render(
          <IconButton aria-label="Save" tooltip="Save story">
            x
          </IconButton>,
          container,
        );
      });
      const wrap = container.querySelector('.nw-tooltip-wrap')!;
      expect(container.querySelector('[role="tooltip"]')).toBeNull();

      act(() => void wrap.dispatchEvent(new MouseEvent('mouseenter')));
      const tip = container.querySelector('[role="tooltip"]')!;
      expect(tip.textContent).toBe('Save story');
      expect(tip.getAttribute('popover')).toBe('manual');
      expect(showPopover).toHaveBeenCalledOnce();
      expect(wrap.getAttribute('aria-describedby')).toBe(tip.id);

      act(() => void wrap.dispatchEvent(new MouseEvent('mouseleave')));
      expect(container.querySelector('[role="tooltip"]')).toBeNull();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    }
  });

  it('keeps tooltips inside the window', () => {
    const tip = { width: 100, height: 20 };
    const view = { width: 400, height: 300 };
    const at = (left: number, top: number) => ({ left, top, bottom: top + 30, width: 30 });

    expect(placeTooltip(at(200, 100), tip, view, 'top')).toEqual({ top: 74, left: 165 });
    // No room above: goes below. No room below: goes above.
    expect(placeTooltip(at(200, 10), tip, view, 'top').top).toBe(46);
    expect(placeTooltip(at(200, 265), tip, view, 'bottom').top).toBe(239);
    expect(placeTooltip(at(0, 100), tip, view, 'top').left).toBe(4);
    expect(placeTooltip(at(370, 100), tip, view, 'top').left).toBe(296);
  });

  it('supports keyboard navigation in Tabs', () => {
    const onChange = vi.fn();
    act(() => {
      render(
        <Tabs
          activeId="feed"
          onChange={onChange}
          items={[
            { id: 'feed', label: 'Feed', panel: <div>Feed panel</div> },
            { id: 'thread', label: 'Thread', panel: <div>Thread panel</div> },
            { id: 'split', label: 'Split', panel: <div>Split panel</div> },
          ]}
        />,
        container,
      );
    });

    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');

    act(() => {
      tabs[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onChange).toHaveBeenCalledWith('thread');
  });

  it('renders ToastHost with imperative pushToast and dismisses', () => {
    act(() => {
      render(<ToastHost />, container);
    });

    let id = '';
    act(() => {
      id = pushToast({ message: 'Story saved', durationMs: 0 });
    });

    expect(container.textContent).toContain('Story saved');
    const dismissBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
    act(() => {
      dismissBtn?.click();
    });

    expect(container.textContent).not.toContain('Story saved');
    expect(id).toContain('nw-toast-');
  });
});

describe('SplitPane', () => {
  it('resizes via keyboard arrows and resets on double-click with orientation callback', () => {
    const onRatioChange = vi.fn();
    act(() => {
      render(
        <SplitPane
          orientation="horizontal"
          defaultRatio={0.5}
          step={0.05}
          onRatioChange={onRatioChange}
          primary={<div>Article</div>}
          secondary={<div>Comments</div>}
        />,
        container,
      );
    });

    const divider = container.querySelector<HTMLDivElement>('[role="separator"]');
    expect(divider).not.toBeNull();
    expect(divider?.getAttribute('aria-valuenow')).toBe('50');

    act(() => {
      divider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenLastCalledWith(0.55, 'horizontal');

    act(() => {
      divider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenLastCalledWith(0.5, 'horizontal');

    act(() => {
      divider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenLastCalledWith(0.85, 'horizontal');

    act(() => {
      divider?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenLastCalledWith(0.5, 'horizontal');
  });

  it('supports vertical orientation and pane collapse/fullscreen', () => {
    const onRatioChange = vi.fn();
    act(() => {
      render(
        <SplitPane
          orientation="vertical"
          defaultRatio={0.6}
          step={0.05}
          onRatioChange={onRatioChange}
          primary={<div>Top</div>}
          secondary={<div>Bottom</div>}
        />,
        container,
      );
    });

    const divider = container.querySelector<HTMLDivElement>('[role="separator"]');
    act(() => {
      divider?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(onRatioChange).toHaveBeenLastCalledWith(0.65, 'vertical');

    act(() => {
      render(
        <SplitPane
          orientation="horizontal"
          fullscreenPane="primary"
          primary={<div>Only Primary</div>}
          secondary={<div>Hidden Secondary</div>}
        />,
        container,
      );
    });

    expect(container.textContent).toContain('Only Primary');
    expect(container.textContent).not.toContain('Hidden Secondary');
    expect(container.querySelector('[role="separator"]')).toBeNull();
  });
});

describe('CommandPalette', () => {
  it('filters commands and executes selected item on Enter', () => {
    const runReader = vi.fn();
    const runDark = vi.fn();
    const onClose = vi.fn();

    const commands: CommandItem[] = [
      {
        id: 'preset-reader',
        label: 'Switch preset: Reader',
        group: 'Presets & layout',
        shortcut: 'Alt+T',
        onSelect: runReader,
      },
      {
        id: 'toggle-dark',
        label: 'Toggle dark mode',
        group: 'Presets & layout',
        shortcut: 'Alt+D',
        onSelect: runDark,
      },
    ];

    act(() => {
      render(<CommandPalette open={true} onClose={onClose} commands={commands} />, container);
    });

    const input = container.querySelector<HTMLInputElement>('input[role="combobox"]');
    expect(input).not.toBeNull();
    expect(container.querySelectorAll('[role="option"]')).toHaveLength(2);

    act(() => {
      input!.value = 'dark';
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const options = container.querySelectorAll('[role="option"]');
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).toContain('Toggle dark mode');

    act(() => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(runDark).toHaveBeenCalledTimes(1);
    expect(runReader).not.toHaveBeenCalled();
  });
});

describe('Dialog & Popover', () => {
  it('closes Dialog on Escape key and exposes modal ARIA attributes', () => {
    const onClose = vi.fn();
    act(() => {
      render(
        <Dialog open={true} onClose={onClose} title="Export settings">
          <p>Confirm export</p>
        </Dialog>,
        container,
      );
    });

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes Popover on Escape key', () => {
    const onClose = vi.fn();
    act(() => {
      render(
        <Popover open={true} onClose={onClose} trigger={<button type="button">Open</button>}>
          <div>Popover content</div>
        </Popover>,
        container,
      );
    });

    expect(container.textContent).toContain('Popover content');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
