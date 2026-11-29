// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MODEL_NEWS_PAGE_SIZE,
  countModelNews,
  getEmptyModelNewsState,
  getModelNewsId,
  getModelNewsItems,
  getModelNewsPage,
  groupModelNews,
  notifyNewModelDrops,
  reconcileModelNews,
} from '../src/lib/modelNews.ts';

// What's New decides a claim the user reads: "3 new models found." Nothing
// tested it before useModelNews was extracted, and the extraction is the moment
// to fix that — the refactor asserts this behavior is unchanged, so the
// behavior needs saying out loud somewhere.

const model = (name, tag = 'latest') => ({ id: `${name}:${tag}`, name, tag });

test('the first ever scan announces nothing', () => {
  // Everything is new on a fresh install. Announcing it would greet a first-run
  // user with "347 new models found", which is true of the catalog and false
  // about their situation.
  const catalog = [model('llama3'), model('gemma3'), model('qwen2.5')];
  const { isBootstrap, state } = reconcileModelNews(catalog, getEmptyModelNewsState());

  assert.equal(isBootstrap, true);
  assert.deepEqual(state.latestNewModelIds, [], 'a first run must announce nothing');
  assert.equal(state.knownModelIds.length, 3, 'but it must remember what it saw');
});

test('a model that appears after bootstrap is announced once', () => {
  const first = reconcileModelNews([model('llama3')], getEmptyModelNewsState());
  const second = reconcileModelNews([model('llama3'), model('gemma3')], first.state);

  assert.equal(second.isBootstrap, false);
  assert.deepEqual(second.state.latestNewModelIds, [getModelNewsId(model('gemma3'))]);

  // Scanning again with the same catalog must not re-announce it.
  const third = reconcileModelNews([model('llama3'), model('gemma3')], second.state);
  assert.deepEqual(third.state.latestNewModelIds, [], 'a known model is not new twice');
});

test('a model that disappears from the catalog stays known', () => {
  // Ollama's index is not stable; a model dropping out for one scan and coming
  // back must not read as a new arrival.
  const first = reconcileModelNews([model('llama3'), model('gemma3')], getEmptyModelNewsState());
  const without = reconcileModelNews([model('llama3')], first.state);
  const back = reconcileModelNews([model('llama3'), model('gemma3')], without.state);

  assert.deepEqual(back.state.latestNewModelIds, [], 'a returning model is not a new one');
  assert.ok(back.state.knownModelIds.includes(getModelNewsId(model('gemma3'))));
});

test('first-seen timestamps survive later scans', () => {
  const first = reconcileModelNews([model('llama3')], getEmptyModelNewsState());
  const id = getModelNewsId(model('llama3'));
  const originallySeen = first.state.firstSeenById[id];
  assert.ok(originallySeen, 'a first-seen time is recorded');

  const later = reconcileModelNews([model('llama3'), model('gemma3')], first.state);
  assert.equal(later.state.firstSeenById[id], originallySeen, 'the original sighting is not overwritten');
});

test('known ids stay deduplicated and sorted', () => {
  const first = reconcileModelNews([model('zephyr'), model('alpha')], getEmptyModelNewsState());
  const second = reconcileModelNews([model('alpha'), model('mistral')], first.state);

  const ids = second.state.knownModelIds;
  assert.deepEqual(ids, [...new Set(ids)], 'no duplicates');
  assert.deepEqual(ids, [...ids].sort(), 'sorted, so the stored state is stable between runs');
});

test('a model with no id falls back to name:tag', () => {
  // The catalog does not always carry an id, and an empty one would collapse
  // every such model onto a single key — every one of them looking known.
  const a = getModelNewsId({ id: '', name: 'llama3', tag: '8b' });
  const b = getModelNewsId({ id: '', name: 'llama3', tag: '70b' });
  assert.notEqual(a, b, 'different tags are different models');
  assert.ok(a && b, 'neither is empty');
});

// "New" means newly released. 0.11.3 began listing every size of a family the
// scan did not open, and the first launch after the update flagged 23 old
// families (qwen3-next, olmo-3, cogito-2.1, ...) as new: each had been one
// "latest" row, and its sizes were ids the state had never seen.

