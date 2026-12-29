// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
// The site's "What can my PC run?" page: site-src/fitPicker.ts, its build and its links.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { build } from 'vite';

const { CARDS, RAM_SIZES, aboutModel, guessCard, jobPicks, pickBest, rankFor, readChoice, searchModels, writeChoice } = await import('../site-src/fitPicker.ts');
const { getModelOrigin } = await import('../src/lib/modelOrigins.ts');
const { catalogRows, rankModels } = await import('../cli/fitCheck.ts');
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('every card has its own id and a memory size', () => {
  assert.equal(new Set(CARDS.map((card) => card.id)).size, CARDS.length);
  for (const card of CARDS) assert.ok(card.kind !== 'card' || card.vramGb > 0, card.id);
});

test('a card gets the same grades as rigmatch-fit on that PC', () => {
  const page = rankFor({ card: 'rtx-4070', ramGb: 32 });
  const cli = rankModels(catalogRows(), { gpu: 'RTX 4070', vramGb: 12, ramGb: 32, unifiedMemory: false });
  assert.deepEqual(page.map((m) => [m.row.name, m.grade.letter]), cli.map((m) => [m.row.name, m.grade.letter]));
});

test('a Mac shares its memory and is offered the Mac downloads', () => {
  const mac = rankFor({ card: 'mac', ramGb: 16 }).find((m) => m.row.name === 'gemma4:e4b');
  const pc = rankFor({ card: 'mem-16', ramGb: 16 }).find((m) => m.row.name === 'gemma4:e4b');
  assert.match(mac.grade.reasons[0], /shared memory/);
  assert.ok(mac.row.sizeGb > pc.row.sizeGb, 'the Apple build of gemma4:e4b is the bigger one');
  const max = rankFor({ card: 'mac-max', ramGb: 16 }).find((m) => m.row.name === 'qwen3:8b');
  const base = rankFor({ card: 'mac', ramGb: 16 }).find((m) => m.row.name === 'qwen3:8b');
  assert.ok(max.grade.tokensPerSecond > base.grade.tokensPerSecond);
});

test('no graphics card is graded as a processor, not as a card nobody could read', () => {
  const ranked = rankFor({ card: 'none', ramGb: 16 });
  assert.match(ranked.find((m) => m.row.name === 'qwen3:4b').grade.reasons[0], /No graphics card/);
  assert.ok(!ranked.some((m) => m.grade.letter === 'A'));
});

test('the best picks are general chat models, one per family, none of them an F', () => {
  const best = pickBest(rankFor({ card: 'rtx-4070', ramGb: 32 }));
  const families = best.map((m) => m.row.name.split(':')[0]);
  assert.equal(new Set(families).size, families.length);
  assert.ok(best.length > 20);
  assert.ok(best.every((m) => m.grade.letter !== 'F' && !m.kind));
});

test('search covers every model, too-big ones included', () => {
  const ranked = rankFor({ card: 'mem-8', ramGb: 16 });
  assert.ok(searchModels(ranked, 'Llama 3.3').some((m) => m.row.name === 'llama3.3:70b' && m.grade.letter === 'F'));
  assert.deepEqual(searchModels(ranked, 'no such model'), []);
});

test('the page opens on one pick per job, each a different model that runs well', () => {
  for (const [card, ramGb] of [['rtx-4070', 32], ['rtx-3090', 64], ['mac', 16], ['mem-8', 16], ['none', 16]]) {
    const picks = jobPicks(rankFor({ card, ramGb }));
    const names = picks.map((pick) => pick.model.row.name);
    assert.ok(picks.length >= 3, `${card}: ${names}`);
    assert.equal(picks[0].job, 'Everyday chat');
    assert.equal(new Set(names.map((name) => name.split(':')[0])).size, names.length, `${card}: ${names}`);
    assert.ok(picks.every(({ model }) => !model.kind && 'ABC'.includes(model.grade.letter)), card);
    const pictures = picks.find((pick) => pick.job === 'Reading pictures');
    if (pictures) assert.ok(pictures.model.row.capabilities.includes('vision'), pictures.model.row.name);
  }
  const quick = jobPicks(rankFor({ card: 'rtx-4070', ramGb: 64 })).find((pick) => pick.job === 'Quick answers');
  assert.equal(quick.model.grade.letter, 'A', 'the fastest of the good ones, not the smallest model there is');
  assert.deepEqual(jobPicks([]), []);
});

test('a row says who made the model and what it can do', () => {
  assert.equal(aboutModel({ name: 'gemma4:12b', capabilities: ['completion', 'vision', 'tools', 'thinking'] }), 'Made by Google. Reads images, uses tools and thinks before it answers.');
  assert.equal(aboutModel({ name: 'gemma2:9b', capabilities: ['completion'] }), 'Made by Google. Text only.');
  assert.equal(aboutModel({ name: 'nobody-knows-this:9b', capabilities: ['completion', 'tools'] }), 'Uses tools.');
  assert.equal(aboutModel({ name: 'nobody-knows-this:9b' }), '', 'no skills on file is not the same as text only');
});

