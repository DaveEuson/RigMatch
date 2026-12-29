// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Collapse size/quant variants of the same model into one wizard card.
 *
 * The Simple Mode Pick grid rendered every variant as its own near-identical
 * card — the first outside review's top confusion: "many versions of Gemma 4...
 * I don't know how these parameters/differences work". A beginner can't choose
 * between `:e2b` and `:2b` on information they don't have, so the wizard now
 * makes that call and says so on the card. Advanced Mode keeps every variant.
 *
 * Kept dependency-free so Node can import it directly for tests, like
 * runHistory.ts.
 */

import { beginnerRank, type BeginnerGoal } from './beginnerPicks.ts';

type FitRanked = {
  row: { displayName?: string; installed?: boolean; sizeGb: number | null };
  fit: { tone: string };
};

/** Whether it runs well, before anything else: both of these do. */
const COMFORT_RANK: Record<string, number> = { 'sweet-spot': 0, good: 0, tight: 1 };
const FIT_RANK: Record<string, number> = { 'sweet-spot': 0, good: 1, tight: 2 };

/**
 * The Pick grid's order: models that run well, and among those the ones
 * already on this computer, then the ones worth recommending for this goal
 * (beginnerPicks.ts), then the best fit and the largest.
 *
 * Installed came after the exact fit tone, so a phi4 that ran well sat below
 * dozens of downloads. And with only size left to separate the rest, the first
 * cards were Llama 2 and Vicuna: a 13B model from 2023 is bigger than most
 * good 9B ones. Size still decides within a family, so a capable GPU is
 * steered to more model; ascending size once put phi3:mini on top of a 24 GB
 * card.
 */
export function compareForWizard(a: FitRanked, b: FitRanked, goal: BeginnerGoal = 'all'): number {
  return (COMFORT_RANK[a.fit.tone] ?? 9) - (COMFORT_RANK[b.fit.tone] ?? 9)
    || Number(Boolean(b.row.installed)) - Number(Boolean(a.row.installed))
    || beginnerRank(a.row.displayName ?? '', goal) - beginnerRank(b.row.displayName ?? '', goal)
    || (FIT_RANK[a.fit.tone] ?? 9) - (FIT_RANK[b.fit.tone] ?? 9)
    || (b.row.sizeGb ?? 0) - (a.row.sizeGb ?? 0);
}

type VariantLike = {
  /** Friendly display name — the grouping key ("Gemma4", "Qwen2.5-coder"). */
  name: string;
  row: { displayName: string; installed?: boolean };
};

/**
 * One entry per `name`, annotated with how many siblings it stands in for.
 *
 * `models` must arrive best-first (the wizard sorts by fit tone, then largest
 * size that fits): the first variant seen under a name is the right default.
 * Two overrides, in order:
 *  - a variant the user already shortlisted must represent the card, or it
 *    would render unpicked while sitting in the lineup tray;
 *  - an installed variant beats one that needs a download.
 *
 * Insertion order is preserved, so each name holds the position of its best
 * variant — families can no longer interleave ("Mistral-nemo break the
 * in-order", same review).
 */
export function collapseModelVariants<T extends VariantLike>(
  models: T[],
  shortlistedIds: Set<string>,
): Array<T & { variantCount?: number; sizes?: T[] }> {
  const pickPriority = (m: T) =>
    shortlistedIds.has(m.row.displayName) ? 0 : m.row.installed ? 1 : 2;

  const grouped = new Map<string, { best: T; sizes: T[] }>();
  for (const model of models) {
    const entry = grouped.get(model.name);
    if (!entry) {
      grouped.set(model.name, { best: model, sizes: [model] });
      continue;
    }
    entry.sizes.push(model);
    if (pickPriority(model) < pickPriority(entry.best)) entry.best = model;
  }

  return [...grouped.values()].map(({ best, sizes }) =>
    sizes.length > 1 ? { ...best, variantCount: sizes.length, sizes } : best);
}
