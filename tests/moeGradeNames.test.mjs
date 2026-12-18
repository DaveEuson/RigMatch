// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
// A mixture of experts graded under another name than its size's: Ollama's
// "latest" (gpt-oss:latest is gpt-oss:20b) and LM Studio or Hugging Face names
// (openai/gpt-oss-20b). Both were graded as dense models, "Too big" on an 8 GB
// card where gpt-oss:20b is a C (bug scan 2026-12-15, findings 6 and 7).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const catalog = require('../electron/ollamaCatalog.cjs');
const snapshot = require('../electron/ollamaCapabilities.json');
const { mergeModelRows } = await import('../src/lib/modelCatalog.ts');
const { activeShare, gradeRow, mixtureSpillFit } = await import('../src/lib/modelGrade.ts');

const card8 = { vramGb: 8, unifiedMemory: false, ramGb: 32, gpu: 'NVIDIA GeForce RTX 4060' };

/** The Models list's rows for these families, as the app builds them from the snapshot, graded as App.tsx grades them. */
function gradedRows(families, installed = [], hardware = card8) {
  const entries = families.map((name) => ({ id: `${name}:latest`, name, tag: 'latest', params: 'Unknown', sizeGb: null, pack: 'Live Family', source: 'Ollama library', live: true }));
  const rows = mergeModelRows(catalog.catalogSizesInGiB(catalog.applyCapabilitySnapshot(entries, snapshot)), installed);
  return Object.fromEntries(rows.map((row) => {
    const spill = mixtureSpillFit(row, hardware);
    const graded = spill ? { ...row, fitOverride: spill } : row;
    return [row.displayName, { row: graded, grade: gradeRow(graded, hardware, {}) }];
  }));
}

test('latest is the size with the same download', () => {
  const sizesOf = (family) => snapshot.families[family].sizes;
  assert.equal(catalog.latestSizeTag(sizesOf('gpt-oss')), '20b');
  assert.equal(catalog.latestSizeTag(sizesOf('mixtral')), '8x7b');
  assert.equal(catalog.latestSizeTag(sizesOf('gemma4')), 'e4b');
  assert.equal(catalog.latestSizeTag(sizesOf('qwen3')), '8b', 'a dense latest is found too, and stays dense');
  assert.equal(catalog.latestSizeTag({ latest: { sizeGb: 5 }, '8b-q4_K_M': { sizeGb: 5 } }), null, 'only a tag that names a size');
  assert.equal(catalog.latestSizeTag({ latest: { sizeGb: 5 }, '8b': { sizeGb: 5, cloudOnly: true } }), null, 'never a cloud size');
  assert.equal(catalog.latestSizeTag({ '8b': { sizeGb: 5 } }), null, 'no latest');
});

test('a latest row carries its size from the snapshot and from the live page', () => {
  const [latest] = catalog.applyCapabilitySnapshot(
    [{ id: 'gpt-oss:latest', name: 'gpt-oss', tag: 'latest', params: 'Unknown', sizeGb: null, pack: 'Live Family', source: 'Ollama library', live: true }],
    snapshot,
  ).filter((row) => row.tag === 'latest');
  assert.equal(latest.sizeTag, '20b');
  assert.equal(latest.params, '20B', 'the size names the parameters "latest" does not');

  const page = ['latest', '20b', '120b'].map((tag) => `<a href="/library/gpt-oss:${tag}">gpt-oss:${tag}</a><p>${tag === '120b' ? '65GB' : '14GB'} · 128K context window · Text · 1 month ago</p>`).join('\n');
  const live = Object.fromEntries(catalog.parseOllamaFamilyRows('gpt-oss', page).map((row) => [row.tag, row]));
  assert.equal(live.latest.sizeTag, '20b');
  assert.equal(live.latest.params, '20B');
  assert.equal(live['20b'].sizeTag, undefined, 'only latest carries it');
});

test('gpt-oss:latest and other mixtures under latest grade as their size does', () => {
  const rows = gradedRows(['gpt-oss', 'qwen3-coder', 'mixtral', 'nemotron-3-super']);
  for (const [latest, size] of [
    ['gpt-oss:latest', 'gpt-oss:20b'],
    ['qwen3-coder:latest', 'qwen3-coder:30b'],
    ['mixtral:latest', 'mixtral:8x7b'],
    ['nemotron-3-super:latest', 'nemotron-3-super:120b'],
  ]) {
    const [a, b] = [rows[latest].grade, rows[size].grade];
    assert.deepEqual([a.letter, a.tokensPerSecond, a.fit.label], [b.letter, b.tokensPerSecond, b.fit.label], `${latest} as ${size}`);
  }
  assert.equal(rows['gpt-oss:latest'].grade.letter, 'C', 'RAM assist on 8 GB, as gpt-oss:20b');

  // What `ollama pull gpt-oss` installs, with Ollama's own parameter count.
  const installed = gradedRows(['gpt-oss'], [{ name: 'gpt-oss:latest', model: 'gpt-oss:latest', sizeGb: 12.8, parameterSize: '20.9B', quantization: 'MXFP4', capabilities: ['completion', 'tools', 'thinking'] }]);
  assert.equal(installed['gpt-oss:latest'].row.installed, true);
  assert.equal(installed['gpt-oss:latest'].grade.letter, 'C');
  assert.match(installed['gpt-oss:latest'].grade.fit.label, /^RAM assist/);
});

test('a dense latest is still dense', () => {
  const rows = gradedRows(['qwen3', 'llama3.2']);
  assert.deepEqual(rows['qwen3:latest'].grade, rows['qwen3:8b'].grade);
  assert.deepEqual(rows['llama3.2:latest'].grade, rows['llama3.2:3b'].grade);
});

test('LM Studio and Hugging Face names find the mixture their weights are', () => {
  for (const name of ['openai/gpt-oss-20b', 'hf.co/unsloth/gpt-oss-20b-GGUF:F16', 'lmstudio-community/gpt-oss-20b-GGUF']) {
    assert.ok(activeShare(name, 20.9) < 0.2, name);
  }
  assert.ok(activeShare('qwen/qwen3-coder-30b', 30.5) < 0.15, 'qwen3-coder:30b');
  // Dense weights stay dense, and a family-only entry is not matched by prefix.
  for (const name of ['lmstudio-community/qwen3-8b', 'meta-llama/llama-3.1-8b-instruct', 'google/gemma4-12b-it', 'hf.co/bartowski/Mistral-7B-GGUF:Q4_K_M']) {
    assert.equal(activeShare(name, 8), 1, name);
  }

  const lmStudio = { name: 'openai/gpt-oss-20b', displayName: 'openai/gpt-oss-20b', params: '20B', sizeGb: 11.3, capabilities: ['completion', 'tools'] };
  const spill = mixtureSpillFit(lmStudio, card8);
  assert.ok(spill, 'RAM assist, as Ollama\'s copy');
  assert.equal(gradeRow({ ...lmStudio, fitOverride: spill }, card8, {}).letter, 'C');
});
