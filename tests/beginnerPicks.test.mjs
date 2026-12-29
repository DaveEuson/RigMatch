// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import ollamaCatalog from '../electron/ollamaCatalog.cjs';
import { CHOOSE_FOR_ME_DOWNLOAD_GB, chooseLineup } from '../src/lib/chooseLineup.ts';
import { getFirstModelPicks } from '../src/lib/firstModel.ts';
import { pickJustChatModel } from '../src/lib/justChat.ts';
import {
  canSeatInSimplePick, getFriendlyModelName, getHardwareFit, getModelDreamTags, getModelGoodForLine, mergeModelRows,
} from '../src/lib/modelCatalog.ts';
import { RECOMMENDED_FAMILIES, beginnerRank, isNicheModel } from '../src/lib/beginnerPicks.ts';
import { mixtureSpillFit, unifiedMemoryFit } from '../src/lib/modelGrade.ts';
import { getUpgradeRecommendations, TURNKEY_SYSTEMS } from '../src/lib/upgradeCards.ts';
import { collapseModelVariants, compareForWizard } from '../src/lib/wizardVariants.ts';

/**
 * What a newcomer is shown and handed, from the catalog that ships.
 *
 * Simple Mode ordered its cards by size alone. On a 12 GB card the first were
 * Llama 2, Codellama and Vicuna, "Choose for me" queued a medical model, and a
 * PC with no graphics card was offered starcoder, which cannot hold a chat.
 */
const snapshot = JSON.parse(readFileSync(new URL('../electron/ollamaCapabilities.json', import.meta.url), 'utf8'));
const listed = Object.entries(snapshot.families).map(([name, { description }]) => ({
  id: `${name}:latest`, name, tag: 'latest', pack: 'Live Family', family: name, sizeGb: null, params: '', skills: [], live: true, description,
}));
const catalog = ollamaCatalog.catalogSizesInGiB(ollamaCatalog.applyCapabilitySnapshot(listed, snapshot));
const rows = mergeModelRows(catalog, []);

const VRAM = [0, 6, 8, 12, 16, 24];
const family = (model) => model.split(':')[0];

/** The first screen of Pick, built the way App.tsx builds it. */
const firstCards = (vramGb, dream, from = rows, platform = 'win32') => {
  const fitting = from
    .filter((row) => canSeatInSimplePick(row, platform, true))
    .map((row) => ({ row, fit: getHardwareFit(row, vramGb), name: getFriendlyModelName(row.displayName) }))
    .filter(({ row, fit }) => fit.recommend && fit.tone !== 'unknown'
      && (dream === 'all' || getModelDreamTags(row).includes(dream)))
    .sort((a, b) => compareForWizard(a, b, dream));
  return collapseModelVariants(fitting, new Set()).slice(0, 9);
};

for (const vramGb of VRAM) {
  test(`"Choose for me" on ${vramGb} GB hands over current general models from different families`, () => {
    for (const dream of ['all', 'talk', 'write']) {
      const picks = chooseLineup(firstCards(vramGb, dream)).map((card) => card.row.displayName);
      assert.ok(picks.length >= 3, `${dream}: only ${picks}`);
      for (const model of picks) assert.ok(RECOMMENDED_FAMILIES.chat.includes(family(model)), `${dream}: ${model}`);
      assert.equal(new Set(picks.map(family)).size, picks.length);
    }
  });
}

test('no goal leads with a specialist in something else', () => {
  for (const vramGb of VRAM) {
    for (const dream of ['all', 'talk', 'write', 'code', 'read-image', 'hear']) {
      for (const card of firstCards(vramGb, dream).slice(0, 3)) {
        assert.ok(!isNicheModel(card.row.displayName, dream), `${vramGb} GB ${dream}: ${card.row.displayName}`);
      }
    }
  }
});

test('a coding model is a specialist for chat, and the point of the coding goal', () => {
  assert.equal(isNicheModel('codellama:13b', 'talk'), true);
  assert.equal(isNicheModel('starcoder:7b', 'all'), true);
  assert.equal(isNicheModel('qwen2.5-coder:7b', 'code'), false);
  assert.equal(isNicheModel('medgemma2:e4b', 'code'), true);
  assert.equal(isNicheModel('gemma4:e4b', 'talk'), false);
});

