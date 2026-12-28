// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// A small graphics card, or none (bug scan 2026-12-15, findings 8 and 9).
// From 2 GB of graphics memory up, anything over 1.15 times the card was
// "Too big", while under 2 GB the processor took anything up to 4 GB: 59 chat
// models went from C to F between 1.9 and 2 GB (an MX450, a GT 1030). A PC
// with no card gave a mixture of experts an F that a 2 GB card made a C, and
// "Just let me chat" never appeared without a card.
import test from 'node:test';
import assert from 'node:assert/strict';

const { catalogRows, rankModels } = await import('../cli/fitCheck.ts');
const { getHardwareFit } = await import('../src/lib/modelCatalog.ts');
const { pickJustChatModel } = await import('../src/lib/justChat.ts');

const order = { A: 5, B: 4, C: 3, D: 2, F: 1 };
const catalog = catalogRows();
const lettersAt = (vramGb, ramGb) => new Map(rankModels(catalog, {
  vramGb, unifiedMemory: false, ramGb, gpu: vramGb ? 'NVIDIA GeForce MX450' : '', noGpu: vramGb === 0,
}).filter((entry) => !entry.kind).map((entry) => [entry.row.name, entry.grade]));

test('no model grades worse with more graphics memory, from none to 48 GB', () => {
  for (const ramGb of [16, 64]) {
    const cards = [0, 1, 1.9, 2, 3, 4, 6, 8, 10, 12, 16, 24, 32, 48];
    const graded = cards.map((vramGb) => lettersAt(vramGb, ramGb));
    const worse = [];
    for (const [name] of graded[0]) {
      for (let at = 1; at < cards.length; at += 1) {
        const [before, after] = [graded[at - 1].get(name), graded[at].get(name)];
        if (before && after && order[after.letter] < order[before.letter]) {
          worse.push(`${name}: ${before.letter} at ${cards[at - 1]} GB, ${after.letter} at ${cards[at]} GB`);
        }
      }
    }
    assert.deepEqual(worse, [], `${ramGb} GB of system memory`);
  }
});

test('a model the processor runs alone is not too big beside a 2 GB card', () => {
  const fit = getHardwareFit({ params: '4B', sizeGb: 3.1 }, 2);
  assert.equal(fit.tone, 'tight');
  assert.equal(fit.recommend, true);
  assert.match(fit.label, /^RAM assist · 3\.1 GB$/);
  assert.match(fit.detail, /the processor runs the rest/);
  assert.equal(getHardwareFit({ params: '8B', sizeGb: 4.6 }, 2).tone, 'out-of-league', 'past what the processor runs well, still too big');

  const [below, two] = [lettersAt(1.9, 16), lettersAt(2, 16)];
  for (const name of ['qwen3.5:4b', 'qwen3-vl:4b', 'nemotron-mini:4b', 'yi:6b']) {
    assert.notEqual(two.get(name).letter, 'F', name);
    assert.ok(order[two.get(name).letter] >= order[below.get(name).letter], name);
  }
});

test('a mixture of experts can run from system memory with no card at all', () => {
  const noCard = lettersAt(0, 64);
  const qwen = noCard.get('qwen3:30b');
  assert.equal(qwen.letter, 'C');
  assert.match(qwen.fit.label, /^RAM assist/);
  assert.match(qwen.fit.detail, /^Too big for the processor as a whole model, but it runs only part of itself per word/);
  assert.equal(lettersAt(0, 16).get('qwen3:30b').letter, 'F', 'not when it would not fit beside the system');
  assert.equal(noCard.get('llama3.1:8b').letter, 'F', 'a dense model reads all of itself: still too big for the processor');
});

const row = (displayName, sizeGb, extra = {}) => ({
  id: displayName, name: displayName, displayName, tag: displayName.split(':')[1] ?? 'latest',
  params: displayName.split(':')[1] ?? '4b', sizeGb, pack: 'x', source: 'x', live: false,
  installed: false, ready: false, installLabel: '', canDownload: true, ...extra,
});

test('"Just let me chat" appears on a PC that runs models on the processor', () => {
  for (const vramGb of [0, 0.5]) {
    const download = pickJustChatModel([row('llama3.2:3b', 2.0), row('llama3.2:1b', 1.2)], vramGb);
    assert.deepEqual([download?.model, download?.installed], ['llama3.2:3b', false], `${vramGb} GB`);
    const installed = pickJustChatModel([row('llama3.2:3b', 2.0), row('phi4-mini:3.8b', 2.3, { installed: true })], vramGb);
    assert.deepEqual([installed?.model, installed?.installed], ['phi4-mini:3.8b', true], `${vramGb} GB`);
  }
  // Not a mixture that leans on system memory, which takes minutes to load there.
  const spill = { tone: 'tight', label: 'RAM assist · 17.7 GB', detail: '', recommend: true };
  const choice = pickJustChatModel([row('llama3.2:3b', 2.0), row('qwen3:30b', 17.7, { installed: true, fitOverride: spill })], 0);
  assert.equal(choice?.model, 'llama3.2:3b');
  assert.equal(pickJustChatModel([row('llama3.1:8b', 4.6, { installed: true })], 0), null, 'nothing the processor runs well');
});
