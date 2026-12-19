// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { EXTRACTOR_VERSION, extractArticle, sha256Hex } from './extract';

const LONG_ARTICLE_HTML = `<!doctype html>
<html lang="en" dir="ltr">
  <head>
    <title>Understanding Distributed Consensus</title>
    <meta name="author" content="Jane Doe" />
    <meta property="og:site_name" content="Systems Notes" />
    <meta property="og:image" content="/images/consensus.png" />
  </head>
  <body>
    <header><nav><a href="/">Home</a><a href="/about">About</a></nav></header>
    <main>
      <article>
        <h1>Understanding Distributed Consensus</h1>
        <p>Distributed consensus algorithms allow a group of independent machines to agree on a shared sequence of state transitions even when individual nodes crash or network packets are delayed, duplicated, or dropped along the way.</p>
        <p>In practice, systems such as Raft and Paxos divide time into numbered terms or ballots. A single leader coordinates log replication, appending client commands and waiting for a majority quorum before committing each entry to the replicated state machine.</p>
        <h2>Safety and Liveness</h2>
        <p>Safety guarantees that no two non-faulty nodes ever decide on conflicting values for the same log index. Liveness ensures that the cluster continues making progress whenever a majority of servers can communicate reliably within bounded timeouts.</p>
        <pre><code>if (term &gt; currentTerm) { currentTerm = term; votedFor = null; }</code></pre>
        <blockquote>Consensus is not magic; it is disciplined bookkeeping under partial failure.</blockquote>
        <p>For further details, see the <a href="/papers/raft">Raft specification</a> and the <a href="https://example.org/notes">annotated notes</a>.</p>
      </article>
    </main>
  </body>
</html>`;

describe('extract / extractArticle', () => {
  it('extracts a canonical ArticleDoc via Readability', async () => {
    const doc = await extractArticle(
      LONG_ARTICLE_HTML,
      'https://systems.example.com/posts/consensus',
      { fetchedAt: 1_700_000_000_000 },
    );

    expect(doc.schema).toBe(1);
    expect(doc.title).toBe('Understanding Distributed Consensus');
    expect(doc.byline).toBe('Jane Doe');
    expect(doc.siteName).toBe('Systems Notes');
    expect(doc.lang).toBe('en');
    expect(doc.dir).toBe('ltr');
    expect(doc.leadImage).toBe('https://systems.example.com/images/consensus.png');
    expect(doc.extractor.method).toBe('readability');
    expect(doc.extractor.version).toBe(EXTRACTOR_VERSION);
    expect(doc.extraction).toBe('ok');
    expect(doc.wordCount).toBeGreaterThan(80);
    expect(doc.readingMinutes).toBeGreaterThanOrEqual(1);
    expect(doc.blocks.some((b) => b.type === 'h')).toBe(true);
    expect(doc.blocks.some((b) => b.type === 'p')).toBe(true);
    expect(doc.blocks.some((b) => b.type === 'code')).toBe(true);
    expect(doc.blocks.some((b) => b.type === 'quote')).toBe(true);
    expect(doc.html).toContain('https://systems.example.com/papers/raft');
    expect(doc.html).toContain('rel="noopener noreferrer nofollow"');
    expect(doc.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.fetchedAt).toBe(1_700_000_000_000);
  });

  it('supports Defuddle extraction / fallback', async () => {
    const doc = await extractArticle(
      LONG_ARTICLE_HTML,
      'https://systems.example.com/posts/consensus',
      { preferMethod: 'defuddle', fetchedAt: 5000 },
    );

    expect(doc.extractor.method).toBe('defuddle');
    expect(doc.wordCount).toBeGreaterThan(80);
    expect(doc.extraction).toBe('ok');
    expect(doc.text).toContain('Distributed consensus algorithms');
  });

  it('sanitizes XSS vectors via DOMPurify (script, onerror, javascript: links, iframe)', async () => {
    const malicious = `<!doctype html><html><head><title>XSS Test</title></head><body>
      <article>
        <h1>Security Test Article</h1>
        <p>This is a legitimate paragraph with enough words to ensure extraction succeeds cleanly and reliably without falling back to empty content. We add a second sentence so the reader heuristic treats this as real prose.</p>
        <p>Another paragraph discussing security sanitization in browser extensions, ensuring that untrusted HTML from arbitrary third-party web pages can never execute scripts or trigger inline event handlers inside the reader view.</p>
        <script>window.__pwned = true;</script>
        <img src="https://example.com/pic.jpg" onerror="alert(1)" onclick="alert(2)" />
        <p><a href="javascript:alert(3)">Evil link</a> and <a href="https://safe.example.com/ok">Safe link</a></p>
        <iframe src="https://evil.example.com/frame"></iframe>
      </article>
    </body></html>`;

    const doc = await extractArticle(malicious, 'https://example.com/xss');
    expect(doc.html).not.toContain('<script');
    expect(doc.html).not.toContain('onerror');
    expect(doc.html).not.toContain('onclick');
    expect(doc.html).not.toContain('javascript:');
    expect(doc.html).not.toContain('<iframe');
    expect(doc.html).toContain('https://safe.example.com/ok');
    expect(doc.html).toContain('rel="noopener noreferrer nofollow"');
  });

  it('flags paywall, js-rendered shells, and archive snapshots', async () => {
    const paywallHtml = `<!doctype html><html><head><title>Paid Post</title></head><body>
      <article class="paywall-container">
        <h1>Exclusive Investigation</h1>
        <p>Subscribe to continue reading this article. Already a subscriber? Sign in.</p>
      </article>
    </body></html>`;
    const paywallDoc = await extractArticle(paywallHtml, 'https://paper.example.com/exclusive');
    expect(paywallDoc.quality.flags).toContain('paywall');
    expect(paywallDoc.extraction).toBe('thin');

    const jsShellHtml = `<!doctype html><html><head><title>SPA</title></head><body>
      <div id="root"></div>
      <noscript>You need to enable JavaScript to run this app.</noscript>
      <script src="/bundle.js"></script>
    </body></html>`;
    const jsDoc = await extractArticle(jsShellHtml, 'https://spa.example.com/app');
    expect(jsDoc.quality.flags).toContain('js-rendered');
    expect(jsDoc.extraction).toBe('thin');

    const archived = await extractArticle(
      LONG_ARTICLE_HTML,
      'https://systems.example.com/posts/consensus',
      { source: 'archive' },
    );
    expect(archived.source).toBe('archive');
    expect(archived.quality.flags).toContain('archived');
  });

  it('produces deterministic contentHash values', async () => {
    const a = await extractArticle(
      LONG_ARTICLE_HTML,
      'https://systems.example.com/posts/consensus',
    );
    const b = await extractArticle(
      LONG_ARTICLE_HTML,
      'https://systems.example.com/posts/consensus',
    );
    expect(a.contentHash).toBe(b.contentHash);
    expect(a.contentHash).toBe(sha256Hex(a.text));
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
