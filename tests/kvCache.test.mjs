// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// Ollama's KV cache: reading which one it runs, and the 8-bit cache tip
// where chat room is short.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const { kvCacheFromLog, ollamaServerLog, readOllamaKvCache } = require('../electron/ollamaSettings.cjs');
const { gradeModel } = await import('../src/lib/modelGrade.ts');
const { kvCacheSteps, roundWords } = await import('../src/lib/kvCacheTip.ts');
const { catalogRows, formatTable, rankModels, toJson } = await import('../cli/fitCheck.ts');

// The shape of Ollama 0.40's lines, as its Windows server.log writes them.
const config = (kv) => `time=2026-12-22T14:40:12.194-08:00 level=INFO source=routes.go:2117 msg="server config" env="map[CUDA_VISIBLE_DEVICES: OLLAMA_CONTEXT_LENGTH:0 OLLAMA_FLASH_ATTENTION:false OLLAMA_HOST:http://127.0.0.1:11434 OLLAMA_KEEP_ALIVE:5m0s OLLAMA_KV_CACHE_TYPE:${kv} OLLAMA_LLM_LIBRARY: OLLAMA_MODELS:D:\\\\ollama-models ROCR_VISIBLE_DEVICES:]"`;
const load = (type) => `llama_kv_cache: size =  256.00 MiB (  2048 cells,  32 layers,  1/1 seqs), K (${type}):  128.00 MiB, V (${type}):  128.00 MiB`;

test('the cache comes from the newest load, else the setting Ollama started with', () => {
  assert.deepEqual(kvCacheFromLog(config('')), { type: 'f16', source: 'settings' }, 'empty is the f16 default');
  assert.deepEqual(kvCacheFromLog(config('q8_0')), { type: 'q8_0', source: 'settings' });
  assert.deepEqual(kvCacheFromLog(config('Q4_0')), { type: 'q4_0', source: 'settings' });
  assert.deepEqual(kvCacheFromLog(config('bogus')), { type: 'f16', source: 'settings' }, 'Ollama runs f16 for a type it does not know');
  assert.deepEqual(kvCacheFromLog([config(''), load('f16'), 'other lines', load('q8_0')].join('\n')), { type: 'q8_0', source: 'loaded' });
  // Set to q8_0, but the model could not use it: what ran wins.
  assert.deepEqual(kvCacheFromLog([config('q8_0'), load('f16')].join('\n')), { type: 'f16', source: 'loaded' });
  // A load from before the last restart says nothing about the server now.
  assert.deepEqual(kvCacheFromLog([config(''), load('q8_0'), config('')].join('\n')), { type: 'f16', source: 'settings' });
  assert.equal(kvCacheFromLog('no settings line here'), null);
  assert.equal(kvCacheFromLog(''), null);
});

