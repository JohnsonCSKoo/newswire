export {
  buildSummaryCacheKey,
  findCachedSummaryForTarget,
  getCachedSummaryByKey,
  hashSummaryContent,
  saveCachedSummary,
  type SummaryCacheKeyParts,
} from './cache';

export {
  DEFAULT_MAX_COMMENT_CHARS,
  DEFAULT_MAX_COMMENTS_IN_PROMPT,
  DEFAULT_MAX_TOKENS_PER_CHUNK,
  estimateTokens,
  extractSubtree,
  formatCommentLine,
  groupTopLevelSubtrees,
  planThreadChunks,
  runMapReduceThreadSummary,
  type FormattedComment,
  type MapReduceSummaryResult,
  type ThreadChunk,
  type ThreadChunkOptions,
  type ThreadChunkPlan,
} from './chunk';

export {
  DEFAULT_OLLAMA_BASE_URL,
  getProviderOriginPermission,
  hasProviderPermission,
  originPatternFromUrl,
  requestProviderPermission,
} from './permissions';

export {
  PROMPT_VERSION,
  buildArticlePrompts,
  buildChunkMapPrompts,
  buildChunkReducePrompts,
  buildThreadPrompts,
  parseSummaryResponse,
  sanitizeUntrustedText,
  stripHtmlToText,
  type BuiltPrompt,
  type ParsedSummaryOutput,
  type ParsedSummaryPoint,
  type PromptOptions,
} from './prompts';

export {
  ANTHROPIC_API_URL,
  ANTHROPIC_DEFAULT_MODEL,
  GOOGLE_OPENAI_COMPAT_BASE_URL,
  OLLAMA_DEFAULT_MODEL,
  OPENAI_BASE_URL,
  OPENROUTER_BASE_URL,
  PROVIDER_META,
  PROVIDER_ORDER,
  SummarizeError,
  createAnthropicProvider,
  createChromeAiProvider,
  createDefaultProviders,
  createGoogleProvider,
  createOllamaProvider,
  createOpenAiCompatProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  type ChromeAiGlobalLike,
  type ChromeBuiltinSummarizerApi,
  type ChromeSummarizerCreateOptions,
  type ChromeSummarizerSession,
  type OllamaProviderOptions,
  type OpenAiCompatConfig,
  type ProviderContext,
  type ProviderGenerateRequest,
  type ProviderGenerateResult,
  type ProviderMeta,
  type SummarizeErrorCode,
  type SummaryProvider,
} from './providers';

export {
  DEFAULT_AI_SETTINGS,
  createSummarizeJobHandler,
  createSummarizer,
  resolveAiSettings,
  type SummarizeJobHandlerOptions,
  type SummarizerOptions,
} from './summarizer';
