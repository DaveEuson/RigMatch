// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { isRecommendedGeneral, nicheLine } from './beginnerPicks.ts';
import { bestModelForTask, type TaskGroupId } from './taskScores.ts';
import type {
  AppLogEntry,
  BenchmarkResult,
  BenchmarkStatus,
  CatalogModel,
  LocalModelProvider,
  ModelRow,
  NetworkHost,
  OllamaModel,
  OllamaStatus,
  PullProgressUpdate,
  RunFailure,
  ShowDrawing,
  SystemProfile,
  TestedModelScore,
} from '../types';
import type { NavId } from '../types';
import { getDisplayCountry, getModelFamily, getModelOrigin } from './modelOrigins.ts';
import { normalizeModelKey } from './modelKey.ts';
import { isSpecialistModel } from './chooseLineup.ts';
import { NON_CHAT_NOTE, nonChatKind } from './modelKind.ts';
import { MATCH_GRADE_BANDS, compareTestedModelScores, formatMatchScore, getScoreSortTotal, isLegacyScore, scoreDrift } from './scoring.ts';
import { formatBytes, formatBytesPerSecond, formatGb, hashString, formatThroughput } from './format.ts';
import {
  APP_VERSION,
  GITHUB_ISSUES_URL,
  MODE_SPLASH_STORAGE_KEY,
  UI_MODE_STORAGE_KEY,
  navItems,
  themeOptions,
  type ThemeId,
  type UiMode,
} from './appConfig.ts';
import { formatLocale } from './formatLocale.ts';

export type ModelSortKey = 'name' | 'params' | 'size' | 'skill' | 'maker' | 'origin' | 'source' | 'status' | 'score' | 'speed' | 'pulls' | 'added';
export type SortDirection = 'asc' | 'desc';
export type ModelQuickFilterId = 'all' | 'installed' | 'fits-vram' | 'scored' | 'unscored' | 'good-score' | 'low-score' | 'huge' | 'unknown-size';
export type ListTestResult = {
  winner: string;
  results: TestedModelScore[];
  /** Questions this show asked each model. Absent on shows saved before it was kept. */
  questionCount?: number;
  /** Contestants that could not finish; the show went on without them. */
  failures?: RunFailure[];
  /**
   * This show's drawings, by model. Kept on the show rather than read from
   * each model's latest test, which a later test or skill round replaces.
   */
  drawings?: Record<string, ShowDrawing>;
};
export type ModelProfile = {
  agentName: string;
  archetype: string;
  specialties: string[];
  hue: number;
  accentHue: number;
  variant: 'visor' | 'helmet' | 'chrome' | 'arcade' | 'pilot' | 'nova';
};

export type RigPick = {
  row: ModelRow;
  score?: TestedModelScore;
  profile: ModelProfile;
  tone: 'scored' | 'installed' | 'download';
  fitLabel: string;
  reason: string;
};

export type HardwareFit = {
  tone: 'sweet-spot' | 'good' | 'tight' | 'unknown' | 'out-of-league';
  label: string;
  detail: string;
  recommend: boolean;
};
/**
 * What a provider says a model can do, when it says anything.
 *
 * Ollama reports this from `/api/show` — observed vocabulary on 0.32.9:
 * `completion`, `vision`, `tools`, `image` — for installed models. Catalog
 * rows carry the same words, read from the size's row on its Ollama family
 * page (electron/ollamaCatalog.cjs). The name heuristics below are the
 * fallback for a model neither describes.
 */
export type CapabilityBearing = {
  capabilities?: string[];
  /** The family's one-line description from its Ollama page. */
  description?: string;
  /** This size runs only in Ollama's cloud, so it cannot be downloaded. */
  cloudOnly?: boolean;
  installedModel?: { capabilities?: string[]; name?: string; model?: string };
  displayName?: string;
  name?: string;
  /** False for a catalog row that is not on this machine. */
  installed?: boolean;
};

/**
 * What this model can do, best source first.
 *
 * The installed model wins. That comes from /api/show — the provider
 * describing a file it actually has — whereas `row.capabilities` on a
 * catalog entry is what the Ollama website says: what this size accepts
 * (gemma3:1b reads text only, gemma3:4b text and images), and the family's
 * badges for tools, thinking and hearing, which are per family.
 *
 * Both beat guessing from the name, which is why callers prefer this and fall
 * back to a name rule only when it returns null.
 */
export function getModelCapabilities(row: CapabilityBearing): string[] | null {
  const reported = row.installedModel?.capabilities ?? row.capabilities;
  return Array.isArray(reported) && reported.length > 0 ? reported : null;
}

/**
 * Whether this model can answer at all through the provider it is installed on.
 *
 * An image model can be pulled and reports `capabilities: ['image']`, but
 * generating returns "image generation models are not currently supported" and
 * chatting returns "does not support chat" — Ollama distributes them without
 * being able to run them. Measured on 0.32.9 against x/flux2-klein. Anything
 * that cannot complete must be kept out of chat, out of benchmarks, and out of
 * a lineup, or it scores an F for a fault that is not its own.
 *
 * Unknown capabilities mean an older provider or a catalog entry, and those
 * are assumed runnable — the previous behavior, and wrong only for the handful
 * of image models.
 *
 * A decision model (kev, d3) or a speech model (phonon) is settled the same
 * way, from modelKind.ts, because they are listed as ordinary text models:
 * the command line asks that module too, so the two cannot disagree.
 */
export function canGenerateText(row: CapabilityBearing & { generationKind?: string }): boolean {
  // A ComfyUI checkpoint is settled before any capability lookup: it produces
  // pixels, not words, and it has no capabilities field — which the fallback
  // below reads as "assume runnable". That default exists so unknown Ollama
  // catalog entries are not excluded, and without this line it quietly
  // qualified Stable Diffusion for a conversation benchmark.
  if (row.generationKind) return false;
  if (nonChatKind(row)) return false;
  const capabilities = getModelCapabilities(row);
  if (capabilities) return capabilities.includes('completion');
  return !isLikelyImageGenerationModel(row.displayName ?? row.name ?? '');
}

/**
 * Models fit to mark another model's prose, most capable first.
 *
 * The judge reads an answer and scores it, so it has to be able to hold a
 * conversation — an embedding model, a ComfyUI checkpoint or an OCR model
 * cannot, and picking one produces confident nonsense rather than an error.
 * That mattered less when judging was opt-in and hand-picked; now that chat
 * and writing questions are marked by a judge automatically, the default
 * cannot simply be "the biggest file installed".
 *
 * Sorted largest-first because a bigger model is the better grader, with the
 * known-weak ones pushed to the back rather than dropped — they are still
 * better than scoring prose by its length.
 *
 * With this computer's memory known, a judge that fits comes before one that
 * does not, within each of those groups. The largest installed model is often
 * too big to run here: on an 8 GB Jetson it was a 9.6 GB gemma4, which loaded
 * as 12 GB mostly on the CPU, took minutes per verdict, and held the GPU while
 * the model under test was being timed. A smaller judge that runs properly is
 * worth more than a bigger one that cannot.
 */
export function textJudgeCandidates(
  rows: Array<CapabilityBearing & { generationKind?: string; sizeGb?: number | null; params?: string }>,
  vramGb = 0,
): string[] {
  const nameOf = (row: (typeof rows)[number]) => row.displayName ?? row.name ?? '';
  const fits = (row: (typeof rows)[number]) => {
    const { tone } = getHardwareFit({ params: row.params ?? '', sizeGb: row.sizeGb ?? null }, vramGb);
    return tone === 'sweet-spot' || tone === 'good';
  };
  // Unknown memory says nothing about fit, so the order stays by size alone.
  const fitsFirst = (list: typeof rows) => (vramGb > 0
    ? [...list.filter(fits), ...list.filter((row) => !fits(row))]
    : list);
  // Equal sizes by name, so the same installed models always give the same
  // order. They used to keep the order the rows arrived in, and the default
  // judge changed between two otherwise identical runs.
  const byName = (a: (typeof rows)[number], b: (typeof rows)[number]) => (nameOf(a) < nameOf(b) ? -1 : nameOf(a) > nameOf(b) ? 1 : 0);
  const text = [...rows]
    .filter((row) => canGenerateText(row) && !isEmbeddingModel(nameOf(row)) && nameOf(row))
    .sort((a, b) => (b.sizeGb ?? 0) - (a.sizeGb ?? 0) || byName(a, b));
  // A safety classifier or extractor (isSpecialistModel) labels text rather
  // than marks it, so it goes to the back with the weak judges: the largest
  // installed model was picked, and gpt-oss-safeguard:20b is often that. So
  // does a model that thinks whatever it is told (THINKS_REGARDLESS): gpt-oss
  // never gave a mark before main.cjs gave it room to think, and the thinking
  // still slows every verdict.
  const weak = (row: (typeof rows)[number]) => WEAK_TEXT_JUDGE.test(nameOf(row)) || isSpecialistModel(nameOf(row))
    || THINKS_REGARDLESS.test(nameOf(row));
  return [
    ...fitsFirst(text.filter((row) => !weak(row))),
    ...fitsFirst(text.filter(weak)),
  ].map(nameOf);
}

/**
 * Models that answer but grade badly. OCR models transcribe rather than judge,
 * and the small llava family answers "1" to almost anything — both measured
 * while validating the image judge, and both equally useless on prose.
 */
const WEAK_TEXT_JUDGE = /\bocr\b|deepseek-ocr|got-ocr|olmocr|bakllava|^llava|\/llava/i;

/**
 * Models Ollama cannot stop thinking: gpt-oss ignores think:false. The same
 * list as electron/ollamaRequest.cjs's, which gives them room to think
 * (tests/gptOssThinking.test.mjs checks the two agree).
 */
export const THINKS_REGARDLESS = /(?:^|\/)gpt-oss(?:-safeguard)?(?=[:-]|$)/i;

/**
 * Whether a model can sit in the Speed Dating lineup at all.
 *
 * The comparison is a text conversation: every contestant answers the same
 * questions and is graded on the answers. That is the shared floor, and only
 * models that claim it may enter — not because differing capabilities make a
 * comparison unfair in general (a vision model versus a text model is a fair
 * chat comparison; the vision skill simply is not being graded), but because a
 * model with no text floor at all would be graded on a skill it never
 * claimed. Generation models compare against each other in the Lab instead,
 * where a batch run gives every checkpoint the same prompt and the same seed.
 */
export function canJoinComparison(row: ModelRow): boolean {
  // A cloud model answers from Ollama's servers, so its speed and fit say
  // nothing about this PC. A model with no chat format cannot follow the
  // conversation a show is.
  return row.runtime !== 'comfyui' && canGenerateText(row) && !isEmbeddingModel(row.displayName)
    && !row.cloudOnly && !isCloudModel(row.displayName) && !lacksChatFormat(row);
}

/**
 * Whether Simple Mode's Pick screen may show this model as a card.
 *
 * The cards seat a Speed Dating lineup, so a card has to be a model that can
 * join one, and a specialist the show would score on a job it never claimed
 * (a safety classifier, a document reader) stays in Advanced Mode. A model
 * still to download needs Ollama to be there to fetch it, and an MLX build
 * needs a Mac. Speech and decision models fail the first test (canGenerateText),
 * which is why kev led the list before this was one function.
 */
export function canSeatInSimplePick(row: ModelRow, platform: string, ollamaReady: boolean): boolean {
  return canJoinComparison(row) && !isSpecialistModel(row.displayName)
    && getPlatformFit(row.displayName, platform).compatible
    && (row.installed || ollamaReady);
}

/**
 * Installed, and plainly without a chat format: made to complete code
 * (starcoder2, codegemma:2b) or read documents (deepseek-ocr). Only "plainly":
 * a model Ollama said nothing about is given the benefit of the doubt.
 */
export function lacksChatFormat(row: Pick<ModelRow, 'installedModel'>): boolean {
  return row.installedModel?.chatFormat === false;
}

/** Why a model cannot be in a show or a test, in one sentence the person can act on. */
export function noChatFormatReason(name: string): string {
  return `${name} has no chat format: it was made to complete code or read documents, not to hold a conversation, so a show's questions would score it on something it never claimed to do.`;
}

/**
 * Whether this model can be sent audio.
 *
 * Verified on 0.32.9: gemma4:e2b reports `audio` and transcribed a synthesised
 * 42-word passage at 90/100 in 11 seconds, with the WAV passed in the same
 * `images` array that carries pictures. gemma3:4b reports `vision` but not
 * `audio`, and the identical request fails with "Failed to load image or audio
 * file" — so this gate is what stands between a listening test and a guaranteed
 * error scored against the model.
 *
 * Name matching is not offered as a fallback: nothing in a model's name
 * reliably says it can hear, and guessing wrong produces that failure.
 */
export function canHearAudio(row: CapabilityBearing): boolean {
  return getModelCapabilities(row)?.includes('audio') ?? false;
}

/**
 * Models that can be shown a picture.
 *
 * What the provider reports wins, as with hearing, and the name is only the
 * fallback for a model it will not describe. A model that cannot see does not
 * fail loudly: it answers questions about a picture it never looked at.
 */
export function canReadImages(row: CapabilityBearing): boolean {
  const capabilities = getModelCapabilities(row);
  if (capabilities) return capabilities.includes('vision');
  return isVisionModel(row.displayName ?? row.name ?? '');
}

/**
 * Models that generate an image.
 *
 * Prefers what the provider reports, and falls back to the family name for
 * anything not installed. The name rule used to return true for anything under
 * `x/`, which is simply Ollama's community namespace and says nothing about
 * what a model does — it tagged `x/canary` as an image generator, a third of
 * everything the "Makes images" filter returned.
 */
