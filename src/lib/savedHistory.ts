// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { isBenchmarkResult, isPlaceholderBenchmark, isTestedModelScore, keepValidEntries, upsertBenchmarkResults } from './modelCatalog.ts';
import { withCurrentTotal } from './balance.ts';
import { rerankSaved } from './runReports.ts';
import { upsertModelScores } from './scoring.ts';
import type { BenchmarkResult, TestedModelScore } from '../types';

export type SavedScores = {
  benchmark: BenchmarkResult | null;
  benchmarkByModel: Record<string, BenchmarkResult>;
  modelScores: Record<string, TestedModelScore>;
};

/**
 * The scores in a saved history, or null when it holds none.
 *
 * A benchmark with no questions is the empty stand-in the screen shows after
 * "Clear all scores" or "Clear all data". It was saved like a result, and on
 * the next launch it was turned back into one: a 0.0 / N/A score that read as
 * tested, could be crowned Top Match, and was offered for deletion at close.
 */
export function restoreSavedScores(parsed: { benchmark?: unknown; benchmarkByModel?: unknown; modelScores?: unknown }): SavedScores | null {
  // Per entry: one bad row used to discard every saved score, and the next
  // save wrote the empty state over the file.
  const withPrompts = (result: BenchmarkResult): BenchmarkResult => (
    Array.isArray(result.prompts) ? result : { ...result, prompts: [] }
  );
  const restored = (result: BenchmarkResult): BenchmarkResult => {
    const full = withPrompts(result);
    return { ...full, scores: withCurrentTotal(full.scores) };
  };
  const isResult = (value: unknown): value is BenchmarkResult => isBenchmarkResult(value) && !isPlaceholderBenchmark(withPrompts(value));
  const benchmark = isResult(parsed.benchmark) ? restored(parsed.benchmark) : null;
  const keptByModel = keepValidEntries(parsed.benchmarkByModel, isResult);
  const keptScores = keepValidEntries(parsed.modelScores, isTestedModelScore);
  const hasByModel = keptByModel !== null && Object.keys(keptByModel).length > 0;
  const hasScores = keptScores !== null && Object.keys(keptScores).length > 0;
  // Nothing usable saved (no benchmark, no per-model results, no scores) — ignore.
  if (!benchmark && !hasByModel && !hasScores) return null;

  const benchmarkByModel = hasByModel
    ? upsertBenchmarkResults({}, Object.values(keptByModel as Record<string, BenchmarkResult>).map(restored))
    : benchmark ? upsertBenchmarkResults({}, [benchmark]) : {};
  const modelScores = hasScores
    ? Object.fromEntries(Object.entries(keptScores as Record<string, TestedModelScore>).map(([key, score]) => [key, withCurrentTotal(score)]))
    : upsertModelScores({}, Object.values(benchmarkByModel));
  return { benchmark, benchmarkByModel, modelScores };
}

/** The last show as saved, ranked with its totals as they are now. */
export function restoreShow<T extends { winner: string; results: TestedModelScore[] }>(show: T): T {
  return { ...show, ...rerankSaved(show.winner, show.results) };
}
