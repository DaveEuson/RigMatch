// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';

// The real parser. A mirrored copy lived here and could not fail when the
// parser changed.
import { parseAppJudgeVerdict } from '../src/lib/appBuilderJudge.ts';
import { replacesBestAttempt } from '../src/lib/labResults.ts';

test('parses a clean verdict with score and reason', () => {
  const v = parseAppJudgeVerdict('{"score": 18, "reason": "treats a flat array as a 2D grid; crashes on first tick"}');
  assert.equal(v.score, 18);
  assert.match(v.reason, /flat array/);
});

test('tolerates code fences and prose around the JSON', () => {
  const v = parseAppJudgeVerdict('My verdict:\n```json\n{"score": 92, "reason": "works"}\n```');
  assert.equal(v.score, 92);
});

test('recovers a score from a score: key or an N/100 form', () => {
  assert.equal(parseAppJudgeVerdict('score: 40').score, 40);
  assert.equal(parseAppJudgeVerdict('I would give it 25/100.').score, 25);
});

test('does NOT grade a bare number in prose (no false score)', () => {
  assert.equal(parseAppJudgeVerdict('It has 2 bugs and would not run.'), null);
  assert.equal(parseAppJudgeVerdict('30'), null);
});

test('rejects a 4-digit out-of-range score instead of truncating it to 100', () => {
  // Regression: a \d{1,3} capture grabbed the first 3 digits of 1000 -> "100".
  assert.equal(parseAppJudgeVerdict('{"score": 1000}'), null);
  assert.equal(parseAppJudgeVerdict('score: 1000'), null);
  assert.equal(parseAppJudgeVerdict('I would give it 1000/100.'), null);
});

test('rejects out-of-range and garbage as null (caller falls back to structural)', () => {
  assert.equal(parseAppJudgeVerdict('{"score": 900}'), null);
  assert.equal(parseAppJudgeVerdict('the app looks nice'), null);
  assert.equal(parseAppJudgeVerdict(''), null);
  assert.equal(parseAppJudgeVerdict(null), null);
});

test('accepts the boundaries and defaults reason to empty', () => {
  assert.deepEqual(parseAppJudgeVerdict('{"score": 0}'), { score: 0, reason: '' });
  assert.deepEqual(parseAppJudgeVerdict('{"score": 100}'), { score: 100, reason: '' });
});

// Bug scan 2026-12-15, finding 19: judges quote the app's code before their
// verdict, games nearly always have `let score = 0`, and the first "score" in
// the text was read as the grade. A working app got 0 and an F.
test('a judge that quotes code before its JSON keeps its score', () => {
  const quoting = 'The game keeps `let score = 0;` and updates it in `function update() { score += 10; }`. It works.\n{"score": 85, "reason": "Complete and working."}';
  assert.deepEqual(parseAppJudgeVerdict(quoting), { score: 85, reason: 'Complete and working.' });
  assert.equal(parseAppJudgeVerdict('const state = { score: 0, lives: 3 };\nlet score = 0;\nScore: 85').score, 85);
  assert.equal(parseAppJudgeVerdict('In `let score = 0; score: 0,` the counter resets. **Score:** 85/100').score, 85);
});

test('braces after the JSON or inside its reason do not lose the verdict', () => {
  assert.deepEqual(parseAppJudgeVerdict('{"score": 90, "reason": "Works"}\nNote: the draw() { } loop is fine.'), { score: 90, reason: 'Works' });
  assert.deepEqual(parseAppJudgeVerdict('{"score": 20, "reason": "Crashes: grid is {} not an array"}'), { score: 20, reason: 'Crashes: grid is {} not an array' });
  assert.deepEqual(parseAppJudgeVerdict('function f() { return {score: 0}; }\n{"verdict": {"score": 77, "reason": "nested"}}'), { score: 77, reason: 'nested' });
});

test('a JSON answer cut off before its closing brace still counts', () => {
  assert.deepEqual(
    parseAppJudgeVerdict('{"score": 72, "reason": "Mostly works but the \\"restart\\" key'),
    { score: 72, reason: 'Mostly works but the "restart" key' },
  );
});

test('the code in front of a verdict never stands in for it', () => {
  // JavaScript assignments and object literals are not verdicts.
  assert.equal(parseAppJudgeVerdict('let score = 0;\nscore = score + 10;'), null);
  assert.equal(parseAppJudgeVerdict('const state = {\n  score: 0,\n  lives: 3\n};'), null);
  assert.equal(parseAppJudgeVerdict('let score = 0;\n{"score": 1000}'), null, 'an unusable verdict is not replaced by the code');
});

// Bug scan 2026-12-15, finding 16: a pass replaced the best attempt only on a
// higher-or-equal score, so the original's unjudged structural 100 beat a
// judged 90, the 90 ended the loop, and the popup showed the broken original
// as "best attempt scored 100 (S)".
test('Auto-improve: a judged score beats an unjudged one', () => {
  const brokenOriginal = { judged: false, score: 100 };
  assert.equal(replacesBestAttempt({ judged: true, score: 90 }, brokenOriginal), true);
  assert.equal(replacesBestAttempt({ judged: true, score: 40 }, { score: 100 }), true, 'judged undefined counts as unjudged');
  assert.equal(replacesBestAttempt({ judged: false, score: 100 }, { judged: true, score: 40 }), false, 'a pass the judge failed on keeps the judged best');
});

test('Auto-improve: between two of a kind the higher score wins, the newer on a tie', () => {
  assert.equal(replacesBestAttempt({ judged: true, score: 80 }, { judged: true, score: 70 }), true);
  assert.equal(replacesBestAttempt({ judged: true, score: 60 }, { judged: true, score: 70 }), false);
  assert.equal(replacesBestAttempt({ judged: true, score: 70 }, { judged: true, score: 70 }), true);
  assert.equal(replacesBestAttempt({ judged: false, score: 95 }, { judged: false, score: 100 }), false);
});
