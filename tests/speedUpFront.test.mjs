// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { matchCardLines, matchMeasures } from '../src/lib/matchCard.ts';
import { compareModels } from '../src/lib/modelComparison.ts';

// The 0-100 speed score is full at 50 tok/s, so on a fast card every model said
// "100". The rate measured in the run is what people compare, so it leads.

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const scores = { sobriety: 88, speed: 100, stability: 96, fit: 90, total: 93 };
const speedOf = (score) => matchMeasures(score).find((measure) => measure.label === 'Speed');

test('the speed behind a Match score is the measured rate', () => {
  assert.equal(speedOf({ ...scores, tokensPerSecond: 108.6 }).shown, '109 tok/s');
  assert.equal(speedOf({ ...scores, tokensPerSecond: 8.24 }).shown, '8.2 tok/s');
  assert.equal(speedOf({ ...scores, tokensPerSecond: 108.6 }).value, 100, 'bars still fill from the score');
});

test('a score saved without a rate keeps its speed score and invents nothing', () => {
  assert.equal(speedOf(scores).shown, undefined);
  assert.equal(speedOf(scores).value, 100);
});

test('the saved picture carries the rate too', () => {
  const lines = matchCardLines({
    score: { ...scores, model: 'gemma4:12b', grade: 'A', completedAt: '2026-12-29T12:00:00Z', tokensPerSecond: 63.7 },
    appVersion: '0.14.0',
  });
  assert.equal(lines.subScores.find((sub) => sub.label === 'Speed').shown, '64 tok/s');
});

const side = (name, score) => ({
  row: { displayName: name, sizeGb: 5 }, score, fits: true, fitLabel: 'Good fit', installed: true, maker: 'Someone',
});
const speedRow = (left, right) => compareModels(side('a:1b', left), side('b:1b', right), String).find((row) => row.label === 'Speed');

test('two fast models are told apart by rate, where their speed scores tie', () => {
  const row = speedRow({ ...scores, tokensPerSecond: 64 }, { ...scores, tokensPerSecond: 186.9 });
  assert.deepEqual([row.left, row.right, row.advantage], ['64 tok/s', '187 tok/s', 'right']);
  const same = speedRow({ ...scores, tokensPerSecond: 64.1 }, { ...scores, tokensPerSecond: 64.3 });
  assert.equal(same.advantage, null, 'equal as shown is not a win');
});

test('a rate is never compared with a score', () => {
  const row = speedRow({ ...scores, tokensPerSecond: 64 }, { ...scores, speed: 70 });
  assert.deepEqual([row.left, row.right], ['100', '70']);
  const untested = speedRow({ ...scores, tokensPerSecond: 64 }, undefined);
  assert.deepEqual([untested.left, untested.right, untested.advantage], ['64 tok/s', 'Not tested', null]);
});

test('no ranking lists the speed score beside the rate', () => {
  for (const file of ['SpeedDatePanel', 'UtilityPanel', 'CodingBoard', 'RunReportModal']) {
    assert.doesNotMatch(read(`components/${file}.tsx`), /\.speed\)?\} speed/, file);
  }
});

test('Simple Mode shows each contestant\'s rate, and the winner\'s large', () => {
  const wizard = read('components/SimpleWizard.tsx');
  assert.match(wizard, /className="sw-scoreboard-rate"/);
  assert.match(wizard, /className="sw-winner-rate"/);
  assert.equal(read('App.tsx').match(/rate: formatThroughput\(score\)/g)?.length, 2, 'both ways a chat lineup is listed');
});
