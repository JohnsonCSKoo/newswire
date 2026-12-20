import readerCss from './reader.css?inline';

export const READER_UI_CSS: string = readerCss;

export { ArticlePane, highlightQuotesInHtml, type ArticlePaneProps } from './ArticlePane';
export { NonArticleView, type NonArticleViewProps } from './NonArticleView';
export { SummaryPanel, type SummaryPanelProps } from './SummaryPanel';
export { SplitReaderView, type SplitReaderViewProps } from './SplitReaderView';
export { FeedRail, type FeedRailProps } from './FeedRail';
export { InlineReader, type InlineReaderProps } from './InlineReader';
