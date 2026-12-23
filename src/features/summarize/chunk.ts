import type { ArticleDoc, Comment, ItemId } from '@core/types';
import {
  buildArticleChunkMapPrompts,
  buildArticleChunkReducePrompts,
  buildChunkMapPrompts,
  buildChunkReducePrompts,
  buildThreadPrompts,
  parseSummaryResponse,
  stripHtmlToText,
  type ParsedSummaryOutput,
  type ParsedSummaryPoint,
  type PromptOptions,
} from './prompts';
import { SummarizeError, type ProviderContext, type SummaryProvider } from './providers/types';

export const DEFAULT_MAX_TOKENS_PER_CHUNK = 3_500;
export const CLOUD_MAX_TOKENS_PER_CHUNK = 30_000;
export const OPENROUTER_MAX_TOKENS_PER_CHUNK = 12_000;
export const QUICK_THREAD_MAX_TOKENS = 5_000;
export const QUICK_MAX_COMMENT_CHARS = 500;
export const LOCAL_ARTICLE_SINGLE_CALL_MAX_TOKENS = 5_000;
export const MAX_ARTICLE_PARTS = 12;
export const DEFAULT_MAX_COMMENTS_IN_PROMPT = 200;
export const DEFAULT_MAX_COMMENT_CHARS = 1_200;

export interface FormattedComment {
  comment: Comment;
  line: string;
  tokens: number;
}

export interface ThreadChunk {
  index: number;
  comments: Comment[];
  text: string;
  estimatedTokens: number;
  commentIds: Set<ItemId>;
}

export interface ThreadChunkOptions {
  maxTokensPerChunk?: number;
  maxTotalTokens?: number;
  maxComments?: number;
  includeAuthorNames?: boolean;
  maxCommentChars?: number;
}

export interface ThreadChunkPlan {
  chunks: ThreadChunk[];
  validCommentIds: Set<ItemId>;
  includedComments: number;
  totalComments: number;
  truncated: boolean;
}

function isCjkCode(code: number): boolean {
  return (
    (code >= 0x3000 && code <= 0x303f) || // CJK symbols & punctuation
    (code >= 0x3040 && code <= 0x30ff) || // Hiragana & Katakana
    (code >= 0x3400 && code <= 0x4dbf) || // CJK Unified Extension A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK Unified Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
    (code >= 0xff00 && code <= 0xffef) // Fullwidth forms
  );
}

/**
 * Conservative token estimator:
 * - ASCII: ~4 chars/token (0.25)
 * - CJK / Kana / Hangul / fullwidth: ~1 token/char
 * - Other non-ASCII (Cyrillic, Greek, Arabic, accented, etc.): ~2 chars/token (0.5)
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      total += 0.25;
    } else if (isCjkCode(code)) {
      total += 1;
    } else {
      total += 0.5;
    }
  }
  return Math.ceil(total);
}

/**
 * Extract a comment and all of its descendants from a flat DFS thread.
 */
export function extractSubtree(comments: readonly Comment[], rootId: ItemId): Comment[] {
  const rootIndex = comments.findIndex((c) => c.id === rootId);
  if (rootIndex === -1) return [];

  const root = comments[rootIndex]!;
  const result: Comment[] = [root];
  const includedIds = new Set<ItemId>([root.id]);

  for (let i = rootIndex + 1; i < comments.length; i++) {
    const c = comments[i]!;
    if (c.depth <= root.depth && !includedIds.has(c.parent)) {
      break;
    }
    if (includedIds.has(c.parent) || c.depth > root.depth) {
      result.push(c);
      includedIds.add(c.id);
    }
  }

  return result;
}

/**
 * Format one comment into a compact prompt line prefixed with `[commentId]`.
 */
export function formatCommentLine(
  comment: Comment,
  opts?: { includeAuthorNames?: boolean; maxCommentChars?: number },
): string {
  const plain = stripHtmlToText(comment.html);
  if (!plain) return '';
  const maxChars = opts?.maxCommentChars ?? DEFAULT_MAX_COMMENT_CHARS;
  const body = plain.length > maxChars ? `${plain.slice(0, maxChars - 1)}…` : plain;
  const indent = comment.depth > 0 ? `d${comment.depth}` : 'root';
  const author =
    opts?.includeAuthorNames && comment.by
      ? ` ${comment.by}${comment.op ? ' (OP)' : ''}`
      : comment.op
        ? ' (OP)'
        : '';
  return `[${comment.id}] (${indent}${author}): ${body}`;
}

