import type { Services } from '@core/adapters';
import type { JobHandler, SummarizeRequest, Summarizer, TextGenerator } from '@core/services';
import type {
  AiProviderId,
  AiSettings,
  ArticleDoc,
  Comment,
  ItemId,
  Settings,
  Summary,
  Thread,
} from '@core/types';
import {
  buildSummaryCacheKey,
  findCachedSummaryForTarget,
  getCachedSummaryByKey,
  hashSummaryContent,
  saveCachedSummary,
} from './cache';
import {
  CLOUD_MAX_TOKENS_PER_CHUNK,
  DEFAULT_MAX_COMMENTS_IN_PROMPT,
  DEFAULT_MAX_TOKENS_PER_CHUNK,
  LOCAL_ARTICLE_SINGLE_CALL_MAX_TOKENS,
  MAX_ARTICLE_PARTS,
  OPENROUTER_MAX_TOKENS_PER_CHUNK,
  QUICK_MAX_COMMENT_CHARS,
  QUICK_THREAD_MAX_TOKENS,
  estimateTokens,
  extractSubtree,
  planArticleChunks,
  planThreadChunks,
  runMapReduceArticleSummary,
  runMapReduceThreadSummary,
  type PromptExchange,
  type ThreadChunkOptions,
} from './chunk';
import { DEFAULT_OLLAMA_BASE_URL, hasProviderPermission } from './permissions';
import {
  PROMPT_VERSION,
  buildArticlePrompts,
  parseSummaryResponse,
  stripHtmlToText,
  type PromptOptions,
} from './prompts';
import {
  PROVIDER_ORDER,
  SummarizeError,
  createChromePromptProvider,
  createDefaultProviders,
  type ChromeAiGlobalLike,
  type ProviderContext,
  type SummaryProvider,
} from './providers';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'off',
  models: {},
  ollamaBaseUrl: DEFAULT_OLLAMA_BASE_URL,
  baseUrls: {},
  threadDetail: 'auto',
  showSavedSummaries: true,
  autoSummarize: 'on-demand',
  useArticleSummary: true,
  useThreadSummary: true,
  useCommentExplain: false,
  useTranslate: false,
  promptArticle: '',
  promptThread: '',
  promptExplain: '',
  summaryLength: 'medium',
  outputLanguage: '',
  includeAuthorNames: false,
  maxCommentsInPrompt: DEFAULT_MAX_COMMENTS_IN_PROMPT,
  cacheSummaries: true,
  useChat: true,
  chatProvider: 'same',
  chatModels: {},
  useTopics: false,
  topicsOff: [],
  customTopics: [],
  topicFilter: [],
};

export function isLocalSummaryProvider(providerId: AiProviderId): boolean {
  return (
    providerId === 'ollama' ||
    providerId === 'llamacpp' ||
    providerId === 'custom' ||
    providerId === 'chrome-builtin'
  );
}

export function getChunkBudgetForProvider(providerId: AiProviderId): number {
  if (providerId === 'anthropic' || providerId === 'openai' || providerId === 'google') {
    return CLOUD_MAX_TOKENS_PER_CHUNK;
  }
  if (providerId === 'openrouter') {
    return OPENROUTER_MAX_TOKENS_PER_CHUNK;
  }
  return DEFAULT_MAX_TOKENS_PER_CHUNK;
}

export function resolveThreadDetailMode(
  providerId: AiProviderId,
  threadDetail: AiSettings['threadDetail'],
  requestDetail?: 'full',
): 'quick' | 'full' {
  if (requestDetail === 'full') return 'full';
  if (threadDetail === 'quick') return 'quick';
  if (threadDetail === 'full') return 'full';
  return isLocalSummaryProvider(providerId) ? 'quick' : 'full';
}

