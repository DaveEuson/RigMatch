// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// Families that ship their only size as "35b-a3b", and browser agents (2026-12-28).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const catalog = require('../electron/ollamaCatalog.cjs');
const { catalogRows, inDefaultList, rankModels } = await import('../cli/fitCheck.ts');
const { activeShare, mixtureSpillFit } = await import('../src/lib/modelGrade.ts');
const { isSpecialistModel } = await import('../src/lib/chooseLineup.ts');

const pc = (vramGb, ramGb) => ({ gpu: 'NVIDIA GeForce RTX 4070', vramGb, ramGb, unifiedMemory: false, platform: 'win32', arch: 'x64' });
const text = (sizeGb) => ({ inputs: ['text'], sizeGb });
const mixture = { badges: ['tools'], description: 'A new open model.', sizes: { latest: text(37), '35b-a3b': text(37), '35b-a3b-q4_K_M': text(37), '35b-a3b-bf16': text(114) } };

test('a family whose only size is a mixture tag is listed by that size, once', () => {
  const rows = catalogRows({ newmix: mixture });
  assert.deepEqual(rows.map((row) => row.name), ['newmix:35b-a3b']);
  assert.equal(rows[0].params, '35B');
  assert.deepEqual(rows[0].aliases, ['newmix:latest']);
});

test('a size listed both ways keeps its plain name and gets one row', () => {
  const rows = catalogRows({ both: { ...mixture, sizes: { latest: text(18), '26b': text(18), '26b-a4b': text(18), '12b': text(8) } } });
  assert.deepEqual(rows.map((row) => row.name).sort(), ['both:12b', 'both:26b']);
});

test('a plain and a mixture size that are different downloads are both listed', () => {
  const rows = catalogRows({ two: { ...mixture, sizes: { '26b': text(16), '26b-a4b': text(18) } } });
  assert.deepEqual(rows.map((row) => row.name).sort(), ['two:26b', 'two:26b-a4b']);
});

test("the app reads latest as the mixture it is", () => {
  assert.equal(catalog.latestSizeTag(mixture.sizes), '35b-a3b');
  const [row] = catalog.applyCapabilitySnapshot(
    [{ id: 'newmix:latest', name: 'newmix', tag: 'latest', params: 'Latest', sizeGb: null, pack: 'Bundled', live: false }],
    { families: { newmix: mixture } },
  );
  assert.equal(row.sizeTag, '35b-a3b');
  assert.equal(row.params, '35B');
});

test('the December mixtures spill into 64 GB of system memory on a 12 GB card, and not into 16 GB', () => {
  const find = (ramGb, name) => rankModels(catalogRows(), pc(12, ramGb)).find((model) => model.row.name === name);
  for (const name of ['qwen4:35b-a3b', 'inkling-2-mini:26b-a5b', 'flint-1.1:40b-a2b', 'flint:40b']) {
    const model = find(64, name);
    assert.ok(model, `${name} is listed`);
    assert.equal(model.grade.fit.tone, 'tight', name);
    assert.notEqual(model.grade.letter, 'F', name);
  }
  assert.equal(find(16, 'qwen4:35b-a3b').grade.letter, 'F');
  assert.equal(find(64, 'muse-glimmer-1.5:30b').grade.letter, 'F', 'a dense model too big for the card is still too big');
});

test('flint:40b runs 2.5B of its 40B', () => {
  assert.equal(activeShare('flint:40b', 40), 2.5 / 40);
  assert.equal(mixtureSpillFit({ name: 'flint:40b', params: '40B', sizeGb: 21.4 }, pc(12, 64))?.tone, 'tight');
});

test('a browser agent is a specialist and stays out of the default list', () => {
  assert.equal(isSpecialistModel('molmoweb2:9b'), true);
  assert.equal(isSpecialistModel('molmo3:8b'), false, 'the vision model it is named after still chats');
  const listed = rankModels(catalogRows(), pc(12, 64)).filter(inDefaultList).map((model) => model.row.name);
  assert.deepEqual(listed.filter((name) => name.startsWith('molmoweb2')), []);
  assert.ok(listed.some((name) => name.startsWith('gemma4')), 'ordinary models are still there');
});

test('the lookup table inside qwen4 is not counted as read for each word', () => {
  // RTX 4070 12 GB, 64 GB of RAM, Ollama 0.40.26 on 2026-12-28: a median of
  // 34 tok/s over six answers. 13.1 of its 34.5 GB is per_layer_token_embd, a
  // table a word takes a few rows of. Counted whole, the estimate was 10.
  const speed = (name, vramGb) => rankModels(catalogRows(), pc(vramGb, 64)).find((model) => model.row.name === name).grade.tokensPerSecond;
  const qwen4 = speed('qwen4:35b-a3b', 12);
  assert.ok(qwen4 >= 34 / 2 && qwen4 <= 34 * 1.2, `within reach of the measured 34: ${qwen4}`);
  assert.ok(speed('qwen4:35b-a3b', 24) <= speed('qwen3:30b', 24), 'slower than the smaller mixture a 24 GB card holds whole');
});

test('the table still has to be held, so the fit does not change', () => {
  const qwen4 = catalogRows().find((row) => row.name === 'qwen4:35b-a3b');
  assert.equal(mixtureSpillFit(qwen4, pc(12, 16)), null);
  assert.match(mixtureSpillFit(qwen4, pc(12, 64)).label, /34\.5 GB/);
});
