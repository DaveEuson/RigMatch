// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeOllama, simulatedModel } from './support/fakeOllama.mjs';

const { flaggedHardware, joinNegativeVram, ollamaUrl, parseVramFlag } = await import('../cli/fitCheck.ts');
const { belowTier, formatModelReport, measureGrade, measureModel } = await import('../cli/measure.ts');
const { runMeasureCommand } = await import('../cli/measureCommand.ts');
const { runEnduranceCommand } = await import('../cli/enduranceCommand.ts');
const { fetchJson, installedOllamaModels } = await import('../cli/ollamaHttp.ts');

/**
 * The CLI cleanups from the bug scan of rigmatch-fit 0.11.3 (2026-11-28):
 * findings 3 and 12 to 17.
 */

const root = fileURLToPath(new URL('..', import.meta.url));
const card12 = { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, unifiedMemory: false, ramGb: 32, platform: 'win32', arch: 'x64', source: 'detected' };
const mac16 = { gpu: 'Apple M4', vramGb: 16, unifiedMemory: true, ramGb: 16, platform: 'darwin', arch: 'arm64', source: 'detected' };

const runCli = (args, env = {}) => new Promise((resolve) => {
  execFile(process.execPath, [join(root, 'cli', 'rigmatch-fit.ts'), ...args], { cwd: root, env: { ...process.env, OLLAMA_HOST: '127.0.0.1:9', ...env }, timeout: 30_000 }, (error, stdout, stderr) => {
    resolve({ code: error ? error.code ?? 1 : 0, stdout, stderr });
  });
});

const capture = () => ({ text: '', isTTY: false, write(text) { this.text += text; } });

/** A fake nvidia-smi and process list, so no card is needed. */
const commands = () => async (command) => {
  if (command === 'nvidia-smi') return { output: '1696, 12282, 29', error: null };
  if (command === 'tasklist') return { output: '"explorer.exe","4242","Console","1","90,000 K"\r\n', error: null };
  return { output: '', error: 'not found' };
};

const envFor = (ollama, extra = {}) => ({
  baseUrl: ollama.url,
  out: capture(),
  err: capture(),
  platform: 'win32',
  version: '0.1.0',
  detectHardware: async () => card12,
  driverVersion: async () => '610.88',
  run: commands(),
  fetchJson,
  installedModels: installedOllamaModels,
  interrupt: new EventEmitter(),
  leave: () => {},
  unloadSettleMs: 200,
  freeWaitMs: 1500,
  cardSamples: 2,
  cardGapMs: 0,
  watchSettleMs: 0,
  ...extra,
});

// ---- 3: --measure exits 1 when nothing was measured -------------------------------

test('--measure exits 1 when the runner measured no tier, as the one-model path does', async () => {
  // The plan says three tiers can run; the runner finds none of them installed
  // (a model removed after the list was read). Every line is "not installed",
  // and the command printed "No RigScore: no tier was measured." and exited 0.
  const ollama = await fakeOllama({ installed: [] });
  try {
    const env = envFor(ollama, { installedModels: async () => ['llama3.2:3b', 'qwen3:8b', 'qwen3:14b'].map((name) => ({ name, sizeGb: 2 })) });
    const out = env.out;
    const code = await runMeasureCommand({ model: undefined, json: true }, env);
    assert.equal(code, 1, env.err.text);
    assert.deepEqual(JSON.parse(out.text).tiers.map((entry) => entry.status), ['missing', 'missing', 'missing', 'too-big']);
  } finally {
    await ollama.close();
  }
});

// ---- 12: what the command line says about its own arguments ---------------------------

