// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
// Bug scan 2026-12-15, findings 26 and 27.
//
// 26: with storage nearly full, the test timeline was cut to its newest 50
// runs and test history lost answers or whole tests, and nobody was told.
// 27: "Clear all data" refilled the lineup with five models the user never
// picked.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  RUN_HISTORY_SCHEMA_VERSION,
  RUN_HISTORY_STORAGE_KEY,
  runHistorySaveNote,
  writeRunHistory,
} from '../src/lib/runHistory.ts';
import { RUN_REPORTS_STORAGE_KEY, reportSaveNote, reportStorageCandidates } from '../src/lib/runReports.ts';
import { writeLocalJsonWithFallback } from '../src/lib/safeStorage.ts';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/** A localStorage that refuses any value longer than `limit` characters. */
function installStorage() {
  const store = new Map();
  const storage = {
    limit: Infinity,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => {
      if (String(v).length > storage.limit) {
        const err = new Error('quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(k, String(v));
    },
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  globalThis.window = { localStorage: storage };
  return storage;
}

let storage;
beforeEach(() => { storage = installStorage(); });
afterEach(() => { delete globalThis.window; });

/** 180 runs: 18 for each of 10 models. */
function bigTimeline() {
  const runs = {};
  for (let m = 0; m < 10; m += 1) {
    runs[`model${m}:7b`] = Array.from({ length: 18 }, (_, i) => ({
      model: `model${m}:7b`,
      completedAt: new Date(Date.UTC(2026, 0, 1 + i, m)).toISOString(),
      total: 50 + i,
      grade: 'C',
      speed: 50, sobriety: 50, stability: 50, fit: 50,
      questionCount: 8,
      elapsedMs: 1000,
    }));
  }
  return { version: RUN_HISTORY_SCHEMA_VERSION, runs };
}

const savedRuns = () => Object.values(JSON.parse(storage.getItem(RUN_HISTORY_STORAGE_KEY)).runs).flat().length;

test('a timeline that fits is saved whole, with nothing to say', () => {
  const written = writeRunHistory(bigTimeline());
  assert.deepEqual(written, { saved: 180, total: 180 });
  assert.equal(runHistorySaveNote(written), null);
});

test('a timeline cut to its newest runs says how many were kept', () => {
  const full = JSON.stringify(bigTimeline()).length;
  storage.limit = Math.floor(full / 2);
  const written = writeRunHistory(bigTimeline());
  assert.deepEqual(written, { saved: 50, total: 180 });
  assert.equal(savedRuns(), 50);
  assert.equal(
    runHistorySaveNote(written),
    'Storage is nearly full, so the test timeline kept only its newest 50 of 180 runs. The older ones go when RigMatch closes. Clearing old scores or chats in Settings makes room.',
  );
});

test('a timeline storage refuses entirely says so', () => {
  storage.limit = 10;
  const written = writeRunHistory(bigTimeline());
  assert.deepEqual(written, { saved: -1, total: 180 });
  assert.match(runHistorySaveNote(written), /^RigMatch could not save the test timeline: there is no storage space left/);
});

test('no storage at all is not a failure to report', () => {
  delete globalThis.window;
  assert.equal(writeRunHistory(bigTimeline()), null);
  assert.equal(runHistorySaveNote(null), null);
});

function reports(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `r${i}`,
    completedAt: new Date(Date.UTC(2026, 0, 30 - i)).toISOString(),
    winner: 'qwen3:8b',
    results: [{ model: 'qwen3:8b', total: 80, grade: 'B' }],
    transcripts: { 'qwen3:8b': [{ id: 'q1', prompt: 'p', response: 'x'.repeat(2000) }] },
  }));
}

test('test history says what each step of its ladder dropped', () => {
  const list = reports(15);
  const sizes = reportStorageCandidates(list).map((build) => JSON.stringify(build()).length);
  // Just too small for each step in turn, so the next one is written.
  const expected = [
    [Infinity, 0, null],
    [sizes[0] - 1, 1, /answers for your 3 latest tests only\. Every test is still listed\./],
    [sizes[1] - 1, 2, /answers for your latest test only\. Every test is still listed\./],
    [sizes[2] - 1, 3, /kept no answers\. Every test is still listed\./],
    [sizes[3] - 1, 4, /kept only your 10 latest tests, without their answers\./],
    [sizes[4] - 1, -1, /^RigMatch could not save your test history: there is no storage space left/],
  ];
  for (const [limit, rung, note] of expected) {
    storage.limit = limit;
    const written = writeLocalJsonWithFallback(RUN_REPORTS_STORAGE_KEY, reportStorageCandidates(list));
    assert.equal(written, rung, `limit ${limit}`);
    if (note === null) assert.equal(reportSaveNote(written), null);
    else assert.match(reportSaveNote(written), note);
  }
});

test('App writes the timeline in one place and reports both saves', () => {
  // Inside setRunHistory updaters there was nowhere to say a save failed.
  assert.equal(app.match(/writeRunHistory\(/g)?.length, 1);
  assert.match(app, /const written = writeRunHistory\(runHistory\);\n\s*noteSaveOutcome\('timeline', runHistorySaveNote\(written\), written !== null && written\.saved < 0\);\n\s*\}, \[runHistory, noteSaveOutcome\]\);/);
  assert.match(app, /const written = writeLocalJsonWithFallback\(RUN_REPORTS_STORAGE_KEY, reportStorageCandidates\(runReports\)\);\n\s*noteSaveOutcome\('reports', reportSaveNote\(written\), written < 0\);/);
});

test('Clear all data starts the lineup where a fresh start does: empty on desktop', () => {
  assert.match(app, /function startingShortlist\(\): Set<string> \{\n\s*return new Set\(isDesktopRuntime \? \[\] : DEFAULT_SHORTLIST_IDS\);\n\}/);
  assert.match(app, /useState<Set<string>>\(startingShortlist\);/);
  assert.match(app, /setQueuedModelIds\(new Set<string>\(\)\);\n\s*setShortlistIds\(startingShortlist\(\)\);/);
  assert.equal(app.match(/DEFAULT_SHORTLIST_IDS/g)?.length, 2, 'the import and startingShortlist only');
});