/**
 * Group flat DFS comments into top-level subtrees (filtering out empty/deleted/dead comments).
 */
export function groupTopLevelSubtrees(comments: readonly Comment[]): Comment[][] {
  if (comments.length === 0) return [];
  let minDepth = Infinity;
  for (const c of comments) {
    if (c.depth < minDepth) minDepth = c.depth;
  }

  const subtrees: Comment[][] = [];
  let current: Comment[] = [];

  for (const c of comments) {
    if (c.depth === minDepth && current.length > 0) {
      subtrees.push(current);
      current = [];
    }
    if (!c.deleted && !c.dead && stripHtmlToText(c.html).length > 0) {
      current.push(c);
    }
  }

  if (current.length > 0) {
    subtrees.push(current);
  }

  return subtrees;
}

function finalizeChunk(index: number, items: readonly FormattedComment[]): ThreadChunk {
  const comments = items.map((i) => i.comment);
  const text = items.map((i) => i.line).join('\n');
  const commentIds = new Set<ItemId>(comments.map((c) => c.id));
  return {
    index,
    comments,
    text,
    estimatedTokens: estimateTokens(text),
    commentIds,
  };
}

/**
 * Plan thread chunks using breadth-first selection across top-level discussions,
 * then restoring page order so replies stay under their parents.
 */
export function planThreadChunks(
  comments: readonly Comment[],
  opts?: ThreadChunkOptions,
): ThreadChunkPlan {
  const maxTokens = Math.max(200, opts?.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK);
  const maxTotalTokens =
    opts?.maxTotalTokens !== undefined ? Math.max(200, opts.maxTotalTokens) : undefined;
  const maxComments = Math.max(1, opts?.maxComments ?? DEFAULT_MAX_COMMENTS_IN_PROMPT);
  const includeAuthorNames = opts?.includeAuthorNames ?? false;
  const maxCommentChars = opts?.maxCommentChars ?? DEFAULT_MAX_COMMENT_CHARS;

  const subtrees = groupTopLevelSubtrees(comments);
  const formattedSubtrees: Array<
    Array<{ item: FormattedComment; subtreeIdx: number; pageIdx: number }>
  > = [];
  let pageIdx = 0;
  let totalNonEmpty = 0;

  for (let sIdx = 0; sIdx < subtrees.length; sIdx++) {
    const list: Array<{ item: FormattedComment; subtreeIdx: number; pageIdx: number }> = [];
    for (const c of subtrees[sIdx]!) {
      const line = formatCommentLine(c, { includeAuthorNames, maxCommentChars });
      if (!line) continue;
      const tokens = estimateTokens(line) + 1;
      list.push({ item: { comment: c, line, tokens }, subtreeIdx: sIdx, pageIdx });
      pageIdx += 1;
      totalNonEmpty += 1;
    }
    if (list.length > 0) {
      formattedSubtrees.push(list);
    }
  }

  // Breadth-first round-robin across top-level discussions in page order.
  const picked: Array<{ item: FormattedComment; subtreeIdx: number; pageIdx: number }> = [];
  let totalTokens = 0;
  let depthIdx = 0;
  let budgetFull = false;

  while (!budgetFull) {
    let addedInRound = false;
    for (const list of formattedSubtrees) {
      if (depthIdx >= list.length) continue;
      if (picked.length >= maxComments) {
        budgetFull = true;
        break;
      }
      const entry = list[depthIdx]!;
      if (
        maxTotalTokens !== undefined &&
        picked.length > 0 &&
        totalTokens + entry.item.tokens > maxTotalTokens
      ) {
        budgetFull = true;
        break;
      }
      picked.push(entry);
      totalTokens += entry.item.tokens;
      addedInRound = true;
    }
    if (!addedInRound) break;
    depthIdx += 1;
  }

  // Restore original page order so replies stay under their parents.
  picked.sort((a, b) => a.pageIdx - b.pageIdx);

  // Regroup back by subtree in restored page order for chunk packing.
  const selectedBySubtree: FormattedComment[][] = [];
  let lastSubtreeIdx = -1;
  for (const entry of picked) {
    if (entry.subtreeIdx !== lastSubtreeIdx) {
      selectedBySubtree.push([]);
      lastSubtreeIdx = entry.subtreeIdx;
    }
    selectedBySubtree[selectedBySubtree.length - 1]!.push(entry.item);
  }

  const validCommentIds = new Set<ItemId>();
  const chunks: ThreadChunk[] = [];
  let currentItems: FormattedComment[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (currentItems.length === 0) return;
    chunks.push(finalizeChunk(chunks.length, currentItems));
    currentItems = [];
    currentTokens = 0;
  };

  for (const formattedSubtree of selectedBySubtree) {
    const subtreeTokens = formattedSubtree.reduce((sum, item) => sum + item.tokens, 0);

    if (currentItems.length > 0 && currentTokens + subtreeTokens <= maxTokens) {
      currentItems.push(...formattedSubtree);
      currentTokens += subtreeTokens;
    } else if (subtreeTokens <= maxTokens) {
      flush();
      currentItems = [...formattedSubtree];
      currentTokens = subtreeTokens;
    } else {
      flush();
      for (const item of formattedSubtree) {
        if (currentItems.length > 0 && currentTokens + item.tokens > maxTokens) {
          flush();
        }
        currentItems.push(item);
        currentTokens += item.tokens;
      }
    }

    for (const item of formattedSubtree) {
      validCommentIds.add(item.comment.id);
    }
  }

  flush();

  const includedComments = picked.length;
  return {
    chunks,
    validCommentIds,
    includedComments,
    totalComments: totalNonEmpty,
    truncated: includedComments < totalNonEmpty,
  };
}

