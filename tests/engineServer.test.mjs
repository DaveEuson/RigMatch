// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// Basalt, Strata and llama.cpp serve the OpenAI API. RigMatch attaches to one
// that is already running: it must name the engine and read a fair speed.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { identifyEngine, engineModels, engineChatBody, readEngineChat, ENGINE_PORTS } = require('../electron/engineServer.cjs');

test('Strata is named from the owner of its model list', () => {
  const engine = identifyEngine({ models: { data: [{ id: 'qwen4-35b-a3b-compact', owned_by: 'strata' }] }, health: { status: 'ok' } });
  assert.deepEqual(engine, { id: 'strata', label: 'Strata' });
});

test('Basalt is named from its health answer', () => {
  const engine = identifyEngine({ models: { data: [{ id: 'Qwen4-35B-A3B-NVFP4.basalt' }] }, health: { status: 'loaded', loaded: true, engine: '0.3.20' } });
  assert.deepEqual(engine, { id: 'basalt', label: 'Basalt' });
});

test('llama.cpp is named from the owner of its model list', () => {
  const engine = identifyEngine({ models: { data: [{ id: 'x.gguf', owned_by: 'llamacpp' }] }, health: { status: 'ok' } });
  assert.deepEqual(engine, { id: 'llama.cpp', label: 'llama.cpp' });
});

test('a server that names nothing is still usable, under a plain label', () => {
  assert.deepEqual(identifyEngine({ models: { data: [{ id: 'm' }] }, health: null }), { id: 'openai-server', label: 'Local AI server' });
});

test('no model list means no engine', () => {
  assert.equal(identifyEngine({ models: null, health: { status: 'ok' } }), null);
  assert.equal(identifyEngine({ models: { data: 'nope' }, health: null }), null);
});

test('models carry the engine, its label and the address they answer on', () => {
  const rows = engineModels({ data: [{ id: 'qwen4-35b-a3b-compact', created: 1798573404 }, { id: '' }] }, { id: 'strata', label: 'Strata' }, 'http://127.0.0.1:8080/v1');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'qwen4-35b-a3b-compact');
  assert.equal(rows[0].provider, 'lm-studio');
  assert.equal(rows[0].engine, 'strata');
  assert.equal(rows[0].providerLabel, 'Strata');
  assert.equal(rows[0].baseUrl, 'http://127.0.0.1:8080/v1');
});

test('the request turns thinking off in every spelling these servers read', () => {
  const body = engineChatBody({ model: 'm', prompt: 'hi', maxOutputTokens: 400, reasoningOff: true });
  assert.equal(body.enable_thinking, false);
  assert.equal(body.reasoning_effort, 'none');
  assert.deepEqual(body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(body.temperature, 0);
  assert.equal(body.max_tokens, 400);
  assert.equal(body.stream, false);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }]);
});

test('the request leaves thinking alone when it was not asked to turn it off', () => {
  const body = engineChatBody({ model: 'm', prompt: 'hi', maxOutputTokens: 400, reasoningOff: false });
  assert.equal('enable_thinking' in body, false);
  assert.equal('reasoning_effort' in body, false);
  assert.equal('chat_template_kwargs' in body, false);
});

test("speed is the server's own writing time when it reports one", () => {
  const read = readEngineChat({
    choices: [{ message: { content: 'Tide pools.' }, finish_reason: 'stop' }],
    usage: { completion_tokens: 93 },
    timings: { predicted_n: 93, predicted_ms: 748.6, prompt_ms: 122.6, draft_n: 68, draft_n_accepted: 43 },
  }, 2000);
  assert.equal(read.responseText, 'Tide pools.');
  assert.equal(read.evalCount, 93);
  assert.ok(Math.abs(read.evalDurationSeconds - 0.7486) < 1e-9);
  assert.equal(read.promptEvalDurationMs, 122.6);
  assert.equal(read.speedSource, 'server');
  assert.ok(Math.abs(read.draftAccepted - 43 / 68) < 1e-9);
  assert.equal(read.doneReason, 'stop');
});

