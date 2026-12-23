import readerCss from './reader.css?inline';

export const READER_UI_CSS: string = readerCss;

export { ArticlePane, highlightQuotesInHtml, type ArticlePaneProps } from './ArticlePane';
export { NonArticleView, type NonArticleViewProps } from './NonArticleView';
export { SummaryPanel, type SummaryPanelProps } from './SummaryPanel';
export { SplitReaderView, type SplitReaderViewProps } from './SplitReaderView';
export { FeedRail, type FeedRailProps, type StoryPager } from './FeedRail';
export {
  POST_PANE_MIN_CHARS,
  POST_PANE_MIN_WORDS,
  getTextPostStats,
  isLongTextPost,
  storyToTextPost,
  type TextPost,
  type TextPostStats,
} from './post-pane';
export { InlineReader, type InlineReaderProps } from './InlineReader';
