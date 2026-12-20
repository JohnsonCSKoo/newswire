import { useMemo } from 'preact/hooks';
import type { ResolvedLink } from '@core/services';
import type { ArticleDoc, ArticleRecord, ItemId, Story, Summary } from '@core/types';
import { bareHost, resolveLink } from '@features/reader';
import {
  Button,
  COPY,
  CheckIcon,
  CloseIcon,
  EmptyState,
  ErrorState,
  ExternalLinkIcon,
  Favicon,
  Skeleton,
  SparklesIcon,
  SplitIcon,
} from '@ui/design-system';
import { AccessPrompt } from './AccessPrompt';
import { NonArticleView } from './NonArticleView';
import { SummaryPanel } from './SummaryPanel';

export interface InlineReaderProps {
  story: Story;
  doc?: ArticleDoc | null;
  record?: ArticleRecord | null;
  link?: ResolvedLink;
  loading?: boolean;
  error?: string | null;
  needsAccess?: boolean;
  onGrantAccess?: () => void;
  summary?: Summary | null;
  summaryLoading?: boolean;
  summaryError?: string | null;
  summaryRequested?: boolean;
  summaryConfigured?: boolean;
  summaryAutoOpened?: boolean;
  onConfigureSummary?: () => void;
  showSummary?: boolean;
  onToggleSummary?: () => void;
  onRefreshSummary?: () => void;
  onJumpToComment?: (commentId: ItemId) => void;
  onOpenSplit?: (story: Story) => void;
  onClose?: () => void;
  onOpenOriginal?: (url: string) => void;
  onOpenComments?: (story: Story) => void;
  onRetry?: () => void;
  /** Optional max height in viewport height units; 0 or omitted grows to content. */
  maxHeightVh?: number;
  faviconSrc?: string;
  class?: string;
}

const NON_ARTICLE_KINDS = new Set(['video', 'pdf', 'image', 'audio', 'repo', 'paper', 'social']);

function domainFor(story: Story, doc?: ArticleDoc | null): string {
  if (story.domain) return story.domain;
  const raw = doc?.finalUrl ?? doc?.url ?? story.url;
  if (!raw) return 'news.ycombinator.com';
  try {
    return bareHost(new URL(raw).hostname);
  } catch {
    return raw;
  }
}

