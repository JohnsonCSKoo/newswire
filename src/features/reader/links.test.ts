import { describe, expect, it } from 'vitest';
import { classifyUrl, parseTitleHints, resolveLink } from './links';

describe('links / resolveLink', () => {
  it('classifies YouTube videos, shorts, timestamps, and playlists', () => {
    const watch = resolveLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s');
    expect(watch.kind).toBe('video');
    expect(watch.handler).toBe('youtube');
    expect(watch.confidence).toBeGreaterThan(0.9);
    expect(watch.details?.videoId).toBe('dQw4w9WgXcQ');
    expect(watch.details?.embedUrl).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90',
    );
    expect(watch.details?.clickToLoad).toBe('true');

    const shortUrl = resolveLink('https://youtu.be/dQw4w9WgXcQ?t=45');
    expect(shortUrl.kind).toBe('video');
    expect(shortUrl.details?.embedUrl).toContain('?start=45');

    const shorts = resolveLink('https://youtube.com/shorts/dQw4w9WgXcQ');
    expect(shorts.kind).toBe('video');
    expect(shorts.details?.videoId).toBe('dQw4w9WgXcQ');

    const playlist = resolveLink('https://www.youtube.com/playlist?list=PL12345_abc');
    expect(playlist.kind).toBe('video');
    expect(playlist.details?.playlistId).toBe('PL12345_abc');
    expect(playlist.details?.embedUrl).toContain('videoseries?list=PL12345_abc');
  });

  it('classifies Vimeo videos', () => {
    const res = resolveLink('https://vimeo.com/123456789');
    expect(res.kind).toBe('video');
    expect(res.handler).toBe('vimeo');
    expect(res.details?.embedUrl).toBe('https://player.vimeo.com/video/123456789?dnt=1');
  });

  it('classifies PDF links and preserves user fragments', () => {
    const pdf = resolveLink('https://example.org/papers/raft.pdf');
    expect(pdf.kind).toBe('pdf');
    expect(pdf.handler).toBe('pdf');
    expect(pdf.details?.embedUrl).toBe('https://example.org/papers/raft.pdf#view=FitH');

    const withHash = resolveLink('https://example.org/papers/raft.pdf#page=4');
    expect(withHash.details?.embedUrl).toBe('https://example.org/papers/raft.pdf#page=4');
  });

  it('classifies arXiv papers in abs, pdf, and html forms', () => {
    const abs = resolveLink('https://arxiv.org/abs/2303.08774v2');
    expect(abs.kind).toBe('paper');
    expect(abs.handler).toBe('arxiv');
    expect(abs.details?.arxivId).toBe('2303.08774v2');
    expect(abs.details?.pdfUrl).toBe('https://arxiv.org/pdf/2303.08774v2');
    expect(abs.details?.htmlUrl).toBe('https://arxiv.org/html/2303.08774v2');
    expect(abs.details?.form).toBe('abs');

    const pdf = resolveLink('https://arxiv.org/pdf/1706.03762.pdf');
    expect(pdf.kind).toBe('paper');
    expect(pdf.handler).toBe('arxiv');
    expect(pdf.details?.arxivId).toBe('1706.03762');
    expect(pdf.details?.form).toBe('pdf');
  });

  it('classifies GitHub repos, issues, PRs, gists, and raw files', () => {
    const repo = resolveLink('https://github.com/rust-lang/rust');
    expect(repo.kind).toBe('repo');
    expect(repo.handler).toBe('github');
    expect(repo.details?.owner).toBe('rust-lang');
    expect(repo.details?.repo).toBe('rust');
    expect(repo.details?.subtype).toBe('repo');
    expect(repo.details?.readmeApiUrl).toBe('https://api.github.com/repos/rust-lang/rust/readme');

    const issue = resolveLink('https://github.com/rust-lang/rust/issues/42');
    expect(issue.details?.subtype).toBe('issue');
    expect(issue.details?.number).toBe('42');
    expect(issue.details?.issueApiUrl).toBe(
      'https://api.github.com/repos/rust-lang/rust/issues/42',
    );
    expect(issue.details?.readmeApiUrl).toBeUndefined();

    const gist = resolveLink('https://gist.github.com/user/abcdef0123456789');
    expect(gist.kind).toBe('repo');
    expect(gist.handler).toBe('github-gist');
    expect(gist.details?.gistId).toBe('abcdef0123456789');

    const raw = resolveLink('https://raw.githubusercontent.com/org/repo/main/README.md');
    expect(raw.kind).toBe('file');
    expect(raw.handler).toBe('github-raw');
  });

  it('classifies Twitter/X statuses, images, and audio', () => {
    const tweet = resolveLink('https://x.com/paulg/status/1234567890123456');
    expect(tweet.kind).toBe('social');
    expect(tweet.handler).toBe('twitter');
    expect(tweet.details?.user).toBe('paulg');
    expect(tweet.details?.statusId).toBe('1234567890123456');

    const img = resolveLink('https://example.com/diagrams/architecture.png');
    expect(img.kind).toBe('image');
    expect(img.handler).toBe('image');

    const imgHost = resolveLink('https://i.imgur.com/abc123');
    expect(imgHost.kind).toBe('image');

    const audio = resolveLink('https://example.com/episode-1.mp3');
    expect(audio.kind).toBe('audio');
    expect(audio.handler).toBe('media-file');
  });

  it('classifies normal articles, title hints, text posts, and invalid URLs', () => {
    const article = classifyUrl('https://paulgraham.com/2024/05/some-long-essay-slug.html');
    expect(article.kind).toBe('article');
    expect(article.handler).toBe('generic');
    expect(article.confidence).toBeGreaterThanOrEqual(0.8);

    const hinted = resolveLink('https://example.com/view/12345', 'Whitepaper on CRDTs [pdf]');
    expect(hinted.kind).toBe('pdf');
    expect(hinted.handler).toBe('title-hint');

    const showHn = resolveLink('https://mytool.example.com/', 'Show HN: My Tool');
    expect(showHn.kind).toBe('app');
    expect(showHn.handler).toBe('show-hn');

    expect(resolveLink('').kind).toBe('text-post');
    expect(resolveLink('javascript:alert(1)').handler).toBe('unsupported-scheme');
    expect(resolveLink('not a url').handler).toBe('invalid');
  });

  it('parses HN title prefixes and trailing bracket tags', () => {
    expect(parseTitleHints('Show HN: Foo (2024) [pdf]')).toEqual({
      prefix: 'show',
      tags: ['2024', 'pdf'],
    });
    expect(parseTitleHints('(Not) a trailing tag')).toEqual({ tags: [] });
  });
});
