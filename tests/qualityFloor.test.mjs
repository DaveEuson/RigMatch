// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { calculatePreciseTotal, gradeForMatchScore, CURRENT_SCORE_SCHEMA_VERSION } from '../src/lib/scoring.ts';
import { BALANCED, applyBalance, withCurrentTotal } from '../src/lib/balance.ts';
import { restoreSavedScores, restoreShow } from '../src/lib/savedHistory.ts';
import { parseStoredReports } from '../src/lib/runReports.ts';
import { RUN_HISTORY_STORAGE_KEY, readRunHistory } from '../src/lib/runHistory.ts';
import { DISPLAY_FLOOR } from '../src/lib/scoreReference.ts';

const { totalsFromPrompts } = createRequire(import.meta.url)('../electron/benchmarkTotals.cjs');

// Speed, reliability and fit are 66 of the 100 points, so a fast model that got
// every answer wrong scored 66 (a C) and one at 42% quality scored 80.3 (a B+).
const fast = (sobriety) => ({ sobriety, speed: 100, stability: 100, fit: 100, total: 0 });
const at = (sobriety) => { const total = calculatePreciseTotal(fast(sobriety)); return [total, gradeForMatchScore(total)]; };

test('below 70% answer quality the other points shrink in step', () => {
  assert.deepEqual(at(0), [0, 'D']);
  assert.deepEqual(at(35), [44.9, 'D']);
  assert.deepEqual(at(42), [53.9, 'D']);
  assert.deepEqual(at(50), [64.1, 'C']);
  assert.deepEqual(at(60), [77, 'B']);
});

test('at 70% and above the score is what it always was', () => {
  for (let q = 70; q <= 100; q += 1) {
    assert.equal(at(q)[0], Number((q * 0.34 + 32 + 18 + 16).toFixed(1)), `${q}%`);
  }
});

test('the main process reaches the same total and grade for every quality and speed', () => {
  for (let q = 0; q <= 100; q += 1) {
    for (const tokensPerSecond of [6, 17, 31, 80]) {
      const { scores } = totalsFromPrompts([{ type: 'assistant', scoredBy: 'rules', sobrietyScore: q, tokensPerSecond, elapsedMs: 900, countedRuns: 3, stableRuns: 2 }], 83);
      const shown = calculatePreciseTotal(scores);
      assert.equal(scores.total, Math.round(shown), `${q}% at ${tokensPerSecond}`);
      assert.equal(scores.grade, gradeForMatchScore(shown), `${q}% at ${tokensPerSecond}`);
    }
  }
});

test('the cut fades out toward "speed only", where quality is not meant to count', () => {
  const total = (balance) => applyBalance({ a: { ...fast(35), grade: '' } }, balance).a.preciseTotal;
  assert.equal(total(0), 100);
  assert.ok(total(0) > total(21) && total(21) > calculatePreciseTotal(fast(35)));
  // Never more than the whole cut, however far the fader goes to accuracy.
  assert.equal(total(100), Number((35 * 0.66 + 34 * 0.5).toFixed(1)));
});

const saved = (model, sobriety, extra = {}) => ({
  model, sobriety, speed: 100, stability: 100, fit: 100, total: Math.round(sobriety * 0.34 + 66),
  preciseTotal: Number((sobriety * 0.34 + 66).toFixed(1)), grade: 'B+', completedAt: '2026-12-01T00:00:00Z',
  scoreSchemaVersion: CURRENT_SCORE_SCHEMA_VERSION, ...extra,
});
const run = (model, sobriety) => {
  const { total, grade, speed, stability, fit } = saved(model, sobriety);
  return {
    model, baseUrl: 'http://localhost:11434', completedAt: '2026-12-01T00:00:00Z', elapsedMs: 1, avgTokensPerSecond: 90,
    prompts: [{ id: 'q', label: 'Q', prompt: 'q', response: 'a' }],
    scores: { total, grade, speed, sobriety, stability, fit },
  };
};

test('a saved score is totalled again, with no retest', () => {
  const next = withCurrentTotal(saved('a:7b', 42));
  assert.deepEqual([next.total, next.preciseTotal, next.grade], [54, 53.9, 'D']);
  assert.equal(next.scoreSchemaVersion, CURRENT_SCORE_SCHEMA_VERSION);
  assert.equal(next.sobriety, 42);
  assert.deepEqual(withCurrentTotal(next), next);
});

test('a saved score the rule does not touch is left exactly as it was', () => {
  const good = saved('a:7b', 70);
  assert.equal(withCurrentTotal(good), good);
  // Saved before one of the four was kept: there is nothing to total.
  const old = { ...saved('a:7b', 42), stability: undefined };
  assert.equal(withCurrentTotal(old), old);
});

test('opening the app re-totals the saved scores and their answers', () => {
  const restored = restoreSavedScores({ benchmark: run('a:7b', 42), benchmarkByModel: { 'a:7b': run('a:7b', 42) }, modelScores: { 'a:7b': saved('a:7b', 42) } });
  assert.equal(restored.modelScores['a:7b'].preciseTotal, 53.9);
  assert.equal(restored.benchmark.scores.grade, 'D');
  assert.equal(Object.values(restored.benchmarkByModel)[0].scores.total, 54);
});

test('a past show and its report are ranked again, and the crown follows', () => {
  // 42% at full speed beat 75% at a slow one, 80.3 to 75.5.
  const results = [saved('quick:1b', 42), saved('careful:8b', 75, { speed: 50, total: 76, preciseTotal: 75.5, grade: 'B' })];
  const show = restoreShow({ winner: 'quick:1b', results });
  assert.equal(show.winner, 'careful:8b');
  assert.deepEqual(show.results.map((r) => [r.model, r.preciseTotal]), [['careful:8b', 75.5], ['quick:1b', 53.9]]);

  const [report] = parseStoredReports([{ id: 'r', completedAt: 'x', winner: 'quick:1b', questionCount: 1, results, transcripts: { 'quick:1b': run('quick:1b', 42) } }]);
  assert.equal(report.winner, 'careful:8b');
  assert.equal(report.results[0].model, 'careful:8b');
  assert.equal(report.transcripts['quick:1b'].scores.grade, 'D');
});

test('a report keeps the fader it was ranked at, and a winner crowned for something else', () => {
  const at100 = applyBalance({ a: saved('a:7b', 42, { balance: 100 }) }, 100).a;
  const [report] = parseStoredReports([{ id: 'r', completedAt: 'x', winner: 'a:7b', questionCount: 1, results: [at100] }]);
  assert.equal(report.results[0].preciseTotal, at100.preciseTotal);
  assert.notEqual(report.results[0].preciseTotal, applyBalance({ a: at100 }, BALANCED + 5).a.preciseTotal);

  // A coding show crowns its best coder, who need not head the Match ranking.
  const results = [saved('quick:1b', 80), saved('coder:7b', 75)];
  assert.equal(restoreShow({ winner: 'coder:7b', results }).winner, 'coder:7b');
});

test('the run history is totalled again, so a retest shows no made-up drop', () => {
  const entry = { ...saved('a:7b', 42), questionCount: 10, elapsedMs: 1 };
  const previous = globalThis.window;
  globalThis.window = { localStorage: { getItem: (key) => (key === RUN_HISTORY_STORAGE_KEY ? JSON.stringify({ version: 1, runs: { 'a:7b': [entry, null] } }) : null) } };
  try {
    assert.equal(readRunHistory().runs['a:7b'][0].preciseTotal, 53.9);
  } finally { globalThis.window = previous; }
});

test('the app says what the floor does', () => {
  assert.match(DISPLAY_FLOOR, /70%/);
});
