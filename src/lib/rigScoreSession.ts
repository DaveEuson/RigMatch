// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The speed test in progress and the results so far, held outside React.
 *
 * A run takes a minute or more a tier, and someone will look at another tab
 * meanwhile. Held in the screen, the result of a run would land on a screen
 * that had already gone and be lost; held here, the screen picks it back up
 * when it opens again. App.tsx needs no state for it.
 */
import {
  assembleEnduranceResult,
  baselineFromContention,
  enduranceRequest,
  type EnduranceOutcome,
  type EnduranceProgress,
  type EnduranceResult,
  type EnduranceRunReply,
  type EnduranceRunRequest,
} from './contextEndurance.ts';
import { assembleCodingResult, codingRequest, type CodingOutcome, type CodingProgress, type CodingResult, type CodingRunReply, type CodingRunRequest } from './codingAgentCheck.ts';
import { addCodingResult, readCodingResults, saveCodingResults } from './codingAgentHistory.ts';
import { addDraftResult, assembleDraftResult, draftRequest, readDraftResults, saveDraftResults, type DraftOutcome, type DraftProgress, type DraftResult, type DraftRunReply, type DraftRunRequest } from './draftCheck.ts';
import { addEnduranceResult, readEnduranceResults, saveEnduranceResults } from './enduranceHistory.ts';
import { getErrorMessage } from './format.ts';
import { assemblePalResult, palRequest, type PalOutcome, type PalProgress, type PalResult, type PalRunReply, type PalRunRequest } from './palCheck.ts';
import { addPalResult, readPalResults, savePalResults } from './palHistory.ts';
import type { RigTier, RigTierId } from './rigScore.ts';
import { addRigResult, markRigResultShared, readRigHistory, saveRigHistory } from './rigScoreHistory.ts';
import {
  assembleTierResult,
  rigRunRequest,
  type RigOutcome,
  type RigProgress,
  type RigResult,
  type RigRunReply,
  type RigRunRequest,
} from './rigScoreRun.ts';

/** The calls the session needs, from agentArcadeApi (or a fake in a test). */
export type RigScoreBridge = {
  runRigScore?: (request: RigRunRequest) => Promise<RigRunReply>;
  cancelRigScore?: (progressId: string) => Promise<void>;
  onRigScoreProgress?: (callback: (update: RigProgress) => void) => () => void;
  /** The context check (contextEndurance.ts). Stopped with cancelRigScore: it shares the speed test's slot. */
  runEndurance?: (request: EnduranceRunRequest) => Promise<EnduranceRunReply>;
  onEnduranceProgress?: (callback: (update: EnduranceProgress) => void) => () => void;
  /** What the graphics card is doing, read just before a context check to name its baseline. */
  getGpuContention?: () => Promise<Parameters<typeof baselineFromContention>[0]>;
  /** The pal check (palCheck.ts). Stopped with cancelRigScore too. */
  runPalCheck?: (request: PalRunRequest) => Promise<PalRunReply>;
  onPalProgress?: (callback: (update: PalProgress) => void) => () => void;
  /** The coding-agent check (codingAgentCheck.ts). Stopped with cancelRigScore too. */
  runCodingCheck?: (request: CodingRunRequest) => Promise<CodingRunReply>;
  onCodingProgress?: (callback: (update: CodingProgress) => void) => () => void;
  /** The draft decoding check (draftCheck.ts). Stopped with cancelRigScore too. */
  runDraftCheck?: (request: DraftRunRequest) => Promise<DraftRunReply>;
  onDraftProgress?: (callback: (update: DraftProgress) => void) => () => void;
};

export type RigSessionState = {
  history: RigResult[];
  running: { tier: RigTierId; progressId: string; queued: RigTierId[] } | null;
  progress: RigProgress | null;
  /** Why a tier has no new result: not installed, busy, stopped, failed. */
  messages: Partial<Record<RigTierId, string>>;
  /** The last result could not be written to storage. */
  saveFailed: boolean;
  /** The context check in progress. It holds the card like a tier does, so nothing else starts beside it. */
  endurance: { model: string; progressId: string } | null;
  enduranceProgress: EnduranceProgress | null;
  /** Each model's latest context check, newest first. */
  enduranceResults: EnduranceResult[];
  /** Why a model has no new context check: busy, stopped, failed. */
  enduranceMessages: Record<string, string>;
  /** The pal check in progress. It loads a model, so it holds the card like the others. */
  pal: { model: string; progressId: string } | null;
  palProgress: PalProgress | null;
  /** Each model's latest pal check, newest first. */
  palResults: PalResult[];
  /** Why a model has no new pal check: busy, stopped, failed. */
  palMessages: Record<string, string>;
  /** The coding-agent check in progress. It loads a model twice, so it holds the card too. */
  coding: { model: string; progressId: string } | null;
  codingProgress: CodingProgress | null;
  /** Each model's latest coding-agent check, newest first. */
  codingResults: CodingResult[];
  /** Why a model has no new coding-agent check: busy, shared, stopped, failed. */
  codingMessages: Record<string, string>;
  /** The draft decoding check in progress. It loads a model twice, so it holds the card too. */
  draft: { model: string; progressId: string } | null;
  draftProgress: DraftProgress | null;
  /** Each model's latest draft decoding check, newest first. */
  draftResults: DraftResult[];
  /** Why a model has no new draft decoding check. */
  draftMessages: Record<string, string>;
};