test('a new size of a family already known is not a new model', () => {
  const first = reconcileModelNews([model('qwen3-next'), model('llama3', '8b')], getEmptyModelNewsState());
  const later = reconcileModelNews(
    [model('qwen3-next', '80b'), model('qwen3-next', '80b-a3b-thinking'), model('llama3', '8b')],
    first.state,
  );

  assert.deepEqual(later.state.latestNewModelIds, [], 'the family was in the library before');
  assert.ok(later.state.knownModelIds.includes('qwen3-next:80b'), 'the new sizes are still remembered');
  assert.ok(later.state.firstSeenById['qwen3-next:80b'], 'and still listed with a first-seen time');
});

test('a family new to the library is flagged at every size it arrives with', () => {
  const first = reconcileModelNews([model('llama3', '8b')], getEmptyModelNewsState());
  const catalog = [model('llama3', '8b'), model('newfam', '4b'), model('newfam', '30b'), model('llama3', '70b')];
  const later = reconcileModelNews(catalog, first.state);

  assert.deepEqual(later.state.latestNewModelIds, ['newfam:4b', 'newfam:30b'], 'llama3:70b is a size, not a release');
  assert.equal(countModelNews(catalog, later.state.latestNewModelIds), 1, 'one family, counted once');
});

test('families compare without regard to case, and an id with no tag is its own family', () => {
  const first = reconcileModelNews([{ id: 'Gemma4:latest', name: 'Gemma4', tag: 'latest' }, { id: 'flux2', name: 'flux2', tag: '' }], getEmptyModelNewsState());
  const later = reconcileModelNews(
    [{ id: 'gemma4:e4b', name: 'gemma4', tag: 'e4b' }, { id: 'flux2', name: 'flux2', tag: '' }, { id: 'flux3', name: 'flux3', tag: '' }],
    first.state,
  );

  assert.deepEqual(later.state.latestNewModelIds, ['flux3']);
});

test('the flags a 0.11.3 scan left behind clear on the next scan', () => {
  // The state on the PC that found this: the old sizes known, the flags set.
  const stuck = {
    knownModelIds: ['llama3:8b', 'olmo-3:32b', 'olmo-3:latest'],
    firstSeenById: { 'llama3:8b': '2026-10-01T09:00:00.000Z', 'olmo-3:latest': '2026-10-01T09:00:00.000Z', 'olmo-3:32b': '2026-11-28T21:42:00.000Z' },
    latestNewModelIds: ['olmo-3:32b'],
    lastCheckedAt: '2026-11-28T21:42:00.000Z',
    lastNotifiedAt: null,
  };
  const next = reconcileModelNews([model('olmo-3', '32b'), model('llama3', '8b')], stuck);

  assert.deepEqual(next.state.latestNewModelIds, []);
});

// Paging. On 2026-10-23 one scan brought 20 new tags, and the list had no
// pages: one family (phonon:de, phonon:en, phonon:40m-es, ...) filled the
// screen a row per tag.

const numbers = (count) => Array.from({ length: count }, (_, i) => i + 1);

test('a page is the slice its number says, with "Showing 21–40 of 63" figures', () => {
  const page = getModelNewsPage(numbers(63), 2, 20);
  assert.deepEqual(page.entries, numbers(40).slice(20));
  assert.deepEqual(
    { page: page.page, pageCount: page.pageCount, total: page.total, first: page.first, last: page.last },
    { page: 2, pageCount: 4, total: 63, first: 21, last: 40 },
  );

  const lastPage = getModelNewsPage(numbers(63), 4, 20);
  assert.deepEqual(lastPage.entries, [61, 62, 63], 'the last page holds what is left');
  assert.deepEqual([lastPage.first, lastPage.last], [61, 63]);
});

test('a remembered page past the end lands on the last page that exists', () => {
  // The page survives leaving the screen; a scan can shrink the list under it.
  assert.equal(getModelNewsPage(numbers(63), 9, 20).page, 4);
  assert.equal(getModelNewsPage(numbers(63), 0, 20).page, 1);
  assert.equal(getModelNewsPage(numbers(63), Number.NaN, 20).page, 1);
});

test('an empty list is page 1 of 1 with nothing showing', () => {
  const page = getModelNewsPage([], 3);
  assert.deepEqual(
    { entries: page.entries, page: page.page, pageCount: page.pageCount, first: page.first, last: page.last },
    { entries: [], page: 1, pageCount: 1, first: 0, last: 0 },
  );
});

test('the default page size is the one the screen uses', () => {
  assert.equal(getModelNewsPage(numbers(MODEL_NEWS_PAGE_SIZE + 1), 1).pageCount, 2);
  assert.equal(getModelNewsPage(numbers(MODEL_NEWS_PAGE_SIZE), 1).pageCount, 1);
});

