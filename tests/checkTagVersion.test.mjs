// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versionMismatches } from '../scripts/check-tag-version.mjs';

const files = (version, cli = version) => ({
  'package.json': JSON.stringify({ version }),
  'cli/package.json': JSON.stringify({ version: cli }),
  'rigmatch-chat/package.json': JSON.stringify({ version }),
  'rigmatch-chat/src-tauri/tauri.conf.json': JSON.stringify({ version }),
  'rigmatch-chat/src-tauri/Cargo.toml': `[package]\nname = "rigmatch-chat"\nversion = "${version}"\n\n[dependencies]\nserde = { version = "1" }\n`,
});

test('a tag that matches every package passes', () => {
  const read = (file) => files('0.11.4')[file];
  assert.deepEqual(versionMismatches('v0.11.4-beta', read), []);
  assert.deepEqual(versionMismatches('refs/tags/v0.11.4-beta', read), []);
});

test('a tag on a commit whose packages say another version is refused, file by file', () => {
  const read = (file) => files('0.11.5', '0.11.4')[file];
  const bad = versionMismatches('v0.11.4-beta', read);
  assert.deepEqual(bad.map((entry) => entry.file), ['package.json', 'rigmatch-chat/package.json', 'rigmatch-chat/src-tauri/tauri.conf.json', 'rigmatch-chat/src-tauri/Cargo.toml']);
  assert.equal(bad[0].found, '0.11.5');
  assert.deepEqual(versionMismatches('not-a-tag', read), [{ file: '(tag)', found: 'not-a-tag' }]);
});

test('the release build runs the check before anything is built', () => {
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  const check = release.indexOf('node scripts/check-tag-version.mjs --tag "${GITHUB_REF_NAME}"');
  assert.ok(check > 0);
  assert.ok(check < release.indexOf('run: npm ci'), 'it fails in seconds, not after the builds');
});

test('this commit\'s packages agree with each other', () => {
  const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  assert.deepEqual(versionMismatches(`v${version}-beta`), []);
});
