// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  ENDURANCE_STAGES, enduranceVerdict, assembleEnduranceResult, describeBaseline, contextIsShort, refreshEnduranceResult, writesTooSlow, spillsTooMuch,
} = await import('../src/lib/contextEndurance.ts');
const { parseEnduranceResults } = await import('../src/lib/enduranceHistory.ts');
const { assembleTierResult, assembleModelResult, describeDisturbance, tierAvailability } = await import('../src/lib/rigScoreRun.ts');
const { RIG_TIERS } = await import('../src/lib/rigScore.ts');
const { assessGpuContention, describeGpuContention, describeUnreadable, judgeMidRun } = require('../electron/gpuContention.cjs');
const { sampleGpuLoad } = require('../electron/gpuProbe.cjs');

/**
 * The 0.11.3 bug scan (2026-11-28), findings 4 to 7: Mac wording that was still
 * PC wording, context checks saved by 0.11.2 that kept an old verdict, a
 * verdict that contradicted its own numbers, and Stop being ignored on a Mac.
 */

const GRAPHICS = /graphics card|graphics memory/i;
const stage = (at, writingTps, extra = {}) => ({
  ...ENDURANCE_STAGES[at], status: 'ok', promptTokens: ENDURANCE_STAGES[at].targetTokens, writingTps, readingTps: 400, loadSeconds: 0,
  gpuShare: 1, contextReported: ENDURANCE_STAGES[at].numCtx, contextShort: false, passkeyKept: true, sizeOk: true, feels: 'Fast', ...extra,
});
const at16k = (share, options) => enduranceVerdict([stage(0, 40), stage(1, 40 * 0.8), stage(2, 40 * share)], options);

test('on shared memory the busy, shared and freed messages say GPU, and a PC is unchanged', () => {
  const replies = [
    { status: 'busy', loadedModels: ['qwen3:8b'] },
    { status: 'shared', loadedModels: ['qwen3:8b'] },
    { status: 'freed', loadedModels: [] },
  ];
  for (const reply of replies) {
    const mac = assembleEnduranceResult('llama3.2:3b', reply, null, 'now', true);
    assert.doesNotMatch(mac.message, GRAPHICS, reply.status);
    assert.match(mac.message, /GPU/, reply.status);
    assert.match(assembleEnduranceResult('llama3.2:3b', reply, null, 'now').message, /graphics card/, `${reply.status}: a PC`);
  }
  for (const reply of replies.slice(0, 2)) {
    assert.doesNotMatch(assembleTierResult(RIG_TIERS[0], reply, 'now', true).message, GRAPHICS, `speed test ${reply.status}`);
    assert.match(assembleTierResult(RIG_TIERS[0], reply, 'now').message, /graphics card/, `speed test ${reply.status}: a PC`);
    assert.doesNotMatch(assembleModelResult('llama3.2:3b', reply, true).message, GRAPHICS, `model ${reply.status}`);
  }
  const tooBig = assembleTierResult(RIG_TIERS[3], { status: 'too-big', machine: { vramGb: 16, isUnifiedMemory: true, appVersion: '1' } }, 'now');
  assert.match(tooBig.message, /needs 26 GB of shared memory, and this computer has 16 GB/, 'the machine in the reply is enough');
  assert.match(assembleTierResult(RIG_TIERS[3], { status: 'too-big', machine: { vramGb: 12, appVersion: '1' } }, 'now').message, /needs 24 GB of graphics memory/, 'a PC');
});

test('a disturbed run, the baseline and the contention note say GPU on shared memory', () => {
  assert.doesNotMatch(describeDisturbance(['OBS started'], true), GRAPHICS);
  assert.match(describeDisturbance(['OBS started'], true), /^Something else used the GPU while this ran \(OBS started\), so the numbers are lower than this computer can do\./);
  assert.match(describeDisturbance(['OBS started']), /^Something else used the graphics card while this ran \(OBS started\), so the numbers are lower than this PC can do\./);

  const baseline = { level: 'clear', vramUsedPercent: 14, utilizationPercent: 29, message: '' };
  assert.equal(describeBaseline(baseline, true), 'Before the check the GPU had 14% of its memory in use and 29% busy. The point where a model slows down moves with what else is using the GPU.');
  assert.match(describeBaseline(baseline), /^Before the check the graphics card had/);

  const busy = { level: 'busy', vramUsedPercent: 49, utilizationPercent: 62, message: '' };
  const frames = [stage(0, 40), stage(1, 38), stage(2, 36)];
  const done = { status: 'done', stages: frames.map(({ id, numCtx, targetTokens, ...rest }) => ({ id, numCtx, targetTokens, ...rest })), tokensPerLine: 9, numPredict: 128, machine: { gpu: 'Apple M4', vramGb: 16, isUnifiedMemory: true, appVersion: '1' } };
  const made = assembleEnduranceResult('m', done, busy, 'now').result;
  assert.doesNotMatch(JSON.stringify(made.verdict), GRAPHICS);
  assert.equal(made.stamp.sharedMemory, true, 'the result says which kind of computer it came from');
  assert.equal(assembleEnduranceResult('m', { ...done, machine: { ...done.machine, isUnifiedMemory: false } }, busy, 'now').result.stamp.sharedMemory, undefined, 'and a PC says nothing');
});

