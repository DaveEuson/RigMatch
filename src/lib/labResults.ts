// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * Advanced Lab / skill-test result layer: the shared types, localStorage
 * persistence, letter grading, and per-model artifact lookup. Extracted from
 * App.tsx so the skill-test viewers and the lab views can share one source of
 * truth. Pure + browser storage only — no React.
 */

import { ADVANCED_LAB_STORAGE_KEY } from './appConfig.ts';
import { recordAchievements } from './achievements.ts';
import { extractHtmlDocument } from './labPreview.ts';
import { extractCodeBlock } from './codeChallenge.ts';
import { describeLabFailure } from './labScoring.ts';
import { withEarVerdict } from './earVerdict.ts';

/** A viewable thing a model produced during a skill test. */
export type DemoArtifact = {
  model: string;
  kind: 'app' | 'image' | 'vision' | 'code' | 'audio';
  html?: string | null;
  imageDataUrl?: string;
  /** Where ComfyUI left a made clip, fetched only when someone plays it. */
  audioRef?: { filename: string; subfolder: string; type: string };
  description?: string;
  code?: string;
  language?: string;
  note?: string;
  // Whether an LLM judge actually graded this result (vs. only structural checks).
  // Undefined for kinds that aren't judged (image). False = structure-only.
  judged?: boolean;
  grade: string;
  score: number;
};

/** True when a result carries an actual judge verdict (the "Judged …" check). */
export function wasJudged(result: AdvancedLabResult): boolean {
  return (result.checks ?? []).some((check) => check.label.startsWith('Judged'));
}

/**
 * Whether an Auto-improve pass replaces the best attempt so far. A judged score
 * always beats an unjudged one: a structural 100 says only that the code has a
 * canvas and key handlers, and it kept a broken original over a judged 90,
 * which then ended the loop (bug scan 2026-12-15, finding 16). Between two of
 * a kind the higher score wins, and a tie goes to the newer attempt.
 */
export function replacesBestAttempt(
  next: Pick<DemoArtifact, 'judged' | 'score'>,
  best: Pick<DemoArtifact, 'judged' | 'score'>,
): boolean {
  const nextJudged = next.judged === true;
  if (nextJudged !== (best.judged === true)) return nextJudged;
  return (next.score ?? 0) >= (best.score ?? 0);
}

/** One line in a result's rubric: a pass, a miss, or not checked at all. */
export type AdvancedLabCheck = {
  label: string;
  passed: boolean;
  detail: string;
  /**
   * Nothing measured this line: no judge or listener could answer, or it is
   * stated rather than scored. It reads Not checked, never Miss, and passed
   * stays false so nothing counts it as a pass.
   */
  unchecked?: boolean;
};

/** A stored skill-test result for one model + challenge. */
export type AdvancedLabResult = {
  model: string;
  challenge: 'app-builder' | 'image-generation' | 'video-generation' | 'audio-generation' | 'image-recognition' | 'code' | 'listening';
  score: number;
  grade: string;
  elapsedMs: number;
  response: string;
  checks: AdvancedLabCheck[];
  completedAt: string;
  imageDataUrl?: string;
  /**
   * Where ComfyUI wrote the video, for a result that produced one. A reference
   * rather than the bytes: a few seconds of footage is megabytes and
   * localStorage would be full after a handful of runs.
   */
  videoRef?: { filename: string; subfolder: string; type: string };
  /** Where ComfyUI wrote a generated clip of audio, fetched only when it is played. */
  audioRef?: { filename: string; subfolder: string; type: string };
  /** Seconds of audio a made clip holds, which its speed is measured against. */
  seconds?: number;
  /** What you said on listening to a made clip. Once given, it is the clip's accuracy. */
  verdict?: { matches: boolean; at: string };
  /** Why a clip that was listened to is still unjudged. */
  unjudgedReason?: string;
  width?: number;
  height?: number;
  language?: string;
  error?: string;
  /**
   * The GPU a video result was measured on. A lineup model's time replaces its
   * estimate on this machine only, since a time from another card is not this
   * machine's.
   */
  gpu?: string;
  /** Results from one lineup share this, so its leaderboard can be shown again. */
  lineupId?: string;
  /**
   * How much of the prompt the judge confirmed in a generated picture or a
   * video's middle frame, or how much of a test picture a description named,
   * 0 to 1; null when nothing could judge it. Kept apart from the score so the
   * Balance fader can weigh it against time directly.
   */
  adherence?: number | null;
  /**
   * Which of RigMatch's test pictures a reading test showed, so its
   * description is checked against what is in it and compared only with others
   * given the same picture. Absent for a picture you uploaded.
   */
  picture?: string;
  /** Where the Balance fader stood when this test started, 0 (speed) to 100 (accuracy). */
  balance?: number;
};

