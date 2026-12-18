// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
// Bug scan 2026-12-15, finding 11: a failed log write threw out of the action
// it described. With the log file unwritable, a model Ollama had deleted was
// reported as "Model delete failed" and kept its row, and every show failed
// before its first question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { appendLogLine, LOG_MAX_BYTES } = require('../electron/appLog.cjs');

function scratch(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rigmatch-applog-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function quietly(t) {
  const warnings = [];
  t.mock.method(console, 'warn', (...args) => { warnings.push(args.join(' ')); });
  return warnings;
}

test('a log line is written as one JSON line', async (t) => {
  const file = path.join(scratch(t), 'nested', 'rigmatch-log.jsonl');
  assert.equal(await appendLogLine(file, { level: 'info', message: 'one' }), true);
  assert.equal(await appendLogLine(file, { level: 'info', message: 'two' }), true);
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((entry) => entry.message), ['one', 'two']);
});

test('an unwritable log never throws: the caller carries on', async (t) => {
  const warnings = quietly(t);
  const dir = scratch(t);
  // A directory where the file should be stands in for a full or read-only
  // drive, as in the scan's probe (EISDIR).
  const blocked = path.join(dir, 'rigmatch-log.jsonl');
  mkdirSync(blocked);
  assert.equal(await appendLogLine(blocked, { message: 'x' }), false);
  // A file where the folder should be: mkdir fails (ENOTDIR or EEXIST).
  const notAFolder = path.join(dir, 'file');
  writeFileSync(notAFolder, '');
  assert.equal(await appendLogLine(path.join(notAFolder, 'rigmatch-log.jsonl'), { message: 'x' }), false);
  assert.ok(warnings.length >= 1 && warnings.length <= 2, 'reported to the console, once per error code');
  assert.match(warnings[0], /\[log\] could not write/);
});

test('the same failure is reported once, not on every line', async (t) => {
  const warnings = quietly(t);
  const blocked = path.join(scratch(t), 'rigmatch-log.jsonl');
  mkdirSync(blocked);
  for (let i = 0; i < 5; i += 1) await appendLogLine(blocked, { message: i });
  assert.equal(warnings.length, 1);
});

test('a full log is rotated to .1 before the next line', async (t) => {
  const file = path.join(scratch(t), 'rigmatch-log.jsonl');
  writeFileSync(file, Buffer.alloc(LOG_MAX_BYTES, 'a'));
  assert.equal(await appendLogLine(file, { message: 'fresh' }), true);
  assert.ok(existsSync(`${file}.1`));
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).message, 'fresh');
});

test('main.cjs writes its log only through appendLogLine', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const body = /async function appendAppLog\(entry = \{\}\) \{\n([\s\S]*?)\n\}/.exec(main)?.[1];
  assert.ok(body, 'appendAppLog is still in main.cjs');
  assert.match(body, /await appLog\.appendLogLine\(getLogFilePath\(\), logEntry\);/);
  assert.doesNotMatch(body, /fs\.(appendFile|mkdir)/);
});