test('a flag given a value it does not take, or a size that is not one, is named for what it is', async () => {
  const unknown = await runCli(['--bogus']);
  assert.equal(unknown.code, 1);
  assert.equal(unknown.stderr.trim(), 'rigmatch-fit: Unknown option --bogus. rigmatch-fit --help lists them.', 'the program is named once');

  const measure = await runCli(['--measure=qwen3:8b']);
  assert.equal(measure.stderr.trim(), 'rigmatch-fit: --measure takes no value after "=". Put the model after a space, as in --measure qwen3:8b. rigmatch-fit --help lists the options.');
  const all = await runCli(['--all=true']);
  assert.match(all.stderr, /^rigmatch-fit: --all takes no value after "=". Use --all on its own\./);
  for (const result of [measure, all]) assert.doesNotMatch(result.stderr, /needs a value/, 'a value was given');

  const json = await runCli(['--json=1']);
  assert.equal(json.code, 1);
  assert.equal(json.stderr, '', 'JSON was asked for, so the error is JSON');
  assert.match(JSON.parse(json.stdout).error, /^--json takes no value after "="/);

  const negative = await runCli(['--vram', '-1']);
  assert.equal(negative.code, 1);
  assert.match(negative.stderr, /--vram takes a number of GB from 0 to 1024, such as --vram 12, not "-1"\./, 'the range, not "needs a value"');
  const missing = await runCli(['--vram']);
  assert.match(missing.stderr, /--vram needs a value, such as --vram 12\./, 'still said for no value at all');
  const flag = await runCli(['--vram', '--all']);
  assert.match(flag.stderr, /--vram needs a value/, 'an option where the size should be');
});

test('--vram -1 is joined for the parser, and nothing else is changed', () => {
  assert.deepEqual(joinNegativeVram(['--vram', '-1', '--json']), ['--vram=-1', '--json']);
  assert.deepEqual(joinNegativeVram(['--vram', '-0.5']), ['--vram=-0.5']);
  assert.deepEqual(joinNegativeVram(['--vram', '12', '--all']), ['--vram', '12', '--all']);
  assert.deepEqual(joinNegativeVram(['--vram', '--all']), ['--vram', '--all'], 'an option is not a size');
  assert.deepEqual(joinNegativeVram(['--measure', '-1']), ['--measure', '-1'], 'only --vram');
});

// ---- 13: OLLAMA_HOST --------------------------------------------------------------------

test('a malformed OLLAMA_HOST does not stop a command that never calls Ollama', async () => {
  const lmstudio = await runCli(['--provider', 'lmstudio', '--vram', '12'], { OLLAMA_HOST: 'not_a_host:xx' });
  assert.equal(lmstudio.code, 0, lmstudio.stderr);
  // A Mac or a Jetson is described as shared memory, anything else as a graphics card.
  assert.match(lmstudio.stdout, /A 12 GB graphics card|12 GB shared memory/);
  const ollama = await runCli(['--vram', '12'], { OLLAMA_HOST: 'not_a_host:xx' });
  assert.equal(ollama.code, 1, 'Ollama is called, so the address matters');
  assert.match(ollama.stderr, /OLLAMA_HOST is "not_a_host:xx", which is not an address/);
});

test('OLLAMA_HOST is read the way Ollama reads it: quotes, a bare ::1, and addresses that are not one', () => {
  // `set OLLAMA_HOST="127.0.0.1:11434"` in Windows cmd keeps its quotes.
  assert.equal(ollamaUrl('"127.0.0.1:11434"'), 'http://127.0.0.1:11434');
  assert.equal(ollamaUrl("'box.lan:11500'"), 'http://box.lan:11500');
  assert.equal(ollamaUrl('"http://example.com"'), 'http://example.com:80');
  assert.equal(ollamaUrl('""'), 'http://127.0.0.1:11434', 'quotes around nothing is nothing');
  // A bare IPv6 address has no brackets and no port.
  assert.equal(ollamaUrl('::1'), 'http://[::1]:11434');
  assert.equal(ollamaUrl('fe80::1'), 'http://[fe80::1]:11434');
  assert.equal(ollamaUrl('http://::1'), 'http://[::1]:80');
  assert.equal(ollamaUrl('[::1]:11434'), 'http://[::1]:11434', 'bracketed is unchanged');
  assert.equal(ollamaUrl('::'), 'http://127.0.0.1:11434', 'every interface is this computer');

  for (const bad of ['127.0.0.1:0', '127.0.0.1:99999', 'box.lan:65536', 'my host:11434', 'http://my host', '[nope]:11434', 'not_a_host:xx']) {
    assert.throws(() => ollamaUrl(bad), /not an address/, bad);
  }
  assert.throws(() => ollamaUrl('my host:11434'), /it has a space in it/);
  // Where a user name or a fragment points is for assertLocalOllama to judge, not this.
  assert.equal(ollamaUrl('evil@localhost'), 'http://evil@localhost:11434');
  assert.throws(() => ollamaUrl('127.0.0.1:0'), /a port is a number from 1 to 65535/);
  assert.equal(ollamaUrl('127.0.0.1:1'), 'http://127.0.0.1:1');
  assert.equal(ollamaUrl('127.0.0.1:65535'), 'http://127.0.0.1:65535');
});

