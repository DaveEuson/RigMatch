// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// Two or more graphics cards that Ollama splits a model across, and AMD's
// Strix Halo, whose shared pool Ollama sizes its own way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const { resolveGpuPool, pooledCards, readSysfsGtt } = require('../electron/systemProfile.cjs');
const { isUnifiedMemoryGpu } = require('../electron/gpuContention.cjs');
const { cardSplit, gpuCardsName, gradeModel, gradeRow, largestCardGb, sharedPoolShares } = await import('../src/lib/modelGrade.ts');
const { scoreDrift } = await import('../src/lib/scoring.ts');
const { describeHardware, rankModels, toJson } = await import('../cli/fitCheck.ts');

const GB = 1024 ** 3;
const noSmi = async () => ({ output: '', error: 'spawn nvidia-smi ENOENT' });
const noTree = () => { throw new Error('ENOENT'); };
const base = { memTotal: 64 * GB, arch: 'x64', run: noSmi, readFile: noTree, sysfsRoot: '/nowhere' };
const rtx3090 = (busAddress, extra = {}) => ({ vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 3090', vram: 24576, busAddress, ...extra });
const row = (name, params, sizeGb) => ({ name, displayName: name, params, sizeGb });

test('two cards of one make hold a model together', async () => {
  const pair = await resolveGpuPool({ ...base, platform: 'win32', controllers: [rtx3090('01:00.0'), rtx3090('02:00.0')] });
  assert.equal(pair.vramGb, 48);
  assert.deepEqual(pair.cards.map((card) => [card.model, card.vramGb]), [['NVIDIA GeForce RTX 3090', 24], ['NVIDIA GeForce RTX 3090', 24]]);

  // The "hybrid setup" from the Llmspeed thread: the bigger card first.
  const hybrid = await resolveGpuPool({
    ...base, platform: 'win32',
    controllers: [
      { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 5070', vram: 12227, busAddress: '02:00.0' },
      { vendor: 'NVIDIA', model: 'NVIDIA GeForce RTX 5080', vram: 16303, busAddress: '01:00.0' },
    ],
  });
  assert.equal(hybrid.primaryGpu.model, 'NVIDIA GeForce RTX 5080');
  assert.deepEqual(hybrid.cards.map((card) => card.model), ['NVIDIA GeForce RTX 5080', 'NVIDIA GeForce RTX 5070']);
  assert.equal(hybrid.vramGb, 27.8);
});

test('one card, another make, an integrated GPU or the same card listed twice stay one card', async () => {
  const one = await resolveGpuPool({ ...base, platform: 'win32', controllers: [rtx3090('01:00.0')] });
  assert.equal(one.vramGb, 24);
  assert.equal(one.cards, undefined);

  // An AMD card runs on another library, and Ollama does not split across the two.
  const mixed = await resolveGpuPool({
    ...base, platform: 'win32',
    controllers: [rtx3090('01:00.0'), { vendor: 'Advanced Micro Devices, Inc.', model: 'AMD Radeon RX 7900 XTX', vram: 24560, busAddress: '03:00.0' }],
  });
  assert.equal(mixed.vramGb, 24);
  assert.equal(mixed.cards, undefined);

  // A Ryzen's integrated graphics: a 512 MB carve-out holds no model.
  const igpu = await resolveGpuPool({
    ...base, platform: 'win32',
    controllers: [rtx3090('01:00.0'), { vendor: 'Advanced Micro Devices, Inc.', model: 'AMD Radeon(TM) Graphics', vram: 512, busAddress: '12:00.0' }],
  });
  assert.equal(igpu.cards, undefined);

  // One card the scan reported twice, at one bus address.
  assert.equal(pooledCards([rtx3090('01:00.0'), rtx3090('01:00.0')], undefined).length, 0);
  const listed = [rtx3090('01:00.0'), rtx3090('01:00.0')];
  assert.equal(pooledCards(listed, listed[0]).length, 1);
});

test('issue #145 still sizes the 7900 XTX alone: the 610M beside it is integrated', async () => {
  const pool = await resolveGpuPool({
    ...base, platform: 'linux',
    controllers: [
      { vendor: 'Advanced Micro Devices, Inc. [AMD/ATI]', model: 'Navi 31 [Radeon RX 7900 XT/7900 XTX/7900 GRE/7900M]', busAddress: '03:00.0', vram: 24560 },
      { vendor: 'Advanced Micro Devices, Inc. [AMD/ATI]', model: 'Raphael [Radeon 610M]', busAddress: '12:00.0', vram: 512 },
    ],
  });
  assert.equal(pool.vramGb, 24);
  assert.equal(pool.cards, undefined);
});

test('two NVIDIA cards the scan sized at 0 are sized one by one from nvidia-smi', async () => {
  const smi = async (command, args) => ({ output: args.some((a) => a.includes('memory.total')) ? '24576\n24576\n' : '', error: null });
  const pool = await resolveGpuPool({
    ...base, platform: 'linux', run: smi,
    controllers: [rtx3090('01:00.0', { vram: 0 }), rtx3090('02:00.0', { vram: 0 })],
  });
  assert.equal(pool.vramGb, 48);
  assert.equal(pool.cards.length, 2);
  assert.equal(pool.cards[0].model, 'NVIDIA GeForce RTX 3090');
});

test('Strix Halo is shared memory, sized as Ollama sizes it: carve-out plus GTT on Linux, the carve-out on Windows', async () => {
  for (const name of ['AMD Radeon(TM) 8060S Graphics', 'AMD Radeon(TM) 8050S Graphics', 'Strix Halo [Radeon Graphics / Radeon 8050S / 8060S Graphics]', 'AMD Ryzen AI Max+ 395 w/ Radeon 8060S']) {
    assert.equal(isUnifiedMemoryGpu({ model: name }), true, name);
    // The fit grade names the same chips (AMD_SHARED_CHIP in modelGrade.ts).
    assert.equal(sharedPoolShares({ gpu: name }).usable, 1, name);
  }
  for (const name of ['AMD Radeon RX 7900 XTX', 'AMD Radeon(TM) Graphics', 'AMD Radeon 890M Graphics', 'Apple M4 Max']) {
    assert.equal(sharedPoolShares({ gpu: name }).usable === 1, false, name);
  }
  assert.equal(isUnifiedMemoryGpu({ model: 'AMD Radeon RX 7900 XTX' }), false);

  // Linux, from ollama/ollama#12062: a 512 MB carve-out and 108 GB of GTT.
  const root = mkdtempSync(join(tmpdir(), 'rigmatch-strix-'));
  try {
    const dir = join(root, 'sys', 'class', 'drm', 'card0', 'device');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'mem_info_vram_total'), `${512 * 1024 * 1024}\n`);
    writeFileSync(join(dir, 'mem_info_gtt_total'), `${108 * GB}\n`);
    writeFileSync(join(dir, 'uevent'), 'DRIVER=amdgpu\nPCI_ID=1002:1586\nPCI_SLOT_NAME=0000:c5:00.0\n');
    assert.deepEqual(readSysfsGtt(root), { '0000:c5:00.0': 108 * GB });

    const linux = await resolveGpuPool({
      ...base, platform: 'linux', memTotal: 128 * GB, sysfsRoot: root,
      controllers: [{ vendor: 'Advanced Micro Devices, Inc. [AMD/ATI]', model: 'Strix Halo [Radeon Graphics / Radeon 8050S / 8060S Graphics]', busAddress: 'c5:00.0', vram: 512 }],
    });
    assert.equal(linux.hasUnifiedMemory, true);
    assert.equal(linux.vramGb, 108.5);
    assert.equal(linux.cards, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  // Windows: the Variable Graphics Memory the owner set, here 64 GB.
  const windows = await resolveGpuPool({
    ...base, platform: 'win32', memTotal: 128 * GB,
    controllers: [{ vendor: 'Advanced Micro Devices, Inc.', model: 'AMD Radeon(TM) 8060S Graphics', vram: 65536 }],
  });
  assert.equal(windows.hasUnifiedMemory, true);
  assert.equal(windows.vramGb, 64);
});

test('a model bigger than one card is graded as split across both, at one card\'s speed', () => {
  const two3090 = [{ model: 'NVIDIA GeForce RTX 3090', vramGb: 24 }, { model: 'NVIDIA GeForce RTX 3090', vramGb: 24 }];
  const pair = { vramGb: 48, ...cardSplit(two3090) };
  assert.deepEqual(cardSplit(two3090), { cardCount: 2, cardVramGb: 24, cardsName: '2 × NVIDIA GeForce RTX 3090' });
  assert.deepEqual(cardSplit([two3090[0]]), {});
  assert.deepEqual(cardSplit(undefined), {});

  // The reason people buy two 3090s: a 70B model, which one card cannot hold.
  const seventy = row('llama3.3:70b', '70B', 42.5);
  const tight = gradeModel(seventy, pair);
  assert.notEqual(tight.letter, 'F');
  assert.match(tight.reasons[0], /^Only just fits your 48 GB of graphics memory across 2 cards/);
  assert.equal(gradeModel(seventy, { vramGb: 24 }).letter, 'F', 'one card alone is too small');
  const split = gradeModel(row('gemma3:27b-fp8', '27B', 30), pair);
  assert.equal(split.verdict, 'runs-well');
  assert.match(split.reasons[0], /^Split across your 2 graphics cards with 18 GB spare, a little slower than on one card/);

  // A model one card holds is not called split, and runs at full speed.
  const small = gradeModel(row('qwen3:14b', '14B', 9.3), pair);
  assert.match(small.reasons[0], /^Fits in your graphics memory/);
  assert.equal(small.tokensPerSecond, gradeModel(row('qwen3:14b', '14B', 9.3), { vramGb: 24 }).tokensPerSecond);

  // Speed comes from one card's class: two 12 GB cards are not a 24 GB card.
  const twoSmall = gradeModel(row('qwen3:32b', '32B', 20.2), { vramGb: 24, ...cardSplit([{ model: 'RTX 3060', vramGb: 12 }, { model: 'RTX 3060', vramGb: 12 }]) });
  const oneBig = gradeModel(row('qwen3:32b', '32B', 20.2), { vramGb: 24 });
  assert.ok(twoSmall.tokensPerSecond < oneBig.tokensPerSecond / 1.5, `${twoSmall.tokensPerSecond} vs ${oneBig.tokensPerSecond}`);
});

test('a Strix Halo model can have all of the pool Ollama gives it, at the chip\'s own memory speed', () => {
  const strix = { vramGb: 96, unifiedMemory: true, gpu: 'AMD Radeon(TM) 8060S Graphics', ramGb: 128 };
  const mac = { vramGb: 96, unifiedMemory: true, gpu: 'Apple M2 Max', ramGb: 96 };
  const seventy = row('llama3.3:70b', '70B', 42.5);
  const huge = row('big:80b', '80B', 75);
  assert.equal(gradeModel(huge, strix).verdict, 'runs-well');
  assert.equal(gradeModel(huge, mac).verdict, 'barely-runs', 'a Mac gives a model about 70% of its memory');
  // "Ryzen AI Max" is not an Apple Max: 180 GB/s, not 330.
  const strixSpeed = gradeModel(seventy, strix).tokensPerSecond;
  const macSpeed = gradeModel(seventy, mac).tokensPerSecond;
  assert.ok(strixSpeed < macSpeed * 0.7, `${strixSpeed} vs ${macSpeed}`);
});

test('a score saved before both cards were counted is still from this computer', () => {
  const score = { model: 'qwen3:8b', rig: { gpu: 'NVIDIA GeForce RTX 3090', vramGb: 24 } };
  const now = { gpuModel: 'NVIDIA GeForce RTX 3090', vramGb: 48 };
  assert.equal(scoreDrift(score, now), 'hardware-changed', 'without the card figure it looks like a new card');
  assert.equal(scoreDrift(score, { ...now, cardVramGb: 24 }), null);
  assert.equal(scoreDrift({ ...score, rig: { ...score.rig, vramGb: 48 } }, { ...now, cardVramGb: 24 }), null, 'and one saved after');
  assert.equal(scoreDrift({ ...score, rig: { ...score.rig, vramGb: 12 } }, { ...now, cardVramGb: 24 }), 'hardware-changed');

  assert.equal(largestCardGb({ vramGb: 48, cards: [{ vramGb: 24 }, { vramGb: 24 }] }), 24);
  assert.equal(largestCardGb({ vramGb: 12 }), 12);
  assert.equal(gpuCardsName({ model: 'NVIDIA GeForce RTX 3090', cards: [{ model: 'NVIDIA GeForce RTX 3090' }, { model: 'NVIDIA GeForce RTX 3090' }] }), '2 × NVIDIA GeForce RTX 3090');
  assert.equal(gpuCardsName({ model: 'RTX 5080', cards: [{ model: 'RTX 5080' }, { model: 'RTX 5070' }] }), 'RTX 5080 + RTX 5070');
  assert.equal(gpuCardsName({ model: 'RTX 4070' }), 'RTX 4070');
});

test('a Match Score on two cards is stamped with both cards and what they hold, and still counts as measured here', () => {
  // An RTX 4070 + RTX 3070 PC used to stamp "RTX 4070 · 20 GB VRAM": one card's name with both cards' memory.
  const gpu = {
    model: 'NVIDIA GeForce RTX 4070', vramGb: 20, driverVersion: '610.88',
    cards: [{ model: 'NVIDIA GeForce RTX 4070', vramGb: 12 }, { model: 'NVIDIA GeForce RTX 3070', vramGb: 8 }],
  };
  const both = 'NVIDIA GeForce RTX 4070 + NVIDIA GeForce RTX 3070';
  assert.equal(gpuCardsName(gpu), both);
  // App.tsx stamps the cards' name with what they hold together (rigStampForModel).
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes('const cardsName = gpuCardsName(system.gpu);'));
  assert.ok(app.includes('{ gpu: cardsName, vramGb: system.gpu.vramGb, driverVersion: system.gpu.driverVersion || undefined }'));

  // The same PC, as the drift check sees it: the first card and both, each with its memory.
  const here = { gpuModel: gpu.model, cardsName: both, vramGb: 20, cardVramGb: 12 };
  const stamped = (rig) => ({ model: 'qwen3:14b', rig });
  assert.equal(scoreDrift(stamped({ gpu: both, vramGb: 20 }), here), null);
  assert.equal(scoreDrift(stamped({ gpu: 'NVIDIA GeForce RTX 4070', vramGb: 12 }), here), null, 'a stamp from before 0.13.0 named the first card and its own memory');
  assert.equal(scoreDrift(stamped({ gpu: 'NVIDIA GeForce RTX 3060', vramGb: 12 }), here), 'hardware-changed');
  assert.equal(scoreDrift(stamped({ gpu: both, vramGb: 20 }), { gpuModel: 'NVIDIA GeForce RTX 4070', vramGb: 12 }), 'hardware-changed', 'one of the cards on its own is another computer');

  // The grade uses the score's own speed only when it was measured on this computer.
  const hardware = { vramGb: 20, gpu: gpu.model, ...cardSplit(gpu.cards) };
  assert.equal(hardware.cardsName, both);
  const score = { model: 'qwen3:14b', tokensPerSecond: 33, sobriety: 90, rig: { gpu: both, vramGb: 20 } };
  assert.equal(gradeRow(row('qwen3:14b', '14B', 9.3), hardware, { score }).tokensPerSecond, 33);
  assert.notEqual(gradeRow(row('qwen3:14b', '14B', 9.3), hardware, { score: { ...score, rig: { gpu: 'NVIDIA GeForce RTX 3060', vramGb: 12 } } }).tokensPerSecond, 33);
});

test('the command-line fit check names both cards and grades for them together', () => {
  const hardware = {
    gpu: 'NVIDIA GeForce RTX 3090', vramGb: 48, unifiedMemory: false, ramGb: 64, platform: 'win32', arch: 'x64', source: 'detected',
    cards: [{ model: 'NVIDIA GeForce RTX 3090', vramGb: 24 }, { model: 'NVIDIA GeForce RTX 3090', vramGb: 24 }],
  };
  assert.equal(describeHardware(hardware), '2 x NVIDIA GeForce RTX 3090, 48 GB graphics memory across 2 cards, 64 GB system memory');
  const hybrid = { ...hardware, vramGb: 26.8, cards: [{ model: 'NVIDIA GeForce RTX 5080', vramGb: 15.9 }, { model: 'NVIDIA GeForce RTX 5070', vramGb: 11.9 }] };
  assert.match(describeHardware(hybrid), /^NVIDIA GeForce RTX 5080 \+ NVIDIA GeForce RTX 5070, /);
  const [ranked] = rankModels([row('gemma3:27b-fp8', '27B', 30)], hardware);
  assert.match(ranked.grade.reasons[0], /^Split across your 2 graphics cards/);
  assert.deepEqual(toJson([], hardware).hardware.cards, hardware.cards);
});