/** How much of a thread one summary reads. Chat uses the same rule, so its text matches. */
export function threadPlanOptions(
  providerId: AiProviderId,
  ai: AiSettings,
  mode: 'quick' | 'full',
): ThreadChunkOptions {
  if (mode === 'full') {
    return {
      maxTokensPerChunk: getChunkBudgetForProvider(providerId),
      maxComments: ai.maxCommentsInPrompt,
      includeAuthorNames: ai.includeAuthorNames,
    };
  }
  // Chrome's built-in model has the smallest context window.
  const quickTokens =
    providerId === 'chrome-builtin' ? DEFAULT_MAX_TOKENS_PER_CHUNK : QUICK_THREAD_MAX_TOKENS;
  return {
    maxTokensPerChunk: quickTokens,
    maxTotalTokens: quickTokens,
    maxComments: Number.MAX_SAFE_INTEGER,
    maxCommentChars: QUICK_MAX_COMMENT_CHARS,
    includeAuthorNames: ai.includeAuthorNames,
  };
}

const DEFAULT_PROVIDERS = createDefaultProviders();

function modelFor(
  providerId: AiProviderId,
  models: AiSettings['models'],
  provider: SummaryProvider = DEFAULT_PROVIDERS[providerId],
): string {
  return models[providerId]?.trim() || provider.defaultModel;
}

/** The provider and model that answer questions, or undefined when none is set up. */
export function resolveChatModel(
  ai: AiSettings,
): { provider: AiProviderId; model: string } | undefined {
  const provider = ai.chatProvider === 'same' ? ai.provider : ai.chatProvider;
  if (provider === 'off') return undefined;
  const models =
    ai.chatProvider === 'same' ? ai.models : { ...ai.models, ...withoutBlanks(ai.chatModels) };
  return { provider, model: modelFor(provider, models) };
}

function withoutBlanks(models: AiSettings['chatModels']): AiSettings['chatModels'] {
  return Object.fromEntries(Object.entries(models).filter(([, model]) => model.trim()));
}

/** Whether chat runs on the model that writes summaries, and so can continue from what it read. */
function chatContinuesSummary(ai: AiSettings, providerId: AiProviderId, model: string): boolean {
  if (!ai.useChat || providerId === 'chrome-builtin') return false;
  const chat = resolveChatModel(ai);
  return chat?.provider === providerId && chat.model === model;
}

/** A summary prompt that held all of its text in one call. */
export interface SummaryExchange extends PromptExchange {
  targetKind: SummarizeRequest['targetKind'];
  targetId: string;
  provider: AiProviderId;
  /** As configured, which can differ from the name the provider answers with. */
  model: string;
  coverage?: Summary['coverage'];
}

export interface SummarizerOptions {
  /** Called when chat could continue from a summary instead of reading the text again. */
  onExchange?: (exchange: SummaryExchange) => void;
  /** Override AI settings on top of stored settings (useful for tests or per-call config). */
  aiSettings?: Partial<AiSettings>;
  /** Override provider implementations. */
  providers?: Partial<Record<AiProviderId, SummaryProvider>>;
  /** Custom base URLs per provider (e.g. self-hosted OpenAI-compatible gateway). */
  baseUrls?: Partial<Record<AiProviderId, string>>;
  /** Override token budget per chunk for thread map-reduce. */
  maxTokensPerChunk?: number;
  /** Custom accessor for Chrome's built-in Summarizer global (useful in tests). */
  getChromeAiGlobal?: () => ChromeAiGlobalLike;
}

export function resolveAiSettings(
  stored: Settings | undefined,
  override?: Partial<AiSettings>,
): AiSettings {
  const storedAi = stored?.overrides?.ai;
  return {
    ...DEFAULT_AI_SETTINGS,
    ...storedAi,
    ...override,
    models: {
      ...DEFAULT_AI_SETTINGS.models,
      ...storedAi?.models,
      ...override?.models,
    },
    baseUrls: {
      ...DEFAULT_AI_SETTINGS.baseUrls,
      ...storedAi?.baseUrls,
      ...override?.baseUrls,
    },
    chatModels: { ...storedAi?.chatModels, ...override?.chatModels },
  };
}

async function computeArticleContentHash(article: ArticleDoc): Promise<string> {
  if (article.contentHash && article.contentHash.trim()) {
    return article.contentHash.trim();
  }
  const source = article.text || article.blocks.map((b) => b.text).join('\n');
  return hashSummaryContent(`${article.title ?? ''}\n${source}`);
}

