// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { loadOpenRouterKey, saveOpenRouterKey } = await import('../src/lib/openRouterKey.ts');
const { createSecretStore, createSecretHandlers } = require('../electron/secretStore.cjs');

/**
 * The 0.11.3 bug scan (2026-11-28): a save the encrypted store failed was
 * answered "no keyring", so the page wrote the new key to local storage, and
 * the next launch found the old encrypted key, deleted the newer copy and
 * returned the old one. Clearing the key failed the same way.
 */

const KEY = 'rigmatch:openrouter-key:v1';
const fakeSafeStorage = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from(`enc:${[...text].reverse().join('')}`),
  decryptString: (buffer) => [...buffer.toString().replace(/^enc:/, '')].reverse().join(''),
});

/** Local storage, plus a bridge that answers as main.cjs does and can be told to fail. */
function fakePage({ legacy = '', available = true } = {}) {
  const local = new Map(legacy ? [[KEY, legacy]] : []);
  const storage = { getItem: (key) => local.get(key) ?? null, setItem: (key, value) => local.set(key, value), removeItem: (key) => local.delete(key) };
  const folder = mkdtempSync(join(tmpdir(), 'rigmatch-secrets-'));
  const store = createSecretStore({ file: join(folder, 'secrets.json'), safeStorage: fakeSafeStorage(available) });
  const handlers = createSecretHandlers(store);
  const page = { local, storage, store, broken: false, done: () => rmSync(folder, { recursive: true, force: true }) };
  page.bridge = {
    get: async (name) => handlers.get(name),
    set: async (name, value) => (page.broken ? { available: true, error: true } : handlers.set(name, value)),
  };
  return page;
}

test('a save the encrypted store fails keeps the new key, and the old one does not come back', async () => {
  const page = fakePage({ legacy: 'sk-or-old-456' });
  try {
    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: 'sk-or-old-456', place: 'secure' });
    page.broken = true;
    assert.equal(await saveOpenRouterKey(page.bridge, page.storage, 'secure', 'sk-or-new-789'), 'local', 'the new key is kept where it can be');
    assert.equal(page.store.read('openrouter-key').value, 'sk-or-old-456', 'the store still holds the old one');

    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: 'sk-or-new-789', place: 'local' }, 'next launch, store still failing');
    assert.equal(page.local.get(KEY), 'sk-or-new-789', 'not deleted while the store cannot take it');

    page.broken = false;
    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: 'sk-or-new-789', place: 'secure' }, 'next launch, store back');
    assert.equal(page.store.read('openrouter-key').value, 'sk-or-new-789', 'moved into the store');
    assert.equal(page.local.size, 0, 'and out of local storage');
  } finally {
    page.done();
  }
});

test('clearing the key through a failing store does not bring the old key back', async () => {
  const page = fakePage({ legacy: 'sk-or-old-456' });
  try {
    await loadOpenRouterKey(page.bridge, page.storage);
    page.broken = true;
    assert.equal(await saveOpenRouterKey(page.bridge, page.storage, 'secure', ''), 'local');
    assert.equal(page.store.read('openrouter-key').value, 'sk-or-old-456', 'the store could not be emptied');

    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: '', place: 'local' }, 'next launch, store still failing');
    page.broken = false;
    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: '', place: 'secure' }, 'next launch, store back');
    assert.equal(page.store.read('openrouter-key').value, '', 'emptied then');
    assert.equal(page.local.size, 0, 'and the marker is gone');
    assert.deepEqual(await loadOpenRouterKey(page.bridge, page.storage), { value: '', place: 'secure' });
  } finally {
    page.done();
  }
});

test('a key kept in local storage after a failure can still be cleared from the store', async () => {
  const page = fakePage({ legacy: 'sk-or-old-456' });
  try {
    await loadOpenRouterKey(page.bridge, page.storage);
    page.broken = true;
    await saveOpenRouterKey(page.bridge, page.storage, 'secure', 'sk-or-new-789');
    page.broken = false;
    assert.equal(await saveOpenRouterKey(page.bridge, page.storage, 'local', ''), 'secure', 'place local, empty, and the store works again');
    assert.deepEqual([page.store.read('openrouter-key').value, page.local.size], ['', 0]);
  } finally {
    page.done();
  }
});

