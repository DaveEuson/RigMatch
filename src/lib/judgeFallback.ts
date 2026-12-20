// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Answers a judge was asked to mark and could not, so RigMatch's own rules
 * scored them. Each such answer carries its judgeIssue (unreachable, empty,
 * or unreadable), and nothing showed it: a run set up with two judges could
 * rise from 94.0 to 96.3 on rules alone, and read as judged.
 */
import type { BenchmarkPromptResult } from '../types.ts';

type Prompt = Pick<BenchmarkPromptResult, 'judgeIssue' | 'scoredBy'>;

/** Marked by rules because no judge's mark could be used. One judge marking it alone is still judged. */
export function judgeFellBack(prompt: Prompt): boolean {
  return Boolean(prompt.judgeIssue) && prompt.scoredBy !== 'judge';
}

/** One sentence for a run whose judges could not mark some answers, or null. */
export function judgeFallbackNote(prompts: Prompt[], model?: string): string | null {
  const count = prompts.filter(judgeFellBack).length;
  if (count === 0) return null;
  const whose = model ? `${model}'s` : 'these';
  return count === prompts.length
    ? `The judges could not mark any of ${whose} answers, so RigMatch's own rules scored all ${count}.`
    : `The judges could not mark ${count} of ${whose} ${prompts.length} answers, so RigMatch's own rules scored ${count === 1 ? 'that one' : 'those'}.`;
}
