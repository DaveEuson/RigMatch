// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { getTaskTopPicks } from '../src/lib/modelCatalog.ts';
import { fullRunLabel, startStep } from '../src/lib/runSheet.ts';
import { CURRENT_SCORE_SCHEMA_VERSION } from '../src/lib/scoring.ts';
import { showTimeLeft, weakWinner } from '../src/lib/wizardCopy.ts';

/**
 * UI walk, 2026-12-29: places RigMatch sounded surer than its results.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf-8');

test('a winner with weak answers is not celebrated', () => {
  // Four models at 42% were announced as "Your Top Match", grade D.
  const measures = (accuracy) => [{ label: 'Accuracy', value: accuracy }, { label: 'Speed', value: 100 }];
  assert.equal(weakWinner('chat', measures(42)), 42);
  assert.equal(weakWinner('code', measures(42)), null, 'an app round is crowned on the app');
  assert.equal(weakWinner('chat', measures(70)), null, 'at the quality line it is a Match');
  assert.equal(weakWinner('chat', measures(69.6)), 69, 'never shown as the 70 it missed');
  assert.equal(weakWinner('chat', undefined), null);
  assert.equal(weakWinner(undefined, measures(42)), 42, 'no round is the chat show');
});

test('a category is only won by a model that was asked about it', () => {
  // "Best for coding: Qwen3" came from its description, after a show whose
  // Comparison said it had too few coding questions to say.
  const score = (model, speed, taskScores) => ({
    model, total: 54, grade: 'D', sobriety: 42, speed, stability: 100, fit: 100, tokensPerSecond: speed,
    completedAt: '2026-12-29T09:13:00.000Z', scoreSchemaVersion: CURRENT_SCORE_SCHEMA_VERSION, taskScores,
  });
  const few = { coding: { score: 34, questions: 2, graded: 2 } };
  const picks = getTaskTopPicks({ 'qwen3:8b': score('qwen3:8b', 60, few), 'gemma4:e4b': score('gemma4:e4b', 100, few) });
  assert.deepEqual(picks.map((pick) => pick.id), ['speed']);
  const enough = { coding: { score: 80, questions: 4, graded: 4 } };
  assert.equal(getTaskTopPicks({ 'qwen3:8b': score('qwen3:8b', 60, enough) })[0].id, 'coding');
});

test('Start waits for the graphics card check, then starts or warns', () => {
  // The warning took 7.7 s to arrive, and Start worked before it.
  assert.equal(startStep({ checking: true, level: undefined }), 'wait');
  assert.equal(startStep({ checking: false, level: 'heavy' }), 'warn');
  assert.equal(startStep({ checking: false, level: 'busy' }), 'warn');
  assert.equal(startStep({ checking: false, level: 'clear' }), 'start');
  assert.equal(startStep({ checking: false, level: 'unknown' }), 'start');
  assert.equal(startStep({ checking: false, level: undefined }), 'start', 'a failed check stops nobody');
});

test('Pick and the sheet give the same time for the same show', () => {
  // Pick said 12 minutes and the sheet 10, for one show.
  assert.equal(fullRunLabel({ questionCount: 10, models: 4, measuredPerModelMs: null }).duration, 'about 10 min');
  assert.deepEqual(fullRunLabel({ questionCount: 10, models: 4, measuredPerModelMs: 30_000 }), { duration: 'about 2 min', measured: true });
  const wizard = read('../src/components/SimpleWizard.tsx');
  assert.doesNotMatch(wizard, /showMinutes/);
  assert.match(read('../src/components/RunSheet.tsx'), /fullRunLabel\(/);
  assert.match(read('../src/App.tsx'), /showDuration=\{/);
});

test('the last question does not read "about left"', () => {
  const at = (questionsDone) => showTimeLeft({ elapsedMs: 60000, questionsDone, totalQuestions: 40, sinceLastQuestionMs: 500, judging: false });
  assert.equal(at(40), 'finishing up');
  assert.match(at(39), /^about \S+.* left$/);
});