test('a computer with no encryption still keeps the key in local storage, and clearing removes it', async () => {
  const linux = fakePage({ legacy: 'sk-or-old-456', available: false });
  try {
    assert.deepEqual(await loadOpenRouterKey(linux.bridge, linux.storage), { value: 'sk-or-old-456', place: 'local' });
    assert.equal(await saveOpenRouterKey(linux.bridge, linux.storage, 'local', 'sk-or-new-789'), 'local');
    assert.equal(linux.local.get(KEY), 'sk-or-new-789');
    assert.equal(await saveOpenRouterKey(linux.bridge, linux.storage, 'local', ''), 'local');
    assert.equal(linux.local.size, 0, 'no marker where nothing is encrypted');
    assert.deepEqual(await loadOpenRouterKey(linux.bridge, linux.storage), { value: '', place: 'local' });
  } finally {
    linux.done();
  }
});

test('a marker left by a failed clear goes away where the encryption has gone', async () => {
  const page = fakePage({ legacy: 'sk-or-old-456' });
  try {
    await loadOpenRouterKey(page.bridge, page.storage);
    page.broken = true;
    await saveOpenRouterKey(page.bridge, page.storage, 'secure', '');
    assert.equal(page.local.size, 1, 'marker written');
    const noKeyring = fakePage({ available: false });
    noKeyring.local.set(KEY, page.local.get(KEY));
    try {
      assert.deepEqual(await loadOpenRouterKey(noKeyring.bridge, noKeyring.storage), { value: '', place: 'local' });
      assert.equal(noKeyring.local.size, 0);
    } finally {
      noKeyring.done();
    }
    assert.deepEqual(await loadOpenRouterKey(undefined, page.storage), { value: '', place: 'local' }, 'and with no bridge at all');
    assert.equal(page.local.size, 0);
  } finally {
    page.done();
  }
});

test('the IPC handlers say "failed" for a failed call and "no encryption" only for that', () => {
  const folder = mkdtempSync(join(tmpdir(), 'rigmatch-secrets-'));
  try {
    const file = join(folder, 'secrets.json');
    mkdirSync(file); // a folder where the file belongs: the rename cannot succeed
    const handlers = createSecretHandlers(createSecretStore({ file, safeStorage: fakeSafeStorage() }));
    assert.deepEqual(handlers.set('openrouter-key', 'sk-or-test-123'), { available: true, error: true });
    assert.equal(existsSync(`${file}.tmp`), false, 'the half-made temp file is removed');
    assert.deepEqual(handlers.set('hf-token', 'x'), { available: true, error: true }, 'a name that is not kept');
    assert.deepEqual(handlers.get('hf-token'), { available: true, value: '', error: true });

    const none = createSecretHandlers(createSecretStore({ file: join(folder, 'other.json'), safeStorage: fakeSafeStorage(false) }));
    assert.deepEqual(none.set('openrouter-key', 'sk-or-test-123'), { available: false });
    assert.deepEqual(none.get('openrouter-key'), { available: false, value: '' });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('the store refuses a value it cannot keep instead of wiping or cutting the key', () => {
  const folder = mkdtempSync(join(tmpdir(), 'rigmatch-secrets-'));
  try {
    const store = createSecretStore({ file: join(folder, 'secrets.json'), safeStorage: fakeSafeStorage() });
    store.write('openrouter-key', 'sk-or-test-123');
    assert.throws(() => store.write('openrouter-key', undefined), /A secret is text/);
    assert.throws(() => store.write('openrouter-key', 42), /A secret is text/);
    assert.throws(() => store.write('openrouter-key', 'k'.repeat(4097)), /at most 4096 characters/);
    assert.equal(store.read('openrouter-key').value, 'sk-or-test-123', 'the key stays');
    store.write('openrouter-key', 'k'.repeat(4096));
    assert.equal(store.read('openrouter-key').value.length, 4096, 'the longest one is kept whole');
    const handlers = createSecretHandlers(store);
    assert.deepEqual(handlers.set('openrouter-key', null), { available: true, error: true });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
