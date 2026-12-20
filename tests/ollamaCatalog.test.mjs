// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseOllamaFamilyRows,
  parseSizeToGb,
  parseSizeRangeGb,
  buildSizesFromRange,
  decimalGbToGiB,
  catalogSizesInGiB,
  inferParamsFromTag,
  inferParamsFromModelName,
  sortOllamaFamilyRows,
  isValidOllamaTag,
  isValidOllamaName,
  extractOllamaNamespaceModels,
} = require('../electron/ollamaCatalog.cjs');

// A trimmed-down shape of the Ollama library tags page: each tag row is an
// anchor to /library/<name>:<tag> followed by that tag's own size. The 4b row
// (2.8 GB) deliberately sits immediately before the 30b row (22 GB) — this is
// the layout that produced issue #6.
function tagsHtml(name, tags) {
  return tags
    .map((t) => `<div class="row"><a href="/library/${name}:${t.tag}">${t.tag}</a><span class="text-neutral-500">${t.size} · 128K context · 3 days ago</span></div>`)
    .join('\n');
}

test('parseOllamaFamilyRows: each tag keeps its own size (issue #6 regression)', () => {
  const html = tagsHtml('nemotron-3-nano', [
    { tag: 'latest', size: '22GB' },
    { tag: '4b', size: '2.8GB' },
    { tag: '30b', size: '22GB' },
  ]);
  const rows = parseOllamaFamilyRows('nemotron-3-nano', html);
  const byTag = Object.fromEntries(rows.map((r) => [r.tag, r.sizeGb]));

  assert.equal(byTag['4b'], 2.8, '4b keeps its own 2.8 GB');
  assert.equal(byTag['30b'], 22, '30b must not inherit the 4b tag size — it is 22 GB');
});

test('parseOllamaFamilyRows: does not bleed a neighbor size when a row lacks its own size', () => {
  // The 30b row has no size text of its own; it must resolve to null rather than
  // borrowing the following tag's 2.8 GB.
  const html = [
    '<div class="row"><a href="/library/foo:30b">30b</a><span>128K context · 3 days ago</span></div>',
    '<div class="row"><a href="/library/foo:4b">4b</a><span>2.8GB · 128K context · 3 days ago</span></div>',
  ].join('\n');
  const rows = parseOllamaFamilyRows('foo', html);
  const byTag = Object.fromEntries(rows.map((r) => [r.tag, r.sizeGb]));

  assert.equal(byTag['30b'], null, '30b has no size text, so sizeGb is null (not the 4b size)');
  assert.equal(byTag['4b'], 2.8);
});

test('parseOllamaFamilyRows: dedupes tags, tags latest, and marks rows live', () => {
  const html = tagsHtml('llama3.2', [
    { tag: 'latest', size: '2.0GB' },
    { tag: '3b', size: '2.0GB' },
    { tag: '3b', size: '2.0GB' }, // duplicate link — should collapse
    { tag: '1b', size: '1.3GB' },
  ]);
  const rows = parseOllamaFamilyRows('llama3.2', html);

  assert.equal(rows.filter((r) => r.tag === '3b').length, 1, 'duplicate tag collapses');
  assert.equal(rows[0].tag, 'latest', 'latest sorts first');
  assert.ok(rows.every((r) => r.live === true && r.source === 'Ollama library'));
  assert.equal(rows.find((r) => r.tag === '1b').params, '1B');
});

test('parseSizeToGb: parses GB, converts MB, and rejects missing/garbage', () => {
  assert.equal(parseSizeToGb('22GB · 128K'), 22);
  assert.equal(parseSizeToGb('2.8 GB'), 2.8);
  assert.equal(parseSizeToGb('512MB'), 0.5); // decimal, as the page writes it
  assert.equal(parseSizeToGb('960MB'), 1);
  assert.equal(parseSizeToGb('128K context, no size'), null);
  assert.equal(parseSizeToGb(''), null);
  assert.equal(parseSizeToGb(null), null);
});

test('catalog sizes reach the app in GiB, the unit of installed copies and graphics memory', () => {
  // qwen2.5:7b: ollama.com lists 4.7GB; Ollama reports the installed copy as
  // 4,683,087,332 bytes, which the app shows as 4.4 (bytes / 1024³). Left
  // as listed, the row said 4.7 until the download finished.
  assert.equal(decimalGbToGiB(4.7), 4.4);
  assert.equal(Math.round((4683087332 / 1024 ** 3) * 10) / 10, 4.4);
  assert.equal(decimalGbToGiB(20), 18.6);
  const [listed, unsized, nulled] = catalogSizesInGiB([
    { id: 'qwen2.5:7b', sizeGb: 4.7, tag: '7b' },
    { id: 'x/new:latest', tag: 'latest' },
    { id: 'family:latest', sizeGb: null },
  ]);
  assert.deepEqual(listed, { id: 'qwen2.5:7b', sizeGb: 4.4, tag: '7b' });
  assert.equal(unsized.sizeGb, undefined);
  assert.equal(nulled.sizeGb, null);
});

