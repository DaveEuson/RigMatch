// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * One fit grade per model, before any show is run.
 *
 * The Models list knew four things about a model nobody had tested yet — does
 * it fit, roughly how fast it will be, how much room it leaves for a long
 * chat, and how much model it is — and showed them as a size, a fit pill and
 * "Not tested". A newcomer had to combine those in their head. This does it
 * once, here, so the list, the model page and the command-line fit check
 * (cli/) all say the same thing.
 *
 * It is called the Fit grade, on its own A–F scale, and deliberately not a
 * forecast of the Match Score. The Match Score is mostly answer quality and
 * reliability measured in a show, which nothing can predict from a file size,
 * and its speed and fit parts are measured in the show too. The Fit grade answers the question asked
 * before a show: how good a pick is this model for this computer. Different
 * letters (no S, no B+) keep the two from being read as one number.
 *
 * Every number here is a rule of thumb unless a test on this PC replaced it,
 * and the explanation says which, on the same rule as runEstimates.ts.
 */

import type { BenchmarkResult, ModelRow, TestedModelScore } from '../types';
import {
  USABLE_VRAM_MIN_GB, canGenerateText, getHardwareFit, getModelCapabilities, getModelScore, getParamSortValue, isEmbeddingModel,
  type CapabilityBearing, type HardwareFit,
} from './modelCatalog.ts';
import { formatGb } from './format.ts';
import { scoreDrift } from './scoring.ts';

export type FitGradeLetter = 'A' | 'B' | 'C' | 'D' | 'F' | '?';

export type FitGrade = {
  letter: FitGradeLetter;
  /** 0–100, for ranking. Null when the model cannot be graded. */
  points: number | null;
  /** The fit it is built on, exactly as the Size column shows it. */
  fit: HardwareFit;
  /** llmfit's three-way answer, for scripts. */
  verdict: 'runs-well' | 'barely-runs' | 'wont-fit' | 'unknown';
  /** Graphics memory left after the model loads, in GB. */
  spareGb: number | null;
  tokensPerSecond: number | null;
  speedSource: 'measured' | 'this-pc' | 'estimate' | null;
  /** Each part of the explanation, in order: fit, speed, answers, chat room. */
  reasons: string[];
  /** The reasons as one line: "Fits in your graphics memory with 3 GB spare · about 40 words a second · strong for its size". */
  summary: string;
  /**
   * About how many words of chat fit in the memory the model leaves free,
   * with the cache Ollama runs (kvCache). Null where nothing measures it: on
   * the processor, or for a model that spills past the card.
   */
  chatWords?: number | null;
  /** The same with Ollama's 8-bit cache, only where the cache is f16 and chat room is short. */
  chatWords8bit?: number | null;
};

/** The KV cache types Ollama offers (OLLAMA_KV_CACHE_TYPE). */
export type KvCacheType = 'f16' | 'q8_0' | 'q4_0';
/** Each type's memory beside f16, per Ollama's FAQ: q8_0 about half, q4_0 about a quarter. */
const KV_CACHE_SHARE: Record<KvCacheType, number> = { f16: 1, q8_0: 0.5, q4_0: 0.25 };

export type GradeHardware = {
  vramGb: number;
  /** Apple Silicon or a Jetson: the graphics memory is system memory. */
  unifiedMemory?: boolean;
  /** The graphics card or chip's name, which sets a Mac's memory speed ("Apple M3 Max"). */
  gpu?: string;
  /** System memory, which decides whether a mixture of experts can spill into it. */
  ramGb?: number;
  /** There is no graphics card (--vram 0), rather than none found: only the wording differs. */
  noGpu?: boolean;
  /**
   * Two or more cards that split a model between them (pooledCards in
   * electron/systemProfile.cjs): vramGb is what they hold together, and these
   * are how many there are and the biggest one's own memory.
   */
  cardCount?: number;
  cardVramGb?: number;
  /** The cards' one name, as a score made on them is stamped (gpuCardsName); gpu is then the first card alone. */
  cardsName?: string;
  /** The KV cache the local Ollama runs (ollamaSettings.cjs); f16, its default, when not given. */
  kvCache?: KvCacheType;
};

/** The card figures a grade needs from a profile's list of cards; nothing for one card. */
export function cardSplit(cards: ReadonlyArray<{ model: string; vramGb: number }> | undefined): Pick<GradeHardware, 'cardCount' | 'cardVramGb' | 'cardsName'> {
  return cards && cards.length > 1
    ? { cardCount: cards.length, cardVramGb: Math.max(...cards.map((card) => card.vramGb)), cardsName: gpuCardsName({ model: cards[0].model, cards }) }
    : {};
}

/**
 * The biggest single card's memory: what one card holds, for what runs on one
 * card (ComfyUI, the Speed score) and for stamps that name a card. On one card
 * or shared memory it is vramGb.
 */
export function largestCardGb(gpu: { vramGb: number; cards?: ReadonlyArray<{ vramGb: number }> }): number {
  return gpu.cards && gpu.cards.length > 1 ? Math.max(...gpu.cards.map((card) => card.vramGb)) : gpu.vramGb;
}

/** The card's name, or the cards' where several split models: "2 × RTX 3090", "RTX 5080 + RTX 5070". */
export function gpuCardsName(gpu: { model: string; cards?: ReadonlyArray<{ model: string }> }): string {
  const cards = gpu.cards ?? [];
  if (cards.length < 2) return gpu.model;
  const models = [...new Set(cards.map((card) => card.model))];
  return models.length === 1 ? `${cards.length} × ${models[0]}` : cards.map((card) => card.model).join(' + ');
}

/** A model bigger than any one card, held by several: Ollama splits it across them. */
function splitAcrossCards(row: Pick<GradeRow, 'sizeGb'>, hardware: GradeHardware): boolean {
  return Boolean(hardware.cardCount && hardware.cardCount > 1 && hardware.cardVramGb
    && (row.sizeGb ?? 0) > hardware.cardVramGb && (row.sizeGb ?? 0) <= hardware.vramGb);
}

export type GradeEvidence = {
  /** This model's own saved score on this computer. */
  score?: Pick<TestedModelScore, 'sobriety' | 'tokensPerSecond'>;
  /** Measured speed from a benchmark, when there is no saved score. */
  tokensPerSecond?: number | null;
  /** How fast this PC reads model weights, from rigBandwidth(). */
  bandwidthGbps?: number | null;
};

