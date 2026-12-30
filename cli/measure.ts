// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * rigmatch-fit --measure: RigScore's speed test, from a terminal.
 *
 * The fit grade estimates a speed from a model's size and the card; this
 * measures it, through the user's own Ollama, with the app's own test: the
 * same tiers, passage and settings (src/lib/rigScore.ts), the same runner
 * (electron/rigScoreRunner.cjs) and the same points against the same
 * reference PC, so a number here can be set beside one from the app or from
 * another computer.
 *
 * Everything here is pure or takes what it touches as an argument, so the
 * tests drive it with a stand-in Ollama. rigmatch-fit.ts supplies the real
 * hardware reading, Ollama and Ctrl+C.
 */
import runner from '../electron/rigScoreRunner.cjs';
import contention from '../electron/gpuContention.cjs';
import probe from '../electron/gpuProbe.cjs';
import { largestCardGb, pullCommand, type FitGrade } from '../src/lib/modelGrade.ts';
import {
  RIG_HEADLINE_TIER,
  RIG_REFERENCE_MACHINE,
  RIG_TIERS,
  RIG_WORKLOAD,
  rigPoints,
  type RigPoints,
  type RigStamp,
  type RigTier,
  type RigTierId,
  type TierMeasure,
} from '../src/lib/rigScore.ts';
import {
  assembleModelResult,
  assembleTierResult,
  describeDisturbance,
  rigHeadline,
  rigModelRequest,
  rigRunRequest,
  tierAvailability,
  tooBigText,
  type RigDisturbance,
  type RigMachine,
  type RigModelStamp,
  type RigProgress,
  type RigRunReply,
  type RigRunRequest,
} from '../src/lib/rigScoreRun.ts';
import { speedBand, type SpeedBand } from '../src/lib/rigScoreScale.ts';
import { gpuWord } from '../src/lib/machineWords.ts';
import { formatGb } from '../src/lib/format.ts';
import { MARQUEE_BORDER, describeHardware, marquee, rankModels, wrap, type FitHardware } from './fitCheck.ts';

type Phase = Omit<RigProgress, 'id'>;

/** "graphics card" on a PC; "GPU" on shared memory (a Mac, a Jetson), which has no card. */
export { gpuWord };

/** What the runner needs from the outside world (rigScoreRunner.cjs's runRigTier). */
export type MeasureDeps = {
  baseUrl: string;
  fetchJson: (url: string, options?: { method?: string; body?: string; signal?: AbortSignal }, timeoutMs?: number) => Promise<unknown>;
  readMachine: () => Promise<RigMachine>;
  signal?: AbortSignal;
  now?: () => number;
  /**
   * The models this run has loaded and unloaded, so the next run can tell a
   * model it is still waiting on Ollama to release from another program's.
   * Shared by every request of one command; the default is to track nothing.
   */
  loadedHere?: Set<string>;
  /** How long to wait for a model to leave the card after unloading it. Ollama frees one in about half a second. */
  unloadSettleMs?: number;
  /** How long a run waits, before checking for another program's models, for this run's own to be gone. */
  freeWaitMs?: number;
  /**
   * Looks at the card between the runs' requests for a program that came to use
   * it (gpuProbe.createGpuWatch); shared by every request of one command, which
   * start() takes a new baseline for each time. The default is not to watch.
   */
  watch?: { start: (args: { machine: RigMachine }) => Promise<void>; check: (args: { signal?: AbortSignal; last?: boolean }) => Promise<{ disturbed: boolean; reasons: string[] } | null> };
};

/** Long enough for a big model to leave a slow card; the app waits 3 s, and that was not enough here. */
export const UNLOAD_SETTLE_MS = 15_000;

const runRigTier = runner.runRigTier as (deps: MeasureDeps & {
  request: RigRunRequest;
  unloadModel: (baseUrl: string, model: string) => Promise<unknown>;
  beforeRun?: () => Promise<void>;
  onProgress?: (update: Phase) => void;
}) => Promise<RigRunReply>;
const unloadOllamaModel = runner.unloadOllamaModel as (args: {
  fetchJson: MeasureDeps['fetchJson']; baseUrl: string; model: string; settleMs?: number; pollMs?: number;
}) => Promise<boolean>;
const sameModel = runner.sameModel as (listed: string, wanted: string) => boolean;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type PsListing = { models?: Array<{ name?: string; model?: string }> } | null;
const listedIn = (listing: PsListing, model: string) => (listing?.models ?? []).some((entry) => sameModel(entry.name || entry.model || '', model));

/**
 * Before a run looks for another program's models, wait for this command's own
 * last model to be gone from Ollama. Unloading is asked for and returns, but the
 * card is not free until a moment later (a big model on a slow card took longer
 * than the app's 3 seconds), and the next run's check would see the model this
 * run had just unloaded and blame another program for it.
 */
async function waitForOwnModels(deps: MeasureDeps): Promise<void> {
  const ours = [...(deps.loadedHere ?? [])];
  if (!ours.length) return;
  const deadline = Date.now() + (deps.freeWaitMs ?? UNLOAD_SETTLE_MS);
  let asked = false;
  while (!deps.signal?.aborted) {
    const listing = await deps.fetchJson(`${deps.baseUrl}/api/ps`, { signal: deps.signal }, 3000).catch(() => null) as PsListing;
    const still = ours.filter((model) => listedIn(listing, model));
    if (!still.length) return;
    if (!asked) {
      // Ours, and still there: ask again, once, without waiting on it here.
      asked = true;
      for (const model of still) await unloadOllamaModel({ fetchJson: deps.fetchJson, baseUrl: deps.baseUrl, model, settleMs: 0 }).catch(() => false);
    }
    if (Date.now() >= deadline) return;
    await sleep(100);
  }
}

/**
 * One request through the shared runner, unloading what it loaded however it ends.
 *
 * A "busy" answer that names only models this command loaded is not another
 * program's doing: Ollama has not finished releasing them. It says so, rather
 * than blaming another program and stopping the queue.
 */
export async function runRequest(deps: MeasureDeps, request: RigRunRequest, onProgress?: (update: Phase) => void): Promise<RigRunReply> {
  const reply = await runRigTier({
    ...deps,
    request,
    beforeRun: () => waitForOwnModels(deps),
    // Best effort: keep_alive frees the card soon anyway.
    unloadModel: async (baseUrl, model) => {
      deps.loadedHere?.add(model);
      return unloadOllamaModel({ fetchJson: deps.fetchJson, baseUrl, model, settleMs: deps.unloadSettleMs ?? UNLOAD_SETTLE_MS }).catch(() => false);
    },
    onProgress,
  });
  if (reply.status === 'busy' && deps.loadedHere?.size && reply.loadedModels.every((name) => [...deps.loadedHere ?? []].some((ours) => sameModel(name, ours)))) {
    return { status: 'failed', error: `Ollama has not finished releasing ${reply.loadedModels.join(' and ')}, which this run had just unloaded. Run again in a moment.` };
  }
  return reply;
}

