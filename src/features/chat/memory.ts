import type { AiProviderId } from '@core/types';
import type { SummaryExchange } from '@features/summarize';

const MAX_ENTRIES = 8;
/** Model servers drop what they have read after minutes, so older prompts are not worth keeping. */
const MAX_AGE_MS = 30 * 60_000;

/** The last summary prompts, exactly as sent. Chat repeats them so the model can reuse its cache. */
export interface ExchangeMemory {
  remember(exchange: SummaryExchange): void;
  recall(
    targetKind: string,
    targetId: string,
    model: { provider: AiProviderId; model: string },
  ): SummaryExchange | undefined;
}

export function createExchangeMemory(now: () => number): ExchangeMemory {
  const entries = new Map<string, { at: number; exchange: SummaryExchange }>();
  const keyOf = (kind: string, id: string) => `${kind}:${id}`;
  return {
    remember(exchange) {
      const key = keyOf(exchange.targetKind, exchange.targetId);
      entries.delete(key);
      entries.set(key, { at: now(), exchange });
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    },
    recall(targetKind, targetId, wanted) {
      const entry = entries.get(keyOf(targetKind, targetId));
      if (!entry || now() - entry.at > MAX_AGE_MS) return undefined;
      const { exchange } = entry;
      return exchange.provider === wanted.provider && exchange.model === wanted.model
        ? exchange
        : undefined;
    },
  };
}