export function isImageGenerationModel(row: CapabilityBearing): boolean {
  const capabilities = getModelCapabilities(row);
  if (capabilities) return capabilities.includes('image');
  return isLikelyImageGenerationModel(row.displayName ?? row.name ?? '');
}
/** Name-only fallback, for models the provider cannot be asked about. */
export function isLikelyImageGenerationModel(model: string): boolean {
  const full = (model || '').toLowerCase();
  // Readers and encoders are the easiest thing to confuse with generators.
  if (/ocr|vision|\bvl\b|-vl\b|embed/.test(full)) return false;
  const name = full.includes('/') ? full.slice(full.lastIndexOf('/') + 1) : full;
  return /flux|z-image|qwen-image|stable-?diffusion|\bsdxl\b|\bsd3\b|hidream|pixart|kolors|playground-v|lumina-image|\bchroma\b/
    .test(name);
}
/** Multimodal models that can READ an image the user sends (vision/OCR), as
   opposed to models that GENERATE images. Used to offer image upload in chat. */
export function isVisionModel(model: string): boolean {
  const name = (model || '').toLowerCase();
  if (isLikelyImageGenerationModel(name)) return false; // generators, not readers
  return /vision|llava|bakllava|moondream|minicpm-?v|\bvl\b|-vl\b|\bvl[:-]|qwen2\.?5?-?vl|granite[\w.-]*vision|\bocr\b|smolvlm|pixtral|gemma3|llama3\.2-vision|internvl|cogvlm|florence/.test(name);
}
export function isBenchmarkResult(value: unknown): value is BenchmarkResult {
  if (!isRecord(value) || !isRecord(value.scores)) return false;
  return (
    typeof value.model === 'string' &&
    typeof value.baseUrl === 'string' &&
    typeof value.completedAt === 'string' &&
    typeof value.elapsedMs === 'number' &&
    typeof value.scores.total === 'number' &&
    typeof value.scores.grade === 'string'
  );
}

export function isListTestResult(value: unknown): value is ListTestResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.winner === 'string' &&
    Array.isArray(value.results) &&
    value.results.every(isTestedModelScore) &&
    (value.failures === undefined || (Array.isArray(value.failures)
      && value.failures.every((f) => isRecord(f) && typeof f.model === 'string' && typeof f.reason === 'string')))
  );
}

/**
 * The entries of a saved record that pass the guard, or null when it is not a
 * record at all.
 *
 * The all-or-nothing guards below treated one entry that failed (a score saved
 * before a field existed, a hand edit) as the whole record being unusable, and
 * the fallback then wrote the empty state over the file: every saved score gone
 * for one bad row.
 */
export function keepValidEntries<T>(value: unknown, guard: (entry: unknown) => entry is T): Record<string, T> | null {
  if (!isRecord(value)) return null;
  const kept: Record<string, T> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (guard(entry)) kept[key] = entry;
  }
  return kept;
}

export function isModelScores(value: unknown): value is Record<string, TestedModelScore> {
  if (!isRecord(value)) return false;
  return Object.values(value).every(isTestedModelScore);
}

export function isBenchmarkByModel(value: unknown): value is Record<string, BenchmarkResult> {
  if (!isRecord(value)) return false;
  return Object.values(value).every(isBenchmarkResult);
}