async function computeThreadContentHash(
  thread: Thread,
  comments: readonly Comment[],
  subtreeRootId?: ItemId,
): Promise<string> {
  const parts: string[] = [
    `story:${thread.story.id}`,
    `title:${thread.story.title}`,
    ...(thread.story.text ? [`text:${thread.story.text}`] : []),
    subtreeRootId !== undefined ? `root:${subtreeRootId}` : 'root:all',
  ];
  for (const c of comments) {
    if (c.deleted || c.dead) continue;
    const text = stripHtmlToText(c.html);
    if (!text) continue;
    parts.push(`${c.id}:${text}`);
  }
  return hashSummaryContent(parts.join('\n'));
}

/** Checks address, host permission and API key before any network call. */
export async function assertProviderReady(
  services: Services,
  provider: SummaryProvider,
  aiSettings: AiSettings,
  customBaseUrl?: string,
): Promise<void> {
  const providerId = provider.id;
  if (providerId === 'custom' && !(customBaseUrl || aiSettings.baseUrls?.custom?.trim())) {
    throw new SummarizeError('invalid-request', 'Enter a server address in AI settings first.', {
      provider: providerId,
    });
  }

  const permOk = await hasProviderPermission(services.platform, providerId, {
    ollamaBaseUrl: aiSettings.ollamaBaseUrl,
    customBaseUrl,
    baseUrls: aiSettings.baseUrls,
  });
  if (!permOk) {
    throw new SummarizeError(
      'missing-permission',
      `Host permission is required for ${providerId}.`,
      { provider: providerId },
    );
  }

  // API keys are read only from local secrets.
  if (provider.requiresApiKey) {
    const secrets = await services.storage.settings.getSecrets();
    if (!secrets.apiKeys[providerId]?.trim()) {
      throw new SummarizeError(
        'missing-api-key',
        `API key for ${providerId} is not configured in local storage.`,
        { provider: providerId },
      );
    }
  }
}

