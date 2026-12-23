// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Between the RigScore screen and its runner (electron/rigScoreRunner.cjs):
 * what to ask for, which tiers can be asked for, and what an answer means.
 *
 * The runner returns raw per-run timings and the machine's details; the score
 * is worked out here, from the one definition of the test in rigScore.ts, so
 * the main process holds no second copy of it. Pure, so every outcome a person
 * can meet is tested without Electron.
 */
import { formatGb } from './format.ts';
import { gpuWord, memoryWord } from './machineWords.ts';
import { speedBand, type SpeedBand } from './rigScoreScale.ts';
import {
  RIG_HEADLINE_TIER,
  RIG_TIERS,
  RIG_WORKLOAD,
  measureTier,
  sharedMemoryNeedsGb,
  tierNeedsGb,
  tiersThatFit,
  type RigRun,
  type RigStamp,
  type RigTier,
  type RigTierId,
  type TierMeasure,
} from './rigScore.ts';
import { rigPrompt } from './rigScorePassage.ts';

/** What the screen sends the runner for one tier ("model": any installed model, no tier). */
export type RigRunRequest = {
  progressId: string;
  tier: RigTierId | 'model';
  model: string;
  /** The runner refuses a card below this, with a fresh reading. */
  minVramGb: number;
  /** One per run, the warm-up first. */
  prompts: string[];
  options: { num_ctx: number; num_predict: number; temperature: number; seed: number };
  warmupRuns: number;
  measuredRuns: number;
};

/** The machine half of the stamp, as the runner read it. */
export type RigMachine = {
  gpu?: string;
  vramGb?: number;
  driverVersion?: string;
  isUnifiedMemory?: boolean;
  appVersion: string;
};

/** What the runner answers. */
export type RigRunReply =
  | {
    status: 'done';
    runs: RigRun[];
    /** The warm-up's load time: the timed runs find the model already loaded. */
    coldLoadSeconds: number | null;
    /** How much of the model sat on the graphics card, 0 to 1. */
    gpuShare: number | null;
    ollamaVersion?: string;
    modelDigest?: string;
    quantization?: string;
    machine: RigMachine;
    /**
     * A program that is not Ollama's came to use the graphics card while the
     * test ran (the runner's watch). The timings are as measured; they are low.
     * Absent when nothing joined, or when the card could not be watched.
     */
    disturbed?: boolean;
    disturbedBy?: string[];
  }
  | { status: 'not-installed' }
  | { status: 'too-big'; machine?: RigMachine; error?: string }
  /** Something else was loaded before the test began, so it did not begin. */
  | { status: 'busy'; loadedModels: string[] }
  /** Something came to share the card while the test ran, so nothing was kept. */
  | { status: 'shared'; loadedModels: string[]; sameModel?: boolean }
  | { status: 'stopped' }
  | { status: 'failed'; error: string };

export type RigProgress = {
  id: string;
  phase: 'checking' | 'loading' | 'run' | 'unloading';
  run?: number;
  of?: number;
};

/**
 * Something else used the graphics card while a test ran, so its numbers are
 * lower than this PC can do. Said on the result, and only when true: a run that
 * nothing disturbed has neither field, so it is saved exactly as it always was.
 */
export type RigDisturbance = { disturbed?: true; disturbedBy?: string[] };

/** One tier's result, as the screen shows it and the history keeps it. */
export type RigResult = {
  id: string;
  completedAt: string;
  tier: RigTierId;
  /** Its loadSeconds is the cold load, timed on the warm-up. */
  measure: TierMeasure;
  stamp: RigStamp;
  gpuShare: number | null;
  /** When it was shared to the scoreboard, as an ISO time. Kept on this computer only; never sent. */
  sharedAt?: string;
} & RigDisturbance;

export type RigOutcome =
  | { kind: 'measured'; result: RigResult }
  | { kind: 'not-installed' | 'too-big' | 'busy' | 'stopped' | 'failed'; message: string };

/** The request for one tier: the fixed workload, a prompt per run. */
export function rigRunRequest(tier: RigTier, progressId: string): RigRunRequest {
  return workloadRequest(tier.id, tier.model, tier.minVramGb, progressId);
}

/**
 * The same workload on any installed model, for `rigmatch-fit --measure
 * <model>`: its real speed beside the estimate. Not a tier, so the runner
 * makes no card-size check and the result has no points.
 */
export function rigModelRequest(model: string, progressId: string): RigRunRequest {
  return workloadRequest('model', model, 0, progressId);
}

