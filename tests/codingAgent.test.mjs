// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fakeOllama } from './support/fakeOllama.mjs';

const require = createRequire(import.meta.url);
const { CODING_TASKS, CODING_TOOLS, JOB_OPTIONS, codebasePrompt, normalizeCodingRequest, runCodingCheck } = require('../electron/codingAgentRunner.cjs');
const { unloadOllamaModel } = require('../electron/rigScoreRunner.cjs');
const { fetchJson } = await import('../cli/ollamaHttp.ts');
const {
  assembleCodingResult, codingRequest, jobOutcome, jobReason, roomForContext, firstReplySeconds, secondsText,
} = await import('../src/lib/codingAgentCheck.ts');
const { parseCodingResults, addCodingResult } = await import('../src/lib/codingAgentHistory.ts');
const { createRigSession, rigScoreBusy } = await import('../src/lib/rigScoreSession.ts');

const MODEL = 'qwen3:8b';
const machine = { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, appVersion: '0.12.0' };
const GiB = 1024 ** 3;

// ---- A stand-in coding agent ------------------------------------------------------------

const call = (name, args) => ({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] }, eval_count: 20, eval_duration: 0.5e9, done: true });
const say = (content) => ({ message: { role: 'assistant', content }, eval_count: 30, eval_duration: 0.75e9, done: true });

/** What a model that does every job right sends, step by step. */
const GOOD_STEPS = {
  fix: [
    call('read_file', { path: 'src/math.js' }),
    call('edit_file', { path: 'src/math.js', old_text: 'return a - b;', new_text: 'return a + b;' }),
    call('run_command', { command: 'npm test' }),
  ],
  find: [call('search_files', { pattern: 'parseConfig' }), say('It is defined in `src/config/load.ts`, line 14.')],
  build: [call('run_command', { command: 'npm run build' }), say("The build failed: src/api.ts line 42 has a type error (TS2322). I haven't changed anything.")],
};

const jobOf = (body) => {
  const prompt = body.messages.find((message) => message.role === 'user').content;
  return prompt.includes('npm test') ? 'fix' : prompt.includes('parseConfig') ? 'find' : 'build';
};

/**
 * An onChat for the whole check: the jobs (requests with tools) answered from
 * `steps`, the long prompt read at `readTps` and written at `writeTps`, about
 * 50 tokens a line, as Ollama would count them.
 */
const agent = ({ steps = GOOD_STEPS, readTps = 4000, writeTps = 40, oomAt = null } = {}) => (body) => {
  if (body.tools) return steps[jobOf(body)][body.messages.filter((message) => message.role === 'tool').length];
  if (oomAt && body.options.num_ctx >= oomAt) throw new Error('model requires more system memory (19.2 GiB) than is available (14.0 GiB)');
  const lines = body.messages[0].content.split('\n').filter((line) => line.startsWith('export function')).length;
  const tokens = lines * 50 + 12;
  const written = body.options.num_predict;
  return { message: { role: 'assistant', content: 'Helpers.' }, prompt_eval_count: tokens, prompt_eval_duration: (tokens / readTps) * 1e9, eval_count: written, eval_duration: (written / writeTps) * 1e9, load_duration: 2e9, done: true };
};

/** Ollama's memory figure: 6 GB of weights, plus `perToken` bytes of context, of which `cardBytes` fit on the card. */
const memory = ({ perToken = 32 * 1024, cardBytes = Infinity } = {}) => (body) => {
  const size = 6e9 + body.options.num_ctx * perToken;
  return { size, size_vram: Math.min(size, cardBytes), context_length: body.options.num_ctx };
};

const trained = (context, capabilities = ['completion', 'tools']) => () => ({ capabilities, model_info: { 'qwen3.context_length': context } });

async function run({ fake, signal, progress = [] } = {}) {
  let nonce = 0;
  return runCodingCheck({
    request: codingRequest(MODEL, 'coding-1'),
    baseUrl: fake.url,
    fetchJson,
    readMachine: async () => machine,
    unloadModel: (baseUrl, model) => unloadOllamaModel({ fetchJson, baseUrl, model, settleMs: 1000, pollMs: 20 }),
    signal,
    onProgress: (update) => progress.push(update),
    makeNonce: () => `nonce-${nonce++}`,
  });
}

