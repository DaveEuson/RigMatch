// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * RigMatch Chat fixes from the 2026-12-29 bug scan. App.tsx and lib.rs need
 * Tauri to run, so they are checked in the source here; the lock itself is
 * tested in rigmatch-chat/src-tauri/src/instance.rs.
 */
const read = (file) => readFileSync(new URL(`../rigmatch-chat/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('a second Chat claims the chat folder before it opens a window', () => {
  // Each window saves its whole list, so two at once undid each other's chats.
  const rust = read('src-tauri/src/lib.rs');
  const run = rust.slice(rust.indexOf('pub fn run()'), rust.indexOf('fn open_windows'));
  assert.match(run, /window\.create = false/);
  assert.doesNotMatch(run, /if chosen_dir\.is_some\(\) \{/, 'every launch builds its windows after the claim, not only an override');
  const claim = run.indexOf('instance::claim(');
  assert.ok(claim > 0 && claim < run.indexOf('open_windows('), 'claimed before the window opens');
});

test('a reply cannot restyle or cover the Chat window', () => {
  const app = read('src/App.tsx');
  const sanitize = app.slice(app.indexOf('DOMPurify.sanitize('), app.indexOf('/** Copy a code block'));
  assert.match(sanitize, /FORBID_TAGS: \["style"\]/);
  // position: fixed inside a painted-in box stays inside it.
  const css = read('src/styles.css');
  assert.match(css, /\.rm-message-md \{[^}]*contain: paint;/);
});

test('the personality comes from the chat on screen, also when none was picked', () => {
  // At launch the open chat is found by fallback and activeConversationId is null.
  const app = read('src/App.tsx');
  assert.match(app, /const conversationPersonalityId = activeConversation\?\.personalityId;/);
  const select = app.slice(app.indexOf('const selectPersonality ='), app.indexOf('const openNewPersonality ='));
  assert.match(select, /activeConversation\?\.id/);
  assert.doesNotMatch(select, /activeConversationId/);
});
