// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.

/**
 * The fewest tokens worth timing. A one-word answer is written in a few
 * thousandths of a second, and dividing by that gives a speed nobody gets.
 */
export const MIN_TIMED_TOKENS = 8;

/**
 * How fast a reply was written, in tokens a second, from the counts Ollama ends
 * it with. Reading the prompt is not in that time. Null when it was not timed.
 */
export function readReplySpeed(event: unknown): number | null {
  const { evalTokens, evalNanos } = (event ?? {}) as { evalTokens?: unknown; evalNanos?: unknown };
  if (typeof evalTokens !== "number" || typeof evalNanos !== "number") return null;
  if (!(evalTokens >= MIN_TIMED_TOKENS) || !(evalNanos > 0)) return null;
  const speed = evalTokens / (evalNanos / 1e9);
  return Number.isFinite(speed) ? speed : null;
}

/** "42 tok/s", or "4.2 tok/s" under ten. Null for a reply that carries no speed. */
export function speedText(tokensPerSecond: unknown, locale?: string): string | null {
  if (typeof tokensPerSecond !== "number" || !Number.isFinite(tokensPerSecond) || tokensPerSecond <= 0) return null;
  const digits = tokensPerSecond < 10 ? 1 : 0;
  return `${tokensPerSecond.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })} tok/s`;
}
