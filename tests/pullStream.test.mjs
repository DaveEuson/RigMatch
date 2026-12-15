// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { localStream } = createRequire(import.meta.url)('../electron/localHttp.cjs');

/**
 * Full bug scan, 2026-12-15, finding 10. Node's fetch drops a body that has
 * sent nothing for 300 seconds, whatever the caller's own timer says. Ollama
 * is that quiet while it checks a large download on a slow disk, so a pull
 * near 99% failed as "Cannot reach local Ollama", and every retry the same.
 * The pull now reads its stream over node:http, where the pull's own
 * ten-minute silence timer is the only one. The 300 seconds themselves were
 * proven by hand against a stand-in (see the PR); these pin the stream.
 */

function serve(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}`,
      close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
    }));
  });
}

async function readAll(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (true) {
    const { value, done } = await reader.read();
    if (value) text += decoder.decode(value, { stream: !done });
    if (done) return text;
  }
}

test('the pull is not on fetch', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const start = main.indexOf('async function pullModel(');
  assert.notEqual(start, -1);
  const source = main.slice(start, main.indexOf('\n}\n', start));
  assert.doesNotMatch(source, /\bfetch\(/);
  assert.match(source, /localStream\(`\$\{baseUrl\}\/api\/pull`/);
});

test('it posts the body and streams the answer as it arrives', async () => {
  let seen = null;
  const server = await serve((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      seen = { method: req.method, length: req.headers['content-length'], body };
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write('{"status":"pulling manifest"}\n');
      setTimeout(() => res.end('{"status":"success"}\n'), 300);
    });
  });
  try {
    const payload = JSON.stringify({ model: 'm', stream: true });
    const response = await localStream(`${server.url}/api/pull`, { method: 'POST', body: payload });
    assert.equal(response.ok, true);
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /pulling manifest/, 'the first line arrives before the last is sent');
    reader.releaseLock();
    assert.match(await readAll(response), /success/);
    assert.deepEqual(seen, { method: 'POST', length: String(Buffer.byteLength(payload)), body: payload });
  } finally {
    await server.close();
  }
});

test("an error answer keeps its status and Ollama's words", async () => {
  const server = await serve((_req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"pull model manifest: file does not exist"}');
  });
  try {
    const response = await localStream(`${server.url}/api/pull`, { method: 'POST', body: '{}' });
    assert.equal(response.ok, false);
    assert.equal(response.status, 500);
    assert.equal(response.statusText, 'Internal Server Error');
    assert.match(await response.text(), /file does not exist/);
  } finally {
    await server.close();
  }
});

test('Stop ends the stream with an AbortError, before or after the headers', async () => {
  const server = await serve((_req, res) => {
    res.writeHead(200);
    res.write('{"status":"pulling"}\n');
  });
  try {
    const controller = new AbortController();
    const response = await localStream(`${server.url}/api/pull`, { method: 'POST', body: '{}', signal: controller.signal });
    const reader = response.body.getReader();
    await reader.read();
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(reader.read(), { name: 'AbortError' });

    const already = new AbortController();
    already.abort();
    await assert.rejects(localStream(`${server.url}/api/pull`, { signal: already.signal }), { name: 'AbortError' });
  } finally {
    await server.close();
  }
});

test('a connection that closes partway is a reset; one that is refused has a code', async () => {
  const server = await serve((_req, res) => {
    res.writeHead(200, { 'Content-Length': '1000' });
    res.write('{"status":"pulling"}\n');
    setTimeout(() => res.socket.destroy(), 50);
  });
  try {
    const response = await localStream(`${server.url}/api/pull`, { method: 'POST', body: '{}' });
    await assert.rejects(readAll(response), { code: 'ECONNRESET' });
  } finally {
    await server.close();
  }
  const gone = await serve(() => {});
  const url = gone.url;
  await gone.close();
  await assert.rejects(localStream(`${url}/api/pull`, { method: 'POST', body: '{}' }), (error) => typeof error.code === 'string');
});