// ---- The command line -------------------------------------------------------

/**
 * Whether this is a --measure run, and of which model. --measure is a switch
 * and the model, if any, follows it as a plain argument, so `--measure` alone
 * and `--measure qwen3.5:9b` both work. The listing flags make no sense with
 * it: --vram grades another card, and --measure runs on this one.
 */
export function checkMeasureArgs(
  values: { measure?: boolean; json?: boolean; markdown?: boolean; all?: boolean; installed?: boolean; vram?: string; provider?: string },
  positionals: readonly string[],
): { model: string | undefined } | null {
  if (values.markdown && !values.measure) throw new Error('--markdown prints a --measure result, so add --measure to it.');
  if (values.markdown && values.json) throw new Error('--markdown and --json are two ways to print one result: use one or the other.');
  if (!values.measure) {
    // "qwen3:8b" or "llama3.2" reads as a model; "help" or "list" does not.
    const word = positionals[0];
    if (word && !/[:\d/]/.test(word)) throw new Error(`Unexpected "${word}". rigmatch-fit --help lists what it takes.`);
    if (positionals.length) throw new Error(`Unexpected "${word}". To measure a model's real speed: rigmatch-fit --measure ${word}`);
    return null;
  }
  if (positionals.length > 1) throw new Error('--measure takes one model at a time, or none to run the RigScore tiers.');
  if (values.vram !== undefined) throw new Error('--vram grades for another card, and --measure measures this one, so they do not go together.');
  if (values.all || values.installed) throw new Error('--all and --installed list models, and --measure runs them: use one or the other.');
  if ((values.provider ?? 'ollama').toLowerCase().replace(/[\s_-]/g, '') !== 'ollama') {
    throw new Error('--measure runs models through Ollama, so it works only with --provider ollama.');
  }
  return { model: positionals[0] };
}

// ---- Is something else using the card? --------------------------------------------

/**
 * What the graphics card was doing, in the app's own words and thresholds
 * (electron/gpuContention.cjs): the app checks before a test and warns, because
 * a game, a render or a browser tab held the card for a whole run once and the
 * score read as a slow PC. Ollama's own listing cannot see that, since it only
 * knows its models. The card is read by electron/gpuProbe.cjs, as the app reads
 * it (NVIDIA, any card on Windows, AMD on Linux, Apple Silicon). A card nothing
 * can read is 'unknown', which says so and why, and is never 'clear'.
 */
export type CardNote = {
  /** 'busy' and 'heavy' mean the readings say so; a known program merely being open leaves it 'clear'. */
  level: 'clear' | 'busy' | 'heavy' | 'unknown';
  /** Why, from the readings (utilisation, memory in use). Empty unless busy or heavy. */
  reasons: string[];
  /** Known graphics-heavy programs that are open, whatever the card is doing. */
  apps: string[];
  /** The readings themselves (the median of the samples), null when the card could not be read. */
  vramUsedPercent: number | null;
  utilizationPercent: number | null;
  /** The sentence for the intro: the app's "Before starting: ..." if busy, a softer line if a program is open, "could not check" if unknown, else empty. */
  message: string;
  /** What the reading came from ('nvidia-smi', 'windows-counters', 'amdgpu-sysfs', 'ioreg'); absent when there was none. */
  source?: string;
  /** Why the card could not be read, when level is 'unknown'. */
  reason?: string;
};

export type CommandRunner = (command: string, args: string[], timeoutMs: number) => Promise<{ output: string; error: string | null }>;

const assessCard = contention.assessGpuContention as (
  reading: unknown, apps?: string[], options?: { unifiedMemory?: boolean; reason?: string },
) => { level: CardNote['level']; reasons: string[]; apps: string[]; vramUsedPercent: number | null; utilizationPercent: number | null; reason?: string };

type GpuLoad = { reading: { source: string } | null; source: string | null; unreadable: string | null };
const sampleGpuLoad = probe.sampleGpuLoad as (
  context: { run: CommandRunner; platform: string; arch?: string; gpuName?: string; sysfsRoot?: string },
  options?: { samples?: number; gapMs?: number },
) => Promise<GpuLoad>;
const listProcessNames = probe.listProcessNames as (run: CommandRunner, platform: string) => Promise<string[]>;

export async function checkCard(
  run: CommandRunner,
  { platform, arch, gpuName, sysfsRoot, unifiedMemory = false, samples = 5, gapMs = 220 }: {
    platform: string; arch?: string; gpuName?: string; sysfsRoot?: string; unifiedMemory?: boolean; samples?: number; gapMs?: number;
  },
): Promise<CardNote> {
  // A median of several, as the app takes: a single reading of an ordinary
  // desktop lands anywhere from 12% to 44%.
  const load = await sampleGpuLoad({ run, platform, arch, gpuName, sysfsRoot }, { samples, gapMs });
  if (!load.reading) {
    const unreadable = assessCard(null, [], { reason: load.unreadable ?? undefined });
    return { level: 'unknown', reasons: [], apps: [], vramUsedPercent: null, utilizationPercent: null, message: contention.describeGpuContention(unreadable), ...(load.unreadable ? { reason: load.unreadable } : {}) };
  }
  const apps = contention.matchKnownGpuApps(await listProcessNames(run, platform).catch(() => []));
  const assessment = assessCard(load.reading, apps, { unifiedMemory });
  // The app calls the card "busy" when a known graphics-heavy program is merely
  // open (Steam on most gaming PCs), even with the card itself idle. Said so,
  // that is false: "busy" here means a reading says so. A program that is open
  // gets its own, softer line, and is listed so a script can see it.
  const measurablyBusy = assessment.reasons.length > 0 && (assessment.level === 'busy' || assessment.level === 'heavy');
  const open = assessment.apps.join(' and ');
  return {
    level: measurablyBusy ? assessment.level : 'clear',
    reasons: assessment.reasons,
    apps: assessment.apps,
    vramUsedPercent: assessment.vramUsedPercent,
    utilizationPercent: assessment.utilizationPercent,
    ...(load.source ? { source: load.source } : {}),
    message: measurablyBusy
      ? contention.describeGpuContention(assessment)
      : assessment.apps.length
        ? `${open} ${assessment.apps.length === 1 ? 'is' : 'are'} open, and can use the ${gpuWord(unifiedMemory)}, but the ${unifiedMemory ? 'GPU' : 'card'} itself reads quiet, so this should not matter. Closing ${assessment.apps.length === 1 ? 'it' : 'them'} gives the most accurate result.`
        : '',
  };
}

