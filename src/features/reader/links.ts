/**
 * Network-free link classifier: URL (+ HN title hints) -> ArticleKind, handler id and handler
 * facts. Known-domain handlers decide the best view per kind; the pipeline may revise the
 * verdict after a header probe (see sniff.ts) or after extraction (see readerable.ts).
 */

import type { ArticleKind } from '@core/types';
import type { ResolvedLink } from '@core/services';
import { bareHost, fileExtension, lastPathSegment, parseUrl } from './urls';

export interface TitleHints {
  /** Lowercase bracket tags at the end of the title: `[pdf]`, `(video)`, `[2019]`. */
  tags: string[];
  /** HN title prefix, if any. */
  prefix?: 'show' | 'ask' | 'tell' | 'launch';
}

const TAG_RE = /[[(]\s*([^\])]{2,24}?)\s*[\])]/g;

export function parseTitleHints(title: string | undefined): TitleHints {
  const hints: TitleHints = { tags: [] };
  if (!title) return hints;
  const t = title.trim();
  const prefix = /^(show|ask|tell|launch) hn\s*[:\-–]/i.exec(t);
  if (prefix?.[1]) hints.prefix = prefix[1].toLowerCase() as TitleHints['prefix'];
  // Only trailing tags count: "Foo (2019) [pdf]" yes, "(Not) a title" no.
  const tail = /(?:\s*[[(][^\])]{2,24}[\])])+\s*$/.exec(t)?.[0];
  if (tail) {
    for (const m of tail.matchAll(TAG_RE)) {
      if (m[1]) hints.tags.push(m[1].toLowerCase());
    }
  }
  return hints;
}

interface Match {
  kind: ArticleKind;
  handler: string;
  confidence: number;
  details?: Record<string, string>;
}

type Handler = (u: URL, host: string, hints: TitleHints) => Match | undefined;