export function isTestedModelScore(value: unknown): value is TestedModelScore {
  if (!isRecord(value)) return false;
  return (
    typeof value.model === 'string' &&
    typeof value.total === 'number' &&
    typeof value.grade === 'string' &&
    typeof value.speed === 'number' &&
    typeof value.sobriety === 'number' &&
    typeof value.fit === 'number' &&
    typeof value.completedAt === 'string'
  );
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
export function normalizeBenchmarkResultModel(result: BenchmarkResult, model: string): BenchmarkResult {
  return result.model === model ? result : { ...result, model };
}

export function upsertBenchmarkResults(
  current: Record<string, BenchmarkResult>,
  results: BenchmarkResult[],
) {
  return results.reduce<Record<string, BenchmarkResult>>((next, result) => {
    next[normalizeModelKey(result.model)] = result;
    return next;
  }, { ...current });
}

export function getRecentModelScores(modelScores: Record<string, TestedModelScore>) {
  return Object.values(modelScores)
    .filter(isTestedModelScore)
    .sort((left, right) => Date.parse(right.completedAt) - Date.parse(left.completedAt));
}


export function buildShareableScorecard(
  ranked: TestedModelScore[],
  taskPicks: TaskPick[],
  system: SystemProfile,
): string {
  const gpu = system.gpu.model ?? 'Unknown GPU';
  const vram = system.gpu.vramGb ? `${system.gpu.vramGb} GB VRAM` : 'no discrete GPU';
  const ram = system.memory.totalGb ? `${Math.round(system.memory.totalGb)} GB RAM` : '';
  const os = system.platform === 'darwin' ? 'macOS' : system.platform === 'win32' ? 'Windows' : 'Linux';
  const rigLine = [gpu, vram, ram, os].filter(Boolean).join(' · ');

  // Markdown table — works natively on Reddit, Discord, GitHub
  const header = '| # | Model | Score | Grade | Speed | Quality | Fit |';
  const divider = '|---|-------|-------|-------|-------|---------|-----|';
  const tableRows = ranked.map((score, i) => {
    const prev = ranked[i - 1];
    // Ranking is by the one-decimal preciseTotal, so the "=" tie marker must use
    // it too — comparing integer totals marks 85.4 and 84.6 as tied (both "85").
    const tied = prev !== undefined
      && Math.abs((prev.preciseTotal ?? prev.total) - (score.preciseTotal ?? score.total)) < 0.05;
    const rank = tied ? '=' : `${i + 1}`;
    const toks = formatThroughput(score);
    return `| ${rank} | ${score.model} | ${formatMatchScore(score)} | **${score.grade}** | ${toks} | ${score.sobriety} | ${score.fit} |`;
  });

  const sections: string[] = [
    `## 🏆 My Local AI Results — RigMatch`,
    '',
    `**Rig:** ${rigLine}`,
    '',
    header,
    divider,
    ...tableRows,
  ];

  if (taskPicks.length > 0) {
    sections.push('', '**Category picks:**');
    for (const p of taskPicks) {
      sections.push(`- **${p.label}:** ${p.model} (${p.score.total} · ${p.score.grade} · ${formatThroughput(p.score)})`);
    }
  }

  sections.push(
    '',
    '---',
    '_Scored with [RigMatch](https://github.com/DaveEuson/RigMatch) — benchmarks your installed Ollama models and finds your best local AI match._',
  );

  return sections.join('\n');
}

export function getRankedModelScores(modelScores: Record<string, TestedModelScore>) {
  return Object.values(modelScores)
    .filter((s) => isTestedModelScore(s) && !isCloudModel(s.model))
    .sort(compareTestedModelScores);
}

export function getModelScore(row: ModelRow, modelScores: Record<string, TestedModelScore>) {
  const direct =
    modelScores[row.displayName] ||
    modelScores[row.installedModel?.model ?? ''] ||
    modelScores[row.installedModel?.name ?? ''] ||
    modelScores[`${row.name}:${row.tag}`];
  if (direct) return direct;
  // Fuzzy fallback: Ollama sometimes returns a more specific tag than the catalog name
  // e.g. stored as "qwen2.5:7b" but run returned "qwen2.5:7b-instruct"
  const displayNorm = normalizeModelKey(row.displayName);
  return Object.values(modelScores).find((s) => {
    const sNorm = normalizeModelKey(s.model);
    // A dash only extends a tag ("7b" to "7b-instruct"). An LM Studio key has
    // no tag, and there a dash is part of the name: an untested
    // "qwen/qwen3-4b" took the score of "qwen/qwen3-4b-2507", and could be
    // crowned Top Match on it.
    const tagged = displayNorm.includes(':') && sNorm.includes(':');
    return sNorm === displayNorm ||
      sNorm.startsWith(displayNorm + ':') ||
      displayNorm.startsWith(sNorm + ':') ||
      (tagged && (isAliasTagOf(sNorm, displayNorm) || isAliasTagOf(displayNorm, sNorm)));
  });
}

/**
 * The words Ollama adds to a tag without changing the weights: `7b` is
 * `7b-instruct` is `7b-instruct-q4_K_M`. Anything else after the dash is a
 * different download, and any dash used to do: an untested `gemma3:4b-it-qat`
 * showed `gemma3:4b`'s score.
 */
const ALIAS_TAG_SUFFIX = /^(?:(?:instruct|it|chat)(?:-q4_(?:0|k_m))?|q4_(?:0|k_m))$/;

function isAliasTagOf(longer: string, shorter: string): boolean {
  return longer.startsWith(shorter + '-') && ALIAS_TAG_SUFFIX.test(longer.slice(shorter.length + 1));
}

export function getBenchmarkForModel(
  benchmarks: Record<string, BenchmarkResult>,
  selectedModel: string,
  selectedRow?: ModelRow,
) {
  const directKeys = [
    selectedModel,
    selectedRow?.displayName,
    selectedRow?.id,
    selectedRow ? `${selectedRow.name}:${selectedRow.tag}` : '',
    selectedRow?.installedModel?.model,
    selectedRow?.installedModel?.name,
  ].filter(Boolean);

  for (const key of directKeys) {
    const direct = benchmarks[normalizeModelKey(key)];
    if (direct) return direct;
  }

  return Object.values(benchmarks)
    .filter(isBenchmarkResult)
    .find((candidate) => isBenchmarkForModel(candidate, selectedModel, selectedRow)) ?? null;
}

export function getModelAliases(row: ModelRow) {
  return Array.from(new Set([
    row.id,
    row.displayName,
    `${row.name}:${row.tag}`,
    row.installedModel?.model,
    row.installedModel?.name,
  ].filter(Boolean) as string[]));
}

export function ollamaModelMatchesAliases(model: OllamaModel, aliases: string[]) {
  return aliases.includes(model.model) || aliases.includes(model.name);
}

export function removeModelScores(current: Record<string, TestedModelScore>, aliases: string[]) {
  const normalizedAliases = aliases.map(normalizeModelKey);
  const next = { ...current };
  aliases.forEach((alias) => {
    delete next[alias];
  });
  Object.entries(next).forEach(([key, score]) => {
    if (normalizedAliases.includes(normalizeModelKey(key)) || normalizedAliases.includes(normalizeModelKey(score.model))) {
      delete next[key];
    }
  });
  return next;
}

export function removeBenchmarkResults(current: Record<string, BenchmarkResult>, aliases: string[]) {
  const normalizedAliases = aliases.map(normalizeModelKey);
  const next = { ...current };
  normalizedAliases.forEach((alias) => {
    delete next[alias];
  });
  Object.entries(next).forEach(([key, result]) => {
    if (normalizedAliases.includes(normalizeModelKey(result.model))) {
      delete next[key];
    }
  });
  return next;
}

export function removeListTestScores(current: ListTestResult | null, aliases: string[]) {
  if (!current) return null;
  const normalizedAliases = aliases.map(normalizeModelKey);
  const remaining = current.results
    .filter((score) => !normalizedAliases.includes(normalizeModelKey(score.model)))
    // The app's own comparator: the integer total alone ordered 87.5 above 87.6,
    // and the list contradicted the numbers it showed.
    .sort(compareTestedModelScores);

  if (!remaining.length) return null;

  // Spread first, so what else the show recorded (its failures) is kept.
  // A cleared model's drawing goes with its score.
  return {
    ...current,
    winner: remaining[0].model,
    results: remaining,
    ...(current.drawings ? {
      drawings: Object.fromEntries(Object.entries(current.drawings)
        .filter(([model]) => !normalizedAliases.includes(normalizeModelKey(model)))),
    } : {}),
  };
}

export function isBenchmarkForAliases(benchmark: BenchmarkResult, aliases: string[]) {
  const normalizedAliases = aliases.map(normalizeModelKey);
  return normalizedAliases.includes(normalizeModelKey(benchmark.model));
}

/**
 * The stand-in createEmptyBenchmark makes: no questions, no answers, no time.
 * It is what the screen shows before a test and after clearing scores, never a
 * result — saved and read back, it became a real 0.0 / N/A score.
 */
export function isPlaceholderBenchmark(benchmark: BenchmarkResult): boolean {
  return !(benchmark.questionCount > 0)
    && !(Array.isArray(benchmark.prompts) && benchmark.prompts.length > 0)
    && !(benchmark.elapsedMs > 0);
}

export function createEmptyBenchmark(model: string, baseUrl: string): BenchmarkResult {
  return {
    model,
    baseUrl,
    questionCount: 0,
    completedAt: new Date().toISOString(),
    elapsedMs: 0,
    prompts: [],
    scores: {
      speed: 0,
      sobriety: 0,
      stability: 0,
      fit: 0,
      total: 0,
      grade: 'N/A',
    },
  };
}

export function addSetValues(current: Set<string>, aliases: string[]) {
  const next = new Set(current);
  aliases.forEach((alias) => next.add(alias));
  return next;
}

export function removeSetValues(current: Set<string>, aliases: string[]) {
  const normalizedAliases = aliases.map(normalizeModelKey);
  return new Set([...current].filter((value) =>
    !aliases.includes(value) && !normalizedAliases.includes(normalizeModelKey(value)),
  ));
}

export function isBenchmarkForModel(
  benchmark: BenchmarkResult,
  selectedModel: string,
  selectedRow?: ModelRow,
) {
  const benchmarkKey = normalizeModelKey(benchmark.model);
  return [
    selectedModel,
    selectedRow?.displayName,
    selectedRow?.id,
    selectedRow ? `${selectedRow.name}:${selectedRow.tag}` : '',
    selectedRow?.installedModel?.model,
    selectedRow?.installedModel?.name,
  ]
    .filter(Boolean)
    .some((key) => normalizeModelKey(key) === benchmarkKey);
}

/** The load strip's words for a test this window didn't start: "Testing qwen3.5:9b · question 3 of 10". */
export function formatRunningTest(status: BenchmarkStatus): string {
  // A code-named copy reads by its family and size, not 73 characters of id.
  const model = status.model && RUNNER_CODE_NAME.test(status.model) ? getFriendlyModelName(status.model) : status.model;
  const parts: string[] = [`Testing ${model ?? 'a model'}`];
  const snap = status.snapshot;
  if (snap) {
    if (typeof snap.promptIndex === 'number' && typeof snap.promptTotal === 'number' && snap.promptTotal > 0) {
      parts.push(`question ${Math.min(snap.promptTotal, snap.promptIndex + 1)} of ${snap.promptTotal}`);
    }
    if (typeof snap.runIndex === 'number' && typeof snap.runTotal === 'number' && snap.runTotal > 1) {
      parts.push(`run ${snap.runIndex + 1} of ${snap.runTotal}`);
    }
  }
  return parts.join(' · ');
}


export function getResultExplanation(
  model: string,
  profile: ModelProfile,
  score?: TestedModelScore,
  host?: NetworkHost,
  benchmark?: BenchmarkResult | null,
  system?: SystemProfile,
) {
  if (!score) {
    return {
      title: 'No chemistry test yet',
      body: `Run a model test and RigMatch will explain whether ${profile.agentName} is a good fit for ${host?.hostname ?? 'this computer'}.`,
      bottleneck: null as string | null,
    };
  }

  const strongestTrait = score.sobriety >= score.speed && score.sobriety >= score.fit
    ? 'it followed instructions well'
    : score.speed >= score.fit
      ? 'it answered quickly'
      : 'it fits this computer comfortably';
  const caution = score.total >= 88
    ? 'This one is worth chatting with first.'
    : score.fit < 70
      ? 'Watch the hardware fit before long runs.'
      : score.sobriety < 75
        ? 'Use it for lighter tasks until it proves itself on stricter prompts.'
        : 'It is usable, but another contestant may be a stronger daily driver.';

  // Bottleneck detection
  let bottleneck: string | null = null;
  const vramGb = system?.gpu.vramGb ?? 0;
  const ramGb = system?.memory.totalGb ?? 0;
  const tps = benchmark?.avgTokensPerSecond ?? 0;
  const firstToken = benchmark?.avgFirstTokenMs ?? 0;
  const gpuName = system?.gpu.model ?? '';
  const hasGpu = Boolean(gpuName && gpuName !== 'Unknown' && !gpuName.toLowerCase().includes('integrated'));

  const modelSizeGb = (() => {
    const m = model.match(/([\d.]+)b\b/i);
    if (!m) return 0;
    return parseFloat(m[1]) * 0.7; // rough GB estimate per billion params
  })();

  if (!hasGpu && tps > 0 && tps < 15) {
    bottleneck = 'Running on CPU — no GPU detected. Install CUDA drivers and ensure Ollama is using your GPU (`ollama ps` shows which device is active). Expect 5–20× faster speeds after.';
  } else if (vramGb > 0 && modelSizeGb > 0 && modelSizeGb > vramGb * 0.95) {
    const overflow = Math.round((modelSizeGb - vramGb) * 10) / 10;
    bottleneck = `Model (~${Math.round(modelSizeGb)} GB) exceeds your ${vramGb} GB VRAM by ~${overflow} GB. Ollama spills the overflow to system RAM, which is 5–20× slower. Try a smaller variant or a quantized Q4 build.`;
  } else if (tps > 0 && tps < 10 && hasGpu) {
    bottleneck = `Only ${Math.round(tps)} tok/s despite a GPU — Ollama may not be using it. Run \`ollama ps\` while testing to confirm GPU is active. Updated drivers or a CUDA reinstall often fix this.`;
  } else if (firstToken > 5000) {
    bottleneck = `First token took ${(firstToken / 1000).toFixed(1)}s. Long load time suggests the model is being read from a slow drive or paged from RAM. Moving your Ollama model folder to an SSD helps significantly.`;
  } else if (ramGb > 0 && ramGb < 16 && score.speed < 50) {
    bottleneck = `Low system RAM (${ramGb} GB detected). When VRAM overflows, the system RAM becomes the bottleneck. 32 GB+ makes a noticeable difference for larger models.`;
  } else if (score.sobriety < 50) {
    bottleneck = 'Answer quality is very low — the model may have misunderstood the test prompts or hit the output token limit mid-answer. It may be an instruction-tuned model that needs a system prompt, or it needs a longer context.';
  }

  return {
    title: `${profile.agentName} scored ${formatMatchScore(score)} (${score.grade})`,
    body: `${model} is a ${score.grade} match because ${strongestTrait}, scored ${score.speed}% speed, ${score.sobriety}% answer quality, and ${score.fit}% computer fit on ${host?.hostname ?? 'this computer'}. ${caution}`,
    bottleneck,
  };
}

export function getRigPick(
  rows: ModelRow[],
  scores: Record<string, TestedModelScore>,
  vramGb: number,
  clearedMatches = new Set<string>(),
  gpuModel?: string,
  /** One card's memory where several split models (ScoreDriftMachine). */
  cardVramGb?: number,
  /** The cards' one name where several split models (ScoreDriftMachine). */
  cardsName?: string,
): RigPick | null {
  const fittingRows = rows.filter((row) => modelFitsVram(row, vramGb) && !isClearedTopMatch(row, clearedMatches));
  if (fittingRows.length === 0) return null;

  // Only a score measured on this computer can make a model its Top Match. One
  // from a networked Ollama, or from before a card swap, carries the other
  // machine's speed and fit; the grades and crowns already leave those out.
  const measuredHere = (score: TestedModelScore) => {
    const drift = scoreDrift(score, { gpuModel, cardsName, vramGb, cardVramGb });
    return drift !== 'measured-elsewhere' && drift !== 'hardware-changed';
  };
  const scoredPick = fittingRows
    .map((row) => ({ row, score: getModelScore(row, scores) }))
    .filter((item): item is { row: ModelRow; score: TestedModelScore } =>
      Boolean(item.score) && !isCloudModel(item.row.displayName) && measuredHere(item.score!))
    .sort((left, right) => compareTestedModelScores(left.score, right.score))[0];

  if (scoredPick) {
    return {
      row: scoredPick.row,
      score: scoredPick.score,
      profile: getModelProfile(scoredPick.row.displayName),
      tone: 'scored',
      fitLabel: getRigPickFitLabel(scoredPick.row, vramGb),
      reason: `${scoredPick.row.displayName} has the highest saved Match score that still fits this computer.`,
    };
  }

  const installedPick = fittingRows
    .filter((row) => row.installed)
    .sort((left, right) => getHardwareRecommendationScore(right, vramGb) - getHardwareRecommendationScore(left, vramGb))[0];

  if (installedPick) {
    return {
      row: installedPick,
      profile: getModelProfile(installedPick.displayName),
      tone: 'installed',
      fitLabel: getRigPickFitLabel(installedPick, vramGb),
      reason: `${installedPick.displayName} is already installed and sized for this rig. Give this contestant the first test.`,
    };
  }

  const downloadPick = fittingRows
    .filter((row) => row.live)
    .sort((left, right) => getHardwareRecommendationScore(right, vramGb) - getHardwareRecommendationScore(left, vramGb))[0];

  if (!downloadPick) return null;

  return {
    row: downloadPick,
    profile: getModelProfile(downloadPick.displayName),
    tone: 'download',
    fitLabel: getRigPickFitLabel(downloadPick, vramGb),
    reason: `${downloadPick.displayName} looks like the best download candidate for this hardware. Bigger models can wait for a stronger rig.`,
  };
}

export function isClearedTopMatch(row: ModelRow, clearedMatches: Set<string>) {
  if (clearedMatches.size === 0) return false;
  const clearedKeys = new Set([...clearedMatches].map(normalizeModelKey));
  return getModelAliases(row).some((alias) => clearedMatches.has(alias) || clearedKeys.has(normalizeModelKey(alias)));
}

export function getHardwareRecommendationScore(row: ModelRow, vramGb: number) {
  const sizeGb = row.sizeGb ?? 0;
  const targetGb = vramGb > 0 ? Math.max(2, vramGb * 0.55) : 4;
  const statusBoost = row.installed ? 40 : row.live ? 8 : 0;
  const sizeBoost = Math.min(sizeGb, targetGb) * 3;
  const distancePenalty = Math.abs(sizeGb - targetGb) * 4;

  return statusBoost + sizeBoost - distancePenalty;
}

export function getRigPickFitLabel(row: ModelRow, vramGb: number) {
  if (!row.sizeGb) return 'Size unknown';
  if (vramGb <= 0) return `${formatGb(row.sizeGb)} model`;
  const headroomGb = Math.max(0, vramGb - row.sizeGb);
  if (headroomGb >= Math.max(2, vramGb * 0.25)) return `${formatGb(headroomGb)} headroom`;
  if (headroomGb > 0) return `${formatGb(headroomGb)} tight headroom`;
  return 'RAM-assisted';
}

export function sortModelRows(
  rows: ModelRow[],
  sortKey: ModelSortKey,
  direction: SortDirection,
  queuedModelIds: Set<string>,
  modelScores: Record<string, TestedModelScore>,
  benchmarkByModel: Record<string, BenchmarkResult> = {},
) {
  const directionFactor = direction === 'asc' ? 1 : -1;

  /**
   * Ties break by name, and the tie-break turns with the column.
   *
   * Every real comparison here is multiplied by directionFactor and the
   * tie-break was not, so it always resolved a-to-z whichever way the header
   * arrow pointed. On a column where most rows tie that is most of the
   * ordering: the default sort is by status, and getModelStatusRank returns 3
   * for every installed model, so toggling Status reversed the groups and left
   * the rows inside them alone. Clicking a header did not reverse the list it
   * was pointing at.
   */
  const byName = (left: ModelRow, right: ModelRow) =>
    left.displayName.localeCompare(right.displayName) * directionFactor;

  return [...rows].sort((left, right) => {
    if (sortKey === 'size') {
      if (left.sizeGb == null && right.sizeGb == null) return byName(left, right);

      // Unknown size sorts last in both directions, deliberately: it is absent
      // data rather than a small number, and floating it to the top of the
      // ascending list would read as "these are the smallest".
      if (left.sizeGb == null) return 1;
      if (right.sizeGb == null) return -1;

      const sizeDelta = left.sizeGb - right.sizeGb;
      return sizeDelta === 0 ? byName(left, right) : sizeDelta * directionFactor;
    }

    const leftValue = getModelSortValue(left, sortKey, queuedModelIds.has(left.displayName), modelScores, benchmarkByModel);
    const rightValue = getModelSortValue(right, sortKey, queuedModelIds.has(right.displayName), modelScores, benchmarkByModel);

    if (typeof leftValue === 'number' && typeof rightValue === 'number') {
      const delta = leftValue - rightValue;
      return delta === 0 ? byName(left, right) : delta * directionFactor;
    }

    const textDelta = String(leftValue).localeCompare(String(rightValue), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
    // Two rows with the same maker, country or skill list still need an order,
    // and leaving it to input order made the table shuffle as rows arrived.
    return textDelta === 0 ? byName(left, right) : textDelta * directionFactor;
  });
}

export function getModelSortValue(
  row: ModelRow,
  sortKey: ModelSortKey,
  queued: boolean,
  modelScores: Record<string, TestedModelScore>,
  benchmarkByModel: Record<string, BenchmarkResult> = {},
) {
  switch (sortKey) {
    case 'params':
      return getParamSortValue(row.params);
    case 'skill':
      return getModelGoodForTags(row).join(' ');
    // 'origin' has always sorted by country while the column showing it was
    // labeled "By" and printed the organization — so sorting by the maker
    // sorted by where they are. Now that country has its own column, the two
    // keys can mean what their headers say.
    case 'maker':
      return row.publisher ?? getModelOrigin(row.displayName).organization;
    case 'origin':
      return getDisplayCountry(row.displayName, row.publisher) ?? 'zzz';
    case 'source':
      return row.source;
    case 'status':
      return getModelStatusRank(row, queued);
    case 'score': {
      // Use the one-decimal precise total so near-ties order the same way the
      // Scorecards ranking does, not alphabetically off a coarser integer total.
      const score = getModelScore(row, modelScores);
      return score ? getScoreSortTotal(score) : -1;
    }
    case 'speed':
      // Rank strictly by measured tok/s (a single scale), looked up with the same
      // normalized key benchmarkByModel is stored under. Untested rows sort last,
      // matching the "Not tested" cell — no mixing in the 0-100 speed score.
      return getBenchmarkForModel(benchmarkByModel, row.displayName, row)?.avgTokensPerSecond ?? -1;
    case 'pulls':
      return row.pulls ?? -1;
    case 'added':
      // Ollama's modified_at, which is when the blob last changed on this
      // machine — a pull, or a re-pull of the same tag. It answers "how long
      // have I had this", which is the question the column is for; it is not a
      // release date and does not claim to be.
      //
      // Only installed models have one at all, which is why the column appears
      // only under the Installed filter. Sorting a catalog of 322 rows by a
      // field 16 of them carry would be a list of blanks with a few dates on
      // the end.
      return row.installedModel?.modifiedAt ? Date.parse(row.installedModel.modifiedAt) || -1 : -1;
    case 'name':
    default:
      return row.displayName;
  }
}

/** Capability and runtime words for the search haystack, with the synonyms a
    person actually types — "hears" for the audio capability, "comfyui" for a
    generation row. Completion is skipped: every chat model has it, so it only
    adds noise. */
function describeCapabilitiesForSearch(row: ModelRow): string[] {
  const words: string[] = [];
  for (const capability of getModelCapabilities(row) ?? []) {
    if (capability === 'audio') words.push('audio hears listening transcribe');
    else if (capability === 'vision') words.push('vision sees reads images');
    else if (capability === 'tools') words.push('tools function calling');
    else if (capability === 'thinking') words.push('thinking reasoning');
    else if (capability !== 'completion') words.push(capability);
  }
  if (row.runtime === 'comfyui') words.push('comfyui generation');
  if (row.generationKind === 'image') words.push('image generation makes images');
  if (row.generationKind === 'video') words.push('video generation makes video');
  if (row.generationKind === 'audio') words.push('audio generation makes audio music sound');
  if (row.generationKind === 'text-encoder') words.push('text encoder');
  if (row.publisher) words.push(row.publisher);
  return words;
}

export function getModelSearchText(row: ModelRow, queued: boolean, score?: TestedModelScore) {
  const profile = getModelProfile(row.displayName);
  const goodForTags = getModelGoodForTags(row);
  return [
    row.displayName,
    row.name,
    row.tag,
    row.params,
    row.sizeGb ? formatGb(row.sizeGb) : 'unknown size',
    row.source,
    getModelOrigin(row.displayName).country,
    getModelOrigin(row.displayName).organization,
    row.pack,
    row.live ? 'live available ollama library' : 'local curated',
    getModelStatusLabel(row, queued),
    score ? `tested score ${score.total} ${score.grade}` : 'untested no score',
    profile.agentName,
    profile.archetype,
    ...profile.specialties,
    ...goodForTags,
    // Capabilities, in the words a person would type. The cold walkthrough
    // searched "audio" for a model that can hear and got "no contestants
    // match" — the ability existed, the haystack just never carried it.
    ...describeCapabilitiesForSearch(row),
  ]
    .join(' ')
    .toLowerCase();
}

export function getModelStatusLabel(row: ModelRow, queued: boolean) {
  if (row.installed) return 'Installed';
  if (queued) return 'Queued';
  if (row.live) return 'Available';
  return 'Not Installed';
}

export function getModelStatusRank(row: ModelRow, queued: boolean) {
  if (row.installed) return 3;
  if (queued) return 2;
  if (row.live) return 1;
  return 0;
}

export function getParamSortValue(params: string) {
  const match = params.match(/(\d+(?:\.\d+)?)\s*([bm])/i);
  if (!match) return -1;

  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return -1;

  return match[2].toLowerCase() === 'm' ? value / 1000 : value;
}

export function getModelSortLabel(sortKey: ModelSortKey) {
  switch (sortKey) {
    case 'params':
      return 'Brains';
    case 'size':
      return 'Size';
    case 'skill':
      return 'Good For';
    case 'maker':
      return 'By';
    case 'origin':
      return 'Made In';
    case 'source':
      return 'From';
    case 'status':
      return 'Status';
    case 'score':
      return 'Match';
    case 'speed':
      return 'Speed';
    case 'pulls':
      return 'Popularity';
    case 'added':
      return 'Added';
    case 'name':
    default:
      return 'Model';
  }
}

/**
 * Ollama 0.40 can list a model under its runner and a 64-character code
 * ("llamacpp:c97eb11d…") instead of its name: it did for qwen3.5:9b on a
 * Windows PC where the record under the real name was a link Windows refused.
 * The code is the only name that model runs under, so it stays the model's id;
 * these are the words the screen uses for it, from what Ollama reports
 * (family and size), since getFriendlyModelName made it "Llamacpp".
 */
const RUNNER_CODE_NAME = /^([a-z0-9_-]+):([0-9a-f]{64})$/i;
const codeNameLabels = new Map<string, string>();

function rememberCodeNamedModels(installedModels: OllamaModel[]) {
  for (const model of installedModels) {
    const id = model.model || model.name;
    if (!RUNNER_CODE_NAME.test(id)) continue;
    const label = [model.family, model.parameterSize].filter(Boolean).join(' ');
    if (label) codeNameLabels.set(id, label);
  }
}

export function mergeModelRows(catalog: CatalogModel[], installedModels: OllamaModel[]): ModelRow[] {
  // Every installed list passes through here (App.tsx), before anything is drawn.
  rememberCodeNamedModels(installedModels);
  const rows = catalog.map((entry) => {
    const exactName = `${entry.name}:${entry.tag}`;
    const installed = installedModels.find(
      (model) =>
        model.model === exactName ||
        model.name === exactName ||
        (entry.tag === 'latest' && (model.model || model.name).startsWith(`${entry.name}:`)),
    );

    return {
      ...entry,
      displayName: installed?.model || installed?.name || exactName,
      installed: Boolean(installed),
      ready: Boolean(installed),
      installedModel: installed,
      installLabel: installed ? 'Installed' : 'Queue',
      localProvider: installed?.provider,
      localProviderLabel: installed?.providerLabel,
      localBaseUrl: installed?.baseUrl,
      canDownload: !installed || installed.provider !== 'lm-studio',
      params: installed?.parameterSize || entry.params,
      sizeGb: installed?.sizeGb || entry.sizeGb,
    };
  });

  const dedupedRows = new Map<string, ModelRow>();
  rows.forEach((row) => {
    const key = normalizeModelKey(row.displayName);
    const existing = dedupedRows.get(key);
    if (!existing || shouldPreferModelRow(row, existing)) {
      dedupedRows.set(key, row);
    }
  });

  const existing = new Set(dedupedRows.keys());
  const extras = installedModels
    .filter((model) => !existing.has(normalizeModelKey(model.model || model.name)))
    .map((model) => ({
      id: model.model || model.name,
      name: (model.model || model.name).split(':')[0],
      tag: (model.model || model.name).split(':')[1] ?? 'latest',
      displayName: model.model || model.name,
      params: model.parameterSize || 'Installed',
      sizeGb: model.sizeGb || null,
      pack: 'Installed',
      source: model.provider === 'lm-studio' ? 'LM Studio local' : 'Ollama local',
      live: false,
      installed: true,
      ready: true,
      installedModel: model,
      installLabel: 'Installed',
      localProvider: model.provider ?? 'ollama',
      localProviderLabel: model.providerLabel ?? (model.provider === 'lm-studio' ? 'LM Studio' : 'Ollama'),
      localBaseUrl: model.baseUrl,
      canDownload: model.provider !== 'lm-studio',
    }));

  return [...extras, ...dedupedRows.values()].slice(0, MODEL_LIST_LIMIT);
}

/**
 * Most rows the Models list holds. Installed models come first, so the rows
 * cut are the uninstalled ones at the end. The list was about 415 rows in
 * November against a limit of 500, and nothing said when it would start losing
 * models; the snapshot can now make about 880, so a test fails well before this.
 */
export const MODEL_LIST_LIMIT = 1200;

// Re-exported from the leaf module so storage layers (runHistory) can key by
// model without importing this file's React/asset graph.
export { normalizeModelKey } from './modelKey.ts';

export function isCloudModel(model: string): boolean {
  const lower = (model || '').toLowerCase();
  return lower.includes('-cloud') || lower.endsWith(':cloud') || lower.includes('cloud:');
}

export function isEmbeddingModel(model: string): boolean {
  const lower = (model || '').toLowerCase();
  return lower.includes('embed') || lower.includes('minilm') || lower.includes('bge-');
}

export function shouldPreferModelRow(next: ModelRow, current: ModelRow) {
  if (next.installed !== current.installed) return next.installed;

  const nextExact = normalizeModelKey(`${next.name}:${next.tag}`) === normalizeModelKey(next.displayName);
  const currentExact = normalizeModelKey(`${current.name}:${current.tag}`) === normalizeModelKey(current.displayName);
  if (nextExact !== currentExact) return nextExact;

  if (next.live !== current.live) return next.live;
  if (Boolean(next.sizeGb) !== Boolean(current.sizeGb)) return Boolean(next.sizeGb);
  if (next.source === 'Ollama local' && current.source !== 'Ollama local') return true;

  return false;
}

export function getAgentName(model: string) {
  return getModelProfile(model).agentName;
}

export function getPlatformName(platform: string) {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform || 'This machine';
}

export function createRunProgressId(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function getCudaSummary(cuda: SystemProfile['cuda']) {
  if (cuda.status === 'not-nvidia') return 'No NVIDIA GPU';
  if (cuda.status === 'current') return `CUDA ready (${cuda.toolkitVersion})`;
  if (cuda.status === 'behind') return 'CUDA update available';
  // Driver is present but the developer toolkit (nvcc) isn't installed — models still run fine via the driver
  if (cuda.status === 'toolkit-missing') return 'Driver ready, toolkit optional';
  if (cuda.driverCudaVersion) return `Driver CUDA ${cuda.driverCudaVersion}`;
  return 'Unknown';
}

export function getCudaDetail(cuda: SystemProfile['cuda']) {
  const latest = cuda.latestToolkitVersion ? `latest ${cuda.latestToolkitVersion}` : 'latest unknown';
  const driver = cuda.driverCudaVersion ? `driver supports ${cuda.driverCudaVersion}` : 'driver CUDA unknown';

  // "Models will run on CPU" was said to every machine without an NVIDIA card,
  // which includes every Apple silicon Mac (Ollama runs on the GPU through
  // Metal) and AMD cards Ollama supports through ROCm.
  if (cuda.status === 'not-nvidia') {
    return "CUDA is only for NVIDIA graphics. Ollama uses this computer's own GPU support where it has one: Metal on Apple silicon, ROCm on supported AMD cards.";
  }

  if (cuda.status === 'current') {
    return `${driver}; ${latest}. Full CUDA acceleration active.`;
  }

  if (cuda.status === 'behind') {
    return `Toolkit ${cuda.toolkitVersion} installed; ${latest} available. Models run fine — update when convenient.`;
  }

  if (cuda.status === 'toolkit-missing') {
    // The CUDA driver is enough for Ollama to use the GPU — the toolkit (nvcc) is only needed for compiling CUDA code
    return `${driver}. Ollama uses the GPU driver directly — models run with full GPU acceleration. The CUDA Toolkit is only needed if you compile CUDA programs.`;
  }

  // The raw command failure ("Command failed: nvidia-smi libnvrm_gpu.so:
  // NvRmGpuLibOpen failed, error=4 …") was printed here as-is, on every Jetson,
  // which has no nvidia-smi. Say what is and is not known instead.
  if (!cuda.detected) {
    return "RigMatch couldn't read the CUDA version on this computer, so it can't say whether the graphics card is set up for it.";
  }
  return `${driver}; ${latest}.`;
}

/**
 * What the fit means on this computer, said as what will happen rather than
 * as a rating. LM Studio says "Full GPU Offload Possible"; RigMatch said
 * "Sweet spot", which a newcomer has to be told the meaning of. Sizes are
 * the download against the card's memory, as getHardwareFit measures them.
 */
export function describeFitPlainly(row: Pick<ModelRow, 'params' | 'sizeGb' | 'fitOverride'>, vramGb: number): string {
  const fit = getHardwareFit(row, vramGb);
  // Video models are sized by the Video Lab's rules, which say it their way.
  if (row.fitOverride) return fit.label;
  const sizeGb = row.sizeGb ?? 0;
  // Non-breaking, so a narrow panel never splits "12 GB" across two lines.
  const numbers = sizeGb > 0 && vramGb > 0
    ? ` (${`${formatGb(sizeGb)} of ${formatGb(vramGb)}`.replace(/ /g, '\u00a0')})`
    : '';
  switch (fit.tone) {
    case 'sweet-spot':
      return `Runs fully on your graphics card, with room to spare${numbers}`;
    case 'good':
      return `Runs fully on your graphics card${numbers}`;
    case 'tight':
      if (vramGb <= 0) return 'Small enough to try. RigMatch could not read your graphics card';
      if (vramGb < USABLE_VRAM_MIN_GB) return 'Small enough to run on the processor. Your graphics card is too small to hold a model';
      return sizeGb > vramGb
        ? `Bigger than your graphics card, so part of it runs on the processor and it is slower${numbers}`
        : `Only just fits on your graphics card${numbers}`;
    case 'out-of-league':
      if (vramGb < USABLE_VRAM_MIN_GB) return 'Too big to run on the processor alone';
      // Ruled out on its parameter count, not its size: "Too big for this PC
      // (26 GB of 32 GB)" contradicted itself for a squeezed 70B model.
      return sizeGb > 0 && sizeGb <= vramGb
        ? `Too big for this PC: a ${row.params} model needs a much bigger graphics card`
        : `Too big for this PC${numbers}`;
    default:
      // With a size known, getHardwareFit always has an answer now.
      return 'Its size is unknown, so RigMatch cannot tell yet';
  }
}

/** Families with no chat format, found on a real install: fill-in-the-middle code models. */
const COMPLETION_ONLY_FAMILIES = /^(?:starcoder2?|codegemma:2b)(?::|$)/i;

/**
 * A model that completes text but cannot chat. Whether it has a chat format is
 * only known once it is installed, so before then the families found without
 * one are named: starcoder2 showed "Chat" in the catalog and "cannot chat"
 * after its download.
 */
export function isCompletionOnly(row: ModelRow): boolean {
  return lacksChatFormat(row) || (row.installedModel?.chatFormat === undefined && COMPLETION_ONLY_FAMILIES.test(row.displayName));
}

/**
 * What a model can do, in plain words, from what its provider reports (the
 * same capabilities every filter reads), falling back to its name where the
 * provider says nothing. LM Studio shows these as chips on every model; the
 * panel knew them and never said.
 */
export function describeAbilities(row: ModelRow): string[] {
  if (row.generationKind) {
    return [row.generationKind === 'image' ? 'Makes images'
      : row.generationKind === 'video' ? 'Makes video'
        : row.generationKind === 'audio' ? 'Makes audio'
          : 'Reads prompts for picture and video models'];
  }
  const reported = getModelCapabilities(row) ?? [];
  if (isEmbeddingModel(row.displayName) || (reported.includes('embedding') && !reported.includes('completion'))) {
    return ['Turns text into search data. It does not chat'];
  }
  const kind = nonChatKind(row);
  if (kind) return [NON_CHAT_NOTE[kind]];
  // Ollama's image models report 'image' and nothing else.
  if (isImageGenerationModel(row)) return ['Makes images'];
  const notInstalled = row.installedModel?.chatFormat === undefined;
  if (isOcrModel(row) && (lacksChatFormat(row) || notInstalled)) return ['Reads the text in pictures. It does not chat'];
  const completionOnly = isCompletionOnly(row);
  const abilities: string[] = [];
  if (canGenerateText(row)) abilities.push(completionOnly ? 'Completes text, but cannot chat' : 'Chat');
  if (canReadImages(row)) abilities.push('Sees images');
  if (canHearAudio(row)) abilities.push('Hears audio');
  if (reported.includes('tools')) abilities.push('Uses tools');
  if (reported.includes('thinking')) abilities.push('Thinks before answering');
  return abilities;
}

export function getSelectedContestantBlurb(
  row: ModelRow,
  profile: ModelProfile,
  score: TestedModelScore | undefined,
  hardwareFit: HardwareFit,
) {
  // A generation model never reaches Speed Dating, so nothing below applies —
  // and the profile passed in is the personality profiler's invention, which
  // described a video checkpoint as "chat, utility, experiments" in review.
  if (row.generationKind) {
    const makes = row.generationKind === 'text-encoder'
      ? 'reads prompts for image and video models'
      : row.generationKind === 'audio' ? 'makes audio' : `makes ${row.generationKind}s`;
    return `${row.displayName} ${makes} on ComfyUI. It does not chat, so it skips Speed Dating — test it from its own row instead.`;
  }

  // The fit is the panel's own Fit line now (describeFitPlainly). Repeating
  // it here put "2 GB leaves comfortable headroom on 12 GB" on screen twice.
  if (score) {
    return `${row.displayName} scored ${score.total} (${score.grade}) on this rig.`;
  }

  if (row.installed) {
    return `${row.displayName} is installed and ready to test.`;
  }

  if (hardwareFit.recommend) {
    return `${row.displayName} looks like a realistic download for this rig. ${profile.specialties.join(', ')}.`;
  }

  return `${row.displayName} is listed in the model pool, but RigMatch is cautious here: ${hardwareFit.detail}`;
}

export function getLocalRigDetailCards(host: NetworkHost, system: SystemProfile, ollama: OllamaStatus) {
  const primaryNetwork = system.networks.find((network) => !network.isVirtual) ?? system.networks[0];
  const adapterLabel = primaryNetwork ? `${primaryNetwork.name} · ${primaryNetwork.subnet}.x` : 'Adapter unknown';

  return [
    {
      label: 'OS',
      value: getPlatformName(system.platform),
      detail: `${system.os.distro || 'Unknown OS'} ${system.os.release || ''}`.trim(),
    },
    {
      label: 'CPU',
      value: system.cpu.brand,
      detail: `${system.cpu.physicalCores} cores · ${system.cpu.cores} threads · ${system.cpu.loadPercent}% load`,
    },
    {
      label: 'GPU',
      value: system.gpu.model,
      detail: `${system.gpu.vramGb || '?'} GB VRAM · driver ${system.gpu.driverVersion}`,
    },
    {
      label: 'Memory',
      value: `${system.memory.usedGb} / ${system.memory.totalGb} GB`,
      detail: `${system.memory.availableGb} GB available`,
    },
    {
      label: 'Storage',
      value: `${system.storage.availableGb} GB free`,
      detail: `${system.storage.sizeGb} GB total · ${system.storage.mount || 'primary disk'}`,
    },
    {
      label: 'CUDA',
      value: getCudaSummary(system.cuda),
      detail: getCudaDetail(system.cuda),
    },
    {
      label: 'Ollama',
      value: ollama.version ? `v${ollama.version}` : host.version ? `v${host.version}` : 'Version unknown',
      detail: `${ollama.models.length || host.models} models · ${host.pingMs ?? ollama.pingMs ?? '?'} ms`,
    },
    {
      label: 'Network',
      value: host.ip,
      detail: adapterLabel,
    },
  ];
}

export function getRemoteRigDetailCards(host: NetworkHost) {
  if (host.discovery === 'computer') {
    return [
      {
        label: 'Machine',
        value: host.hostname,
        detail: host.ip,
      },
      {
        label: 'Ollama API',
        value: 'Phase 2',
        detail: 'Remote systems are disabled in v1.',
      },
      {
        label: 'Open Ports',
        value: host.openPorts?.length ? host.openPorts.join(', ') : 'None seen',
        detail: 'Computer discovery is not the same as Ollama access.',
      },
      {
        label: 'Next Step',
        value: 'Use local Ollama',
        detail: 'Install and test models on this computer for v1.',
      },
    ];
  }

  return [
    {
      label: 'Endpoint',
      value: host.ip,
      detail: host.baseUrl,
    },
    {
      label: 'Provider',
      value: host.provider,
      detail: host.version ? `Ollama v${host.version}` : 'Version not reported',
    },
    {
      label: 'Inventory',
      value: `${host.models} models`,
      detail: `${host.status} · ${host.pingMs ?? '?'} ms`,
    },
    {
      label: 'Hardware',
      value: host.isDemo ? 'Sample profile' : 'Runner needed',
      detail: host.isDemo
        ? 'Preview data, not a real machine scan.'
        : 'Ollama API does not expose CPU/GPU/RAM yet.',
    },
  ];
}



export function isHostBenchmarkReady(host: NetworkHost | undefined, ollama: OllamaStatus) {
  return !getHostBenchmarkBlocker(host, ollama);
}

export function getModelRuntime(row: ModelRow | undefined, ollama: OllamaStatus): { provider: LocalModelProvider; providerLabel: string; baseUrl: string } {
  const provider = row?.localProvider ?? 'ollama';
  return {
    provider,
    providerLabel: row?.localProviderLabel ?? (provider === 'lm-studio' ? 'LM Studio' : 'Ollama'),
    baseUrl: row?.localBaseUrl ?? row?.installedModel?.baseUrl ?? ollama.baseUrl,
  };
}

export function getModelBenchmarkBlocker(row: ModelRow | undefined, host: NetworkHost | undefined, ollama: OllamaStatus) {
  // Checked before the host, because no host can run it: a benchmark asks
  // questions and grades answers, and a checkpoint has no chat endpoint to
  // ask. The row action cell and the shortlist were gated for this; the
  // detail panel's TEST MODEL calls straight through to here and was not.
  if (row && lacksChatFormat(row)) return noChatFormatReason(row.displayName);
  const kind = row && nonChatKind(row);
  if (row && kind) {
    return `${row.displayName} cannot be tested this way — the test asks questions and grades the answers. ${NON_CHAT_NOTE[kind]}`;
  }
  if (row && !canJoinComparison(row)) {
    return `${row.displayName} cannot be tested this way — the test asks questions and grades the answers, and this model draws instead of chatting. Run it from the Lab.`;
  }
  if (row?.localProvider === 'lm-studio') return null;
  return getHostBenchmarkBlocker(host, ollama);
}

export function getLineupBenchmarkBlocker(rows: ModelRow[], host: NetworkHost | undefined, ollama: OllamaStatus) {
  return rows.some((row) => row.localProvider !== 'lm-studio') ? getHostBenchmarkBlocker(host, ollama) : null;
}

export function getHostBenchmarkBlocker(host: NetworkHost | undefined, ollama: OllamaStatus) {
  if (!host || host.isLocal || host.isDemo) {
    return ollama.ready ? null : 'Ollama must be running before RigMatch can test a model.';
  }

  if (host.discovery === 'computer') {
    return `${host.hostname} is not available in RigMatch v1. Remote systems are planned for RigMatch 2.0.`;
  }

  if (host.status.toLowerCase() !== 'ready' || !host.provider.toLowerCase().includes('ollama')) {
    return `${host.hostname} is not ready for testing yet. RigMatch needs an Ollama API at ${host.baseUrl}.`;
  }

  return null;
}

export function getNavLabel(id: NavId) {
  return navItems.find((item) => item.id === id)?.label ?? 'Panel';
}

export function getThemeLabel(id: ThemeId) {
  return themeOptions.find((theme) => theme.id === id)?.label ?? 'Stage Plum';
}

export function getSavedThemeId(): ThemeId {
  const savedThemeId = window.localStorage.getItem('agentArcadeTheme');
  return isThemeId(savedThemeId) ? savedThemeId : 'orange';
}

export function getSavedUiMode(): UiMode {
  const savedMode = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
  return savedMode === 'advanced' ? 'advanced' : 'beginner';
}

/** True once the user has made an explicit Simple/Advanced choice on the
   first-launch splash. Controls whether that splash is shown. */
export function hasChosenInterfaceMode(): boolean {
  return window.localStorage.getItem(MODE_SPLASH_STORAGE_KEY) != null;
}

export function isThemeId(value: string | null): value is ThemeId {
  return themeOptions.some((theme) => theme.id === value);
}

export function getModelProfile(model: string): ModelProfile {
  const modelName = model || 'Unknown model';
  const lower = modelName.toLowerCase();
  const seed = hashString(lower);
  const hue = seed % 360;
  const accentHue = (hue + 128 + (seed % 48)) % 360;

  if (lower.includes('qwen')) {
    return {
      agentName: modelName,
      archetype: 'Balanced technician',
      specialties: ['JSON/tools', 'instructions', 'daily chat'],
      hue: 128,
      accentHue: 190,
      variant: 'nova',
    };
  }

  if (lower.includes('mistral')) {
    return {
      agentName: modelName,
      archetype: 'Creative generalist',
      specialties: ['writing', 'summaries', 'brainstorming'],
      hue: 286,
      accentHue: 44,
      variant: 'visor',
    };
  }

  if (lower.includes('llama')) {
    return {
      agentName: modelName,
      archetype: 'Fast utility fighter',
      specialties: ['assistant', 'speed', 'general help'],
      hue: 205,
      accentHue: 108,
      variant: 'helmet',
    };
  }

  if (lower.includes('gemma')) {
    return {
      agentName: modelName,
      archetype: 'Small-footprint helper',
      specialties: ['low memory', 'quick chat', 'summaries'],
      hue: 42,
      accentHue: 318,
      variant: 'arcade',
    };
  }

  if (lower.includes('phi')) {
    return {
      agentName: modelName,
      archetype: 'Tiny logic specialist',
      specialties: ['coding', 'math', 'small rigs'],
      hue: 178,
      accentHue: 24,
      variant: 'pilot',
    };
  }

  if (lower.includes('embed')) {
    return {
      agentName: modelName,
      archetype: 'Embedding specialist',
      specialties: ['embeddings', 'search', 'similarity'],
      hue,
      accentHue,
      variant: 'pilot',
    };
  }

  if (lower.includes('deepseek') && (lower.includes('ocr') || lower.includes('vision') || lower.includes('vl'))) {
    return {
      agentName: modelName,
      archetype: 'Visual analyst',
      specialties: ['image analysis', 'OCR', 'vision tasks'],
      hue: 350,
      accentHue: 212,
      variant: 'chrome',
    };
  }

  if (lower.includes('deepseek')) {
    return {
      agentName: modelName,
      archetype: 'Reasoning bruiser',
      specialties: ['reasoning', 'hard prompts', 'analysis'],
      hue: 350,
      accentHue: 212,
      variant: 'chrome',
    };
  }

  return {
    agentName: modelName,
    archetype: 'Wildcard contender',
    specialties: ['chat', 'utility', 'experiments'],
    hue,
    accentHue,
    variant: ['visor', 'helmet', 'chrome', 'arcade', 'pilot', 'nova'][seed % 6] as ModelProfile['variant'],
  };
}

export const TASK_CATEGORIES = [
  { id: 'coding',    label: 'Best for coding',    keywords: ['coding', 'math', 'json/tools', 'instructions'] },
  { id: 'writing',   label: 'Best for writing',   keywords: ['writing', 'summaries', 'brainstorming'] },
  { id: 'assistant', label: 'Best assistant',     keywords: ['assistant', 'daily chat', 'general help', 'chat', 'utility'] },
  { id: 'reasoning', label: 'Best for reasoning', keywords: ['reasoning', 'hard prompts', 'logic'] },
  { id: 'tiny',      label: 'Best tiny model',    keywords: ['low memory', 'small rigs', 'quick chat'] },
  { id: 'vision',    label: 'Best for image/OCR', keywords: ['image analysis', 'ocr', 'vision'] },
  { id: 'search',    label: 'Best for search',    keywords: ['embeddings', 'search', 'similarity'] },
  { id: 'speed',     label: 'Fastest on this rig', keywords: [] },
] as const;

export type TaskCategoryId = typeof TASK_CATEGORIES[number]['id'];
export type ModelTaskFilterId = TaskCategoryId | 'uncensored' | 'imagegen' | 'videogen' | 'hears' | 'videoread' | 'audiogen';

/**
 * What the wizard can be asked for. Eight, for the seven things RigMatch
 * measures: talking and writing are two ways of asking for the one channel,
 * because a beginner looking for a writing partner does not read "chat".
 */
export type DreamTag = 'talk' | 'write' | 'code' | 'read-image' | 'hear' | 'image' | 'video' | 'audio';

export const TASK_FILTER_CHIPS: Array<{ id: ModelTaskFilterId; label: string }> = [
  { id: 'coding',     label: 'Coding' },
  { id: 'assistant',  label: 'Chat' },
  { id: 'writing',    label: 'Writing' },
  { id: 'reasoning',  label: 'Reasoning' },
  { id: 'tiny',       label: 'Tiny' },
  { id: 'imagegen',   label: 'Makes images' },
  { id: 'videogen',   label: 'Makes video' },
  { id: 'audiogen',   label: 'Makes audio' },
  { id: 'vision',     label: 'Reads images' },
  { id: 'hears',      label: 'Listens to audio' },
  { id: 'videoread',  label: 'Watches video' },
  { id: 'search',     label: 'Search' },
  { id: 'uncensored', label: 'Uncensored' },
];

/**
 * Models that read video the user sends.
 *
 * Ollama's capability vocabulary has no 'video' today and its API takes no
 * video input, so this is provider-capability first (future-proof: the moment
 * Ollama reports it, the filter lights up) with a name rule only for models
 * that exist *specifically* for video understanding. Ordinary -vl vision
 * models are deliberately not matched: they read frames as stills, and
 * claiming they "watch video" through an API that cannot send video is the
 * "Makes images: 0 models" lie with a new face. The chip row hides filters
 * with no matches, so until such a model exists this simply does not appear.
 */
export function canWatchVideo(row: CapabilityBearing): boolean {
  const capabilities = getModelCapabilities(row);
  if (capabilities?.includes('video')) return true;
  return /video-?llama|llava-?(next-?)?video|\bapollo\b|video-?chat/i
    .test(row.displayName ?? row.name ?? '');
}

// Models that produce audio live in modelKind.ts with the other kinds that do
// not chat; re-exported so the Makes audio filter and its tests keep one door.
export { isLikelyAudioGenerationModel } from './modelKind.ts';

/** Models that generate video. No local backend runs these yet, so the filter
   is usually empty — it exists so such models are recognizable when they exist. */
export function isLikelyVideoGenerationModel(name: string): boolean {
  const lower = (name || '').toLowerCase();
  if (/ocr|embed/.test(lower)) return false;
  return /\bwan\b|wan2|ltx|ltxv|cogvideo|mochi|hunyuan-?video|stable-?video|\bsvd\b|animatediff|\bveo\b|\bsora\b/.test(lower)
    || (lower.startsWith('x/') && lower.includes('video'));
}

export function isUncensoredModel(name: string): boolean {
  const lower = (name || '').toLowerCase();
  return lower.includes('uncensored') || lower.includes('abliterated') ||
    lower.includes('dolphin') || lower.includes('nous-hermes') ||
    lower.includes('openhermes') || lower.includes('hermes-3') ||
    lower.includes('hermes-2');
}

/**
 * What a family's own Ollama description says it is for.
 *
 * The profile table below knows families by name, and every family newer than
 * it fell to "chat, utility, experiments": devstral, deepcoder and
 * kimi-k2.7-code were missing from Code although their pages say coding.
 */
export function descriptionSpecialties(description: string | undefined): string[] {
  const text = description ?? '';
  return [
    /\bcod(?:e|es|ing|er|ers)\b|codebases?|programming|software engineering|developers?\b/i.test(text) ? 'coding' : '',
    /\breason(?:s|ing)?\b|\bmath(?:s|ematics)?\b/i.test(text) ? 'reasoning' : '',
    /\bwrit(?:e|es|ing)\b|creative|storytelling|role-?play/i.test(text) ? 'writing' : '',
  ].filter(Boolean);
}

/** A model made to transcribe pictures of text, not to hold a conversation. */
function isOcrModel(row: ModelRow): boolean {
  return /\bocr\b/i.test(row.displayName) || /\bOCR\b/.test(row.description ?? '');
}

/** The short list a row shows under "Good for". */
export function getModelGoodForTags(row: ModelRow): string[] {
  return allGoodForTags(row).slice(0, 5);
}

/**
 * Every "good for" tag, for filtering. The visible list stops at five, and
 * filtering on that cut dropped a model from Tiny whenever its "low memory"
 * tag landed sixth.
 */
function allGoodForTags(row: ModelRow): string[] {
  // A checkpoint is not a chat model, and running its filename through the
  // personality profiler produced "chat, utility, experiments" on a video
  // model. What it makes is already known, so nothing needs inferring.
  if (row.generationKind) {
    return row.generationKind === 'image' ? ['makes images']
      : row.generationKind === 'video' ? ['makes video']
      : row.generationKind === 'audio' ? ['makes audio']
      : ['reads prompts for image and video models'];
  }
  // A decision or audio model has no chat to be good for, whatever its name
  // resembles in the personality table.
  const kind = nonChatKind(row);
  if (kind) return [kind === 'decision' ? 'scores text' : 'makes audio'];
  const profile = getModelProfile(row.displayName);
  // What it was made for, not the "coding, chat, utility" a name-based profile
  // guessed for starcoder2: with no chat format, chat is the one thing it
  // cannot do.
  if (lacksChatFormat(row)) {
    if (isOcrModel(row)) return ['reads documents'];
    return [...descriptionSpecialties(row.description), ...profile.specialties].some((tag) => /cod/i.test(tag))
      ? ['code completion']
      : ['completes text'];
  }
  const tags = [
    isImageGenerationModel(row) ? 'makes images' : '',
    isLikelyVideoGenerationModel(row.displayName) ? 'makes video' : '',
    ...descriptionSpecialties(row.description),
    ...profile.specialties,
    row.pack,
    row.sizeGb != null && row.sizeGb <= 2.5 ? 'low memory' : '',
    row.pulls != null && row.pulls >= 500000 ? 'popular' : '',
    isUncensoredModel(row.displayName) ? 'unrestricted' : '',
  ];
  const seen = new Set<string>();

  return tags
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean)
    .map((tag) => tag
      .replace(/^balanced$/, 'balanced')
      .replace(/^lightweight$/, 'low memory')
      .replace(/^quality$/, 'quality')
      .replace(/^reasoning$/, 'reasoning'))
    .filter((tag) => {
      if (seen.has(tag)) return false;
      seen.add(tag);
      return true;
    });
}

/** Plain-language epithet for a model card in Simple Mode (no jargon). */
export function getModelEpithet(row: ModelRow): string {
  const family = getModelFamily(row.displayName);
  if (row.sizeGb != null && row.sizeGb <= 2.5) return 'small & speedy';
  switch (family) {
    case 'qwen': return 'friendly all-rounder';
    case 'mistral': return 'wordsmith';
    case 'llama': return 'quick thinker';
    case 'gemma': return 'polyglot';
    case 'phi': return 'quick thinker';
    case 'deepseek': return 'deep thinker';
    default: return 'friendly all-rounder';
  }
}

/** One plain-language "good for" line for a Simple Mode card (never specs). */
export function getModelGoodForLine(row: ModelRow): string {
  if (isLikelyImageGenerationModel(row.displayName)) return 'Turning your words into pictures';
  // Before the family: codellama is a llama and medgemma a gemma by name only.
  const niche = nicheLine(row.displayName);
  if (niche) return niche;
  const family = getModelFamily(row.displayName);
  switch (family) {
    case 'qwen': return 'Everyday questions and quick writing';
    case 'mistral': return 'Creative writing and summaries';
    case 'llama': return 'Fast everyday help and chat';
    case 'gemma': return 'Chatting and light writing';
    // phi4 is a 14B model at 8.5 GB; only the small ones suit a modest PC.
    case 'phi': return (row.sizeGb ?? 0) > 5 ? 'Everyday questions and chat' : 'Quick answers on a modest PC';
    case 'deepseek': return 'Working through tricky problems';
    default: return 'Everyday questions and chat';
  }
}

/**
 * What a model could be someone's dream for, in the wizard's own words.
 *
 * All seven things RigMatch measures, not the five the wizard used to ask
 * about: reading a picture, listening to audio and making audio were tested
 * in Advanced Mode and unaskable in Simple, so a beginner who wanted one had
 * no way to say so.
 */
export function getModelDreamTags(row: ModelRow): DreamTag[] {
  const tags: DreamTag[] = [];
  if (modelMatchesTask(row, 'assistant')) tags.push('talk');
  // The writing skill is read from the family name, and left out qwen3.5,
  // granite and ministral, so Writing opened on models from 2023.
  if (modelMatchesTask(row, 'writing') || isRecommendedGeneral(row.displayName)) tags.push('write');
  if (modelMatchesTask(row, 'coding')) tags.push('code');
  if (modelMatchesTask(row, 'vision')) tags.push('read-image');
  if (modelMatchesTask(row, 'hears')) tags.push('hear');
  if (isImageGenerationModel(row)) tags.push('image');
  if (isLikelyVideoGenerationModel(row.displayName)) tags.push('video');
  if (modelMatchesTask(row, 'audiogen')) tags.push('audio');
  return tags;
}

export function modelMatchesTask(row: ModelRow, task: ModelTaskFilterId): boolean {
  // A generation model says outright what it makes, so nothing here has to
  // infer it from a filename. "sd15.safetensors" matches no image-model name
  // rule, and inferring is what made these filters read zero.
  if (row.generationKind) {
    if (task === 'imagegen') return row.generationKind === 'image';
    if (task === 'videogen') return row.generationKind === 'video';
    if (task === 'audiogen') return row.generationKind === 'audio';
    // A checkpoint is not a chat model; it matches none of the text tasks.
    return false;
  }
  // A decision or speech model matches no goal but its own: d3 reads pictures,
  // but to score them, so "Reads images" would offer a model that cannot
  // answer. Audio makers are found by Makes audio, name or not.
  const kind = nonChatKind(row);
  if (kind) return task === 'audiogen' && kind === 'audio';
  if (task === 'uncensored') return isUncensoredModel(row.displayName);
  if (task === 'imagegen') return isImageGenerationModel(row);
  if (task === 'videogen') return isLikelyVideoGenerationModel(row.displayName);
  // Provider-reported only, no name fallback: nothing in a name reliably says
  // a model can hear, and matching one that cannot guarantees the "Failed to
  // load image or audio file" error on its scorecard.
  if (task === 'hears') return canHearAudio(row);
  // What the provider reports decides, as for hearing. gemma4 reads images and
  // its profile says "low memory, quick chat", so the keyword rule below left it
  // off Reads images while Ollama said it could see. The keywords remain only
  // for a model nothing describes.
  if (task === 'vision' && getModelCapabilities(row)) return canReadImages(row);
  if (task === 'videoread') return canWatchVideo(row);
  if (task === 'audiogen') return false;
  // Chat, writing, code and reasoning are things said in words: an embedding
  // model only turns text into numbers, and an OCR model only transcribes a
  // picture, though both carried "chat" from the default profile.
  const embedding = isEmbeddingModel(row.displayName) || (getModelCapabilities(row)?.includes('embedding') ?? false);
  if (WORD_TASKS.has(task) && (!canGenerateText(row) || embedding || isOcrModel(row) || lacksChatFormat(row))) return false;
  const category = TASK_CATEGORIES.find((c) => c.id === task);
  if (!category || category.keywords.length === 0) return true;
  const specialties = allGoodForTags(row);
  return category.keywords.some((kw) => specialties.some((sp) => sp.includes(kw)));
}

const WORD_TASKS = new Set<ModelTaskFilterId>(['assistant', 'writing', 'coding', 'reasoning']);

export type TaskPick = {
  id: TaskCategoryId;
  label: string;
  model: string;
  score: TestedModelScore;
  /**
   * True when this pick came from questions of that kind actually being asked
   * on this machine, rather than from the catalog's description of what the
   * model is generally for.
   */
  measured?: boolean;
  /** The measured score for that kind of question, when there is one. */
  taskScore?: number;
};

export function getTaskTopPicks(
  modelScores: Record<string, TestedModelScore>,
  /**
   * True when a score has drifted from the current setup (hardware changed,
   * or the tag now points at different weights). Drifted scores are excluded
   * for the same reason legacy ones are: stale calibration must not crown a
   * winner.
   */
  isDrifted?: (score: TestedModelScore) => boolean,
): TaskPick[] {
  // In Match order, so a tie on a task score goes to the better Match
  // (bestModelForTask), not to whichever model was saved first.
  const scored = Object.values(modelScores).filter(
    (s) => !isCloudModel(s.model) && !isLegacyScore(s) && !(isDrifted?.(s) ?? false),
  ).sort(compareTestedModelScores);
  if (scored.length === 0) return [];

  const picks: TaskPick[] = [];

  // The benchmark asks coding and assistant questions and scores each answer,
  // so for those two categories there is a real result to use. The rest still
  // come from the catalog's keywords, which describe the model rather than
  // its behavior here.
  const byModel = Object.fromEntries(scored.map((s) => [s.model, s.taskScores]));
  const measuredFor: Partial<Record<TaskCategoryId, TaskGroupId>> = {
    coding: 'coding',
    assistant: 'chat',
  };

  for (const category of TASK_CATEGORIES) {
    let best: TestedModelScore | null = null;
    let measured: { model: string; score: number } | null = null;

    const measuredTask = measuredFor[category.id];
    if (measuredTask) {
      measured = bestModelForTask(byModel, measuredTask, scored.map((s) => s.model));
      if (measured) {
        best = scored.find((s) => s.model === measured!.model) ?? null;
      }
    }

    if (best) {
      // Already settled by measurement.
    } else if (category.id === 'speed') {
      best = [...scored].sort((a, b) => b.speed - a.speed || compareTestedModelScores(a, b))[0] ?? null;
    } else {
      const matching = scored.filter((s) => {
        const specialties = getModelProfile(s.model).specialties.map((x) => x.toLowerCase());
        return category.keywords.some((kw) => specialties.some((sp) => sp.includes(kw)));
      });
      best = matching.length > 0 ? [...matching].sort(compareTestedModelScores)[0] : null;
    }

    if (best) {
      // Avoid duplicate model entries (keep the first matching category)
      if (!picks.some((p) => p.model === best!.model)) {
        picks.push({
          id: category.id,
          label: category.label,
          model: best.model,
          score: best,
          ...(measured ? { measured: true, taskScore: measured.score } : {}),
        });
      }
    }
  }

  return picks;
}

export function getDiskGuard(rows: ModelRow[], queuedRows: ModelRow[], freeGb: number) {
  const installedGb = rows
    .filter((row) => row.installed)
    .reduce((sum, row) => sum + (row.sizeGb || 0), 0);
  const queuedGb = queuedRows.reduce((sum, row) => sum + (row.sizeGb || 0), 0);
  const plannedGb = installedGb + queuedGb;
  const availableAfterQueue = Math.max(0, freeGb - queuedGb);
  const queuePercent = freeGb > 0 ? Math.min(100, Math.round((queuedGb / freeGb) * 100)) : 0;
  const tone = queuedGb > Math.max(0, freeGb - 10) ? 'danger' : queuedGb > freeGb * 0.4 ? 'warn' : 'ok';

  return {
    installedGb,
    queuedGb,
    plannedGb,
    availableAfterQueue,
    queuedCount: queuedRows.length,
    percent: Math.max(queuedGb > 0 ? 5 : 0, queuePercent),
    tone,
    summary:
      queuedGb === 0
        ? `${formatGb(installedGb)} installed · ${formatGb(freeGb)} free`
        : `+${formatGb(queuedGb)} queued · ${formatGb(availableAfterQueue)} free after`,
    message:
      queuedGb === 0
        ? `${formatGb(installedGb)} used by installed models.`
        : `${formatGb(installedGb)} installed + ${formatGb(queuedGb)} downloading.`,
  };
}

export function getModelQuickFilters(
  rows: ModelRow[],
  scores: Record<string, TestedModelScore>,
  vramGb: number,
): Array<{ id: ModelQuickFilterId; label: string; count: number }> {
  return [
    { id: 'all', label: 'All', count: rows.length },
    { id: 'installed', label: 'Installed', count: rows.filter((row) => row.installed).length },
    // Named for what it selects, like every other filter here.
    //
    // It was "Rig Picks", which is the app's word rather than the user's, and
    // the cost was measurable: asked for a "Good Fit" filter, RigMatch's own
    // author did not recognize this button with it open in front of him. The
    // sibling filter below already does the right thing — "Too Big" selects the
    // rows badged "Too big" — while this one selected rows badged "Good fit",
    // "Sweet spot" and "Small pick" and named none of them.
    { id: 'fits-vram', label: 'Good fit', count: rows.filter((row) => modelFitsVram(row, vramGb)).length },
    { id: 'scored', label: 'Scored', count: rows.filter((row) => Boolean(getModelScore(row, scores))).length },
    { id: 'unscored', label: 'Unscored', count: rows.filter((row) => row.installed && !getModelScore(row, scores)).length },
    { id: 'good-score', label: 'B or better', count: rows.filter((row) => isGoodScore(getModelScore(row, scores))).length },
    { id: 'low-score', label: 'Below B', count: rows.filter((row) => isLowScore(getModelScore(row, scores))).length },
    { id: 'huge', label: 'Too Big', count: rows.filter((row) => isTooBigFit(getHardwareFit(row, vramGb))).length },
    // The third answer to "will it fit": a model with no listed size is
    // neither, so with only Good fit and Too Big, 44 of 351 were out of reach
    // of both. The three counts now add up to the total.
    { id: 'unknown-size', label: 'Size unknown', count: rows.filter((row) => isSizeUnknownFit(getHardwareFit(row, vramGb))).length },
  ];
}

/**
 * Neither a good fit nor too big. Not simply tone 'unknown': a video model
 * waiting on a download token is 'unknown' and recommended too, and it would
 * have counted under Good fit and here at once.
 */
// Only an unknown size. "Not recommended and not too big" also took in a
// Mac's "Barely fits" (tight, not recommended), counted here and labelled so.
function isSizeUnknownFit(fit: HardwareFit) {
  return !fit.recommend && fit.tone === 'unknown';
}

/** Known to be too much for this computer: too big, or a Mac's "Barely fits". */
function isTooBigFit(fit: HardwareFit) {
  return !fit.recommend && fit.tone !== 'unknown';
}

export function modelMatchesQuickFilter(
  row: ModelRow,
  filter: ModelQuickFilterId,
  score: TestedModelScore | undefined,
  vramGb: number,
) {
  if (filter === 'installed') return row.installed;
  if (filter === 'fits-vram') return modelFitsVram(row, vramGb);
  if (filter === 'scored') return Boolean(score);
  if (filter === 'unscored') return row.installed && !score;
  if (filter === 'good-score') return isGoodScore(score);
  if (filter === 'low-score') return isLowScore(score);
  if (filter === 'huge') return isTooBigFit(getHardwareFit(row, vramGb));
  if (filter === 'unknown-size') return isSizeUnknownFit(getHardwareFit(row, vramGb));
  return true;
}

/**
 * The line between a good score and a poor one is where a B begins, taken
 * from MATCH_GRADE_BANDS rather than restated — if the grading ever shifts,
 * these filters shift with it instead of quietly disagreeing.
 */
const GOOD_SCORE_MIN = MATCH_GRADE_BANDS.find((band) => band.grade === 'B')?.min ?? 72;

export function isGoodScore(score: TestedModelScore | undefined): boolean {
  return Boolean(score && score.total >= GOOD_SCORE_MIN);
}

/** Scored, and badly — distinct from unscored, which is not a verdict at all. */
export function isLowScore(score: TestedModelScore | undefined): boolean {
  return Boolean(score && score.total < GOOD_SCORE_MIN);
}

export function modelFitsVram(row: ModelRow, vramGb: number) {
  return getHardwareFit(row, vramGb).recommend;
}

export function getPlatformFit(displayName: string, platform: string, arch = 'arm64'): { compatible: boolean; reason: string } {
  const lower = displayName.toLowerCase();
  const isMlx = lower.includes('-mlx') || lower.includes(':mlx');
  if (isMlx && platform !== 'darwin') {
    return {
      compatible: false,
      reason: 'MLX models require macOS with Apple Silicon and cannot run on Windows or Linux.',
    };
  }
  // MLX is Apple Silicon's framework: an Intel Mac is macOS and still cannot run it.
  if (isMlx && arch !== 'arm64') {
    return {
      compatible: false,
      reason: 'MLX models need a Mac with Apple Silicon (M1 or later). This Mac has an Intel processor.',
    };
  }
  return { compatible: true, reason: '' };
}

/** Graphics memory below this holds no model: an integrated GPU's carve-out, or an old 1 GB card. */
export const USABLE_VRAM_MIN_GB = 2;
/** The biggest download the processor runs well on its own, with no graphics memory to help. */
const PROCESSOR_MODEL_MAX_GB = 4;

export function getHardwareFit(row: Pick<ModelRow, 'params' | 'sizeGb' | 'fitOverride'>, vramGb: number): HardwareFit {
  // A video model is sized by the Video Lab's rules, which know ComfyUI
  // offloads what VRAM cannot hold (asHardwareFit in videoLineup.ts).
  if (row.fitOverride) return row.fitOverride;
  const sizeGb = row.sizeGb ?? null;
  const paramsB = getParamSortValue(row.params);
  const vramLabel = vramGb > 0 ? formatGb(vramGb) : 'detected VRAM';

  if (!sizeGb) {
    const looksHuge = paramsB >= 32 && (vramGb <= 0 || vramGb < 24);
    return looksHuge
      ? {
        tone: 'out-of-league',
        label: 'Too big',
        detail: `${row.params} models are too large for ${vramLabel} without a much larger GPU.`,
        recommend: false,
      }
      : {
        tone: 'unknown',
        label: 'Check size',
        detail: 'Model size is unknown, so RigMatch will not recommend it until the footprint is known.',
        recommend: false,
      };
  }

  // No graphics memory found, an integrated GPU's carve-out (128 MB to 2 GB)
  // or an old 1 GB card: none holds a model, so it runs on the processor, and
  // the answer is the same for all three. Sized against a carve-out, a 0.5 GB
  // Radeon 610M called llama3.2:3b too big on a PC where it runs fine. A model
  // past what the processor runs well is too big; it used to be "Check VRAM"
  // with nothing found, which read as "cannot tell" even for a 70B model.
  if (vramGb < USABLE_VRAM_MIN_GB) {
    const card = vramGb > 0 ? `${formatGb(vramGb)} of graphics memory is too little to hold a model` : 'no graphics memory was found';
    return sizeGb <= PROCESSOR_MODEL_MAX_GB
      ? {
        tone: 'tight',
        label: 'Small pick',
        detail: `${formatGb(sizeGb)} runs on the processor: ${card}.`,
        recommend: true,
      }
      : {
        tone: 'out-of-league',
        label: `Too big · ${formatGb(sizeGb)}`,
        detail: `${formatGb(sizeGb)} is too much for the processor alone, and ${card}.`,
        recommend: false,
      };
  }

  if (paramsB >= 64 && vramGb < 48) {
    return {
      tone: 'out-of-league',
      label: 'Too big',
      detail: `${row.params} is too large for this computer. ${vramLabel} VRAM should stay with smaller models.`,
      recommend: false,
    };
  }

  if (paramsB >= 32 && vramGb < 24) {
    return {
      tone: 'out-of-league',
      label: 'Too big',
      detail: `${row.params} is a heavyweight model for ${vramLabel}. Try a 3B-14B model first.`,
      recommend: false,
    };
  }

  const comfortLimit = vramGb * 0.58;
  const goodLimit = vramGb * 0.8;
  const hardLimit = Math.max(1, vramGb * 1.15);

  if (sizeGb <= comfortLimit) {
    return {
      tone: 'sweet-spot',
      label: 'Sweet spot',
      detail: `${formatGb(sizeGb)} leaves comfortable headroom on ${vramLabel}.`,
      recommend: true,
    };
  }

  if (sizeGb <= goodLimit) {
    return {
      tone: 'good',
      label: `Good fit · ${formatGb(sizeGb)}`,
      detail: `${formatGb(sizeGb)} should fit ${vramLabel} with useful headroom.`,
      recommend: true,
    };
  }

  if (sizeGb <= hardLimit) {
    const ramAssist = sizeGb > vramGb;
    return {
      tone: 'tight',
      label: ramAssist ? `RAM assist · ${formatGb(sizeGb)}` : `Tight fit · ${formatGb(sizeGb)}`,
      detail: ramAssist
        ? `${formatGb(sizeGb)} may spill past ${vramLabel}, but it is close enough for a cautious trial.`
        : `${formatGb(sizeGb)} is close to the limit for ${vramLabel}. Short tests are safer.`,
      recommend: true,
    };
  }

  // What the processor runs on its own (the rule above, under
  // USABLE_VRAM_MIN_GB) is never too big beside a small card, which holds part
  // of it while the processor runs the rest. Without this a 3 GB qwen3.5:4b was
  // a "Small pick" with 1.9 GB of graphics memory and "Too big" with 2 GB: an
  // MX450, a GT 1030, a GTX 1050 laptop.
  if (sizeGb <= PROCESSOR_MODEL_MAX_GB) {
    return {
      tone: 'tight',
      label: `RAM assist · ${formatGb(sizeGb)}`,
      detail: `${formatGb(sizeGb)} is more than ${vramLabel} holds, so the processor runs the rest from system memory.`,
      recommend: true,
    };
  }

  return {
    tone: 'out-of-league',
    label: `Too big · ${formatGb(sizeGb)}`,
    detail: `${formatGb(sizeGb)} is too much model for ${vramLabel}. Pick a smaller model for this computer.`,
    recommend: false,
  };
}

/**
 * What a download button says when the queue will not take the model, or null
 * when it will. The button used to ask "download anyway?" and then every click
 * was refused, because the queue only takes a model it recommends.
 */
export function downloadBlockedLabel(fit: HardwareFit): string | null {
  if (fit.recommend) return null;
  if (fit.tone === 'out-of-league') return 'Too big for this PC';
  if (fit.tone === 'unknown') return 'Size unknown';
  // A Mac's or Jetson's "Barely fits": known size, too little memory left beside it.
  return 'Barely fits';
}

export function sumQueuedGb(rows: ModelRow[], queuedIds: Set<string>) {
  return rows
    .filter((row) => queuedIds.has(row.displayName))
    .reduce((sum, row) => sum + (row.sizeGb || 0), 0);
}

export function getSizeRisk(sizeGb: number | null) {
  if (!sizeGb) {
    return {
      tone: 'unknown',
      message: 'Unknown download size. Check before downloading.',
    };
  }

  if (sizeGb >= 12) {
    return {
      tone: 'huge',
      message: `${formatGb(sizeGb)} is a huge model. Several of these can fill a drive quickly.`,
    };
  }

  if (sizeGb >= 7) {
    return {
      tone: 'large',
      message: `${formatGb(sizeGb)} is a large model. Watch cumulative downloads.`,
    };
  }

  if (sizeGb >= 3.5) {
    return {
      tone: 'medium',
      message: `${formatGb(sizeGb)} is a medium model.`,
    };
  }

  return {
    tone: 'small',
    message: `${formatGb(sizeGb)} is relatively light.`,
  };
}

export function getShortModelName(model: string) {
  // A code-named copy ("llamacpp:c97eb11d…") cut to 12 characters said
  // "llamacpp:c97" on the share card and the show.
  if (RUNNER_CODE_NAME.test(String(model || ''))) return getFriendlyModelName(model);
  return model.replace(':latest', '').replace(/-instruct/gi, '').slice(0, 12);
}

/**
 * A human-friendly display name for beginner surfaces: drops the namespace and
 * size tag and capitalizes. "qwen2.5:7b" becomes "Qwen2.5" and
 * "lmstudio-community/qwen2.5-coder-7b-instruct" becomes "Qwen2.5-coder". Raw
 * tags stay available as subtext — a newcomer can't pronounce, remember, or
 * choose between `ollama pull` strings.
 *
 * This comment used to claim both collapsed to "Qwen2.5". They do not, and
 * should not: a coder build is a different model from the chat one, not
 * another size of it. Caught when this became the grouping key for the models
 * table, where merging those two would have hidden a real choice.
 */
export function getFriendlyModelName(model: string): string {
  const code = String(model || '').match(RUNNER_CODE_NAME);
  if (code) {
    const known = codeNameLabels.get(model);
    return known ? known.charAt(0).toUpperCase() + known.slice(1) : `Unnamed model ${code[2].slice(0, 8)}`;
  }
  const base = String(model || '')
    .split('/').pop()!            // drop provider namespace
    .split(':')[0]                // drop the size/quant tag
    .replace(/-instruct$/i, '')
    .replace(/-\d+(\.\d+)?b$/i, ''); // trailing "-7b" style size
  if (!base) return model;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * The friendly name, plus the tag when another model in `lineup` has the same
 * friendly name. qwen3:8b and qwen3:14b are both "Qwen3", so a reveal saying
 * "You picked Qwen3. The judge picked Qwen3." read as agreement when it was not.
 */
export function getLineupModelName(model: string, lineup: readonly string[]): string {
  const friendly = getFriendlyModelName(model);
  const clash = lineup.some((other) => normalizeModelKey(other) !== normalizeModelKey(model)
    && getFriendlyModelName(other).toLowerCase() === friendly.toLowerCase());
  if (!clash) return friendly;
  // Ollama's tag ("qwen3:8b"), or LM Studio's size suffix ("qwen/qwen3-8b").
  const last = model.split('/').pop()!;
  const tag = last.includes(':') ? last.split(':').pop()! : last.match(/-(\d+(?:\.\d+)?[bm])$/i)?.[1] ?? last;
  return `${friendly} ${/^\d+(\.\d+)?[bm]$/i.test(tag) ? tag.toUpperCase() : tag}`;
}

export function getQueueChipModelName(model: string) {
  return model.replace(':latest', '').replace(/-instruct/gi, '');
}

export function createQueuedPullProgress(model: string, baseUrl?: string): PullProgressUpdate {
  return {
    id: createRunProgressId('queued-pull'),
    model,
    baseUrl,
    phase: 'queued',
    status: 'Queued',
    percent: 0,
    completedBytes: 0,
    totalBytes: null,
    speedBps: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function removePullProgress(
  current: Record<string, PullProgressUpdate>,
  model: string,
) {
  const next = { ...current };
  delete next[model];
  return next;
}

export function removePullProgressForModels(
  current: Record<string, PullProgressUpdate>,
  models: Set<string>,
) {
  const next = { ...current };
  models.forEach((model) => {
    delete next[model];
  });
  return next;
}

export function isVisiblePullProgress(progress?: PullProgressUpdate) {
  return Boolean(progress && progress.phase !== 'queued');
}

/** How long the floating download box keeps showing a download that has ended. */
export const PULL_ENDED_LINGER_MS = { complete: 5_000, failed: 15_000 } as const;

/**
 * Whether the floating download box still has something to say about this
 * download: it is running or paused, or it ended moments ago.
 *
 * The box used isVisiblePullProgress, which a finished download satisfies for
 * good (the Models rows keep it to show "Downloaded"), so "Download complete,
 * 100%" stayed on screen until the app was restarted. A failure lingers longer
 * than a success: it is the one worth reading.
 */
export function isDockWorthyPullProgress(progress: PullProgressUpdate | undefined, now: number): boolean {
  if (!progress || progress.phase === 'queued') return false;
  if (progress.phase !== 'complete' && progress.phase !== 'failed') return true;
  const ended = Date.parse(progress.updatedAt);
  return Number.isFinite(ended) && now - ended < PULL_ENDED_LINGER_MS[progress.phase];
}

/** When the next ended download stops counting for the box, or null if none will. */
export function nextDockExpiry(progressList: PullProgressUpdate[], now: number): number | null {
  const expiries = progressList
    .filter((progress) => (progress.phase === 'complete' || progress.phase === 'failed') && isDockWorthyPullProgress(progress, now))
    .map((progress) => Date.parse(progress.updatedAt) + PULL_ENDED_LINGER_MS[progress.phase as 'complete' | 'failed']);
  return expiries.length ? Math.min(...expiries) : null;
}

/**
 * Which download the floating box is about: the one the queue is fetching,
 * else one still going, else the newest that ended moments ago.
 *
 * It took the first entry it found, in the order downloads were first seen, so
 * a model finished an hour ago could fill the box while another downloaded or
 * failed beside it.
 */
export function pickDockProgress(
  progressByModel: Record<string, PullProgressUpdate>,
  pullingModel: string | null,
  now: number,
): PullProgressUpdate | undefined {
  if (pullingModel) return progressByModel[pullingModel];
  const ended = (progress: PullProgressUpdate) => progress.phase === 'complete' || progress.phase === 'failed';
  return Object.values(progressByModel)
    .filter((progress) => isDockWorthyPullProgress(progress, now))
    .sort((a, b) => Number(ended(a)) - Number(ended(b)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
}

export function getPullProgressPercent(progress: PullProgressUpdate | undefined, queued: boolean) {
  if (progress?.phase === 'complete') return 100;
  if (typeof progress?.percent === 'number') return Math.max(0, Math.min(100, progress.percent));
  return queued ? 0 : 0;
}

/**
 * How wide to draw a download's progress bar.
 *
 * The models-table row and the ticker dock both render a bar for the same
 * download, side by side, and used to compute this separately — so a finished
 * pull with no numeric percent drew 100% in one and 28% in the other, and a
 * paused one drew 12% and 28%. One function, one answer.
 *
 * The non-numeric values are deliberate placeholders, not measurements: a
 * sliver for queued, a little more for paused, and enough to look underway
 * while Ollama is still reporting layer-level progress.
 */
export function getPullTrackPercent(
  progress: PullProgressUpdate | undefined,
  { queued, paused }: { queued: boolean; paused: boolean },
) {
  const hasMeasuredPercent = typeof progress?.percent === 'number';
  if (hasMeasuredPercent || progress?.phase === 'complete') {
    return Math.max(3, Math.min(100, getPullProgressPercent(progress, queued)));
  }
  if (paused) return 12;
  if (queued) return 6;
  return 28;
}

export function getPullProgressStatusLabel(
  model: string,
  phase: PullProgressUpdate['phase'],
  queued: boolean,
  isActive: boolean,
  isStopping: boolean,
  progress?: PullProgressUpdate,
) {
  if (phase === 'failed') return 'Download failed';
  if (phase === 'complete') return 'Download complete';
  if (phase === 'paused') return 'Download paused';
  if (isStopping) return 'Stopping after current pull';
  if (isActive) return progress?.status || `Downloading ${getQueueChipModelName(model)}`;
  if (queued) return 'Queued for download';
  return progress?.status || 'Waiting for download';
}

export function getPullProgressDetailLabel(
  phase: PullProgressUpdate['phase'],
  queued: boolean,
  progress?: PullProgressUpdate,
) {
  if (phase === 'failed') return progress?.error || 'Ollama reported an error.';
  if (phase === 'complete') return '100% complete.';
  if (phase === 'paused') {
    const sizeLabel = progress?.completedBytes && progress?.totalBytes
      ? `${formatBytes(progress.completedBytes)} / ${formatBytes(progress.totalBytes)}`
      : progress?.completedBytes
        ? formatBytes(progress.completedBytes)
        : '';
    return sizeLabel ? `${sizeLabel} · paused. Resume Download continues.` : 'Paused. Resume Download continues through Ollama.';
  }
  if (phase === 'queued') return '0% · waiting for Start Download.';

  const percent = typeof progress?.percent === 'number' ? `${Math.round(progress.percent)}%` : '--%';
  const speed = formatBytesPerSecond(progress?.speedBps);
  const size = progress?.completedBytes && progress?.totalBytes
    ? `${formatBytes(progress.completedBytes)} / ${formatBytes(progress.totalBytes)}`
    : progress?.completedBytes
      ? formatBytes(progress.completedBytes)
      : queued
        ? 'waiting for bytes'
        : 'starting';

  return `${percent} · ${speed} · ${size}`;
}


export function buildDiagnosticsText(system: SystemProfile, ollama: OllamaStatus, logPath: string): string {
  const lines = [
    `RigMatch v${APP_VERSION}`,
    `OS: ${system.os.distro} ${system.os.release} (${system.platform} ${system.arch})`,
    `CPU: ${system.cpu.brand} · ${system.cpu.physicalCores} cores`,
    `RAM: ${Math.round(system.memory.totalGb)} GB`,
    `GPU: ${system.gpu.model} · ${system.gpu.vramGb} GB VRAM`,
    `Ollama: ${ollama.version ? `v${ollama.version}` : 'not detected'}`,
    `Log: ${logPath || 'unknown'}`,
  ];
  return lines.join('\n');
}

export function buildBugReportUrl(system: SystemProfile, ollama: OllamaStatus, logPath: string): string {
  const diag = buildDiagnosticsText(system, ollama, logPath);
  const body = [
    '**Describe the bug**',
    '[What happened?]',
    '',
    '**Steps to reproduce**',
    '1. ',
    '2. ',
    '',
    '**Expected behavior**',
    '[What did you expect?]',
    '',
    '**Diagnostics**',
    '```',
    diag,
    '```',
  ].join('\n');
  const params = new URLSearchParams({
    labels: 'bug',
    title: `Bug Report [v${APP_VERSION}]`,
    body,
  });
  return `${GITHUB_ISSUES_URL}?${params.toString()}`;
}


export function sumModelRowGb(rows: ModelRow[]) {
  return rows.reduce((sum, row) => sum + (row.sizeGb ?? row.installedModel?.sizeGb ?? 0), 0);
}


export function formatLogTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;

  return date.toLocaleTimeString(formatLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatHistoryTime(timestamp: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return timestamp;

  return date.toLocaleString(formatLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getScoreTimelineNote(score: TestedModelScore) {
  if (score.total >= 90) {
    return `Strong match: ${score.speed}% speed and ${score.sobriety}% answer quality.`;
  }

  if (score.fit < 70) {
    return `Hardware caution: ${score.fit}% computer fit.`;
  }

  if (score.sobriety < 75) {
    return `Needs supervision: ${score.sobriety}% answer quality.`;
  }

  return `Solid contender: ${score.speed}% speed, ${score.fit}% computer fit.`;
}

export function formatLogDetails(details: unknown) {
  if (details == null) return '';
  if (typeof details === 'string') return details;

  try {
    return JSON.stringify(details, null, 2);
  } catch {
    return String(details);
  }
}

export function formatLogsForClipboard(logs: AppLogEntry[]) {
  return logs
    .map((entry) => {
      const details = formatLogDetails(entry.details);
      return [
        `[${entry.timestamp}] ${entry.level.toUpperCase()} ${entry.source}: ${entry.message}`,
        details ? `details:\n${details}` : '',
      ].filter(Boolean).join('\n');
    })
    .join('\n\n');
}

/**
 * Filters that match on a provider-reported capability and nothing else.
 *
 * Their counts are honest but partial: a model that is not installed cannot be
 * asked what it can do. Named here so the note stays attached if more such
 * filters are added.
 */
export const CAPABILITY_ONLY_FILTERS = ['hears', 'videoread'];

/**
 * Filters whose results are ComfyUI models rather than Ollama ones.
 *
 * Listed so the "you will need ComfyUI" note appears exactly where those
 * Download buttons are, rather than being something to discover in Settings
 * after clicking one.
 */
export const GENERATION_FILTERS = ['imagegen', 'videogen', 'audiogen'];