function isNonRetryableMapError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err && typeof err === 'object' && 'name' in err && err.name === 'AbortError') {
    return true;
  }
  if (err instanceof SummarizeError) {
    if (
      err.code === 'missing-permission' ||
      err.code === 'missing-api-key' ||
      err.code === 'disabled' ||
      err.code === 'provider-unavailable' ||
      err.code === 'network'
    ) {
      return true;
    }
    if (err.status === 401 || err.status === 403) {
      return true;
    }
  }
  return false;
}

async function runWithSingleRetry<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isNonRetryableMapError(err, signal)) throw err;
    return fn();
  }
}

export interface MapReduceSummaryResult {
  output: ParsedSummaryOutput;
  model: string;
  includedComments: number;
  tokensIn?: number;
  tokensOut?: number;
  /** Set when one call held all the text, so chat can continue from it. */
  exchange?: PromptExchange;
}

/** A prompt as it was sent, and the raw reply. */
export interface PromptExchange {
  systemPrompt: string;
  userPrompt: string;
  reply: string;
}

/**
 * Execute single-pass (1 chunk) or top-level subtree map-reduce (>1 chunks) thread summarization.
 * In map-reduce mode, a bad part is retried once and skipped if it still fails; fatal errors
 * (abort, permission, key, connection) are never swallowed.
 */
