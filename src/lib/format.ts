// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { formatLocale } from './formatLocale.ts';

/**
 * Pure formatting and score-presentation helpers shared across the UI.
 * Extracted from App.tsx; keep this module free of React and app state.
 */

/** CSS tone class for a 0-100 Match total. */
export function getScoreTone(total: number) {
  if (total >= 90) return 'elite';
  if (total >= 80) return 'good';
  if (total >= 70) return 'ok';
  return 'low';
}

/** Letter grade for a 0-100 score. */
export function gradeFor(score: number) {
  if (score >= 95) return 'S';
  if (score >= 88) return 'A';
  if (score >= 80) return 'B+';
  if (score >= 72) return 'B';
  if (score >= 64) return 'C';
  return 'D';
}

/**
 * What the header calls its pick, and which of its buttons can work.
 *
 * With nothing scored, the header still showed a pick — the best installed
 * model that fits, or failing that the best download — under "Best Tested",
 * with "Test again" and "Use this model". A Jetson with no scorecards read
 * "BEST TESTED mistral:7b". For a model not yet downloaded both buttons were
 * dead: "Test again" only set a status line asking for an installed model.
 */
export function topPickPresentation(tone: 'scored' | 'installed' | 'download', grade: string | undefined): {
  label: string;
  testLabel: string | null;
  canUse: boolean;
} {
  if (tone === 'scored') return { label: topPickLabel(grade), testLabel: 'Test again', canUse: true };
  if (tone === 'installed') return { label: 'Untested pick', testLabel: 'Test it', canUse: true };
  return { label: 'Worth downloading', testLabel: null, canUse: false };
}

export function topPickLabel(grade: string | undefined): string {
  if (!grade) return 'Best tested';
  if (grade.startsWith('S') || grade.startsWith('A')) return 'Top Match';
  if (grade.startsWith('B')) return 'Strong contender';
  if (grade.startsWith('C')) return 'Best so far';
  return 'Best tested';
}



/** Rough human wait-time estimate from a 0-100 speed score. */
export function getResponseEstimate(speedScore: number): string {
  if (speedScore >= 90) return '~1s';
  if (speedScore >= 75) return '~3s';
  if (speedScore >= 55) return '~8s';
  if (speedScore >= 35) return '~20s';
  return '30s+';
}

/**
 * Rough tokens-per-second estimate from a 0-100 speed score.
 *
 * Only correct as a lower bound at the top of the range. The speed sub-score
 * maps 100 tok/s to 100 and clamps there, so every model at or above 100 tok/s
 * scores 90+ and this returns "20+ tok/s" for all of them -- a 4070 running a 3B
 * model measures ~365 tok/s and still lands in that bucket.
 *
 * Prefer `formatThroughput`, which uses the measured rate when one was saved.
 * This remains only for scores recorded before throughput was persisted.
 */
export function scoreToToks(speed: number): string {
  if (speed >= 90) return '20+ tok/s';
  if (speed >= 75) return '~10 tok/s';
  if (speed >= 55) return '~5 tok/s';
  if (speed >= 35) return '~2 tok/s';
  return '<2 tok/s';
}

/**
 * Generation speed for display. Uses the rate actually measured during the run
 * when it was saved, and only falls back to inferring one from the saturated
 * sub-score for older scores that predate the persisted field.
 */
export function formatThroughput(score: { speed: number; tokensPerSecond?: number }): string {
  const value = formatThroughputValue(score.tokensPerSecond);
  return value === null ? scoreToToks(score.speed) : `${value} tok/s`;
}

/**
 * The bare number for a measured throughput, without the unit -- for places that
 * supply their own label, such as the share card's stat chips. Returns null when
 * there is no usable measurement, so callers can choose their own fallback.
 *
 * Shared with `formatThroughput` so the rounding rule exists in exactly one place.
 */
export function formatThroughputValue(measured: number | undefined): string | null {
  if (typeof measured !== 'number' || !Number.isFinite(measured) || measured <= 0) return null;
  // Below ~20 tok/s the reader is waiting on the text, so a tenth is meaningful
  // (10.7 vs 10.0 is a real difference). Above it the decimal is run-to-run noise.
  return String(measured >= 20 ? Math.round(measured) : Math.round(measured * 10) / 10);
}

/** Log-scale 0-100 meter fill for Ollama library pull counts. */
export function getPopularityPercent(pulls: number | null | undefined): number {
  if (pulls == null || !Number.isFinite(pulls) || pulls <= 0) return 0;
  return Math.max(8, Math.min(100, Math.round((Math.log10(pulls + 1) / 7) * 100)));
}

