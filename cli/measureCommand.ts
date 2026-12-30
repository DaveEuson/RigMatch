// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * rigmatch-fit --measure, the whole command, minus the machine.
 *
 * rigmatch-fit.ts hands this the things it cannot get without a computer: the
 * hardware reading, the driver, a command runner, the terminal and Ctrl+C. The
 * tests hand it a 12 GB card, a stand-in Ollama and a fake interrupt, so the
 * same run is asserted the same way on a machine with no graphics card, which
 * is what the release's CI runners are.
 */
import type { EventEmitter } from 'node:events';
import probe from '../electron/gpuProbe.cjs';
import security from '../electron/security.cjs';
import { largestCardGb } from '../src/lib/modelGrade.ts';
import { catalogFor, rankModels, type FitHardware, type InstalledModel } from './fitCheck.ts';
import {
  CLOUD_TAG, UNLOAD_SETTLE_MS, checkCard, cloudMessage, fitLine, formatIntro, formatMarkdown, formatModelDone, formatModelIntro, formatModelReport, formatProgress,
  formatReport, formatTierDone, isCloudModel, measureGrade, measureModel, measureTiers, planTiers, runRequest, toMeasureJson, toModelJson,
  type CardNote, type CommandRunner, type MeasureDeps,
} from './measure.ts';

/** A terminal, or a pipe, or a test's capture. */
export type Output = { write: (text: string) => unknown; isTTY?: boolean; columns?: number };

export type MeasureEnv = {
  /** Where Ollama listens (ollamaUrl()). */
  baseUrl: string;
  out: Output;
  err: Output;
  platform: string;
  /** The version for the JSON. */
  version: string;
  detectHardware: () => Promise<FitHardware>;
  /** The NVIDIA driver, for the stamp; undefined when it cannot be read. */
  driverVersion: (gpu: string) => Promise<string | undefined>;
  /** The card check's programs (nvidia-smi, PowerShell on Windows, ioreg on a Mac) and the process list. */
  run: CommandRunner;
  /** Where Linux's /sys is (default "/"); a test points it at a fixture tree. */
  sysfsRoot?: string;
  fetchJson: MeasureDeps['fetchJson'];
  installedModels: (baseUrl: string) => Promise<InstalledModel[] | null>;
  /** Ctrl+C. The first press stops the run and unloads; a second one leaves at once. */
  interrupt?: Pick<EventEmitter, 'on' | 'off'>;
  leave?: (code: number) => unknown;
  /** The clock the second press is timed by (Date.now); a test passes its own. */
  now?: () => number;
  /** How long to wait for a model to leave the card (default 15 s), and for this run's own to be gone before the next. */
  unloadSettleMs?: number;
  freeWaitMs?: number;
  /** nvidia-smi readings and the gap between them (the app takes five, 220 ms apart). */
  cardSamples?: number;
  cardGapMs?: number;
  /** How long the card is given to go quiet after a request before it is read between runs (default just over a second). */
  watchSettleMs?: number;
};

const createCardWatch = probe.createGpuWatch as (
  context: { run: CommandRunner; platform: string; arch?: string; gpuName?: string; sysfsRoot?: string; unifiedMemory?: boolean },
  options?: { settleMs?: number; gapMs?: number },
) => NonNullable<MeasureDeps['watch']>;

/**
 * Ollama on this computer only. Another computer's card cannot be read, so its
 * score would carry the wrong stamp, and a model there is not on this card.
 * The address is read as the app reads one (assertLocalhostUrl): its parsed
 * host must be localhost, 127.0.0.1 or ::1, however it was spelled.
 */
export function assertLocalOllama(baseUrl: string, flag = '--measure'): void {
  try {
    security.assertLocalhostUrl(baseUrl);
  } catch {
    throw new Error(`${flag} runs on this computer's Ollama only, and OLLAMA_HOST points to ${baseUrl}. RigMatch cannot read another computer's GPU, so its numbers would carry the wrong one.`);
  }
}

/**
 * Where progress goes and how it is drawn: stdout in a terminal, as part of the
 * show; stderr otherwise, so piped output and --json stay clean. In a terminal
 * a line is redrawn in place.
 */
export function liveOutput(env: Pick<MeasureEnv, 'out' | 'err'>, show: boolean) {
  const live = show ? env.out : env.err;
  const rewrite = Boolean(live.isTTY);
  const width = live.columns ?? 80;
  let lastLine = '';
  return {
    live,
    rewrite,
    say: (text: string) => live.write(`${text}\n`),
    progress: (text: string) => {
      if (text === lastLine) return;
      lastLine = text;
      if (rewrite) live.write(`\r${fitLine(text, width)}`);
      else live.write(`${text}\n`);
    },
    endProgress: (text: string) => {
      if (rewrite) live.write(`\r${fitLine(text, width)}\n`);
      else live.write(`${text}\n`);
      lastLine = '';
    },
    /** A progress line is on screen that has not been ended. */
    hasProgress: () => Boolean(lastLine),
  };
}