export function createSummarizer(services: Services, opts?: SummarizerOptions): Summarizer {
  const defaultProviders = createDefaultProviders({
    getChromeAiGlobal: opts?.getChromeAiGlobal,
  });
  const providers: Record<AiProviderId, SummaryProvider> = {
    ...defaultProviders,
    ...opts?.providers,
  };

  async function loadAiSettings(): Promise<AiSettings> {
    const stored = await services.storage.settings.get();
    return resolveAiSettings(stored, opts?.aiSettings);
  }

  function makeProviderContext(providerId: AiProviderId, aiSettings: AiSettings): ProviderContext {
    return {
      services,
      aiSettings,
      baseUrl: opts?.baseUrls?.[providerId],
    };
  }

  return {
    async availableProviders(): Promise<string[]> {
      const aiSettings = await loadAiSettings();
      const available: AiProviderId[] = [];
      for (const id of PROVIDER_ORDER) {
        const provider = providers[id];
        if (!provider) continue;
        const ok = await provider.isAvailable(makeProviderContext(id, aiSettings));
        if (ok) available.push(id);
      }
      return available;
    },

    async cached(
      req: Pick<SummarizeRequest, 'targetKind' | 'targetId' | 'kind'>,
    ): Promise<Summary | undefined> {
      const aiSettings = await loadAiSettings();
      const providerId = aiSettings.provider === 'off' ? undefined : aiSettings.provider;
      const model = providerId
        ? aiSettings.models[providerId]?.trim() || providers[providerId]?.defaultModel
        : undefined;

      return findCachedSummaryForTarget(services.storage.summaries, {
        targetKind: req.targetKind,
        targetId: req.targetId,
        kind: req.kind,
        provider: providerId,
        model,
        promptVersion: PROMPT_VERSION,
      });
    },

    async summarize(req: SummarizeRequest): Promise<Summary> {
      const aiSettings = await loadAiSettings();
      if (aiSettings.provider === 'off') {
        throw new SummarizeError('disabled', 'AI summaries are turned off in settings.');
      }

      const providerId = aiSettings.provider;
      const provider = providers[providerId];
      if (!provider) {
        throw new SummarizeError(
          'provider-unavailable',
          `Unknown summary provider: ${providerId}.`,
          { provider: providerId },
        );
      }

      const model = aiSettings.models[providerId]?.trim() || provider.defaultModel;
      const customBaseUrl = opts?.baseUrls?.[providerId];

      // Validate input and compute deterministic content hash before checking cache.
      let contentHash: string;
      let targetComments: Comment[] | undefined;

      if (req.targetKind === 'article') {
        if (!req.article) {
          throw new SummarizeError(
            'invalid-request',
            'Article summary request requires an article document.',
            { provider: providerId },
          );
        }
        contentHash = await computeArticleContentHash(req.article);
      } else {
        if (!req.thread) {
          throw new SummarizeError('invalid-request', 'Thread summary request requires a thread.', {
            provider: providerId,
          });
        }
        if (req.targetKind === 'subtree') {
          const rootId = req.subtreeRootId ?? Number.parseInt(req.targetId, 10);
          if (!Number.isSafeInteger(rootId) || rootId <= 0) {
            throw new SummarizeError(
              'invalid-request',
              'Subtree summary request requires a valid subtreeRootId.',
              { provider: providerId },
            );
          }
          targetComments = extractSubtree(req.thread.comments, rootId);
          contentHash = await computeThreadContentHash(req.thread, targetComments, rootId);
        } else {
          targetComments = req.thread.comments;
          contentHash = await computeThreadContentHash(req.thread, targetComments);
        }
      }

      const requestedMode: 'quick' | 'full' | undefined =
        req.targetKind === 'article'
          ? undefined
          : resolveThreadDetailMode(providerId, aiSettings.threadDetail, req.detail);

      const optionsHash = (
        await hashSummaryContent(
          JSON.stringify({
            length: aiSettings.summaryLength,
            lang: aiSettings.outputLanguage.trim(),
            authors: req.targetKind === 'article' ? false : aiSettings.includeAuthorNames,
            maxComments:
              req.targetKind === 'article' || requestedMode === 'quick'
                ? 0
                : aiSettings.maxCommentsInPrompt,
            prompt:
              req.targetKind === 'article'
                ? aiSettings.promptArticle.trim()
                : aiSettings.promptThread.trim(),
          }),
        )
      ).slice(0, 12);

      const cacheKey = buildSummaryCacheKey({
        targetKind: req.targetKind,
        targetId: req.targetId,
        kind: req.kind,
        provider: providerId,
        model,
        promptVersion: PROMPT_VERSION,
        contentHash,
        mode: requestedMode,
        optionsHash,
      });

      if (!req.refresh && aiSettings.cacheSummaries) {
        const hit = await getCachedSummaryByKey(services.storage.summaries, cacheKey);
        if (hit) {
          return hit;
        }
      }

      await assertProviderReady(services, provider, aiSettings, customBaseUrl);

      const providerCtx = makeProviderContext(providerId, aiSettings);
      const allowPlainTextFallback = providerId === 'chrome-builtin';
      // Chrome's Summarizer API summarizes all of its input, so instructions go beside it.
      const taskPlacement = providerId === 'chrome-builtin' ? 'system' : 'after-content';
      const keepPrompt = chatContinuesSummary(aiSettings, providerId, model);
      let exchange: PromptExchange | undefined;

      let summaryText: string;
      let points: Summary['points'];
      let resolvedModel = model;
      let resolvedMode: Summary['mode'];
      let coverage: Summary['coverage'];
      let tokensIn: number | undefined;
      let tokensOut: number | undefined;

      if (req.targetKind === 'article') {
        const promptOpts: PromptOptions = {
          kind: req.kind,
          length: aiSettings.summaryLength,
          outputLanguage: aiSettings.outputLanguage,
          customInstruction: aiSettings.promptArticle,
          taskPlacement,
        };
        const articleBody =
          req.article!.text || req.article!.blocks.map((b) => b.text).join('\n\n');
        const shouldChunkArticle =
          isLocalSummaryProvider(providerId) &&
          estimateTokens(articleBody) >
            (providerId === 'chrome-builtin'
              ? DEFAULT_MAX_TOKENS_PER_CHUNK
              : LOCAL_ARTICLE_SINGLE_CALL_MAX_TOKENS);

        if (shouldChunkArticle) {
          const articlePlan = planArticleChunks(req.article!, {
            maxTokensPerChunk: opts?.maxTokensPerChunk ?? DEFAULT_MAX_TOKENS_PER_CHUNK,
            maxParts: MAX_ARTICLE_PARTS,
          });
          const res = await runMapReduceArticleSummary({
            title: req.article!.title,
            plan: articlePlan,
            provider,
            providerCtx,
            model,
            promptOpts,
            signal: req.signal,
            onProgress: req.onProgress,
          });
          summaryText = res.output.text;
          points = res.output.points;
          if (articlePlan.truncated) {
            const note = `The end of the article was left out because it exceeded ${MAX_ARTICLE_PARTS} parts.`;
            summaryText = summaryText ? `${summaryText}\n\n${note}` : note;
            coverage = { included: res.includedParts, total: articlePlan.totalParts };
          }
          resolvedModel = res.model;
          tokensIn = res.tokensIn;
          tokensOut = res.tokensOut;
        } else {
          const prompts = buildArticlePrompts(req.article!, promptOpts);
          const res = await provider.generate(
            {
              systemPrompt: prompts.systemPrompt,
              userPrompt: prompts.userPrompt,
              model,
              keepPrompt,
              expectJson: !allowPlainTextFallback,
              length: aiSettings.summaryLength,
              signal: req.signal,
              onProgress: req.onProgress,
            },
            providerCtx,
          );
          const parsed = parseSummaryResponse(res.text, { allowPlainTextFallback });
          exchange = { ...prompts, reply: res.text };
          summaryText = parsed.text;
          points = parsed.points;
          resolvedModel = res.model;
          tokensIn = res.tokensIn;
          tokensOut = res.tokensOut;
        }
      } else {
        const promptOpts: PromptOptions = {
          kind: req.kind,
          length: aiSettings.summaryLength,
          outputLanguage: aiSettings.outputLanguage,
          customInstruction: aiSettings.promptThread,
          taskPlacement,
        };
        const mode = requestedMode ?? 'full';
        const plan = planThreadChunks(targetComments ?? [], {
          ...threadPlanOptions(providerId, aiSettings, mode),
          ...(mode === 'full' && opts?.maxTokensPerChunk
            ? { maxTokensPerChunk: opts.maxTokensPerChunk }
            : {}),
        });
        const res = await runMapReduceThreadSummary({
          storyTitle: req.thread!.story.title,
          // A summary of one branch is not about the post.
          ...(req.targetKind === 'thread' ? { storyText: req.thread!.story.text } : {}),
          keepPrompt,
          plan,
          provider,
          providerCtx,
          model,
          promptOpts,
          signal: req.signal,
          onProgress: req.onProgress,
        });
        exchange = res.exchange;
        summaryText = res.output.text;
        points = res.output.points;
        resolvedModel = res.model;
        resolvedMode = plan.chunks.length === 1 && !plan.truncated ? 'full' : requestedMode;
        coverage = { included: res.includedComments, total: plan.totalComments };
        tokensIn = res.tokensIn;
        tokensOut = res.tokensOut;
      }

      if (exchange && keepPrompt) {
        opts?.onExchange?.({
          ...exchange,
          targetKind: req.targetKind,
          targetId: req.targetId,
          provider: providerId,
          model,
          coverage,
        });
      }

      const summary: Summary = {
        key: cacheKey,
        targetKind: req.targetKind,
        targetId: req.targetId,
        kind: req.kind,
        provider: providerId,
        model: resolvedModel,
        promptVersion: PROMPT_VERSION,
        contentHash,
        text: summaryText,
        points,
        ...(resolvedMode ? { mode: resolvedMode } : {}),
        ...(coverage ? { coverage } : {}),
        tokensIn,
        tokensOut,
        createdAt: services.clock.now(),
      };

      if (aiSettings.cacheSummaries) {
        await saveCachedSummary(services.storage.summaries, summary);
      }

      return summary;
    },
  };
}