test('without server timings the clock is used, and the result says so', () => {
  const read = readEngineChat({ choices: [{ message: { content: 'ok' }, finish_reason: 'length' }], usage: { completion_tokens: 10 } }, 2000);
  assert.equal(read.evalCount, 10);
  assert.equal(read.evalDurationSeconds, 2);
  assert.equal(read.speedSource, 'clock');
  assert.equal(read.draftAccepted, null);
  assert.equal(read.promptEvalDurationMs, null);
  assert.equal(read.doneReason, 'length');
});

test('an answer with no token count is not given a speed', () => {
  const read = readEngineChat({ choices: [{ message: { content: 'ok' } }] }, 2000);
  assert.equal(read.evalCount, 0);
});

test('the ports looked at are the engines own defaults, never Ollama or LM Studio', () => {
  assert.ok(ENGINE_PORTS.includes(8080));
  assert.equal(ENGINE_PORTS.includes(11434), false);
  assert.equal(ENGINE_PORTS.includes(1234), false);
});

// A stand-in server: Strata's shapes on /v1/models and /v1/chat/completions.
import http from 'node:http';
const { probeEngineServers, askEngine } = require('../electron/engineServer.cjs');

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'content-type': 'application/json' } });
  if (!response.ok) throw new Error(`${response.status} from ${url}`);
  return response.json();
}

function fakeEngine(t, { owner = 'strata', health = { status: 'ok' } } = {}) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen.push({ path: req.url, body: body ? JSON.parse(body) : null });
      const send = (code, json) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
      if (req.url === '/v1/models') return send(200, { object: 'list', data: [{ id: 'qwen4-35b-a3b-compact', owned_by: owner }] });
      if (req.url === '/health') return health ? send(200, health) : send(404, { error: 'no' });
      if (req.url === '/v1/chat/completions') return send(200, { choices: [{ message: { content: 'READY' }, finish_reason: 'stop' }], usage: { completion_tokens: 4 }, timings: { predicted_n: 4, predicted_ms: 20 } });
      return send(404, { error: { message: 'not found' } });
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    t.after(() => server.close());
    resolve({ port: server.address().port, seen });
  }));
}

test('a running engine is found on its port, with its models', async (t) => {
  const fake = await fakeEngine(t);
  const found = await probeEngineServers(fetchJson, [fake.port]);
  assert.equal(found.length, 1);
  assert.equal(found[0].ready, true);
  assert.equal(found[0].baseUrl, `http://127.0.0.1:${fake.port}/v1`);
  assert.deepEqual(found[0].engine, { id: 'strata', label: 'Strata' });
  assert.equal(found[0].models[0].name, 'qwen4-35b-a3b-compact');
  assert.equal(found[0].models[0].providerLabel, 'Strata');
});

test('a port with nothing on it is left out, without an error', async () => {
  const found = await probeEngineServers(fetchJson, [1]);
  assert.deepEqual(found, []);
});

test('a server with no /health is still found', async (t) => {
  const fake = await fakeEngine(t, { owner: 'someone', health: null });
  const found = await probeEngineServers(fetchJson, [fake.port]);
  assert.deepEqual(found[0].engine, { id: 'openai-server', label: 'Local AI server' });
});

test('a question goes to /v1/chat/completions only, never an LM Studio route', async (t) => {
  const fake = await fakeEngine(t);
  const read = await askEngine(fetchJson, { baseUrl: `http://127.0.0.1:${fake.port}/v1/`, model: 'qwen4-35b-a3b-compact', prompt: 'Reply READY only.', maxOutputTokens: 16, reasoningOff: true });
  assert.equal(read.responseText, 'READY');
  assert.equal(read.evalCount, 4);
  assert.equal(read.speedSource, 'server');
  assert.ok(read.totalDurationMs >= 0);
  assert.equal(read.thinkingDisabled, true);
  assert.deepEqual(fake.seen.map((request) => request.path), ['/v1/chat/completions']);
  assert.equal(fake.seen[0].body.enable_thinking, false);
});

