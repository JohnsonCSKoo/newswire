import type { Services } from '@core/adapters';
import type { ChatRequest, ChatService, Summarizer } from '@core/services';
import type { AiProviderId, AiSettings, ArticleDoc, ChatInfo, Thread } from '@core/types';
import {
  DEFAULT_MAX_TOKENS_PER_CHUNK,
  LOCAL_ARTICLE_SINGLE_CALL_MAX_TOKENS,
  READER_SYSTEM_PROMPT,
  SummarizeError,
  assertProviderReady,
  buildArticleSource,
  buildThreadSource,
  computeOllamaNumCtx,
  createDefaultProviders,
  createChromePromptProvider,
  estimateTokens,
  getChunkBudgetForProvider,
  isLocalSummaryProvider,
  planArticleChunks,
  planThreadChunks,
  resolveAiSettings,
  resolveChatModel,
  resolveThreadDetailMode,
  threadPlanOptions,
  type SummaryProvider,
} from '@features/summarize';
import type { ExchangeMemory } from './memory';
import { buildChatPrompt, buildSeenSummary, type ChatContext } from './prompt';

export type ChatSource = { article: ArticleDoc } | { thread: Thread };

export interface ChatServiceDeps {
  memory: ExchangeMemory;
  loadSource(req: Pick<ChatRequest, 'targetKind' | 'targetId'>): Promise<ChatSource>;
  /** The summary the reader may already have. */
  cachedSummary: Summarizer['cached'];
  providers?: Partial<Record<AiProviderId, SummaryProvider>>;
}

const MAX_CONVERSATIONS = 12;
const LOCAL_REPLY_TOKENS = 1_024;
/** Fits Ollama's largest context here, with room for the conversation. */
const OLLAMA_SOURCE_TOKENS = 9_000;
const CLOUD_HISTORY_TOKENS = 60_000;
/** llama.cpp and custom servers do not say how much context they have, so stay modest. */
const UNKNOWN_SERVER_HISTORY_TOKENS = 3_000;
const CHROME_HISTORY_TOKENS = 2_000;

interface Conversation {
  provider: AiProviderId;
  model: string;
  context: ChatContext;
}

