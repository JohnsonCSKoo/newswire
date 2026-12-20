import { feedRefToUrl } from '@core/hn/parse';
import type { FeedKind, Preset, Viewer } from '@core/types';
import {
  ArrowLeftIcon,
  Button,
  COPY,
  IconButton,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from '@ui/design-system';
import type { FeedTabId } from '@ui/feed';

export const TAB_TO_FEED_KIND: Partial<Record<FeedTabId, FeedKind>> = {
  top: 'top',
  new: 'new',
  best: 'best',
  ask: 'ask',
  show: 'show',
  jobs: 'jobs',
};

const TABS: readonly { id: FeedTabId; label: string }[] = [
  { id: 'top', label: COPY.nav.tabs.top },
  { id: 'new', label: COPY.nav.tabs.new },
  { id: 'best', label: COPY.nav.tabs.best },
  { id: 'ask', label: COPY.nav.tabs.ask },
  { id: 'show', label: COPY.nav.tabs.show },
  { id: 'jobs', label: COPY.nav.tabs.jobs },
  { id: 'saved', label: COPY.nav.tabs.saved },
  { id: 'offline', label: 'Offline' },
];

export interface TopbarProps {
  activeTab?: FeedTabId;
  viewer?: Viewer;
  /** Feed tabs to show, in order. Saved and Offline always follow. */
  feeds: readonly FeedKind[];
  presets: readonly Preset[];
  activePresetId: string;
  scheme?: 'light' | 'dark';
  showBackToFeed?: boolean;
  sticky: boolean;
  onTab(tab: FeedTabId): void;
  onPreset(id: string): void;
  onToggleScheme?(): void;
  onOpenPalette(): void;
  onClassic(): void;
  onSettings(): void;
}

function tabHref(tab: FeedTabId): string {
  const kind = TAB_TO_FEED_KIND[tab];
  return kind ? feedRefToUrl({ kind }) : `/news#newswire-${tab}`;
}

export function Topbar({
  activeTab,
  viewer,
  feeds,
  presets,
  activePresetId,
  scheme = 'light',
  showBackToFeed = false,
  sticky,
  onTab,
  onPreset,
  onToggleScheme,
  onOpenPalette,
  onClassic,
  onSettings,
}: TopbarProps) {
  const tabs = [
    ...feeds.flatMap((kind) => TABS.filter((t) => TAB_TO_FEED_KIND[t.id] === kind)),
    ...TABS.filter((t) => !TAB_TO_FEED_KIND[t.id]),
  ];

  const openTab = (event: MouseEvent, tab: FeedTabId) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    onTab(tab);
  };

  return (
    <header class="nw-topbar" data-sticky={sticky ? 'true' : 'false'}>
      <a class="nw-brand" href="/news" onClick={(e) => openTab(e, 'top')}>
        <span class="nw-brand__mark" aria-hidden="true">
          N
        </span>
        <span class="nw-brand__name">Newswire</span>
      </a>

      {showBackToFeed ? (
        <a class="nw-topbar__back" href="/news" onClick={(e) => openTab(e, 'top')}>
          <ArrowLeftIcon size={14} />
          <span>Feed</span>
        </a>
      ) : null}

      <nav class="nw-topbar__nav" aria-label="Feeds">
        {tabs.map((tab) => (
          <a
            key={tab.id}
            class="nw-topbar__link"
            href={tabHref(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
            onClick={(e) => openTab(e, tab.id)}
          >
            {tab.label}
          </a>
        ))}
      </nav>

      <div class="nw-topbar__tools">
        {viewer ? (
          <a class="nw-viewer-badge" href={`/user?id=${viewer.username}`}>
            {viewer.username}
            {viewer.karma !== undefined ? ` (${viewer.karma})` : ''}
          </a>
        ) : null}

        <select
          class="nw-preset-select"
          aria-label={COPY.nav.switchPreset}
          value={activePresetId}
          onChange={(e) => onPreset(e.currentTarget.value)}
        >
          {presets.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.name}
            </option>
          ))}
        </select>

        {onToggleScheme ? (
          <IconButton
            aria-label={COPY.nav.toggleDarkMode}
            size="sm"
            title={scheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            onClick={onToggleScheme}
          >
            {scheme === 'dark' ? <SunIcon size={15} /> : <MoonIcon size={15} />}
          </IconButton>
        ) : null}

        <Button class="nw-topbar__classic" variant="ghost" size="sm" onClick={onClassic}>
          Classic HN
        </Button>
        <IconButton
          aria-label="Command palette"
          size="sm"
          title="Commands (Ctrl+K)"
          onClick={onOpenPalette}
        >
          <SearchIcon size={15} />
        </IconButton>
        <IconButton
          aria-label={COPY.nav.openSettings}
          size="sm"
          title="Settings"
          onClick={onSettings}
        >
          <SettingsIcon size={15} />
        </IconButton>
      </div>
    </header>
  );
}
