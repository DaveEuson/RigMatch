// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { finishedSkillRun, nothingToRunNote } from '../src/lib/skillRunNote.ts';

const NONE = { appBuilder: false, code: false, recognize: false, listen: false, image: false, video: false };

test('a run that asked for no skill test says nothing about skill tests', () => {
  // Found on the Jetson smoke for 0.9.0: an ordinary one-model test ended with
  // "None of these models can be tested that way." in Activity, because the
  // skill round follows every run whether or not a skill was ticked.
  assert.equal(nothingToRunNote(NONE), null);
});

test('a skill that was asked for and had no eligible model is still reported', () => {
  // The wizard waits for its round to start and stop; silence here stranded it.
  assert.equal(nothingToRunNote({ ...NONE, recognize: true }), 'None of these models can read pictures.');
  assert.equal(nothingToRunNote({ ...NONE, listen: true }), 'None of these models can listen to audio.');
  for (const skill of ['appBuilder', 'code', 'image', 'video']) {
    assert.equal(nothingToRunNote({ ...NONE, [skill]: true }), 'None of these models can be tested that way.', skill);
  }
});

test('a skill round always ends, whichever test Stop was pressed on', () => {
  // Stop during the last test left the round "running": new shows were refused until a restart.
  assert.deepEqual(finishedSkillRun({ stopped: true, done: 1, total: 1, saved: 1, reason: '' }),
    { phase: 'complete', label: 'Skill tests stopped', completed: 1, total: 1 });
  assert.deepEqual(finishedSkillRun({ stopped: true, done: 1, total: 3, saved: 1, reason: '' }),
    { phase: 'complete', label: 'Skill tests stopped', completed: 1, total: 3 });
  assert.deepEqual(finishedSkillRun({ stopped: false, done: 3, total: 3, saved: 2, reason: 'x' }),
    { phase: 'complete', label: 'Skill tests finished', completed: 3, total: 3 });
});

test('a round with no result says so, instead of "finished"', () => {
  // Simple Mode sat on "Warming up" with no way on.
  assert.deepEqual(finishedSkillRun({ stopped: true, done: 1, total: 2, saved: 0, reason: 'Stopped by user.' }),
    { phase: 'failed', label: 'Skill tests stopped before any result', completed: 1, total: 2, stopped: true });
  assert.deepEqual(finishedSkillRun({ stopped: false, done: 2, total: 2, saved: 0, reason: 'Cannot reach local AI service.' }),
    { phase: 'failed', label: 'No skill test finished: Cannot reach local AI service.', completed: 2, total: 2 });
  assert.equal(finishedSkillRun({ stopped: false, done: 1, total: 1, saved: 0, reason: '' }).label, 'No skill test finished');
});

test('the skill round sets its final status after the loop, on every path', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  const loop = app.slice(app.indexOf('for (const [index, job] of jobs.entries())'), app.indexOf('// The live build view hands off'));
  assert.match(loop, /\n {4}\}\n {4}const finished = finishedSkillRun\([\s\S]*\n {4}setSkillRunStatus\(finished\);/);
  assert.doesNotMatch(loop, /if \(!stopSkillRef\.current\) \{\s*setSkillRunStatus/);
});