export function readAdvancedLabResults(): Record<string, AdvancedLabResult> {
  if (heldResults) return heldResults;
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ADVANCED_LAB_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, AdvancedLabResult>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Results storage refused, held for the session.
 *
 * A write that failed (storage full, or blocked) used to be dropped on the
 * floor: the test's own screen said it finished, and the result was gone from
 * every board the moment they re-read storage. It is kept here instead, every
 * read builds on it, and the next write that fits lands all of it.
 */
let heldResults: Record<string, AdvancedLabResult> | null = null;
/** Why the last write failed, in words for the person; null once one succeeds. */
let saveFailure: string | null = null;

/**
 * Results as they are saved: a reading test's picture is left out when it is
 * one of RigMatch's own (its id is kept), and when it is a full-size picture
 * saved before 0.11.5. Each was about 1.7 million characters, and three to
 * five of them filled the 10 MB the app has for everything it saves.
 */
export const READING_PICTURE_MAX_CHARS = 200_000;
export function compactForStorage(results: Record<string, AdvancedLabResult>): Record<string, AdvancedLabResult> {
  let changed = false;
  const compact: Record<string, AdvancedLabResult> = {};
  for (const [key, result] of Object.entries(results)) {
    if (result?.challenge === 'image-recognition' && result.imageDataUrl
      && (result.picture || result.imageDataUrl.length > READING_PICTURE_MAX_CHARS)) {
      const { imageDataUrl: _dropped, ...rest } = result;
      compact[key] = rest;
      changed = true;
    } else {
      compact[key] = result;
    }
  }
  return changed ? compact : results;
}

/** Save every result; false when storage refused and the results are only held in memory. */
export function writeAdvancedLabResults(results: Record<string, AdvancedLabResult>): boolean {
  let saved = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ADVANCED_LAB_STORAGE_KEY, JSON.stringify(compactForStorage(results)));
      saved = true;
    } catch {
      // Storage full, or unavailable in a preview context.
    }
  }
  heldResults = saved ? null : results;
  saveFailure = saved
    ? null
    : 'This result could not be saved, so it stays only until RigMatch closes: the storage RigMatch uses is full. Clear Data in Settings makes room.';
  resultsVersion += 1;
  for (const listener of resultListeners) listener();
  recordAchievements({ labChallenges: labChallengesWithOutput(results) });
  return saved;
}

/** Why the last save failed, for the app to say once; null when the last write landed. */
export function labSaveFailure(): string | null {
  return saveFailure;
}

/**
 * A show's own results: the picked models' results finished since it began,
 * or every one of theirs when no show has begun this session.
 *
 * A failed attempt is not saved, so the result it left behind was the model's
 * old one, and a Simple Mode round where a model failed ranked it, and could
 * crown it, on a test from another day.
 */
export function resultsOfShow(
  results: Record<string, AdvancedLabResult | undefined>,
  picked: Set<string>,
  since: string | null,
): AdvancedLabResult[] {
  return Object.values(results).filter((result): result is AdvancedLabResult =>
    Boolean(result) && picked.has(result!.model) && (!since || result!.completedAt >= since));
}

/**
 * The challenges where a model made something, for the achievements that ask
 * for a picture or a sound. A failed attempt is saved too, and is not one.
 */
export function labChallengesWithOutput(results: Record<string, AdvancedLabResult>): string[] {
  return Object.values(results)
    .filter((result) => (result.challenge === 'image-generation' && (result.imageDataUrl || result.score > 0))
      || (result.challenge === 'audio-generation' && result.audioRef))
    .map((result) => result.challenge);
}

/*
 * Lab results as something a screen can watch.
 *
 * Five places write results — the Lab cards, the lineup, the Run dialog's
 * skill tests — and the per-channel Top Match has to move the moment any of
 * them lands a new one. A counter bumped on every write says "changed", and the
 * parsed map is cached against it, so watching costs one parse per write rather
 * than one per render.
 */
let resultsVersion = 0;
const resultListeners = new Set<() => void>();
let resultsCache: { version: number; results: Record<string, AdvancedLabResult> } | null = null;

export function subscribeLabResults(listener: () => void): () => void {
  resultListeners.add(listener);
  return () => { resultListeners.delete(listener); };
}

/**
 * Read the results again, after the storage was cleared.
 *
 * The snapshot is cached until the next write, so a wipe left every Lab result
 * and every per-channel Top Match on screen until the app restarted.
 */
