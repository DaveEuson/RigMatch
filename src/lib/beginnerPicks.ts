// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Which models a newcomer sees first, and which should never lead.
 *
 * Size and fit say what a PC can run, not what is worth running: ordered by
 * size alone, Simple Mode opened on Llama 2 and Vicuna, and "Choose for me"
 * queued a medical model. This is the judgement the numbers cannot make.
 *
 * Kept dependency-free so Node can import it directly for tests.
 */

/** Simple Mode's goals, as far as they change the order ("all" is Show everyone). */
export type BeginnerGoal = 'all' | 'talk' | 'write' | 'code' | 'read-image' | 'hear' | (string & {});

/**
 * Current general-purpose families from makers with a track record, the most
 * downloaded on ollama.com first (checked 2026-12-28), and long enough to fill
 * the first screen of Pick. Neighbours differ in maker, because "Choose for me"
 * takes the first three and a show between three near-twins says little.
 *
 * tests/beginnerPicks.test.mjs fails when one leaves the catalog, or when a
 * newer generation that runs on a common PC arrives, so refreshing the catalog
 * for a release is what prompts a look at this list.
 */
const GENERAL = [
  'gemma4', 'qwen3.5', 'ministral-3', 'granite4.2', 'gpt-oss', 'phi4', 'llama3.2', 'olmo-3', 'nemotron-3-nano', 'phi4-mini',
];

export const RECOMMENDED_FAMILIES = {
  chat: GENERAL,
  code: ['qwen3-coder', 'devstral-small-2', 'qwen3.5', 'gemma4', 'qwen2.5-coder', 'granite4.2', 'gpt-oss', 'phi4', 'phi4-mini'],
  vision: ['gemma4', 'qwen3.5', 'ministral-3', 'qwen3-vl', 'gemma3'],
};

const familyOf = (model: string) => (model || '').toLowerCase().split('/').pop()!.split(':')[0];

/** On the general list: able to chat, summarise and write. */
export function isRecommendedGeneral(model: string): boolean {
  return GENERAL.includes(familyOf(model));
}

/** Made to write or complete code. The point of the coding goal, and a poor guest at any other. */
const CODE_FAMILY = /code|coder|devstral/i;

/** Made for one subject. Each answers everyday questions worse than a general model its size. */
const SUBJECT_FAMILIES: Array<[RegExp, string]> = [
  [/medllama|medgemma|meditron/i, 'Medical topics, not everyday chat'],
  [/translategemma/i, 'Translating between languages'],
  [/sql/i, 'Writing database queries'],
  [/math/i, 'Maths problems'],
  [/nexusraven|firefunction|tool-use/i, 'Calling other programs, not chatting'],
];

/** What a one-job model is for, in plain words, or null for a general one. */
export function nicheLine(model: string): string | null {
  const family = familyOf(model);
  const subject = SUBJECT_FAMILIES.find(([pattern]) => pattern.test(family));
  if (subject) return subject[1];
  return CODE_FAMILY.test(family) ? 'Writing and fixing code' : null;
}

/** Whether a model was made for one job, and this goal is not that job. */
export function isNicheModel(model: string, goal: BeginnerGoal = 'all'): boolean {
  const family = familyOf(model);
  if (SUBJECT_FAMILIES.some(([pattern]) => pattern.test(family))) return true;
  return goal !== 'code' && CODE_FAMILY.test(family);
}

/** Lower is shown sooner: the list in its order, then other general models, then specialists. */
export function beginnerRank(model: string, goal: BeginnerGoal = 'all'): number {
  const list = goal === 'code' ? RECOMMENDED_FAMILIES.code
    : goal === 'read-image' ? RECOMMENDED_FAMILIES.vision
      : RECOMMENDED_FAMILIES.chat;
  const place = list.indexOf(familyOf(model));
  if (place >= 0) return place;
  return isNicheModel(model, goal) ? list.length + 1 : list.length;
}
