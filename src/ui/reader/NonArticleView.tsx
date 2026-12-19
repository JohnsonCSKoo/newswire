import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ResolvedLink } from '@core/services';
import { bareHost, resolveLink } from '@features/reader';
import { Button, COPY, ExternalLinkIcon, Tag } from '@ui/design-system';

export interface NonArticleViewProps {
  url: string;
  title?: string;
  /** Pre-resolved link metadata; computed from `url` and `title` if omitted. */
  link?: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
  onOpenNativeSplit?: (url: string) => void;
  onExtractText?: (url: string) => void;
  class?: string;
}

function safeDomain(url: string): string {
  try {
    return bareHost(new URL(url).hostname);
  } catch {
    return url;
  }
}

function OpenLinkButton({
  href,
  label,
  variant = 'secondary',
  onOpen,
}: {
  href: string;
  label: string;
  variant?: 'primary' | 'secondary';
  onOpen?: (url: string) => void;
}) {
  if (onOpen) {
    return (
      <Button
        variant={variant}
        size="sm"
        icon={<ExternalLinkIcon size={14} />}
        onClick={() => onOpen(href)}
      >
        {label}
      </Button>
    );
  }
  return (
    <a
      class={`nw-btn nw-btn--${variant} nw-btn--sm`}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      <ExternalLinkIcon size={14} />
      {label}
    </a>
  );
}

function VideoView({
  url,
  title,
  link,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
}) {
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setLoaded(false);
  }, [url]);

  const embedUrl = link.details?.embedUrl;
  const mediaUrl = link.details?.mediaUrl;
  const posterUrl = link.details?.posterUrl;
  const watchUrl = link.details?.watchUrl ?? url;
  const providerName =
    link.handler === 'youtube' ? 'YouTube' : link.handler === 'vimeo' ? 'Vimeo' : 'Video';

  if (embedUrl) {
    return (
      <div class="nw-non-article-card" data-non-article-kind="video">
        <header class="nw-non-article-card__head">
          <div class="nw-article-toolbar__meta">
            <Tag tone="accent">{providerName}</Tag>
            <span>Embedded video</span>
          </div>
          <OpenLinkButton
            href={watchUrl}
            label={`Open on ${providerName}`}
            onOpen={onOpenOriginal}
          />
        </header>
        <div class="nw-video-stage">
          {loaded ? (
            <iframe
              class="nw-video-iframe"
              src={embedUrl}
              title={title ?? `${providerName} video`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              referrerPolicy="no-referrer"
            />
          ) : (
            <>
              {posterUrl ? (
                <img
                  class="nw-video-poster"
                  src={posterUrl}
                  alt={title ? `Preview for ${title}` : `${providerName} video preview`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              ) : null}
              <div class="nw-video-poster-overlay">
                <Button variant="primary" size="md" onClick={() => setLoaded(true)}>
                  Load {providerName} video
                </Button>
                <span class="nw-video-poster-note">
                  Click to load embed from {providerName}. No player scripts load beforehand.
                </span>
              </div>
            </>
          )}
        </div>
        {title ? (
          <div class="nw-non-article-card__body">
            <h2 class="nw-non-article-card__title">{title}</h2>
          </div>
        ) : null}
      </div>
    );
  }

  if (mediaUrl) {
    return (
      <div class="nw-non-article-card" data-non-article-kind="video">
        <header class="nw-non-article-card__head">
          <Tag>Video</Tag>
          <OpenLinkButton
            href={watchUrl}
            label={COPY.common.openOriginal}
            onOpen={onOpenOriginal}
          />
        </header>
        <div class="nw-video-stage">
          <video class="nw-video-native" controls preload="metadata" src={mediaUrl} />
        </div>
      </div>
    );
  }

  return (
    <div class="nw-non-article-card" data-non-article-kind="video">
      <header class="nw-non-article-card__head">
        <Tag>{providerName}</Tag>
        <span>{safeDomain(url)}</span>
      </header>
      <div class="nw-non-article-card__body">
        {title ? <h2 class="nw-non-article-card__title">{title}</h2> : null}
        <p class="nw-non-article-card__url">{watchUrl}</p>
        <div class="nw-non-article-card__actions">
          <OpenLinkButton
            href={watchUrl}
            label={`Open on ${providerName}`}
            variant="primary"
            onOpen={onOpenOriginal}
          />
        </div>
      </div>
    </div>
  );
}

function PdfView({
  url,
  title,
  link,
  onOpenOriginal,
  onOpenNativeSplit,
  onExtractText,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
  onOpenNativeSplit?: (url: string) => void;
  onExtractText?: (url: string) => void;
}) {
  const pdfUrl = link.details?.pdfUrl ?? url;
  const embedUrl = link.details?.embedUrl ?? pdfUrl;

  return (
    <div class="nw-non-article-card" data-non-article-kind="pdf">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag tone="accent">PDF</Tag>
          <span>PDF document</span>
        </div>
        <div class="nw-non-article-card__actions">
          {onOpenNativeSplit ? (
            <Button variant="secondary" size="sm" onClick={() => onOpenNativeSplit(pdfUrl)}>
              Open in split tab
            </Button>
          ) : null}
          {onExtractText ? (
            <Button variant="secondary" size="sm" onClick={() => onExtractText(pdfUrl)}>
              Extract text
            </Button>
          ) : null}
          <OpenLinkButton
            href={pdfUrl}
            label="Open PDF"
            variant="primary"
            onOpen={onOpenOriginal}
          />
        </div>
      </header>
      <object
        data={embedUrl}
        type="application/pdf"
        class="nw-pdf-viewer"
        aria-label={title ?? 'PDF document'}
      >
        <iframe
          src={embedUrl}
          title={title ?? 'PDF document preview'}
          class="nw-pdf-viewer"
          referrerPolicy="no-referrer"
        />
      </object>
    </div>
  );
}

function ImageView({
  url,
  title,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  onOpenOriginal?: (url: string) => void;
}) {
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
  }, [url]);

  return (
    <div class="nw-non-article-card" data-non-article-kind="image">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag>Image</Tag>
          <span>{safeDomain(url)}</span>
        </div>
        <div class="nw-non-article-card__actions">
          <Button
            variant="secondary"
            size="sm"
            aria-pressed={zoomed ? 'true' : 'false'}
            onClick={() => setZoomed((z) => !z)}
          >
            {zoomed ? 'Fit to width' : 'Zoom in'}
          </Button>
          <OpenLinkButton href={url} label="Open image" onOpen={onOpenOriginal} />
        </div>
      </header>
      <div class="nw-image-stage">
        <img
          src={url}
          alt={title ?? 'Linked image'}
          class={['nw-image-viewer', zoomed ? 'nw-image-viewer--zoomed' : '']
            .filter(Boolean)
            .join(' ')}
          data-zoomed={zoomed ? 'true' : 'false'}
          referrerPolicy="no-referrer"
          onClick={() => setZoomed((z) => !z)}
        />
      </div>
    </div>
  );
}

