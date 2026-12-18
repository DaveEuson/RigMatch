// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const security = require('../electron/security.cjs');

test('localhost URL validation accepts only local http(s) Ollama URLs', () => {
  for (const url of [
    'http://localhost:11434',
    'http://127.0.0.1:11434',
    'http://[::1]:11434',
    'https://localhost:11434',
  ]) {
    assert.doesNotThrow(() => security.assertLocalhostUrl(url), url);
  }

  for (const url of [
    'file://localhost/etc/passwd',
    'ftp://localhost:11434',
    'http://localhost.evil.test:11434',
    'http://192.168.1.10:11434',
    'http://example.com',
    'not a url',
  ]) {
    assert.throws(() => security.assertLocalhostUrl(url), /Ollama URL|Invalid Ollama URL/, url);
  }
});

test('model name validation rejects malformed or dangerous inputs', () => {
  for (const model of [
    'llama3.2:3b',
    'qwen2.5:7b',
    'hf.co/example/model-name:q4_k_m',
    'deepseek-r1:7b',
  ]) {
    assert.equal(security.assertValidModelName(model), model);
  }

  for (const model of [
    '',
    '   ',
    '../model',
    'model name',
    'https://example.com/model',
    'model\\name',
    'model\nname',
    'a'.repeat(201),
  ]) {
    assert.throws(() => security.assertValidModelName(model), /model/i, String(model));
  }
});

test('installer launch guard accepts only the installer downloaded by this session', () => {
  const tempDir = path.resolve('C:/Temp/RigMatch');
  const expectedPath = path.join(tempDir, 'OllamaSetup.exe');

  assert.equal(security.isExpectedInstallerPath(expectedPath, {
    expectedPath,
    tempDir,
    platform: 'win32',
  }), true);

  assert.equal(security.isExpectedInstallerPath(path.join(tempDir, 'other.exe'), {
    expectedPath,
    tempDir,
    platform: 'win32',
  }), false);

  assert.equal(security.isExpectedInstallerPath(path.join(tempDir, '..', 'OllamaSetup.exe'), {
    expectedPath,
    tempDir,
    platform: 'win32',
  }), false);
});

test('trusted renderer URL validation allows packaged file and local dev origins only', () => {
  const packagedIndexPath = path.resolve('dist/index.html');
  const packagedUrl = pathToFileURL(packagedIndexPath).toString();

  assert.equal(security.isTrustedRendererUrl(packagedUrl, { packagedIndexPath }), true);
  assert.equal(security.isTrustedRendererUrl('http://127.0.0.1:5173', { isDev: true, packagedIndexPath }), true);
  assert.equal(security.isTrustedRendererUrl('http://localhost:5173', { isDev: true, packagedIndexPath }), true);

  assert.equal(security.isTrustedRendererUrl('http://127.0.0.1:5174', { isDev: true, packagedIndexPath }), false);
  assert.equal(security.isTrustedRendererUrl('https://evil.test', { isDev: true, packagedIndexPath }), false);
  assert.equal(security.isTrustedRendererUrl(pathToFileURL(path.resolve('other.html')).toString(), { packagedIndexPath }), false);
});

// The live sweep on 2026-10-24: every Copy button copied nothing, and the main
// log said `[permissions] refused "clipboard-sanitized-write"`.
const packagedIndexPath = path.resolve('dist/index.html');
const appUrl = pathToFileURL(packagedIndexPath).toString();
const isTrustedUrl = (url) => security.isTrustedRendererUrl(url, { packagedIndexPath });
const refusal = (permission, details) => security.permissionRefusal(permission, details, { isTrustedUrl });

test("RigMatch's own page may write to the clipboard", () => {
  assert.equal(refusal('clipboard-sanitized-write', { requestingUrl: appUrl, isMainFrame: true }), null);
  assert.equal(
    security.permissionRefusal('clipboard-sanitized-write', { requestingUrl: 'http://127.0.0.1:5173/', isMainFrame: true }, {
      isTrustedUrl: (url) => security.isTrustedRendererUrl(url, { isDev: true, packagedIndexPath }),
    }),
    null,
    'the dev server is RigMatch too',
  );
});

test('a frame or another page may not write to the clipboard', () => {
  // The App Builder and demo previews run model-written code in frames.
  assert.match(refusal('clipboard-sanitized-write', { requestingUrl: appUrl, isMainFrame: false }), /own page/);
  assert.match(refusal('clipboard-sanitized-write', { requestingUrl: 'blob:file:///4b2c', isMainFrame: false }), /own page/);
  assert.match(refusal('clipboard-sanitized-write', { requestingUrl: 'https://evil.test/', isMainFrame: true }), /own page/);
  assert.match(refusal('clipboard-sanitized-write', { requestingUrl: appUrl }), /own page/, 'unknown frame: refused');
  assert.match(refusal('clipboard-sanitized-write', {}), /own page/);
});

test('notifications and the microphone are RigMatch\'s own page\'s too, never a frame\'s', () => {
  // A model-written App Builder preview posted desktop notifications as
  // RigMatch (bug scan 2026-12-15, finding 18).
  const own = { requestingUrl: appUrl, isMainFrame: true };
  assert.equal(refusal('notifications', own), null, 'What\'s New\'s new-model alerts');
  assert.equal(refusal('media', { ...own, mediaTypes: ['audio'] }), null, 'the listening test');
  assert.equal(refusal('audioCapture', own), null);
  for (const frame of [{ requestingUrl: 'rigmatch-preview://app/p1', isMainFrame: false }, { requestingUrl: appUrl, isMainFrame: false }, { requestingUrl: appUrl }, {}]) {
    assert.match(refusal('notifications', frame), /only RigMatch's own page may use notifications/, JSON.stringify(frame));
    assert.match(refusal('media', { ...frame, mediaTypes: ['audio'] }), /only RigMatch's own page may use media/, JSON.stringify(frame));
  }
  assert.match(refusal('notifications', { requestingUrl: 'https://evil.test/', isMainFrame: true }), /own page/);
});

test('the rest of the allowlist is unchanged', () => {
  assert.match(refusal('media', { requestingUrl: appUrl, isMainFrame: true, mediaTypes: ['audio', 'video'] }), /only audio/);
  for (const permission of ['clipboard-read', 'geolocation', 'midi', 'usb', 'serial']) {
    assert.match(refusal(permission, { requestingUrl: appUrl, isMainFrame: true }), /not in ALLOWED_PERMISSIONS/, permission);
  }
});
