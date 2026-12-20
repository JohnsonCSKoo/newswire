import type { SafeHtml, Story } from '@core/types';
import { stripHtmlToText } from '@features/filters';

/** Minimum plain-text length for a text-only post to get its own reading pane. */
export const POST_PANE_MIN_CHARS = 280;
/** Minimum word count for a text-only post to get its own reading pane. */
export const POST_PANE_MIN_WORDS = 40;
/** Reading speed used for the local reading-time label. */
const READING_WPM = 220;

export interface TextPost {
  title: string;
  text: SafeHtml;
  by?: string;
  time?: number;
  score?: number;
}

export interface TextPostStats {
  charCount: number;
  wordCount: number;
  readingMinutes: number;
}

export function getTextPostStats(html: SafeHtml | undefined): TextPostStats {
  const plain = stripHtmlToText(html);
  if (!plain) return { charCount: 0, wordCount: 0, readingMinutes: 0 };
  const wordCount = plain.split(/\s+/).filter(Boolean).length;
  const readingMinutes = Math.max(1, Math.round(wordCount / READING_WPM));
  return { charCount: plain.length, wordCount, readingMinutes };
}

/**
 * True when a story has no external URL and enough body text to sit beside
 * comments without leaving a mostly empty reading pane.
 */
export function isLongTextPost(story: Pick<Story, 'url' | 'text'> | null | undefined): boolean {
  if (!story || story.url || !story.text) return false;
  const { charCount, wordCount } = getTextPostStats(story.text);
  return charCount >= POST_PANE_MIN_CHARS && wordCount >= POST_PANE_MIN_WORDS;
}

export function storyToTextPost(story: Story): TextPost | undefined {
  if (!isLongTextPost(story)) return undefined;
  return {
    title: story.title,
    text: story.text!,
    by: story.by,
    time: story.time,
    score: story.score,
  };
}
