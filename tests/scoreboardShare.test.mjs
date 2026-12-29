// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The app's side of the scoreboard: the Share dialog's list, the "shared" mark,
// and electron/scoreboard.cjs sending a result to the real scoreboard code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { localScoreboard } from './support/localScoreboard.mjs';

const require = createRequire(import.meta.url);
const scoreboard = require('../electron/scoreboard.cjs');
const { RIG_REFERENCES, RIG_TIERS } = await import('../src/lib/rigScore.ts');
const { assembleTierResult } = await import('../src/lib/rigScoreRun.ts');
const { submissionFor } = await import('../src/lib/rigScoreSubmit.ts');
const { SHARE_FIELD_ORDER, shareRows } = await import('../src/lib/rigScoreShare.ts');
const { markRigResultShared, parseRigHistory } = await import('../src/lib/rigScoreHistory.ts');
const { createRigSession } = await import('../src/lib/rigScoreSession.ts');

const standard = RIG_TIERS.find((tier) => tier.id === 'standard');

/** A real Standard result, made by the app's own code from a runner's answer. */
function savedResult({ gpu = 'NVIDIA GeForce RTX 3060', digest = RIG_REFERENCES.standard.modelDigest, vramGb = 12, driverVersion = '610.88' } = {}) {
  const outcome = assembleTierResult(standard, {
    status: 'done',
    runs: [0.99, 1, 1.01].map((wobble) => ({
      promptEvalCount: 1495,
      promptEvalSeconds: 1495 / (2600 * wobble),
      evalCount: 256,
      evalSeconds: 256 / (48 * wobble),
      loadSeconds: 0.02,
    })),
    coldLoadSeconds: 2.4,
    gpuShare: 1,
    ollamaVersion: '0.35.1',
    modelDigest: digest,
    quantization: 'Q4_K_M',
    machine: { gpu, vramGb, driverVersion, appVersion: '0.12.0' },
  }, '2026-12-23T10:00:00.000Z');
  assert.equal(outcome.kind, 'measured');
  return outcome.result;
}

function submission(options) {
  const checked = submissionFor(savedResult(options), randomUUID());
  assert.equal(checked.ok, true, checked.error);
  return checked.submission;
}

test('a shared result reaches the real scoreboard and stands on its board', async () => {
  const board = await localScoreboard();
  try {
    const env = { RIGMATCH_SCOREBOARD_URL: board.url };
    assert.deepEqual(scoreboard.scoreboardInfo(env), { available: true, boardUrl: scoreboard.BOARD_PAGE_URL });

    const sent = submission();
    assert.deepEqual(await scoreboard.shareRigResult(sent, { env }), { ok: true, duplicate: false });
    // Try again after a lost reply: the same id counts once.
    assert.deepEqual(await scoreboard.shareRigResult(sent, { env }), { ok: true, duplicate: true });

    const cards = await (await fetch(`${board.url}/v1/cards?tier=standard`)).json();
    assert.equal(cards.cards.length, 1);
    assert.equal(cards.cards[0].gpu, 'NVIDIA GeForce RTX 3060');
    assert.equal(cards.cards[0].results, 1);
  } finally {
    await board.close();
  }
});

test('a Mac, whose driver is Metal and not a version, shares with no driver named', async () => {
  // main.cjs stamps 'Apple Metal' where systeminformation reports no driver on
  // macOS. The scoreboard takes a version or nothing, so the stamp's word for
  // the driver stays home and the rest of the result goes.
  const mac = savedResult({ gpu: 'Apple M4', vramGb: 16, driverVersion: 'Apple Metal' });
  assert.equal(mac.stamp.driverVersion, 'Apple Metal');
  const checked = submissionFor(mac, randomUUID());
  assert.equal(checked.ok, true, checked.error);
  assert.equal(checked.submission.driverVersion, null);
  assert.equal(checked.submission.gpu, 'Apple M4');

  const board = await localScoreboard();
  try {
    const env = { RIGMATCH_SCOREBOARD_URL: board.url };
    assert.deepEqual(await scoreboard.shareRigResult(checked.submission, { env }), { ok: true, duplicate: false });
    const cards = await (await fetch(`${board.url}/v1/cards?tier=standard`)).json();
    assert.equal(cards.cards[0].gpu, 'Apple M4');
  } finally {
    await board.close();
  }
});