// ---- 14: a tier model asked for by name keeps the fit guard ------------------------------
// (bug scan 2026-12-14, finding 1: the guard is the model's own fit grade, not the tier's memory)

test('--measure on a model graded F here says so, as the fit list does, and loads nothing', async () => {
  // qwen3:30b-a3b is 17.7 GB: on a 16 GB Mac it loaded as a plain model.
  // The fit list has it only as qwen3:30b, so it is graded by the tier's size.
  assert.equal(measureGrade('qwen3:30b-a3b', mac16).verdict, 'wont-fit');
  assert.equal(measureGrade('qwen3:30b-a3b', { vramGb: 12, unifiedMemory: false }).verdict, 'wont-fit', 'no system memory to spill into');
  assert.equal(measureGrade('qwen3:30b-a3b', card12).verdict, 'barely-runs', 'a mixture runs from system memory past 12 GB');
  assert.equal(measureGrade('qwen3:30b-a3b', { vramGb: 32, unifiedMemory: true }).verdict, 'runs-well', 'a Mac with room');
  assert.equal(measureGrade('gemma3:12b', card12), null, 'not a tier model, and no grade from the list: no guard');
  assert.deepEqual(measureGrade('qwen3:8b', card12, { verdict: 'wont-fit', summary: 'x' }), { verdict: 'wont-fit', summary: 'x' }, 'the list\'s grade first');

  let asked = 0;
  const run = async () => { asked += 1; throw new Error('never run'); };
  for (const installed of [['qwen3:30b-a3b'], []]) {
    const report = await measureModel('qwen3:30b-a3b', { installed, hardware: mac16, estimateTps: 20, run });
    assert.equal(report.status, 'too-big', `installed: ${installed.length > 0}`);
    assert.equal(report.message, 'Not run: it grades F here. Bigger than all of your 16 GB of shared memory.');
  }
  assert.equal(asked, 0, 'nothing was sent to Ollama');

  const ollama = await fakeOllama({ installed: ['qwen3:30b-a3b'], sizes: { 'qwen3:30b-a3b': 18.6 } });
  try {
    const env = envFor(ollama, { detectHardware: async () => mac16, platform: 'darwin' });
    const code = await runMeasureCommand({ model: 'qwen3:30b-a3b', json: true }, env);
    assert.equal(code, 1);
    const json = JSON.parse(env.out.text);
    assert.deepEqual([json.status, json.tier], ['too-big', null]);
    assert.match(json.message, /it grades F here\. Bigger than all of your 16 GB of shared memory/);
    assert.equal(ollama.calls.some((call) => call.path === '/api/generate'), false, 'the model was never loaded');
    assert.equal(env.err.text, '', 'no intro, and no read of the card, for a model that will not run');
  } finally {
    await ollama.close();
  }
});