test('an installed model that runs well comes before any download', () => {
  // phi4 on 12 GB is "good", not "sweet spot", and sat below dozens of downloads.
  const owned = rows.map((row) => (row.displayName === 'phi4:14b' || row.displayName === 'phi4:latest' ? { ...row, installed: true } : row));
  assert.equal(family(firstCards(12, 'all', owned)[0].row.displayName), 'phi4');
});

test('a comfortable fit still beats a tight one, recommended or not', () => {
  const entry = (displayName, tone) => ({ row: { displayName, sizeGb: 5 }, fit: { tone } });
  assert.ok(compareForWizard(entry('gemma4:31b', 'tight'), entry('somebody:7b', 'good'), 'all') > 0);
});

test('every recommendation is in the catalog, and none has a newer generation that runs on a common PC', () => {
  // This is what keeps the list from going stale unseen, as the last one did.
  const line = (name) => name.match(/^([a-z-]+?)-?(\d+(?:\.\d+)?)((?:-(?!mlx)[a-z]+)*)$/);
  for (const [goal, families] of Object.entries(RECOMMENDED_FAMILIES)) {
    for (const name of families) {
      assert.ok(snapshot.families[name], `${goal}: ${name} is not in the catalog`);
      const mine = line(name);
      if (!mine) continue;
      for (const [other, facts] of Object.entries(snapshot.families)) {
        const theirs = line(other);
        if (!theirs || theirs[1] !== mine[1] || theirs[3] !== mine[3] || Number(theirs[2]) <= Number(mine[2])) continue;
        if (families.includes(other)) continue;
        const runs = Object.values(facts.sizes ?? {}).some(({ sizeGb }) => sizeGb && sizeGb <= 8);
        assert.ok(!runs, `${goal}: ${other} replaces ${name}`);
      }
    }
  }
});

test('the built-in list carries every recommendation, for when ollama.com cannot be read', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const builtIn = new Map([...main.matchAll(/catalogEntry\('([^']+)', '([^']+)', ([\d.]+)/g)].map(([, name, tag, size]) => [`${name}:${tag}`, Number(size)]));
  const names = new Set([...builtIn.keys()].map(family));
  for (const name of new Set(Object.values(RECOMMENDED_FAMILIES).flat())) assert.ok(names.has(name), name);
  for (const useCase of ['chat', 'code', 'writing', 'reasoning', 'speed']) {
    for (const vramGb of VRAM) {
      for (const { id } of getFirstModelPicks(useCase, vramGb)) assert.ok(builtIn.has(id), id);
    }
  }
});

test('beginnerRank puts the list first, then other general models, then specialists', () => {
  const ranks = ['gemma4:e4b', 'qwen3.5:9b', 'vicuna:7b', 'medgemma2:e4b'].map((model) => beginnerRank(model, 'all'));
  assert.deepEqual([...ranks].sort((a, b) => a - b), ranks);
  assert.equal(new Set(ranks).size, 4);
});

test('the starter picks exist, at the size they state', () => {
  const byName = new Map(catalog.map((entry) => [`${entry.name}:${entry.tag}`, entry.sizeGb]));
  for (const useCase of ['chat', 'code', 'writing', 'reasoning', 'speed']) {
    for (const vramGb of VRAM) {
      for (const pick of getFirstModelPicks(useCase, vramGb)) {
        assert.ok(byName.has(pick.id), `${pick.id} is not in the catalog`);
        assert.equal(pick.size, `${byName.get(pick.id).toFixed(1)} GB`, pick.id);
      }
    }
  }
});

test('"Just let me chat" offers its first starter pick on every PC size', () => {
  for (const vramGb of VRAM) {
    assert.equal(pickJustChatModel(rows, vramGb)?.model, getFirstModelPicks('chat', vramGb)[0].id, `${vramGb} GB`);
  }
});

