// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The five scoring bugs held for a schema bump since #220 (2026-11-11), fixed
// together with the bump to v8.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { answerWithoutThinking } = require('../electron/benchmarkScoring.cjs');
const { totalsFromPrompts } = require('../electron/benchmarkTotals.cjs');
const { mergeRetest } = require('../electron/benchmarkRetest.cjs');
const {
  CURRENT_SCORE_SCHEMA_VERSION, calculatePreciseTotal, formatMatchScore, gradeForMatchScore,
  isLegacyScore, scoreDrift, scoreDriftLabel, toTestedModelScore,
} = await import('../src/lib/scoring.ts');
const { summarizeTaskScores } = await import('../src/lib/taskScores.ts');
const { rescoreEntry } = await import('../src/lib/runReports.ts');

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** One answer as a finished run keeps it. */
const answer = (sobrietyScore, extra = {}) => ({
  id: `q${Math.random().toString(36).slice(2, 8)}`,
  type: 'format',
  prompt: 'Answer the question.',
  tokensPerSecond: 40,
  elapsedMs: 1000,
  sobrietyScore,
  scoredBy: 'heuristic',
  countedRuns: 3,
  stableRuns: 3,
  ...extra,
});
const missed = (extra = {}) => answer(20, { type: 'writing', scoredBy: 'unjudged', judgeIssue: 'judge could not be reached: timed out.', ...extra });

test('the score schema is 8, and the comment says what moved', () => {
  assert.equal(CURRENT_SCORE_SCHEMA_VERSION, 8);
  const source = read('../src/lib/scoring.ts');
  assert.match(source, /\* v8 \(0\.12\.0\): answer quality is read the way it was always meant to be\./);
  assert.match(source, /a v7 score and a v8 one cannot be ranked together/);
});

test('thinking written into the answer is not marked as the answer', () => {
  assert.equal(answerWithoutThinking('plain answer'), 'plain answer');
  assert.equal(answerWithoutThinking('<think>2 + 2, carry nothing</think>\n\nThe answer is 4.'), 'The answer is 4.');
  // The template opened the block, so only its end arrives.
  assert.equal(answerWithoutThinking('Let me reason about the capital.\n</think>\nParis.'), 'Paris.');
  // Ran out of room while thinking: there is no answer.
  assert.equal(answerWithoutThinking('<think>still going when the limit hit'), '');
  assert.equal(answerWithoutThinking('  <think>a</think> <think>never closed'), '');
  // Text about the tag, not thinking.
  assert.equal(answerWithoutThinking('Wrap notes in a <think> tag like this'), 'Wrap notes in a <think> tag like this');
  assert.equal(answerWithoutThinking('A<think>x</think>B<think>y</think>C'), 'ABC');
  assert.equal(answerWithoutThinking(undefined), '');

  const main = read('../electron/main.cjs');
  assert.match(main, /responseText = toolAnswer \? generateResult\.responseText : answerWithoutThinking\(generateResult\.responseText\);/);
  assert.match(main, /thinkingDisabled = generateResult\.thinkingDisabled && responseText === generateResult\.responseText;/);
});

test('an answer the judges could not mark counts at the average of the ones they did', () => {
  const ruled = [answer(92), answer(90)];
  const judged = answer(60, { type: 'writing', scoredBy: 'judge' });
  // Left out, the two open answers took the run's quality to 81.
  const run = totalsFromPrompts([...ruled, judged, missed(), missed()], 80);
  assert.equal(run.scores.sobriety, 72, '(92 + 90 + 60 + 60 + 60) / 5');
  assert.equal(run.judgeMissed, 0);
  assert.equal(run.unmarkedCount, 2, 'still two answers nothing marked');

  // The judges marked none: nothing to stand in for them, so they stay out and are counted.
  const none = totalsFromPrompts([...ruled, missed(), missed(), missed()], 80);
  assert.equal(none.scores.sobriety, 91);
  assert.equal(none.judgeMissed, 3);

  // No judge was ever asked (no judgeIssue): the same as a PC with no judge, as before.
  const noJudge = totalsFromPrompts([...ruled, answer(20, { type: 'writing', scoredBy: 'unjudged' })], 80);
  assert.equal(noJudge.scores.sobriety, 91);
  assert.equal(noJudge.judgeMissed, 0);
});