function workloadRequest(tier: RigRunRequest['tier'], model: string, minVramGb: number, progressId: string): RigRunRequest {
  const runs = RIG_WORKLOAD.warmupRuns + RIG_WORKLOAD.measuredRuns;
  return {
    progressId,
    tier,
    model,
    minVramGb,
    prompts: Array.from({ length: runs }, (_, index) => rigPrompt(index + 1)),
    options: {
      num_ctx: RIG_WORKLOAD.numCtx,
      num_predict: RIG_WORKLOAD.numPredict,
      temperature: RIG_WORKLOAD.temperature,
      seed: RIG_WORKLOAD.seed,
    },
    warmupRuns: RIG_WORKLOAD.warmupRuns,
    measuredRuns: RIG_WORKLOAD.measuredRuns,
  };
}

export type TierAvailability =
  | { kind: 'ready' }
  /** Not installed: the screen offers the download, which the person starts. */
  | { kind: 'needs-download'; sizeGb: number }
  /** The card cannot hold it: "not run", never zero. */
  | { kind: 'too-big'; needGb: number; haveGb: number; shared?: boolean };

export type RigMachineFit = { vramGb: number; isUnifiedMemory?: boolean };

export function tierAvailability(tier: RigTier, machine: RigMachineFit, installed: readonly string[]): TierAvailability {
  if (!tiersThatFit(machine.vramGb, machine.isUnifiedMemory).some((fit) => fit.id === tier.id)) {
    return { kind: 'too-big', needGb: tierNeedsGb(tier, machine.isUnifiedMemory), haveGb: machine.vramGb, ...(machine.isUnifiedMemory ? { shared: true } : {}) };
  }
  if (!installed.includes(tier.model)) return { kind: 'needs-download', sizeGb: tier.sizeGb };
  return { kind: 'ready' };
}

/** Why a tier is not run, for a table cell: "Not run: needs 26 GB of shared memory, and this computer has 16 GB." */
export function tooBigText({ needGb, haveGb, shared }: { needGb: number; haveGb: number; shared?: boolean }): string {
  return `Not run: needs ${needGb} GB of ${shared ? 'shared' : 'graphics'} memory, and this computer has ${formatGb(haveGb)}.`;
}

/** "Run all": every tier this PC can hold and already has, smallest first. */
export function tiersToRun(machine: RigMachineFit, installed: readonly string[]): RigTier[] {
  return RIG_TIERS.filter((tier) => tierAvailability(tier, machine, installed).kind === 'ready');
}

export type RigHeadline<T extends { tier: RigTierId; measure: TierMeasure } = RigResult> = {
  /** The Standard tier's result, or until it has one, the first tier that does. */
  result: T | null;
  isHeadlineTier: boolean;
  /**
   * The speed band, for the headline tier only. Light's 3B model writes fast on
   * a card that would make the 8B headline crawl, so its band would flatter.
   */
  band: SpeedBand | null;
};

/**
 * The headline: the Standard tier's result, or the first tier that has one (so a
 * card that can never hold Standard still has a headline). Generic over what a
 * result is, so the command-line speed test (cli/measure.ts) uses it too.
 */