test('a card says what a specialist is for', () => {
  const line = (displayName) => getModelGoodForLine({ displayName });
  assert.equal(line('codellama:13b'), 'Writing and fixing code');
  assert.equal(line('medgemma2:e4b'), 'Medical topics, not everyday chat');
  assert.equal(line('translategemma:4b'), 'Translating between languages');
  assert.equal(line('sqlcoder:7b'), 'Writing database queries');
  assert.equal(line('mathstral:7b'), 'Maths problems');
});

test('a 14B Phi is not described as one for a modest PC', () => {
  const small = getModelGoodForLine({ displayName: 'phi4-mini:3.8b', sizeGb: 2.3 });
  assert.equal(small, 'Quick answers on a modest PC');
  assert.notEqual(getModelGoodForLine({ displayName: 'phi4:14b', sizeGb: 8.5 }), small);
});

test('no upgrade card promises a model its memory cannot hold', () => {
  // A 24 GB card was sold as "full 70B model access"; llama3.3:70b is 40 GB.
  const smallest = (paramsB) => Math.min(...rows
    .filter((row) => Math.abs(parseFloat(row.displayName.split(':')[1]) - paramsB) < 0.5 && row.sizeGb > paramsB * 0.5)
    .map((row) => row.sizeGb));
  const systems = [0, 2, 6, 10, 14, 20].flatMap((vramGb) =>
    getUpgradeRecommendations({ gpu: { vramGb, vendor: 'NVIDIA' }, memory: { totalGb: 32 }, platform: 'win32' }));
  assert.ok(systems.length >= 6);
  for (const card of [...systems, ...TURNKEY_SYSTEMS]) {
    const memoryGb = Number(card.spec.match(/(\d+)(?:–\d+)? GB/)[1]);
    for (const [, size] of card.benefit.matchAll(/(\d+)B\b/g)) {
      const needs = smallest(Number(size));
      assert.ok(!Number.isFinite(needs) || needs <= memoryGb, `${card.name} (${card.spec}): ${size}B needs ${needs} GB`);
    }
  }
});

// Each family was offered at its largest comfortable size only, so on a big
// machine three of them passed the download budget and the lineup skipped to
// phi4 and dolphincoder, although a smaller qwen3-coder or gemma4 would fit.
const MACHINES = [
  ['a 32 GB PC', { vramGb: 32, ramGb: 64 }, 'win32'],
  ['a 48 GB PC', { vramGb: 48, ramGb: 64 }, 'win32'],
  ['a 16 GB Mac', { vramGb: 16, ramGb: 16, unifiedMemory: true, gpu: 'Apple M4' }, 'darwin'],
  ['a 36 GB Mac', { vramGb: 36, ramGb: 36, unifiedMemory: true, gpu: 'Apple M4 Max' }, 'darwin'],
  ['a 128 GB Mac', { vramGb: 128, ramGb: 128, unifiedMemory: true, gpu: 'Apple M4 Max' }, 'darwin'],
];
for (const [name, hardware, platform] of MACHINES) {
  test(`"Choose for me" on ${name} stays with the recommended families for the goal`, () => {
    const fitted = rows.map((row) => {
      const fitOverride = mixtureSpillFit(row, hardware) ?? unifiedMemoryFit(row, hardware);
      return fitOverride ? { ...row, fitOverride } : row;
    });
    for (const [dream, list] of [['all', 'chat'], ['code', 'code'], ['read-image', 'vision']]) {
      const lineup = chooseLineup(firstCards(hardware.vramGb, dream, fitted, platform)).map((card) => card.row);
      const picks = lineup.map((row) => row.displayName);
      assert.ok(picks.length >= 3, `${dream}: only ${picks}`);
      for (const model of picks) assert.ok(RECOMMENDED_FAMILIES[list].includes(family(model)), `${dream}: ${model} in ${picks}`);
      assert.equal(new Set(picks.map(family)).size, picks.length, `${dream}: ${picks}`);
      assert.ok(lineup.reduce((sum, row) => sum + row.sizeGb, 0) <= CHOOSE_FOR_ME_DOWNLOAD_GB, `${dream}: ${picks}`);
    }
  });
}