test('inferParamsFromTag / inferParamsFromModelName', () => {
  assert.equal(inferParamsFromTag('30b'), '30B');
  assert.equal(inferParamsFromTag('3.8b-instruct'), '3.8B');
  assert.equal(inferParamsFromTag('270m'), '270M');
  assert.equal(inferParamsFromTag('latest'), 'Latest');
  // Experts share their attention layers: 8x7b is 46.7B in all, not 7B or 56B.
  assert.equal(inferParamsFromTag('8x7b'), '47B');
  assert.equal(inferParamsFromTag('8x22b'), '141B');
  assert.equal(inferParamsFromTag('16x17b'), '109B');
  assert.equal(inferParamsFromTag('4x3b'), '10B', 'an unlisted mixture: 80% of the product');
  assert.equal(inferParamsFromTag('weird'), 'Unknown');
  // Given the download, a count it outweighs by more than 8 bytes a parameter is something else.
  assert.equal(inferParamsFromTag('1m', 4.5), 'Unknown', 'internlm2:1m is a 7B with a 1M-token context');
  assert.equal(inferParamsFromTag('7b', 4.5), '7B');
  assert.equal(inferParamsFromTag('270m', 0.3), '270M');
  assert.equal(inferParamsFromTag('30m', 0.1), '30M', 'a size rounded up to 0.1 GB is not held against a tiny model');
  assert.equal(inferParamsFromTag('1b', 3.3), '1B', 'a full-precision 1B (granite4:1b) keeps its count');

  assert.equal(inferParamsFromModelName('qwen2.5:7b'), '7B');
  assert.equal(inferParamsFromModelName('nemotron-3-nano:30b'), '30B');
  assert.equal(inferParamsFromModelName('mystery-model'), null);
});

test('sortOllamaFamilyRows: latest first, then smallest size, then tag name', () => {
  const sorted = sortOllamaFamilyRows([
    { tag: '30b', sizeGb: 22 },
    { tag: 'latest', sizeGb: 5 },
    { tag: '4b', sizeGb: 2.8 },
    { tag: 'special', sizeGb: null },
  ]);
  assert.deepEqual(sorted.map((r) => r.tag), ['latest', '4b', '30b', 'special']);
});

test('isValidOllamaTag rejects path-traversal / injection shapes', () => {
  assert.equal(isValidOllamaTag('30b'), true);
  assert.equal(isValidOllamaTag('q4_K_M'), true);
  assert.equal(isValidOllamaTag('../etc'), false);
  assert.equal(isValidOllamaTag('a b'), false);
  assert.equal(isValidOllamaTag(''), false);
});

test('isValidOllamaName allows the "x/" namespace but no other slash shapes', () => {
  assert.equal(isValidOllamaName('llama3.2'), true);
  assert.equal(isValidOllamaName('x/flux2-klein'), true);
  assert.equal(isValidOllamaName('x/z-image-turbo'), true);
  assert.equal(isValidOllamaName('y/flux2-klein'), false, 'only the x/ namespace is allowed');
  assert.equal(isValidOllamaName('x/../etc'), false);
  assert.equal(isValidOllamaName('a/b/c'), false, 'only one namespace level is allowed');
});

test('parseOllamaFamilyRows: "x/" namespace models parse from /x/<name>:<tag>, not /library/', () => {
  const html = [
    '<div class="row"><a href="/x/flux2-klein:latest">latest</a><span>5.7GB · - context window</span></div>',
    '<div class="row"><a href="/x/flux2-klein:9b">9b</a><span>12GB · - context window</span></div>',
    // A same-named /library/ link should not be picked up for the namespaced family.
    '<div class="row"><a href="/library/flux2-klein:decoy">decoy</a><span>1GB</span></div>',
  ].join('\n');
  const rows = parseOllamaFamilyRows('x/flux2-klein', html);
  const byTag = Object.fromEntries(rows.map((r) => [r.tag, r.sizeGb]));

  assert.equal(rows.length, 2);
  assert.equal(byTag['latest'], 5.7);
  assert.equal(byTag['9b'], 12);
  assert.ok(rows.every((r) => r.name === 'x/flux2-klein'));
});

