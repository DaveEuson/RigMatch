// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// Engines RigMatch attached to show up on My PC as hosts and in Models as rows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { engineHostFor, engineModelsOf, mergeEngineHosts } from '../src/lib/engineHosts.ts';

const strata = {
  ready: true,
  baseUrl: 'http://127.0.0.1:8080/v1',
  engine: { id: 'strata', label: 'Strata' },
  pingMs: 4,
  error: null,
  models: [{ name: 'qwen4-35b-a3b-compact', model: 'qwen4-35b-a3b-compact', sizeGb: 0, parameterSize: 'Local', provider: 'lm-studio', engine: 'strata', providerLabel: 'Strata', baseUrl: 'http://127.0.0.1:8080/v1' }],
};

test('an engine gets its own host row, named for the engine', () => {
  const host = engineHostFor(strata, 'DAVE-PC', false);
  assert.equal(host.id, 'engine-http://127.0.0.1:8080/v1');
  assert.equal(host.hostname, 'DAVE-PC (Strata)');
  assert.equal(host.provider, 'Strata');
  assert.equal(host.discovery, 'lm-studio');
  assert.equal(host.models, 1);
  assert.equal(host.status, 'Ready');
  assert.equal(host.baseUrl, 'http://127.0.0.1:8080/v1');
  assert.equal(host.isLocal, true);
});

test('engine hosts are added once and removed when the engine stops', () => {
  const ollama = { id: 'local', hostname: 'DAVE-PC', ip: '127.0.0.1', provider: 'Ollama', models: 3, status: 'Ready', pingMs: 1, baseUrl: 'http://127.0.0.1:11434', isLocal: true };
  const once = mergeEngineHosts([ollama], [strata], 'DAVE-PC', false);
  assert.deepEqual(once.map((host) => host.provider), ['Ollama', 'Strata']);
  assert.equal(mergeEngineHosts(once, [strata], 'DAVE-PC', false).length, 2);
  assert.deepEqual(mergeEngineHosts(once, [], 'DAVE-PC', false).map((host) => host.provider), ['Ollama']);
});

test('every engine model keeps its engine label and address', () => {
  const models = engineModelsOf([strata]);
  assert.equal(models.length, 1);
  assert.equal(models[0].providerLabel, 'Strata');
  assert.equal(models[0].provider, 'lm-studio');
  assert.equal(models[0].baseUrl, 'http://127.0.0.1:8080/v1');
});

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const api = readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');

test('the app looks for engines when it checks this computer, and lists their models', () => {
  assert.match(app, /agentArcadeApi\.getEngineServers\(\)/);
  assert.match(app, /\.\.\.engineModelsOf\(engines\)/);
  assert.match(app, /mergeEngineHosts\(/);
});

test('the browser preview has no engines, rather than a missing function', () => {
  assert.match(api, /async getEngineServers\(\) \{\s*return \[\];/);
});