/** Free-form prompts through the provider picked for summaries. */
export function createTextGenerator(services: Services, opts?: SummarizerOptions): TextGenerator {
  const providers: Record<AiProviderId, SummaryProvider> = {
    ...createDefaultProviders(),
    // The Summarizer API can only summarize; free-form prompts go to the Prompt API.
    'chrome-builtin': createChromePromptProvider(opts?.getChromeAiGlobal),
    ...opts?.providers,
  };
  return {
    async generate(req) {
      const aiSettings = resolveAiSettings(await services.storage.settings.get(), opts?.aiSettings);
      if (aiSettings.provider === 'off') {
        throw new SummarizeError('disabled', 'Choose an AI provider in settings first.');
      }
      const provider = providers[aiSettings.provider];
      const baseUrl = opts?.baseUrls?.[provider.id];
      await assertProviderReady(services, provider, aiSettings, baseUrl);
      const model = aiSettings.models[provider.id]?.trim() || provider.defaultModel;
      const res = await provider.generate({ ...req, model }, { services, aiSettings, baseUrl });
      return res.text;
    },
  };
}

export interface SummarizeJobHandlerOptions {
  /** Optional resolver for subtree targetIds when not encoded as `${storyId}:${rootCommentId}`. */
  resolveSubtree?: (
    targetId: string,
    services: Services,
  ) => Promise<{ thread: Thread; subtreeRootId: ItemId } | undefined>;
}

