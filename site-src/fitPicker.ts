// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * What the site's "What can my PC run?" page knows, apart from drawing it.
 *
 * The grades are rigmatch-fit's own (cli/fitCheck.ts), so the page, the
 * command line and the app give one PC the same answer. A grade reads a card's
 * memory and a Mac's chip, not the card's name, so the list below only has to
 * get the memory right; "By memory" covers any card it does not name.
 */
import { catalogFor, inDefaultList, rankModels, type RankedModel } from '../cli/fitCheck.ts';

export type Card = { id: string; label: string; group: string } & (
  | { kind: 'card'; vramGb: number }
  | { kind: 'mac'; chip: string }
  | { kind: 'none' }
);
export type Choice = { card: string; ramGb: number };

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** "RTX 4060 Ti" sold with two memory sizes is listed once for each. */
const cards = (group: string, list: Array<[string, ...number[]]>): Card[] => list.flatMap(([name, ...sizes]) => sizes.map((vramGb): Card => ({
  id: sizes.length > 1 ? `${slug(name)}-${vramGb}` : slug(name),
  label: `${name} (${vramGb} GB)`,
  group,
  kind: 'card',
  vramGb,
})));

export const CARDS: Card[] = [
  ...cards('NVIDIA', [
    ['RTX 5090', 32], ['RTX 5080', 16], ['RTX 5070 Ti', 16], ['RTX 5070', 12], ['RTX 5060 Ti', 16, 8], ['RTX 5060', 8], ['RTX 5050', 8],
    ['RTX 4090', 24], ['RTX 4080 SUPER', 16], ['RTX 4080', 16], ['RTX 4070 Ti SUPER', 16], ['RTX 4070 Ti', 12], ['RTX 4070 SUPER', 12], ['RTX 4070', 12],
    ['RTX 4060 Ti', 16, 8], ['RTX 4060', 8],
    ['RTX 3090 Ti', 24], ['RTX 3090', 24], ['RTX 3080 Ti', 12], ['RTX 3080', 12, 10], ['RTX 3070 Ti', 8], ['RTX 3070', 8], ['RTX 3060 Ti', 8], ['RTX 3060', 12, 8], ['RTX 3050', 8, 6],
    ['RTX 2080 Ti', 11], ['RTX 2080', 8], ['RTX 2070', 8], ['RTX 2060 SUPER', 8], ['RTX 2060', 6],
    ['GTX 1660', 6], ['GTX 1650', 4], ['GTX 1080 Ti', 11], ['GTX 1080', 8], ['GTX 1070', 8], ['GTX 1060', 6],
  ]),
  ...cards('AMD', [
    ['RX 9070 XT', 16], ['RX 9070', 16], ['RX 9060 XT', 16, 8],
    ['RX 7900 XTX', 24], ['RX 7900 XT', 20], ['RX 7900 GRE', 16], ['RX 7800 XT', 16], ['RX 7700 XT', 12], ['RX 7600 XT', 16], ['RX 7600', 8],
    ['RX 6900 XT', 16], ['RX 6800 XT', 16], ['RX 6800', 16], ['RX 6700 XT', 12], ['RX 6600 XT', 8], ['RX 6600', 8],
  ]),
  ...cards('Intel', [['Arc B580', 12], ['Arc B570', 10], ['Arc A770', 16, 8], ['Arc A750', 8]]),
  ...[['mac', 'M-series', 'Apple M'], ['mac-pro', 'M-series Pro', 'Apple M Pro'], ['mac-max', 'M-series Max', 'Apple M Max'], ['mac-ultra', 'M-series Ultra', 'Apple M Ultra']]
    .map(([id, label, chip]): Card => ({ id, label: `Mac, ${label} chip`, group: 'Mac', kind: 'mac', chip })),
  { id: 'none', label: 'No graphics card, or built-in graphics', group: 'Something else', kind: 'none' },
  ...[4, 6, 8, 10, 12, 16, 20, 24, 32, 48].map((vramGb): Card => ({ id: `mem-${vramGb}`, label: `Any card with ${vramGb} GB`, group: 'Something else', kind: 'card', vramGb })),
];

export const RAM_SIZES = [8, 16, 24, 32, 48, 64, 96, 128];

/** Every model, best first, for a PC. On a Mac the memory is one pool, and the downloads are the Mac's. */
export function rankFor({ card: id, ramGb }: Choice): RankedModel[] {
  const card = CARDS.find((each) => each.id === id);
  if (!card) return [];
  if (card.kind === 'mac') {
    return rankModels(catalogFor({ platform: 'darwin', arch: 'arm64' }), { gpu: card.chip, vramGb: ramGb, ramGb, unifiedMemory: true });
  }
  const catalog = catalogFor({ platform: 'win32', arch: 'x64' });
  return card.kind === 'none'
    ? rankModels(catalog, { gpu: card.label, vramGb: 0, ramGb, unifiedMemory: false, noGpu: true })
    : rankModels(catalog, { gpu: card.label, vramGb: card.vramGb, ramGb, unifiedMemory: false });
}

const familyOf = (model: RankedModel) => model.row.name.split(':')[0];

/** The models to try first: general chat models that run here, each family's best size only. */
export function pickBest(ranked: RankedModel[]): RankedModel[] {
  const seen = new Set<string>();
  return ranked.filter((model) => inDefaultList(model) && !seen.has(familyOf(model)) && Boolean(seen.add(familyOf(model))));
}

const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Every model whose name has the words in it, however they are spaced: "Llama 3.3" finds llama3.3:70b. */
export function searchModels(ranked: RankedModel[], query: string): RankedModel[] {
  const wanted = letters(query);
  return wanted ? ranked.filter((model) => letters(model.row.name).includes(wanted)) : [];
}

/**
 * The card a browser's WebGL renderer names, or null. A name sold with two
 * memory sizes is taken as the smaller, and a laptop chip is never guessed:
 * a laptop RTX 4070 has 8 GB where the desktop card has 12.
 */
export function guessCard(renderer: string): string | null {
  if (/laptop|mobile|max-q/i.test(renderer)) return null;
  const mac = renderer.match(/\bApple M\d+(?: (Pro|Max|Ultra))?\b/);
  if (mac) return mac[1] ? `mac-${mac[1].toLowerCase()}` : 'mac';
  const text = renderer.replace(/\((?:R|TM)\)/gi, '').toLowerCase();
  const nameOf = (card: Card) => card.label.replace(/ \(.*$/, '').toLowerCase();
  const found = CARDS
    .filter((card) => card.kind === 'card' && card.group !== 'Something else' && new RegExp(`\\b${nameOf(card)}\\b`).test(text))
    .sort((a, b) => nameOf(b).length - nameOf(a).length || (a.kind === 'card' && b.kind === 'card' ? a.vramGb - b.vramGb : 0));
  return found[0]?.id ?? null;
}

export function readChoice(query: string): { card: string | null; ramGb: number | null } {
  const params = new URLSearchParams(query);
  const card = params.get('card');
  const ramGb = Number(params.get('ram'));
  return { card: CARDS.some((each) => each.id === card) ? card : null, ramGb: RAM_SIZES.includes(ramGb) ? ramGb : null };
}

export const writeChoice = ({ card, ramGb }: Choice) => new URLSearchParams({ card, ram: String(ramGb) }).toString();
