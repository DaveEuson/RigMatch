// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The coding-agent check: would this model work in Claude Code, opencode or
 * another coding agent on this computer? electron/codingAgentRunner.cjs runs
 * the jobs and the long prompt on the local Ollama; this side turns what it
 * measured into the four answers and the verdict.
 *
 *  - Tool calls: three small coding jobs, each checked by rule.
 *  - The first reply: how long a 20,000-token prompt (about Claude Code's
 *    first message) takes to read, with the model loaded at 64K.
 *  - Room: the largest context that fits with some of the card left over,
 *    from Ollama's memory figures at 8K and at 64K.
 *  - Speed of writing, at 64K.
 *
 * Yes, slow or no, and why when it is not yes. The thresholds are this file's
 * own judgment, written down here so they can be argued with.
 */
import { formatThroughputValue } from './format.ts';
import { formatLocale } from './formatLocale.ts';
import { gpuWord } from './machineWords.ts';

/** Ollama's guide for Claude Code and opencode: a 64K context or more. */
export const CODING_CONTEXT = 65536;
/** About the size of Claude Code's first message. */
export const LONG_PROMPT_TOKENS = 20000;
/** A job scoring under this went wrong somewhere an agent would be stuck. */
export const JOB_PASS_SCORE = 60;
/** Half a minute before the first word of every new session is slow by any measure. */
export const FIRST_REPLY_SLOW_SECONDS = 30;
/** Under this, a reply of a few hundred lines of code takes minutes. */
export const WRITING_SLOW_TPS = 10;
/** Less of the model than this on the card at 64K, and the rest runs on the processor. */
export const ON_CARD_SHARE = 0.95;
/** Of the card's memory, what the room figure may use: a tenth stays free for the desktop and the rest. */
export const CARD_BUDGET = 0.9;
/** A Mac or a Jetson shares its memory with everything else, so less of it is the model's. */
export const SHARED_BUDGET = 0.7;

export type CodingRunRequest = { model: string; progressId: string };

export function codingRequest(model: string, progressId: string): CodingRunRequest {
  return { model, progressId };
}

export type CodingProgress = {
  id: string;
  phase: 'checking' | 'job' | 'loading' | 'reading' | 'unloading';
  index?: number;
  of?: number;
  numCtx?: number;
  tokens?: number;
};

export type CodingJobId = 'fix' | 'find' | 'build';

export const CODING_JOBS: Record<CodingJobId, { name: string; does: string }> = {
  fix: { name: 'Fixing a bug', does: 'read the file, edit the line, run the tests' },
  find: { name: 'Finding a function', does: 'search the code, name the file' },
  build: { name: 'A build that fails', does: 'run it, then say it failed, without looping' },
};

/** What a job's verdict says happened: "at step 2 of 3 it called edit_file with the wrong old_text", or how it was done. */
export function jobOutcome(verdict: string): string {
  const step = verdict.match(/^(step \d+ of \d+): (.*)$/);
  return step ? `at ${step[1]} it ${step[2]}` : verdict;
}

/** "Fixing a bug: at step 2 of 3 it called edit_file with the wrong old_text." */
export function jobReason(job: Pick<CodingJob, 'id' | 'verdict'>): string {
  return `${CODING_JOBS[job.id as CodingJobId]?.name ?? job.id}: ${jobOutcome(job.verdict)}.`;
}

export type CodingJob = { id: string; score: number; verdict: string; description: string; wroteCallAsText: boolean };

export type CodingLongRead =
  | {
    status: 'ok';
    numCtx: number;
    promptTokens: number;
    readSeconds: number | null;
    writeTps: number | null;
    /** Ollama's figure for the model's memory at this context, and how much of it is on the card. */
    sizeBytes: number | null;
    vramBytes: number | null;
    contextReported: number | null;
  }
  /** Ollama could not load the model at this context in the memory there is. */
  | { status: 'too-big'; numCtx: number; error?: string }
  /** The model reads too little for a long prompt to be sent at all. */
  | { status: 'skipped'; numCtx: number };

export type CodingMachine = { gpu?: string; vramGb?: number; driverVersion?: string; isUnifiedMemory?: boolean; appVersion: string };

export type CodingRunReply =
  | {
    status: 'done';
    tools: 'ok' | 'unsupported';
    jobs: CodingJob[];
    jobContext: number;
    jobSizeBytes: number | null;
    jobWriteTps: number | null;
    long: CodingLongRead | null;
    trainedContext: number | null;
    ollamaVersion?: string;
    modelDigest?: string;
    quantization?: string;
    machine: CodingMachine;
  }
  | { status: 'not-installed' }
  | { status: 'too-big'; error?: string }
  /** Another model was loaded before the check began, so it did not begin. */
  | { status: 'busy'; loadedModels: string[] }
  /** Another program loaded a model during the check, so the timing was not this model's alone. */
  | { status: 'shared'; loadedModels: string[] }
  | { status: 'stopped' }
  | { status: 'failed'; error: string };