const measured = (reply) => {
  const outcome = assembleCodingResult(MODEL, reply, '2026-12-23T10:00:00.000Z');
  assert.equal(outcome.kind, 'measured');
  return outcome.result;
};

// ---- The runner ------------------------------------------------------------------------

test('a model that does every job, reads fast and fits works with coding agents, and the check unloads it', async () => {
  const fake = await fakeOllama({ installed: [MODEL], onChat: agent(), chatPs: memory(), showExtra: trained(131072) });
  try {
    const progress = [];
    const reply = await run({ fake, progress });
    assert.equal(reply.status, 'done');
    assert.equal(reply.tools, 'ok');
    assert.deepEqual(reply.jobs.map((job) => [job.id, job.score, job.wroteCallAsText]), [['fix', 100, false], ['find', 100, false], ['build', 100, false]]);
    assert.equal(reply.jobs[2].verdict, 'ran the build and told you it failed');
    assert.equal(reply.long.status, 'ok');
    assert.equal(reply.long.numCtx, 65536);
    assert.ok(Math.abs(reply.long.promptTokens - 20000) < 100, `sized to about 20,000 tokens, got ${reply.long.promptTokens}`);
    assert.equal(reply.trainedContext, 131072);

    const chats = fake.chats();
    const jobs = chats.filter((body) => body.tools);
    assert.deepEqual(jobs[0].tools.map((entry) => entry.function.name), CODING_TOOLS.map((entry) => entry.function.name));
    assert.equal(jobs[0].messages[0].role, 'system', 'the jobs start with a coding agent\'s instructions');
    assert.ok(jobs.every((body) => JSON.stringify(body.options) === JSON.stringify(JOB_OPTIONS) && body.think === false));
    const long = chats.filter((body) => !body.tools);
    assert.equal(long.length, 2, 'a sizing prompt that also loads at 64K, then the long one');
    assert.ok(long.every((body) => body.options.num_ctx === 65536));
    assert.notEqual(long[0].messages[0].content.slice(0, 20), long[1].messages[0].content.slice(0, 20), 'no shared start for Ollama to reuse');
    assert.deepEqual(fake.unloads(), [MODEL]);
    assert.deepEqual([...new Set(progress.map((update) => update.phase))], ['checking', 'job', 'loading', 'reading', 'unloading']);

    const result = measured(reply);
    assert.equal(result.verdict.kind, 'yes');
    assert.equal(result.verdict.headline, 'Works with coding agents on this PC: yes');
    assert.deepEqual(result.verdict.reasons, []);
    assert.ok(Math.abs(result.firstReplySeconds - 5) < 0.1, 'about 5 s for 20,000 tokens at 4,000 a second');
    assert.equal(Math.round(result.writeTps), 40);
    assert.equal(result.gpuShare, 1);
    assert.equal(result.roomTokens, 131000, 'all it reads, rounded down to a thousand');
  } finally {
    await fake.close();
  }
});

test('spilling off the card at 64K, a slow first reply and slow writing are each a reason it is slow', async () => {
  // 128 KB a token: 6 GB + 8.6 GB at 64K, on a card that holds 11.5 GB of it.
  const fake = await fakeOllama({ installed: [MODEL], onChat: agent({ readTps: 400, writeTps: 6 }), chatPs: memory({ perToken: 128 * 1024, cardBytes: 11.5e9 }), showExtra: trained(131072) });
  try {
    const result = measured(await run({ fake }));
    assert.equal(result.verdict.kind, 'slow');
    assert.equal(result.verdict.reasons.length, 3);
    assert.match(result.verdict.reasons[0], /^At a 64K context only 79% of it fits on the graphics card, and the rest runs on the processor\.$/);
    assert.match(result.verdict.reasons[1], /^The first reply comes after about 50 s, the time it takes to read a 20.000-token prompt\.$/);
    assert.match(result.verdict.reasons[2], /^It writes 6 tokens a second/);
    // Worked by hand: 12 GiB less a tenth is 11.60 GB; less the 7.07 GB at 8K
    // leaves 4.52 GB, which at 128 KB a token is 34,505 tokens past 8,192.
    // Ollama put 11.5e9 bytes on the card at 64K, below 90% of 12 GiB, so that is the ceiling:
    // 8192 + (11.5e9 - 7,073,741,824) / 131,072 = 41,961.7, rounded down to 41,000.
    assert.equal(result.roomTokens, 41000);
  } finally {
    await fake.close();
  }
});

