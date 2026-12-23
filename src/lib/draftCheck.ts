// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The draft decoding check: how much faster one model writes with draft
 * decoding on than off, on this computer. electron/draftCheckRunner.cjs times
 * the same two answers both ways; this side turns that into the figures and
 * one sentence, and keeps each model's latest result.
 *
 * Two prompts, code and chat, because a draft guesses code far better than
 * conversation: one figure for both would mislead either way. Ollama's replies
 * do not say how many drafted words were kept, so the speedup is the only
 * measure there is.
 */
import { formatThroughputValue } from './format.ts';
import { formatLocale } from './formatLocale.ts';
import { writeLocalJson } from './safeStorage.ts';

/** Ollama's own default, used to switch on a built-in draft that is off. */
export const DRAFT_AHEAD = 4;
/** Within this much of 1×, drafting made no difference worth naming. */
export const SAME_SPEED_MARGIN = 0.05;

export type Drafting = 'separate' | 'built-in' | 'off';
export type DraftPromptId = 'code' | 'chat';

/** How Ollama runs a model now, in a few words: "{model} drafts with its own draft model." */
export const DRAFTING_WORDS: Record<Drafting, string> = {
  separate: 'drafts with its own draft model',
  'built-in': 'drafts with its built-in draft',
  off: 'can draft, but Ollama leaves it off',
};

/** True when Ollama runs this model with drafting on, so its measured speed is not the model's alone. */
export const draftsNow = (drafting: Drafting | undefined): boolean => drafting === 'separate' || drafting === 'built-in';

export const DRAFT_PROMPT_NAMES: Record<DraftPromptId, string> = {
  code: 'Writing code',
  chat: 'Chatting',
};

export type DraftRunRequest = { model: string; progressId: string };

export function draftRequest(model: string, progressId: string): DraftRunRequest {
  return { model, progressId };
}

export type DraftProgress = {
  id: string;
  phase: 'checking' | 'answer' | 'unloading';
  drafting?: 'on' | 'off';
  prompt?: DraftPromptId;
  index?: number;
  of?: number;
};

export type DraftAnswer = { id: DraftPromptId; tokens: number; tps: number | null; text: string };

export type DraftMachine = { gpu?: string; vramGb?: number; driverVersion?: string; isUnifiedMemory?: boolean; appVersion: string };

export type DraftRunReply =
  | {
    status: 'done';
    drafting: Drafting;
    runs: { on: DraftAnswer[]; off: DraftAnswer[] };
    ollamaVersion?: string;
    modelDigest?: string;
    quantization?: string;
    machine: DraftMachine;
  }
  | { status: 'not-installed' }
  /** Nothing in /api/show says this model can draft, so there is nothing to compare. */
  | { status: 'no-draft' }
  | { status: 'too-big'; error?: string }
  | { status: 'busy'; loadedModels: string[] }
  | { status: 'shared'; loadedModels: string[] }
  | { status: 'stopped' }
  | { status: 'failed'; error: string };

export type DraftPromptResult = {
  id: DraftPromptId;
  /** Writing speed, tokens a second. */
  on: number | null;
  off: number | null;
  /** on ÷ off. */
  speedup: number | null;
  /** The two answers were word for word the same. */
  same: boolean;
};

export type DraftStamp = { model: string; gpu?: string; vramGb?: number; ollamaVersion?: string; quantization?: string; modelDigest?: string; appVersion: string };

export type DraftResult = {
  id: string;
  completedAt: string;
  model: string;
  drafting: Drafting;
  prompts: DraftPromptResult[];
  summary: string;
  stamp: DraftStamp;
};

export type DraftFailure = { kind: 'not-installed' | 'no-draft' | 'too-big' | 'busy' | 'shared' | 'stopped' | 'failed'; message: string };
export type DraftOutcome = { kind: 'measured'; result: DraftResult } | DraftFailure;

