// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fakeOllama } from './support/fakeOllama.mjs';

const require = createRequire(import.meta.url);
const { draftSetting, draftingFromShow } = require('../electron/draftDecoding.cjs');
const { DRAFT_OPTIONS, DRAFT_PROMPTS, normalizeDraftRequest, runDraftCheck } = require('../electron/draftCheckRunner.cjs');
const { unloadOllamaModel } = require('../electron/rigScoreRunner.cjs');
const { fetchJson } = await import('../cli/ollamaHttp.ts');
const {
  addDraftResult, assembleDraftResult, draftRequest, draftsNow, parseDraftResults, speedupText, tpsText,
} = await import('../src/lib/draftCheck.ts');
const { createRigSession, rigScoreBusy } = await import('../src/lib/rigScoreSession.ts');

const MODEL = 'gemma4:e4b';
const machine = { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, appVersion: '0.12.0' };
// The locale is this machine's own, so a decimal may be written either way.
const decimal = (whole, tenth) => new RegExp(`${whole}[.,]${tenth}×`);

// ---- What /api/show says ----------------------------------------------------------------

const withDraftModel = () => ({ modelfile: 'FROM /models/blobs/sha256-aaa\nDRAFT /models/blobs/sha256-bbb\nTEMPLATE "{{ .Prompt }}"\n' });
const builtInOff = () => ({ model_info: { 'general.architecture': 'glm4moe', 'glm4moe.nextn_predict_layers': 1 } });
const plain = () => ({ model_info: { 'general.architecture': 'llama' } });

test('what /api/show says decides whether and how a model drafts', () => {
  assert.equal(draftingFromShow(withDraftModel()), 'separate', 'a DRAFT line: a draft model ships with it, on by default');
  assert.equal(draftingFromShow({ ...withDraftModel(), parameters: 'draft_num_predict 0' }), 'off', 'its Modelfile turned it off');
  assert.equal(draftingFromShow({ ...builtInOff(), parameters: 'temperature 1\ndraft_num_predict 3' }), 'built-in', 'switched on by its Modelfile');
  assert.equal(draftingFromShow(builtInOff()), 'off', 'built-in draft layers, left off by Ollama');
  assert.equal(draftingFromShow({ model_info: { 'general.architecture': 'qwen35moe' } }), 'off', 'old Qwen 3.5 builds hide theirs in the tensor list');
  assert.equal(draftingFromShow({ model_info: { 'glm4moe.nextn_predict_layers': 0 } }), undefined);
  assert.equal(draftingFromShow(plain()), undefined);
  assert.equal(draftingFromShow(null), undefined);
  assert.equal(draftingFromShow({ modelfile: '# DRAFT is a word in a comment\nFROM x' }), undefined, 'only a DRAFT line at the start counts');

  assert.equal(draftSetting('stop "<|im_end|>"\ndraft_num_predict 6\nnum_ctx 8192'), 6);
  assert.equal(draftSetting('num_ctx 8192'), null);
  assert.equal(draftSetting(undefined), null);

  assert.equal(draftsNow('separate'), true);
  assert.equal(draftsNow('built-in'), true);
  assert.equal(draftsNow('off'), false, 'a speed measured with it off is the model\'s own');
  assert.equal(draftsNow(undefined), false);
});

// ---- A stand-in model that drafts -------------------------------------------------------

/**
 * Writes 180 tokens at [on, off] tok/s for code and for chat: the drafted
 * speed when the request leaves drafting on, the plain one at
 * draft_num_predict 0. With `differ`, the answer with drafting off has other words.
 */
const drafter = ({ code = [90, 45], chat = [52, 40], differ = false } = {}) => (body) => {
  const isCode = body.messages[0].content.includes('Python');
  const drafting = body.options.draft_num_predict !== 0;
  const tps = (isCode ? code : chat)[drafting ? 0 : 1];
  const content = differ && !drafting ? 'Other words.' : isCode ? 'def adults(people): ...' : 'I am so sorry it went badly.';
  return { message: { role: 'assistant', content }, eval_count: 180, eval_duration: (180 / tps) * 1e9, done: true };
};

async function run({ fake, signal, progress = [] } = {}) {
  return runDraftCheck({
    request: draftRequest(MODEL, 'draft-1'),
    baseUrl: fake.url,
    fetchJson,
    readMachine: async () => machine,
    unloadModel: (baseUrl, model) => unloadOllamaModel({ fetchJson, baseUrl, model, settleMs: 1000, pollMs: 20 }),
    signal,
    onProgress: (update) => progress.push(update),
  });
}

const measured = (reply) => {
  const outcome = assembleDraftResult(MODEL, reply, '2026-12-23T10:00:00.000Z');
  assert.equal(outcome.kind, 'measured');
  return outcome.result;
};

