/**
 * Offline Cache Manager panel matching docs/design/mocks/06-offline-cache.html.
 */

import { resolveSettings } from '@core/settings';
import type { CacheEntry, ItemId, Settings, SettingsGroupId, StorageReport } from '@core/types';
import {
  Button,
  Card,
  EmptyState,
  Select,
  Slider,
  Tag,
  Toggle,
  pushToast,
} from '@ui/design-system';
import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import type { OptionsBridge } from './storage-bridge';

export interface OfflineCachePanelProps {
  bridge: OptionsBridge;
  settings: Settings;
  onUpdateField: (group: SettingsGroupId, field: string, value: unknown) => void;
}

type CacheFilterTab = 'all' | 'pinned' | 'articles' | 'evicted';

const SEGMENT_COLORS = [
  'var(--nw-depth-0, #BD3F00)',
  'var(--nw-depth-1, #12529C)',
  'var(--nw-depth-2, #176640)',
  'var(--nw-depth-3, #9A6300)',
  'var(--nw-depth-4, #525E6B)',
  'var(--nw-depth-5, #6E5C2E)',
];

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatAge(epochMs: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - epochMs) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

export function OfflineCachePanel({ bridge, settings, onUpdateField }: OfflineCachePanelProps) {
  const effective = useMemo(() => resolveSettings(settings), [settings]);
  const offline = effective.offline;
  const budgetBytes = offline.budgetMB * 1024 * 1024;

  const [report, setReport] = useState<StorageReport | null>(null);
  const [entries, setEntries] = useState<CacheEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [filterTab, setFilterTab] = useState<CacheFilterTab>('all');
  const [cacheCount, setCacheCount] = useState<string>('30');
  const [includeArticles, setIncludeArticles] = useState<boolean>(offline.cacheArticles);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [nextReport, list] = await Promise.all([
        bridge.getCacheReport(budgetBytes),
        bridge.listCachedEntries({ sort: 'lastAccessed', direction: 'desc' }),
      ]);
      setReport(nextReport);
      setEntries(list.entries);
    } finally {
      setLoading(false);
    }
  }, [bridge, budgetBytes]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filteredEntries = useMemo(() => {
    let list = entries;
    if (filterTab === 'pinned') list = list.filter((e) => e.pinned);
    if (filterTab === 'articles') list = list.filter((e) => e.article.cached);
    if (filterTab === 'evicted') list = list.filter((e) => e.thread.evicted || e.article.evicted);

    const needle = searchText.trim().toLowerCase();
    if (needle) {
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(needle) ||
          (e.domain?.toLowerCase().includes(needle) ?? false) ||
          (e.by?.toLowerCase().includes(needle) ?? false),
      );
    }
    return list;
  }, [entries, filterTab, searchText]);

  const counts = useMemo(
    () => ({
      all: entries.length,
      pinned: entries.filter((e) => e.pinned).length,
      articles: entries.filter((e) => e.article.cached).length,
      evicted: entries.filter((e) => e.thread.evicted || e.article.evicted).length,
    }),
    [entries],
  );

  const handleStartFrontPageCache = async () => {
    setBusy(true);
    try {
      const topN = Number(cacheCount) || 30;
      const articles =
        includeArticles &&
        (await bridge.requestPermission({ origins: ['https://*/*', 'http://*/*'] }));
      const res = await bridge.startFrontPageCache({ topN, includeArticles: articles });
      pushToast({
        message:
          res.warnings.length > 0
            ? `Cache job started (${res.warnings[0]})`
            : `Caching top ${topN} stories`,
        tone: 'success',
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handlePrune = async () => {
    setBusy(true);
    try {
      const evicted = await bridge.pruneCache(
        budgetBytes,
        offline.highWatermarkPct / 100,
        offline.lowWatermarkPct / 100,
      );
      pushToast({
        message: `Pruned cache (freed ${formatBytes(evicted.freedBytes)})`,
        tone: 'success',
      });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRowAction = async (
    action: 'pin' | 'unpin' | 'delete' | 'refresh',
    storyId: ItemId,
  ) => {
    await bridge.cacheAction(action, [storyId]);
    pushToast({
      message:
        action === 'pin'
          ? 'Pinned item'
          : action === 'unpin'
            ? 'Unpinned item'
            : action === 'delete'
              ? 'Deleted cached copy'
              : 'Refresh queued',
    });
    await refresh();
  };

  const totalBytes = report?.totalBytes ?? 0;
  const usedPct = budgetBytes > 0 ? Math.min(100, Math.round((totalBytes / budgetBytes) * 100)) : 0;

  return (
    <div class="nw-opt-section-stack">
      <div class="nw-opt-page-head">
        <div>
          <h1 class="nw-opt-title">Offline cache</h1>
          <p class="nw-opt-subtitle">
            Threads and articles stored in this browser. Open a title to read it offline.
          </p>
        </div>
        <div class="nw-opt-head-actions">
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void refresh()}>
            Refresh stats
          </Button>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void handlePrune()}>
            Prune cache
          </Button>
        </div>
      </div>

      <div class="nw-storage-grid">
        <Card as="section" aria-label="Storage budget">
          <div class="nw-opt-sync-head">
            <strong>Storage budget</strong>
            <span class="nw-mono nw-num" data-testid="cache-usage-summary">
              <strong>{formatBytes(totalBytes)}</strong> / {offline.budgetMB} MB ({usedPct}%)
            </span>
          </div>

          <div
            class="nw-meter"
            role="img"
            aria-label={`Storage usage ${formatBytes(totalBytes)} of ${offline.budgetMB} MB`}
          >
            {(report?.categories ?? []).map((cat, idx) => {
              const widthPct = budgetBytes > 0 ? (cat.bytes / budgetBytes) * 100 : 0;
              if (widthPct <= 0) return null;
              return (
                <div
                  key={cat.id}
                  class="nw-meter__seg"
                  title={`${cat.label}: ${formatBytes(cat.bytes)}`}
                  style={{
                    width: `${Math.max(1.5, Math.min(100, widthPct))}%`,
                    background: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
                  }}
                />
              );
            })}
          </div>

          <div class="nw-legend nw-num">
            {(report?.categories ?? []).map((cat, idx) => (
              <span key={cat.id} class="nw-legend__item">
                <span
                  class="nw-legend__dot"
                  style={{ background: SEGMENT_COLORS[idx % SEGMENT_COLORS.length] }}
                />
                {cat.label} {formatBytes(cat.bytes)}
                {typeof cat.count === 'number' ? ` (${cat.count})` : ''}
              </span>
            ))}
          </div>
        </Card>

        <Card as="section" aria-label="Cache front page">
          <div class="nw-opt-sync-head">
            <strong>Cache front page</strong>
            <Tag tone={report?.persisted ? 'success' : 'default'}>
              {report?.persisted ? 'Persistent storage' : 'Standard storage'}
            </Tag>
          </div>
          <div class="nw-opt-bulk-row">
            <Select
              label="Stories to cache"
              value={cacheCount}
              options={[
                { value: '30', label: '30 stories' },
                { value: '60', label: '60 stories' },
                { value: '100', label: '100 stories' },
              ]}
              onChange={(v) => setCacheCount(v)}
            />
            <label class="nw-opt-checkbox-label">
              <input
                type="checkbox"
                checked={includeArticles}
                onChange={(e) => setIncludeArticles(e.currentTarget.checked)}
              />
              <span>Include article bodies</span>
            </label>
          </div>
          <div class="nw-opt-bulk-footer">
            <span class="nw-setting-hint">Pinned and saved stories are never evicted.</span>
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              onClick={() => void handleStartFrontPageCache()}
            >
              Cache front page now
            </Button>
          </div>
        </Card>
      </div>

      {/* Offline schedule settings */}
      <section class="nw-setting-group" aria-label="Offline schedule settings">
        <div class="nw-setting-group__head">Offline schedule &amp; budget</div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Background caching</span>
            <span class="nw-setting-hint">Saves the feeds you choose on a schedule.</span>
          </div>
          <Toggle
            checked={offline.enabled}
            aria-label="Background caching"
            onChange={(v) => onUpdateField('offline', 'enabled', v)}
          />
        </div>
        <div class="nw-setting-row nw-setting-row--stacked">
          <Slider
            label="Cache budget"
            value={offline.budgetMB}
            min={50}
            max={2000}
            step={50}
            formatValue={(v) => `${v} MB`}
            hint="Oldest unpinned assets and articles evict first at high watermark."
            onChange={(v) => onUpdateField('offline', 'budgetMB', v)}
          />
        </div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Schedule</span>
            <span class="nw-setting-hint">How often to refresh cached feeds automatically.</span>
          </div>
          <Select
            aria-label="Cache schedule"
            value={offline.schedule}
            options={[
              { value: 'manual', label: 'Manual only' },
              { value: 'interval', label: 'Periodic interval' },
              { value: 'daily', label: 'Daily' },
            ]}
            onChange={(v) => onUpdateField('offline', 'schedule', v)}
          />
        </div>
        <div class="nw-setting-row">
          <div class="nw-setting-info">
            <span class="nw-setting-label">Respect metered connections</span>
            <span class="nw-setting-hint">
              Skips background downloads when Save-Data is active.
            </span>
          </div>
          <Toggle
            checked={offline.conservative}
            aria-label="Respect metered connections"
            onChange={(v) => onUpdateField('offline', 'conservative', v)}
          />
        </div>
      </section>

      {/* Search & filter bar */}
      <div class="nw-subbar">
        <input
          type="search"
          class="nw-input nw-opt-search"
          aria-label="Search cached stories"
          placeholder="Search cached stories, comments, and articles"
          value={searchText}
          onInput={(e) => setSearchText(e.currentTarget.value)}
        />
        <div class="nw-pill-group" role="group" aria-label="Filter cached items">
          {(
            [
              ['all', `All (${counts.all})`],
              ['pinned', `Pinned (${counts.pinned})`],
              ['articles', `Articles (${counts.articles})`],
              ['evicted', `Evicted (${counts.evicted})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              class="nw-pill"
              aria-pressed={filterTab === id ? 'true' : 'false'}
              onClick={() => setFilterTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Cached items table */}
      {loading ? (
        <Card>Loading offline cache...</Card>
      ) : filteredEntries.length === 0 ? (
        <EmptyState
          heading={entries.length === 0 ? 'Offline cache is empty' : 'No cached matches'}
          body={
            entries.length === 0
              ? 'Cache the front page to read threads and articles without a connection.'
              : `No stored thread or article matches "${searchText}".`
          }
          actionLabel={entries.length === 0 ? 'Cache front page now' : 'Clear search'}
          onAction={() => {
            if (entries.length === 0) {
              void handleStartFrontPageCache();
            } else {
              setSearchText('');
              setFilterTab('all');
            }
          }}
        />
      ) : (
        <table class="nw-cache-table" aria-label="Cached threads and articles">
          <thead>
            <tr>
              <th>Story</th>
              <th>Status</th>
              <th>Comments</th>
              <th>Size</th>
              <th>Fetched</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredEntries.map((entry) => {
              const isEvicted = Boolean(entry.thread.evicted || entry.article.evicted);
              return (
                <tr key={entry.storyId}>
                  <td>
                    <a
                      class="nw-cache-title"
                      href={`sidepanel.html?story=${entry.storyId}`}
                      target="_blank"
                      rel="noopener"
                    >
                      {entry.title}
                    </a>
                    <div class="nw-setting-hint">
                      {entry.domain ?? 'news.ycombinator.com'}
                      {entry.article.cached ? ' · Article cached' : ''}
                      {entry.thread.cached ? ' · Thread cached' : ''}
                    </div>
                  </td>
                  <td>
                    {entry.pinned ? (
                      <Tag tone="success">Pinned</Tag>
                    ) : isEvicted ? (
                      <Tag tone="danger">Evicted</Tag>
                    ) : entry.article.cached ? (
                      <Tag tone="success">Offline ready</Tag>
                    ) : (
                      <Tag>Thread only</Tag>
                    )}
                  </td>
                  <td class="nw-mono nw-num">
                    {entry.descendants ?? entry.thread.commentCount ?? 0}
                  </td>
                  <td class="nw-mono nw-num">{formatBytes(entry.totalBytes)}</td>
                  <td class="nw-num nw-setting-hint">{formatAge(entry.lastFetchedAt)}</td>
                  <td>
                    <div class="nw-cache-actions">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void handleRowAction(entry.pinned ? 'unpin' : 'pin', entry.storyId)
                        }
                      >
                        {entry.pinned ? 'Unpin' : 'Pin'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void handleRowAction('delete', entry.storyId)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
