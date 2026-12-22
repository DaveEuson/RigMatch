// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { judgeFallbackNote, judgeFellBack } from '../src/lib/judgeFallback.ts';

const require = createRequire(import.meta.url);
const { parseJudgeScore } = require('../electron/judgeScoring.cjs');

test('a judge that marks out of 10 is read out of 100', () => {
  // "Score: 8/10" was an 8.
  assert.equal(parseJudgeScore('Score: 8/10. Clear and correct.'), 80);
  assert.equal(parseJudgeScore('{"score": "8/10", "reason": "fine"}'), 80);
  assert.equal(parseJudgeScore('Score: 8.5 out of 10'), 85);
  assert.equal(parseJudgeScore('I would give it 7/10.'), 70);
  assert.equal(parseJudgeScore('score: 3/5'), 60);
  // Unchanged: marks out of 100, and counts that are not marks.
  assert.equal(parseJudgeScore('score: 85'), 85);
  assert.equal(parseJudgeScore('85/100'), 85);
  assert.equal(parseJudgeScore('score: 12/10'), null);
  assert.equal(parseJudgeScore('It passed 3/4 of the checks.'), null);
});

test('answers the judges could not mark are counted and said', () => {
  const prompts = [
    { scoredBy: 'judge' },
    { scoredBy: 'judge', judgeIssue: 'a gave an empty answer. b marked it alone.' },
    { scoredBy: 'heuristic', judgeIssue: 'a gave an empty answer. b answered, but not with a score RigMatch could read: "Great!".' },
    { scoredBy: 'heuristic', judgeIssue: 'a could not be reached: timed out.' },
  ];
  assert.equal(judgeFellBack(prompts[1]), false, 'one judge marking it alone is still judged');
  assert.equal(judgeFellBack(prompts[2]), true);
  assert.equal(judgeFallbackNote(prompts, 'llama3.2'), "The judges could not mark 2 of llama3.2's 4 answers. RigMatch's own rules marked them.");
  assert.equal(judgeFallbackNote(prompts.slice(2), 'llama3.2'), "The judges could not mark any of llama3.2's 2 answers. RigMatch's own rules marked them.");
  assert.equal(judgeFallbackNote(prompts.slice(0, 2)), null);
  // An open answer no rule can mark either is not "scored by rules": it counts
  // at the judged answers' average, or is left out when the judges marked none.
  const open = { scoredBy: 'unjudged', judgeIssue: 'a could not be reached: timed out.' };
  assert.equal(judgeFallbackNote([prompts[0], prompts[2], open], 'qwen3'),
    "The judges could not mark 2 of qwen3's 3 answers. RigMatch's own rules marked 1. 1 counts at the average of the answers the judges did mark.");
  assert.equal(judgeFallbackNote([prompts[0], open, open]),
    "The judges could not mark 2 of these 3 answers. They count at the average of the answers the judges did mark.");
  assert.equal(judgeFallbackNote([open]),
    "The judges could not mark the only answer. It is left out of answer quality. Run the test again for a full score.");
});

test('the transcript, the finish line and the show say when judges fell back', () => {
  const panel = readFileSync(new URL('../src/components/SpeedDateTranscriptPanel.tsx', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(panel, /\{judgeFellBack\(prompt\) && \(\s*<span className="prompt-unjudged" title=\{prompt\.judgeIssue\}>/);
  assert.match(panel, /<p className="speed-date-judge-note" role="note">\{judgeFallbackNote\(benchmark\.prompts\)\}<\/p>/);
  assert.match(app, /const judgeNote = judgeFallbackNote\(result\.prompts, result\.model\);/);
  assert.match(app, /const judgeNotes = results\.map\(\(result\) => judgeFallbackNote\(result\.prompts, result\.model\)\)\.filter\(Boolean\);/);
});

test('show progress and copy agree with what ran (finding 77)', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const wizard = readFileSync(new URL('../src/components/SimpleWizard.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const sheet = readFileSync(new URL('../src/components/RunSheet.tsx', import.meta.url), 'utf8');
  // Finished questions, not the one being asked.
  assert.match(wizard, /completed \* totalRounds \+ Math\.min\(totalRounds, runProgress\?\.completedQuestions \?\? round - 1\)/);
  // A contestant that could not finish, or one handing over, leaves no scores for the next.
  assert.match(app, /completed: index \+ 1,\n\s*questionIndex: 0,\n\s*completedQuestions: 0,\n\s*questionScores: \{\},/);
  assert.match(app, /\.\.\.\(!isStopped && runnableRows\[index \+ 1\] \? \{\n\s*questionIndex: 0,[\s\S]{0,200}?completedQuestions: 0,\n\s*questionScores: \{\},/);
  // Simple Mode counts only the picks it will run.
  assert.match(app, /const sheetContestants = sheetSimple \? shortlistedRows\.filter\(\(row\) => row\.installed\) : shortlistedRows;/);
  assert.match(app, /shortlistedCount=\{sheetContestants\.length\}/);
  assert.match(sheet, /`\$\{contestants\} answers the questions\.`/);
  // A show one contestant finished is filed as a show.
  assert.match(app, /saveTestReport\(results, winner\.model, runBalance, true\)/);
});
