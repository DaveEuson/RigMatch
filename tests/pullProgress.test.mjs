// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPullProgressTracker, normalizePullProgressLine } = require('../electron/pullProgress.cjs');

const line = (status, digest, completed, total) => JSON.stringify({ status, digest, completed, total });

test('the bar counts the whole model, not one layer at a time', () => {
  const tracker = createPullProgressTracker();
  // A 4 GB weights layer, then a small template layer: Ollama counts each from 0.
  const a = normalizePullProgressLine(line('pulling aaa', 'sha256:aaa', 3_960_000_000, 4_000_000_000), tracker);
  assert.equal(a.percent, 99);
  const b = normalizePullProgressLine(line('pulling bbb', 'sha256:bbb', 0, 12_000), tracker);
  // It used to fall to 0% here.
  assert.ok(b.percent >= 98, `got ${b.percent}%`);
  assert.equal(b.totalBytes, 4_000_012_000);
  const done = normalizePullProgressLine(JSON.stringify({ status: 'success' }), tracker);
  assert.equal(done.percent, 100);
  assert.equal(tracker.lastTotalBytes, 4_000_012_000, '"complete" gives the model size, not the last layer');
});

test('a line without a digest still reads as before', () => {
  const tracker = createPullProgressTracker();
  const update = normalizePullProgressLine(JSON.stringify({ status: 'downloading', completed: 50, total: 100 }), tracker);
  assert.equal(update.percent, 50);
  assert.equal(update.completedBytes, 50);
  assert.equal(normalizePullProgressLine('not json', tracker), null);
});
