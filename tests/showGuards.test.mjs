// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SHOW_ALREADY_RUNNING, stoppedPartwayMessage } from '../src/lib/runFailure.ts';

/**
 * Full bug scan, 2026-12-15, findings 4, 5, 28, 29 and 30: ways the show
 * started twice, waited forever, was thrown away or crowned the wrong model.
 * App.tsx needs Electron to run, so its parts are checked in the source.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = read('../src/App.tsx');
const body = (start, end) => {
  const from = app.indexOf(start);
  assert.notEqual(from, -1, `${start} not found`);
  return app.slice(from, app.indexOf(end, from));
};
const runListTest = body('const runListTest = useCallback(', '\n  }, [');
const startSimpleShow = body('const startSimpleShow = useCallback(', '\n  }, [');

test('a second show is refused while one runs, before anything is reset', () => {
  assert.match(app, /const showRunning = isListTesting \|\| isBenchmarking \|\| skillRunStatus\.phase === 'running' \|\| Boolean\(externalBenchmark\?\.running\);/);
  const guard = runListTest.indexOf('if (showRunning) {');
  assert.ok(guard !== -1 && guard < runListTest.indexOf('setRunProgress('), 'runListTest checks before it touches the progress');
  const simpleGuard = startSimpleShow.indexOf('if (showRunning) {');
  assert.ok(simpleGuard !== -1 && simpleGuard < startSimpleShow.indexOf('setSkillRunStatus('), 'Simple Mode checks before it clears the round');
  assert.match(SHOW_ALREADY_RUNNING, /already running/);
});

test('a show refused for the speed test ends as a failed run, so Compare is not left waiting', () => {
  const busy = runListTest.slice(runListTest.indexOf('if (rigScoreBusy('), runListTest.indexOf('return false;', runListTest.indexOf('if (rigScoreBusy(')));
  assert.match(busy, /phase: 'failed'/);
  assert.match(busy, /message: RIG_SCORE_BUSY/);
});

test('too few models while Ollama looked down checks again and says so', () => {
  const tooFew = runListTest.slice(runListTest.indexOf('if (runnableRows.length < MIN_CONTESTANTS) {'));
  assert.match(tooFew, /const stale = !ollama\.ready && !shortlistedRows\.every\(\(row\) => row\.localProvider === 'lm-studio'\);/);
  assert.match(tooFew, /if \(stale\) void refreshProviderStatus\(\);/);
  assert.match(tooFew, /failureKind: stale \? 'unreachable' : 'too-few'/);
});

test('a show stopped before every model ran crowns nobody', () => {
  const stopped = runListTest.indexOf("results.length + failures.length < runnableRows.length) {");
  const crowned = runListTest.indexOf('setBenchmark(winner);');
  assert.ok(stopped !== -1 && stopped < crowned, 'the stop check comes before the winner is set');
  const block = runListTest.slice(stopped, crowned);
  assert.match(block, /failureKind: 'stopped'/);
  assert.match(block, /return false;/);
  assert.match(runListTest, /stoppedByUser = true;\n\s+stoppedDuring = row\.displayName;/);
});

test('the stop message names who was answering and who finished', () => {
  const name = (model) => ({ 'llama3.2:3b': 'Llama3.2', 'granite4:3b': 'Granite4', 'qwen3:4b': 'Qwen3' })[model] ?? model;
  assert.equal(
    stoppedPartwayMessage(['granite4:3b'], 'llama3.2:3b', name),
    'You stopped the show while Llama3.2 was answering. Granite4 finished, and its score is kept. Run the show again to crown a Top Match.',
  );
  assert.equal(
    stoppedPartwayMessage(['granite4:3b', 'qwen3:4b'], null, name),
    'You stopped the show. Granite4 and Qwen3 finished, and their scores are kept. Run the show again to crown a Top Match.',
  );
});

test('built copies have no Reload menu item, so Ctrl+R cannot throw a show away', () => {
  const main = read('../electron/main.cjs');
  const ready = main.slice(main.indexOf('app.whenReady().then(() => {'));
  const menu = ready.slice(ready.indexOf('if (!isDev()) {'), ready.indexOf('createWindow();'));
  assert.match(menu, /Menu\.setApplicationMenu\(Menu\.buildFromTemplate\(\[/);
  assert.match(menu, /\{ role: 'editMenu' \}/);
  assert.doesNotMatch(menu, /viewMenu|reload/i);
});