test('a model shipped with a draft model: the same answers on and off, and how much faster each is', async () => {
  const fake = await fakeOllama({ installed: [MODEL], onChat: drafter(), showExtra: withDraftModel });
  try {
    const progress = [];
    const reply = await run({ fake, progress });
    assert.equal(reply.status, 'done');
    assert.equal(reply.drafting, 'separate');

    const chats = fake.chats();
    assert.equal(chats.length, 4, 'code and chat, with drafting on, then off');
    assert.deepEqual(chats.map((body) => body.options.draft_num_predict), [undefined, undefined, 0, 0], 'on as Ollama runs it, then off');
    assert.ok(chats.every((body) => body.options.temperature === 0 && body.options.seed === 7 && body.stream === false));
    assert.deepEqual(chats.map((body) => body.messages[0].content), [...DRAFT_PROMPTS, ...DRAFT_PROMPTS].map((prompt) => prompt.text));
    assert.deepEqual(fake.unloads(), [MODEL], 'unloaded what it loaded');
    assert.deepEqual(progress.map((update) => update.phase), ['checking', 'answer', 'answer', 'answer', 'answer', 'unloading']);
    assert.deepEqual(progress.filter((update) => update.phase === 'answer').map((update) => [update.drafting, update.prompt, update.index, update.of]),
      [['on', 'code', 1, 4], ['on', 'chat', 2, 4], ['off', 'code', 3, 4], ['off', 'chat', 4, 4]]);

    const result = measured(reply);
    // 90 ÷ 45 and 52 ÷ 40, worked by hand.
    assert.deepEqual(result.prompts.map((prompt) => [prompt.id, Math.round(prompt.on), Math.round(prompt.off), prompt.speedup, prompt.same]),
      [['code', 90, 45, 2, true], ['chat', 52, 40, 1.3, true]]);
    assert.match(result.summary, /^With draft decoding, gemma4:e4b writes /);
    assert.match(result.summary, new RegExp(`${decimal(2, 0).source} as fast at code and ${decimal(1, 3).source} as fast at chat on this PC\\.$`));
    assert.doesNotMatch(result.summary, /leaves it off/);
    assert.equal(result.stamp.gpu, machine.gpu);
    assert.equal(result.stamp.ollamaVersion, '0.35.1');
  } finally {
    await fake.close();
  }
});

