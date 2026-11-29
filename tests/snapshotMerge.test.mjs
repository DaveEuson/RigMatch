// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isEmptyRecord, listingLooksWrong, mergeSnapshot } from '../scripts/snapshotMerge.mjs';
import { MODEL_LIST_LIMIT, mergeModelRows } from '../src/lib/modelCatalog.ts';

/**
 * The 0.11.3 bug scan (2026-11-28): a full run of the snapshot script started
 * from an empty list, wrote only the families that answered, renewed the date
 * and exited 1 after the file was written. The reviewer's stubbed run shrank
 * 273 families to 2.
 */

const record = (description = 'A model.', sizes = { latest: { inputs: ['text'], sizeGb: 4 } }) => ({ badges: [], description, sizes });
const previous = { generatedAt: '2026-11-19T17:11:23.573Z', families: { alpha: record('Alpha.'), beta: record('Beta.'), gone: record('Gone.') } };
const now = '2026-12-05T10:00:00.000Z';

test('a family that failed keeps its old record, and the date does not move', () => {
  const merged = mergeSnapshot({ previous, fresh: { alpha: record('Alpha, newer.') }, failed: ['beta'], listed: new Set(['alpha', 'beta']), now });
  assert.deepEqual(Object.keys(merged.families), ['alpha', 'beta', 'gone'], 'nothing is dropped while a family is missing');
  assert.equal(merged.families.alpha.description, 'Alpha, newer.', 'the family that answered is updated');
  assert.equal(merged.families.beta.description, 'Beta.', 'the one that did not keeps what it had');
  assert.equal(merged.generatedAt, previous.generatedAt);
});

test('a full run in which every family answered renews the date and drops a family that has left', () => {
  const merged = mergeSnapshot({ previous, fresh: { alpha: record('Alpha.'), beta: record('Beta.'), delta: record('Delta.') }, failed: [], listed: new Set(['alpha', 'beta', 'delta']), now });
  assert.deepEqual(Object.keys(merged.families), ['alpha', 'beta', 'delta']);
  assert.equal(merged.generatedAt, now);
});

test('a run over named families adds or updates them and leaves the rest and the date alone', () => {
  const merged = mergeSnapshot({ previous, fresh: { zeta: record('Zeta.') }, failed: [], listed: null, now });
  assert.deepEqual(Object.keys(merged.families), ['alpha', 'beta', 'gone', 'zeta']);
  assert.equal(merged.generatedAt, previous.generatedAt);
});

test('the first run has no file to keep and is dated now; the families are written in order', () => {
  const merged = mergeSnapshot({ previous: null, fresh: { b: record(), a: record(), 'x/c': record() }, failed: [], listed: new Set(['a', 'b', 'x/c']), now });
  assert.deepEqual(Object.keys(merged.families), ['a', 'b', 'x/c']);
  assert.equal(merged.generatedAt, now);
});

test('a page that parsed to nothing is not a record, and a listing that lost most families is refused', () => {
  assert.equal(isEmptyRecord({ badges: [], description: '', sizes: {} }), true, 'an error page that answered 200');
  assert.equal(isEmptyRecord({ badges: ['tools'], description: '', sizes: {} }), true, 'a badge alone is not a page');
  assert.equal(isEmptyRecord(record('A model.', {})), false, 'a cloud-only family has a description and no local size');
  assert.equal(isEmptyRecord({ badges: [], description: '', sizes: { latest: {} } }), false);
  assert.equal(isEmptyRecord(null), true);

  assert.equal(listingLooksWrong(273, 12), true, 'ollama.com changed its markup');
  assert.equal(listingLooksWrong(273, 300), false);
  assert.equal(listingLooksWrong(273, 230), false, 'a handful of families leaving is ordinary');
  assert.equal(listingLooksWrong(0, 5), false, 'no file yet');
});

test('the shipped snapshot is in the order the script writes it', () => {
  const shipped = JSON.parse(readFileSync(new URL('../electron/ollamaCapabilities.json', import.meta.url), 'utf8'));
  const names = Object.keys(shipped.families);
  assert.deepEqual(names, [...names].sort());
  assert.ok(names.every((name) => !isEmptyRecord(shipped.families[name])), 'every family on file has a description or a size');
});

test('the Models list has room for every row the snapshot can give it, and keeps installed models first', () => {
  const shipped = JSON.parse(readFileSync(new URL('../electron/ollamaCapabilities.json', import.meta.url), 'utf8'));
  // The most rows the list could be asked for: every family expanded to its sizes, 18 at most (OLLAMA_FAMILY_TAG_LIMIT).
  const ceiling = Object.values(shipped.families).reduce((rows, family) => rows + Math.min(18, Math.max(1, Object.keys(family.sizes ?? {}).length)), 0);
  assert.ok(ceiling < MODEL_LIST_LIMIT * 0.8, `the snapshot can make ${ceiling} rows and the list stops at ${MODEL_LIST_LIMIT}; raise the limit before it is reached`);

  const entry = (index) => ({ id: `fam${index}:latest`, name: `fam${index}`, tag: 'latest', params: '7B', sizeGb: 4, pack: 'Live Latest', source: 'Ollama library', live: true });
  const installed = { name: 'mine:1b', model: 'mine:1b', sizeGb: 1, provider: 'ollama' };
  const rows = mergeModelRows(Array.from({ length: MODEL_LIST_LIMIT + 50 }, (_, index) => entry(index)), [installed]);
  assert.equal(rows.length, MODEL_LIST_LIMIT, 'cut at the limit');
  assert.equal(rows[0].displayName, 'mine:1b', 'an installed model is never the one cut');
});