/**
 * One Ctrl+C can arrive twice. The terminal signals every program in the
 * foreground, so under `npx rigmatch-fit` node hears it from the terminal and
 * again from npx, which passes its own on. Counted as two presses, the second
 * left at once and the model stayed loaded, under "Stopping: unloading the
 * model..." (Apple M4, 3 runs in 4; run with node directly, 0 in 2). A press
 * this soon after the first is that same one.
 */
const REPEAT_INTERRUPT_MS = 1000;

/**
 * Ctrl+C: stop the run in flight; the runner unloads the model on its way out.
 * A second Ctrl+C, a second or more later, leaves at once. Call `off` when the
 * run is over.
 */
export function stopOnInterrupt(env: Pick<MeasureEnv, 'interrupt' | 'leave' | 'now'>, output: { live: Output; rewrite: boolean }) {
  const controller = new AbortController();
  const now = env.now ?? Date.now;
  let firstAt: number | null = null;
  const onInterrupt = () => {
    if (firstAt !== null) {
      if (now() - firstAt < REPEAT_INTERRUPT_MS) return;
      (env.leave ?? ((code: number) => process.exit(code)))(130);
      return;
    }
    firstAt = now();
    controller.abort();
    output.live.write(`${output.rewrite ? '\n' : ''}Stopping: unloading the model...\n`);
  };
  env.interrupt?.on('SIGINT', onInterrupt);
  return { signal: controller.signal, off: () => { env.interrupt?.off('SIGINT', onInterrupt); } };
}

/**
 * --measure: the speed test. Refuses while another program has a model loaded,
 * and never unloads it; unloads what it loaded; Ctrl+C stops it cleanly.
 * Resolves to the exit code, and throws for a refusal (main prints it).
 */