test('extractOllamaNamespaceModels: finds /x/<name> links, skips /tags sub-paths and dupes', () => {
  const html = [
    '<a href="/x/flux2-klein">flux2-klein</a>',
    '<a href="/x/flux2-klein/tags">tags</a>', // must not be picked up as a model named "flux2-klein/tags"
    '<a href="/x/flux2-klein">flux2-klein</a>', // duplicate link — should collapse
    '<a href="/x/z-image-turbo">z-image-turbo</a>',
    '<a href="/library/llama3.2">llama3.2</a>', // regular library link — not this namespace
  ].join('\n');
  const models = extractOllamaNamespaceModels(html);

  assert.deepEqual(models.map((m) => m.name).sort(), ['x/flux2-klein', 'x/z-image-turbo']);
  assert.ok(models.every((m) => m.pulls === null));
});

test('parseSizeRangeGb: both ends of a row that lists two sizes, and null for a row with one', () => {
  assert.deepEqual(parseSizeRangeGb('gemma4:e4b 6.6GB - 9.5GB · 128K context window'), [6.6, 9.5]);
  assert.deepEqual(parseSizeRangeGb('16GB - 19GB'), [16, 19]);
  assert.deepEqual(parseSizeRangeGb('815MB - 1.2GB'), [0.8, 1.2]);
  assert.equal(parseSizeRangeGb('7.5GB · 128K context window'), null);
  assert.equal(parseSizeRangeGb('gemma4:cloud - · 256K context window'), null, 'a cloud row has a dash and no size');
  assert.equal(parseSizeRangeGb(null), null);
});

test('buildSizesFromRange: the registry names the GGUF end, else the MLX twin names its own, else both get the bigger', () => {
  // gemma4:e4b lists "6.6GB - 9.5GB" and is 6.58 GB as GGUF, so a Mac gets the 9.5.
  assert.deepEqual(buildSizesFromRange([6.6, 9.5], { ggufGb: 6.58 }), { sizeGb: 6.6, appleSizeGb: 9.5 });
  // gemma4:26b lists "16GB - 19GB" and is 18.73 GB as GGUF. Read as "the first
  // figure", a PC was told 16; its "-mlx" twin (18) is neither end.
  assert.deepEqual(buildSizesFromRange([16, 19], { ggufGb: 18.73, mlxGb: 18 }), { sizeGb: 19, appleSizeGb: 16 });
  // With no registry, gemma4:12b's "-mlx" twin is 7.7, so the 8.0 is the PC's.
  assert.deepEqual(buildSizesFromRange([7.7, 8], { mlxGb: 7.7 }), { sizeGb: 8, appleSizeGb: 7.7 });
  assert.deepEqual(buildSizesFromRange([6.6, 9.5], { mlxGb: 9.5 }), { sizeGb: 6.6, appleSizeGb: 9.5 });
  // Nothing says which is which: both get the size that is safe to plan for.
  assert.deepEqual(buildSizesFromRange([16, 19], { mlxGb: 18 }), { sizeGb: 19, appleSizeGb: 19 });
  assert.deepEqual(buildSizesFromRange([16, 19], { ggufGb: 12 }), { sizeGb: 19, appleSizeGb: 19 }, 'a registry size that is neither end is not believed');
  assert.deepEqual(buildSizesFromRange([16, 19]), { sizeGb: 19, appleSizeGb: 19 });
});

test('catalogSizesInGiB: an Apple chip is given the size of its own build, and no row keeps the spare one', () => {
  const rows = [{ id: 'gemma4:e4b', sizeGb: 6.6, appleSizeGb: 9.5 }, { id: 'qwen3:8b', sizeGb: 5.2 }, { id: 'x:cloud', sizeGb: null }];
  assert.deepEqual(catalogSizesInGiB(rows), [{ id: 'gemma4:e4b', sizeGb: 6.1 }, { id: 'qwen3:8b', sizeGb: 4.8 }, { id: 'x:cloud', sizeGb: null }]);
  assert.deepEqual(catalogSizesInGiB(rows, { apple: true }), [{ id: 'gemma4:e4b', sizeGb: 8.8 }, { id: 'qwen3:8b', sizeGb: 4.8 }, { id: 'x:cloud', sizeGb: null }]);
});

test('a library page with no models is a failed scan, not a live one', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
  // Thrown before the result is built, so the catch keeps the last good cache or says "Bundled catalog".
  const at = main.indexOf("if (libraryModels.length === 0) throw new Error('ollama.com sent a page with no models on it');");
  assert.ok(at > 0, 'the empty-page check is in the scan');
  assert.ok(at < main.indexOf("source: 'Ollama library live scan',"), 'it runs before the scan is cached');
});