export function InlineReader({
  story,
  doc,
  link: propLink,
  loading = false,
  error = null,
  needsAccess = false,
  onGrantAccess,
  summary,
  summaryLoading = false,
  summaryError = null,
  summaryRequested = false,
  summaryConfigured = true,
  summaryAutoOpened = false,
  onConfigureSummary,
  showSummary = false,
  onToggleSummary,
  onRefreshSummary,
  onJumpToComment,
  onOpenSplit,
  onClose,
  onOpenOriginal,
  onOpenComments,
  onRetry,
  maxHeightVh,
  faviconSrc,
  class: className,
}: InlineReaderProps) {
  const url = story.url ?? doc?.finalUrl ?? doc?.url ?? '';
  const resolvedLink = useMemo(
    () => propLink ?? (url ? resolveLink(url, story.title) : undefined),
    [propLink, story.title, url],
  );
  const domain = domainFor(story, doc);
  const isNonArticle =
    !doc && resolvedLink !== undefined && NON_ARTICLE_KINDS.has(resolvedLink.kind);

  const bodyStyle = maxHeightVh && maxHeightVh > 0 ? { maxHeight: `${maxHeightVh}vh` } : undefined;
  const classes = ['nw-inline-reader', className].filter(Boolean).join(' ');

  return (
    <section class={classes} aria-label={`Inline reader for ${story.title}`}>
      <header class="nw-inline-reader__bar">
        <div class="nw-inline-reader__meta">
          <Favicon domain={domain} src={faviconSrc} size={16} />
          <span class="nw-inline-reader__domain">{domain}</span>
          {doc?.readingMinutes ? (
            <>
              <span aria-hidden="true">·</span>
              <span class="nw-article-toolbar__time">
                {doc.readingMinutes} min read
                {doc.wordCount ? ` · ${doc.wordCount.toLocaleString()} words` : ''}
              </span>
            </>
          ) : null}
        </div>

        <div class="nw-inline-reader__actions">
          {onOpenSplit ? (
            <Button
              variant="ghost"
              size="sm"
              icon={<SplitIcon size={14} />}
              onClick={() => onOpenSplit(story)}
            >
              Open in Split View
            </Button>
          ) : null}

          {onToggleSummary ? (
            <Button
              variant="ghost"
              size="sm"
              class="nw-summarize-btn"
              loading={showSummary && summaryLoading}
              icon={summary ? <CheckIcon size={14} /> : <SparklesIcon size={14} />}
              aria-pressed={showSummary ? 'true' : 'false'}
              aria-label={summary ? 'Summary (saved summary available)' : undefined}
              onClick={onToggleSummary}
            >
              {showSummary && summaryLoading
                ? COPY.summary.summarizing
                : summary
                  ? 'Summary'
                  : 'Summarize'}
            </Button>
          ) : null}

          {url ? (
            onOpenOriginal ? (
              <Button
                variant="ghost"
                size="sm"
                icon={<ExternalLinkIcon size={14} />}
                onClick={() => onOpenOriginal(url)}
              >
                {COPY.common.openOriginal}
              </Button>
            ) : (
              <a
                class="nw-btn nw-btn--secondary nw-btn--sm"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLinkIcon size={14} />
                {COPY.common.openOriginal}
              </a>
            )
          ) : null}

          {onClose ? (
            <Button variant="ghost" size="sm" icon={<CloseIcon size={14} />} onClick={onClose}>
              Collapse
            </Button>
          ) : null}
        </div>
      </header>

      <div class="nw-inline-reader__body" style={bodyStyle}>
        {showSummary ? (
          <SummaryPanel
            summary={summary}
            targetKind="article"
            loading={summaryLoading}
            error={summaryError}
            requested={summaryRequested}
            configured={summaryConfigured}
            autoOpened={summaryAutoOpened}
            onConfigure={onConfigureSummary}
            onRefresh={onRefreshSummary}
            onClose={onToggleSummary}
            onJumpToComment={onJumpToComment}
          />
        ) : null}

        {loading ? (
          <div class="nw-reader-skeleton" role="status" aria-label={COPY.split.extractingArticle}>
            <Skeleton width="84%" height={16} />
            <Skeleton width="96%" height={16} />
            <Skeleton width="78%" height={16} />
          </div>
        ) : needsAccess && !doc ? (
          <AccessPrompt onGrant={onGrantAccess} />
        ) : error ? (
          <ErrorState
            heading="Could not extract article inline."
            body={error}
            onRetry={onRetry}
            extraActions={
              <>
                {onOpenSplit ? (
                  <Button variant="secondary" size="sm" onClick={() => onOpenSplit(story)}>
                    Open in Split View
                  </Button>
                ) : null}
                {url && onOpenOriginal ? (
                  <Button variant="secondary" size="sm" onClick={() => onOpenOriginal(url)}>
                    {COPY.common.openOriginal}
                  </Button>
                ) : null}
              </>
            }
          />
        ) : isNonArticle && url ? (
          <NonArticleView
            url={url}
            title={story.title}
            link={resolvedLink}
            onOpenOriginal={onOpenOriginal}
          />
        ) : doc ? (
          <article class="nw-reader-article" dir={doc.dir} lang={doc.lang}>
            {doc.byline || doc.siteName ? (
              <div class="nw-reader-byline" style={{ marginBottom: '12px' }}>
                {doc.siteName ? <span>{doc.siteName}</span> : null}
                {doc.byline ? <span>{doc.byline}</span> : null}
              </div>
            ) : null}
            <div
              class="nw-reader-body"
              // SafeHtml is already sanitized by DOMPurify in the reader extraction pipeline.
              dangerouslySetInnerHTML={{ __html: doc.html }}
            />
          </article>
        ) : story.text ? (
          <article class="nw-reader-article">
            <div
              class="nw-reader-body"
              // Story.text is sanitized SafeHtml from the HN parser.
              dangerouslySetInnerHTML={{ __html: story.text }}
            />
          </article>
        ) : (
          <EmptyState
            heading="No preview available"
            body="Open the original link or switch to Split View to inspect this story."
            actionLabel={onOpenSplit ? 'Open in Split View' : undefined}
            onAction={onOpenSplit ? () => onOpenSplit(story) : undefined}
          />
        )}
      </div>

      <footer class="nw-inline-reader__foot">
        <div>
          {onOpenComments ? (
            <Button variant="secondary" size="sm" onClick={() => onOpenComments(story)}>
              {typeof story.descendants === 'number'
                ? `Open ${story.descendants} comments`
                : 'Open comments'}
            </Button>
          ) : null}
        </div>
        <div class="nw-inline-reader__actions">
          {onOpenSplit ? (
            <Button variant="secondary" size="sm" onClick={() => onOpenSplit(story)}>
              Open in Split View
            </Button>
          ) : null}
          {onClose ? (
            <Button variant="secondary" size="sm" onClick={onClose}>
              Collapse
            </Button>
          ) : null}
        </div>
      </footer>
    </section>
  );
}
