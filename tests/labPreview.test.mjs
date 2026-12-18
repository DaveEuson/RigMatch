// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { buildSandboxedPreviewHtml } from '../src/lib/labPreview.ts';

const CSP = 'Content-Security-Policy';

test('CSP is the first meta parsed, even when the model HTML mentions <head in a comment', () => {
  // Regression: locating the model's own <head> let a "<head" inside a comment
  // (or string) shift the CSP into an inert position, dropping network blocking.
  const model = '<!-- <head> decoy --><!doctype html><html><head><title>Game</title></head><body><script>1</script></body></html>';
  const wrapped = buildSandboxedPreviewHtml(model);
  const cspAt = wrapped.indexOf(CSP);
  assert.ok(cspAt !== -1, 'CSP is present');
  // The CSP must come before any of the model-supplied markup.
  assert.ok(cspAt < wrapped.indexOf('decoy'), 'CSP precedes the model comment');
  assert.ok(cspAt < wrapped.indexOf('<title>'), 'CSP precedes the model head content');
});

test('model scripts and canvas survive the wrap (the app can still run)', () => {
  const model = '<canvas></canvas><script>const x = 1;</script>';
  const wrapped = buildSandboxedPreviewHtml(model);
  assert.ok(wrapped.includes('<canvas></canvas>'));
  assert.ok(wrapped.includes('const x = 1;'));
  assert.ok(wrapped.startsWith('<!doctype html>'));
});

// Bug scan 2026-12-15, findings 20 and 57: in the sandboxed frame localStorage
// threw, so a game that read its high score died on its first line; confirm()
// answered Cancel at once; and RTCPeerConnection sent UDP past the CSP. The
// wrapper's first script fixes all three before the model's code runs. Here it
// runs in a window shaped like the sandboxed one (checked in Electron 42 with
// the real wrapper, CSP header and sandbox attribute).
function sandboxedWindow() {
  const shown = [];
  const body = { children: [], appendChild(node) { this.children.push(node); shown.push(node.textContent); } };
  const win = {
    document: {
      body,
      documentElement: body,
      createElement: () => ({ textContent: '', setAttribute() {}, remove() {}, onclick: null }),
    },
    setTimeout: () => 0,
    RTCPeerConnection: function RTCPeerConnection() {},
    webkitRTCPeerConnection: function webkitRTCPeerConnection() {},
    RTCDataChannel: function RTCDataChannel() {},
    alert: () => { throw new Error('the sandbox ignores alert'); },
    confirm: () => false,
    prompt: () => null,
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(win, name, {
      configurable: true,
      get() { throw new Error(`SecurityError: Failed to read the '${name}' property from 'Window': The document is sandboxed`); },
    });
  }
  win.window = win;
  return { win: vm.createContext(win), shown };
}

function runWrapped(modelHtml) {
  const wrapped = buildSandboxedPreviewHtml(modelHtml);
  const head = wrapped.slice(0, wrapped.indexOf('</head>'));
  // The wrapper writes this exact tag itself, so plain string search is enough.
  const open = head.indexOf('<script>');
  const close = head.indexOf('</script>', open);
  assert.ok(open !== -1 && close !== -1, 'the wrapper puts a script in its own <head>');
  const shim = head.slice(open + '<script>'.length, close);
  const { win, shown } = sandboxedWindow();
  vm.runInContext(shim, win);
  return { win, shown, wrapped };
}

test('the preview shim runs before the model code, after the CSP', () => {
  const { wrapped } = runWrapped('<script>window.modelRan = true;</script>');
  const shimAt = wrapped.indexOf('<script>');
  assert.ok(wrapped.indexOf(CSP) < shimAt, 'CSP first');
  assert.ok(shimAt < wrapped.indexOf('window.modelRan'), 'shim before the model');
});

test('a game can read and save its high score in the preview', () => {
  const { win } = runWrapped('<canvas></canvas><script></script>');
  const run = (code) => vm.runInContext(code, win);
  assert.equal(run("Number(localStorage.getItem('snake-best') || 0)"), 0);
  run("localStorage.setItem('snake-best', 42); localStorage.level = 3;");
  assert.equal(run("localStorage.getItem('snake-best')"), '42', 'values come back as strings, as in a browser');
  assert.equal(run("localStorage.getItem('level')"), '3', 'property writes are stored too');
  assert.equal(run('localStorage.level'), '3');
  assert.equal(run('localStorage.length'), 2);
  assert.equal(run('Object.keys(localStorage).join()'), 'snake-best,level');
  assert.equal(run('localStorage.key(0)'), 'snake-best');
  assert.equal(run("JSON.parse(localStorage.getItem('missing'))"), null);
  run("localStorage.removeItem('level')");
  assert.equal(run('localStorage.length'), 1);
  assert.equal(run('localStorage.level'), undefined);
  run("sessionStorage.setItem('s', 'v')");
  assert.equal(run("sessionStorage.getItem('s')"), 'v');
  assert.equal(run("localStorage.getItem('s')"), null, 'the two stores are separate');
  run('localStorage.clear()');
  assert.equal(run('localStorage.length'), 0);
});

test('alert, confirm and prompt show their text in the page and answer', () => {
  const { win, shown } = runWrapped('<script></script>');
  const run = (code) => vm.runInContext(code, win);
  assert.equal(run("confirm('Game over! Play again?')"), true, 'OK, so "Play again?" restarts the game');
  assert.equal(run("prompt('Your name?', 'Player 1')"), 'Player 1');
  assert.equal(run("prompt('No default')"), '');
  assert.equal(run("alert('You win!')"), undefined);
  assert.deepEqual(shown, ['Game over! Play again?', 'Your name?', 'No default', 'You win!']);
});

test('the preview has no RTCPeerConnection', () => {
  const { win } = runWrapped('<script></script>');
  assert.equal(vm.runInContext('typeof RTCPeerConnection', win), 'undefined');
  assert.equal(vm.runInContext('typeof webkitRTCPeerConnection', win), 'undefined');
  assert.equal(vm.runInContext('typeof RTCDataChannel', win), 'undefined');
});

test('the main window sends no WebRTC UDP outside a proxy', () => {
  // Covers a frame the preview nests, which the shim cannot reach.
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  assert.match(main, /win\.webContents\.setWebRTCIPHandlingPolicy\('disable_non_proxied_udp'\)/);
});
