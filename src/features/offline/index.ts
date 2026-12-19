/**
 * Offline feature barrel export: MiniSearch backend, JobPump, built-in job
 * handlers, and bulk caching coordinator.
 */
export { buildStorySearchDocs, createMiniSearchBackend, stripHtmlToText } from './search';
export type { MiniSearchBackendOptions } from './search';

export { JobPump, PermanentJobError, createJobPump, createJobRegistry } from './pump';
export type { JobPumpOptions, PumpRunResult, RunOnceOptions } from './pump';

export {
  createFetchArticleHandler,
  createFetchFeedHandler,
  createFetchThreadHandler,
  createIndexHandler,
  createRefreshHandler,
  registerOfflineHandlers,
} from './handlers';
export type { OfflineHandlerDeps } from './handlers';

export {
  cacheFeed,
  cacheThreads,
  deleteCached,
  getCacheStats,
  getGroupProgress,
  pinStory,
  pruneCache,
  unpinStory,
} from './bulk';
export type { CacheFeedOptions, CacheStats, CacheThreadsOptions } from './bulk';