/**
 * A speed far below the grade's own estimate for this model on this card. The
 * grade is a guess, and a measured speed runs from a little under it to well
 * over (here 0.9 to 1.5 times it), so under half means something other than the model is
 * in the way: another program on the card, or a model that did not sit wholly
 * on it. Said on the result, because the points read as a slow PC otherwise.
 *
 * The 0.5 rests on one card: the ratios above are from an RTX 4070 12 GB, and
 * no other card's has been looked at. On a card the grade's speed model fits
 * worse, it could flag a healthy run, or miss a disturbed one. So it is a note
 * on the result, never a refusal, and the card check (checkCard) is the other,
 * independent signal. Move it when a second card's numbers are in.
 */
export const FAR_BELOW_ESTIMATE = 0.5;
export function farBelowEstimate(measure: Pick<TierMeasure, 'decodeTps'>, estimateTps: number | null): boolean {
  return Boolean(estimateTps && estimateTps > 0 && measure.decodeTps < estimateTps * FAR_BELOW_ESTIMATE);
}

// ---- The plan ----------------------------------------------------------------

export type PlanEntry =
  | { tier: RigTier; kind: 'run'; estimateTps: number | null }
  | { tier: RigTier; kind: 'missing'; command: string }
  | { tier: RigTier; kind: 'too-big'; needGb: number; haveGb: number; shared?: boolean }
  /** The tag Ollama lists for this tier is a cloud model: it would run on Ollama's servers. */
  | { tier: RigTier; kind: 'cloud' };

/**
 * A cloud model (CLOUD_TAG, isCloudModel in fitCheck.ts). Measured, its speed
 * would be a data centre's, stamped with this PC's card, and the prompts would
 * leave this computer.
 */
export { CLOUD_TAG, isCloudModel } from './fitCheck.ts';

export const cloudMessage = (model: string) => `${model} runs on Ollama's servers, not on this computer, so there is nothing of this computer to measure, and the prompts would leave it. rigmatch-fit --measure runs local models only.`;

/**
 * Every tier, and what happens to it here: run, if it is installed and this
 * card holds it; the download command, if it is missing (printed, never run);
 * "not run" if the card is too small, never a zero; left alone if the tag is
 * a cloud model.
 */
export function planTiers(
  hardware: Pick<FitHardware, 'vramGb' | 'unifiedMemory'>,
  installed: readonly string[],
  estimates: ReadonlyMap<string, number | null> = new Map(),
  cloud: ReadonlySet<string> = new Set(),
): PlanEntry[] {
  return RIG_TIERS.map((tier): PlanEntry => {
    if (cloud.has(tier.model)) return { tier, kind: 'cloud' };
    const availability = tierAvailability(tier, { vramGb: largestCardGb(hardware), isUnifiedMemory: hardware.unifiedMemory }, installed);
    if (availability.kind === 'too-big') return { tier, kind: 'too-big', needGb: availability.needGb, haveGb: availability.haveGb, ...(availability.shared ? { shared: true } : {}) };
    if (availability.kind === 'needs-download') return { tier, kind: 'missing', command: pullCommand(tier.model) };
    return { tier, kind: 'run', estimateTps: estimates.get(tier.model) ?? null };
  });
}

/**
 * How long the runs should take, from the fit grade's estimated speed: a load
 * (disk speed unknown, so a cautious 1.5 GB a second), then a warm-up and the
 * timed runs, each reading the passage and writing 256 tokens.
 */
export function estimateSeconds(models: ReadonlyArray<{ sizeGb: number; estimateTps: number | null }>): number {
  const runs = RIG_WORKLOAD.warmupRuns + RIG_WORKLOAD.measuredRuns;
  return models.reduce((total, { sizeGb, estimateTps }) => {
    const tps = estimateTps && estimateTps > 0 ? estimateTps : 20;
    const perRun = RIG_WORKLOAD.numPredict / tps + RIG_WORKLOAD.promptTokensTarget / (tps * 40) + 0.5;
    return total + 2 + sizeGb / 1.5 + runs * perRun + 1;
  }, 0);
}

/** "about a minute", "about 3 minutes": it is minutes, so it never says seconds. */
export function describeDuration(seconds: number): string {
  return seconds <= 75 ? 'about a minute' : `about ${Math.ceil(seconds / 60)} minutes`;
}

// ---- Running the tiers ---------------------------------------------------------

export type MeasuredTier = {
  tier: RigTier; status: 'measured'; measure: TierMeasure; stamp: RigStamp; gpuShare: number | null; points: RigPoints; band: SpeedBand;
  /** The fit grade's guess for this model on this card, to check the measure against. */
  estimateTps: number | null;
} & RigDisturbance;
export type TierLine =
  | MeasuredTier
  | { tier: RigTier; status: 'missing'; command: string }
  | { tier: RigTier; status: 'too-big' | 'cloud'; message: string }
  /** Not reached: an earlier tier was stopped, or found the card busy. */
  | { tier: RigTier; status: 'skipped' }
  | { tier: RigTier; status: 'busy' | 'stopped' | 'failed'; message: string };

export type MeasureReport = {
  lines: TierLine[];
  /** Stopped with Ctrl+C. */
  stopped: boolean;
  /** Another program's model was in the way: the test did not run, or did not keep its numbers. */
  busy: boolean;
  /** What the graphics card was doing before and after the runs (checkCard); filled in by the caller. */
  card?: { before: CardNote | null; after: CardNote | null };
};

/**
 * Path-shaped text taken out of a message, as "<path>". Ollama's own errors can
 * carry one ("unable to load model: C:\Users\Alice Smith\.ollama\models\blobs\
 * sha256-..."), and a path holds the person's name. The terminal output is
 * pasted into bug reports and --json into scripts, so neither prints one.
 *
 * A path runs to the end of its line or the next quote, spaces included, since
 * a user name can have one and cutting there would leave half of it showing.
 * That drops the words after a path on its line, which is the cheaper mistake.
 */