export function formatPullCount(n: number | null | undefined): string {
  if (n == null) return '';
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function formatBytes(value?: number | null) {
  if (!Number.isFinite(value) || value === null || value === undefined || value < 0) return '--';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let normalized = value;
  let unitIndex = 0;

  while (normalized >= 1024 && unitIndex < units.length - 1) {
    normalized /= 1024;
    unitIndex += 1;
  }

  const precision = normalized >= 100 || unitIndex === 0 ? 0 : normalized >= 10 ? 1 : 2;
  return `${normalized.toFixed(precision)} ${units[unitIndex]}`;
}

export function formatBytesPerSecond(value?: number | null) {
  if (!Number.isFinite(value) || !value || value <= 0) return '-- MB/s';
  return `${formatBytes(value)}/s`;
}

export function formatGb(value: number) {
  if (!Number.isFinite(value)) return '? GB';
  return `${Math.round(value * 10) / 10} GB`;
}

/**
 * A model's size with one decimal every time, "2.0 GB" beside "4.7 GB", so a
 * column of sizes reads as one format. formatGb drops a trailing zero, which
 * suits a sentence ("12 GB of graphics memory") but not a list.
 */
export function formatModelGb(value: number) {
  if (!Number.isFinite(value)) return '? GB';
  return `${value.toFixed(1)} GB`;
}

export function formatMs(value: number) {
  if (!Number.isFinite(value)) return '? ms';
  if (value >= 1000) return `${Math.round((value / 1000) * 10) / 10}s`;
  return `${Math.round(value)} ms`;
}

/** A date and a time as a person reads them, "12 Sept 2026, 08:54"; empty when unreadable. */
export function formatDateTime(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? '' : at.toLocaleString(formatLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * A calendar day written as YYYY-MM-DD, as a person reads it ("24 Oct 2026").
 * Read at local noon: parsed as UTC midnight, the 24th showed as the 23rd
 * everywhere west of Greenwich.
 */
export function formatDay(day: string): string {
  const at = new Date(`${day}T12:00:00`);
  return Number.isNaN(at.getTime()) ? day : at.toLocaleDateString(formatLocale(), { dateStyle: 'medium' });
}

export function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash;
}

/** Strip Electron IPC wrapper noise from error messages before display. */
export function getErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return describeRunError(message.replace(/^Error invoking remote method '[^']+':\s*/i, '').replace(/^Error:\s*/, ''));
}

/** Whether the renderer is on a Mac; false where there is no navigator (tests, main). */
function runningOnMac(): boolean {
  return typeof navigator !== 'undefined' && /\bMac/.test(navigator.userAgent ?? '');
}

/**
 * "mlx" as the thing that could not run, not as part of a name or a path:
 * "llama runner failed: mlx not supported", "model requires MLX". A word
 * followed by "-" or "/" is a name (mlx-community/…), and is never this.
 */
function isMlxLoadError(lower: string): boolean {
  return /\bmlx\b(?![-/])/.test(lower)
    && /(not supported|unsupported|requires?|only (?:on|supported)|runner|failed to load|cannot load|can't load|unable to load)/.test(lower);
}

/**
 * The sentences describeRunError gives. describeRunFailure reads them too: the
 * show passes every error through both, and the second one used to put
 * "Ollama reported:" in front of the first one's advice.
 */
export const RUN_ERROR_TEXT = {
  mlx: 'This looks like an Apple Silicon (macOS) model — it runs on Apple\'s MLX framework, which Ollama can\'t load on Windows or Linux. Image models like x/flux2 are macOS-only for now.',
  diskFull: 'Your disk ran out of space partway through. Free some room — the Closet in Settings shows which models are taking the most — then start the download again. Partly-downloaded files are cleaned up automatically.',
  ollamaTooOld: 'This model needs a newer Ollama than the one installed. Update Ollama from ollama.com/download, then start the download again.',
  modelGone: 'Ollama does not have that model installed. It may have been removed outside RigMatch: download it again from the Models list.',
  badTag: 'That model name was not found in the library. Check the spelling, or pick it from the Models list so the exact tag comes from there.',
  downloadDropped: 'The download lost its connection. Start it again to pick up where it left off.',
  unreadable: 'The answer that came back could not be read. Try again, and if it keeps happening, restart Ollama, LM Studio or ComfyUI.',
  unreachable: 'Nothing answered on that address. The program serving it — Ollama, LM Studio, or ComfyUI — is probably not running any more. Start it and try again.',
  permission: 'Windows refused permission for that file. It is usually a folder that needs administrator rights, or an antivirus holding the file open. Try a different folder, or run the installer yourself.',
  timeout: 'That took too long and was given up on. A slow or interrupted connection is the usual cause — trying again normally works.',
} as const;

/**
 * Turn common raw failures into plain-language guidance instead of a
 * stack-trace wall. Falls through to the original message.
 *
 * Every rule here earns its place by being something a user actually saw: a
 * disk-full pull surfaced Ollama's own `no space left on device` complete with
 * a blob path, and a ComfyUI that died between the status probe and the run
 * showed the raw Electron IPC wrapper. The original text is appended where it
 * might still help someone diagnosing, but it never leads.
 */
export function describeRunError(message: string, onMac: boolean = runningOnMac()): string {
  const lower = message.toLowerCase();

  // Only Ollama failing to load an MLX model, and only off a Mac. Any message
  // with "mlx" in it used to become this, a model name such as
  // mlx-community/… included, and on a Mac it blamed Windows or Linux.
  if (!onMac && isMlxLoadError(lower)) {
    return RUN_ERROR_TEXT.mlx;
  }

  // Disk full, from Ollama's own writer or the OS.
  if (lower.includes('no space left') || lower.includes('enospc') || lower.includes('not enough space')) {
    return RUN_ERROR_TEXT.diskFull;
  }

  // The installed Ollama is too old for this model. The registry answers 412
  // and Ollama reports it as "pull model manifest: 412: … requires a newer
  // version of Ollama". This comes before the missing-tag rule on purpose:
  // that rule used to catch every "pull model manifest" error, so a real tag
  // (qwen4:35b-a3b-q4_K_M on Ollama 0.35.1) was reported as a misspelled one.
  if (lower.includes('newer version of ollama') || /pull model manifest: 412\b/.test(lower)) {
    return RUN_ERROR_TEXT.ollamaTooOld;
  }

  // Ollama's answer to a chat with a model it does not have: "model 'x' not
  // found" (0.35) or "model \"x\" not found, try pulling it first". A model
  // removed outside RigMatch partway through a show was told to check its
  // spelling, which the 404 rule below says to a pull.
  if (/model ['"][^'"]+['"] not found/.test(lower)) {
    return RUN_ERROR_TEXT.modelGone;
  }

  // A tag that does not exist upstream, usually a typo or a renamed model.
  // "pull model manifest" alone is not proof of that: the same prefix carries
  // the too-old answer above and a registry that could not be reached.
  if (lower.includes('file does not exist') || /\b404\b/.test(lower) || lower.includes('model not found')) {
    return RUN_ERROR_TEXT.badTag;
  }

  // A pull whose connection dropped. Ollama gives up with "max retries
  // exceeded: read tcp …: wsarecv: An existing connection was forcibly closed
  // by the remote host", which was shown as it came. It keeps what it has.
  if (lower.includes('max retries exceeded')) {
    return RUN_ERROR_TEXT.downloadDropped;
  }

  // A reply that is not JSON, from a provider that crashed mid-answer or a
  // proxy in the way: "SyntaxError: Unterminated string in JSON at position 55".
  if (/in json at position|unexpected end of json|is not valid json/.test(lower)) {
    return RUN_ERROR_TEXT.unreadable;
  }

  // Nothing listening: the provider went away, or was never running.
  if (lower.includes('econnrefused') || lower.includes('connection refused') || lower.includes('fetch failed')
      || lower.includes('socket hang up') || lower.includes('econnreset')) {
    return RUN_ERROR_TEXT.unreachable;
  }

  // Permission problems, most often an installer or a protected folder.
  if (lower.includes('eperm') || lower.includes('eacces') || lower.includes('permission denied')) {
    return RUN_ERROR_TEXT.permission;
  }

  if (lower.includes('etimedout') || lower.includes('timeout')) {
    return RUN_ERROR_TEXT.timeout;
  }

  return message;
}

export function compareVersionStrings(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * "1 contestant needs" / "3 contestants need".
 *
 * Pluralising the noun and leaving the verb behind produced "1 contestant need
 * downloads" on the Models screen — the sort of line that makes a working app
 * read as an unfinished one.
 */
export function countWithVerb(count: number, noun: string, singularVerb: string, pluralVerb: string): string {
  return count === 1
    ? `${count} ${noun} ${singularVerb}`
    : `${count} ${noun}s ${pluralVerb}`;
}
