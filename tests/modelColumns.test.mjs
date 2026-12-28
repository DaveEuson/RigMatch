// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ACTIONS_MIN_WIDTH, MODEL_COLUMN_WIDTHS, columnsThatYield } from '../src/lib/modelColumns.ts';

const names = (width, options) => [...columnsThatYield(width, options)].sort();
const left = (width, options = {}) => {
  const gone = columnsThatYield(width, options);
  const used = Object.entries(MODEL_COLUMN_WIDTHS).reduce((sum, [name, w]) => sum + (gone.has(name) ? 0 : w), 0);
  return width - used - (options.added ? 104 : 0);
};

test('the row buttons always have room at every table width the window opens at', () => {
  // 650 is the table at a 1240 window with the filter panel open, the tightest
  // default. At 1366 the table is 776 and Actions got 54 of the 174 it needs,
  // so every button on the page was cut off.
  for (let width = 650; width <= 1600; width += 1) {
    assert.ok(left(width) >= ACTIONS_MIN_WIDTH, `${width}: ${left(width)}`);
  }
});

test('the least useful column goes first, and only as many as it takes', () => {
  assert.deepEqual(names(1330), []);
  assert.deepEqual(names(946), ['popularity']);
  assert.deepEqual(names(850), ['from', 'popularity']);
  assert.deepEqual(names(776), ['from', 'maker', 'popularity']);
  assert.deepEqual(names(690), ['from', 'goodFor', 'maker', 'popularity']);
});

test('the Added column under the Installed filter is counted', () => {
  assert.ok(left(850, { added: true }) >= ACTIONS_MIN_WIDTH);
});

test('the name, size, status and match never go', () => {
  assert.deepEqual(names(300), ['from', 'goodFor', 'maker', 'popularity']);
});

test('nothing is hidden before the table has been measured', () => {
  assert.deepEqual(names(0), []);
});
