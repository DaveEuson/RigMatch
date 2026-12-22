// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Answers a judge was asked to mark and could not. Each carries its judgeIssue
 * (unreachable, empty, or unreadable), and nothing showed it: a run set up
 * with two judges could rise from 94.0 to 96.3 on rules alone, and read as
 * judged. A rule marks the ones it can. The rest, the open answers only a
 * judge can mark, count at the average of the answers the judges did mark,
 * or, when they marked none, are left out (electron/benchmarkTotals.cjs).
 */
import type { BenchmarkPromptResult } from '../types.ts';

type Prompt = Pick<BenchmarkPromptResult, 'judgeIssue' | 'scoredBy'>;

/** Marked by rules because no judge's mark could be used. One judge marking it alone is still judged. */
export function judgeFellBack(prompt: Prompt): boolean {
  return Boolean(prompt.judgeIssue) && prompt.scoredBy !== 'judge';
}

/** What happened to a run's answers its judges could not mark, in a sentence or three, or null. */
export function judgeFallbackNote(prompts: Prompt[], model?: string): string | null {
  const fell = prompts.filter(judgeFellBack);
  if (fell.length === 0) return null;
  const whose = model ? `${model}'s` : 'these';
  const sentences = [prompts.length === 1
    ? `The judges could not mark ${model ? `${model}'s` : 'the'} only answer.`
    : fell.length === prompts.length
      ? `The judges could not mark any of ${whose} ${prompts.length} answers.`
      : `The judges could not mark ${fell.length} of ${whose} ${prompts.length} answers.`];
  const ruled = fell.filter((prompt) => prompt.scoredBy === 'heuristic').length;
  const missed = fell.length - ruled;
  // "They" when the sentence covers every answer the judges missed, a number when it is some of them.
  const who = (count: number, one: string, many: string) => (count === fell.length
    ? (count === 1 ? `It ${one}` : `They ${many}`)
    : `${count} ${count === 1 ? one : many}`);
  if (ruled > 0) {
    sentences.push(ruled === fell.length
      ? `RigMatch's own rules marked ${ruled === 1 ? 'it' : 'them'}.`
      : `RigMatch's own rules marked ${ruled}.`);
  }
  if (missed > 0) {
    sentences.push(prompts.some((prompt) => prompt.scoredBy === 'judge')
      ? `${who(missed, 'counts', 'count')} at the average of the answers the judges did mark.`
      : `${who(missed, 'is', 'are')} left out of answer quality. Run the test again for a full score.`);
  }
  return sentences.join(' ');
}