export type GradeRow = Pick<ModelRow, 'params' | 'sizeGb' | 'fitOverride'> & CapabilityBearing & {
  name: string;
  generationKind?: ModelRow['generationKind'];
  /** How the installed copy was squeezed, as Ollama or LM Studio names it ("Q4_K_M", "Q2_0", "4bit"). */
  quantization?: string;
  /** The size a "latest" row is (ollamaCatalog.cjs latestSizeTag): "20b" for gpt-oss:latest. */
  sizeTag?: string;
};

/**
 * Effective memory speed, in GB of weights read per second, by kind of GPU.
 *
 * Generating a word means reading the whole model once, so speed is about
 * memory bandwidth divided by model size. These are roughly 60% of each
 * class's rated bandwidth (an RTX 4070 is rated 504 GB/s and runs an 8B
 * model at 60-70 words a second). Bigger cards have faster memory, which is
 * the only reason VRAM stands in for the card here: the name is not parsed.
 */
const GPU_BANDWIDTH_GBPS: Array<{ minVramGb: number; gbps: number }> = [
  { minVramGb: 20, gbps: 600 },
  { minVramGb: 14, gbps: 420 },
  { minVramGb: 10, gbps: 300 },
  { minVramGb: 6, gbps: 220 },
  { minVramGb: 0, gbps: 120 },
];
/**
 * AMD Strix Halo (Ryzen AI Max, Radeon 8050S / 8060S), named as Windows and
 * lspci name it. The same chips gpuContention.cjs counts as shared memory.
 */
const AMD_SHARED_CHIP = /strix\s+halo|\bradeon(?:\(tm\))?\s+80[56]0s\b|ryzen\s+ai\s+max/i;

/**
 * The same for shared memory, by chip: about 70% of each one's rated memory
 * speed. A base M-series chip is rated 100–120 GB/s, a Pro 150–275, a Max
 * 300–550 and an Ultra 800, so one figure for every Mac made a Max look four
 * times slower than it is. Jetsons and DGX Spark are named the same way.
 */
const UNIFIED_BANDWIDTH_GBPS: Array<{ chip: RegExp; gbps: number }> = [
  // First, so "Ryzen AI Max" is not read as an Apple Max. 256 GB/s rated.
  { chip: AMD_SHARED_CHIP, gbps: 180 },
  { chip: /\bultra\b/i, gbps: 650 },
  { chip: /\bmax\b/i, gbps: 330 },
  { chip: /\bpro\b/i, gbps: 180 },
  { chip: /\bgb10\b|dgx spark/i, gbps: 200 },
  { chip: /\bagx\b/i, gbps: 140 },
];
/** A base Apple chip, a Jetson Orin Nano or NX, or a chip with no name. */
const UNIFIED_BASE_GBPS = 90;
/** Dual-channel DDR4/DDR5, for whatever spills out of graphics memory or runs on the processor. */
const SYSTEM_RAM_GBPS = 35;
/** The share of a Mac's memory a model can use, as videoFit.ts sizes it. */
const UNIFIED_USABLE_SHARE = 0.7;
/**
 * A split costs a little speed: each word passes from one card to the next.
 * A judgment: layer splits run near one card's speed, not the sum of both.
 */
const SPLIT_SPEED_SHARE = 0.9;
/**
 * Past this share, a model leaves the system too little to run beside it and
 * macOS has to swap: a D at best, and not a recommendation. A judgment, not a
 * measurement. Before it, a 15.8 GB model on a 16 GB Mac was a recommended C.
 */
const UNIFIED_CROWDED_SHARE = 0.85;

/**
 * How much of a shared pool a model can have, and past what share it
 * crowds the system. A Mac's or Jetson's figure is all of its memory, so a
 * model gets about 70% of it. An AMD Strix Halo's is a limit the owner set
 * (the carve-out on Windows, carve-out plus GTT on Linux) and the rest of
 * the memory stays the system's, so a model can have all of it.
 */
export function sharedPoolShares(hardware: Pick<GradeHardware, 'gpu'>): { usable: number; crowded: number } {
  return AMD_SHARED_CHIP.test(hardware.gpu ?? '')
    ? { usable: 1, crowded: 1 }
    : { usable: UNIFIED_USABLE_SHARE, crowded: UNIFIED_CROWDED_SHARE };
}
const TOKENS_PER_WORD = 4 / 3;
/**
 * Past this, a small model is held back by the work per word rather than by
 * memory: qwen3:0.6b does not run at the 600 a second its size implies.
 */
const MAX_ESTIMATED_TOKENS_PER_SECOND = 200;
/** Picking experts for every word costs time, so a mixture runs slower than its active size alone suggests. */
const EXPERT_ROUTING_COST = 1.6;

/**
 * Families first released in 2023 or earlier, before the Llama 3 generation.
 *
 * Size is the only quality signal for a model nobody has tested, and it says
 * nothing about age: llama2:13b is bigger than qwen3:8b and answers worse. A
 * family on this list is graded as a smaller model than it is. Exact family
 * names only, so llama3 and mistral-small are not caught by llama2 or mistral.
 */
const OLDER_FAMILIES = new Set([
  'alfred', 'bakllava', 'codebooga', 'codellama', 'codeup', 'deepseek-coder', 'deepseek-llm', 'dolphin-mistral',
  'dolphin-mixtral', 'dolphin-phi', 'dolphincoder', 'everythinglm', 'falcon', 'goliath', 'llama-pro', 'llama2',
  'llama2-chinese', 'llama2-uncensored', 'llava', 'magicoder', 'meditron', 'medllama2', 'megadolphin',
  'mistral-openorca', 'mistrallite', 'mixtral', 'neural-chat', 'notus', 'notux', 'nous-hermes', 'nous-hermes2',
  'nous-hermes2-mixtral', 'open-orca-platypus2', 'openchat', 'openhermes', 'orca-mini', 'orca2', 'phi',
  'phind-codellama', 'qwen', 'samantha-mistral', 'solar', 'sqlcoder', 'stable-beluga', 'stable-code',
  'stablelm-zephyr', 'starcoder', 'starling-lm', 'tinydolphin', 'tinyllama', 'vicuna', 'wizard-math',
  'wizard-vicuna', 'wizard-vicuna-uncensored', 'wizardcoder', 'wizardlm', 'wizardlm-uncensored', 'xwinlm',
  'yarn-llama2', 'yarn-mistral', 'zephyr',
]);

