// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HUGGING_FACE_TOKEN_STORAGE_KEY,
  loadHuggingFaceToken,
  readHuggingFaceToken,
  resetHuggingFaceTokenForTests,
  subscribeHuggingFaceToken,
  writeHuggingFaceToken,
} from '../src/lib/huggingFaceToken.ts';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    map,
  };
}

function encryptedStore() {
  const kept = new Map();
  return {
    kept,
    get: async (name) => ({ available: true, value: kept.get(name) ?? '' }),
    set: async (name, value) => { if (value) kept.set(name, value); else kept.delete(name); return { available: true }; },
  };
}

test('a plain-text token in local storage is moved into the encrypted store', async () => {
  resetHuggingFaceTokenForTests();
  const storage = memoryStorage({ [HUGGING_FACE_TOKEN_STORAGE_KEY]: 'hf_plaintexttokenplaintexttoken1234' });
  const bridge = encryptedStore();
  await loadHuggingFaceToken(bridge, storage);
  assert.equal(readHuggingFaceToken(), 'hf_plaintexttokenplaintexttoken1234');
  assert.equal(bridge.kept.get('hf-token'), 'hf_plaintexttokenplaintexttoken1234');
  assert.equal(storage.map.has(HUGGING_FACE_TOKEN_STORAGE_KEY), false, 'no plain-text copy is left');
});

test('a save goes to the encrypted store, and an empty one clears it', async () => {
  resetHuggingFaceTokenForTests();
  const storage = memoryStorage();
  const bridge = encryptedStore();
  await loadHuggingFaceToken(bridge, storage);
  let heard = 0;
  subscribeHuggingFaceToken(() => { heard += 1; });
  await writeHuggingFaceToken('hf_newtokennewtokennewtokennewtoken12', bridge, storage);
  assert.equal(bridge.kept.get('hf-token'), 'hf_newtokennewtokennewtokennewtoken12');
  assert.equal(storage.map.size, 0);
  assert.ok(heard >= 1, 'a subscriber hears the change');
  await writeHuggingFaceToken('', bridge, storage);
  assert.equal(bridge.kept.has('hf-token'), false);
  assert.equal(readHuggingFaceToken(), '');
});

test('a save made before the first load finished is not undone by it', async () => {
  resetHuggingFaceTokenForTests();
  const bridge = encryptedStore();
  bridge.kept.set('hf-token', 'hf_oldtokenoldtokenoldtokenoldtoken12');
  const storage = memoryStorage();
  const load = loadHuggingFaceToken(bridge, storage);
  const save = writeHuggingFaceToken('hf_newtokennewtokennewtokennewtoken12', bridge, storage);
  await Promise.all([load, save]);
  assert.equal(readHuggingFaceToken(), 'hf_newtokennewtokennewtokennewtoken12');
  assert.equal(bridge.kept.get('hf-token'), 'hf_newtokennewtokennewtokennewtoken12');
});

test('with no encryption the token stays in local storage, as before', async () => {
  resetHuggingFaceTokenForTests();
  const storage = memoryStorage();
  const bridge = { get: async () => ({ available: false, value: '' }), set: async () => ({ available: false }) };
  await writeHuggingFaceToken('hf_localtokenlocaltokenlocaltoken1234', bridge, storage);
  assert.equal(storage.map.get(HUGGING_FACE_TOKEN_STORAGE_KEY), 'hf_localtokenlocaltokenlocaltoken1234');
});
