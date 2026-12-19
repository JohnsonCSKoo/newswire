import type { Comment, ItemId } from '@core/types';
import {
  buildChunkMapPrompts,
  buildChunkReducePrompts,
  buildThreadPrompts,
  parseSummaryResponse,
  stripHtmlToText,
  type ParsedSummaryOutput,
  type ParsedSummaryPoint,
  type PromptOptions,
} from './prompts';
import type { ProviderContext, SummaryProvider } from './providers/types';

export const DEFAULT_MAX_TOKENS_PER_CHUNK = 3_500;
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

/** Fast, conservative token estimator (~4 chars/token). */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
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
 * Plan top-level subtree chunks that each fit within `maxTokensPerChunk`.
 */
export function planThreadChunks(
  comments: readonly Comment[],
  opts?: ThreadChunkOptions,
): ThreadChunkPlan {
  const maxTokens = Math.max(200, opts?.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK);
  const maxComments = Math.max(1, opts?.maxComments ?? DEFAULT_MAX_COMMENTS_IN_PROMPT);
  const includeAuthorNames = opts?.includeAuthorNames ?? false;
  const maxCommentChars = opts?.maxCommentChars ?? DEFAULT_MAX_COMMENT_CHARS;

  const subtrees = groupTopLevelSubtrees(comments);
  const totalNonEmpty = subtrees.reduce((sum, s) => sum + s.length, 0);

  const validCommentIds = new Set<ItemId>();
  const chunks: ThreadChunk[] = [];
  let currentItems: FormattedComment[] = [];
  let currentTokens = 0;
  let includedComments = 0;
  let truncated = false;

  const flush = () => {
    if (currentItems.length === 0) return;
    chunks.push(finalizeChunk(chunks.length, currentItems));
    currentItems = [];
    currentTokens = 0;
  };

  for (const subtree of subtrees) {
    if (includedComments >= maxComments) {
      truncated = true;
      break;
    }

    const formattedSubtree: FormattedComment[] = [];
    let subtreeTokens = 0;

    for (const c of subtree) {
      if (includedComments + formattedSubtree.length >= maxComments) {
        truncated = true;
        break;
      }
      const line = formatCommentLine(c, { includeAuthorNames, maxCommentChars });
      if (!line) continue;
      const tokens = estimateTokens(line) + 1;
      formattedSubtree.push({ comment: c, line, tokens });
      subtreeTokens += tokens;
    }

    if (formattedSubtree.length === 0) continue;

    // Fits in the current chunk?
    if (currentItems.length > 0 && currentTokens + subtreeTokens <= maxTokens) {
      currentItems.push(...formattedSubtree);
      currentTokens += subtreeTokens;
    } else if (subtreeTokens <= maxTokens) {
      // Flush current chunk and start a new one with this whole subtree.
      flush();
      currentItems = [...formattedSubtree];
      currentTokens = subtreeTokens;
    } else {
      // Single subtree exceeds maxTokens: flush current and split comment-by-comment.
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
    includedComments += formattedSubtree.length;
  }

  flush();

  return {
    chunks,
    validCommentIds,
    includedComments,
    totalComments: totalNonEmpty,
    truncated,
  };
}

export interface MapReduceSummaryResult {
  output: ParsedSummaryOutput;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

/**
 * Execute single-pass (1 chunk) or top-level subtree map-reduce (>1 chunks) thread summarization.
 */
export async function runMapReduceThreadSummary(params: {
  storyTitle: string;
  plan: ThreadChunkPlan;
  provider: SummaryProvider;
  providerCtx: ProviderContext;
  model: string;
  promptOpts: PromptOptions;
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
    };
  }

  if (plan.chunks.length === 1) {
    const chunk = plan.chunks[0]!;
    const prompts = buildThreadPrompts(storyTitle, chunk.text, promptOpts);
    const res = await provider.generate(
      {
        systemPrompt: prompts.systemPrompt,
        userPrompt: prompts.userPrompt,
        model,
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
      tokensIn: hasTokensIn ? totalTokensIn : undefined,
      tokensOut: hasTokensOut ? totalTokensOut : undefined,
    };
  }

  // Map phase: summarize each chunk and validate citations against that chunk's comment IDs.
  const mappedPoints: ParsedSummaryPoint[] = [];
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
    const res = await provider.generate(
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
    resolvedModel = res.model;
    trackUsage(res);

    const parsed = parseSummaryResponse(res.text, {
      validCommentIds: chunk.commentIds,
      allowPlainTextFallback,
    });
    mappedPoints.push(...parsed.points);
  }

  // Reduce phase: merge mapped points into the final summary and verify citations against the full thread.
  onProgress?.('Combining section summaries…');
  const reducePrompts = buildChunkReducePrompts(storyTitle, mappedPoints, promptOpts);
  const reduceRes = await provider.generate(
    {
      systemPrompt: reducePrompts.systemPrompt,
      userPrompt: reducePrompts.userPrompt,
      model,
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
    validCommentIds: plan.validCommentIds,
    allowPlainTextFallback,
  });

  return {
    output: finalOutput,
    model: resolvedModel,
    tokensIn: hasTokensIn ? totalTokensIn : undefined,
    tokensOut: hasTokensOut ? totalTokensOut : undefined,
  };
}