const oneDecimal = (value: number) => value.toLocaleString(formatLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function listWords(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** "1.8× as fast", "about as fast", "slower (0.8×)". */
export function speedupText(speedup: number | null): string {
  if (speedup === null) return 'not measured';
  if (Math.abs(speedup - 1) < SAME_SPEED_MARGIN) return 'about as fast';
  if (speedup < 1) return `slower (${oneDecimal(speedup)}×)`;
  return `${oneDecimal(speedup)}× as fast`;
}

/** The tok/s figure as the rest of the app writes it. */
export function tpsText(tps: number | null): string {
  const value = formatThroughputValue(tps ?? undefined);
  return value ? `${value} tok/s` : '--';
}

export function promptResults(runs: { on: DraftAnswer[]; off: DraftAnswer[] }): DraftPromptResult[] {
  return (['code', 'chat'] as const).flatMap((id) => {
    const on = runs.on.find((answer) => answer.id === id);
    const off = runs.off.find((answer) => answer.id === id);
    if (!on && !off) return [];
    const onTps = on?.tps ?? null;
    const offTps = off?.tps ?? null;
    return [{
      id,
      on: onTps,
      off: offTps,
      speedup: onTps && offTps ? onTps / offTps : null,
      same: Boolean(on && off && on.text === off.text),
    }];
  });
}

/** The one sentence: how much drafting helps here, and how to get it when Ollama leaves it off. */
export function draftSummary(model: string, drafting: Drafting, prompts: DraftPromptResult[]): string {
  const measured = prompts.filter((prompt) => prompt.speedup !== null);
  if (!measured.length) return `RigMatch could not time ${model} both ways, so it cannot say what draft decoding does for it here.`;
  const parts = measured.map((prompt) => `${speedupText(prompt.speedup)} ${prompt.id === 'code' ? 'at code' : 'at chat'}`);
  const helps = measured.some((prompt) => (prompt.speedup ?? 0) >= 1 + SAME_SPEED_MARGIN);
  const said = `With draft decoding, ${model} writes ${listWords(parts)} on this PC.`;
  if (drafting !== 'off') return said;
  return helps
    ? `${said} Ollama leaves it off for this model. To have it on, set draft_num_predict to ${DRAFT_AHEAD} in the model's options or its Modelfile.`
    : `${said} Ollama leaves it off for this model, which is as well here.`;
}

function failureFor(model: string, reply: Exclude<DraftRunReply, { status: 'done' }>): DraftFailure {
  switch (reply.status) {
    case 'not-installed':
      return { kind: 'not-installed', message: `${model} is not installed.` };
    case 'no-draft':
      return { kind: 'no-draft', message: `${model} has no draft model and no built-in draft, so there is nothing to compare.` };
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
        message: `Another program loaded ${listWords(reply.loadedModels)} during the check, so its timings were not ${model}'s alone. Nothing was saved. Run it again when nothing else is using Ollama.`,
      };
    case 'stopped':
      return { kind: 'stopped', message: 'Stopped. Nothing was saved for this check.' };
    case 'failed':
      return { kind: 'failed', message: `The check did not finish: ${reply.error}` };
  }
}

export function assembleDraftResult(model: string, reply: DraftRunReply, completedAt: string): DraftOutcome {
  if (reply.status !== 'done') return failureFor(model, reply);
  const prompts = promptResults(reply.runs);
  return {
    kind: 'measured',
    result: {
      id: `draft-${completedAt}-${model}`,
      completedAt,
      model,
      drafting: reply.drafting,
      prompts,
      summary: draftSummary(model, reply.drafting, prompts),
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

/** Each model's latest check, under the app's namespace so Clear Data removes it. */
export const DRAFT_KEY = 'rigmatch:draft-check:v1';
export const DRAFT_LIMIT = 12;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumberOrNull = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

function isPromptResult(value: unknown): boolean {
  return isRecord(value) && (value.id === 'code' || value.id === 'chat')
    && isNumberOrNull(value.on) && isNumberOrNull(value.off) && isNumberOrNull(value.speedup) && typeof value.same === 'boolean';
}

/** One saved entry, checked: a bad one is dropped, never the whole list. */
export function isDraftResult(value: unknown): value is DraftResult {
  return isRecord(value) && typeof value.id === 'string' && typeof value.completedAt === 'string' && typeof value.model === 'string'
    && (value.drafting === 'separate' || value.drafting === 'built-in' || value.drafting === 'off')
    && Array.isArray(value.prompts) && value.prompts.every(isPromptResult)
    && typeof value.summary === 'string'
    && isRecord(value.stamp) && typeof value.stamp.appVersion === 'string';
}

const newestFirst = (a: DraftResult, b: DraftResult) => b.completedAt.localeCompare(a.completedAt);

export function parseDraftResults(raw: unknown): DraftResult[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter(isDraftResult).sort(newestFirst).filter((result) => !seen.has(result.model) && Boolean(seen.add(result.model)));
}

export function addDraftResult(results: DraftResult[], result: DraftResult, limit = DRAFT_LIMIT): DraftResult[] {
  return [result, ...results.filter((entry) => entry.model !== result.model)].sort(newestFirst).slice(0, limit);
}

export function readDraftResults(): DraftResult[] {
  try {
    const text = window.localStorage.getItem(DRAFT_KEY);
    return text ? parseDraftResults(JSON.parse(text)) : [];
  } catch {
    return [];
  }
}

export function saveDraftResults(results: DraftResult[]): boolean {
  return writeLocalJson(DRAFT_KEY, results);
}