export function scrubPaths(text: string): string {
  return text
    // A Windows drive (not the "p:/" inside "http://"), or a \\server\share.
    .replace(/(?<![A-Za-z0-9])[A-Za-z]:[\\/][^\r\n"'<>|]*/g, '<path>')
    .replace(/\\\\[^\s\\/]+\\[^\r\n"'<>|]*/g, '<path>')
    // A home-relative path, or an absolute one with at least two parts.
    .replace(/(?<=^|[\s"'(:=])~[\\/][^\r\n"'<>|]*/g, '<path>')
    .replace(/(?<=^|[\s"'(:=])\/(?:[^\s/"'<>|]+\/)+[^\r\n"'<>|]*/g, '<path>');
}


function measuredLine(tier: RigTier, measure: TierMeasure, stamp: RigStamp, gpuShare: number | null, estimateTps: number | null = null, disturbance: RigDisturbance = {}): MeasuredTier {
  return { tier, status: 'measured', measure, stamp, gpuShare, points: rigPoints(measure, stamp), band: speedBand(measure.decodeTps), estimateTps, ...disturbanceOf(disturbance) };
}

/** Only a disturbed run has the fields; a clean one is left exactly as it was. */
const disturbanceOf = ({ disturbed, disturbedBy }: RigDisturbance): RigDisturbance => (disturbed ? { disturbed: true, disturbedBy: disturbedBy ?? [] } : {});

/**
 * The tiers in the plan, smallest first, one at a time. A busy card or Ctrl+C
 * ends the queue: the next tier would meet the same card.
 */
export async function measureTiers(
  plan: PlanEntry[],
  run: (request: RigRunRequest, tier: RigTier) => Promise<RigRunReply>,
  { now = () => new Date().toISOString(), onTierStart, onTierEnd, sharedMemory = false }: {
    now?: () => string;
    /** A Mac or a Jetson: its messages say GPU, not graphics card. */
    sharedMemory?: boolean;
    onTierStart?: (tier: RigTier) => void;
    /** Each tier that ran, as it finishes, for the line that says how it went. */
    onTierEnd?: (line: TierLine) => void;
  } = {},
): Promise<MeasureReport> {
  const lines: TierLine[] = [];
  let stopped = false;
  let busy = false;
  for (const entry of plan) {
    const { tier } = entry;
    if (entry.kind === 'missing') { lines.push({ tier, status: 'missing', command: entry.command }); continue; }
    if (entry.kind === 'too-big') { lines.push({ tier, status: 'too-big', message: tooBigText(entry) }); continue; }
    if (entry.kind === 'cloud') { lines.push({ tier, status: 'cloud', message: cloudMessage(tier.model) }); continue; }
    if (stopped || busy) { lines.push({ tier, status: 'skipped' }); continue; }
    onTierStart?.(tier);
    const outcome = assembleTierResult(tier, await run(rigRunRequest(tier, `fit-${tier.id}`), tier), now(), sharedMemory);
    let line: TierLine;
    if (outcome.kind === 'measured') {
      line = measuredLine(tier, outcome.result.measure, outcome.result.stamp, outcome.result.gpuShare, entry.kind === 'run' ? entry.estimateTps : null, outcome.result);
    } else if (outcome.kind === 'not-installed') {
      line = { tier, status: 'missing', command: pullCommand(tier.model) };
    } else if (outcome.kind === 'too-big') {
      line = { tier, status: 'too-big', message: scrubPaths(outcome.message) };
    } else {
      line = { tier, status: outcome.kind, message: scrubPaths(outcome.message) };
      if (outcome.kind === 'stopped') stopped = true;
      if (outcome.kind === 'busy') busy = true;
    }
    lines.push(line);
    onTierEnd?.(line);
  }
  return { lines, stopped, busy };
}

/** How a tier that ran went, in one line: its speeds and points, or what stopped it. */
export function formatTierDone(line: TierLine): string {
  const lead = `${line.tier.label}, ${line.tier.model}: `;
  switch (line.status) {
    case 'measured': {
      const points = line.points.kind === 'points' ? `, ${number(line.points.points)} points` : '';
      return `${lead}${tps(line.measure.decodeTps)} tok/s writing, ${tps(line.measure.prefillTps)} tok/s reading${points}${line.disturbed ? ', disturbed' : ''}`;
    }
    case 'stopped': return `${lead}stopped`;
    case 'busy': return `${lead}not kept, Ollama was busy`;
    case 'failed': return `${lead}did not finish`;
    case 'missing': return `${lead}not installed`;
    case 'too-big': return `${lead}did not fit`;
    case 'cloud': return `${lead}a cloud model, not run`;
    case 'skipped': return `${lead}not run`;
  }
}

/**
 * The headline, as the app has it (rigHeadline): the Standard tier, or when it
 * did not run, the first tier that did. A card that can never hold Standard
 * (6 GB) still has a headline: the biggest tier it could run.
 */
export function headlineOf(report: MeasureReport): MeasuredTier | null {
  const measured: Partial<Record<RigTierId, { tier: RigTierId; measure: TierMeasure; line: MeasuredTier }>> = {};
  for (const line of report.lines) if (line.status === 'measured') measured[line.tier.id] = { tier: line.tier.id, measure: line.measure, line };
  return rigHeadline(measured).result?.line ?? null;
}

// ---- One model -----------------------------------------------------------------

export type ModelReport = {
  model: string;
  /** The fit grade's estimate, to set beside the measure. */
  estimateTps: number | null;
  /** The tier this model is, when it is one: then it has points. */
  tier: RigTier | null;
  /** A tier model measured on a computer under the tier's memory: no points, and the report says why. */
  belowTier?: TierShort | null;
  /** What the graphics card was doing before and after the run (checkCard); filled in by the caller. */
  card?: { before: CardNote | null; after: CardNote | null };
} & (
  | ({ status: 'measured'; measure: TierMeasure; stamp: RigStamp | RigModelStamp; gpuShare: number | null; points: RigPoints | null; band: SpeedBand } & RigDisturbance)
  | { status: 'missing'; command: string }
  | { status: 'busy' | 'stopped' | 'failed' | 'too-big'; message: string }
);

/** The tier a model is, if it is one and this card holds it: measured as that tier, it gets points. */
export function tierFor(model: string, hardware: Pick<FitHardware, 'vramGb' | 'unifiedMemory'>): RigTier | null {
  const tier = RIG_TIERS.find((entry) => entry.model === model);
  if (!tier) return null;
  return tierAvailability(tier, { vramGb: largestCardGb(hardware), isUnifiedMemory: hardware.unifiedMemory }, [model]).kind === 'ready' ? tier : null;
}

export type TierShort = { tier: RigTier; needGb: number; haveGb: number; shared?: boolean };

/**
 * A tier model on a computer under the tier's memory (Standard wants 8 GB):
 * it has no points here, but it is measured as any model is when its own fit
 * grade says it runs. Null for a model that is no tier's, and for a tier this
 * computer holds.
 */
export function belowTier(model: string, hardware: Pick<FitHardware, 'vramGb' | 'unifiedMemory'>): TierShort | null {
  const tier = RIG_TIERS.find((entry) => entry.model === model);
  if (!tier) return null;
  const availability = tierAvailability(tier, { vramGb: largestCardGb(hardware), isUnifiedMemory: hardware.unifiedMemory }, [model]);
  return availability.kind === 'too-big' ? { tier, needGb: availability.needGb, haveGb: availability.haveGb, ...(availability.shared ? { shared: true } : {}) } : null;
}

type MeasureHardware = Pick<FitHardware, 'vramGb' | 'unifiedMemory'> & Partial<Pick<FitHardware, 'gpu' | 'ramGb' | 'noGpu'>>;

/**
 * The fit grade that decides whether --measure runs a model: the fit list's,
 * or for a tier model the list has no grade for (qwen3:30b-a3b is listed only
 * as qwen3:30b), the tier's own size graded the same way.
 */
export function measureGrade(model: string, hardware: MeasureHardware, listed: Pick<FitGrade, 'verdict' | 'summary'> | null = null) {
  if (listed && listed.verdict !== 'unknown') return listed;
  const tier = RIG_TIERS.find((entry) => entry.model === model);
  if (!tier) return listed;
  const params = /:(\d+(?:\.\d+)?b)/i.exec(model)?.[1].toUpperCase() ?? '';
  return rankModels([{ name: model, params, sizeGb: tier.sizeGb }], hardware)[0].grade;
}

export async function measureModel(
  model: string,
  { installed, hardware, estimateTps, grade = null, run }: {
    installed: readonly string[];
    hardware: MeasureHardware;
    estimateTps: number | null;
    /** The model's fit grade from the fit list, when it has one. */
    grade?: Pick<FitGrade, 'verdict' | 'summary'> | null;
    run: (request: RigRunRequest) => Promise<RigRunReply>;
  },
): Promise<ModelReport> {
  const base = { model, estimateTps, tier: tierFor(model, hardware), belowTier: belowTier(model, hardware) };
  // Refused only when the model's own fit grade is F, as the fit list says:
  // the tier minimums refused qwen3:8b on a 6 GB card the list grades A.
  // Before "not installed", as the all-tiers run does: no download command for a model this computer cannot hold.
  const fit = measureGrade(model, hardware, grade);
  if (fit?.verdict === 'wont-fit') return { ...base, status: 'too-big', message: `Not run: it grades F here. ${fit.summary}.` };
  if (!installed.includes(model)) return { ...base, status: 'missing', command: pullCommand(model) };
  if (base.tier) {
    const outcome = assembleTierResult(base.tier, await run(rigRunRequest(base.tier, `fit-${base.tier.id}`)), new Date().toISOString(), Boolean(hardware.unifiedMemory));
    if (outcome.kind !== 'measured') return { ...base, status: outcome.kind === 'not-installed' ? 'failed' : outcome.kind, message: scrubPaths(outcome.message) };
    const line = measuredLine(base.tier, outcome.result.measure, outcome.result.stamp, outcome.result.gpuShare, null, outcome.result);
    return { ...base, status: 'measured', measure: line.measure, stamp: line.stamp, gpuShare: line.gpuShare, points: line.points, band: line.band, ...disturbanceOf(line) };
  }
  const outcome = assembleModelResult(model, await run(rigModelRequest(model, 'fit-model')), Boolean(hardware.unifiedMemory));
  if (outcome.kind !== 'measured') return { ...base, status: outcome.kind === 'not-installed' ? 'failed' : outcome.kind, message: scrubPaths(outcome.message) };
  return { ...base, status: 'measured', measure: outcome.measure, stamp: outcome.stamp, gpuShare: outcome.gpuShare, points: null, band: speedBand(outcome.measure.decodeTps), ...disturbanceOf(outcome) };
}

// ---- Printing ------------------------------------------------------------------

/** Plain ASCII numbers with a comma, whatever the locale: the output stays ASCII. */
export const number = (value: number) => Math.round(value).toLocaleString('en-US');
/** As the app rounds a speed: a tenth below 20, whole above (format.ts formatThroughputValue). */
export const tps = (value: number) => (value >= 20 ? number(value) : String(Math.round(value * 10) / 10));
export const pad = (text: string, width: number) => text + ' '.repeat(Math.max(0, width - text.length));

function pointsCell(points: RigPoints | null): string {
  if (!points) return '-';
  if (points.kind === 'points') return number(points.points);
  return points.kind === 'pending' ? 'pending' : '-';
}

/** The notes a measured tier carries: a spill, points it cannot have, what differs from the reference. */
function notesFor(label: string, line: { gpuShare: number | null; points: RigPoints | null; measure: TierMeasure; estimateTps: number | null } & RigDisturbance, shared = false): string[] {
  const notes: string[] = [];
  const gpu = gpuWord(shared);
  if (line.disturbed) notes.push(`${label}: ${describeDisturbance(line.disturbedBy, shared)} This is not a clean score.`);
  if (farBelowEstimate(line.measure, line.estimateTps)) {
    notes.push(`${label}: writing ${tps(line.measure.decodeTps)} tok/s is far below the ~${number(line.estimateTps ?? 0)} tok/s estimated here. Something else may have been using the ${gpu}, or the model did not sit wholly on it, so this number is lower than this computer can do. Close other programs and run again before trusting it.`);
  }
  if (line.gpuShare !== null && line.gpuShare < 0.99) {
    notes.push(`${label} ran ${Math.round(line.gpuShare * 100)}% on the ${gpu}; the rest ${shared ? 'ran on the processor' : 'spilled into system memory'}.`);
  }
  if (line.points?.kind === 'not-comparable') notes.push(`${label}: no points, not the same test as the reference. ${line.points.notes.join(' ')}`);
  if (line.points?.kind === 'pending') notes.push(`${label}: points after the reference is measured.`);
  if (line.points?.kind === 'points' && line.points.notes.length) notes.push(`${label}, against the reference: ${line.points.notes.join(' ')}`);
  return notes;
}

/**
 * show: the game-show dressing, for a terminal. header: the title and the
 * card, for a report printed on its own (piped, where the intro went to
 * stderr); in a terminal the intro above it has already said both.
 */
export type PrintOptions = {
  show?: boolean; columns?: number; header?: FitHardware;
  /** Shared memory (a Mac, a Jetson): the words say GPU, not graphics card. */
  sharedMemory?: boolean;
  /** What the card was doing before the runs: a busy one is said in the intro. */
  before?: CardNote | null;
};

/**
 * After the runs, a card that is still busy: something else was probably on it
 * during them. Only when the card itself reads busy (utilisation or memory):
 * a known program merely being open, Steam on most gaming PCs, is said before
 * the runs, as the app says it, but does not mean the runs were disturbed.
 */
export function afterNote(card: CardNote | null | undefined, shared = false): string[] {
  if (!card || (card.level !== 'busy' && card.level !== 'heavy') || card.reasons.length === 0) return [];
  const reasons = card.reasons.join(' and ');
  const named = card.apps.length ? ` ${card.apps.join(' and ')} ${card.apps.length === 1 ? 'is' : 'are'} running.` : '';
  return [`After the runs, ${reasons}.${named} Something else was probably using the ${gpuWord(shared)} during them, so these numbers are lower than this computer can do. Close other graphics-heavy programs and run again.`];
}

const headerLines = (title: string, header: FitHardware | undefined, columns: number | undefined) => (header
  ? [title, ...wrap(describeHardware(header), columns), '']
  : []);

/** What comes before the runs: who is on tonight, what is not, and how long it takes. */
export function formatIntro(hardware: FitHardware, plan: PlanEntry[], { show = false, columns, before }: PrintOptions = {}): string {
  const sign = show && (!columns || columns >= MARQUEE_BORDER.length);
  const running = plan.filter((entry) => entry.kind === 'run');
  const lines = [...(sign ? marquee('speed test', 'How fast is your rig, really?') : ['RigMatch speed test']), describeHardware(hardware)];
  const prose: string[] = [];
  for (const entry of plan) {
    if (entry.kind === 'missing') prose.push(`${entry.tier.label} needs ${entry.tier.model}, which is not installed. Get it with: ${entry.command} (${entry.tier.sizeGb} GB), then measure again.`);
    if (entry.kind === 'too-big') prose.push(`${entry.tier.label} (${entry.tier.model}) is not run: ${tooBigText(entry).replace(/^Not run: /, '')}`);
    if (entry.kind === 'cloud') prose.push(`${entry.tier.label} (${entry.tier.model}) is not run: ${cloudMessage(entry.tier.model)}`);
  }
  if (running.length) {
    const who = running.map((entry) => `${entry.tier.label} (${entry.tier.model})`).join(', ');
    const time = describeDuration(estimateSeconds(running.map((entry) => ({ sizeGb: entry.tier.sizeGb, estimateTps: entry.estimateTps }))));
    prose.push(`${show ? 'Tonight\'s speed dates' : 'Measuring'}: ${who}. This takes ${time}: each loads its model, warms it up, then times ${RIG_WORKLOAD.measuredRuns} runs. Ctrl+C stops and unloads.`);
  } else {
    prose.push('Nothing to measure: no RigScore tier model is installed that this computer can hold.');
  }
  if (running.length && before?.message) prose.push(before.message);
  // In a terminal the runs that follow are the show's speed dates.
  return [...lines, ...prose.flatMap((text) => wrap(text, columns)), ...(show && running.length ? ['', 'Speed dates'] : [])].join('\n');
}

/**
 * A progress line for one tier, as Ollama works through it. A model that is
 * not a tier has no label of its own and goes by its name, once.
 */
export function formatProgress(tier: Pick<RigTier, 'label' | 'model'>, phase: Phase): string {
  const what = phase.phase === 'checking' ? 'checking Ollama'
    : phase.phase === 'loading' ? 'loading, and a warm-up run (not timed)'
      : phase.phase === 'unloading' ? 'unloading'
        : `timed run ${phase.run} of ${phase.of}`;
  return `${tier.label === tier.model ? tier.model : `${tier.label}, ${tier.model}`}: ${what}`;
}

/**
 * A line that fits a terminal's width, for the progress line that is redrawn in
 * place with a carriage return. A longer one wraps, and the redraw then
 * rewrites only the last row, leaving fragments of the line above on screen.
 * Cut with "...", and padded to blot out whatever the last line left.
 */
export function fitLine(text: string, columns: number): string {
  const room = Math.max(8, columns - 1);
  const clipped = text.length > room ? `${text.slice(0, room - 3)}...` : text;
  return clipped.padEnd(room);
}

/** Before one model's runs: the sign, the card, and how long. */
export function formatModelIntro(
  model: string,
  hardware: FitHardware,
  { estimateTps, sizeGb }: { estimateTps: number | null; sizeGb: number | null },
  { show = false, columns, before }: PrintOptions = {},
): string {
  const sign = show && (!columns || columns >= MARQUEE_BORDER.length);
  const time = describeDuration(estimateSeconds([{ sizeGb: sizeGb ?? 5, estimateTps }]));
  return [
    ...(sign ? marquee('speed test', 'How fast is your rig, really?') : ['RigMatch speed test']),
    ...wrap(describeHardware(hardware), columns),
    ...wrap(`${show ? 'Tonight\'s speed date' : 'Measuring'}: ${model}. This takes ${time}: it loads the model, warms it up, then times ${RIG_WORKLOAD.measuredRuns} runs. Ctrl+C stops and unloads.`, columns),
    ...(before?.message ? wrap(before.message, columns) : []),
    ...(show ? ['', 'Speed date'] : []),
  ].join('\n');
}

/** The results: one row a tier, the notes, the headline and what 1,000 points is. */
export function formatReport(report: MeasureReport, { show = false, columns, header: card, sharedMemory = false }: PrintOptions = {}): string {
  const header = ['Tier', 'Model', 'Writing', 'Reading', 'Points', 'Feels'];
  const rows = report.lines.map((line) => {
    const lead = [line.tier.label, line.tier.model];
    switch (line.status) {
      case 'measured': return [...lead, `${tps(line.measure.decodeTps)} tok/s`, `${tps(line.measure.prefillTps)} tok/s`, pointsCell(line.points), line.band.label];
      case 'missing': return [...lead, `Not installed: ${line.command}`];
      case 'skipped': return [...lead, report.stopped ? 'Not run: stopped' : 'Not run: Ollama was busy'];
      default: return [...lead, line.message];
    }
  });
  // Widths from the measured rows only: a message runs on past the columns.
  const full = rows.filter((row) => row.length === header.length);
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((row) => (row.length === header.length || column < 2 ? (row[column] ?? '').length : 0))));
  const render = (row: string[]) => row.map((cell, at) => (at === row.length - 1 ? cell : pad(cell, widths[at]))).join('  ').trimEnd();
  const lines: string[] = headerLines('RigMatch speed test', card, columns);
  lines.push(render(full.length ? header : header.slice(0, 2)), ...rows.map(render));

  const notes = report.lines.flatMap((line) => (line.status === 'measured' ? notesFor(line.tier.label, line, sharedMemory) : []));
  if (report.busy) notes.push('Another program had a model loaded in Ollama, so RigMatch left it alone and stopped. Run again when nothing else is using Ollama.');
  if (report.stopped) notes.push('Stopped with Ctrl+C. The model was unloaded, and nothing was kept for the tier that was running.');
  if (report.lines.some((line) => line.status === 'measured')) notes.push(...afterNote(report.card?.after, sharedMemory));
  if (notes.length) lines.push('', ...notes.flatMap((text) => wrap(text, columns)));

  const headline = headlineOf(report);
  const standard = RIG_TIERS.find((tier) => tier.id === RIG_HEADLINE_TIER);
  const standardLine = report.lines.find((line) => line.tier.id === RIG_HEADLINE_TIER);
  const closing: string[] = [];
  if (headline) {
    const score = headline.points.kind === 'points' ? `${number(headline.points.points)} points` : `${tps(headline.measure.decodeTps)} tok/s writing`;
    if (headline.tier.id === RIG_HEADLINE_TIER) {
      const feel = `${headline.band.label}: ${headline.band.feel.charAt(0).toLowerCase()}${headline.band.feel.slice(1)}`;
      closing.push(show ? `Tonight's RigScore: ${score} on the ${headline.tier.label} tier. ${feel}` : `RigScore: ${score} (${headline.tier.label} tier, ${headline.tier.model}). ${feel}`);
    } else {
      // Standard did not run, so the first tier that did is the headline, as in the app, with
      // no speed band: a small model writing fast says little about the models most people want.
      closing.push(show ? `Tonight's RigScore: ${score} on the ${headline.tier.label} tier.` : `RigScore: ${score} (${headline.tier.label} tier, ${headline.tier.model}).`);
      if (standardLine?.status === 'too-big') closing.push(`The usual headline is the ${standard?.label} tier, which this computer cannot hold, so this is the biggest tier it ran.`);
      else if (standardLine?.status === 'missing') closing.push(`The usual headline is the ${standard?.label} tier: get ${standard?.model} (${standardLine.command}) to score it.`);
    }
  } else if (!report.stopped && !report.busy) {
    closing.push(standardLine?.status === 'missing'
      ? `No RigScore yet: the headline is the ${standard?.label} tier, ${standard?.model}.`
      : 'No RigScore: no tier was measured.');
  }
  if (headline?.disturbed) closing.push(`That RigScore is not a clean score: something else used the ${gpuWord(sharedMemory)} while its tier ran. Close other graphics-heavy programs and run it again.`);
  closing.push(`1,000 points is the reference computer, an ${RIG_REFERENCE_MACHINE}. Twice as fast at both writing and reading is 2,000. Writing is how fast the answer comes out; reading is how fast the prompt goes in.`);
  lines.push('', ...closing.flatMap((text) => wrap(text, columns)));
  return lines.join('\n');
}

/** How one model's run went, in one line. */
export function formatModelDone(report: ModelReport): string {
  if (report.status !== 'measured') return `${report.model}: ${report.status === 'busy' ? 'not kept, Ollama was busy' : report.status === 'failed' ? 'did not finish' : report.status}`;
  return `${report.model}: ${tps(report.measure.decodeTps)} tok/s writing, ${tps(report.measure.prefillTps)} tok/s reading${report.disturbed ? ', disturbed' : ''}`;
}

/** One model's measure beside its estimate. */
export function formatModelReport(report: ModelReport, { show = false, columns, header: card, sharedMemory = false }: PrintOptions = {}): string {
  const lines = headerLines(`RigMatch speed test: ${report.model}`, card, columns);
  const estimate = report.estimateTps ? `~${number(report.estimateTps)} tok/s` : '-';
  if (report.status === 'measured') {
    const header = ['Model', 'Writing', 'Estimated', 'Reading', 'Loads in', 'Points'];
    const row = [report.model, `${tps(report.measure.decodeTps)} tok/s`, estimate, `${tps(report.measure.prefillTps)} tok/s`,
      report.measure.loadSeconds > 0 ? `${report.measure.loadSeconds.toFixed(1)} s` : '-', pointsCell(report.points)];
    const widths = header.map((title, at) => Math.max(title.length, row[at].length));
    const render = (cells: string[]) => cells.map((cell, at) => (at === cells.length - 1 ? cell : pad(cell, widths[at]))).join('  ').trimEnd();
    lines.push(render(header), render(row), '');
    const prose = [`${report.band.label}: ${report.band.feel.charAt(0).toLowerCase()}${report.band.feel.slice(1)}`,
      ...notesFor(report.model, report, sharedMemory),
      report.tier ? `${report.model} is RigScore's ${report.tier.label} tier, so it has points against the reference computer, an ${RIG_REFERENCE_MACHINE}.`
        : report.belowTier ? `${report.model} is RigScore's ${report.belowTier.tier.label} tier, which has points from ${report.belowTier.needGb} GB of ${report.belowTier.shared ? 'shared' : 'graphics'} memory; this computer has ${report.belowTier.haveGb > 0 ? formatGb(report.belowTier.haveGb) : 'none'}. This is its own speed on the same test, without points.`
          : 'Points are for the four RigScore tier models (--measure on its own runs them). This is this model\'s own speed on the same test.',
      'Estimated is the fit grade\'s guess from the size and the hardware; writing is measured.',
      ...afterNote(report.card?.after, sharedMemory)];
    lines.push(...prose.flatMap((text) => wrap(text, columns)));
    if (show) lines.push('', ...wrap(`Tonight's date: ${report.model} writes ${tps(report.measure.decodeTps)} tok/s here.${report.points?.kind === 'points' ? ` ${number(report.points.points)} points.` : ''}`, columns));
  } else if (report.status === 'missing') {
    lines.push(...wrap(`${report.model} is not installed. Get it with: ${report.command}, then measure again.`, columns));
  } else {
    lines.push(...wrap(report.message, columns));
  }
  return lines.join('\n');
}

// ---- Markdown --------------------------------------------------------------------

/**
 * --markdown: the result as a post, for Reddit, GitHub or a forum. A table of
 * what ran and the card, software and settings behind it, so a reader can
 * compare it with their own. It is read in public by people who did not see
 * the run, so a busy card is said, but not what the person had open.
 * Empty when nothing was measured.
 */
export function formatMarkdown(report: MeasureReport | ModelReport, hardware: FitHardware): string {
  const one = 'model' in report;
  const measured = one
    ? (report.status === 'measured' ? [{ ...report, name: report.model }] : [])
    : report.lines.flatMap((line) => (line.status === 'measured' ? [{ ...line, name: line.tier.model }] : []));
  if (!measured.length) return '';
  const { stamp } = measured[0];
  const versions = [stamp.ollamaVersion && `Ollama ${stamp.ollamaVersion}`, stamp.driverVersion && `driver ${stamp.driverVersion}`].filter(Boolean).join(', ');
  const low = measured.some((line) => line.disturbed)
    || [report.card?.before, report.card?.after].some((note) => note?.level === 'busy' || note?.level === 'heavy');
  return [
    '| Model | Quant | Writing | Reading | On GPU |',
    '|:--|:--|--:|--:|--:|',
    ...measured.map((line) => `| \`${line.name}\` | ${line.stamp.quantization ?? '-'} | ${tps(line.measure.decodeTps)} tok/s | ${tps(line.measure.prefillTps)} tok/s | ${line.gpuShare === null ? '-' : `${Math.round(line.gpuShare * 100)}%`} |`),
    '',
    `${describeHardware(hardware)}.${versions ? ` ${versions}.` : ''}`,
    '',
    `About ${number(RIG_WORKLOAD.promptTokensTarget)} tokens read, ${number(RIG_WORKLOAD.numCtx)}-token context, ${RIG_WORKLOAD.numPredict} tokens written, median of ${RIG_WORKLOAD.measuredRuns} runs.`,
    ...(low ? ['', `Something else was using the ${gpuWord(hardware.unifiedMemory)}, so these numbers may be lower than this computer can do.`] : []),
    '',
    `Same test on your computer: \`npx rigmatch-fit --measure${one ? ` ${report.model}` : ''} --markdown\``,
  ].join('\n');
}

// ---- JSON ----------------------------------------------------------------------

const workloadJson = () => ({
  version: RIG_WORKLOAD.version,
  numCtx: RIG_WORKLOAD.numCtx,
  numPredict: RIG_WORKLOAD.numPredict,
  promptTokens: RIG_WORKLOAD.promptTokensTarget,
  warmupRuns: RIG_WORKLOAD.warmupRuns,
  measuredRuns: RIG_WORKLOAD.measuredRuns,
});

const hardwareJson = (hardware: FitHardware) => ({
  gpu: hardware.gpu,
  vramGb: hardware.vramGb,
  unifiedMemory: hardware.unifiedMemory,
  ramGb: hardware.ramGb,
  platform: hardware.platform,
  arch: hardware.arch,
});

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

const measureJson = (measure: TierMeasure, gpuShare: number | null) => ({
  writingTps: round(measure.decodeTps),
  readingTps: round(measure.prefillTps),
  loadSeconds: round(measure.loadSeconds, 2),
  runs: measure.runs,
  gpuShare,
});

const pointsJson = (points: RigPoints | null) => (points?.kind === 'points'
  ? { points: points.points, pointsNote: points.notes.join(' ') || null }
  : { points: null, pointsNote: points?.kind === 'pending' ? 'reference not measured yet' : points ? points.notes.join(' ') : null });

/**
 * What a script is told when a run did not finish. Not Ollama's own error
 * text, which can carry a file path ("unable to load model: <path to the
 * blob>") and a path holds the person's name: the terminal gets that text with
 * the path taken out (scrubPaths), the JSON gets none of it.
 */
const FAILED_IN_JSON = 'The test did not finish.';
const messageForJson = (status: string, message: string) => (status === 'failed' ? FAILED_IN_JSON : scrubPaths(message));

/**
 * A run something else disturbed says so, and why: `disturbed: true` and
 * `disturbedBy`, both absent on a run nothing disturbed, so that run's JSON is
 * what it always was. The numbers beside them are as measured.
 */
const disturbedJson = ({ disturbed, disturbedBy }: RigDisturbance) => (disturbed ? { disturbed: true, disturbedBy: disturbedBy ?? [] } : {});

/**
 * What the card was doing, for the JSON: the level and why, which reading it
 * came from, and when it could not be read, the reason. Nothing else.
 */
const cardJson = (note: CardNote | null | undefined) => (note
  ? { level: note.level, reasons: note.reasons, apps: note.apps, ...(note.source ? { source: note.source } : {}), ...(note.reason ? { reason: note.reason } : {}) }
  : null);

/**
 * --measure --json: the measures, each tier's stamp and points. The stamp
 * carries what must match for two results to be compared, and nothing about
 * who ran it: no host name, no file paths, no prompts or answers.
 */
export function toMeasureJson(report: MeasureReport, hardware: FitHardware, version: string) {
  const headline = headlineOf(report);
  return {
    tool: 'rigmatch-fit',
    version,
    mode: 'measure',
    hardware: hardwareJson(hardware),
    workload: workloadJson(),
    reference: RIG_REFERENCE_MACHINE,
    tiers: report.lines.map((line) => {
      const base = { tier: line.tier.id, model: line.tier.model, status: line.status };
      switch (line.status) {
        case 'measured': return {
          ...base, ...measureJson(line.measure, line.gpuShare), ...pointsJson(line.points), band: line.band.id,
          estimatedTps: line.estimateTps, belowEstimate: farBelowEstimate(line.measure, line.estimateTps), stamp: line.stamp,
          ...disturbedJson(line),
        };
        case 'missing': return { ...base, command: line.command, sizeGb: line.tier.sizeGb };
        case 'skipped': return base;
        default: return { ...base, message: messageForJson(line.status, line.message) };
      }
    }),
    // The Standard tier, or when it did not run the first tier that did (the app's rigHeadline);
    // a speed band only for Standard, as in the app.
    headline: headline
      ? {
        tier: headline.tier.id, isHeadlineTier: headline.tier.id === RIG_HEADLINE_TIER, ...pointsJson(headline.points),
        writingTps: round(headline.measure.decodeTps), band: headline.tier.id === RIG_HEADLINE_TIER ? headline.band.id : null,
        ...(headline.disturbed ? { disturbed: true } : {}),
      }
      : null,
    stopped: report.stopped,
    busy: report.busy,
    contention: { before: cardJson(report.card?.before), after: cardJson(report.card?.after) },
  };
}

/** --measure <model> --json. */
export function toModelJson(report: ModelReport, hardware: FitHardware, version: string) {
  const base = { tool: 'rigmatch-fit', version, mode: 'measure-model', hardware: hardwareJson(hardware), workload: workloadJson(), model: report.model, tier: report.tier?.id ?? null, estimatedTps: report.estimateTps, status: report.status };
  if (report.status === 'measured') {
    return {
      ...base, ...measureJson(report.measure, report.gpuShare), ...pointsJson(report.points), band: report.band.id,
      belowEstimate: farBelowEstimate(report.measure, report.estimateTps), stamp: report.stamp,
      ...disturbedJson(report),
      contention: { before: cardJson(report.card?.before), after: cardJson(report.card?.after) },
    };
  }
  if (report.status === 'missing') return { ...base, command: report.command };
  return { ...base, message: messageForJson(report.status, report.message) };
}
