# features/reader

**Purpose.** The article pipeline: link resolver and handlers (PDF, video, repo, social, paper, image), preflight (headers, embeddability), fetch, extraction (Readability then Defuddle fallback), DOMPurify sanitiser, `ArticleDoc` production, article-vs-app classifier, and the header-relaxation rules for live frames (DNR).

**Public API intent.** `createArticlePipeline(services): ArticlePipeline` (see `core/services.ts`), `resolveLink(url, title)`, `extractArticle(html, url)`, `buildFrameUnlockRule(host)`. Extraction needs a DOM, so it runs in the offscreen document or an extension page, never in the HN page. Results are sanitised before they cross a message boundary. The HN CSP relaxation is in `public/rules/hn-csp.json` (see `docs/SPIKE-hn-csp.md`).
