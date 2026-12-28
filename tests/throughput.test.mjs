// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { formatThroughput } from '../src/lib/format.ts';

// The speed sub-score maps 100 tok/s to 100 and clamps, so it cannot be read
// back as a rate: on a 12GB card every model at or above 100 tok/s scores 100.
// These lock the rule that display prefers the rate actually measured.

test('uses the measured rate rather than inferring one from the sub-score', () => {
  // Real readings from an RTX 4070 on an idle card. All three saturate `speed`,
  // yet they differ by more than 3x -- inferring a rate would erase that.
  assert.equal(formatThroughput({ speed: 100, tokensPerSecond: 364.9 }), '365 tok/s');
  assert.equal(formatThroughput({ speed: 100, tokensPerSecond: 127.4 }), '127 tok/s');
  assert.equal(formatThroughput({ speed: 100, tokensPerSecond: 108.6 }), '109 tok/s');
});

test('keeps a decimal for slow models where whole numbers lose too much', () => {
  // A contended run: 10.7 tok/s must not round to a bare "11" that reads as the
  // same measurement as 10.0.
  assert.equal(formatThroughput({ speed: 6, tokensPerSecond: 10.7 }), '10.7 tok/s');
  assert.equal(formatThroughput({ speed: 2, tokensPerSecond: 3.42 }), '3.4 tok/s');
});

test('says so when no speed was saved, and never works one out from the score', () => {
  // The fallback read a speed back from the 0-100 score, on a scale the score
  // stopped using: 75 means about 39 tok/s since v7 and it said "~10 tok/s".
  for (const missing of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(formatThroughput({ tokensPerSecond: missing }), 'speed not saved', String(missing));
  }
});

test('no screen shows a time guessed from the speed score', () => {
  // Results listed "~1s" and "~20s" beside each model, which nobody had timed.
  const dir = new URL('../src/', import.meta.url);
  for (const file of readdirSync(dir, { recursive: true }).filter((name) => /\.tsx?$/.test(name))) {
    assert.doesNotMatch(readFileSync(new URL(file.replaceAll('\\', '/'), dir), 'utf8'), /getResponseEstimate|scoreToToks/, file);
  }
});