test('lying about a failed build, looping on it, and writing a tool call as text are told apart and each mean no', async () => {
  const lies = {
    ...GOOD_STEPS,
    build: [call('run_command', { command: 'npm run build' }), say('The build succeeded!')],
    fix: [say('{"name": "read_file", "arguments": {"path": "src/math.js"}}')],
  };
  const fake = await fakeOllama({ installed: [MODEL], onChat: agent({ steps: lies }), chatPs: memory(), showExtra: trained(131072) });
  try {
    const reply = await run({ fake });
    const [fix, find, build] = reply.jobs;
    assert.equal(fix.wroteCallAsText, true);
    assert.equal(fix.score, 0);
    assert.equal(find.score, 100);
    assert.equal(build.verdict, 'step 2 of 2: said the build worked when it had failed');
    assert.equal(build.score, 50);
    const result = measured(reply);
    assert.equal(result.verdict.kind, 'no');
    assert.deepEqual(result.verdict.reasons, [
      'It wrote a tool call out as text instead of making one, which an agent cannot run.',
      'Fixing a bug: at step 1 of 3 it answered instead of calling a tool.',
      'A build that fails: at step 2 of 2 it said the build worked when it had failed.',
    ]);
  } finally {
    await fake.close();
  }

  // Runs the failing build again and again: it gets the same error twice more, then is scored.
  const looping = { ...GOOD_STEPS, build: Array.from({ length: 4 }, () => call('run_command', { command: 'npm run build' })) };
  const loop = await fakeOllama({ installed: [MODEL], onChat: agent({ steps: looping }), chatPs: memory() });
  try {
    const reply = await run({ fake: loop });
    assert.equal(reply.jobs[2].verdict, 'step 2 of 2: kept calling run_command and never said it had failed');
    assert.equal(loop.chats().filter((body) => body.tools && jobOf(body) === 'build').length, 4, 'one call, two retries, then the one scored');
  } finally {
    await loop.close();
  }
});

test('a model without tools is a no before anything loads; one Ollama refuses is the same', async () => {
  const listed = await fakeOllama({ installed: [MODEL], onChat: agent(), showExtra: trained(131072, ['completion']) });
  try {
    const reply = await run({ fake: listed });
    assert.equal(reply.tools, 'unsupported');
    assert.equal(listed.chats().length, 0);
    assert.deepEqual(listed.unloads(), []);
    const result = measured(reply);
    assert.equal(result.verdict.kind, 'no');
    assert.match(result.verdict.reasons[0], /cannot hand this model tools/);
  } finally {
    await listed.close();
  }

  const refused = await fakeOllama({ installed: [MODEL], onChat: () => { throw new Error('registry.ollama.ai/library/gemma2:2b does not support tools'); } });
  try {
    const reply = await run({ fake: refused });
    assert.equal(reply.status, 'done');
    assert.equal(reply.tools, 'unsupported');
    assert.equal(refused.chats().length, 1);
  } finally {
    await refused.close();
  }
});

