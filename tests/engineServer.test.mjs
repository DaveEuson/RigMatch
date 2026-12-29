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
