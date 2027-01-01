// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The winner dialog tells the person how to use their match. A match that
// lives in Strata or Basalt was being told to run `lms load`, LM Studio's tool.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { nextSteps } from '../src/lib/nextSteps.ts';

const strata = { label: 'Strata', baseUrl: 'http://127.0.0.1:8080/v1' };

test('an engine match points at the engine, with no LM Studio or Ollama command', () => {
  const steps = nextSteps({ model: 'qwen4-35b-a3b-compact', shortName: 'qwen4-35b-a3b-compact', inLmStudio: true, engine: strata });
  const all = Object.values(steps).join('\n');
  assert.doesNotMatch(all, /lms load|lmstudio|LM Studio|ollama|1234|11434/i);
  assert.equal(steps.restAddress, '127.0.0.1:8080/v1');
  assert.match(steps.terminal, /^curl http:\/\/127\.0\.0\.1:8080\/v1\/chat\/completions /);
  assert.match(steps.chatText, /is in Strata, which RigMatch Chat cannot reach yet/);
  assert.match(steps.openWebUi, /add an OpenAI connection to 127\.0\.0\.1:8080\/v1/);
  assert.match(steps.code, /base_url="http:\/\/127\.0\.0\.1:8080\/v1"/);
  assert.match(steps.continueText, /choose OpenAI-compatible as the provider/);
});

test('LM Studio and Ollama matches keep the steps they had', () => {
  const lm = nextSteps({ model: 'qwen/qwen3-4b', shortName: 'qwen3-4b', inLmStudio: true });
  assert.equal(lm.terminal, 'lms load qwen/qwen3-4b');
  assert.equal(lm.restAddress, 'localhost:1234/v1');
  assert.equal(lm.chatTitle, 'Chat here');
  const ollama = nextSteps({ model: 'llama3.2:3b', shortName: 'llama3.2', inLmStudio: false });
  assert.equal(ollama.terminal, 'ollama run llama3.2:3b');
  assert.equal(ollama.restAddress, 'localhost:11434/v1');
  assert.equal(ollama.chatTitle, 'RigMatch Chat');
  assert.match(ollama.code, /^import ollama/);
});

const dialogs = readFileSync(new URL('../src/components/dialogs.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('the dialog shows these steps and is told which engine holds the match', () => {
  assert.match(dialogs, /nextSteps\(\{ model, shortName: shortModelName, inLmStudio, engine \}\)/);
  assert.doesNotMatch(dialogs, /lms load/);
  assert.match(app, /engine=\{chosenEngine\}/);
});

test('"your setup is untouched" names the engine', () => {
  assert.match(dialogs, /Your \{engine\?\.label \?\? \(inLmStudio \? 'LM Studio' : 'Ollama'\)\} setup is untouched/);
});