test('a built-in draft Ollama leaves off is switched on for the check, and the result says how to keep it on', async () => {
  const fake = await fakeOllama({ installed: [MODEL], onChat: drafter({ code: [70, 40], chat: [41, 40] }), showExtra: builtInOff });
  try {
    const reply = await run({ fake });
    assert.equal(reply.drafting, 'off');
    assert.deepEqual(fake.chats().map((body) => body.options.draft_num_predict), [4, 4, 0, 0], 'four words ahead, as Ollama does by default');
    const result = measured(reply);
    assert.match(result.summary, new RegExp(`${decimal(1, 8).source} as fast at code and about as fast at chat`), '70 ÷ 40 = 1.75; 41 ÷ 40 is within 5%');
    assert.match(result.summary, /Ollama leaves it off for this model\. To have it on, set draft_num_predict to 4 in the model's options or its Modelfile\.$/);
  } finally {
    await fake.close();
  }

  const useless = await fakeOllama({ installed: [MODEL], onChat: drafter({ code: [40, 50], chat: [40, 40] }), showExtra: builtInOff });
  try {
    const result = measured(await run({ fake: useless }));
    assert.match(result.summary, new RegExp(`slower \\(${decimal(0, 8).source}\\) at code and about as fast at chat`));
    assert.match(result.summary, /Ollama leaves it off for this model, which is as well here\.$/, 'no advice to turn on what does not help');
  } finally {
    await useless.close();
  }
});

test('answers that differ between the two runs are recorded; a model with nothing to draft is not loaded', async () => {
  const fake = await fakeOllama({ installed: [MODEL], onChat: drafter({ differ: true }), showExtra: withDraftModel });
  try {
    const result = measured(await run({ fake }));
    assert.deepEqual(result.prompts.map((prompt) => prompt.same), [false, false]);
  } finally {
    await fake.close();
  }

  const none = await fakeOllama({ installed: [MODEL], onChat: drafter(), showExtra: plain });
  try {
    assert.deepEqual(await run({ fake: none }), { status: 'no-draft' });
    assert.equal(none.chats().length, 0);
    assert.deepEqual(none.unloads(), []);
  } finally {
    await none.close();
  }
});

test('another model loaded means it does not start; not installed, out of memory, an error and Stop end it cleanly', async () => {
  const busy = await fakeOllama({ installed: [MODEL, 'qwen3.5:9b'], loaded: ['qwen3.5:9b'], onChat: drafter(), showExtra: withDraftModel });
  try {
    assert.deepEqual(await run({ fake: busy }), { status: 'busy', loadedModels: ['qwen3.5:9b'] });
    assert.equal(busy.chats().length, 0);
  } finally {
    await busy.close();
  }

  const missing = await fakeOllama({ installed: ['gemma3:4b'] });
  try {
    assert.deepEqual(await run({ fake: missing }), { status: 'not-installed' });
  } finally {
    await missing.close();
  }

  const big = await fakeOllama({ installed: [MODEL], onChat: () => { throw new Error('model requires more system memory (19.2 GiB) than is available (14.0 GiB)'); }, showExtra: withDraftModel });
  try {
    assert.equal((await run({ fake: big })).status, 'too-big');
    assert.deepEqual(big.unloads(), [MODEL]);
  } finally {
    await big.close();
  }

  const broken = await fakeOllama({ installed: [MODEL], onChat: () => { throw new Error('llama runner process has terminated'); }, showExtra: withDraftModel });
  try {
    const reply = await run({ fake: broken });
    assert.equal(reply.status, 'failed');
    assert.match(reply.error, /llama runner process has terminated/);
    assert.deepEqual(broken.unloads(), [MODEL]);
  } finally {
    await broken.close();
  }

  const stopping = await fakeOllama({ installed: [MODEL], onChat: drafter(), showExtra: withDraftModel });
  try {
    const controller = new AbortController();
    const progress = { push: (update) => { if (update.phase === 'answer' && update.index === 2) controller.abort(); } };
    assert.deepEqual(await run({ fake: stopping, signal: controller.signal, progress }), { status: 'stopped' });
    assert.equal(stopping.chats().length, 1, 'stopped before the second answer');
    assert.deepEqual(stopping.unloads(), [MODEL]);
  } finally {
    await stopping.close();
  }

  assert.throws(() => normalizeDraftRequest({ model: 'gemma4:e4b; rm -rf /' }));
  assert.equal(DRAFT_OPTIONS.num_predict, 256);
});

test('the figures and messages read right', () => {
  assert.match(speedupText(2), decimal(2, 0));
  assert.equal(speedupText(1.04), 'about as fast');
  assert.equal(speedupText(0.96), 'about as fast');
  assert.match(speedupText(0.5), /^slower \(0[.,]5×\)$/);
  assert.equal(speedupText(null), 'not measured');
  assert.equal(tpsText(45.2), '45 tok/s');
  assert.equal(tpsText(8.24), '8.2 tok/s');
  assert.equal(tpsText(null), '--');

  const messages = [
    [{ status: 'no-draft' }, /has no draft model and no built-in draft/],
    [{ status: 'busy', loadedModels: ['qwen3.5:9b'] }, /qwen3\.5:9b loaded by another program/],
    [{ status: 'shared', loadedModels: ['gemma3:4b'] }, /Another program loaded gemma3:4b during the check/],
    [{ status: 'stopped' }, /^Stopped\. Nothing was saved/],
    [{ status: 'failed', error: 'boom' }, /did not finish: boom/],
  ];
  for (const [reply, pattern] of messages) {
    const outcome = assembleDraftResult(MODEL, reply, '2026-12-23T10:00:00.000Z');
    assert.equal(outcome.kind, reply.status);
    assert.match(outcome.message, pattern);
  }

  const timeless = assembleDraftResult(MODEL, { status: 'done', drafting: 'separate', runs: { on: [], off: [] }, machine }, '2026-12-23T10:00:00.000Z');
  assert.match(timeless.result.summary, /could not time gemma4:e4b both ways/);
});

test('one saved result per model, newest first; a bad entry is dropped, not the list', () => {
  const result = (model, completedAt) => ({
    id: `draft-${completedAt}-${model}`, completedAt, model, drafting: 'separate',
    prompts: [{ id: 'code', on: 90, off: 45, speedup: 2, same: true }], summary: 'x', stamp: { model, appVersion: '0.12.0' },
  });
  const older = result(MODEL, '2026-12-20T10:00:00.000Z');
  const newer = result(MODEL, '2026-12-23T10:00:00.000Z');
  const other = result('qwen3.5:9b', '2026-12-22T10:00:00.000Z');
  assert.deepEqual(parseDraftResults([older, { id: 'broken' }, newer, other]).map((entry) => entry.completedAt), [newer.completedAt, other.completedAt]);
  assert.deepEqual(parseDraftResults([{ ...newer, drafting: 'maybe' }]), []);
  assert.deepEqual(parseDraftResults('nonsense'), []);
  assert.deepEqual(addDraftResult([older, other], newer).map((entry) => entry.id), [newer.id, other.id]);
});

function bridge(answer) {
  const asked = [];
  const canceled = [];
  let progress = null;
  return {
    asked,
    canceled,
    emit: (update) => progress?.(update),
    runDraftCheck: async (request) => { asked.push(request); return typeof answer === 'function' ? answer(request) : answer; },
    cancelRigScore: async (progressId) => { canceled.push(progressId); },
    onDraftProgress: (callback) => { progress = callback; return () => { progress = null; }; },
    runCodingCheck: async () => ({ status: 'stopped' }),
    runPalCheck: async () => ({ status: 'stopped' }),
    runRigScore: async () => ({ status: 'stopped' }),
    runEndurance: async () => ({ status: 'stopped' }),
  };
}

const empty = { loadHistory: () => [], saveHistory: () => true, loadEndurance: () => [], saveEndurance: () => true, loadPal: () => [], savePal: () => true, loadCoding: () => [], saveCoding: () => true };

test('a draft check holds the card while it runs, keeps one result per model, and says why when it has none', async () => {
  const fakeReply = await (async () => {
    const fake = await fakeOllama({ installed: [MODEL], onChat: drafter(), showExtra: withDraftModel });
    try { return await run({ fake }); } finally { await fake.close(); }
  })();
  let release;
  const fake = bridge(() => new Promise((resolve) => { release = () => resolve(fakeReply); }));
  const writes = [];
  let disk = [];
  const made = createRigSession(fake, {
    ...empty,
    loadDraft: () => disk,
    saveDraft: (results) => { writes.push(results); return true; },
    now: () => '2026-12-23T10:00:00.000Z',
  });
  const pending = made.checkDraft(MODEL);
  await new Promise((resolve) => setImmediate(resolve));
  const running = made.getState();
  assert.equal(running.draft.model, MODEL);
  assert.ok(rigScoreBusy(running));
  await made.checkCoding('qwen3:8b');
  await made.checkDraft('qwen3.5:9b');
  assert.equal(fake.asked.length, 1, 'nothing started beside it');
  fake.emit({ id: running.draft.progressId, phase: 'answer', index: 3, of: 4 });
  assert.equal(made.getState().draftProgress.index, 3);
  made.stop();
  assert.deepEqual(fake.canceled, [running.draft.progressId], 'Stop names the draft check');
  release();
  await pending;
  const state = made.getState();
  assert.equal(state.draft, null);
  assert.equal(state.draftResults[0].prompts[0].speedup, 2);
  assert.deepEqual(fake.asked[0], draftRequest(MODEL, running.draft.progressId));
  assert.equal(writes.length, 1);

  // Clear Data wiped the disk: reading it again drops what the session held.
  made.reloadSaved();
  assert.deepEqual(made.getState().draftResults, []);

  const failing = createRigSession(bridge({ status: 'no-draft' }), { ...empty, loadDraft: () => [], saveDraft: () => { throw new Error('should not save'); } });
  await failing.checkDraft(MODEL);
  assert.match(failing.getState().draftMessages[MODEL], /nothing to compare/);
  disk = [];
});

test('the desktop app wires the check and the label: main, preload, the Models list and My PC', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../src/components/RigScorePanel.tsx', import.meta.url), 'utf8');
  const card = readFileSync(new URL('../src/components/SelectedContestantCard.tsx', import.meta.url), 'utf8');
  assert.match(main, /handleLogged\('draft:run', 'rigscore', \(event, request\) => runDraftDecodingCheck\(request, event\.sender\)\)/);
  const start = main.indexOf('async function runDraftDecodingCheck(');
  const body = main.slice(start, main.indexOf('\n}\n', start));
  assert.match(body, /if \(benchmarkRunning\)/);
  assert.match(body, /if \(activeRigScore\)/);
  assert.match(body, /activeRigScore = null;/);
  assert.match(body, /sender\.send\('draft:progress'/);
  const attach = main.slice(main.indexOf('async function attachModelCapabilities('), main.indexOf('async function getOllamaStatus('));
  assert.match(attach, /const drafting = draftingFromShow\(shown\);/, 'each installed model says whether it drafts');
  assert.match(attach, /\.\.\.\(drafting \? \{ drafting \} : \{\}\)/);
  assert.match(preload, /runDraftCheck: \(request\) => ipcRenderer\.invoke\('draft:run', request\)/);
  assert.match(preload, /ipcRenderer\.on\('draft:progress', listener\)/);
  assert.match(panel, /<DraftDecodingCheck models=\{ollama\.models\}/);
  assert.match(card, /draftsNow\(row\?\.installedModel\?\.drafting\) && <small className="contestant-drafted">with draft decoding<\/small>/);
});