export function rigHeadline<T extends { tier: RigTierId; measure: TierMeasure }>(latest: Partial<Record<RigTierId, T>>): RigHeadline<T> {
  const result = latest[RIG_HEADLINE_TIER]
    ?? RIG_TIERS.map((tier) => latest[tier.id]).find((entry): entry is T => Boolean(entry))
    ?? null;
  const isHeadlineTier = result?.tier === RIG_HEADLINE_TIER;
  return { result, isHeadlineTier, band: result && isHeadlineTier ? speedBand(result.measure.decodeTps) : null };
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'another model';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What is measured: a tier, or any installed model (no tier, so no size rule or points). */
type RigTarget = { label: string; model: string; sizeGb?: number; minVramGb?: number; /** "tier" or "model": what a stopped run saved nothing for. */ noun?: string };
type RigFailure = { kind: 'not-installed' | 'too-big' | 'busy' | 'stopped' | 'failed'; message: string };
type RigDoneReply = Extract<RigRunReply, { status: 'done' }>;

/**
 * Every answer but a finished run, in the screen's words. `shared`: the
 * computer has one pool of memory (a Mac, a Jetson), so it has a GPU, not a card.
 */
function failureFor(target: RigTarget, reply: Exclude<RigRunReply, RigDoneReply>, shared: boolean): RigFailure {
  const gpu = gpuWord(shared);
  switch (reply.status) {
    case 'not-installed':
      return {
        kind: 'not-installed',
        message: `${target.model} is not installed.${target.sizeGb ? ` It is a ${formatGb(target.sizeGb)} download.` : ''}`,
      };
    case 'too-big': {
      if (reply.error || !target.minVramGb) return { kind: 'too-big', message: `Not run: ${target.model} did not fit in this computer's memory.` };
      const have = reply.machine?.vramGb;
      const sharedHere = reply.machine?.isUnifiedMemory ?? shared;
      // A Mac needs more shared memory than a card needs of its own: the model may use only a share of it (tierNeedsGb).
      const need = sharedHere && target.sizeGb ? sharedMemoryNeedsGb(target.sizeGb) : target.minVramGb;
      return {
        kind: 'too-big',
        message: `Not run: the ${target.label} tier needs ${need} GB of ${memoryWord(sharedHere)}${have ? `, and this computer has ${formatGb(have)}` : ''}.`,
      };
    }
    case 'busy':
      return {
        kind: 'busy',
        message: `Ollama has ${listNames(reply.loadedModels)} loaded by another program. It shares the ${gpu} and would slow the test, so RigMatch leaves it alone and does not start. Ollama lets an idle model go after about five minutes, so close what is using it or wait, then run again.`,
      };
    case 'shared': {
      const who = [
        ...reply.loadedModels,
        ...(reply.sameModel ? [`another program's use of ${target.model}`] : []),
      ];
      return {
        kind: 'busy',
        message: `Not saved: ${listNames(who)} came to share the ${gpu} while the test ran, so the numbers would be low. Run again when nothing else is using Ollama.`,
      };
    }
    case 'stopped':
      return { kind: 'stopped', message: `Stopped. Nothing was saved for this ${target.noun ?? 'tier'}.` };
    case 'failed':
      return { kind: 'failed', message: `The test did not finish: ${reply.error}` };
  }
}

/** A finished run's measure, or why its timings are no evidence. */
function measureOf(reply: RigDoneReply): TierMeasure | RigFailure {
  // The load is the warm-up's: the timed runs find the model already loaded.
  return measureTier(reply.runs, RIG_WORKLOAD.measuredRuns, reply.coldLoadSeconds ?? 0) ?? {
    kind: 'failed',
    message: `Fewer than ${RIG_WORKLOAD.measuredRuns} runs gave usable timings, so there is no score. The model stopped too early or Ollama reported no times.`,
  };
}

/** The stamp's parts that do not name a tier. */
function stampParts(model: string, reply: RigDoneReply): Omit<RigStamp, 'tier'> {
  return {
    model,
    modelDigest: reply.modelDigest,
    quantization: reply.quantization,
    workloadVersion: RIG_WORKLOAD.version,
    numCtx: RIG_WORKLOAD.numCtx,
    ollamaVersion: reply.ollamaVersion,
    driverVersion: reply.machine.driverVersion,
    gpu: reply.machine.gpu,
    vramGb: reply.machine.vramGb,
    appVersion: reply.machine.appVersion,
  };
}

/** The disturbance a finished run carries, or nothing: no key at all on a clean run. */
function disturbanceOf(reply: RigDoneReply): RigDisturbance {
  return reply.disturbed ? { disturbed: true, disturbedBy: (reply.disturbedBy ?? []).filter((reason) => typeof reason === 'string' && reason) } : {};
}

/** What the runner's answer means, in the screen's words; a measure and a stamp when it ran. */
export function assembleTierResult(tier: RigTier, reply: RigRunReply, completedAt: string, shared = false): RigOutcome {
  if (reply.status !== 'done') return failureFor(tier, reply, shared);
  const measure = measureOf(reply);
  if ('kind' in measure) return measure;
  return {
    kind: 'measured',
    result: {
      id: `${tier.id}-${completedAt}`,
      completedAt,
      tier: tier.id,
      measure,
      stamp: { tier: tier.id, ...stampParts(tier.model, reply) },
      gpuShare: reply.gpuShare,
      ...disturbanceOf(reply),
    },
  };
}

/** Any installed model's measure (rigModelRequest): the same workload, a stamp with no tier. */
export type RigModelStamp = Omit<RigStamp, 'tier'> & { tier: 'model' };
export type RigModelOutcome =
  | ({ kind: 'measured'; measure: TierMeasure; stamp: RigModelStamp; gpuShare: number | null } & RigDisturbance)
  | RigFailure;

export function assembleModelResult(model: string, reply: RigRunReply, shared = false): RigModelOutcome {
  if (reply.status !== 'done') return failureFor({ label: model, model, noun: 'model' }, reply, shared);
  const measure = measureOf(reply);
  if ('kind' in measure) return measure;
  return { kind: 'measured', measure, stamp: { tier: 'model', ...stampParts(model, reply) }, gpuShare: reply.gpuShare, ...disturbanceOf(reply) };
}

/**
 * The sentence for a disturbed result, wherever it is shown: what joined the
 * card, that the number is low, and what to do. Not a refusal: the numbers are
 * kept, and just not offered as a score to compare.
 */
export function describeDisturbance(reasons: readonly string[] | undefined, shared = false): string {
  const list = (reasons ?? []).filter(Boolean);
  const why = list.length ? ` (${list.join('; ')})` : '';
  return `Something else used the ${gpuWord(shared)} while this ran${why}, so the numbers are lower than this ${shared ? 'computer' : 'PC'} can do. Close other graphics-heavy programs and run it again for a score you can compare.`;
}