function sourceBudget(provider: AiProviderId): number {
  if (provider === 'ollama') return OLLAMA_SOURCE_TOKENS;
  if (provider === 'chrome-builtin') return DEFAULT_MAX_TOKENS_PER_CHUNK;
  if (isLocalSummaryProvider(provider)) return LOCAL_ARTICLE_SINGLE_CALL_MAX_TOKENS;
  return getChunkBudgetForProvider(provider);
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

function articleContext(article: ArticleDoc, provider: AiProviderId) {
  const text = article.text || article.blocks.map((b) => b.text).join('\n\n');
  const budget = sourceBudget(provider);
  // Hosted models have room for any article; summaries send them whole too.
  if (!isLocalSummaryProvider(provider) || estimateTokens(text) <= budget) {
    return { source: buildArticleSource(article) };
  }
  const plan = planArticleChunks(article, { maxTokensPerChunk: budget, maxParts: 1 });
  const start = plan.chunks[0]?.text ?? '';
  return {
    source: buildArticleSource({ ...article, text: start }),
    coverage: { included: countWords(start), total: countWords(text) },
  };
}

function threadContext(thread: Thread, provider: AiProviderId, ai: AiSettings) {
  const mode = resolveThreadDetailMode(provider, ai.threadDetail);
  const options = threadPlanOptions(provider, ai, mode);
  // One message has to hold it all: no splitting and merging in a conversation.
  const budget = mode === 'quick' ? options.maxTokensPerChunk : sourceBudget(provider);
  const plan = planThreadChunks(thread.comments, {
    ...options,
    maxTokensPerChunk: budget,
    maxTotalTokens: budget,
  });
  return {
    source: buildThreadSource(thread.story, plan.chunks.map((c) => c.text).join('\n')),
    coverage: { included: plan.includedComments, total: plan.totalComments },
  };
}

function historyBudget(provider: AiProviderId, context: ChatContext): number {
  if (provider === 'ollama') {
    const { systemPrompt, userPrompt, reply = '' } = context;
    const used = estimateTokens(systemPrompt) + estimateTokens(userPrompt) + estimateTokens(reply);
    const free = computeOllamaNumCtx(systemPrompt, userPrompt) - used * 1.1 - LOCAL_REPLY_TOKENS;
    return Math.max(500, Math.floor(free) - 300);
  }
  if (provider === 'chrome-builtin') return CHROME_HISTORY_TOKENS;
  return isLocalSummaryProvider(provider) ? UNKNOWN_SERVER_HISTORY_TOKENS : CLOUD_HISTORY_TOKENS;
}

/** Answers questions about one article or thread. The caller keeps the conversation. */
export function createChatService(services: Services, deps: ChatServiceDeps): ChatService {
  const providers: Record<AiProviderId, SummaryProvider> = {
    ...createDefaultProviders(),
    // The Summarizer API cannot hold a conversation; the Prompt API can.
    'chrome-builtin': createChromePromptProvider(),
    ...deps.providers,
  };
  const conversations = new Map<string, Promise<Conversation>>();

  async function readyModel() {
    const ai = resolveAiSettings(await services.storage.settings.get());
    const choice = resolveChatModel(ai);
    if (!choice) throw new SummarizeError('disabled', 'Choose an AI provider in settings first.');
    await assertProviderReady(services, providers[choice.provider], ai);
    return { ai, ...choice };
  }

  async function buildContext(
    req: Pick<ChatRequest, 'targetKind' | 'targetId'>,
    ai: AiSettings,
    choice: { provider: AiProviderId; model: string },
  ): Promise<ChatContext> {
    const isThread = req.targetKind === 'thread';
    const shared = { isThread, outputLanguage: ai.outputLanguage.trim() || undefined };

    const live = deps.memory.recall(req.targetKind, req.targetId, choice);
    if (live) {
      const { systemPrompt, userPrompt, reply, coverage } = live;
      return { ...shared, systemPrompt, userPrompt, reply, coverage };
    }

    const [source, summary] = await Promise.all([
      deps.loadSource(req),
      deps.cachedSummary({ ...req, kind: 'tldr' }).catch(() => undefined),
    ]);
    const built =
      'article' in source
        ? { coverage: undefined, ...articleContext(source.article, choice.provider) }
        : threadContext(source.thread, choice.provider, ai);
    const seen = summary
      ? [summary.text, ...(summary.points ?? []).map((p) => `- ${p.text}`)].join('\n')
      : '';
    return {
      ...shared,
      systemPrompt: READER_SYSTEM_PROMPT,
      userPrompt: seen ? `${built.source}\n\n${buildSeenSummary(seen)}` : built.source,
      coverage: built.coverage,
    };
  }

  async function open(req: ChatRequest | Omit<ChatRequest, 'turns'>) {
    const { ai, provider, model } = await readyModel();
    const id = `${req.conversationId}:${req.targetKind}:${req.targetId}`;
    const existing = await conversations.get(id)?.catch(() => undefined);
    if (existing?.provider === provider && existing.model === model) return existing;

    // Kept for the whole conversation, so new comments do not change what was already read.
    const opening = buildContext(req, ai, { provider, model }).then((context) => ({
      provider,
      model,
      context,
    }));
    conversations.delete(id);
    conversations.set(id, opening);
    if (conversations.size > MAX_CONVERSATIONS) {
      conversations.delete(conversations.keys().next().value!);
    }
    opening.catch(() => {
      if (conversations.get(id) === opening) conversations.delete(id);
    });
    return opening;
  }

  return {
    async prepare(req): Promise<ChatInfo> {
      const { provider, model, context } = await open(req);
      return {
        provider,
        model,
        ...(context.coverage && context.coverage.included < context.coverage.total
          ? { coverage: context.coverage }
          : {}),
      };
    },

    async ask(req) {
      const { provider, model, context } = await open(req);
      const prompt = buildChatPrompt(context, req.turns, historyBudget(provider, context));
      if (!prompt) throw new SummarizeError('invalid-request', 'Type a question first.');
      const ai = resolveAiSettings(await services.storage.settings.get());
      const res = await providers[provider].generate(
        {
          ...prompt,
          model,
          keepPrompt: true,
          ...(isLocalSummaryProvider(provider) ? { maxTokens: LOCAL_REPLY_TOKENS } : {}),
          signal: req.signal,
          onText: req.onText ?? (() => undefined),
        },
        { services, aiSettings: ai },
      );
      return {
        text: res.text,
        model: res.model,
        tokensIn: res.tokensIn,
        tokensOut: res.tokensOut,
        tokensCached: res.tokensCached,
      };
    },
  };
}