const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
const round1 = (value: number) => Math.round(value * 10) / 10;

/** "qwen3:30b-a3b": a Models row keeps the family in name and the whole tag in displayName. */
const fullName = (row: { name: string; displayName?: string }) => row.displayName ?? row.name;

/**
 * The name a grade reads the model's size and build from: a "latest" row as
 * the size it is (sizeTag, from ollamaCatalog.cjs), so gpt-oss:latest is read
 * as gpt-oss:20b, a mixture of experts, and mixtral:latest as mixtral:8x7b.
 */
function gradeName(row: { name: string; displayName?: string; sizeTag?: string }): string {
  const name = fullName(row);
  const [family, tag = 'latest'] = name.split(':');
  return row.sizeTag && tag.toLowerCase() === 'latest' ? `${family}:${row.sizeTag}` : name;
}

function familyOf(name: string): string {
  return name.toLowerCase().split(':')[0].split('/').pop() ?? '';
}

/** Billions of parameters: the label when it has one, else guessed from a 4-bit download. */
function paramsBillions(row: Pick<GradeRow, 'params' | 'sizeGb'>): number | null {
  const labelled = getParamSortValue(row.params ?? '');
  if (labelled > 0) return labelled;
  return row.sizeGb ? row.sizeGb / 0.6 : null;
}

/**
 * The size a copy squeezed below 4 bits a weight is counted as, for answer
 * quality. The usual download is 4-bit, and the size curve was set on those.
 * Below that the answers get worse: llama.cpp's own perplexity figures put a
 * 2-bit 13B between a full 7B and a full 13B. A rule of thumb, so a test on
 * this PC replaces it. It applies to models trained at low bits too (Bonsai's
 * ternary Q2_0), whose claim to answer like a full model is unchecked; even so,
 * the 2-bit Bonsai 9B still grades above gemma3:4b, as its test here came out.
 */
const LOW_BIT_SIZE_SHARE: Record<number, number> = { 1: 0.45, 2: 0.65, 3: 0.8 };

/**
 * Under this many bits a weight, going by the download's size, a copy whose
 * label and tag say nothing counts as squeezed below 4 bits. In Ollama's own
 * listing (2026-11), every plain 4-bit download comes to 4.27 or more, since
 * the embeddings and image parts are kept at higher precision. Its q3_K
 * copies come to 3.3–4.1, its q2_K copies to 3.2–3.5, and Bonsai 2's ternary
 * downloads to 2.5–3.6. The line sits well below the 4-bit ones, so a 4-bit
 * download is never marked down, at the cost of missing some q3_K_M copies.
 */
const SQUEEZED_BELOW_BITS_A_WEIGHT = 3.9;
/**
 * Sizes are held in GiB to one decimal, so under 1 GiB the rounding alone can
 * move the bits a weight by 10%: too rough to judge a copy by.
 */
const SMALLEST_SIZE_TO_JUDGE_GB = 1;

type Squeeze = { bits: number; from: 'name' | 'size' };

/**
 * 1, 2 or 3 bits when the copy is squeezed below 4, else null. Read from the
 * installed copy's label ("Q2_K", "IQ2_XXS", "TQ1_0", "3bit") or a tag that
 * names one ("8b-instruct-q2_K"). The label wins, since a tag can be renamed.
 * When neither names any bits, the download's size per weight decides,
 * rounded to the nearest bit. A file carries more than its weights, so that
 * comes out at or above what the label will say once it is installed (Bonsai
 * 2's are Q2_0): a download is never marked down harder than its copy will be.
 */
function squeezedBits(row: Pick<GradeRow, 'name' | 'quantization' | 'params' | 'sizeGb' | 'sizeTag'> & { displayName?: string }): Squeeze | null {
  const label = String(row.quantization ?? '').trim();
  const tag = gradeName(row).toLowerCase().split(':')[1] ?? '';
  const match = label
    ? label.match(/^[it]?q(\d)(?:_|$)/i) ?? label.match(/^(\d)[-_ ]?bits?$/i)
    : tag.match(/(?:^|[-_])[it]?q(\d)(?:_|-|$)/);
  if (match) {
    const bits = Number.parseInt(match[1], 10);
    return LOW_BIT_SIZE_SHARE[bits] ? { bits, from: 'name' } : null;
  }
  // A label that names no bits ("F16", "MXFP4") is still the copy's own word on it.
  if (label) return null;
  const params = getParamSortValue(row.params ?? '');
  if (!(params > 0) || !row.sizeGb || row.sizeGb < SMALLEST_SIZE_TO_JUDGE_GB) return null;
  const perWeight = (row.sizeGb * 1024 ** 3 * 8) / (params * 1e9);
  if (perWeight >= SQUEEZED_BELOW_BITS_A_WEIGHT) return null;
  return { bits: Math.min(3, Math.max(1, Math.round(perWeight))), from: 'size' };
}

/**
 * Billions of parameters each word runs on, for mixture-of-experts models
 * whose Ollama tag is a plain size. qwen3:30b is Qwen3-30B-A3B under its
 * library name, gpt-oss:20b runs 3.6B of its 21B, and so on: the tag says
 * nothing, so a table does. Keyed by family:tag, or by family alone for a
 * family with one size. From each model's own card. gemma4:26b is the build
 * ollama.com also lists as 26b-a4b, and was graded as a plain 26B: about six
 * times too slow.
 */
const MIXTURE_ACTIVE_B: Record<string, number> = {
  'qwen3:30b': 3.3, 'qwen3:235b': 22, 'qwen3-coder:30b': 3.3, 'qwen3-coder:480b': 35,
  'qwen3-vl:30b': 3, 'qwen3-vl:235b': 22, 'qwen3-next:80b': 3,
  'gpt-oss:20b': 3.6, 'gpt-oss:120b': 5.1, 'gpt-oss-safeguard:20b': 3.6, 'gpt-oss-safeguard:120b': 5.1,
  'deepseek-v2:16b': 2.4, 'deepseek-v2:236b': 21, 'deepseek-coder-v2:16b': 2.4, 'deepseek-coder-v2:236b': 21,
  'deepseek-v2.5:236b': 21, 'deepseek-v3:671b': 37, 'deepseek-v3.1:671b': 37, 'deepseek-r1:671b': 37,
  'granite3-moe:1b': 0.4, 'granite3-moe:3b': 0.8, 'granite3.1-moe:1b': 0.4, 'granite3.1-moe:3b': 0.8,
  'dbrx:132b': 36, 'glm-4.7-flash': 3, 'gemma4:26b': 4, 'flint:40b': 2.5,
};