const phononTags = ['40m-es', '40m-fr', '40m-multilingual', '40m-pt', 'de', 'en', 'es', 'fr', 'multilingual', 'pt'];

function newsItemsFor(catalog, newIds) {
  // Through the real path: a bootstrap scan, then a scan that finds newIds.
  const before = catalog.filter((entry) => !newIds.includes(entry.id));
  const first = reconcileModelNews(before, getEmptyModelNewsState()).state;
  // Later than the bootstrap, so the new ones sort first.
  const state = { ...first, firstSeenById: { ...first.firstSeenById } };
  for (const id of newIds) state.firstSeenById[id] = '2026-10-23T14:26:00.000Z';
  for (const id of Object.keys(first.firstSeenById)) state.firstSeenById[id] = '2026-10-01T09:00:00.000Z';
  return getModelNewsItems(catalog, state, new Set());
}

test("a family that lands as many tags is one row, at its newest tag's place", () => {
  const catalog = [
    model('llama3', '8b'),
    ...phononTags.map((tag) => model('phonon', tag)),
    model('gemma3', '4b'),
  ];
  const items = newsItemsFor(catalog, phononTags.map((tag) => `phonon:${tag}`));
  const grouped = groupModelNews(items);

  assert.equal(grouped.length, 3, 'phonon, llama3, gemma3');
  assert.equal(grouped[0].kind, 'group', 'the newest family comes first');
  assert.equal(grouped[0].group.family, 'phonon');
  assert.equal(grouped[0].group.rows.length, phononTags.length, 'every tag is still reachable under it');
  assert.equal(grouped[0].group.best, grouped[0].group.rows[0], 'the face is the newest tag');
});

test('a family of one stays a plain row that opens the model', () => {
  const items = newsItemsFor([model('llama3', '8b'), model('gemma3', '4b')], []);
  const grouped = groupModelNews(items);
  assert.deepEqual(grouped.map((entry) => entry.kind), ['row', 'row']);
});

test('pages count families, not tags', () => {
  // 30 one-tag families plus phonon's ten tags is 40 tags but 31 rows.
  const singles = numbers(30).map((n) => model(`family${n}`, '7b'));
  const catalog = [...phononTags.map((tag) => model('phonon', tag)), ...singles];
  const grouped = groupModelNews(newsItemsFor(catalog, catalog.map((entry) => entry.id)));

  assert.equal(grouped.length, 31);
  const second = getModelNewsPage(grouped, 2, 20);
  assert.equal(second.pageCount, 2);
  assert.deepEqual([second.first, second.last, second.total], [21, 31, 31]);
});

// Counts. The tabs counted tags while the pager counted rows, so the same list
// read "Recently seen 312" and "Showing 1–20 of 140 families".

test("the count is the number of rows What's New lists, a family once", () => {
  const catalog = [
    model('llama3', '8b'),
    ...phononTags.map((tag) => model('phonon', tag)),
    model('gemma3', '4b'),
  ];
  const newIds = [...phononTags.map((tag) => `phonon:${tag}`), 'gemma3:4b'];
  const rows = groupModelNews(newsItemsFor(catalog, newIds).filter((item) => newIds.includes(item.id)));

  assert.equal(countModelNews(catalog, newIds), 2, 'phonon and gemma3, not eleven tags');
  assert.equal(countModelNews(catalog, newIds), rows.length, 'the badge and the tab agree with the pager');
  assert.equal(countModelNews(catalog, []), 0);
});

function captureNotification(run) {
  const bodies = [];
  const saved = globalThis.Notification;
  globalThis.Notification = class {
    static permission = 'granted';
    constructor(_title, options) { bodies.push(options.body); }
  };
  try {
    run();
  } finally {
    globalThis.Notification = saved;
  }
  return bodies;
}

test('the notification counts models the same way and names families', () => {
  const catalog = [...phononTags.map((tag) => model('phonon', tag)), model('gemma3', '4b')];
  const bodies = captureNotification(() => notifyNewModelDrops(catalog, catalog.map((entry) => entry.id)));
  assert.deepEqual(bodies, ['2 new models found: phonon, gemma3.']);
});

test('one new tag is still named in full', () => {
  // "qwen3 is now in the catalog" would be wrong when only one size is new.
  const bodies = captureNotification(() => notifyNewModelDrops([model('qwen3', '235b')], ['qwen3:235b']));
  assert.deepEqual(bodies, ['qwen3:235b is now in the RigMatch catalog.']);
});