const IMAGE_EXT = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  'bmp',
  'ico',
  'apng',
]);
const VIDEO_EXT = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'm3u8', 'ogv']);
const AUDIO_EXT = new Set(['mp3', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac', 'aac']);
const FILE_EXT = new Set([
  'zip',
  'gz',
  'tgz',
  'bz2',
  'xz',
  '7z',
  'rar',
  'tar',
  'exe',
  'msi',
  'dmg',
  'pkg',
  'iso',
  'apk',
  'deb',
  'rpm',
  'whl',
  'jar',
  'epub',
  'mobi',
  'csv',
  'tsv',
  'json',
  'xml',
  'ndjson',
  'parquet',
  'xls',
  'xlsx',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'sqlite',
  'db',
  'bin',
  'wasm',
  'ipynb',
]);
const TEXT_EXT = new Set(['txt', 'md', 'log', 'patch', 'diff', 'rst']);

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

function youtubeStart(u: URL): number | undefined {
  const raw = u.searchParams.get('t') ?? u.searchParams.get('start');
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(raw);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

const youtube: Handler = (u, host): Match | undefined => {
  if (
    ![
      'youtube.com',
      'm.youtube.com',
      'music.youtube.com',
      'youtu.be',
      'youtube-nocookie.com',
    ].includes(host)
  ) {
    return undefined;
  }
  const seg = u.pathname.split('/').filter(Boolean);
  let id: string | undefined;
  if (host === 'youtu.be') id = seg[0];
  else if (u.pathname === '/watch') id = u.searchParams.get('v') ?? undefined;
  else if (['shorts', 'embed', 'live', 'v'].includes(seg[0] ?? '')) id = seg[1];
  if (id && YT_ID.test(id)) {
    const start = youtubeStart(u);
    const q = start ? `?start=${start}` : '';
    return {
      kind: 'video',
      handler: 'youtube',
      confidence: 0.98,
      details: {
        videoId: id,
        // Privacy-friendly host: no cookies until the user plays.
        embedUrl: `https://www.youtube-nocookie.com/embed/${id}${q}`,
        posterUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
        watchUrl: `https://www.youtube.com/watch?v=${id}${start ? `&t=${start}s` : ''}`,
        clickToLoad: 'true',
      },
    };
  }
  const list = u.searchParams.get('list');
  if (u.pathname === '/playlist' && list && /^[A-Za-z0-9_-]+$/.test(list)) {
    return {
      kind: 'video',
      handler: 'youtube',
      confidence: 0.9,
      details: {
        playlistId: list,
        embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${list}`,
        watchUrl: u.toString(),
        clickToLoad: 'true',
      },
    };
  }
  // Channel pages, home, search: a video site, but nothing to embed.
  return {
    kind: 'video',
    handler: 'youtube',
    confidence: 0.7,
    details: { watchUrl: u.toString() },
  };
};

const vimeo: Handler = (u, host): Match | undefined => {
  if (host !== 'vimeo.com' && host !== 'player.vimeo.com') return undefined;
  const m = /(?:^|\/)(?:video\/)?(\d{5,})(?:\/|$)/.exec(u.pathname);
  if (!m?.[1])
    return {
      kind: 'video',
      handler: 'vimeo',
      confidence: 0.7,
      details: { watchUrl: u.toString() },
    };
  return {
    kind: 'video',
    handler: 'vimeo',
    confidence: 0.95,
    details: {
      videoId: m[1],
      embedUrl: `https://player.vimeo.com/video/${m[1]}?dnt=1`,
      watchUrl: `https://vimeo.com/${m[1]}`,
      clickToLoad: 'true',
    },
  };
};

const VIDEO_SITES = [
  'dailymotion.com',
  'twitch.tv',
  'loom.com',
  'streamable.com',
  'rumble.com',
  'peertube.tv',
  'bilibili.com',
];
const videoSites: Handler = (u, host) => {
  if (!VIDEO_SITES.some((d) => host === d || host.endsWith(`.${d}`))) return undefined;
  return {
    kind: 'video',
    handler: 'video-site',
    confidence: 0.8,
    details: { watchUrl: u.toString() },
  };
};

const AUDIO_SITES = [
  'soundcloud.com',
  'open.spotify.com',
  'bandcamp.com',
  'podcasts.apple.com',
  'music.apple.com',
];
const audioSites: Handler = (u, host) => {
  if (!AUDIO_SITES.some((d) => host === d || host.endsWith(`.${d}`))) return undefined;
  return {
    kind: 'audio',
    handler: 'audio-site',
    confidence: 0.8,
    details: { listenUrl: u.toString() },
  };
};

const GITHUB_RESERVED = new Set([
  'about',
  'collections',
  'customer-stories',
  'enterprise',
  'events',
  'explore',
  'features',
  'login',
  'join',
  'marketplace',
  'new',
  'notifications',
  'orgs',
  'organizations',
  'pricing',
  'readme',
  'search',
  'security',
  'sessions',
  'settings',
  'site',
  'sponsors',
  'topics',
  'trending',
  'users',
  'apps',
  'codespaces',
  'contact',
  'blog',
  'team',
  'solutions',
  'resources',
]);

const github: Handler = (u, host) => {
  if (host === 'gist.github.com') {
    const seg = u.pathname.split('/').filter(Boolean);
    const id = [...seg].reverse().find((s) => /^[0-9a-f]{8,}$/i.test(s));
    return {
      kind: 'repo',
      handler: 'github-gist',
      confidence: 0.95,
      details: id
        ? { gistId: id, apiUrl: `https://api.github.com/gists/${id}`, subtype: 'gist' }
        : { subtype: 'gist' },
    };
  }
  if (host === 'raw.githubusercontent.com') {
    return { kind: 'file', handler: 'github-raw', confidence: 0.85, details: { subtype: 'raw' } };
  }
  if (host !== 'github.com') return undefined;
  const seg = u.pathname.split('/').filter(Boolean);
  const [owner, repo, section, num] = seg;
  if (!owner || GITHUB_RESERVED.has(owner.toLowerCase())) {
    return owner
      ? undefined
      : { kind: 'repo', handler: 'github', confidence: 0.6, details: { subtype: 'home' } };
  }
  if (!repo) {
    return {
      kind: 'repo',
      handler: 'github',
      confidence: 0.85,
      details: { owner, subtype: 'profile' },
    };
  }
  const details: Record<string, string> = { owner, repo, subtype: 'repo' };
  details.readmeApiUrl = `https://api.github.com/repos/${owner}/${repo}/readme`;
  if ((section === 'issues' || section === 'pull') && num && /^\d+$/.test(num)) {
    details.subtype = section === 'pull' ? 'pull' : 'issue';
    details.number = num;
    details.issueApiUrl = `https://api.github.com/repos/${owner}/${repo}/issues/${num}`;
    delete details.readmeApiUrl;
  } else if (section === 'discussions' && num) {
    details.subtype = 'discussion';
    delete details.readmeApiUrl;
  } else if (section) {
    details.subtype = section === 'blob' || section === 'tree' ? section : 'page';
    delete details.readmeApiUrl;
  }
  return { kind: 'repo', handler: 'github', confidence: 0.95, details };
};

const FORGES = [
  'gitlab.com',
  'codeberg.org',
  'sr.ht',
  'git.sr.ht',
  'bitbucket.org',
  'sourcehut.org',
];
const otherForges: Handler = (u, host) => {
  if (!FORGES.some((d) => host === d)) return undefined;
  const seg = u.pathname.split('/').filter(Boolean);
  if (seg.length < 2) return undefined;
  return { kind: 'repo', handler: 'git-forge', confidence: 0.85, details: { forge: host } };
};

const twitter: Handler = (u, host) => {
  if (!['twitter.com', 'x.com', 'mobile.twitter.com', 'mobile.x.com'].includes(host))
    return undefined;
  const m = /^\/(?:i\/web\/)?(?:([A-Za-z0-9_]{1,15})\/)?status(?:es)?\/(\d+)/.exec(u.pathname);
  if (m?.[2]) {
    return {
      kind: 'social',
      handler: 'twitter',
      confidence: 0.97,
      details: { ...(m[1] ? { user: m[1] } : {}), statusId: m[2], openUrl: u.toString() },
    };
  }
  return {
    kind: 'social',
    handler: 'twitter',
    confidence: 0.75,
    details: { openUrl: u.toString() },
  };
};

const social: Handler = (u, host) => {
  if (host === 'bsky.app' && /^\/profile\/[^/]+\/post\//.test(u.pathname)) {
    return {
      kind: 'social',
      handler: 'bluesky',
      confidence: 0.95,
      details: { openUrl: u.toString() },
    };
  }
  if (host === 'threads.net' || host === 'threads.com') {
    return {
      kind: 'social',
      handler: 'threads',
      confidence: 0.85,
      details: { openUrl: u.toString() },
    };
  }
  if (host === 'reddit.com' || host.endsWith('.reddit.com')) {
    return {
      kind: 'social',
      handler: 'reddit',
      confidence: /\/comments\//.test(u.pathname) ? 0.9 : 0.75,
      details: { openUrl: u.toString() },
    };
  }
  if (host === 'lobste.rs' && u.pathname.startsWith('/s/')) {
    return {
      kind: 'social',
      handler: 'lobsters',
      confidence: 0.9,
      details: { openUrl: u.toString() },
    };
  }
  if (host === 'linkedin.com' && /^\/(posts|feed\/update|pulse)\//.test(u.pathname)) {
    return {
      kind: 'social',
      handler: 'linkedin',
      confidence: 0.8,
      details: { openUrl: u.toString() },
    };
  }
  // Mastodon-style status URLs on any instance: /@user/123456789 (also /@user@host/123).
  if (/^\/@[^/]+\/\d{6,}\/?$/.test(u.pathname)) {
    return {
      kind: 'social',
      handler: 'mastodon',
      confidence: 0.8,
      details: { openUrl: u.toString() },
    };
  }
  return undefined;
};

const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/;
const arxiv: Handler = (u, host): Match | undefined => {
  if (host !== 'arxiv.org' && host !== 'export.arxiv.org') return undefined;
  const m = /^\/(abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/.exec(u.pathname);
  const id = m?.[2];
  if (!m || !id || !ARXIV_ID.test(id)) {
    return { kind: 'paper', handler: 'arxiv', confidence: 0.7, details: { openUrl: u.toString() } };
  }
  return {
    kind: 'paper',
    handler: 'arxiv',
    confidence: 0.97,
    details: {
      arxivId: id,
      absUrl: `https://arxiv.org/abs/${id}`,
      pdfUrl: `https://arxiv.org/pdf/${id}`,
      htmlUrl: `https://arxiv.org/html/${id}`,
      form: m[1] ?? 'abs',
    },
  };
};

const PAPER_SITES = [
  'biorxiv.org',
  'medrxiv.org',
  'openreview.net',
  'aclanthology.org',
  'eprint.iacr.org',
  'proceedings.mlr.press',
  'papers.nips.cc',
  'proceedings.neurips.cc',
  'dl.acm.org',
  'ieeexplore.ieee.org',
  'semanticscholar.org',
  'paperswithcode.com',
];
const paperSites: Handler = (u, host) => {
  if (!PAPER_SITES.some((d) => host === d || host.endsWith(`.${d}`))) return undefined;
  return {
    kind: 'paper',
    handler: 'paper-site',
    confidence: 0.8,
    details: { openUrl: u.toString() },
  };
};

const WIKI_NS =
  /^(Special|File|Category|Template|Help|Talk|User|Wikipedia|Portal|Draft|MediaWiki|Module):/i;
const wikipedia: Handler = (u, host) => {
  const m = /^([a-z-]{2,12})\.(?:m\.)?wikipedia\.org$/.exec(host);
  if (!m?.[1]) return undefined;
  const wiki = /^\/wiki\/(.+)$/.exec(u.pathname);
  if (!wiki?.[1]) return { kind: 'article', handler: 'wikipedia', confidence: 0.7 };
  const title = decodeURIComponent(wiki[1]);
  if (WIKI_NS.test(title)) return { kind: 'article', handler: 'wikipedia', confidence: 0.55 };
  return {
    kind: 'article',
    handler: 'wikipedia',
    confidence: 0.95,
    details: {
      lang: m[1],
      title,
      restUrl: `https://${m[1]}.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(title)}`,
    },
  };
};

const hnItem: Handler = (u, host) => {
  if (host !== 'news.ycombinator.com') return undefined;
  const id = u.searchParams.get('id');
  if (u.pathname === '/item' && id && /^\d+$/.test(id)) {
    return { kind: 'text-post', handler: 'hn-item', confidence: 0.98, details: { itemId: id } };
  }
  return { kind: 'text-post', handler: 'hn-page', confidence: 0.8 };
};

const imageHosts: Handler = (u, host) => {
  if (
    host === 'i.imgur.com' ||
    host === 'pbs.twimg.com' ||
    host === 'upload.wikimedia.org' ||
    host === 'i.redd.it' ||
    host === 'preview.redd.it'
  ) {
    return { kind: 'image', handler: 'image', confidence: 0.92 };
  }
  void u;
  return undefined;
};

const byExtension: Handler = (u, _host, hints): Match | undefined => {
  const ext = fileExtension(u);
  if (ext === 'pdf' || /\/pdf\/[^/]+$/.test(u.pathname)) {
    // Chrome's built-in viewer handles #view/#toolbar fragments; keep the user's own fragment.
    const viewer = u.hash ? u.toString() : `${u.toString()}#view=FitH`;
    return {
      kind: 'pdf',
      handler: 'pdf',
      confidence: 0.95,
      details: { pdfUrl: u.toString(), embedUrl: viewer },
    };
  }
  if (IMAGE_EXT.has(ext)) return { kind: 'image', handler: 'image', confidence: 0.95 };
  if (VIDEO_EXT.has(ext))
    return {
      kind: 'video',
      handler: 'media-file',
      confidence: 0.95,
      details: { mediaUrl: u.toString() },
    };
  if (AUDIO_EXT.has(ext))
    return {
      kind: 'audio',
      handler: 'media-file',
      confidence: 0.95,
      details: { mediaUrl: u.toString() },
    };
  if (TEXT_EXT.has(ext)) return { kind: 'file', handler: 'text-file', confidence: 0.8 };
  if (FILE_EXT.has(ext)) return { kind: 'file', handler: 'file', confidence: 0.9 };
  void hints;
  return undefined;
};

const APP_HOST_SUFFIXES = [
  '.vercel.app',
  '.netlify.app',
  '.pages.dev',
  '.herokuapp.com',
  '.fly.dev',
  '.web.app',
  '.firebaseapp.com',
  '.github.io',
  '.onrender.com',
  '.streamlit.app',
  '.hf.space',
];
const APP_HOSTS = [
  'codepen.io',
  'jsfiddle.net',
  'observablehq.com',
  'replit.com',
  'stackblitz.com',
  'codesandbox.io',
  'glitch.me',
  'figma.com',
  'play.rust-lang.org',
  'godbolt.org',
];
const BLOG_HOSTS = [
  'medium.com',
  'substack.com',
  'dev.to',
  'hashnode.dev',
  'wordpress.com',
  'blogspot.com',
  'ghost.io',
  'mirror.xyz',
  'lesswrong.com',
  'nytimes.com',
  'theguardian.com',
  'bbc.com',
  'bbc.co.uk',
  'arstechnica.com',
  'wired.com',
  'theverge.com',
  'reuters.com',
  'bloomberg.com',
  'ft.com',
  'economist.com',
  'washingtonpost.com',
  'techcrunch.com',
  'theatlantic.com',
  'newyorker.com',
];

function matchesAny(host: string, list: string[]): boolean {
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

const docs: Handler = (u, host) => {
  if (
    host.startsWith('docs.') ||
    host.endsWith('.readthedocs.io') ||
    host === 'developer.mozilla.org' ||
    host === 'docs.rs' ||
    host === 'pkg.go.dev' ||
    host === 'man7.org' ||
    /^\/(docs?|documentation|reference|api|manual|guide)\//.test(u.pathname)
  ) {
    return { kind: 'article', handler: 'docs', confidence: 0.6 };
  }
  return undefined;
};

function genericArticle(u: URL, host: string, hints: TitleHints): Match {
  const path = u.pathname;
  const seg = lastPathSegment(u);
  const isRoot = path === '/' || path === '';
  if (matchesAny(host, APP_HOSTS) || (matchesAny(host, APP_HOST_SUFFIXES) && isRoot)) {
    return { kind: 'app', handler: 'app-host', confidence: 0.65 };
  }
  let confidence = 0.7;
  if (isRoot) confidence = 0.45;
  if (matchesAny(host, BLOG_HOSTS)) confidence = Math.max(confidence, 0.85);
  if (/\/(19|20)\d{2}\/\d{1,2}(\/|$)/.test(path) || /\/(19|20)\d{2}-\d{2}-\d{2}/.test(path))
    confidence = Math.max(confidence, 0.88);
  if (/\.(html?|php|aspx?)$/i.test(seg) && !isRoot) confidence = Math.max(confidence, 0.8);
  if ((seg.match(/-/g) ?? []).length >= 3) confidence = Math.max(confidence, 0.82);
  if (
    /\/(blog|posts?|articles?|news|essays?|notes?|story|stories|p|writing|journal|archive)\//i.test(
      path,
    )
  ) {
    confidence = Math.max(confidence, 0.85);
  }
  if (
    /^\/(download|downloads|pricing|login|signup|signin|app|dashboard|demo|playground|try)\/?$/i.test(
      path,
    )
  )
    confidence = 0.3;
  if (hints.prefix === 'show' && confidence < 0.85) {
    return { kind: 'app', handler: 'show-hn', confidence: 0.55 };
  }
  return { kind: 'article', handler: 'generic', confidence };
}

// Order matters: specific handlers first, extension rules, then the generic guess.
const HANDLERS: Handler[] = [
  hnItem,
  youtube,
  vimeo,
  videoSites,
  audioSites,
  twitter,
  social,
  github,
  otherForges,
  arxiv,
  paperSites,
  wikipedia,
  imageHosts,
  byExtension,
  docs,
];

/** Title tags only matter when the URL itself is ambiguous (generic article guess). */
function applyTitleHints(match: Match, hints: TitleHints): Match {
  if (match.handler !== 'generic' && match.handler !== 'docs' && match.handler !== 'show-hn')
    return match;
  const tags = new Set(hints.tags);
  const hint = (kind: ArticleKind): Match => ({ kind, handler: 'title-hint', confidence: 0.65 });
  if (tags.has('pdf')) return hint('pdf');
  if (tags.has('video') || tags.has('youtube') || tags.has('vimeo')) return hint('video');
  if (tags.has('audio') || tags.has('podcast')) return hint('audio');
  return match;
}

export function resolveLink(url: string, title?: string): ResolvedLink {
  const hints = parseTitleHints(title);
  // Ask/Tell HN and other text posts have no external URL.
  if (!url.trim()) return { url, kind: 'text-post', handler: 'no-url', confidence: 0.9 };
  const u = parseUrl(url.trim());
  if (!u) return { url, kind: 'unknown', handler: 'invalid', confidence: 1 };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    // javascript:, data:, file:, mailto: ... never navigable from the reader.
    return { url, kind: 'unknown', handler: 'unsupported-scheme', confidence: 1 };
  }
  const host = bareHost(u.hostname);
  let match: Match | undefined;
  for (const h of HANDLERS) {
    match = h(u, host, hints);
    if (match) break;
  }
  match = applyTitleHints(match ?? genericArticle(u, host, hints), hints);
  const out: ResolvedLink = {
    url,
    kind: match.kind,
    handler: match.handler,
    confidence: match.confidence,
  };
  if (match.details) out.details = match.details;
  return out;
}

/** Alias for `resolveLink`. */
export const classifyUrl = resolveLink;