export type CodingVerdictKind = 'yes' | 'slow' | 'no';

export type CodingVerdict = { kind: CodingVerdictKind; headline: string; reasons: string[] };

export type CodingStamp = { model: string; gpu?: string; vramGb?: number; ollamaVersion?: string; quantization?: string; modelDigest?: string; appVersion: string };

export type CodingResult = {
  id: string;
  completedAt: string;
  model: string;
  tools: 'ok' | 'unsupported';
  jobs: CodingJob[];
  long: CodingLongRead | null;
  trainedContext: number | null;
  /** Seconds to read a 20,000-token prompt, at the rate measured. */
  firstReplySeconds: number | null;
  /** Writing speed at 64K, or at 8K when the long prompt was not read. */
  writeTps: number | null;
  /** How much of the model was on the card at 64K, 0 to 1. */
  gpuShare: number | null;
  /** The largest context that fits on the card with room left over, in tokens. */
  roomTokens: number | null;
  verdict: CodingVerdict;
  stamp: CodingStamp;
};

export type CodingFailure = { kind: 'not-installed' | 'too-big' | 'busy' | 'shared' | 'stopped' | 'failed'; message: string };
export type CodingOutcome = { kind: 'measured'; result: CodingResult } | CodingFailure;

/** "20,000", in this computer's own format. */
export const countText = (value: number) => value.toLocaleString(formatLocale());
const count = countText;
export const contextLabel = (tokens: number) => `${Math.round(tokens / 1024)}K`;