test('--measure times a tier model on a computer under the tier\'s memory, without points, when its own grade says it runs', async () => {
  // 0.11.4 refused all three with "Not run: needs 8 GB of graphics memory"; 0.11.3 measured them.
  const card6 = { ...card12, gpu: 'NVIDIA GeForce RTX 3060 6GB', vramGb: 6 };
  const card8 = { ...card12, gpu: 'NVIDIA GeForce RTX 4060', vramGb: 8 };
  const noCard = { ...card12, gpu: '', vramGb: 0, noGpu: true, ramGb: 16 };
  const asked = [];
  const run = async (request) => { asked.push(request); return { kind: 'ok', runs: [], measure: null }; };
  for (const [model, hardware] of [['qwen3:8b', card6], ['qwen3:14b', card8], ['llama3.2:3b', noCard]]) {
    assert.notEqual(measureGrade(model, hardware).verdict, 'wont-fit', model);
    assert.equal(belowTier(model, hardware).tier.model, model);
    await measureModel(model, { installed: [model], hardware, estimateTps: 30, run }).catch(() => null);
  }
  assert.deepEqual(asked.map((request) => [request.tier, request.minVramGb]), [['model', 0], ['model', 0], ['model', 0]], 'each asked as a plain model');
  assert.equal(belowTier('qwen3:8b', card12), null, 'a tier this card holds');
  assert.equal(belowTier('gemma3:12b', card6), null, 'not a tier model at all');

  const ollama = await fakeOllama({ installed: ['qwen3:8b'], sizes: { 'qwen3:8b': 5.2 } });
  try {
    const env = envFor(ollama, { detectHardware: async () => card6 });
    const code = await runMeasureCommand({ model: 'qwen3:8b', json: false }, env);
    assert.equal(code, 0, env.err.text);
    assert.equal(ollama.calls.filter((call) => call.path === '/api/generate' && call.body?.keep_alive !== 0).length > 0, true, 'the model was run');
    assert.match(env.out.text.replace(/\s+/g, ' '), /qwen3:8b is RigScore's Standard tier, which has points from 8 GB of graphics memory; this computer has 6 GB\. This is its own speed on the same test, without points\./);
    assert.doesNotMatch(env.out.text, /Not run/);
  } finally {
    await ollama.close();
  }
  const noPoints = formatModelReport({
    model: 'llama3.2:3b', estimateTps: 15, tier: null, belowTier: belowTier('llama3.2:3b', noCard), status: 'measured',
    measure: { decodeTps: 14, prefillTps: 120, loadSeconds: 1.2, ttftSeconds: 3 }, stamp: {}, gpuShare: null, points: null,
    band: { id: 'slow', label: 'Slow', feel: 'Readable' }, disturbed: false, disturbedBy: [],
  });
  assert.match(noPoints.replace(/\s+/g, ' '), /Light tier, which has points from 4 GB of graphics memory; this computer has none\./);
});

// ---- 15: --endurance reads the card --measure reads --------------------------------------

test('--endurance reads the adapter of the GPU it names, as --measure does', async () => {
  const probe = readFileSync(join(root, 'tests', 'fixtures', 'gpu-windows-probe-idle.json'), 'utf8');
  const run = async (command) => {
    if (command === 'nvidia-smi') return { output: '', error: 'nvidia-smi was not found' };
    if (/powershell/i.test(command)) return { output: probe, error: null };
    if (command === 'tasklist') return { output: '"explorer.exe","4242","Console","1","90,000 K"\r\n', error: null };
    return { output: '', error: 'not found' };
  };
  const contentionFor = async (gpu) => {
    const ollama = await fakeOllama({ installed: ['llama3.2:3b'], onGenerate: simulatedModel({ write: { 2048: 100, 8192: 90, 16384: 80 } }) });
    try {
      const env = envFor(ollama, { run, detectHardware: async () => ({ ...card12, gpu }) });
      assert.equal(await runEnduranceCommand({ model: 'llama3.2:3b', json: true }, env), 0, env.err.text);
      return JSON.parse(env.out.text).contention.before;
    } finally {
      await ollama.close();
    }
  };
  // The fixture holds a 12 GB RTX 4070 (17% busy) and an AMD integrated GPU (0%).
  // With no name the largest adapter was read, whatever the card was.
  const discrete = await contentionFor('NVIDIA GeForce RTX 4070');
  const integrated = await contentionFor('AMD Radeon(TM) Graphics');
  assert.equal(discrete.utilizationPercent, 17);
  assert.equal(integrated.utilizationPercent, 0, 'the integrated GPU, not the 4070 beside it');
});

// ---- 16 and 17: --vram ----------------------------------------------------------------------

test('--vram takes digits and one point, not hex or an exponent', () => {
  assert.equal(parseVramFlag('16'), 16);
  assert.equal(parseVramFlag(' 12 '), 12);
  assert.equal(parseVramFlag('7.5'), 7.5);
  assert.equal(parseVramFlag('.5'), 0.5);
  assert.equal(parseVramFlag('12.'), 12);
  assert.equal(parseVramFlag('0'), 0);
  for (const bad of ['0x10', '1e2', '1_0', '+12', '12gb', '1.2.3', '--', 'Infinity']) {
    assert.throws(() => parseVramFlag(bad), /--vram takes a number of GB from 0 to 1024/, bad);
  }
});

test('"An 8 GB graphics card", "A 12 GB graphics card"', () => {
  const common = { platform: 'win32', arch: 'x64' };
  const said = (gb) => flaggedHardware(gb, null, common, 32).gpu;
  for (const gb of [8, 11, 18, 80, 8.5]) assert.equal(said(gb), `An ${gb} GB graphics card`, String(gb));
  for (const gb of [1, 4, 6, 10, 12, 16, 24, 48, 110, 1024]) assert.equal(said(gb), `A ${gb} GB graphics card`, String(gb));
});