/**
 * JobHandler for `type: 'summarize'` jobs.
 * Loads cached article or thread data from `services.storage` and runs `summarizer.summarize`.
 */
export function createSummarizeJobHandler(
  summarizer: Summarizer,
  opts?: SummarizeJobHandlerOptions,
): JobHandler<'summarize'> {
  return async (job, services, ctx) => {
    if (job.payload.type !== 'summarize') {
      throw new SummarizeError(
        'invalid-request',
        `Unexpected job payload type: ${job.payload.type}.`,
      );
    }
    const { targetKind, targetId, kind } = job.payload;
    await ctx.heartbeat();

    const onProgress = () => {
      void ctx.heartbeat();
    };

    if (targetKind === 'article') {
      const record =
        (await services.storage.articles.get(targetId)) ??
        (await services.storage.articles.getByUrl(targetId));
      if (!record?.doc) {
        throw new SummarizeError(
          'invalid-request',
          `Cached article not found for summarize job (${targetId}).`,
        );
      }
      await summarizer.summarize({
        targetKind: 'article',
        targetId,
        kind,
        article: record.doc,
        signal: ctx.signal,
        onProgress,
      });
      return;
    }

    if (targetKind === 'thread') {
      const storyId = Number.parseInt(targetId, 10);
      if (!Number.isSafeInteger(storyId) || storyId <= 0) {
        throw new SummarizeError(
          'invalid-request',
          `Invalid story id for thread summarize job (${targetId}).`,
        );
      }
      const stored = await services.storage.threads.get(storyId);
      if (!stored?.thread) {
        throw new SummarizeError(
          'invalid-request',
          `Cached thread not found for summarize job (${targetId}).`,
        );
      }
      await summarizer.summarize({
        targetKind: 'thread',
        targetId,
        kind,
        thread: stored.thread,
        signal: ctx.signal,
        onProgress,
      });
      return;
    }

    // Subtree job: expect `${storyId}:${rootCommentId}` or custom resolver.
    let resolved: { thread: Thread; subtreeRootId: ItemId } | undefined;
    if (opts?.resolveSubtree) {
      resolved = await opts.resolveSubtree(targetId, services);
    } else {
      const [storyPart, rootPart] = targetId.split(':');
      const storyId = Number.parseInt(storyPart ?? '', 10);
      const rootId = Number.parseInt(rootPart ?? '', 10);
      if (
        Number.isSafeInteger(storyId) &&
        storyId > 0 &&
        Number.isSafeInteger(rootId) &&
        rootId > 0
      ) {
        const stored = await services.storage.threads.get(storyId);
        if (stored?.thread) {
          resolved = { thread: stored.thread, subtreeRootId: rootId };
        }
      }
    }

    if (!resolved) {
      throw new SummarizeError(
        'invalid-request',
        `Cached subtree thread not found for summarize job (${targetId}).`,
      );
    }

    await summarizer.summarize({
      targetKind: 'subtree',
      targetId,
      kind,
      thread: resolved.thread,
      subtreeRootId: resolved.subtreeRootId,
      signal: ctx.signal,
      onProgress,
    });
  };
}
