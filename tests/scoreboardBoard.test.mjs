// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The board inside the app: electron/scoreboard.cjs reads a tier's board from
// the scoreboard, src/lib/rigScoreBoard.ts marks this PC's row, and the Speed
// score screen shows it under the tiers.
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
const { boardRows, isMyCard } = await import('../src/lib/rigScoreBoard.ts');

const standard = RIG_TIERS.find((tier) => tier.id === 'standard');

/** A real Standard result, made by the app's own code from a runner's answer. */
function savedResult({ gpu = 'NVIDIA GeForce RTX 3060', vramGb = 12 } = {}) {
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
    modelDigest: RIG_REFERENCES.standard.modelDigest,
    quantization: 'Q4_K_M',
    machine: { gpu, vramGb, driverVersion: '610.88', appVersion: '0.13.0' },
  }, '2026-12-27T10:00:00.000Z');
  assert.equal(outcome.kind, 'measured');
  return outcome.result;
}

function submission(options) {
  const checked = submissionFor(savedResult(options), randomUUID());
  assert.equal(checked.ok, true, checked.error);
  return checked.submission;
}

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the app reads the board the real scoreboard serves, with this PC marked', async () => {
  const board = await localScoreboard();
  try {
    const env = { RIGMATCH_SCOREBOARD_URL: board.url };
    assert.deepEqual(await scoreboard.shareRigResult(submission(), { env }), { ok: true, duplicate: false });

    const reply = await scoreboard.fetchBoard('standard', { env });
    assert.equal(reply.ok, true, reply.error);
    assert.equal(reply.board.tier, 'standard');
    assert.equal(reply.board.model, 'qwen3:8b');
    assert.deepEqual(reply.board.reference, { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, points: 1000 });
    assert.equal(reply.board.cards.length, 1);
    const [card] = reply.board.cards;
    assert.equal(card.gpu, 'NVIDIA GeForce RTX 3060');
    assert.equal(card.vramGb, 12);
    assert.equal(card.results, 1);
    assert.equal(typeof card.decodeTps, 'number');
    assert.equal(typeof card.prefillTps, 'number');

    // The row is this PC's when the name and the memory, to the GB, are its own.
    const stamp = savedResult({ vramGb: 11.99 }).stamp;
    assert.equal(boardRows(reply.board, stamp)[0].mine, true);
    assert.equal(boardRows(reply.board, savedResult({ gpu: 'NVIDIA GeForce RTX 3070' }).stamp)[0].mine, false);
    assert.equal(boardRows(reply.board, undefined)[0].mine, false);
  } finally {
    await board.close();
  }
});

test('a tier nobody has shared yet is a board with no cards, not an error', async () => {
  const board = await localScoreboard();
  try {
    const reply = await scoreboard.fetchBoard('heavy', { env: { RIGMATCH_SCOREBOARD_URL: board.url } });
    assert.equal(reply.ok, true, reply.error);
    assert.equal(reply.board.tier, 'heavy');
    assert.deepEqual(reply.board.cards, []);
  } finally {
    await board.close();
  }
});

test('a tier that is not one of the speed test\'s is refused before any request goes out', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('must not be called'); };
  const env = { RIGMATCH_SCOREBOARD_URL: 'http://127.0.0.1:1' };
  assert.deepEqual(await scoreboard.fetchBoard('turbo', { env, fetchImpl }), { ok: false, error: 'That is not a tier of the speed test.' });
  assert.deepEqual(await scoreboard.fetchBoard(undefined, { env, fetchImpl }), { ok: false, error: 'That is not a tier of the speed test.' });
  assert.equal(calls, 0);
});

test('a copy with no scoreboard set up has no board', async () => {
  const reply = await scoreboard.fetchBoard('standard', { env: { RIGMATCH_SCOREBOARD_URL: 'https://elsewhere.example' } });
  assert.deepEqual(reply, { ok: false, error: 'The scoreboard isn\'t set up in this copy of RigMatch.' });
});

test('a reply that is not a board is refused', async () => {
  const env = { RIGMATCH_SCOREBOARD_URL: 'http://127.0.0.1:1' };
  const json = (body) => async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const refused = { ok: false, error: 'The scoreboard sent something that is not a board.' };
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: json({ hello: 1 }) }), refused);
  // Another tier's board is not the one asked for.
  const light = { tier: 'light', model: 'llama3.2:3b', workloadVersion: 1, reference: null, cards: [] };
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: json(light) }), refused);
  // A card without numbers is not a card.
  const broken = { tier: 'standard', model: 'qwen3:8b', workloadVersion: 1, reference: null, cards: [{ gpu: 'X', vramGb: 8, results: 'many', decodeTps: 1, prefillTps: 1, points: null }] };
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: json(broken) }), refused);
  const notJson = async () => new Response('<html>', { status: 200 });
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: notJson }), refused);
});

test('a scoreboard that is down, slow or broken says so in words', async () => {
  const env = { RIGMATCH_SCOREBOARD_URL: 'http://127.0.0.1:1' };
  const down = async () => { throw new TypeError('fetch failed'); };
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: down }), {
    ok: false, error: 'RigMatch couldn\'t reach the scoreboard. Check the internet connection and try again.',
  });
  const slow = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: slow, timeoutMs: 1500 }), {
    ok: false, error: 'The scoreboard didn\'t answer within 2 seconds. Try again later.',
  });
  const broken = async () => new Response('', { status: 500 });
  assert.deepEqual(await scoreboard.fetchBoard('standard', { env, fetchImpl: broken }), {
    ok: false, error: 'The scoreboard didn\'t answer properly (error 500). Try again later.',
  });
});

test('this PC\'s row is the card with its name and its memory to the GB', () => {
  const card = { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12, results: 3, decodeTps: 60, prefillTps: 2000, points: 1000 };
  assert.equal(isMyCard(card, { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 11.99 }), true);
  assert.equal(isMyCard(card, { gpu: 'NVIDIA GeForce RTX 4070', vramGb: 16 }), false);
  assert.equal(isMyCard(card, { gpu: 'NVIDIA GeForce RTX 4070 Ti', vramGb: 12 }), false);
  assert.equal(isMyCard(card, { gpu: 'NVIDIA GeForce RTX 4070' }), false);
  assert.equal(isMyCard({ ...card, vramGb: null }, { gpu: 'NVIDIA GeForce RTX 4070' }), true);
  assert.equal(isMyCard(card, { vramGb: 12 }), false);
  assert.equal(isMyCard(card, undefined), false);
});

test('the main process, preload and bridge types carry the board', () => {
  assert.match(source('../electron/main.cjs'), /handleLogged\('rigscore:board', 'rigscore', \(_event, tier\) => fetchBoard\(tier\)\)/);
  assert.match(source('../electron/preload.cjs'), /getScoreboard: \(tier\) => ipcRenderer\.invoke\('rigscore:board', tier\)/);
  assert.match(source('../src/types.ts'), /getScoreboard\?: \(tier: RigTierId\) => Promise<RigBoardReply>/);
});

test('the Speed score screen shows a tier\'s board and marks this PC\'s row', () => {
  const panel = source('../src/components/RigScorePanel.tsx');
  assert.match(panel, /agentArcadeApi\.getScoreboard\?\./);
  assert.match(panel, /No results for this tier yet\./);
  assert.match(panel, /this PC/);
  // The public page is one click away, for the person who wants the whole thing.
  assert.match(panel, /See the full board/);
});