test("a maker is named for its own models, never for somebody else's version of one", () => {
  for (const [name, maker] of [['llama3.1:8b', 'Meta'], ['codellama:7b', 'Meta'], ['ministral-3:8b', 'Mistral AI'], ['gpt-oss:20b', 'OpenAI'], ['olmo-3:7b', 'Ai2'], ['phi4-mini:3.8b', 'Microsoft'], ['hermes3:8b', 'Nous Research'], ['aya:8b', 'Cohere']]) {
    assert.match(aboutModel({ name }), new RegExp(`^Made by ${maker}\\.$`), name);
  }
  for (const name of ['dolphin-llama3:8b', 'dolphin3:8b', 'tinyllama:1.1b', 'llama-pro:8b', 'llama3-chatqa:8b', 'llama2-uncensored:7b', 'yarn-mistral:7b', 'mistral-openorca:7b', 'mistrallite:7b', 'nous-hermes2-mixtral:8x7b', 'llava-phi3:3.8b', 'wizard-vicuna:13b', 'laya:8b', 'some-new-llama9:8b']) {
    assert.equal(aboutModel({ name }), '', name);
  }
});

test('dolphin is not a Phi, and laya is not an Aya', () => {
  assert.equal(getModelOrigin('dolphin3:8b').organization, 'Cognitive Computations');
  assert.equal(getModelOrigin('dolphin-phi:2.7b').family, 'phi');
  assert.equal(getModelOrigin('laya:8b').organization, 'Unknown model family');
});

test("a guess from the browser's graphics name takes the smaller memory, and never a laptop's", () => {
  assert.equal(guessCard('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'rtx-4070');
  assert.equal(guessCard('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Ti SUPER Direct3D11)'), 'rtx-4070-ti-super');
  assert.equal(guessCard('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Ti Direct3D11)'), 'rtx-4060-ti-8');
  assert.equal(guessCard('ANGLE (AMD, AMD Radeon RX 7900 XTX Direct3D11)'), 'rx-7900-xtx');
  assert.equal(guessCard('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU Direct3D11)'), null);
  assert.equal(guessCard('ANGLE (Intel, Intel(R) UHD Graphics 770)'), null);
  assert.equal(guessCard('ANGLE (Intel, Intel(R) Arc(TM) B580 Graphics Direct3D11)'), 'arc-b580');
  assert.equal(guessCard('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11)'), 'arc-a770-8');
  assert.equal(guessCard('ANGLE (Intel, Intel(R) Arc(TM) A770M Graphics Direct3D11)'), null, 'the M is a laptop chip');
  assert.equal(guessCard('ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro)'), 'mac-pro');
  assert.equal(guessCard('Apple GPU'), null, 'Safari hides the chip, and an iPhone says the same');
  assert.equal(guessCard(''), null);
});

test('a link carries the PC, and a bad one is ignored', () => {
  assert.deepEqual(readChoice(`?${writeChoice({ card: 'rtx-3090', ramGb: 64 })}`), { card: 'rtx-3090', ramGb: 64 });
  assert.deepEqual(readChoice('?card=<script>&ram=7'), { card: null, ramGb: null });
  assert.deepEqual(readChoice(''), { card: null, ramGb: null });
  assert.ok(RAM_SIZES.includes(16));
});

test('the page script builds for a browser, with nothing from Node or the app in it', async () => {
  const out = await build({ configFile: new URL('../site-src/vite.config.ts', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), logLevel: 'silent', build: { write: false } });
  const { output } = Array.isArray(out) ? out[0] : out;
  assert.deepEqual(output.map((file) => file.fileName), ['fit.js']);
  assert.doesNotMatch(output[0].code, /["']node:|process\.env|createElement\(["']svg|react/i);
  assert.ok(output[0].code.length < 260_000, `${output[0].code.length} bytes`);
});

test('the page is deployed, rebuilt when a grade can change, and linked from the site', () => {
  const page = read('site/what-can-my-pc-run.html');
  assert.match(page, /<script type="module" src="\.\/fit\.js"><\/script>/);
  const deploy = read('.github/workflows/demo-pages.yml');
  assert.match(deploy, /vite build --config site-src\/vite\.config\.ts/);
  for (const path of ['site-src/**', 'cli/**', 'electron/ollama*']) assert.ok(deploy.includes(`- ${path}`), path);
  for (const file of ['site/index.html', 'site/scoreboard.html', 'site/press.html']) assert.match(read(file), /href="\.\/what-can-my-pc-run\.html"/, file);
});