test('the scoreboard\'s own reason comes back when it turns a result down', async () => {
  const board = await localScoreboard();
  try {
    const env = { RIGMATCH_SCOREBOARD_URL: board.url };
    const reply = await scoreboard.shareRigResult({ ...submission(), model: 'llama3.2:3b' }, { env });
    assert.deepEqual(reply, { ok: false, error: 'The scoreboard turned it down: The Standard tier runs qwen3:8b.' });
  } finally {
    await board.close();
  }
});

test('results go to the built-in address, or to a scoreboard on this computer, and nowhere else', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('{}', { status: 201 }); };
  // Written out here on purpose: released copies keep this address, so a change to it should fail.
  assert.equal(scoreboard.scoreboardOrigin({}), 'https://rigmatch-scoreboard.rigmatch.workers.dev');
  assert.deepEqual(scoreboard.scoreboardInfo({}), { available: true, boardUrl: scoreboard.BOARD_PAGE_URL });
  // RIGMATCH_SCOREBOARD_URL is for a scoreboard on this computer only, never another server.
  for (const address of ['https://scores.example', 'http://192.168.1.5:8787', 'file:///etc/passwd', 'not an address']) {
    assert.equal(scoreboard.scoreboardOrigin({ RIGMATCH_SCOREBOARD_URL: address }), null, address);
    assert.equal((await scoreboard.shareRigResult(submission(), { env: { RIGMATCH_SCOREBOARD_URL: address }, fetchImpl })).ok, false);
  }
  assert.equal(called, false);
});

test('what is plainly not a result is not sent', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return new Response('{}', { status: 201 }); };
  const env = { RIGMATCH_SCOREBOARD_URL: 'http://127.0.0.1:9' };
  for (const junk of [null, 'text', [1, 2], { ...submission(), padding: 'x'.repeat(5000) }]) {
    assert.equal((await scoreboard.shareRigResult(junk, { env, fetchImpl })).ok, false);
  }
  assert.equal(called, false);
});