function listWords(words: string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** Seconds for a 20,000-token prompt at the rate the long read went. */
export function firstReplySeconds(long: CodingLongRead | null): number | null {
  if (long?.status !== 'ok' || !long.readSeconds || long.promptTokens < 1000) return null;
  return (long.readSeconds * LONG_PROMPT_TOKENS) / long.promptTokens;
}

/**
 * The largest context that fits on the card with room left: what each token
 * cost between Ollama's figures at 8K and at 64K, spent from the card's
 * memory less a tenth (less three tenths where the memory is shared). Never
 * more than the model reads, and rounded down to a thousand tokens. 0 when
 * the model does not fit on the card even at 8K; null when it cannot be told.
 */
export function roomForContext({ jobContext, jobSizeBytes, long, cardGb, sharedMemory, trainedContext }: {
  jobContext: number;
  jobSizeBytes: number | null;
  long: CodingLongRead | null;
  cardGb: number | undefined;
  sharedMemory: boolean;
  trainedContext: number | null;
}): number | null {
  if (long?.status !== 'ok' || !jobSizeBytes || !long.sizeBytes || !cardGb || cardGb <= 0) return null;
  if (long.sizeBytes <= jobSizeBytes || long.numCtx <= jobContext) return null;
  const perToken = (long.sizeBytes - jobSizeBytes) / (long.numCtx - jobContext);
  // Where the model spilled at the long load, Ollama itself said how much it
  // would put on the card: a real ceiling, lower than the share above on a
  // Windows desktop (an RTX 4070 took 10.3 of its 12 GB for qwen3:8b at 40K).
  const placed = long.vramBytes !== null && long.vramBytes < long.sizeBytes ? long.vramBytes : Infinity;
  const budget = Math.min(cardGb * 1024 ** 3 * (sharedMemory ? SHARED_BUDGET : CARD_BUDGET), placed);
  if (budget < jobSizeBytes) return 0;
  const tokens = Math.min(jobContext + (budget - jobSizeBytes) / perToken, trainedContext ?? Infinity);
  return Math.floor(tokens / 1000) * 1000;
}

/** Yes, slow or no, with a sentence for each thing that is not yes. */
export function codingVerdict(result: Omit<CodingResult, 'verdict' | 'id' | 'completedAt' | 'stamp'>, sharedMemory = false): CodingVerdict {
  const no: string[] = [];
  const slow: string[] = [];
  if (result.tools === 'unsupported') {
    no.push('Ollama cannot hand this model tools, and a coding agent works only through them.');
  } else {
    if (result.jobs.some((job) => job.wroteCallAsText)) no.push('It wrote a tool call out as text instead of making one, which an agent cannot run.');
    for (const job of result.jobs) {
      if (job.score < JOB_PASS_SCORE) no.push(jobReason(job));
    }
  }
  const long = result.long;
  if (result.trainedContext && result.trainedContext < CODING_CONTEXT) {
    no.push(`It reads at most ${count(result.trainedContext)} tokens, and Ollama's guide asks for 64K for coding agents.`);
  }
  if (long?.status === 'too-big') no.push(`Ollama could not load it with a ${contextLabel(long.numCtx)} context in this computer's memory.`);
  if (long?.status === 'ok') {
    if (result.gpuShare !== null && result.gpuShare < ON_CARD_SHARE) {
      slow.push(`At a ${contextLabel(long.numCtx)} context only ${Math.round(result.gpuShare * 100)}% of it fits on the ${gpuWord(sharedMemory)}, and the rest runs on the processor.`);
    }
    if (result.firstReplySeconds !== null && result.firstReplySeconds > FIRST_REPLY_SLOW_SECONDS) {
      slow.push(`The first reply comes after about ${Math.round(result.firstReplySeconds)} s, the time it takes to read a ${count(LONG_PROMPT_TOKENS)}-token prompt.`);
    }
  }
  if (result.writeTps !== null && result.writeTps < WRITING_SLOW_TPS) {
    slow.push(`It writes ${formatThroughputValue(result.writeTps)} tokens a second, so a page of code takes minutes.`);
  }
  const kind: CodingVerdictKind = no.length ? 'no' : slow.length ? 'slow' : 'yes';
  return { kind, headline: `Works with coding agents on this PC: ${kind}`, reasons: kind === 'no' ? [...no, ...slow] : slow };
}

function failureFor(model: string, reply: Exclude<CodingRunReply, { status: 'done' }>): CodingFailure {
  switch (reply.status) {
    case 'not-installed':
      return { kind: 'not-installed', message: `${model} is not installed.` };
    case 'too-big':
      return { kind: 'too-big', message: `Not run: ${model} did not fit in this computer's memory.` };
    case 'busy':
      return {
        kind: 'busy',
        message: `Ollama has ${listWords(reply.loadedModels)} loaded by another program. Loading ${model} beside it could push it out, so RigMatch does not start. Ollama lets an idle model go after about five minutes, so close what is using it or wait, then run again.`,
      };
    case 'shared':
      return {
        kind: 'shared',
        message: `${reply.loadedModels.length ? `Another program loaded ${listWords(reply.loadedModels)}` : 'Another program used Ollama'} during the check, so its timings were not ${model}'s alone. Nothing was saved. Run it again when nothing else is using Ollama.`,
      };
    case 'stopped':
      return { kind: 'stopped', message: 'Stopped. Nothing was saved for this check.' };
    case 'failed':
      return { kind: 'failed', message: `The check did not finish: ${reply.error}` };
  }
}

export function assembleCodingResult(model: string, reply: CodingRunReply, completedAt: string): CodingOutcome {
  if (reply.status !== 'done') return failureFor(model, reply);
  const sharedMemory = Boolean(reply.machine.isUnifiedMemory);
  const long = reply.long;
  const measured = {
    model,
    tools: reply.tools,
    jobs: reply.jobs,
    long,
    trainedContext: reply.trainedContext,
    firstReplySeconds: firstReplySeconds(long),
    writeTps: (long?.status === 'ok' ? long.writeTps : null) ?? reply.jobWriteTps,
    gpuShare: long?.status === 'ok' && long.sizeBytes && long.vramBytes !== null
      ? Math.min(1, Math.max(0, long.vramBytes / long.sizeBytes))
      : null,
    roomTokens: roomForContext({
      jobContext: reply.jobContext,
      jobSizeBytes: reply.jobSizeBytes,
      long,
      cardGb: reply.machine.vramGb,
      sharedMemory,
      trainedContext: reply.trainedContext,
    }),
  };
  return {
    kind: 'measured',
    result: {
      id: `${model}-${completedAt}`,
      completedAt,
      ...measured,
      verdict: codingVerdict(measured, sharedMemory),
      stamp: {
        model,
        gpu: reply.machine.gpu,
        vramGb: reply.machine.vramGb,
        ollamaVersion: reply.ollamaVersion,
        quantization: reply.quantization,
        modelDigest: reply.modelDigest,
        appVersion: reply.machine.appVersion,
      },
    },
  };
}

/** "about 6 s", "under a second". */
export function secondsText(value: number): string {
  if (value < 1) return 'under a second';
  return `about ${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} s`;
}

export const tokensText = (tokens: number) => `${count(tokens)} tokens`;
