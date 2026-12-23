import type { NetResponse } from '@core/adapters';

async function* textOf(res: NetResponse): AsyncIterable<string> {
  if (res.textStream) yield* res.textStream();
  else yield await res.text();
}

/** Lines of a streamed body, without line breaks or blank lines. */
export async function* streamLines(res: NetResponse): AsyncIterable<string> {
  let buffer = '';
  for await (const piece of textOf(res)) {
    buffer += piece;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) yield line;
  }
  if (buffer.trim()) yield buffer;
}

/** One JSON object per line (Ollama). */
export async function* streamJsonLines<T>(res: NetResponse): AsyncIterable<T> {
  for await (const line of streamLines(res)) yield JSON.parse(line) as T;
}

/** The JSON payloads of a server-sent event stream (OpenAI-style and Anthropic). */
export async function* streamSse<T>(res: NetResponse): AsyncIterable<T> {
  for await (const line of streamLines(res)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice('data:'.length).trim();
    if (data === '[DONE]') return;
    yield JSON.parse(data) as T;
  }
}

/** Drops `<think>` sections that some local models write into the reply, finished or not. */
export function withoutThinking(text: string): string {
  return text.replace(/^\s*<think>[\s\S]*?(<\/think>\s*|$)/i, '').trimStart();
}