test('a refusal, an outage, no connection and a slow answer each say so in words', async () => {
  const env = { RIGMATCH_SCOREBOARD_URL: 'http://127.0.0.1:9' };
  const answering = (status, body) => async (_url, options) => {
    // The scoreboard never redirects, and a redirect must not carry the result elsewhere.
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify(body), { status });
  };
  const limited = await scoreboard.shareRigResult(submission(), { env, fetchImpl: answering(429, { error: 'That is a lot of results from one place today. Try again tomorrow.' }) });
  assert.deepEqual(limited, { ok: false, error: 'That is a lot of results from one place today. Try again tomorrow.' });

  const down = await scoreboard.shareRigResult(submission(), { env, fetchImpl: answering(500, { error: 'The scoreboard had a problem. Try again later.' }) });
  assert.deepEqual(down, { ok: false, error: 'The scoreboard didn\'t take it (error 500). Try again later.' });

  const offline = await scoreboard.shareRigResult(submission(), { env, fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.match(offline.error, /couldn't reach the scoreboard/);

  const slow = await scoreboard.shareRigResult(submission(), {
    env,
    timeoutMs: 20,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
  });
  assert.match(slow.error, /didn't answer within/);
});

test('the Share dialog lists every field that is sent, the card first', () => {
  const sent = submission();
  const rows = shareRows(sent);
  assert.deepEqual(rows.map((row) => row.key).sort(), Object.keys(sent).sort());
  for (const row of rows) assert.notEqual(row.label, row.key, `${row.key} has no label`);
  assert.equal(rows[0].label, 'Graphics card');
  assert.equal(rows[0].value, 'NVIDIA GeForce RTX 3060');
  assert.equal(rows.find((row) => row.key === 'id').value, sent.id);
  assert.equal(rows.find((row) => row.key === 'tier').value, 'Standard');
  assert.equal(rows.find((row) => row.key === 'decodeTps').value, `${sent.decodeTps.toLocaleString(undefined, { maximumFractionDigits: 1 })} tokens a second`);
  assert.deepEqual([...SHARE_FIELD_ORDER].sort(), Object.keys(sent).sort());
});

test('a field the dialog does not know still shows, under its own name', () => {
  const rows = shareRows({ ...submission(), extraThing: 'x' });
  assert.deepEqual(rows.at(-1), { key: 'extraThing', label: 'extraThing', value: 'x' });
});

test('a shared result is marked, kept through a reload, and a bad mark is dropped', () => {
  const first = { ...savedResult(), id: 'a' };
  const second = { ...savedResult(), id: 'b' };
  const marked = markRigResultShared([first, second], 'b', '2026-12-23T11:00:00.000Z');
  assert.equal(marked.find((entry) => entry.id === 'a').sharedAt, undefined);
  assert.equal(marked.find((entry) => entry.id === 'b').sharedAt, '2026-12-23T11:00:00.000Z');

  const reloaded = parseRigHistory(JSON.parse(JSON.stringify(marked)));
  assert.equal(reloaded.find((entry) => entry.id === 'b').sharedAt, '2026-12-23T11:00:00.000Z');
  const garbled = parseRigHistory([{ ...second, sharedAt: 'yesterday-ish' }, { ...first, sharedAt: 42 }]);
  assert.equal(garbled.some((entry) => 'sharedAt' in entry), false);
});

test('the session marks a result shared and saves it', () => {
  let saved = null;
  const result = savedResult();
  const session = createRigSession({}, {
    loadHistory: () => [result],
    saveHistory: (history) => { saved = history; return true; },
    loadEndurance: () => [],
    loadPal: () => [],
    now: () => '2026-12-23T12:00:00.000Z',
  });
  session.markShared(result.id);
  assert.equal(session.getState().history[0].sharedAt, '2026-12-23T12:00:00.000Z');
  assert.equal(saved[0].sharedAt, '2026-12-23T12:00:00.000Z');
  assert.equal(session.getState().saveFailed, false);
});

test('the app, the site\'s board page and the link rules agree on the scoreboard', () => {
  const page = readFileSync(new URL('../site/scoreboard.html', import.meta.url), 'utf8');
  const pageUrl = page.match(/const SCOREBOARD_URL = '([^']*)';/);
  assert.ok(pageUrl, 'site/scoreboard.html names SCOREBOARD_URL');
  assert.equal(pageUrl[1], scoreboard.SCOREBOARD_URL);

  // "See the board" opens through openExternalSafe, which opens only listed hosts.
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const hosts = main.slice(main.indexOf('const ALLOWED_EXTERNAL_HOSTS'), main.indexOf(']);', main.indexOf('const ALLOWED_EXTERNAL_HOSTS')));
  assert.ok(hosts.includes(`'${new URL(scoreboard.BOARD_PAGE_URL).hostname}'`));
  assert.match(main, /handleLogged\('rigscore:share'/);
  assert.match(main, /handleLogged\('rigscore:scoreboardInfo'/);
  const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(preload, /shareRigScore: \(submission\) => ipcRenderer\.invoke\('rigscore:share', submission\)/);
  assert.match(preload, /getScoreboardInfo: \(\) => ipcRenderer\.invoke\('rigscore:scoreboardInfo'\)/);
  // The board page builds its rows with textContent: a card's name comes from whoever shared it.
  assert.equal(/innerHTML|insertAdjacentHTML|document\.write/.test(page), false);
});

test('the site\'s home and press pages link to the board page from the top bar and the footer', () => {
  for (const file of ['index.html', 'press.html']) {
    const page = readFileSync(new URL(`../site/${file}`, import.meta.url), 'utf8');
    const topBar = page.slice(page.indexOf('<nav class="site-nav"'), page.indexOf('</nav>'));
    assert.ok(topBar.includes('<a class="hide-sm" href="./scoreboard.html">Scoreboard</a>'), `${file}: the top bar links to the board`);
    const footer = page.slice(page.indexOf('<nav aria-label="Footer">'), page.indexOf('</nav>', page.indexOf('<nav aria-label="Footer">')));
    assert.ok(footer.includes('<a href="./scoreboard.html">Scoreboard</a>'), `${file}: the footer links to the board`);
  }
});

// Pressing Heavy and then Light before Heavy had answered put Heavy's speeds
// under Light, and left them there. Runs the page's own script.
async function boardPage() {
  const page = readFileSync(new URL('../site/scoreboard.html', import.meta.url), 'utf8');
  const script = page.split('<script>').slice(1).map((rest) => rest.slice(0, rest.indexOf('</script>'))).find((text) => text.includes('SCOREBOARD_URL'));
  const element = () => ({
    dataset: {}, children: [], textContent: '', hidden: false, listeners: {},
    setAttribute() {}, append(...kids) { this.children.push(...kids); }, replaceChildren(...kids) { this.children = kids; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
  });
  const byId = { 'board-rows': element(), 'board-note': element(), 'board-empty': element() };
  const buttons = ['light', 'standard', 'heavy'].map((tier) => ({ ...element(), dataset: { tier } }));
  const waiting = {};
  const document = {
    getElementById: (id) => byId[id], querySelectorAll: () => buttons, createElement: element,
  };
  const fetch = (url) => new Promise((resolve, reject) => { waiting[new URL(url).searchParams.get('tier')] = { resolve, reject }; });
  new Function('document', 'fetch', script)(document, fetch);
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });
  return {
    rows: () => byId['board-rows'].children.map((row) => row.children[0].textContent),
    empty: byId['board-empty'],
    press: (tier) => buttons.find((button) => button.dataset.tier === tier).listeners.click(),
    answer: async (tier) => {
      waiting[tier].resolve({ ok: true, json: async () => ({ model: tier, cards: [{ gpu: `card-${tier}`, vramGb: 8, results: 1, decodeTps: 10, prefillTps: 20, points: 5 }] }) });
      await settle();
    },
    fail: async (tier) => { waiting[tier].reject(new Error('offline')); await settle(); },
  };
}

test('the website board shows the tier pressed last, whichever answers last', async () => {
  const board = await boardPage();
  await board.answer('standard');
  assert.deepEqual(board.rows(), ['card-standard']);
  board.press('heavy');
  assert.deepEqual(board.rows(), [], 'the last tier\'s rows are not left under the new button');
  board.press('light');
  await board.answer('light');
  await board.answer('heavy');
  assert.deepEqual(board.rows(), ['card-light']);
  board.press('heavy');
  board.press('light');
  await board.answer('light');
  await board.fail('heavy');
  assert.deepEqual(board.rows(), ['card-light'], 'a late failure does not clear the board');
});

test('the privacy page says that opening Speed score reads the board', () => {
  const panel = readFileSync(new URL('../src/components/RigScorePanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /getScoreboard\?\.\(boardTier\)/, 'the panel reads the board on its own');
  const privacy = readFileSync(new URL('../scoreboard/PRIVACY.md', import.meta.url), 'utf8');
  assert.match(privacy, /Opening Speed score/);
  assert.doesNotMatch(privacy, /Nothing is sent automatically/);
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme.slice(readme.indexOf('## Privacy'), readme.indexOf('## License')), /scoreboard/);
});
