import type { ItemId } from '@core/types';

export type ReplySpan =
  { type: 'text' | 'strong' | 'em' | 'code'; text: string } | { type: 'cite'; commentId: ItemId };

export type ReplyBlock =
  | { type: 'paragraph' | 'heading'; spans: ReplySpan[] }
  | { type: 'list'; ordered: boolean; start: number; items: ReplySpan[][] }
  | { type: 'code'; text: string };

const LIST_ITEM_RE = /^\s*(?:[-*•+]|(\d{1,3})[.)])\s+(.*)$/;
const HEADING_RE = /^\s*#{1,6}\s+(.*?)\s*#*$/;
const FENCE_RE = /^\s*```/;
/** `[123]`, `[#123]`, `[comment 123]`, `[1, 2]`. HN ids have had at least 5 digits for years. */
const CITATION_RE = /\[(?:comments?\s+)?(#?\d{5,}(?:\s*[,;]\s*#?\d{5,})*)\]/i;
const SPAN_RE = new RegExp(
  [
    /`([^`\n]+)`/.source,
    /\*\*(?=\S)(.+?)\*\*/.source,
    /(?<![\w*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\w*])/.source,
    CITATION_RE.source,
  ].join('|'),
  'gi',
);

function parseSpans(text: string, isKnownComment: (id: ItemId) => boolean): ReplySpan[] {
  const spans: ReplySpan[] = [];
  const pushText = (value: string) => {
    if (value) spans.push({ type: 'text', text: value });
  };
  let last = 0;
  for (const match of text.matchAll(SPAN_RE)) {
    const [full, code, strong, em, ids] = match;
    pushText(text.slice(last, match.index));
    last = match.index + full.length;
    if (code !== undefined) {
      spans.push({ type: 'code', text: code });
    } else if (strong !== undefined || em !== undefined) {
      const type = strong !== undefined ? 'strong' : 'em';
      // Citations inside bold text still have to work.
      for (const span of parseSpans((strong ?? em)!, isKnownComment)) {
        spans.push(span.type === 'text' ? { type, text: span.text } : span);
      }
    } else {
      const known = ids!
        .split(/[,;]/)
        .map((id) => Number(id.trim().replace('#', '')))
        .filter(isKnownComment);
      // An id that is not in the thread is made up, so it is not shown.
      for (const commentId of known) spans.push({ type: 'cite', commentId });
    }
  }
  pushText(text.slice(last));
  return spans;
}

/**
 * Reads the little Markdown models use. The result is plain data for the UI to render as text:
 * no HTML and no links, because the reply can repeat text from an untrusted page.
 */
export function parseReply(
  text: string,
  isKnownComment: (id: ItemId) => boolean = () => false,
): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  const spansOf = (value: string) => parseSpans(value, isKnownComment);
  let paragraph: string[] = [];
  let list: Extract<ReplyBlock, { type: 'list' }> | undefined;

  const endParagraph = () => {
    if (paragraph.length > 0) {
      blocks.push({ type: 'paragraph', spans: spansOf(paragraph.join('\n')) });
    }
    paragraph = [];
  };

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE_RE.test(line)) {
      endParagraph();
      list = undefined;
      const code: string[] = [];
      // A reply that is still arriving may not have its closing fence yet.
      while (++i < lines.length && !FENCE_RE.test(lines[i]!)) code.push(lines[i]!);
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    if (!line.trim()) {
      endParagraph();
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading) {
      endParagraph();
      list = undefined;
      blocks.push({ type: 'heading', spans: spansOf(heading[1]!) });
      continue;
    }
    const item = LIST_ITEM_RE.exec(line);
    if (item) {
      endParagraph();
      const ordered = item[1] !== undefined;
      if (!list || list.ordered !== ordered) {
        list = { type: 'list', ordered, start: ordered ? Number(item[1]) : 1, items: [] };
        blocks.push(list);
      }
      list.items.push(spansOf(item[2]!));
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      list.items.at(-1)!.push(...spansOf(` ${line.trim()}`));
      continue;
    }
    list = undefined;
    paragraph.push(line.trim());
  }
  endParagraph();
  return blocks;
}
