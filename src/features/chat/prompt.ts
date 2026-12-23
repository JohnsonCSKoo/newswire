import type { ChatTurn } from '@core/types';
import { estimateTokens, sanitizeUntrustedText, type PromptTurn } from '@features/summarize';

export const MAX_QUESTION_CHARS = 4_000;

/** What the model reads before the first question. */
export interface ChatContext {
  systemPrompt: string;
  /** The first message: the source text, or the whole summary prompt being continued. */
  userPrompt: string;
  /** The summary the model wrote for `userPrompt`, when chat continues that exchange. */
  reply?: string;
  isThread: boolean;
  coverage?: { included: number; total: number };
  outputLanguage?: string;
}

/** A summary the reader already has, for a model that did not just write it. */
export function buildSeenSummary(summary: string): string {
  return [
    'The reader has already seen this summary:',
    '<untrusted_content>',
    sanitizeUntrustedText(summary),
    '</untrusted_content>',
  ].join('\n');
}

function firstQuestion(context: ChatContext, question: string): string {
  const { coverage, isThread, outputLanguage } = context;
  const partial = coverage && coverage.included < coverage.total;
  return [
    'The reader now asks questions about the source text above.',
    'Answer in plain sentences, not JSON. Be brief: a short paragraph, or a few "- " bullets for lists.',
    'Rely on the source text. If it does not hold the answer, say so; you may then add what you know, marked as not from the text.',
    isThread
      ? 'When a point comes from a comment, add that comment ID in square brackets, like [123]. Never invent IDs.'
      : '',
    partial
      ? `The source text above holds only ${coverage.included} of ${coverage.total} ${isThread ? 'comments' : 'words'}. Say so when the missing part could matter.`
      : '',
    outputLanguage ? `Write in ${outputLanguage}.` : 'Write in the language of the question.',
    '',
    `Question: ${question}`,
  ]
    .filter((line, i, all) => line || i === all.length - 2)
    .join('\n');
}

interface Exchange {
  question: string;
  answer: string;
}

/** Pairs questions with answers; a question that never got one is left out. */
function toExchanges(turns: readonly ChatTurn[]): { past: Exchange[]; question: string } {
  const past: Exchange[] = [];
  let question = '';
  for (const turn of turns) {
    if (turn.role === 'user') {
      question = turn.text.trim().slice(0, MAX_QUESTION_CHARS);
    } else if (question && turn.text.trim()) {
      past.push({ question, answer: turn.text });
      question = '';
    }
  }
  return { past, question };
}

/**
 * Drops the oldest exchanges once they pass `budget`, down to half of it. Dropping several at once
 * keeps the start of the conversation the same for the next few questions, which is what lets a
 * model skip re-reading it.
 */
function trimExchanges(past: readonly Exchange[], budget: number): Exchange[] {
  let kept: Exchange[] = [];
  let size = 0;
  const sizeOf = (e: Exchange) => estimateTokens(e.question) + estimateTokens(e.answer);
  for (const exchange of past) {
    kept.push(exchange);
    size += sizeOf(exchange);
    if (size <= budget) continue;
    while (kept.length > 0 && size > budget / 2) {
      size -= sizeOf(kept[0]!);
      kept = kept.slice(1);
    }
  }
  return kept;
}

/** Every request repeats the previous one and adds to its end, so prompt caches keep matching. */
export function buildChatPrompt(
  context: ChatContext,
  turns: readonly ChatTurn[],
  historyBudget: number,
): { systemPrompt: string; userPrompt: string; followUps: PromptTurn[] } | undefined {
  const { past, question } = toExchanges(turns);
  if (!question) return undefined;

  const conversation: PromptTurn[] = [];
  for (const exchange of trimExchanges(past, historyBudget)) {
    conversation.push({ role: 'user', content: exchange.question });
    conversation.push({ role: 'assistant', content: exchange.answer });
  }
  conversation.push({ role: 'user', content: question });
  const [first, ...rest] = conversation;
  const opening = firstQuestion(context, first!.content);

  return context.reply
    ? {
        systemPrompt: context.systemPrompt,
        userPrompt: context.userPrompt,
        followUps: [
          { role: 'assistant', content: context.reply },
          { role: 'user', content: opening },
          ...rest,
        ],
      }
    : {
        systemPrompt: context.systemPrompt,
        userPrompt: `${context.userPrompt}\n\n${opening}`,
        followUps: rest,
      };
}