export async function runMeasureCommand({ model, json, markdown = false }: { model: string | undefined; json: boolean; markdown?: boolean }, env: MeasureEnv): Promise<number> {
  const { baseUrl, out, fetchJson } = env;
  assertLocalOllama(baseUrl);
  if (model !== undefined) {
    try { security.assertValidModelName(model); } catch { throw new Error(`"${model}" is not a model name Ollama uses, such as qwen3:8b.`); }
    // Before anything is asked of Ollama: a cloud model is refused whether or not it is installed.
    if (CLOUD_TAG.test(model)) throw new Error(cloudMessage(model));
  }
  const installed = await env.installedModels(baseUrl);
  if (installed === null) throw new Error(`Ollama did not answer at ${baseUrl}. --measure runs the models on it, so start Ollama and try again.`);
  const cloud = new Set(installed.filter(isCloudModel).map((entry) => entry.name));
  const names = installed.filter((entry) => !isCloudModel(entry)).map((entry) => entry.name);
  if (model !== undefined && cloud.has(model)) throw new Error(cloudMessage(model));

  const loaded = ((await fetchJson(`${baseUrl}/api/ps`, {}, 3000)) as { models?: Array<{ name?: string }> }).models ?? [];
  if (loaded.length) {
    const who = loaded.map((entry) => entry.name).filter(Boolean).join(', ');
    throw new Error(`Ollama has ${who} loaded by another program. It shares the GPU and would slow the test, so rigmatch-fit leaves it alone and does not start. Ollama lets an idle model go after about five minutes; close what is using it or wait, then run again.`);
  }

  const hardware = await env.detectHardware();
  const ranked = rankModels(catalogFor(hardware), hardware, { installed });
  const estimates = new Map(ranked.map((entry) => [entry.row.name, entry.grade.tokensPerSecond ?? null] as const));
  const show = Boolean(out.isTTY) && !json && !markdown;
  const columns = out.isTTY ? out.columns : undefined;
  const output = liveOutput(env, show);
  const { say, progress, endProgress } = output;
  const interrupt = stopOnInterrupt(env, output);
  // Only the post goes to stdout, so it can be piped to the clipboard; with nothing measured, stderr says why.
  const printMarkdown = (report: Parameters<typeof formatMarkdown>[0], why: string) => {
    const post = formatMarkdown(report, hardware);
    if (post) out.write(`${post}\n`);
    else say(why);
  };

  try {
    const driver = await env.driverVersion(hardware.gpu);
    const deps: MeasureDeps = {
      baseUrl,
      fetchJson,
      signal: interrupt.signal,
      readMachine: async () => ({
        gpu: hardware.gpu,
        vramGb: largestCardGb(hardware),
        isUnifiedMemory: hardware.unifiedMemory,
        driverVersion: driver,
        appVersion: `rigmatch-fit ${env.version}`,
      }),
      loadedHere: new Set<string>(),
      unloadSettleMs: env.unloadSettleMs ?? UNLOAD_SETTLE_MS,
      freeWaitMs: env.freeWaitMs ?? UNLOAD_SETTLE_MS,
      // Between the runs' requests, never in one: did another program come to use the card?
      watch: createCardWatch(
        { run: env.run, platform: env.platform, arch: hardware.arch, gpuName: hardware.gpu, sysfsRoot: env.sysfsRoot, unifiedMemory: hardware.unifiedMemory },
        { settleMs: env.watchSettleMs, gapMs: env.cardGapMs },
      ),
    };

    // Is something besides Ollama using the card? Said before the runs and read
    // again after them: a heavy program on the card for the whole run reads as a
    // slow PC. It warns and goes on, as the app does.
    const card: { before: CardNote | null; after: CardNote | null } = { before: null, after: null };
    const readCard = () => checkCard(env.run, {
      platform: env.platform, arch: hardware.arch, gpuName: hardware.gpu, sysfsRoot: env.sysfsRoot,
      unifiedMemory: hardware.unifiedMemory, samples: env.cardSamples, gapMs: env.cardGapMs,
    });

    // In a terminal the report follows the intro on screen; piped, the intro
    // went to stderr, so the report carries the title and the card itself.
    const header = show ? undefined : hardware;

    if (model !== undefined) {
      // "gemma3" is what Ollama lists as gemma3:latest.
      const name = names.includes(model) || model.includes(':') ? model : `${model}:latest`;
      if (CLOUD_TAG.test(name) || cloud.has(name)) throw new Error(cloudMessage(name));
      const target = { label: name, model: name };
      const entry = ranked.find((candidate) => candidate.row.name === name || candidate.row.aliases?.includes(name));
      const estimateTps = entry?.grade.tokensPerSecond ?? null;
      const grade = measureGrade(name, hardware, entry?.grade ?? null);
      // Not installed, or graded F here: nothing to time, so no intro and no
      // card read; the report says how to get it, or why it is not run.
      if (names.includes(name) && grade?.verdict !== 'wont-fit') {
        card.before = await readCard();
        say(formatModelIntro(name, hardware, { estimateTps, sizeGb: entry?.row.sizeGb ?? null }, { show, columns, before: card.before }));
      }
      const measured = await measureModel(name, {
        installed: names,
        hardware,
        estimateTps,
        grade,
        run: (request) => runRequest(deps, request, (phase) => progress(formatProgress(target, phase))),
      });
      if (measured.status === 'measured') card.after = await readCard();
      const report = { ...measured, card };
      if (output.hasProgress()) endProgress(formatModelDone(report));
      if (!json) say('');
      if (markdown) printMarkdown(report, formatModelReport(report, { columns, sharedMemory: hardware.unifiedMemory }));
      else out.write(`${json ? JSON.stringify(toModelJson(report, hardware, env.version), null, 2) : formatModelReport(report, { show, columns, header, sharedMemory: hardware.unifiedMemory })}\n`);
      return interrupt.signal.aborted ? 130 : report.status === 'measured' ? 0 : 1;
    }

    const plan = planTiers(hardware, names, estimates, cloud);
    if (plan.some((entry) => entry.kind === 'run')) card.before = await readCard();
    say(formatIntro(hardware, plan, { show, columns, before: card.before }));
    if (!plan.some((entry) => entry.kind === 'run')) {
      const report = await measureTiers(plan, async () => ({ status: 'stopped' }));
      if (markdown) printMarkdown(report, formatReport(report, { columns, sharedMemory: hardware.unifiedMemory }));
      else out.write(`${json ? JSON.stringify(toMeasureJson(report, hardware, env.version), null, 2) : show ? '' : formatReport(report, { columns, header, sharedMemory: hardware.unifiedMemory })}\n`);
      return 1;
    }
    if (!show) say('');
    const measured = await measureTiers(plan, (request, tier) => runRequest(deps, request, (phase) => progress(formatProgress(tier, phase))), {
      onTierStart: (tier) => progress(formatProgress(tier, { phase: 'checking' })),
      onTierEnd: (line) => endProgress(formatTierDone(line)),
      sharedMemory: hardware.unifiedMemory,
    });
    if (measured.lines.some((line) => line.status === 'measured')) card.after = await readCard();
    const report = { ...measured, card };
    if (!json) say('');
    if (markdown) printMarkdown(report, formatReport(report, { columns, sharedMemory: hardware.unifiedMemory }));
    else out.write(`${json ? JSON.stringify(toMeasureJson(report, hardware, env.version), null, 2) : formatReport(report, { show, columns, header, sharedMemory: hardware.unifiedMemory })}\n`);
    if (report.stopped || interrupt.signal.aborted) return 130;
    // Nothing measured is a failure, as it is for one model: every tier "did not fit" or "not installed" printed "No RigScore" and exited 0.
    return report.busy || report.lines.some((line) => line.status === 'failed') || !report.lines.some((line) => line.status === 'measured') ? 1 : 0;
  } finally {
    interrupt.off();
  }
}