test('the run says when its judges missed answers, and the score is flagged for a retest', () => {
  const main = read('../electron/main.cjs');
  assert.match(main, /\.\.\.\(totals\.judgeMissed \? \{ judgeMissed: totals\.judgeMissed \} : \{\}\),/);

  const result = {
    model: 'qwen3:8b', baseUrl: '', questionCount: 4, completedAt: '2026-12-21T10:00:00.000Z', elapsedMs: 1,
    prompts: [], scores: { speed: 80, sobriety: 91, stability: 100, fit: 80, total: 88, grade: 'A' }, judgeMissed: 3,
  };
  const score = toTestedModelScore(result);
  assert.equal(score.judgeMissed, 3);
  assert.equal(scoreDrift(score, {}), 'judge-missed');
  assert.equal(scoreDriftLabel('judge-missed'), 'Judges missed answers — retest');
  // A change of machine explains more, so it is said first.
  assert.equal(scoreDrift({ ...score, rig: { host: 'other-pc', appVersion: '0.12.0' } }, {}), 'measured-elsewhere');
  const { judgeMissed: _none, ...clean } = result;
  assert.equal(scoreDrift(toTestedModelScore(clean), {}), null);

  const panel = read('../src/components/UtilityPanel.tsx');
  assert.match(panel, /drift === 'judge-missed'\s*\? `No judge could mark the \$\{score\.judgeMissed\} answers only a judge can mark/);
});

test('a retest that lets the judges mark an answer clears the flag', () => {
  const open = answer(20, { id: 'open', type: 'writing', scoredBy: 'unjudged', judgeIssue: 'judge gave an empty answer.', timedOut: true, doneReason: 'timeout' });
  const previous = {
    model: 'qwen3:8b', completedAt: '2026-12-21T10:00:00.000Z',
    prompts: [answer(92, { id: 'a' }), open],
    scores: { speed: 80, sobriety: 92, stability: 100, fit: 80, total: 88, grade: 'A' },
    judgeMissed: 1,
  };
  const retested = mergeRetest(previous, { ...open, sobrietyScore: 70, scoredBy: 'judge', judgeIssue: undefined, timedOut: undefined });
  assert.equal(retested.scores.sobriety, 81);
  assert.equal('judgeMissed' in retested, false);
});

test('the grade is read from the one-decimal score shown beside it', () => {
  // 86 quality, 67 speed, 100 reliability, 70 fit is 79.88, shown as 79.9. The
  // whole-number total from the unrounded parts was 80, a B+, so the app showed
  // "79.9 · B+" when B+ starts at 80.
  const prompts = [answer(86, { tokensPerSecond: 35 }), answer(86, { tokensPerSecond: 35 })];
  const { scores } = totalsFromPrompts(prompts, 70);
  assert.deepEqual({ speed: scores.speed, sobriety: scores.sobriety, stability: scores.stability }, { speed: 67, sobriety: 86, stability: 100 });
  assert.equal(formatMatchScore(scores), '79.9');
  assert.equal(scores.grade, 'B');

  // Everywhere: the shown number and the grade agree, and the shown number is
  // the one the app works out itself.
  for (const left of [40, 63, 71, 79, 87, 88, 94, 95]) {
    for (const right of [40, 64, 72, 80, 88, 89, 95]) {
      for (const fit of [0, 55, 70, 84, 100]) {
        for (const tps of [5, 20, 35, 48, 60]) {
          const run = totalsFromPrompts([answer(left, { tokensPerSecond: tps }), answer(right, { tokensPerSecond: tps })], fit).scores;
          const shown = Number(formatMatchScore(run));
          assert.equal(run.grade, gradeForMatchScore(shown), `${JSON.stringify(run)} shows ${shown}`);
          assert.equal(calculatePreciseTotal(run), shown);
          assert.equal(run.total, Math.round(shown));
        }
      }
    }
  }
});

test('messages beside a grade say the one-decimal score', () => {
  const app = read('../src/App.tsx');
  assert.doesNotMatch(app, /\$\{result\.scores\.total\} (?:Match|match score)/);
  assert.doesNotMatch(app, /\$\{ranked\[0\]\.total\} Match/);
  assert.doesNotMatch(app, /now scores \$\{retested\.scores\.total\}/);
  assert.match(app, /scoreLabel: formatMatchScore\(result\.scores\),/);
  assert.match(read('../src/components/RunProgressPanel.tsx'), /progress\.lastResult\.scoreLabel \?\? progress\.lastResult\.total/);
  assert.match(read('../src/components/BlindShow.tsx'), /judged\.scoreLabel \?\? judged\.total/);
});

test('"Best for" is the marked answers\' average, not the placeholders\'', () => {
  const chat = (sobrietyScore, scoredBy) => ({ ...answer(sobrietyScore, { type: 'assistant', scoredBy }) });
  const groups = summarizeTaskScores([chat(50, 'judge'), chat(60, 'judge'), chat(70, 'judge'), chat(98, 'unjudged')]);
  assert.deepEqual(groups.chat, { score: 60, questions: 4, graded: 3 });
  // Nothing marked: the placeholder number is kept, and graded 0 keeps it from any crown.
  assert.deepEqual(summarizeTaskScores([chat(98, 'unjudged'), chat(90, 'unjudged')]).chat, { score: 94, questions: 2, graded: 0 });
  // Older runs with no scoredBy still count as graded.
  assert.deepEqual(summarizeTaskScores([chat(80, undefined), chat(70, undefined)]).chat, { score: 75, questions: 2, graded: 2 });
});

test('asking one answer again keeps an old run marked for a retest', () => {
  const retested = {
    model: 'qwen3:8b', baseUrl: '', questionCount: 2, completedAt: '2026-11-01T10:00:00.000Z', elapsedMs: 1, prompts: [],
    scores: { speed: 80, sobriety: 88, stability: 100, fit: 80, total: 87, grade: 'B+' },
  };
  const old = { ...toTestedModelScore(retested), scoreSchemaVersion: 7, judgeMissed: 2, suiteName: 'Standard' };
  const rescored = rescoreEntry(retested, old);
  assert.equal(rescored.scoreSchemaVersion, 7);
  assert.equal(isLegacyScore(rescored), true, 'still says Retest recommended');
  assert.equal('judgeMissed' in rescored, false, 'the retested run decides the flag');
  assert.equal(rescored.suiteName, 'Standard');

  const current = { ...toTestedModelScore(retested), scoreSchemaVersion: CURRENT_SCORE_SCHEMA_VERSION };
  assert.equal(rescoreEntry(retested, current).scoreSchemaVersion, CURRENT_SCORE_SCHEMA_VERSION);
});