/**
 * The share of its download a model reads for each word, where a measurement
 * says it is not all of it. Gemma 4 runs faster than its size: on an RTX 4070,
 * timed back to back with llama3.1:8b (86 tok/s, which its size alone
 * explains), gemma4:12b wrote 91 tok/s where its size gives 53, and gemma4:e4b
 * 174 where its size gives 64. Its downloads carry more than the weights read
 * for each word (the registry lists a projector and a draft model beside
 * them), and an "e" size is named for the parameters it runs, not the ones it
 * holds: e4b is 7.5B. An Apple M4 agreed: 32 tok/s for its 8.8 GB build of
 * e4b, where this share gives 28 and the whole download 10. e2b is given
 * e4b's share, and the sizes not measured the 12b's.
 *
 * Much of it is draft decoding, which Ollama runs for Gemma 4 by default: on
 * the same 4070 on 2026-12-23, the draft check timed gemma4:e4b writing code
 * at 191 tok/s with its draft model and 98 without, and chat at 145 and 100.
 * The share stays, since it is the speed people get.
 *
 * Keyed like MIXTURE_ACTIVE_B. It changes the speed only: the model still has
 * to fit whole. Without it, one tested Gemma 4 also made every other estimate
 * "going by models tested here" up to three times too fast (rigBandwidth).
 */
const MEASURED_READ_SHARE: Record<string, number> = {
  'gemma4:e2b': 0.37, 'gemma4:e4b': 0.37, 'gemma4:latest': 0.37, gemma4: 0.58,
};

/**
 * A table's entry for family:tag, else for the tag's size ("26b" of "26b-mlx":
 * the same model, built another way), else for the family.
 *
 * An LM Studio key or a Hugging Face name ("openai/gpt-oss-20b",
 * "hf.co/unsloth/gpt-oss-20b-GGUF:F16") has no family:tag. Its last part is
 * read as one, split at each hyphen in turn, so both are gpt-oss:20b: they were
 * graded as dense models, "Too big" on an 8 GB card where Ollama's copy of the
 * same weights is a C.
 */