export async function runMapReduceThreadSummary(params: {
  storyTitle: string;
  storyText?: string;
  plan: ThreadChunkPlan;
  provider: SummaryProvider;
  providerCtx: ProviderContext;
  model: string;
  promptOpts: PromptOptions;
  keepPrompt?: boolean;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}): Promise<MapReduceSummaryResult> {
  const { storyTitle, plan, provider, providerCtx, model, promptOpts, signal, onProgress } = params;
  const allowPlainTextFallback = provider.id === 'chrome-builtin';

  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let hasTokensIn = false;
  let hasTokensOut = false;

  const trackUsage = (res: { tokensIn?: number; tokensOut?: number }) => {
    if (typeof res.tokensIn === 'number') {
      totalTokensIn += res.tokensIn;
      hasTokensIn = true;
    }
    if (typeof res.tokensOut === 'number') {
      totalTokensOut += res.tokensOut;
      hasTokensOut = true;
    }
  };

  if (plan.chunks.length === 0) {
    return {
      output: { text: 'No comments available to summarize.', points: [] },
      model,
      includedComments: 0,
    };
  }

  if (plan.chunks.length === 1) {
    const chunk = plan.chunks[0]!;
    const prompts = buildThreadPrompts(
      { title: storyTitle, text: params.storyText },
      chunk.text,
      promptOpts,
    );
    const res = await provider.generate(
      {
        systemPrompt: prompts.systemPrompt,
        userPrompt: prompts.userPrompt,
        model,
        keepPrompt: params.keepPrompt,
        expectJson: !allowPlainTextFallback,
        length: promptOpts.length,
        signal,
        onProgress,
      },
      providerCtx,
    );
    trackUsage(res);
    const output = parseSummaryResponse(res.text, {
      validCommentIds: plan.validCommentIds,
      allowPlainTextFallback,
    });
    return {
      output,
      model: res.model,
      includedComments: chunk.comments.length,
      exchange: { ...prompts, reply: res.text },
      tokensIn: hasTokensIn ? totalTokensIn : undefined,
      tokensOut: hasTokensOut ? totalTokensOut : undefined,
    };
  }

  // Map phase: summarize each chunk, retry once on transient failure, skip if still bad.
  const mappedPoints: ParsedSummaryPoint[] = [];
  const validIdsFromSucceeded = new Set<ItemId>();
  let includedComments = 0;
  let succeededParts = 0;
  let lastError: unknown;
  let resolvedModel = model;

  for (const chunk of plan.chunks) {
    onProgress?.(`Summarizing section ${chunk.index + 1} of ${plan.chunks.length}…`);
    const mapPrompts = buildChunkMapPrompts(
      storyTitle,
      chunk.text,
      chunk.index,
      plan.chunks.length,
      promptOpts,
    );

    try {
      const { res, parsed } = await runWithSingleRetry(async () => {
        const gen = await provider.generate(
          {
            systemPrompt: mapPrompts.systemPrompt,
            userPrompt: mapPrompts.userPrompt,
            model,
            expectJson: !allowPlainTextFallback,
            length: 'short',
            signal,
          },
          providerCtx,
        );
        const out = parseSummaryResponse(gen.text, {
          validCommentIds: chunk.commentIds,
          allowPlainTextFallback,
        });
        return { res: gen, parsed: out };
      }, signal);

      resolvedModel = res.model;
      trackUsage(res);
      mappedPoints.push(...parsed.points);
      for (const id of chunk.commentIds) validIdsFromSucceeded.add(id);
      includedComments += chunk.comments.length;
      succeededParts += 1;
    } catch (err) {
      if (isNonRetryableMapError(err, signal)) throw err;
      lastError = err;
    }
  }

  if (succeededParts === 0) {
    throw lastError ?? new SummarizeError('provider-error', 'Every comment section failed.');
  }

  // Reduce phase: merge mapped points into the final summary and verify citations against succeeded chunks.
  onProgress?.('Combining section summaries…');
  const reducePrompts = buildChunkReducePrompts(storyTitle, mappedPoints, promptOpts);
  const reduceRes = await provider.generate(
    {
      systemPrompt: reducePrompts.systemPrompt,
      userPrompt: reducePrompts.userPrompt,
      model: resolvedModel,
      expectJson: !allowPlainTextFallback,
      length: promptOpts.length,
      signal,
      onProgress,
    },
    providerCtx,
  );
  resolvedModel = reduceRes.model;
  trackUsage(reduceRes);

  const finalOutput = parseSummaryResponse(reduceRes.text, {
    validCommentIds: validIdsFromSucceeded,
    allowPlainTextFallback,
  });

  return {
    output: finalOutput,
    model: resolvedModel,
    includedComments,
    tokensIn: hasTokensIn ? totalTokensIn : undefined,
    tokensOut: hasTokensOut ? totalTokensOut : undefined,
  };
}

export interface ArticleChunk {
  index: number;
  text: string;
  estimatedTokens: number;
}

export interface ArticleChunkPlan {
  chunks: ArticleChunk[];
  totalParts: number;
  includedParts: number;
  truncated: boolean;
}

/**
 * Split a long article by paragraphs into chunks up to `maxTokensPerChunk`, capped at `maxParts`.
 */
export function planArticleChunks(
  article: Pick<ArticleDoc, 'text' | 'blocks'>,
  opts?: { maxTokensPerChunk?: number; maxParts?: number },
): ArticleChunkPlan {
  const maxTokens = Math.max(200, opts?.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK);
  const maxParts = Math.max(1, opts?.maxParts ?? MAX_ARTICLE_PARTS);

  const rawBody = (article.text || article.blocks.map((b) => b.text).join('\n\n')).trim();
  if (!rawBody) {
    return { chunks: [], totalParts: 0, includedParts: 0, truncated: false };
  }

  const rawParagraphs = rawBody
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Break any single giant paragraph by single newlines or character slices.
  const units: string[] = [];
  for (const para of rawParagraphs) {
    if (estimateTokens(para) <= maxTokens) {
      units.push(para);
      continue;
    }
    const lines = para
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (estimateTokens(line) <= maxTokens) {
        units.push(line);
        continue;
      }
      // Hard split very long single lines conservatively.
      let start = 0;
      while (start < line.length) {
        let len = Math.min(line.length - start, Math.max(200, maxTokens * 2));
        while (len > 100 && estimateTokens(line.slice(start, start + len)) > maxTokens) {
          len = Math.floor(len * 0.75);
        }
        units.push(line.slice(start, start + len));
        start += len;
      }
    }
  }

  const allChunks: ArticleChunk[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (current.length === 0) return;
    const text = current.join('\n\n');
    allChunks.push({
      index: allChunks.length,
      text,
      estimatedTokens: estimateTokens(text),
    });
    current = [];
    currentTokens = 0;
  };

  for (const unit of units) {
    const unitTokens = estimateTokens(unit) + 1;
    if (current.length > 0 && currentTokens + unitTokens > maxTokens) {
      flush();
    }
    current.push(unit);
    currentTokens += unitTokens;
  }
  flush();

  const truncated = allChunks.length > maxParts;
  const chunks = truncated ? allChunks.slice(0, maxParts) : allChunks;
  return {
    chunks,
    totalParts: allChunks.length,
    includedParts: chunks.length,
    truncated,
  };
}

