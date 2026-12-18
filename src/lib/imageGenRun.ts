// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * Running one image-generation benchmark end to end.
 *
 * Ollama answers a generate call with the finished text. ComfyUI does not: the
 * submit returns immediately with a queue id and the image turns up later, so
 * this has to poll. That difference is the whole reason this file exists
 * rather than another branch inside labChallenges.
 *
 * The polling deserves a note. ComfyUI writes a history entry only once
 * execution ends, which makes the entry appearing the completion signal — but
 * a graph that died halfway also writes one, with no images and an error in
 * its messages. Treating presence as success would score a model zero for a
 * missing checkpoint, which is the machine's problem and not the model's.
 */

import {
  buildRecipeWorkflow,
  buildTxt2ImgWorkflow,
  extractImages,
  readStatus,
  type ComfyImageRef,
  type Txt2ImgRequest,
} from './comfyui.ts';
import { getErrorMessage } from './format.ts';
import type { AdvancedLabCheck } from './labResults.ts';
import { samplingProfileFor } from './samplingProfile.ts';
import { recipeForFile } from './pictureRecipes.ts';
import { askPropositions, scoreImageGeneration, type ImagePrompt } from './imageGenScoring.ts';

/** How often to ask whether the image is ready. */
const POLL_INTERVAL_MS = 750;
/** A 512px image on a slow card is minutes, not seconds; this is the ceiling. */
export const DEFAULT_RUN_TIMEOUT_MS = 300000;

export type ComfyTransport = {
  /**
   * Unload models and evict cached node outputs. Optional: an older preload
   * has no such call, and not being able to free must not stop a render.
   */
  free?: () => Promise<unknown>;
  submit: (graph: Record<string, unknown>) => Promise<{ promptId: string }>;
  history: (promptId: string) => Promise<unknown>;
  image: (ref: ComfyImageRef) => Promise<string>;
  interrupt: (promptId: string) => Promise<unknown>;
};

/** Asks a vision model a yes/no question about an image. */
export type JudgeFn = (imageDataUrl: string, question: string) => Promise<string>;

