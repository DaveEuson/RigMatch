#!/usr/bin/env node
// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
//
// The tag being released must name the version every package says it is.
//
// Nothing checked this before publishing. A tag pushed late, onto a commit
// whose package.json had already moved on (or not yet moved), built and
// published that commit's files under the tag's name, and marked it Latest.
//
//   node scripts/check-tag-version.mjs --tag v0.11.4-beta
//
// Exits 1, naming each file that disagrees.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeVersion } from './build-release-notes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Each file that carries the app's version, and how to read it. */
const VERSION_FILES = [
  { file: 'package.json', read: (text) => JSON.parse(text).version },
  { file: 'cli/package.json', read: (text) => JSON.parse(text).version },
  { file: 'rigmatch-chat/package.json', read: (text) => JSON.parse(text).version },
  { file: 'rigmatch-chat/src-tauri/tauri.conf.json', read: (text) => JSON.parse(text).version },
  // The [package] version, the first `version =` line in the file.
  { file: 'rigmatch-chat/src-tauri/Cargo.toml', read: (text) => text.match(/^version\s*=\s*"([^"]+)"/m)?.[1] },
];

/** The files whose version is not the tag's, as { file, found }. */
export function versionMismatches(tag, readFile = (file) => readFileSync(join(ROOT, file), 'utf8')) {
  const wanted = normalizeVersion(String(tag ?? '').replace(/^refs\/tags\//, ''));
  if (!/^\d+\.\d+\.\d+$/.test(wanted)) return [{ file: '(tag)', found: String(tag ?? '') }];
  const mismatches = [];
  for (const { file, read } of VERSION_FILES) {
    let found;
    try { found = read(readFile(file)); } catch { found = undefined; }
    if (found !== wanted) mismatches.push({ file, found: found ?? '(unreadable)' });
  }
  return mismatches;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const index = process.argv.indexOf('--tag');
  const tag = index > 0 ? process.argv[index + 1] : '';
  const mismatches = versionMismatches(tag);
  if (mismatches.length) {
    const wanted = normalizeVersion(String(tag ?? ''));
    console.error(`The tag ${tag || '(none)'} is not the version these files say:`);
    for (const { file, found } of mismatches) console.error(`  ${file}: ${found}${wanted ? ` (the tag says ${wanted})` : ''}`);
    process.exit(1);
  }
  console.log(`Tag ${tag} matches every package version.`);
}