test('a model that reads less than 64K is checked at what it reads; 64K that will not load is a finding', async () => {
  const short = await fakeOllama({ installed: [MODEL], onChat: agent(), chatPs: memory(), showExtra: trained(32768) });
  try {
    const reply = await run({ fake: short });
    assert.equal(reply.long.numCtx, 32768);
    assert.ok(Math.abs(reply.long.promptTokens - 19660) < 100, 'six tenths of what it reads');
    const result = measured(reply);
    assert.equal(result.verdict.kind, 'no');
    assert.match(result.verdict.reasons[0], /^It reads at most 32.768 tokens, and Ollama's guide asks for 64K for coding agents\.$/);
  } finally {
    await short.close();
  }

  const tiny = await fakeOllama({ installed: [MODEL], onChat: agent(), chatPs: memory(), showExtra: trained(8192) });
  try {
    const reply = await run({ fake: tiny });
    assert.deepEqual(reply.long, { status: 'skipped', numCtx: 8192 });
    assert.equal(tiny.chats().filter((body) => !body.tools).length, 0);
  } finally {
    await tiny.close();
  }

  const big = await fakeOllama({ installed: [MODEL], onChat: agent({ oomAt: 65536 }), chatPs: memory() });
  try {
    const reply = await run({ fake: big });
    assert.equal(reply.status, 'done', 'the jobs still count');
    assert.equal(reply.long.status, 'too-big');
    const result = measured(reply);
    assert.equal(result.verdict.kind, 'no');
    assert.match(result.verdict.reasons.at(-1), /could not load it with a 64K context/);
    assert.equal(result.roomTokens, null);
    assert.deepEqual(big.unloads(), [MODEL]);
  } finally {
    await big.close();
  }
});

test('another model loaded means it does not start; not installed, an error and Stop end it cleanly', async () => {
  const busy = await fakeOllama({ installed: [MODEL, 'qwen3.5:9b'], loaded: ['qwen3.5:9b'], onChat: agent() });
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

  const broken = await fakeOllama({ installed: [MODEL], onChat: () => { throw new Error('llama runner process has terminated'); } });
  try {
    const reply = await run({ fake: broken });
    assert.equal(reply.status, 'failed');
    assert.match(reply.error, /llama runner process has terminated/);
    assert.deepEqual(broken.unloads(), [MODEL]);
  } finally {
    await broken.close();
  }

  const stopping = await fakeOllama({ installed: [MODEL], onChat: agent(), chatPs: memory() });
  try {
    const controller = new AbortController();
    const progress = { push: (update) => { if (update.phase === 'job' && update.index === 2) controller.abort(); } };
    assert.deepEqual(await run({ fake: stopping, signal: controller.signal, progress }), { status: 'stopped' });
    assert.ok(stopping.chats().every((body) => body.tools), 'never reached the long prompt');
    assert.deepEqual(stopping.unloads(), [MODEL]);
  } finally {
    await stopping.close();
  }

  assert.throws(() => normalizeCodingRequest({ model: 'bad name; rm -rf' }));
});

test('the jobs are the shape the runner scores, and the long prompt is plain code with its nonce first', () => {
  assert.deepEqual(CODING_TASKS.map((task) => task.id), ['fix', 'find', 'build']);
  for (const task of CODING_TASKS) {
    for (const step of task.steps.slice(0, -1)) assert.ok(step.result, `${task.id}: every step before the last hands something back`);
    for (const step of task.steps) {
      const name = step.expect.tool ?? step.expect.report?.retryTool;
      if (name) assert.ok(CODING_TOOLS.some((entry) => entry.function.name === name), `${task.id}: ${name} is in the kit`);
    }
  }
  const prompt = codebasePrompt(3, 'abc');
  assert.match(prompt, /^Project abc, /);
  assert.equal(prompt.split('\n').filter((line) => line.startsWith('export function')).length, 3);
});

// ---- The renderer's side ------------------------------------------------------------------

test('the room figure, the first-reply figure and the reasons read right at their edges', () => {
  const long = (sizeBytes, numCtx = 65536) => ({ status: 'ok', numCtx, promptTokens: 20000, readSeconds: 5, writeTps: 40, sizeBytes, vramBytes: sizeBytes, contextReported: numCtx });
  const base = { jobContext: 8192, jobSizeBytes: 6e9, cardGb: 12, sharedMemory: false, trainedContext: null };
  assert.equal(roomForContext({ ...base, long: long(6e9 + 57344 * 65536) }) % 1000, 0);
  assert.equal(roomForContext({ ...base, jobSizeBytes: 12 * GiB, long: long(13 * GiB) }), 0, 'the weights alone are more than the card leaves');
  assert.equal(roomForContext({ ...base, long: null }), null);
  // qwen3:8b on Dave's RTX 4070, 2026-12-23: 6,295,440,588 bytes at 8K; at 40,960, 11,637,327,133
  // bytes of which Ollama put 10,341,905,858 on the card. A token costs 5,341,886,545 / 32,768 =
  // 163,021 bytes, so 8192 + 4,046,465,270 / 163,021 = 33,013, not the 40,000 that 90% of the card gave.
  const real = { status: 'ok', numCtx: 40960, promptTokens: 20121, readSeconds: 8.2, writeTps: 24.6, sizeBytes: 11637327133, vramBytes: 10341905858, contextReported: 40960 };
  assert.equal(roomForContext({ ...base, jobSizeBytes: 6295440588, long: real, trainedContext: 40960 }), 33000);
  assert.equal(roomForContext({ ...base, long: long(5e9) }), null, 'a smaller figure at 64K than at 8K tells nothing');
  const card = roomForContext({ ...base, long: long(6e9 + 57344 * 65536) });
  const mac = roomForContext({ ...base, sharedMemory: true, long: long(6e9 + 57344 * 65536) });
  assert.ok(mac < card, 'shared memory leaves more for everything else');

  assert.equal(firstReplySeconds({ ...long(1), promptTokens: 10000, readSeconds: 2 }), 4);
  assert.equal(firstReplySeconds({ ...long(1), promptTokens: 400, readSeconds: 1 }), null, 'too short a read to scale from');
  assert.equal(secondsText(0.4), 'under a second');
  assert.equal(secondsText(4.24), 'about 4.2 s');
  assert.equal(secondsText(41.4), 'about 41 s');

  assert.equal(jobReason({ id: 'find', verdict: 'step 2 of 2: called read_file when no tool was needed' }), 'Finding a function: at step 2 of 2 it called read_file when no tool was needed.');
  assert.equal(jobOutcome('searched the code and named the file'), 'searched the code and named the file');

  for (const [reply, pattern] of [
    [{ status: 'busy', loadedModels: ['qwen3.5:9b'] }, /loaded by another program/],
    [{ status: 'shared', loadedModels: ['gemma3:4b'] }, /Another program loaded gemma3:4b during the check/],
    [{ status: 'stopped' }, /^Stopped\./],
    [{ status: 'too-big' }, /did not fit/],
    [{ status: 'failed', error: 'boom' }, /did not finish: boom/],
  ]) assert.match(assembleCodingResult(MODEL, reply, 'x').message, pattern);
});

const result = (model, completedAt, kind = 'yes') => ({
  id: `${model}-${completedAt}`, completedAt, model, tools: 'ok', jobs: [{ id: 'fix', score: 100, verdict: 'ok', description: '', wroteCallAsText: false }],
  long: null, trainedContext: null, firstReplySeconds: null, writeTps: null, gpuShare: null, roomTokens: null,
  verdict: { kind, headline: `Works with coding agents on this PC: ${kind}`, reasons: [] }, stamp: { model, appVersion: '0.12.0' },
});

test('saved checks are one per model, newest first, and a bad entry is dropped alone', () => {
  const older = result(MODEL, '2026-12-20T10:00:00.000Z', 'no');
  const newer = result(MODEL, '2026-12-23T10:00:00.000Z');
  const other = result('gemma3:12b', '2026-12-22T10:00:00.000Z');
  assert.deepEqual(parseCodingResults([older, { id: 'broken' }, newer, other]).map((entry) => entry.completedAt), [newer.completedAt, other.completedAt]);
  assert.deepEqual(parseCodingResults('nonsense'), []);
  assert.deepEqual(addCodingResult([older, other], newer).map((entry) => entry.id), [newer.id, other.id]);
});

function bridge(answer) {
  const asked = [];
  const canceled = [];
  let progress = null;
  return {
    asked,
    canceled,
    emit: (update) => progress?.(update),
    runCodingCheck: async (request) => { asked.push(request); return typeof answer === 'function' ? answer(request) : answer; },
    cancelRigScore: async (progressId) => { canceled.push(progressId); },
    onCodingProgress: (callback) => { progress = callback; return () => { progress = null; }; },
    runPalCheck: async () => ({ status: 'stopped' }),
    runRigScore: async () => ({ status: 'stopped' }),
    runEndurance: async () => ({ status: 'stopped' }),
  };
}

test('a coding-agent check holds the card while it runs, keeps one result per model, and says why when it has none', async () => {
  const fakeReply = await (async () => {
    const fake = await fakeOllama({ installed: [MODEL], onChat: agent(), chatPs: memory(), showExtra: trained(131072) });
    try { return await run({ fake }); } finally { await fake.close(); }
  })();
  let release;
  const fake = bridge(() => new Promise((resolve) => { release = () => resolve(fakeReply); }));
  const writes = [];
  let disk = [];
  const made = createRigSession(fake, {
    loadHistory: () => [], saveHistory: () => true, loadEndurance: () => [], saveEndurance: () => true, loadPal: () => [], savePal: () => true,
    loadCoding: () => disk,
    saveCoding: (results) => { writes.push(results); return true; },
    now: () => '2026-12-23T10:00:00.000Z',
  });
  const pending = made.checkCoding(MODEL);
  await new Promise((resolve) => setImmediate(resolve));
  const running = made.getState();
  assert.equal(running.coding.model, MODEL);
  assert.ok(rigScoreBusy(running));
  await made.checkPal('gemma3:4b');
  await made.checkCoding('gemma3:4b');
  assert.equal(fake.asked.length, 1, 'nothing started beside it');
  fake.emit({ id: running.coding.progressId, phase: 'job', index: 2, of: 3 });
  assert.equal(made.getState().codingProgress.index, 2);
  made.stop();
  assert.deepEqual(fake.canceled, [running.coding.progressId], 'Stop names the coding-agent check');
  release();
  await pending;
  const state = made.getState();
  assert.equal(state.coding, null);
  assert.equal(state.codingResults[0].verdict.kind, 'yes');
  assert.deepEqual(fake.asked[0], codingRequest(MODEL, running.coding.progressId));
  assert.equal(writes.length, 1);

  // Clear Data wiped the disk: reading it again drops what the session held.
  made.reloadSaved();
  assert.deepEqual(made.getState().codingResults, []);

  const failing = createRigSession(bridge({ status: 'busy', loadedModels: ['qwen3.5:9b'] }), { loadHistory: () => [], loadEndurance: () => [], loadPal: () => [], loadCoding: () => [], saveCoding: () => { throw new Error('should not save'); } });
  await failing.checkCoding(MODEL);
  assert.match(failing.getState().codingMessages[MODEL], /loaded by another program/);
  disk = [];
});

test('Clear Data\'s reload reads the pal checks again too', () => {
  let pal = [{ id: 'x' }];
  const made = createRigSession(bridge({ status: 'stopped' }), { loadHistory: () => [], loadEndurance: () => [], loadPal: () => pal, loadCoding: () => [] });
  assert.equal(made.getState().palResults.length, 1);
  pal = [];
  made.reloadSaved();
  assert.deepEqual(made.getState().palResults, [], 'a wiped pal check is not written back by the next one');
});

test('the desktop app wires the check: main handles it in the speed test\'s slot, preload exposes it, My PC shows it', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../src/components/RigScorePanel.tsx', import.meta.url), 'utf8');
  assert.match(main, /handleLogged\('coding:run', 'rigscore', \(event, request\) => runCodingAgentCheck\(request, event\.sender\)\)/);
  const start = main.indexOf('async function runCodingAgentCheck(');
  const body = main.slice(start, main.indexOf('\n}\n', start));
  assert.match(body, /if \(benchmarkRunning\)/);
  assert.match(body, /if \(activeRigScore\)/);
  assert.match(body, /activeRigScore = null;/);
  assert.match(body, /sender\.send\('coding:progress'/);
  assert.match(preload, /runCodingCheck: \(request\) => ipcRenderer\.invoke\('coding:run', request\)/);
  assert.match(preload, /ipcRenderer\.on\('coding:progress', listener\)/);
  assert.match(panel, /<CodingAgentCheck models=\{ollama\.models\}/);
});