test('the main process words its contention readings for shared memory', () => {
  const mac = assessGpuContention({ utilizationPercent: 71 }, [], { unifiedMemory: true });
  assert.deepEqual([mac.level, mac.reasons, mac.shared], ['heavy', ['the GPU is already 71% busy'], true]);
  assert.match(describeGpuContention(mac), /^Before starting: the GPU is already 71% busy\./);
  assert.deepEqual(assessGpuContention({ utilizationPercent: 45 }, [], { unifiedMemory: true }).reasons, ['the GPU is 45% busy']);
  assert.equal(describeGpuContention({ level: 'busy', reasons: [], apps: ['Steam'], shared: true }), 'Before starting: the GPU looks busy. Steam is running. Scores may come out a little lower than this computer can really do. Closing other graphics-heavy programs gives the most accurate result.');
  const pc = assessGpuContention({ utilizationPercent: 71 }, []);
  assert.deepEqual([pc.reasons, 'shared' in pc], [['the graphics card is already 71% busy'], false]);

  const unknown = assessGpuContention(null, [], { unifiedMemory: true, reason: describeUnreadable({ platform: 'darwin', arch: 'arm64' }) });
  assert.match(describeGpuContention(unknown), /^RigMatch could not check whether other programs are using the GPU\. macOS did not report the GPU's load\./);
  assert.match(describeUnreadable({ platform: 'darwin', arch: 'x64' }), /^RigMatch cannot read a Mac's GPU load unless it is Apple Silicon\.$/);
  assert.match(describeGpuContention(assessGpuContention(null, [])), /using your graphics card/, 'a PC');

  const midRun = judgeMidRun({ baseline: { utilizationPercent: 0 }, current: { utilizationPercent: 80 }, unifiedMemory: true });
  assert.deepEqual(midRun.reasons, ['the GPU was 80% busy between the runs']);
  assert.deepEqual(judgeMidRun({ baseline: { utilizationPercent: 0 }, current: { utilizationPercent: 80 } }).reasons, ['the graphics card was 80% busy between the runs']);
});

/** A 0.11.2 result for a Mac, as it was saved: the false 2K note, "graphics card", an old verdict. */
const saved011 = () => {
  const stages = [stage(0, 41), stage(1, 38, { contextReported: 2048, contextShort: true, promptTokens: 6221 }), stage(2, 33, { contextReported: 2048, contextShort: true, promptTokens: 14667 })];
  return {
    id: 'llama3.2:3b-2026-11-18', completedAt: '2026-11-18T10:00:00.000Z', model: 'llama3.2:3b', stages,
    verdict: {
      kind: 'slows', problemStage: 'page', heldTo: 2048, headline: 'Slows down past 2K', detail: 'At 8K it writes at 38 tok/s.',
      notes: ['At 8K, Ollama gave the model a context of 2K. Ollama splits the context between slots when OLLAMA_NUM_PARALLEL is above 1, so a long prompt is cut.'],
    },
    stamp: { model: 'llama3.2:3b', gpu: 'Apple M4', appVersion: '0.11.2', numPredict: 128, tokensPerLine: 9 },
    baseline: { level: 'busy', vramUsedPercent: 20, utilizationPercent: 70, message: 'busy' },
  };
};

test('a context check saved by an older version is read again with today\'s rules', () => {
  const [result] = parseEnduranceResults([saved011()]);
  assert.deepEqual(result.stages.map((entry) => entry.contextShort), [false, false, false], 'a prompt that went in whole is not a cut one');
  assert.equal(result.verdict.kind, 'holds');
  assert.equal(result.verdict.headline, 'Holds up to 16K on this computer');
  assert.doesNotMatch(JSON.stringify(result.verdict), /2K, Ollama splits|context of 2K|graphics card|your card/);
  assert.match(result.verdict.notes.join(' '), /The GPU was busy before the check started/, 'the busy note is kept, in a Mac\'s words');
  assert.equal(result.stamp.sharedMemory, true, 'an Apple chip is named in the result');

  const pc = { ...saved011(), stamp: { ...saved011().stamp, gpu: 'NVIDIA GeForce RTX 4070' } };
  const [kept] = parseEnduranceResults([pc]);
  assert.match(kept.verdict.headline, /on your card$/);
  assert.equal('sharedMemory' in kept.stamp, false);
  assert.deepEqual(refreshEnduranceResult(kept), kept, 'reading a result again changes nothing the second time');
  assert.equal(contextIsShort({ contextReported: 2048, numCtx: 8192, promptTokens: 2000, sizeOk: false }), true, 'a prompt Ollama really cut is still said');
  assert.equal(contextIsShort({ numCtx: 8192, promptTokens: 6000, sizeOk: true }), false);
});

test('the verdict compares what the screen prints, so it cannot contradict its own numbers', () => {
  // 49.6% kept is printed as 50%, under a footnote that says "under 50%".
  assert.deepEqual([writesTooSlow(0.496), writesTooSlow(0.494), writesTooSlow(0.5)], [false, true, false]);
  assert.deepEqual([spillsTooMuch(0.916), spillsTooMuch(0.914), spillsTooMuch(1)], [false, true, false]);
  const edge = at16k(0.4996);
  assert.equal(edge.kind, 'holds', '49.96% is shown as 50%');
  assert.equal(edge.headline, 'Holds up to 16K on your card, writing a little slower');
  assert.equal(at16k(0.494).kind, 'slows');
  // 59.6% is shown as 60%, which is not "a little slower" (under 60%).
  assert.equal(at16k(0.596).headline, 'Holds up to 16K on your card');
});

test('"a little slower" names the size that is slower, not only the last one', () => {
  const verdict = enduranceVerdict([stage(0, 40), stage(1, 40 * 0.58), stage(2, 40 * 0.75)]);
  assert.equal(verdict.headline, 'Holds up to 16K on your card, writing a little slower');
  assert.match(verdict.detail, /^At 8K it writes at 23 tok\/s, 58% of its 2K speed\./);
  const fine = enduranceVerdict([stage(0, 40), stage(1, 40 * 0.9), stage(2, 40 * 0.75)]);
  assert.match(fine.detail, /^At 16K it writes at 30 tok\/s, 75% of its 2K speed\./, 'no slower size: the last one is named');
});

test('a size with no writing speed is left out, not counted as held', () => {
  const verdict = enduranceVerdict([stage(0, 40), stage(1, 38), stage(2, null)]);
  assert.equal(verdict.kind, 'holds');
  assert.equal(verdict.heldTo, 8192);
  assert.equal(verdict.headline, 'Holds up to 8K on your card, 16K not checked');
  assert.match(verdict.notes.join(' '), /Whole project \(16K\) is left out: Ollama reported no writing speed/);
  // A problem with that size still counts: no speed does not hide a lost passkey.
  assert.equal(enduranceVerdict([stage(0, 40), stage(1, 38), stage(2, null, { passkeyKept: false })]).kind, 'loses');
});

test('Stop ends a Mac\'s run of readings at the next one', async () => {
  const controller = new AbortController();
  let readings = 0;
  const run = async (command) => {
    if (command !== 'ioreg') return { output: '', error: 'spawn ENOENT' };
    readings += 1;
    if (readings === 2) controller.abort();
    return { output: '"PerformanceStatistics" = {"Device Utilization %"=12,"In use system memory"=763723776,"Alloc system memory"=2629632000}', error: null };
  };
  const load = await sampleGpuLoad({ run, platform: 'darwin', arch: 'arm64', gpuName: 'Apple M4' }, { samples: 5, gapMs: 0, signal: controller.signal });
  assert.equal(readings, 2, 'two readings, not five');
  assert.ok(load.reading, 'what was read is still a reading');
  readings = 0;
  await sampleGpuLoad({ run, platform: 'darwin', arch: 'arm64', gpuName: 'Apple M4' }, { samples: 5, gapMs: 0 });
  assert.equal(readings, 5, 'without a signal all five are read');
  assert.deepEqual(tierAvailability(RIG_TIERS[0], { vramGb: 16, isUnifiedMemory: true }, []).kind, 'needs-download');
});