function AudioView({
  url,
  title,
  link,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
}) {
  const mediaUrl = link.details?.mediaUrl;
  const openUrl = link.details?.listenUrl ?? url;

  return (
    <div class="nw-non-article-card" data-non-article-kind="audio">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag>Audio</Tag>
          <span>{safeDomain(url)}</span>
        </div>
        <OpenLinkButton href={openUrl} label={COPY.common.openOriginal} onOpen={onOpenOriginal} />
      </header>
      <div class="nw-non-article-card__body">
        {title ? <h2 class="nw-non-article-card__title">{title}</h2> : null}
        {mediaUrl ? (
          <audio class="nw-audio-player" controls preload="metadata" src={mediaUrl} />
        ) : (
          <p class="nw-non-article-card__url">{openUrl}</p>
        )}
      </div>
    </div>
  );
}

function RepoView({
  url,
  title,
  link,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
}) {
  const owner = link.details?.owner;
  const repo = link.details?.repo;
  const subtype = link.details?.subtype;
  const num = link.details?.number;
  const isGithub = link.handler === 'github' || link.handler === 'github-gist';
  const repoSlug = owner && repo ? `${owner}/${repo}` : undefined;
  const subtypeLabel =
    subtype === 'issue'
      ? `Issue #${num ?? ''}`
      : subtype === 'pull'
        ? `Pull request #${num ?? ''}`
        : subtype === 'gist'
          ? 'Gist'
          : 'Repository';
  const issuesUrl = isGithub && repoSlug ? `https://github.com/${repoSlug}/issues` : undefined;

  return (
    <div class="nw-non-article-card" data-non-article-kind="repo">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag tone="default">{subtypeLabel}</Tag>
          <span>{repoSlug ?? safeDomain(url)}</span>
        </div>
        <OpenLinkButton
          href={url}
          label={isGithub ? 'Open on GitHub' : 'Open repository'}
          variant="primary"
          onOpen={onOpenOriginal}
        />
      </header>
      <div class="nw-non-article-card__body">
        <h2 class="nw-non-article-card__title">{title ?? repoSlug ?? url}</h2>
        <p class="nw-non-article-card__url">{url}</p>
        <div class="nw-non-article-card__actions">
          {issuesUrl ? (
            <OpenLinkButton href={issuesUrl} label="Open issues" onOpen={onOpenOriginal} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function PaperView({
  url,
  title,
  link,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
}) {
  const arxivId = link.details?.arxivId;
  const absUrl = link.details?.absUrl;
  const pdfUrl = link.details?.pdfUrl;
  const htmlUrl = link.details?.htmlUrl;

  return (
    <div class="nw-non-article-card" data-non-article-kind="paper">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag tone="accent">{arxivId ? `arXiv:${arxivId}` : 'Paper'}</Tag>
          <span>{safeDomain(url)}</span>
        </div>
      </header>
      <div class="nw-non-article-card__body">
        <h2 class="nw-non-article-card__title">{title ?? (arxivId ? `arXiv ${arxivId}` : url)}</h2>
        <p class="nw-non-article-card__url">{url}</p>
        <div class="nw-non-article-card__actions">
          {absUrl ? (
            <OpenLinkButton
              href={absUrl}
              label="Abstract"
              variant="primary"
              onOpen={onOpenOriginal}
            />
          ) : null}
          {pdfUrl ? <OpenLinkButton href={pdfUrl} label="PDF" onOpen={onOpenOriginal} /> : null}
          {htmlUrl ? <OpenLinkButton href={htmlUrl} label="HTML" onOpen={onOpenOriginal} /> : null}
          {!absUrl && !pdfUrl && !htmlUrl ? (
            <OpenLinkButton
              href={link.details?.openUrl ?? url}
              label="Open paper"
              variant="primary"
              onOpen={onOpenOriginal}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function SocialView({
  url,
  title,
  link,
  onOpenOriginal,
}: {
  url: string;
  title?: string;
  link: ResolvedLink;
  onOpenOriginal?: (url: string) => void;
}) {
  const platform =
    link.handler === 'twitter'
      ? 'X / Twitter'
      : link.handler === 'bluesky'
        ? 'Bluesky'
        : link.handler === 'mastodon'
          ? 'Mastodon'
          : link.handler === 'reddit'
            ? 'Reddit'
            : link.handler === 'lobsters'
              ? 'Lobsters'
              : 'Social post';
  const user = link.details?.user;
  const openUrl = link.details?.openUrl ?? url;

  return (
    <div class="nw-non-article-card" data-non-article-kind="social">
      <header class="nw-non-article-card__head">
        <div class="nw-article-toolbar__meta">
          <Tag>{platform}</Tag>
          {user ? <span>@{user}</span> : <span>{safeDomain(url)}</span>}
        </div>
        <OpenLinkButton
          href={openUrl}
          label="Open post"
          variant="primary"
          onOpen={onOpenOriginal}
        />
      </header>
      <div class="nw-non-article-card__body">
        {title ? <h2 class="nw-non-article-card__title">{title}</h2> : null}
        <p class="nw-non-article-card__url">{openUrl}</p>
      </div>
    </div>
  );
}

export function NonArticleView({
  url,
  title,
  link: providedLink,
  onOpenOriginal,
  onOpenNativeSplit,
  onExtractText,
  class: className,
}: NonArticleViewProps) {
  const link = useMemo(() => providedLink ?? resolveLink(url, title), [providedLink, title, url]);
  const classes = ['nw-non-article', className].filter(Boolean).join(' ');

  return (
    <div class={classes}>
      {link.kind === 'video' ? (
        <VideoView url={url} title={title} link={link} onOpenOriginal={onOpenOriginal} />
      ) : link.kind === 'pdf' ? (
        <PdfView
          url={url}
          title={title}
          link={link}
          onOpenOriginal={onOpenOriginal}
          onOpenNativeSplit={onOpenNativeSplit}
          onExtractText={onExtractText}
        />
      ) : link.kind === 'image' ? (
        <ImageView url={url} title={title} onOpenOriginal={onOpenOriginal} />
      ) : link.kind === 'audio' ? (
        <AudioView url={url} title={title} link={link} onOpenOriginal={onOpenOriginal} />
      ) : link.kind === 'repo' ? (
        <RepoView url={url} title={title} link={link} onOpenOriginal={onOpenOriginal} />
      ) : link.kind === 'paper' ? (
        <PaperView url={url} title={title} link={link} onOpenOriginal={onOpenOriginal} />
      ) : link.kind === 'social' ? (
        <SocialView url={url} title={title} link={link} onOpenOriginal={onOpenOriginal} />
      ) : (
        <div class="nw-non-article-card" data-non-article-kind={link.kind}>
          <header class="nw-non-article-card__head">
            <div class="nw-article-toolbar__meta">
              <Tag>{link.kind}</Tag>
              <span>{safeDomain(url)}</span>
            </div>
            <OpenLinkButton
              href={url}
              label={COPY.common.openOriginal}
              variant="primary"
              onOpen={onOpenOriginal}
            />
          </header>
          <div class="nw-non-article-card__body">
            {title ? <h2 class="nw-non-article-card__title">{title}</h2> : null}
            <p class="nw-non-article-card__url">{url}</p>
          </div>
        </div>
      )}
    </div>
  );
}
