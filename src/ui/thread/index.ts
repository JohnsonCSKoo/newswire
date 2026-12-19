import threadCss from './thread.css?inline';

export const THREAD_UI_CSS: string = threadCss;

export { ThreadView, type ThreadFilterMode, type ThreadViewProps } from './ThreadView';
export { CommentNode, type CommentNodeProps } from './CommentNode';
export { AncestorPopover, type AncestorPopoverProps } from './AncestorPopover';
export { ReplyComposer, type ReplyComposerProps } from './ReplyComposer';
export { ThreadSearchBar, type ThreadSearchBarProps } from './ThreadSearchBar';
export {
  buildAncestorChain,
  buildCommentMap,
  computeNewComments,
  computeSubtreeHasNew,
  computeUnchangedSubtreeRoots,
  computeVisibleComments,
  formatThreadRelativeTime,
  getRootAncestorId,
  snippetFromHtml,
  type VisibleCommentRow,
} from './utils';