function keyedBySize(table: Record<string, number>, lowerName: string): number | undefined {
  const [family, tag = ''] = lowerName.split(':');
  const own = table[`${family}:${tag}`] ?? table[`${family}:${tag.split('-')[0]}`] ?? table[family];
  if (own !== undefined || !family.includes('/')) return own;
  const last = family.split('/').pop() ?? '';
  if (table[last] !== undefined) return table[last];
  for (let at = last.indexOf('-'); at > 0; at = last.indexOf('-', at + 1)) {
    const found = table[`${last.slice(0, at)}:${last.slice(at + 1).split('-')[0]}`];
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * "with 3B active parameters", "activating just 12B parameters", "118B-A8B":
 * how newer family pages describe a mixture. Read only when the description
 * names a total within 15% of the model's own, since one page can cover a
 * dense size and a mixture (nemotron-3-nano has both).
 */
function describedActiveB(description: string | undefined, totalB: number): number | null {
  const text = description ?? '';
  const match = text.match(/(\d+(?:\.\d+)?)B-A(\d+(?:\.\d+)?)B\b/i)
    ?? text.match(/(\d+(?:\.\d+)?)B\b[^.]{0,60}?\b(?:with|activating)(?: just)? (\d+(?:\.\d+)?)B (?:active|activated|param)/i);
  if (!match) return null;
  const [described, active] = [Number.parseFloat(match[1]), Number.parseFloat(match[2])];
  return Math.abs(described - totalB) <= totalB * 0.15 && active < described ? active : null;
}

/**
 * The share of the model read for each word. A mixture-of-experts model runs
 * a few experts per word: qwen3:30b-a3b reads 3B of its 30B, and Mixtral's
 * "8x7b" runs two of eight experts plus the layers they share. It still has
 * to fit whole, so this changes the speed and nothing about the fit.
 */
export function activeShare(name: string, totalB: number | null, description?: string): number {
  const lower = name.toLowerCase();
  const active = lower.match(/(?<![\d.a-z])a(\d+(?:\.\d+)?)b\b/);
  if (active && totalB && totalB > 0) return clamp(Number.parseFloat(active[1]) / totalB, 0.02, 1);
  const known = keyedBySize(MIXTURE_ACTIVE_B, lower);
  if (known && totalB && totalB > 0) return clamp(known / totalB, 0.02, 1);
  const experts = lower.match(/(?<![\d.])(\d+)x\d+(?:\.\d+)?b\b/);
  if (experts) return clamp(2 / Number.parseInt(experts[1], 10) + 0.03, 0.02, 1);
  const described = totalB ? describedActiveB(description, totalB) : null;
  return described && totalB ? clamp(described / totalB, 0.02, 1) : 1;
}

type SizedRow = { name: string; displayName?: string; sizeTag?: string; params: string; sizeGb: number | null; description?: string };

function shareOf(row: SizedRow): number {
  return activeShare(gradeName(row), paramsBillions(row), row.description);
}

/**
 * The share of a download that is a lookup table: held in memory, but a word
 * takes only a few rows of it (per_layer_token_embd in the GGUF, 13.1 of
 * qwen4's 34.5 GB). It waits in system memory, so the rest gets the graphics memory.
 * On an RTX 4070 with 64 GB of RAM, qwen4:35b-a3b wrote a median of 34 tok/s
 * (Ollama 0.40.26, 2026-12-28) where counting the table gave 10. Keyed like
 * MIXTURE_ACTIVE_B. It changes the speed only: the table still has to fit.
 */
const LOOKUP_TABLE_SHARE: Record<string, number> = { 'qwen4:35b': 0.38 };

/** The part of a download the work of each word is done in: all but a lookup table. */
function workingGb(row: SizedRow, sizeGb: number): number {
  return sizeGb * (1 - (keyedBySize(LOOKUP_TABLE_SHARE, gradeName(row).toLowerCase()) ?? 0));
}

function readGbPerToken(row: SizedRow, sizeGb: number): number {
  const share = shareOf(row);
  if (share < 1) return workingGb(row, sizeGb) * Math.min(1, share * EXPERT_ROUTING_COST);
  return sizeGb * (keyedBySize(MEASURED_READ_SHARE, gradeName(row).toLowerCase()) ?? 1);
}

/** Graphics memory a model can be held in: none when it is only a carve-out (USABLE_VRAM_MIN_GB). */
function usableVram(hardware: GradeHardware): number {
  return !hardware.unifiedMemory && hardware.vramGb < USABLE_VRAM_MIN_GB ? 0 : hardware.vramGb;
}

/**
 * How fast this PC reads weights, from models measured on it: tokens a
 * second times the GB read per token, the median over every tested model that
 * ran wholly in graphics memory. Null with nothing measured. This is what
 * lets one test make every other estimate on the list a real one.
 */
export function rigBandwidth(
  samples: Array<SizedRow & { tokensPerSecond?: number | null }>,
  vramGb: number,
): number | null {
  // On the processor every model reads from system memory, so any run counts.
  const pool = vramGb < USABLE_VRAM_MIN_GB ? 0 : vramGb;
  const rates = samples
    .filter((sample) => (sample.tokensPerSecond ?? 0) > 0 && (sample.sizeGb ?? 0) > 0)
    .filter((sample) => pool <= 0 || (sample.sizeGb ?? 0) <= pool)
    .map((sample) => (sample.tokensPerSecond ?? 0) * readGbPerToken(sample, sample.sizeGb ?? 0))
    .sort((a, b) => a - b);
  if (rates.length === 0) return null;
  const mid = Math.floor(rates.length / 2);
  return rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
}

function estimateTokensPerSecond(
  row: GradeRow,
  hardware: GradeHardware,
  bandwidthGbps: number | null | undefined,
): number | null {
  if (!row.sizeGb) return null;
  const readGb = readGbPerToken(row, row.sizeGb);
  // A measured figure is this PC's own speed, processor or GPU, so it wins.
  if (hardware.vramGb <= 0) return Math.min((bandwidthGbps ?? SYSTEM_RAM_GBPS) / readGb, MAX_ESTIMATED_TOKENS_PER_SECOND);
  const gpu = bandwidthGbps
    ?? (hardware.unifiedMemory
      ? UNIFIED_BANDWIDTH_GBPS.find((band) => band.chip.test(hardware.gpu ?? ''))?.gbps ?? UNIFIED_BASE_GBPS
      : GPU_BANDWIDTH_GBPS.find((band) => (hardware.cardVramGb ?? hardware.vramGb) >= band.minVramGb)?.gbps ?? SYSTEM_RAM_GBPS);
  // What a model can be held in before it spills: all of a card, or the
  // share of a Mac's memory macOS leaves it.
  const holds = hardware.unifiedMemory ? hardware.vramGb * sharedPoolShares(hardware).usable : hardware.vramGb;
  if (row.sizeGb <= holds) return Math.min((gpu / readGb) * (splitAcrossCards(row, hardware) ? SPLIT_SPEED_SHARE : 1), MAX_ESTIMATED_TOKENS_PER_SECOND);
  // Part of it spills into system memory (or, on a Mac, gets squeezed and
  // swapped), and that part sets the pace.
  // Never more than 0.9 of it on the card, which only a lookup table could pass:
  // on 24 GB that put all of qwen4's work there and promised 200 tokens a second.
  const onGpu = Math.min(0.9, (holds * 0.9) / workingGb(row, row.sizeGb));
  const rate = 1 / ((readGb * onGpu) / gpu + (readGb * (1 - onGpu)) / SYSTEM_RAM_GBPS);
  return Math.min(rate, MAX_ESTIMATED_TOKENS_PER_SECOND);
}

/** What a model can do beyond text, in Ollama's words (getModelCapabilities). */
const ABILITIES = ['tools', 'thinking', 'vision', 'audio'];

/**
 * Slower than this, about 7 words a second, and a chat feels broken, so a spill
 * that cannot keep it up stays "Too big". At 10 it fell between gpt-oss:20b
 * (9.3 on a PC with no card, an F) and the larger qwen3:30b (10.5, a C), a gap
 * smaller than the estimate's own error.
 */
const MIN_SPILL_TOKENS_PER_SECOND = 9;
/** System memory left for the system and other apps when a model spills into it. */
const SPILL_RESERVED_RAM_GB = 6;

/**
 * "RAM assist" for a mixture of experts that is too big for graphics memory.
 *
 * getHardwareFit calls anything past 1.15× VRAM too big, which is right for a
 * dense model: every word reads all of it, and the part in system memory sets
 * a crawling pace. A mixture reads a few experts per word, so gpt-oss:20b on a
 * 12 GB card spills 2 GB and still runs at about 27 tokens a second. This
 * returns the fit to use instead (applied as the row's fitOverride, so the
 * fit pill, the download button and the grade agree), or null to keep the
 * usual one: when it is not a mixture, would not fit in system memory beside
 * the system, or would run under MIN_SPILL_TOKENS_PER_SECOND. Not on a Mac,
 * where past its share of memory a model is swapped, not spilled.
 *
 * With no graphics memory that holds a model (USABLE_VRAM_MIN_GB) all of it
 * waits in system memory, and the same test of speed decides. A PC with no
 * card and 64 GB gave qwen3:30b an F, and the same PC with a 2 GB card a C.
 */
export function mixtureSpillFit(row: GradeRow, hardware: GradeHardware): HardwareFit | null {
  if (row.fitOverride || !row.sizeGb || hardware.unifiedMemory || !hardware.ramGb) return null;
  if (shareOf(row) >= 1) return null;
  if (getHardwareFit({ ...row, fitOverride: undefined }, hardware.vramGb).tone !== 'out-of-league') return null;
  const vramGb = usableVram(hardware);
  const spilled = row.sizeGb - vramGb * 0.9;
  if (spilled > hardware.ramGb - SPILL_RESERVED_RAM_GB) return null;
  const speed = estimateTokensPerSecond(row, { ...hardware, vramGb }, null);
  if (!speed || speed < MIN_SPILL_TOKENS_PER_SECOND) return null;
  return {
    tone: 'tight',
    label: `RAM assist · ${formatGb(row.sizeGb)}`,
    detail: vramGb > 0
      ? `Bigger than your ${formatGb(hardware.vramGb)} of graphics memory, but it runs only part of itself per word, so the ${formatGb(Math.max(0, spilled))} that does not fit can wait in system memory`
      : 'Too big for the processor as a whole model, but it runs only part of itself per word, so the processor keeps up from system memory',
    recommend: true,
  };
}

/**
 * The fit on shared memory (a Mac, a Jetson), where getHardwareFit's card
 * rules do not hold: there is no system memory to spill into, so its "RAM
 * assist" up to 1.15× is a model bigger than all the memory there is, and its
 * "Good fit" up to 80% is past the share a model can have beside the system
 * (UNIFIED_USABLE_SHARE). A 17.7 GB qwen3:30b on a 16 GB Mac was a C at
 * "about 15 words a second". Applied as the row's fitOverride, like
 * mixtureSpillFit, so the fit pill and the grade agree; null within the share.
 */
export function unifiedMemoryFit(row: GradeRow, hardware: GradeHardware): HardwareFit | null {
  if (row.fitOverride || !row.sizeGb || !hardware.unifiedMemory || hardware.vramGb <= 0) return null;
  if (row.sizeGb <= hardware.vramGb * sharedPoolShares(hardware).usable) return null;
  // A 32B on an 18 GB Mac is "Too big" under getHardwareFit's size-class
  // rules. As an override, "Tight fit" would skip those rules and turn it into
  // a recommended C, while a smaller 32B under the share stayed an F.
  if (row.sizeGb <= hardware.vramGb
    && getHardwareFit({ ...row, fitOverride: undefined }, hardware.vramGb).tone === 'out-of-league') return null;
  const memory = `${formatGb(hardware.vramGb)} of shared memory`;
  if (row.sizeGb > hardware.vramGb) {
    return {
      tone: 'out-of-league',
      label: `Too big · ${formatGb(row.sizeGb)}`,
      detail: `Bigger than all of your ${memory}`,
      recommend: false,
    };
  }
  return row.sizeGb > hardware.vramGb * sharedPoolShares(hardware).crowded
    ? {
      tone: 'tight',
      label: `Barely fits · ${formatGb(row.sizeGb)}`,
      detail: `Takes nearly all of your ${memory}, leaving the system too little to run beside it`,
      recommend: false,
    }
    : {
      tone: 'tight',
      label: `Tight fit · ${formatGb(row.sizeGb)}`,
      // "Slows it down", not "so it will be slow": the speed beside this
      // already counts the squeeze, and for a mixture of experts it can still
      // be fast. lfm2:24b read "so it will be slow · about 30 words a second".
      detail: `Needs more of your ${memory} than a model can have beside the system, which slows it down`,
      recommend: true,
    };
}

/**
 * A picture or video model's fit, in words that match the Size column.
 *
 * Those models are sized by what they hold in graphics memory at once, which
 * is less than the download the Size column shows: a picture model swaps its
 * text encoder out before it draws, and a video model streams around its
 * diffusion model. Unexplained, Z-Image Turbo's "14.58 GB" sat beside "8 GB
 * should fit", and Wan 2.2 A14B's "38.03 GB" beside "Its 14.3 GB model".
 */
export function footprintFit(fit: HardwareFit, holdsGb: number, downloadGb: number | null | undefined): HardwareFit {
  if (!downloadGb || fit.tone === 'unknown' || downloadGb - holdsGb < 0.5) return fit;
  return { ...fit, detail: `Of its ${downloadGb} GB download, about ${formatGb(holdsGb)} has to be in graphics memory at once. ${fit.detail}` };
}

/** 2 tokens a second scores 0 and 40 scores 100: past reading speed, faster stops mattering much. */
function speedPoints(tokensPerSecond: number): number {
  return clamp((100 * Math.log(tokensPerSecond / 2)) / Math.log(20));
}

/**
 * Answer quality, 0–100: the score from a test on this PC when there is one,
 * otherwise a curve on size (1B 40, 4B 70, 8B 85, 14B and up near 100), with
 * a mixture-of-experts model counted at the geometric mean of its total and
 * active size, a copy squeezed below 4 bits as a smaller model
 * (LOW_BIT_SIZE_SHARE, read from its label, its tag or its download's size),
 * and an older family counted 20 points lower.
 *
 * Each thing the model can do beyond text (call tools, think before
 * answering, read images, hear) adds 5. Nothing else in the catalog says how
 * current a model is (there are no pull counts or release dates), and size
 * alone ranked 2024's falcon2:11b and yi:9b above qwen3.5:9b and gemma4.
 */
function qualityPoints(row: GradeRow, evidence: GradeEvidence): { points: number; reason: string } {
  if (evidence.score && Number.isFinite(evidence.score.sobriety)) {
    return { points: clamp(evidence.score.sobriety), reason: `answers scored ${Math.round(evidence.score.sobriety)} in its test here` };
  }
  const totalB = paramsBillions(row) ?? 1;
  // A size guessed from the download already assumes 4 bits, so only a labelled size is discounted.
  const squeeze = getParamSortValue(row.params ?? '') > 0 ? squeezedBits(row) : null;
  const effectiveB = Math.sqrt(totalB * totalB * shareOf(row)) * (squeeze ? LOW_BIT_SIZE_SHARE[squeeze.bits] : 1);
  const older = OLDER_FAMILIES.has(familyOf(fullName(row)));
  const abilities = (getModelCapabilities(row) ?? []).filter((ability) => ABILITIES.includes(ability)).length;
  const points = clamp(40 + 15 * Math.log2(Math.max(effectiveB, 0.05)) - (older ? 20 : 0) + abilities * 5);
  const reason = older
    ? 'an older model: newer ones this size answer better'
    : squeeze?.from === 'size' ? `squeezed to about ${squeeze.bits} bit${squeeze.bits === 1 ? '' : 's'}, going by its size, which costs answer quality`
    : squeeze ? `squeezed to ${squeeze.bits} bit${squeeze.bits === 1 ? '' : 's'}, which costs answer quality`
    : effectiveB < 2 ? 'tiny, so expect simple answers'
      : effectiveB < 7 ? 'small but capable'
        : effectiveB < 20 ? 'strong for its size'
          : 'large and capable';
  return { points, reason };
}

/**
 * How much conversation fits in what the model leaves free. The memory a
 * chat needs grows with every word in it (the KV cache), about 140 KB a token
 * for an 8B model and less than linearly with size. 32,000 tokens or more
 * scores 100; 2,000 or fewer scores 0.
 */
function contextPoints(spareGb: number, totalB: number, kvCache: KvCacheType = 'f16'): number {
  return pointsForTokens(contextTokens(spareGb, totalB, kvCache));
}

function contextTokens(spareGb: number, totalB: number, kvCache: KvCacheType): number {
  const kbPerToken = 40 * Math.max(totalB, 0.1) ** 0.6 * KV_CACHE_SHARE[kvCache];
  return (Math.max(0, spareGb) * 1024 * 1024) / kbPerToken;
}

function pointsForTokens(tokens: number): number {
  return tokens <= 2048 ? 0 : clamp((100 * Math.log2(tokens / 2048)) / 4);
}

/** Below this, chat room counts against a grade (contextPoints under 50). */
const SHORT_CHAT_TOKENS = 8192;

function letterFor(points: number): FitGradeLetter {
  if (points >= 85) return 'A';
  if (points >= 70) return 'B';
  if (points >= 55) return 'C';
  if (points >= 40) return 'D';
  return 'F';
}

/** "about 45 words a second": rounded to fives above ten, because these are forecasts. */
export function describeSpeed(tokensPerSecond: number): string {
  const words = tokensPerSecond / TOKENS_PER_WORD;
  const shown = words >= 10 ? Math.round(words / 5) * 5 : Math.max(1, Math.round(words));
  return `${shown} word${shown === 1 ? '' : 's'} a second`;
}

function fitReason(row: GradeRow, fit: HardwareFit, hardware: GradeHardware, spareGb: number | null): string {
  if (row.fitOverride) return fit.detail;
  if (fit.tone === 'unknown') {
    return 'Download size unknown, so RigMatch cannot grade it yet';
  }
  const cards = !hardware.unifiedMemory && hardware.cardCount && hardware.cardCount > 1 ? ` across ${hardware.cardCount} cards` : '';
  const memory = `${round1(hardware.vramGb)} GB of ${hardware.unifiedMemory ? 'shared' : 'graphics'} memory${cards}`;
  const carveOut = usableVram(hardware) <= 0 && hardware.vramGb > 0;
  if (fit.tone === 'out-of-league') {
    return carveOut ? `Too big for the processor alone, and your ${memory} is too little to help`
      : hardware.vramGb > 0 ? `Too big for your ${memory}` : 'Too big to run without a graphics card';
  }
  if (carveOut) return `Your ${memory} is too little to hold a model, so it runs on the processor`;
  if (hardware.vramGb <= 0) {
    return hardware.noGpu ? 'No graphics card, so it runs on the processor' : 'No graphics memory found, so it runs on the processor';
  }
  if (hardware.unifiedMemory) {
    // The fit is sized against all of a Mac's memory, but macOS and the open
    // apps need their share of it too.
    const size = row.sizeGb ?? 0;
    if (size > hardware.vramGb) return `Bigger than your ${memory}, so it will be slow`;
    // The same words as unifiedMemoryFit's, here and below, for a row graded without it.
    if (size > hardware.vramGb * sharedPoolShares(hardware).crowded) {
      return `Takes nearly all of your ${memory}, leaving the system too little to run beside it`;
    }
    if (size > hardware.vramGb * sharedPoolShares(hardware).usable) {
      return `Needs more of your ${memory} than a model can have beside the system, which slows it down`;
    }
    return fit.tone === 'tight' || (spareGb ?? 0) < 1
      ? `Fits, but leaves little of your ${memory} for other apps`
      : `Fits in your shared memory with ${round1(spareGb ?? 0)} GB spare`;
  }
  if (fit.tone === 'tight') {
    return (row.sizeGb ?? 0) > hardware.vramGb
      ? 'Spills past your graphics memory into system memory, which is slower'
      : `Only just fits your ${memory}`;
  }
  if (splitAcrossCards(row, hardware)) {
    return `Split across your ${hardware.cardCount} graphics cards with ${round1(spareGb ?? 0)} GB spare, a little slower than on one card`;
  }
  return `Fits in your graphics memory with ${round1(spareGb ?? 0)} GB spare`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Grade one model for this computer.
 *
 * The fit decides first, through getHardwareFit, so the grade can never
 * disagree with the fit pill beside it: "Too big" is an F, an unknown size is
 * "?", and a tight fit is a C at best however good the model is. So is a
 * model past the share of a Mac's memory it can have, and one that takes
 * nearly all of that memory is a D at best. The rest is answer
 * quality 50%, speed 25%, fit 15% and room to chat 10%. A model that cannot
 * hold a chat (an embedding, image or video model) is graded on its fit
 * alone, since words a second mean nothing for it.
 */
export function gradeModel(row: GradeRow, hardware: GradeHardware, evidence: GradeEvidence = {}): FitGrade {
  const vramGb = usableVram(hardware);
  const fit = getHardwareFit(row, hardware.vramGb);
  const usable = { ...hardware, vramGb };
  const pool = hardware.unifiedMemory ? vramGb * sharedPoolShares(hardware).usable : vramGb;
  const spareGb = row.sizeGb && pool > 0 ? round1(Math.max(0, pool - row.sizeGb)) : null;
  const pastSharedLimit = Boolean(hardware.unifiedMemory && row.sizeGb && row.sizeGb > pool);
  const verdict: FitGrade['verdict'] = fit.tone === 'unknown' ? 'unknown'
    : fit.tone === 'out-of-league' ? 'wont-fit'
      : fit.tone === 'tight' || pastSharedLimit ? 'barely-runs' : 'runs-well';
  const base: Pick<FitGrade, 'fit' | 'verdict' | 'spareGb' | 'tokensPerSecond' | 'speedSource'> = {
    fit, verdict, spareGb, tokensPerSecond: null, speedSource: null,
  };
  const firstReason = fitReason(row, fit, hardware, spareGb);

  if (fit.tone === 'unknown') {
    return { ...base, letter: '?', points: null, reasons: [firstReason], summary: firstReason };
  }
  if (fit.tone === 'out-of-league') {
    return { ...base, letter: 'F', points: 0, reasons: [firstReason], summary: firstReason };
  }
  const squeezed = fit.tone === 'tight' || pastSharedLimit;
  const crowded = Boolean(hardware.unifiedMemory && row.sizeGb && row.sizeGb > vramGb * sharedPoolShares(hardware).crowded);
  const fitPts = squeezed ? 35 : fit.tone === 'sweet-spot' ? 100 : 75;
  const textModel = canGenerateText({ ...row, displayName: fullName(row) }) && !isEmbeddingModel(fullName(row));
  if (!textModel) {
    // The fit's own tier, as a letter: A, B, C for a tight one, D for a crowded Mac.
    const points = crowded ? 45 : squeezed ? 60 : fit.tone === 'sweet-spot' ? 100 : 78;
    return { ...base, letter: letterFor(points), points, reasons: [firstReason], summary: firstReason };
  }

  const measured = evidence.score?.tokensPerSecond ?? evidence.tokensPerSecond ?? null;
  const tokensPerSecond = measured && measured > 0 ? measured : estimateTokensPerSecond(row, usable, evidence.bandwidthGbps);
  const speedSource = measured && measured > 0 ? 'measured' : evidence.bandwidthGbps ? 'this-pc' : 'estimate';
  const quality = qualityPoints(row, evidence);
  // On the processor a chat's memory comes out of system RAM, which nothing
  // here measures, so room to chat neither helps nor hurts. So does it for a
  // model that spills past a card: the part in system memory keeps its share
  // there. Counted as none, a 2 GB card made old 7B models a D that the
  // processor alone made a C.
  const spills = !hardware.unifiedMemory && (row.sizeGb ?? 0) > vramGb;
  const kvCache = hardware.kvCache ?? 'f16';
  const measurable = vramGb > 0 && !spills;
  const chatTokens = measurable ? contextTokens(spareGb ?? 0, paramsBillions(row) ?? 1, kvCache) : null;
  const context = chatTokens === null ? 50 : contextPoints(spareGb ?? 0, paramsBillions(row) ?? 1, kvCache);
  // The tip: on the default cache, where chat room is short, the 8-bit one about doubles it.
  const tokens8bit = chatTokens !== null && kvCache === 'f16' && chatTokens < SHORT_CHAT_TOKENS ? chatTokens * 2 : null;
  const raw = quality.points * 0.5 + speedPoints(tokensPerSecond ?? 0) * 0.25 + fitPts * 0.15 + context * 0.1;
  const points = Math.round(crowded ? Math.min(raw, 54) : squeezed ? Math.min(raw, 69) : raw);

  const reasons = [firstReason];
  if (tokensPerSecond) {
    const speed = describeSpeed(tokensPerSecond);
    reasons.push(speedSource === 'measured' ? `${speed} when tested here`
      : speedSource === 'this-pc' ? `about ${speed}, going by models tested here`
        : `about ${speed}`);
  }
  reasons.push(quality.reason);
  if (context < 50) {
    reasons.push(tokens8bit !== null && pointsForTokens(tokens8bit) > pointsForTokens(chatTokens ?? 0)
      ? 'little room left for long chats, about twice as much with the 8-bit cache'
      : 'little room left for long chats');
  }
  return {
    ...base,
    letter: letterFor(points),
    points,
    tokensPerSecond: tokensPerSecond ? round1(tokensPerSecond) : null,
    speedSource,
    reasons,
    summary: capitalize(reasons.join(' · ')),
    chatWords: chatTokens === null ? null : Math.round(chatTokens / TOKENS_PER_WORD),
    chatWords8bit: tokens8bit === null ? null : Math.round(tokens8bit / TOKENS_PER_WORD),
  };
}

/**
 * A saved score only says something about this computer if it was measured
 * on it. One from a networked computer, or from before a GPU swap, gave every
 * grade the other machine's speed and answers as "when tested here", beside
 * the Models list's own "Measured on another computer — retest here" badge.
 * A new build of the same model on the same card still counts.
 */
function measuredHere(score: TestedModelScore | undefined, hardware: GradeHardware): TestedModelScore | undefined {
  if (!score) return undefined;
  const drift = scoreDrift(score, { gpuModel: hardware.gpu, cardsName: hardware.cardsName, vramGb: hardware.vramGb, cardVramGb: hardware.cardVramGb });
  return drift === 'measured-elsewhere' || drift === 'hardware-changed' ? undefined : score;
}

/**
 * rigBandwidth over the Models list: every row with a saved score from this
 * computer that recorded its speed. Saved scores rather than benchmarks,
 * because the model page has the scores and only its own model's benchmark,
 * and the two screens have to land on the same letter.
 */
export function measuredBandwidth(rows: ModelRow[], scores: Record<string, TestedModelScore>, hardware: GradeHardware): number | null {
  return rigBandwidth(
    rows.map((row) => ({ ...row, tokensPerSecond: measuredHere(getModelScore(row, scores), hardware)?.tokensPerSecond })),
    hardware.vramGb,
  );
}

/**
 * One Models row's grade, with what this computer has measured: its own
 * saved score, its last benchmark's speed when there is no score, and the
 * speed measuredBandwidth reads off the rest. A score from elsewhere counts
 * for nothing, and neither does the benchmark it came from. The list and the
 * model page call this, not gradeModel, so they cannot show different letters.
 */
export function gradeRow(
  row: ModelRow,
  hardware: GradeHardware,
  { score, benchmark, bandwidthGbps }: { score?: TestedModelScore; benchmark?: BenchmarkResult | null; bandwidthGbps?: number | null },
): FitGrade {
  const here = measuredHere(score, hardware);
  const benchmarkHere = score && !here ? null : benchmark?.avgTokensPerSecond;
  const graded = row.installedModel?.quantization ? { ...row, quantization: row.installedModel.quantization } : row;
  return gradeModel(graded, hardware, { score: here, tokensPerSecond: benchmarkHere, bandwidthGbps });
}

/**
 * The command that downloads a model, for whichever app it belongs to.
 *
 * LM Studio names its catalog differently from Ollama, so an Ollama name is
 * turned into the search `lms get` expects ("qwen3:8b" becomes "qwen3-8b"),
 * and LM Studio shows its matches before downloading anything. A model that
 * is already LM Studio's keeps its own key.
 */
export function pullCommand(model: string, provider: 'ollama' | 'lm-studio' = 'ollama'): string {
  if (provider === 'lm-studio') return `lms get ${model.replace(/:latest$/, '').replace(':', '-')}`;
  return `ollama pull ${model}`;
}
