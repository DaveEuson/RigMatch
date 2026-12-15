// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { externalLinkTarget } from '../rigmatch-chat/src/lib/links.ts';

/**
 * Full bug scan, 2026-12-15, finding 24: clicking "http://localhost:PORT" in an
 * answer replaced the whole Chat window with "Startup error".
 */

const BASE = 'http://tauri.localhost/';

test('a placeholder address a model wrote opens nothing and does not throw', () => {
  for (const href of ['http://localhost:PORT', 'http://localhost:PORT/docs', 'http://your-server-ip:port/api']) {
    assert.equal(externalLinkTarget(href, BASE), null, href);
  }
});

test('a real web address still opens in the browser', () => {
  assert.equal(externalLinkTarget('https://ollama.com/library/qwen3', BASE), 'https://ollama.com/library/qwen3');
  assert.equal(externalLinkTarget('http://localhost:11434/api/tags', BASE), 'http://localhost:11434/api/tags');
});

test("only http and https leave Chat, and Chat's own pages do not", () => {
  for (const href of ['file:///C:/Windows/System32', 'ms-settings:privacy', 'javascript:alert(1)', 'mailto:a@b.c', '#section', '/assets/x.png']) {
    assert.equal(externalLinkTarget(href, BASE), null, href);
  }
});

test("the startup error page stops listening once React is running", () => {
  const main = readFileSync(new URL('../rigmatch-chat/src/main.tsx', import.meta.url), 'utf-8');
  const render = main.indexOf('.render(');
  const cleared = main.indexOf('window.onerror = null');
  assert.ok(render !== -1 && cleared > render, 'main.tsx clears window.onerror after rendering');
  const app = readFileSync(new URL('../rigmatch-chat/src/App.tsx', import.meta.url), 'utf-8');
  assert.match(app, /externalLinkTarget\(link\.href, window\.location\.href\)/);
  assert.doesNotMatch(app, /new URL\(link\.href/);
});
