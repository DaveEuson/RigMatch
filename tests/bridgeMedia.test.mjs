// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { FOLDER, generationKind, mimeForFile, parseMediaDataUrl, savePlan, testRequest } = require('../electron/bridgeMedia.cjs');

/**
 * RigMatch Chat can ask for a picture, a video or audio. These lock what it may
 * ask for, where each result is kept, and that a result is filed only when it
 * is what was asked for.
 */

test('a request names what it wants made, and one that names nothing is a picture', () => {
  assert.equal(generationKind(undefined), 'image', 'every Chat before 0.9 sent no kind');
  assert.equal(generationKind(''), 'image');
  assert.equal(generationKind('image'), 'image');
  assert.equal(generationKind('video'), 'video');
  assert.equal(generationKind('audio'), 'audio');
  assert.equal(generationKind('speech'), null);
  assert.equal(generationKind('../../windows'), null);
  assert.equal(generationKind(['video']), null);
});

test('each kind is kept where a person would look for it', () => {
  assert.deepEqual(FOLDER, { image: 'pictures', video: 'videos', audio: 'music' });
  assert.deepEqual(savePlan('video', 'data:video/mp4;base64,AAAA'), { folder: 'videos', ext: 'mp4', base64: 'AAAA', mime: 'video/mp4' });
  assert.equal(savePlan('audio', 'data:audio/mpeg;base64,AAAA')?.ext, 'mp3');
  assert.equal(savePlan('audio', 'data:audio/mpeg;base64,AAAA')?.folder, 'music');
  assert.equal(savePlan('image', 'data:image/png;base64,AAAA')?.folder, 'pictures');
  assert.equal(parseMediaDataUrl('data:audio/wav;charset=binary;base64,AAAA')?.ext, 'wav', 'parameters before base64 are allowed');
});

test('a result that is not what was asked for is refused rather than filed', () => {
  assert.equal(savePlan('image', 'data:video/mp4;base64,AAAA'), null);
  assert.equal(savePlan('audio', 'data:text/html;base64,PGh0bWw+'), null);
  assert.equal(savePlan('video', 'not a data url'), null);
  assert.equal(savePlan('video', undefined), null);
});

test('a saved file is served back as what it is', () => {
  assert.equal(mimeForFile('C:/Users/me/Videos/RigMatch/gen-1.mp4'), 'video/mp4');
  assert.equal(mimeForFile('gen-2.mp3'), 'audio/mpeg');
  assert.equal(mimeForFile('gen-3.PNG'), 'image/png');
  assert.equal(mimeForFile('gen-4.exe'), 'application/octet-stream');
});

test('a test Chat asks for names a model and one of the things RigMatch tests', () => {
  assert.deepEqual(testRequest({ kind: 'video', model: 'file:ltx-video-2b-v0.9.5.safetensors' }),
    { kind: 'video', model: 'file:ltx-video-2b-v0.9.5.safetensors' });
  assert.deepEqual(testRequest({ kind: 'chat', model: '  qwen2.5:7b  ' }), { kind: 'chat', model: 'qwen2.5:7b' });
  // Every skill RigMatch measures can be asked for by name, including the four
  // that run on the chat model itself.
  assert.deepEqual(testRequest({ kind: 'listening', model: 'gemma4:e2b' }), { kind: 'listening', model: 'gemma4:e2b' });
  assert.deepEqual(testRequest({ kind: 'reading', model: 'gemma4:e2b' }), { kind: 'reading', model: 'gemma4:e2b' });
  assert.deepEqual(testRequest({ kind: 'code', model: 'qwen3.5:9b' }), { kind: 'code', model: 'qwen3.5:9b' });
  assert.deepEqual(testRequest({ kind: 'app', model: 'qwen3.5:9b' }), { kind: 'app', model: 'qwen3.5:9b' });
  assert.equal(testRequest({ kind: 'embedding', model: 'nomic-embed-text' }), null, 'a kind RigMatch does not test');
  assert.equal(testRequest({ kind: 'video' }), null, 'a kind with no model is not a request');
  assert.equal(testRequest({ kind: 'video', model: '   ' }), null);
  assert.equal(testRequest({ kind: 'video', model: 'x'.repeat(201) }), null);
  assert.equal(testRequest(null), null);
});

test('a reload or a crashed page fails the Chat jobs it was making, instead of leaving them running', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
  assert.match(main, /win\.webContents\.on\('did-start-navigation', \(details\) => \{\n\s+if \(details\?\.isMainFrame && !details\.isSameDocument\) failRunningJobs\(/);
  assert.match(main, /win\.webContents\.on\('render-process-gone', \(\) => failRunningJobs\(/);
  assert.match(main, /if \(job\.status === 'running'\) rememberJob\(id, \{ status: 'failed', error: reason, finishedAt: Date\.now\(\) \}\);/);
});

test('a description too long to make is answered "too long", not dropped as if RigMatch were closed', async () => {
  const { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf-8').replace(/\r\n/g, '\n');
  const start = main.indexOf('function handleGenerateRequest(');
  const handler = main.slice(start, main.indexOf("req.on('end'", start));
  // Destroying the request before answering made Chat say "RigMatch is not running".
  assert.match(handler, /if \(size > 8192\) \{\n\s+tooBig = true;\n\s+body = '';\n\s+if \(size > 1_048_576\) req\.destroy\(\);\n\s+return;/);
  assert.doesNotMatch(handler, /if \(body\.length > 8192\) \{ tooBig = true; req\.destroy\(\); \}/);
  assert.match(main, /res\.statusCode = 413;\n\s+res\.end\(JSON\.stringify\(\{ error: 'That description is too long for RigMatch to make\. Keep it under 8,000 characters\.' \}\)\);/);
});