export type ImageRunOptions = {
  transport: ComfyTransport;
  judge?: JudgeFn;
  checkpoint: string;
  imagePrompt: ImagePrompt;
  settings?: Partial<Omit<Txt2ImgRequest, 'checkpoint' | 'prompt'>>;
  /**
   * Whether RigMatch owns this ComfyUI, exactly as for video. Freeing gives a
   * VRAM reading attributable to this run, but unloads every resident model —
   * unacceptable on an instance someone else is working in.
   */
  dedicated?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Injected so tests do not wait in real time. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type ImageRunResult = {
  checkpoint: string;
  promptId?: string;
  imageDataUrl?: string;
  score: number;
  grade: string;
  judged: boolean;
  adherence: number | null;
  elapsedMs: number;
  steps: number;
  checks: AdvancedLabCheck[];
  error?: string;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runImageGeneration(options: ImageRunOptions): Promise<ImageRunResult> {
  const {
    transport,
    judge,
    checkpoint,
    imagePrompt,
    settings = {},
    dedicated = false,
    signal,
    timeoutMs = DEFAULT_RUN_TIMEOUT_MS,
    sleep = defaultSleep,
    now = () => Date.now(),
  } = options;

  // What this particular checkpoint was built to be asked for.
  //
  // A caller that specifies steps or cfg still wins — the benchmark suite sets
  // them deliberately. What this replaces is the silent 20-steps-at-CFG-7
  // default, which is right for ordinary Stable Diffusion and wrong enough for
  // a distilled checkpoint to look like a broken model rather than a misused
  // one. See samplingProfile.ts.
  const profile = samplingProfileFor(checkpoint);
  const steps = settings.steps ?? profile.steps;
  const cfg = settings.cfg ?? profile.cfg;
  // A model in three files has its own graph; the checkpoint graph would ask
  // CheckpointLoaderSimple for a file in diffusion_models and fail.
  const recipe = recipeForFile(checkpoint);
  const graph = recipe
    ? buildRecipeWorkflow({
      graph: recipe.recipe.graph,
      unet: recipe.unet,
      clip: recipe.clip,
      clipType: recipe.recipe.clipType,
      vae: recipe.vae,
      prompt: imagePrompt.prompt,
      width: settings.width ?? 512,
      height: settings.height ?? 512,
      steps,
      cfg,
      seed: settings.seed ?? 0,
      sampler: recipe.recipe.sampler,
      scheduler: recipe.recipe.scheduler,
      shift: recipe.recipe.shift,
    })
    : buildTxt2ImgWorkflow({
      checkpoint,
      prompt: imagePrompt.prompt,
      ...settings,
      steps,
      cfg,
    });

  let promptId: string | undefined;
  let startedAt = now();
  try {
    // Only on an instance RigMatch owns, and the clock restarts after it:
    // unloading eleven gigabytes is not this model rendering slowly. The seed
    // varying per batch is what actually defeats the cache — see the caller.
    if (dedicated) await transport.free?.().catch(() => undefined);
    startedAt = now();

    ({ promptId } = await transport.submit(graph));

    const images = await waitForImages({
      transport, promptId, signal, timeoutMs, sleep, now, startedAt,
    });
    // Elapsed is stopped here, before judging. A slow judge is not the
    // generator being slow, and folding the two together would make the speed
    // score depend on which vision model happened to be installed.
    const elapsedMs = now() - startedAt;

    if (!images.length) {
      return failed(checkpoint, promptId, elapsedMs, steps, 'The run finished but produced no image.');
    }

    const imageDataUrl = await transport.image(images[0]);
    const adherence = judge
      ? await judgeAdherence(judge, imageDataUrl, imagePrompt)
      : { adherence: null as number | null, sameAnswer: false };

    const scored = scoreImageGeneration({
      produced: true,
      elapsedMs,
      steps,
      adherence: adherence.adherence,
      sameAnswer: adherence.sameAnswer,
    });

    return {
      checkpoint,
      promptId,
      imageDataUrl,
      adherence: adherence.adherence,
      elapsedMs,
      steps,
      ...scored,
    };
  } catch (error) {
    // A canceled run must not leave ComfyUI generating an image nobody will
    // see; the GPU stays pinned for the rest of the job otherwise.
    if (promptId) await transport.interrupt(promptId).catch(() => undefined);
    // getErrorMessage, not error.message: the raw form leaks the Electron IPC
    // wrapper, so a ComfyUI that died between the status probe and the run
    // showed "Error invoking remote method 'comfy:submit': TypeError: fetch
    // failed" as the headline of the failure card.
    const message = error ? getErrorMessage(error) : 'Image generation failed.';
    return failed(checkpoint, promptId, now() - startedAt, steps, message);
  }
}

/**
 * Judge a finished picture, and score it again with the answer.
 *
 * Kept apart from the render so a comparison can check its pictures after
 * every model has drawn. The judge is a vision model in Ollama, which stays in
 * VRAM for ten minutes after it answers; checked between renders, it would sit
 * on the GPU while the next checkpoint was being timed.
 */
export async function judgeImageResult(
  result: ImageRunResult,
  judge: JudgeFn,
  imagePrompt: ImagePrompt,
): Promise<ImageRunResult> {
  if (result.error || !result.imageDataUrl) return result;
  const { adherence, sameAnswer } = await judgeAdherence(judge, result.imageDataUrl, imagePrompt);
  const scored = scoreImageGeneration({ produced: true, elapsedMs: result.elapsedMs, steps: result.steps, adherence, sameAnswer });
  return { ...result, adherence, ...scored };
}

function failed(
  checkpoint: string,
  promptId: string | undefined,
  elapsedMs: number,
  steps: number,
  error: string,
): ImageRunResult {
  const scored = scoreImageGeneration({ produced: false, elapsedMs, steps, adherence: null });
  return { checkpoint, promptId, adherence: null, elapsedMs, steps, ...scored, error };
}

async function waitForImages({
  transport, promptId, signal, timeoutMs, sleep, now, startedAt,
}: {
  transport: ComfyTransport;
  promptId: string;
  signal?: AbortSignal;
  timeoutMs: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  startedAt: number;
}): Promise<ComfyImageRef[]> {
  for (;;) {
    if (signal?.aborted) throw new Error('Image generation was stopped.');
    if (now() - startedAt > timeoutMs) {
      throw new Error(`ComfyUI did not finish within ${Math.round(timeoutMs / 1000)}s.`);
    }

    const history = await transport.history(promptId);
    const status = readStatus(history, promptId);
    if (status.failed) throw new Error(status.error ?? 'ComfyUI reported the run failed.');
    if (status.done) return extractImages(history, promptId);

    await sleep(POLL_INTERVAL_MS);
  }
}

/** Ask the judge every proposition about the picture; see askPropositions. */
function judgeAdherence(judge: JudgeFn, imageDataUrl: string, imagePrompt: ImagePrompt) {
  return askPropositions((question) => judge(imageDataUrl, question), imagePrompt);
}