export function refreshLabResults() {
  // What storage refused goes with the wipe, or it would come back on the next save.
  heldResults = null;
  saveFailure = null;
  resultsVersion += 1;
  resultListeners.forEach((listener) => listener());
}

/** The same object until the next write, as useSyncExternalStore requires. */
export function labResultsSnapshot(): Record<string, AdvancedLabResult> {
  if (!resultsCache || resultsCache.version !== resultsVersion) {
    resultsCache = { version: resultsVersion, results: readAdvancedLabResults() };
  }
  return resultsCache.results;
}

/**
 * Everything every model has made here, newest first.
 *
 * The artifacts existed per model and could only be found if you already knew
 * which model to look at — the app a contestant built was one click away from
 * a row nobody had a reason to open. This is the gallery's source: one list,
 * every app, picture, reading and program, with the model that made it.
 */
export function getAllDemoArtifacts(): Array<DemoArtifact & { at: string; challenge: AdvancedLabResult['challenge'] }> {
  const out: Array<DemoArtifact & { at: string; challenge: AdvancedLabResult['challenge'] }> = [];
  for (const result of Object.values(readAdvancedLabResults())) {
    if (!result || result.error) continue;
    for (const artifact of demoArtifactsFor(result)) {
      out.push({ ...artifact, at: result.completedAt, challenge: result.challenge });
    }
  }
  return out.sort((left, right) => right.at.localeCompare(left.at));
}

/** One result's viewable artifacts, if it produced any. */
export function demoArtifactsFor(result: AdvancedLabResult): DemoArtifact[] {
  const model = result.model;
  if (result.challenge === 'app-builder') {
    const html = extractHtmlDocument(result.response);
    return html ? [{ model, kind: 'app', html, judged: wasJudged(result), grade: result.grade, score: result.score }] : [];
  }
  if ((result.challenge === 'image-generation' || result.challenge === 'video-generation') && result.imageDataUrl) {
    return [{ model, kind: 'image', imageDataUrl: result.imageDataUrl, grade: result.grade, score: result.score }];
  }
  if (result.challenge === 'image-recognition') {
    return [{
      model,
      kind: 'vision',
      imageDataUrl: result.imageDataUrl,
      description: result.response,
      note: describeLabFailure(result),
      grade: result.grade,
      score: result.score,
    }];
  }
  if (result.challenge === 'code') {
    const code = extractCodeBlock(result.response);
    return code
      ? [{ model, kind: 'code', code, language: result.language, note: result.checks?.[0]?.detail, judged: true, grade: result.grade, score: result.score }]
      : [];
  }
  // Sound was the one thing a model could make here that the gallery did not
  // hold, so "everything they made" quietly meant everything but the clips.
  if (result.challenge === 'audio-generation' && result.audioRef) {
    return [{ model, kind: 'audio', audioRef: result.audioRef, grade: result.grade, score: result.score }];
  }
  return [];
}

/**
 * Saved skill-test artifacts (built app, generated image, …) for one model, so
 * "what this model made" can be surfaced anywhere the model appears — Top Pick,
 * Scorecards, the models table, etc. Matches on result.model so it works
 * regardless of how each result was keyed in storage.
 */
export function getModelDemoArtifacts(model: string): DemoArtifact[] {
  if (!model) return [];
  const out: DemoArtifact[] = [];
  for (const result of Object.values(readAdvancedLabResults())) {
    if (!result || result.error || result.model !== model) continue;
    // One extractor, not two. This was a line-for-line copy of demoArtifactsFor
    // and had already drifted: the gallery learned about made clips and the
    // per-model chips did not, so the same run was visible in one place and
    // missing from the other.
    out.push(...demoArtifactsFor(result));
  }
  return out;
}

/**
 * Record what you heard in a made clip, or take it back with null, on the saved
 * result it belongs to. Found by what identifies one run rather than by a key,
 * which the boards that show results do not have.
 */
export function recordEarVerdict(target: AdvancedLabResult, matches: boolean | null): void {
  if (target.challenge !== 'audio-generation') return;
  const results = readAdvancedLabResults();
  const key = Object.keys(results).find((candidate) => {
    const result = results[candidate];
    return result?.challenge === target.challenge
      && result.model === target.model
      && result.completedAt === target.completedAt;
  });
  if (!key) return;
  writeAdvancedLabResults({ ...results, [key]: withEarVerdict(results[key], matches) });
}

// Rubrics and grading live in labScoring.ts, a leaf module with no assets or
// storage so the grading logic stays directly testable. Re-exported so existing
// importers are unaffected.
export { checkState, describeLabFailure, getAdvancedLabGrade } from './labScoring.ts';
