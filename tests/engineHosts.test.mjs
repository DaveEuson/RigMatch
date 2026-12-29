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
  assert.match(app, /agentArcadeApi\.getEngineServers\(/);
  assert.match(app, /\.\.\.engineModelsOf\(engines\)/);
  assert.match(app, /mergeEngineHosts\(/);
});

test('the browser preview has no engines, rather than a missing function', () => {
  assert.match(api, /async getEngineServers\(\) \{\s*return \[\];/);
});

// A Strata model is routed as 'lm-studio', so anything that printed
// "LM Studio" from the provider alone would name the wrong program.
const catalog = readFileSync(new URL('../src/lib/modelCatalog.ts', import.meta.url), 'utf8');
const closet = readFileSync(new URL('../src/components/ClosetSection.tsx', import.meta.url), 'utf8');
const cabinet = readFileSync(new URL('../src/components/ModelCabinet.tsx', import.meta.url), 'utf8');

test('failure messages name the program from its label, not from the route', () => {
  assert.doesNotMatch(app, /describeRunFailure\([^\n]*'lm-studio' \? 'LM Studio' : 'Ollama'\)/);
  assert.match(app, /describeRunFailure\(errorMessage, runtime\.providerLabel\)/);
  assert.match(app, /describeRunFailure\(raw, row\.localProviderLabel \?\? 'Ollama'\)/);
});

test('an installed row says which program holds it', () => {
  assert.match(catalog, /source: `\$\{localProviderLabel\} local`/);
  assert.match(closet, /return `In \$\{row\.localProviderLabel \?\? 'LM Studio'\}`;/);
  assert.match(cabinet, /`Manage \$\{row\.localProviderLabel \?\? 'LM Studio'\} models in \$\{row\.localProviderLabel \?\? 'LM Studio'\}`/);
  assert.match(cabinet, /`\$\{row\.displayName\} is managed in \$\{row\.localProviderLabel \?\? 'LM Studio'\}`/);
});

import { parseEnginePorts } from '../src/lib/engineHosts.ts';
const lan = readFileSync(new URL('../src/components/LanBrowser.tsx', import.meta.url), 'utf8');

test('typed ports are read from commas or spaces, junk left out', () => {
  assert.deepEqual(parseEnginePorts('18097, 9000  x 70000 18097'), [18097, 9000]);
  assert.deepEqual(parseEnginePorts(''), []);
});

test('My PC has a labelled box for other engine ports, and the app sends them', () => {
  assert.match(lan, /<label htmlFor="engine-ports">Other engine ports<\/label>/);
  assert.match(lan, /id="engine-ports"/);
  assert.match(app, /agentArcadeApi\.getEngineServers\(parseEnginePorts\(enginePortsRef\.current\)\)/);
  assert.match(app, /localStorage\.setItem\(ENGINE_PORTS_STORAGE_KEY/);
});