export interface ArticleMapReduceResult {
  output: ParsedSummaryOutput;
  model: string;
  includedParts: number;
  tokensIn?: number;
  tokensOut?: number;
}

/**
 * Summarize a multi-part article with the same retry-once / skip-bad-part machinery.
 */
export async function runMapReduceArticleSummary(params: {
  title?: string;
  plan: ArticleChunkPlan;
  provider: SummaryProvider;
  providerCtx: ProviderContext;
  model: string;
  promptOpts: PromptOptions;
  signal?: AbortSignal;
  onProgress?: (text: string) => void;
}): Promise<ArticleMapReduceResult> {
  const { title, plan, provider, providerCtx, model, promptOpts, signal, onProgress } = params;
  const allowPlainTextFallback = provider.id === 'chrome-builtin';

  let totalTokensIn = 0;
  let totalTokensOut = 0;
  let hasTokensIn = false;
  let hasTokensOut = false;

  const trackUsage = (res: { tokensIn?: number; tokensOut?: number }) => {
    if (typeof res.tokensIn === 'number') {
      totalTokensIn += res.tokensIn;
      hasTokensIn = true;
    }
    if (typeof res.tokensOut === 'number') {
      totalTokensOut += res.tokensOut;
      hasTokensOut = true;
    }
  };

  if (plan.chunks.length === 0) {
    return {
      output: { text: 'No article text available to summarize.', points: [] },
      model,
      includedParts: 0,
    };
  }

  const mappedPoints: ParsedSummaryPoint[] = [];
  let succeededParts = 0;
  let lastError: unknown;
  let resolvedModel = model;

  for (const chunk of plan.chunks) {
    onProgress?.(`Summarizing section ${chunk.index + 1} of ${plan.chunks.length}…`);
    const mapPrompts = buildArticleChunkMapPrompts(
      title,
      chunk.text,
      chunk.index,
      plan.chunks.length,
      promptOpts,
    );

    try {
      const { res, parsed } = await runWithSingleRetry(async () => {
        const gen = await provider.generate(
          {
            systemPrompt: mapPrompts.systemPrompt,
            userPrompt: mapPrompts.userPrompt,
            model,
            expectJson: !allowPlainTextFallback,
            length: 'short',
            signal,
          },
          providerCtx,
        );
        const out = parseSummaryResponse(gen.text, { allowPlainTextFallback });
        return { res: gen, parsed: out };
      }, signal);

      resolvedModel = res.model;
      trackUsage(res);
      mappedPoints.push(...parsed.points);
      succeededParts += 1;
    } catch (err) {
      if (isNonRetryableMapError(err, signal)) throw err;
      lastError = err;
    }
  }

  if (succeededParts === 0) {
    throw lastError ?? new SummarizeError('provider-error', 'Every article section failed.');
  }

  onProgress?.('Combining section summaries…');
  const reducePrompts = buildArticleChunkReducePrompts(title, mappedPoints, promptOpts);
  const reduceRes = await provider.generate(
    {
      systemPrompt: reducePrompts.systemPrompt,
      userPrompt: reducePrompts.userPrompt,
      model: resolvedModel,
      expectJson: !allowPlainTextFallback,
      length: promptOpts.length,
      signal,
      onProgress,
    },
    providerCtx,
  );
  resolvedModel = reduceRes.model;
  trackUsage(reduceRes);

  const finalOutput = parseSummaryResponse(reduceRes.text, { allowPlainTextFallback });
  return {
    output: finalOutput,
    model: resolvedModel,
    includedParts: succeededParts,
    tokensIn: hasTokensIn ? totalTokensIn : undefined,
    tokensOut: hasTokensOut ? totalTokensOut : undefined,
  };
}