// The main process is not loadable outside Electron, so its wiring is read.
import { readFileSync } from 'node:fs';
const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
const body = (name) => {
  const start = main.indexOf(`async function ${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  return main.slice(start, main.indexOf('\n}\n', start));
};

test('the app can ask which engines are running', () => {
  assert.match(main, /handleLogged\('engines:getStatus'/);
  assert.match(preload, /getEngineServers: \(ports\) => ipcRenderer\.invoke\('engines:getStatus', ports\)/);
});

test('an engine is asked on its own route before any LM Studio route is tried', () => {
  for (const name of ['runLmStudioBenchmarkPrompt', 'warmLmStudioBenchmarkModel']) {
    const text = body(name);
    const engine = text.indexOf('engineAt(baseUrl)');
    assert.ok(engine >= 0, `${name} checks for an engine`);
    assert.ok(engine < text.indexOf('lmStudioNativeChat('), `${name} checks before LM Studio's own chat`);
  }
});

test("RigMatch never unloads a model from an engine it did not start", () => {
  const text = body('unloadLmStudioModel');
  assert.match(text, /if \(engineAt\(baseUrl\)\) return;/);
});

test('a test started against an engine RigMatch has not looked at yet looks first', () => {
  assert.match(main, /await ensureEngineKnown\(baseUrl, provider\);/);
});

test('progress and logs name the engine, not LM Studio', () => {
  assert.match(main, /const providerLabel = getLocalProviderLabel\(provider, baseUrl\);/);
});

const { engineRunSummary } = require('../electron/engineServer.cjs');

test('a result says how its speed was measured and how much drafting helped', () => {
  const summary = engineRunSummary({ id: 'strata', label: 'Strata' }, [
    { speedSource: 'server', draftAccepted: 0.6 },
    { speedSource: 'server', draftAccepted: 0.8 },
    { speedSource: 'server', draftAccepted: null },
  ]);
  assert.equal(summary.engine, 'strata');
  assert.equal(summary.engineLabel, 'Strata');
  assert.equal(summary.speedSource, 'server');
  assert.equal(summary.draftAccepted, 0.7);
});

test('one clock-timed answer makes the whole result clock-timed', () => {
  const summary = engineRunSummary({ id: 'basalt', label: 'Basalt' }, [{ speedSource: 'server' }, { speedSource: 'clock' }]);
  assert.equal(summary.speedSource, 'clock');
  assert.equal('draftAccepted' in summary, false);
});

test('a run on Ollama or LM Studio gets no engine fields', () => {
  assert.deepEqual(engineRunSummary(null, [{}, {}]), {});
});

test('each saved answer keeps its speed source, and the result its engine', () => {
  assert.match(main, /\.\.\.\(speedSource \? \{ speedSource, draftAccepted \} : \{\}\),/);
  assert.match(main, /\.\.\.engineRunSummary\(engineAt\(baseUrl\), rawRuns\),/);
});

const { enginePorts } = require('../electron/engineServer.cjs');

test('extra ports the person gave are looked at after 8080', () => {
  assert.deepEqual(enginePorts([18097, '9000']), [8080, 18097, 9000]);
});

test("a port list never reaches Ollama's or LM Studio's port, a bad number, or more than four extras", () => {
  assert.deepEqual(enginePorts([11434, 1234, 0, 70000, 'x', 8080, 3.5, null]), [8080]);
  assert.deepEqual(enginePorts([1, 2, 3, 4, 5, 6]), [8080, 1, 2, 3, 4]);
  assert.deepEqual(enginePorts(undefined), [8080]);
  assert.deepEqual(enginePorts('18097'), [8080]);
});

test('the main process cleans the port list itself, whatever the window sent', () => {
  assert.match(main, /handleLogged\('engines:getStatus', 'engines', \(_event, ports\) => getEngineServers\(enginePorts\(ports\)\)\)/);
  assert.match(preload, /getEngineServers: \(ports\) => ipcRenderer\.invoke\('engines:getStatus', ports\)/);
});

test('Basalt is known by the owner in its model list when /health did not answer', () => {
  // Real Basalt-RTX40 v0.3.20 (2026-12-29): /v1/models rows carry owned_by "basalt".
  const engine = identifyEngine({ models: { data: [{ id: 'qwen4', owned_by: 'basalt' }] }, health: null });
  assert.deepEqual(engine, { id: 'basalt', label: 'Basalt' });
});
