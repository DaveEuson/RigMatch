// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { ADVANCED_LAB_STORAGE_KEY } = await import('../src/lib/appConfig.ts');
const { compactForStorage, readAdvancedLabResults, writeAdvancedLabResults, labSaveFailure, READING_PICTURE_MAX_CHARS } =
  await import('../src/lib/labResults.ts');

/**
 * Full bug scan, 2026-12-15, finding 1 (High). Every reading test saved the
 * picture it showed, drawn to a PNG of about 1.7 million characters, and all
 * Lab results share one key in the app's 10 MB of storage. Three to five
 * reading tests filled it; after that results, chats and answer text were
 * dropped. A built-in picture is now kept by its id and an upload as a small
 * copy, and pictures already saved are left out at the next save.
 */

const MIB = 1024 * 1024;

/** localStorage with Chromium's 10 MiB, counted in UTF-16 code units as Chromium does. */
function installStorage(limit = 10 * MIB / 2) {
  const store = new Map();
  const used = () => [...store].reduce((sum, [k, v]) => sum + k.length + v.length, 0);
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        const before = store.get(k);
        store.set(k, v);
        if (used() > limit) {
          if (before === undefined) store.delete(k); else store.set(k, before);
          throw Object.assign(new Error('quota exceeded'), { name: 'QuotaExceededError' });
        }
      },
      removeItem: (k) => store.delete(k),
    },
  };
  return { used };
}
afterEach(() => { delete globalThis.window; });

const OLD_PNG = `data:image/png;base64,${'A'.repeat(1_700_000)}`;
const reading = (model, extra = {}) => ({
  model,
  challenge: 'image-recognition',
  score: 80,
  grade: 'B',
  elapsedMs: 4000,
  response: 'A robot host in a suit holds a microphone.',
  checks: [],
  completedAt: '2026-12-15T10:00:00.000Z',
  ...extra,
});

test('a reading test of a built-in picture saves the id, not the picture', () => {
  const source = readFileSync(new URL('../src/lib/labChallenges.ts', import.meta.url), 'utf8');
  const run = source.slice(source.indexOf('export async function runAdvancedVisionChallenge('));
  const saved = run.slice(run.indexOf("challenge: 'image-recognition',"), run.indexOf('completedAt:'));
  assert.doesNotMatch(saved, /^\s*imageDataUrl,$/m, 'the PNG is saved with every result again');
  assert.match(run, /const shown = picture \? undefined : await visionThumbnail\(imageDataUrl\);/);
});

test('ten reading tests on five models fit, where four used to fill storage', () => {
  const { used } = installStorage();
  const results = {};
  for (let i = 0; i < 10; i += 1) {
    // As the run made them before this fix, picture and all.
    results[`image-recognition:model-${i}`] = reading(`model-${i}`, { picture: 'robot', imageDataUrl: OLD_PNG });
    assert.equal(writeAdvancedLabResults(results), true, `result ${i + 1} was not saved`);
  }
  assert.equal(labSaveFailure(), null);
  assert.ok(used() < 50_000, `${used()} characters for ten results`);
  const back = readAdvancedLabResults();
  assert.equal(back['image-recognition:model-9'].picture, 'robot');
  assert.equal(back['image-recognition:model-9'].imageDataUrl, undefined);
});

test('a store already full of pictures is shrunk by the next save', () => {
  installStorage();
  const full = {};
  for (let i = 0; i < 3; i += 1) full[`image-recognition:old-${i}`] = reading(`old-${i}`, { picture: 'lineup', imageDataUrl: OLD_PNG });
  // What 0.11.4 left behind: near the limit, written without compacting.
  window.localStorage.setItem(ADVANCED_LAB_STORAGE_KEY, JSON.stringify(full));
  const next = { ...readAdvancedLabResults(), 'code:new': { ...reading('new'), challenge: 'code', response: 'x'.repeat(40_000) } };
  assert.equal(writeAdvancedLabResults(next), true);
  const back = readAdvancedLabResults();
  assert.equal(Object.keys(back).length, 4);
  assert.ok(Object.values(back).every((result) => !result.imageDataUrl));
});

test('an uploaded picture keeps its small copy; a full-size one saved before is left out', () => {
  const thumb = `data:image/jpeg;base64,${'B'.repeat(20_000)}`;
  const compact = compactForStorage({
    upload: reading('a', { imageDataUrl: thumb }),
    oldUpload: reading('b', { imageDataUrl: `data:image/png;base64,${'C'.repeat(READING_PICTURE_MAX_CHARS + 1)}` }),
    picture: { ...reading('c'), challenge: 'image-generation', imageDataUrl: OLD_PNG },
  });
  assert.equal(compact.upload.imageDataUrl, thumb);
  assert.equal(compact.oldUpload.imageDataUrl, undefined);
  assert.equal(compact.oldUpload.response, 'A robot host in a suit holds a microphone.');
  assert.equal(compact.picture.imageDataUrl, OLD_PNG, 'a picture a model made is the result itself, and stays');
});

test('the reading picture is drawn from its id where the result is shown', () => {
  const panel = readFileSync(new URL('../src/components/SkillTestPanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /<img src=\{readingPictureSrc\(last\)\} alt="The test picture it described" \/>/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /kind: 'vision', imageDataUrl: readingPictureSrc\(result\),/);
});
