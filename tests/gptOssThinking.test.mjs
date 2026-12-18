// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
// gpt-oss ignores think:false. In a show it spent the 300-token allowance
// thinking, so every answer came back empty, scored 0, and was noted as "with
// thinking disabled"; as the automatic judge it never gave a mark and reloaded
// 13 GB for every answer (bug scan 2026-12-15, findings 2 and 3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { THINKING_ALLOWANCE, buildBenchmarkGenerateBody, thinksRegardless, withThinkingRoom } = require('../electron/ollamaRequest.cjs');
const { THINKS_REGARDLESS, textJudgeCandidates } = await import('../src/lib/modelCatalog.ts');
const { maskProgress } = await import('../src/lib/blindMode.ts');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
const main = read('../electron/main.cjs');

const NAMES = {
  'gpt-oss:20b': true, 'gpt-oss:latest': true, 'gpt-oss:120b': true, 'gpt-oss': true, 'gpt-oss-safeguard:20b': true,
  'openai/gpt-oss-20b': true, 'hf.co/unsloth/gpt-oss-20b-GGUF:F16': true,
  'qwen3:8b': false, 'gpt-ossify:7b': false, 'my-gpt-oss:1b': false, 'llama3.2:3b': false, 'gemma4:e4b': false,
};

test('the main process and the judge order agree on which models think regardless', () => {
  for (const [name, expected] of Object.entries(NAMES)) {
    assert.equal(thinksRegardless(name), expected, `main: ${name}`);
    assert.equal(THINKS_REGARDLESS.test(name), expected, `renderer: ${name}`);
  }
});

test('such a model is asked to think briefly, with room for it beside the answer', () => {
  const options = { temperature: 0, seed: 1, num_predict: 300, num_ctx: 2048 };
  const body = withThinkingRoom(buildBenchmarkGenerateBody({ model: 'gpt-oss:20b', prompt: 'Hi', keepAlive: '10m', options }));
  assert.equal(body.think, 'low');
  assert.equal(body.options.num_predict, 300 + THINKING_ALLOWANCE);
  assert.equal(body.options.num_ctx, 2048, 'the context window stays the run\'s own, so nothing reloads');
  assert.equal(options.num_predict, 300, 'the shared options are not changed');

  const other = buildBenchmarkGenerateBody({ model: 'qwen3:8b', prompt: 'Hi', keepAlive: '10m', options });
  assert.equal(withThinkingRoom(other), other, 'any other model is asked exactly as before');
  const retry = { model: 'gpt-oss:20b', prompt: 'Hi', stream: false, options };
  assert.equal(withThinkingRoom(retry), retry, 'an Ollama too old for think is asked without it');

  // The speed test and the context check keep one workload for every model.
  assert.equal(buildBenchmarkGenerateBody({ model: 'gpt-oss:20b', prompt: 'Hi', keepAlive: '10m', options }).think, false);
  assert.doesNotMatch(read('../electron/rigScoreRunner.cjs'), /withThinkingRoom/);
  assert.doesNotMatch(read('../electron/enduranceRunner.cjs'), /withThinkingRoom/);
});

test('show answers, tool questions and the judge all get the room', () => {
  const parity = main.slice(main.indexOf('async function runBenchmarkPromptParity'), main.indexOf('async function runBenchmarkToolPrompt'));
  assert.match(parity, /const body = withThinkingRoom\(buildBenchmarkGenerateBody\(\{/);
  assert.match(parity, /let thinkingDisabled = body\.think === false && BENCHMARK_THINK_DISABLED;/);
  assert.match(parity, /options: body\.options,/, 'the retry keeps the room');
  assert.match(parity, /if \(typeof response\.thinking === 'string' && response\.thinking\.trim\(\)\) thinkingDisabled = false;/,
    'a reply that carries thinking is never noted as "thinking disabled"');

  const tools = main.slice(main.indexOf('async function runBenchmarkToolPrompt'));
  assert.match(tools, /body: JSON\.stringify\(withThinkingRoom\(buildToolChatBody\(\{/);
  assert.match(tools, /thinkingDisabled: thinkingDisabled && !thinksRegardless\(model\) && !replies\.some\(/);

  const judge = main.slice(main.indexOf('async function runJudgeGenerate'), main.indexOf('async function runDrawingPrompt'));
  assert.match(judge, /body: JSON\.stringify\(withThinkingRoom\(\{\n\s+model: judgeModel,/);
  assert.match(judge, /think: false,\n\s+keep_alive: 0,/);
});

test('a judge that answers with nothing is given up on for the rest of the model\'s answers', () => {
  assert.match(main, /const empty = !verdict && !judgeFailure && !judgeOutput\.trim\(\);/);
  assert.match(main, /: empty \? `\$\{judgeName\} gave an empty answer\.`/);
  assert.match(main, /if \(\(judgeFailure \|\| empty\) && !signal\?\.aborted\) \{\n\s+judgesGaveUp\.add\(judgeName\);/);
  // Blind mode hides who the judge is in that line too.
  const names = new Map([['qwen3:8b', 'Contestant 1']]);
  assert.equal(
    maskProgress({ currentModel: 'qwen3:8b', label: '', message: "Judge gpt-oss:20b gave an empty answer; the rest of qwen3:8b's answers are marked without it" }, names).message,
    "The judge gave an empty answer; the rest of Contestant 1's answers are marked without it",
  );
});

test('a model that thinks regardless is picked as the judge last, like the weak ones', () => {
  const picked = textJudgeCandidates([
    { displayName: 'gpt-oss:20b', sizeGb: 13 },
    { displayName: 'gemma3:12b', sizeGb: 8.1 },
    { displayName: 'llama3.2:3b', sizeGb: 2 },
  ], 24);
  assert.deepEqual(picked, ['gemma3:12b', 'llama3.2:3b', 'gpt-oss:20b']);
  assert.deepEqual(textJudgeCandidates([{ displayName: 'gpt-oss:20b', sizeGb: 13 }], 24), ['gpt-oss:20b'], 'still a judge when it is the only one');
});
