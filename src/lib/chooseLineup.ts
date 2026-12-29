// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { ModelRow } from '../types';

/**
 * The most "Choose for me" will queue to download, in GB.
 *
 * It used to fill the lineup with the five largest models that fit, from the
 * whole catalog: on a 12 GB card that was 56 GB of downloads, hours on a home
 * connection, for the person who had just said they did not know what to pick.
 * About 20 GB is under half an hour at 100 Mbit/s.
 */
export const CHOOSE_FOR_ME_DOWNLOAD_GB = 20;

/**
 * Built to label text rather than talk: safety classifiers (llama-guard3,
 * granite4.1-guardian, shieldgemma, gpt-oss-safeguard) answer "safe" or
 * "unsafe", and document readers (deepseek-ocr, glm-ocr) turn a page into
 * text. They headed Simple Mode's list on a 12 GB card, as "Everyday
 * questions and chat". Advanced Mode still lists them; a newcomer's lineup
 * leaves them out. "ocr" must end the word, so a name like "socrates" passes.
 */
export function isSpecialistModel(model: string): boolean {
  // Also a function-calling model (functiongemma), a yes/no fact checker
  // (bespoke-minicheck), and two that only convert or extract (reader-lm,
  // nuextract): each answers a show's questions in its own format. molmoweb2
  // drives a browser through its maker's Chrome extension.
  return /ocr(?![a-z])|guard|shieldgemma|functiongemma|minicheck|reader-lm|nuextract|molmoweb/i.test(model || '');
}

/** `sizes`: every size of the family that fits, best first (collapseModelVariants). */
type Card = { row: Pick<ModelRow, 'installed' | 'sizeGb'>; sizes?: Card[] };

/** How many contestants "Choose for me" seats when it has to download them. */
const CHOOSE_FOR_ME_FIELD = 3;

/**
 * A lineup from the cards the person is looking at, in the order shown.
 *
 * Models already on the PC come first, since they cost nothing; with three
 * there, nothing is downloaded. Otherwise it takes the biggest models that
 * still seat three within the budget: cards in screen order up to a size
 * cap, stopping at the first that would pass the budget, with the cap
 * lowered until three fit. It used to skip on to whatever still fitted,
 * which on a 24 GB card or bigger filled the lineup with the smallest card
 * in the list, a 270M or 360M model set up to lose.
 *
 * A family whose card is over the cap comes in at its largest size under it. It
 * used to be passed over, so on a big machine, where each card is a family's
 * 20 GB size, the coding lineup was phi4, phi4-mini and dolphincoder.
 */
export function chooseLineup<T extends Card>(cards: T[], max = 5, min = 2, budgetGb = CHOOSE_FOR_ME_DOWNLOAD_GB): T[] {
  const installed = cards.filter((card) => card.row.installed).slice(0, max);
  const want = Math.min(max - installed.length, Math.max(CHOOSE_FOR_ME_FIELD, min) - installed.length);
  if (want <= 0) return installed;
  const toGet = cards.filter((card) => !card.row.installed);
  const size = (card: T) => card.row.sizeGb ?? 0;
  const upTo = (cap: number) => {
    const picked: T[] = [];
    let total = 0;
    for (const family of toGet) {
      const card = size(family) <= cap ? family : family.sizes?.find((other) => size(other as T) <= cap) as T | undefined;
      if (!card) continue;
      if (picked.length >= max - installed.length || total + size(card) > budgetGb) break;
      picked.push(card);
      total += size(card);
    }
    return picked;
  };
  let best: T[] = [];
  for (const cap of [...new Set(toGet.flatMap((card) => [card, ...(card.sizes ?? []) as T[]]).map(size))].sort((a, b) => b - a)) {
    const picked = upTo(cap);
    if (picked.length >= want) return [...installed, ...picked];
    if (picked.length > best.length) best = picked;
  }
  // Nothing seats three within the budget: as many as do, and when that is
  // under `min`, the smallest cards make up the number. A show needs two.
  const picks = [...installed, ...best];
  if (picks.length < min) {
    picks.push(...toGet.filter((card) => !picks.includes(card)).sort((a, b) => size(a) - size(b)).slice(0, min - picks.length));
  }
  return picks;
}