export type RigSession = {
  getState: () => RigSessionState;
  subscribe: (listener: () => void) => () => void;
  runTiers: (tiers: RigTier[]) => Promise<void>;
  /** The context check on one installed model. */
  checkContext: (model: string) => Promise<void>;
  /** The pal check on one installed model. */
  checkPal: (model: string) => Promise<void>;
  /** The coding-agent check on one installed model. */
  checkCoding: (model: string) => Promise<void>;
  /** The draft decoding check on one installed model. */
  checkDraft: (model: string) => Promise<void>;
  stop: () => void;
  /** This computer shares one pool of memory (a Mac, a Jetson): its messages say GPU, not graphics card. The screen says so once it knows. */
  setSharedMemory: (shared: boolean) => void;
  /** One result was shared to the scoreboard: say so beside it from now on. */
  markShared: (id: string) => void;
  /**
   * Read the saved results again, after Clear Data wiped them. The session
   * kept the ones it loaded at launch, so Results still showed them and the
   * next speed test or context check wrote every one back to disk.
   */
  reloadSaved: () => void;
};

/** The graphics card is taken by a speed test or one of the checks. */
export const rigScoreBusy = (state: RigSessionState): boolean => Boolean(state.running || state.endurance || state.pal || state.coding || state.draft);

export function createRigSession(
  bridge: RigScoreBridge,
  options: {
    loadHistory?: () => RigResult[];
    saveHistory?: (history: RigResult[]) => boolean;
    loadEndurance?: () => EnduranceResult[];
    saveEndurance?: (results: EnduranceResult[]) => boolean;
    loadPal?: () => PalResult[];
    savePal?: (results: PalResult[]) => boolean;
    loadCoding?: () => CodingResult[];
    saveCoding?: (results: CodingResult[]) => boolean;
    loadDraft?: () => DraftResult[];
    saveDraft?: (results: DraftResult[]) => boolean;
    now?: () => string;
  } = {},
): RigSession {
  const save = options.saveHistory ?? saveRigHistory;
  const saveEndurance = options.saveEndurance ?? saveEnduranceResults;
  const savePal = options.savePal ?? savePalResults;
  const saveCoding = options.saveCoding ?? saveCodingResults;
  const saveDraft = options.saveDraft ?? saveDraftResults;
  const now = options.now ?? (() => new Date().toISOString());
  let state: RigSessionState | null = null;
  const listeners = new Set<() => void>();
  let stopRequested = false;
  let sharedMemory = false;
  let unlisten: (() => void) | null = null;
  let unlistenEndurance: (() => void) | null = null;
  let unlistenPal: (() => void) | null = null;
  let unlistenCoding: (() => void) | null = null;
  let unlistenDraft: (() => void) | null = null;

  const getState = (): RigSessionState => {
    state ??= {
      history: (options.loadHistory ?? readRigHistory)(),
      running: null,
      progress: null,
      messages: {},
      saveFailed: false,
      endurance: null,
      enduranceProgress: null,
      enduranceResults: (options.loadEndurance ?? readEnduranceResults)(),
      enduranceMessages: {},
      pal: null,
      palProgress: null,
      palResults: (options.loadPal ?? readPalResults)(),
      palMessages: {},
      coding: null,
      codingProgress: null,
      codingResults: (options.loadCoding ?? readCodingResults)(),
      codingMessages: {},
      draft: null,
      draftProgress: null,
      draftResults: (options.loadDraft ?? readDraftResults)(),
      draftMessages: {},
    };
    return state;
  };
  const set = (patch: Partial<RigSessionState>) => {
    state = { ...getState(), ...patch };
    listeners.forEach((listener) => listener());
  };

  const record = (tier: RigTier, outcome: RigOutcome) => {
    const current = getState();
    const messages = { ...current.messages };
    if (outcome.kind === 'measured') {
      delete messages[tier.id];
      const history = addRigResult(current.history, outcome.result);
      set({ history, messages, saveFailed: !save(history) });
    } else {
      messages[tier.id] = outcome.message;
      set({ messages });
    }
  };

  const runTiers = async (tiers: RigTier[]) => {
    const run = bridge.runRigScore;
    if (!run || tiers.length === 0 || rigScoreBusy(getState())) return;
    stopRequested = false;
    unlisten ??= bridge.onRigScoreProgress?.((update) => {
      if (update.id === getState().running?.progressId) set({ progress: update });
    }) ?? null;
    const messages = { ...getState().messages };
    tiers.forEach((tier) => { delete messages[tier.id]; });
    set({ messages });

    for (const [index, tier] of tiers.entries()) {
      if (stopRequested) break;
      const progressId = `rig-${tier.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      set({ running: { tier: tier.id, progressId, queued: tiers.slice(index + 1).map((next) => next.id) }, progress: null });
      let outcome: RigOutcome;
      try {
        outcome = assembleTierResult(tier, await run(rigRunRequest(tier, progressId)), now(), sharedMemory);
      } catch (error) {
        outcome = { kind: 'failed', message: `The test did not finish: ${getErrorMessage(error)}` };
      }
      record(tier, outcome);
      // Busy is about the card, not the tier, so the next tier would meet it too.
      if (outcome.kind === 'stopped' || outcome.kind === 'busy') break;
    }
    set({ running: null, progress: null });
  };

  const recordEndurance = (model: string, outcome: EnduranceOutcome) => {
    const current = getState();
    const enduranceMessages = { ...current.enduranceMessages };
    // A check that could not conclude says nothing about the model, so it does
    // not replace a reading that did; why it did not count is said instead.
    const inconclusive = outcome.kind === 'measured' && outcome.result.verdict.kind === 'unchecked'
      && current.enduranceResults.some((entry) => entry.model === model && entry.verdict.kind !== 'unchecked');
    if (outcome.kind === 'measured' && inconclusive) {
      enduranceMessages[model] = `This check did not count: ${outcome.result.verdict.detail} The reading shown is from the last check that did.`;
      set({ enduranceMessages });
    } else if (outcome.kind === 'measured') {
      delete enduranceMessages[model];
      const enduranceResults = addEnduranceResult(current.enduranceResults, outcome.result);
      set({ enduranceResults, enduranceMessages, saveFailed: !saveEndurance(enduranceResults) });
    } else {
      enduranceMessages[model] = outcome.message;
      set({ enduranceMessages });
    }
  };

  const checkContext = async (model: string) => {
    const run = bridge.runEndurance;
    if (!run || rigScoreBusy(getState())) return;
    stopRequested = false;
    unlistenEndurance ??= bridge.onEnduranceProgress?.((update) => {
      if (update.id === getState().endurance?.progressId) set({ enduranceProgress: update });
    }) ?? null;
    const progressId = `endurance-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const enduranceMessages = { ...getState().enduranceMessages };
    delete enduranceMessages[model];
    set({ endurance: { model, progressId }, enduranceProgress: null, enduranceMessages });
    let outcome: EnduranceOutcome;
    try {
      // The card, read before the model loads: where a model gives out moves with what else is using it.
      const readBaseline = async () => {
        const reading = await bridge.getGpuContention?.().catch(() => null);
        return reading ? baselineFromContention(reading) : null;
      };
      const stopped: EnduranceRunReply = { status: 'stopped' };
      let baseline = await readBaseline();
      let reply = stopRequested ? stopped : await run({ ...enduranceRequest(model, progressId), stopIfFreed: true });
      if (reply.status === 'freed') {
        // RigMatch's own models (Labs, its chat) were on the card when it was
        // read, and the check freed them and stopped before loading anything. Read
        // it again without them, so their memory is not taken for another program's.
        baseline = await readBaseline();
        reply = stopRequested ? stopped : await run(enduranceRequest(model, progressId));
      }
      outcome = assembleEnduranceResult(model, reply, baseline, now(), sharedMemory);
    } catch (error) {
      outcome = { kind: 'failed', message: `The check did not finish: ${getErrorMessage(error)}` };
    }
    recordEndurance(model, outcome);
    set({ endurance: null, enduranceProgress: null });
  };

  const recordPal = (model: string, outcome: PalOutcome) => {
    const current = getState();
    const palMessages = { ...current.palMessages };
    if (outcome.kind === 'measured') {
      delete palMessages[model];
      const palResults = addPalResult(current.palResults, outcome.result);
      set({ palResults, palMessages, saveFailed: !savePal(palResults) });
    } else {
      palMessages[model] = outcome.message;
      set({ palMessages });
    }
  };

  const checkPal = async (model: string) => {
    const run = bridge.runPalCheck;
    if (!run || rigScoreBusy(getState())) return;
    stopRequested = false;
    unlistenPal ??= bridge.onPalProgress?.((update) => {
      if (update.id === getState().pal?.progressId) set({ palProgress: update });
    }) ?? null;
    const progressId = `pal-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const palMessages = { ...getState().palMessages };
    delete palMessages[model];
    set({ pal: { model, progressId }, palProgress: null, palMessages });
    let outcome: PalOutcome;
    try {
      outcome = assemblePalResult(model, await run(palRequest(model, progressId)), now());
    } catch (error) {
      outcome = { kind: 'failed', message: `The check did not finish: ${getErrorMessage(error)}` };
    }
    recordPal(model, outcome);
    set({ pal: null, palProgress: null });
  };

  const recordCoding = (model: string, outcome: CodingOutcome) => {
    const current = getState();
    const codingMessages = { ...current.codingMessages };
    if (outcome.kind === 'measured') {
      delete codingMessages[model];
      const codingResults = addCodingResult(current.codingResults, outcome.result);
      set({ codingResults, codingMessages, saveFailed: !saveCoding(codingResults) });
    } else {
      codingMessages[model] = outcome.message;
      set({ codingMessages });
    }
  };

  const checkCoding = async (model: string) => {
    const run = bridge.runCodingCheck;
    if (!run || rigScoreBusy(getState())) return;
    stopRequested = false;
    unlistenCoding ??= bridge.onCodingProgress?.((update) => {
      if (update.id === getState().coding?.progressId) set({ codingProgress: update });
    }) ?? null;
    const progressId = `coding-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const codingMessages = { ...getState().codingMessages };
    delete codingMessages[model];
    set({ coding: { model, progressId }, codingProgress: null, codingMessages });
    let outcome: CodingOutcome;
    try {
      outcome = assembleCodingResult(model, await run(codingRequest(model, progressId)), now());
    } catch (error) {
      outcome = { kind: 'failed', message: `The check did not finish: ${getErrorMessage(error)}` };
    }
    recordCoding(model, outcome);
    set({ coding: null, codingProgress: null });
  };

  const recordDraft = (model: string, outcome: DraftOutcome) => {
    const current = getState();
    const draftMessages = { ...current.draftMessages };
    if (outcome.kind === 'measured') {
      delete draftMessages[model];
      const draftResults = addDraftResult(current.draftResults, outcome.result);
      set({ draftResults, draftMessages, saveFailed: !saveDraft(draftResults) });
    } else {
      draftMessages[model] = outcome.message;
      set({ draftMessages });
    }
  };

  const checkDraft = async (model: string) => {
    const run = bridge.runDraftCheck;
    if (!run || rigScoreBusy(getState())) return;
    stopRequested = false;
    unlistenDraft ??= bridge.onDraftProgress?.((update) => {
      if (update.id === getState().draft?.progressId) set({ draftProgress: update });
    }) ?? null;
    const progressId = `draft-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const draftMessages = { ...getState().draftMessages };
    delete draftMessages[model];
    set({ draft: { model, progressId }, draftProgress: null, draftMessages });
    let outcome: DraftOutcome;
    try {
      outcome = assembleDraftResult(model, await run(draftRequest(model, progressId)), now());
    } catch (error) {
      outcome = { kind: 'failed', message: `The check did not finish: ${getErrorMessage(error)}` };
    }
    recordDraft(model, outcome);
    set({ draft: null, draftProgress: null });
  };

  const stop = () => {
    const current = getState();
    const progressId = current.running?.progressId ?? current.endurance?.progressId ?? current.pal?.progressId ?? current.coding?.progressId ?? current.draft?.progressId;
    if (!progressId) return;
    stopRequested = true;
    void bridge.cancelRigScore?.(progressId);
  };

  return {
    getState,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    runTiers,
    checkContext,
    checkPal,
    checkCoding,
    checkDraft,
    stop,
    setSharedMemory: (shared) => { sharedMemory = shared; },
    markShared: (id) => {
      const history = markRigResultShared(getState().history, id, now());
      set({ history, saveFailed: !save(history) });
    },
    reloadSaved: () => set({
      history: (options.loadHistory ?? readRigHistory)(),
      messages: {},
      saveFailed: false,
      enduranceResults: (options.loadEndurance ?? readEnduranceResults)(),
      enduranceMessages: {},
      palResults: (options.loadPal ?? readPalResults)(),
      palMessages: {},
      codingResults: (options.loadCoding ?? readCodingResults)(),
      codingMessages: {},
      draftResults: (options.loadDraft ?? readDraftResults)(),
      draftMessages: {},
    }),
  };
}