test('the log is found where Ollama writes it, and a big one is read at both ends', async () => {
  assert.equal(ollamaServerLog({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' } }), 'C:\\Users\\a\\AppData\\Local\\Ollama\\server.log');
  assert.equal(ollamaServerLog({ platform: 'darwin', homedir: '/Users/a' }), '/Users/a/.ollama/logs/server.log');
  assert.equal(ollamaServerLog({ platform: 'linux', homedir: '/home/a' }), null);

  const dir = mkdtempSync(join(tmpdir(), 'rigmatch-kv-'));
  try {
    // A real file, so the folders follow this machine's own layout: Windows
    // paths on a Windows runner, the Mac one elsewhere.
    const windows = process.platform === 'win32';
    const folder = windows ? join(dir, 'Ollama') : join(dir, '.ollama', 'logs');
    require('node:fs').mkdirSync(folder, { recursive: true });
    // 2 MB of chatter between the settings line and the newest load.
    writeFileSync(join(folder, 'server.log'), [config(''), 'x'.repeat(2 * 1024 * 1024), load('q8_0'), ''].join('\n'));
    const where = windows ? { platform: 'win32', env: { LOCALAPPDATA: dir } } : { platform: 'darwin', homedir: dir };
    assert.deepEqual(await readOllamaKvCache(where), { type: 'q8_0', source: 'loaded' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no log: the Linux service, then RigMatch\'s own environment, then Ollama\'s default', async () => {
  const missing = async () => { throw new Error('ENOENT'); };
  const service = (output, error = null) => async () => ({ output, error });
  assert.deepEqual(
    await readOllamaKvCache({ platform: 'linux', env: {}, run: service('"OLLAMA_HOST=0.0.0.0" OLLAMA_KV_CACHE_TYPE=q8_0') }),
    { type: 'q8_0', source: 'service' },
  );
  assert.deepEqual(await readOllamaKvCache({ platform: 'linux', env: {}, run: service('OLLAMA_HOST=0.0.0.0') }), { type: 'f16', source: 'service' });
  assert.deepEqual(
    await readOllamaKvCache({ platform: 'linux', env: { OLLAMA_KV_CACHE_TYPE: 'q4_0' }, run: service('', 'Unit ollama.service could not be found.') }),
    { type: 'q4_0', source: 'environment' },
  );
  assert.deepEqual(await readOllamaKvCache({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\x' }, readText: missing }), { type: 'f16', source: 'default' });
});

test('where chat room is short, the grade gives both figures and says the 8-bit cache doubles it', () => {
  // A 14B model on a 12 GB card leaves 1.5 GB: about 6,000 words of chat.
  const row = { name: 'qwen3:14b-q5', displayName: 'qwen3:14b-q5', params: '14B', sizeGb: 10.5 };
  const f16 = gradeModel(row, { vramGb: 12 });
  assert.ok(f16.chatWords > 5000 && f16.chatWords < 6500, String(f16.chatWords));
  assert.ok(Math.abs(f16.chatWords8bit - f16.chatWords * 2) <= 1, 'each figure is rounded on its own');
  assert.match(f16.summary, /little room left for long chats, about twice as much with the 8-bit cache/);

  // Already on the 8-bit cache: the room is the doubled figure, and no tip.
  const q8 = gradeModel(row, { vramGb: 12, kvCache: 'q8_0' });
  assert.ok(Math.abs(q8.chatWords - f16.chatWords8bit) <= 1);
  assert.equal(q8.chatWords8bit, null);
  assert.ok(q8.points >= f16.points);
  assert.doesNotMatch(q8.summary, /8-bit/);

  // Plenty of room: no tip. On the processor: no figure at all.
  const roomy = gradeModel({ ...row, params: '3B', sizeGb: 2 }, { vramGb: 12 });
  assert.equal(roomy.chatWords8bit, null);
  assert.ok(roomy.chatWords > 6500);
  assert.equal(gradeModel({ ...row, params: '3B', sizeGb: 2 }, { vramGb: 0 }).chatWords, null);
});

test('the setting, per platform, and word counts as people say them', () => {
  assert.equal(kvCacheSteps('win32').command, 'setx OLLAMA_KV_CACHE_TYPE q8_0');
  assert.equal(kvCacheSteps('darwin').command, 'launchctl setenv OLLAMA_KV_CACHE_TYPE q8_0');
  assert.match(kvCacheSteps('linux').command, /ollama\.service\.d\/kv-cache\.conf && sudo systemctl daemon-reload && sudo systemctl restart ollama$/);
  assert.equal(roundWords(6047), 6000);
  assert.equal(roundWords(1234), 1200);
  assert.equal(roundWords(20), 100);
});

test('the command-line fit check prints the tip once, with the command whole on its own line', () => {
  const card = { gpu: 'NVIDIA GeForce RTX 3060', vramGb: 8, unifiedMemory: false, ramGb: 32, platform: 'linux', arch: 'x64', source: 'detected', kvCache: 'f16' };
  const ranked = rankModels(catalogRows(), card);
  assert.ok(ranked.some((model) => model.grade.chatWords8bit), 'some model is short on chat room on an 8 GB card');
  const lines = formatTable(ranked, card, { ollamaReachable: true, all: true, columns: 80 }).split('\n');
  const at = lines.findIndex((line) => line.startsWith('Short on chat room?'));
  assert.ok(at > 0);
  assert.ok(lines.includes(kvCacheSteps('linux').command), 'unwrapped, so it copies whole');
  assert.equal(lines.filter((line) => line.startsWith('Short on chat room?')).length, 1);
  assert.equal(toJson(ranked, card).hardware.kvCache, 'f16');

  const q8 = { ...card, kvCache: 'q8_0' };
  const withQ8 = formatTable(rankModels(catalogRows(), q8), q8, { ollamaReachable: true, all: true, columns: 80 });
  assert.doesNotMatch(withQ8, /Short on chat room/);
  const lmStudio = formatTable(ranked, card, { provider: 'lm-studio', all: true, columns: 80 });
  assert.doesNotMatch(lmStudio, /Short on chat room/, 'the setting is Ollama\'s');
});
