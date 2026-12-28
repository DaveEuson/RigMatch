import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { pickJustChatModel } = await import('../src/lib/justChat.ts');
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf-8').replace(/\r\n/g, '\n');

const row = (displayName, sizeGb, extra = {}) => ({
  id: displayName, name: displayName, displayName, tag: displayName.split(':')[1] ?? 'latest',
  params: displayName.split(':')[1] ?? '4b', sizeGb, pack: 'x', source: 'x', live: false,
  installed: false, ready: false, installLabel: '', canDownload: true, ...extra,
});

test('an installed recommended chat model wins, with no download', () => {
  const choice = pickJustChatModel([row('gemma4:e4b', 3.3, { installed: true }), row('ministral-3:8b', 2.0)], 12);
  assert.equal(choice.model, 'gemma4:e4b');
  assert.equal(choice.installed, true);
});

test('nothing installed: the first recommended model that can be downloaded', () => {
  const choice = pickJustChatModel([row('ministral-3:8b', 2.0), row('gemma4:e4b', 3.3)], 12);
  assert.equal(choice.model, 'gemma4:e4b');
  assert.equal(choice.installed, false);
  assert.equal(choice.sizeGb, 3.3);
});

test('a model already on the PC is preferred over a download, even if it was not on the list', () => {
  const choice = pickJustChatModel([
    row('gemma4:e4b', 3.3),
    row('qwen3:8b', 5.2, { installed: true }),
  ], 12);
  assert.equal(choice.model, 'qwen3:8b');
  assert.equal(choice.installed, true);
});

test('picture, video and embedding models are never offered to chat with', () => {
  const choice = pickJustChatModel([
    row('z-image-turbo', 14.58, { installed: true, runtime: 'comfyui', generationKind: 'image' }),
    row('nomic-embed-text:latest', 0.3, { installed: true, capabilities: ['embedding'] }),
    row('ministral-3:8b', 2.0),
  ], 12);
  assert.equal(choice.model, 'ministral-3:8b');
});

test('a cloud-only or unsized model is not something to download', () => {
  assert.equal(pickJustChatModel([row('gemma4:e4b', 3.3, { cloudOnly: true })], 12), null);
  assert.equal(pickJustChatModel([row('gemma4:e4b', null)], 12), null);
  assert.equal(pickJustChatModel([row('gemma4:e4b', 3.3, { canDownload: false })], 12), null);
});

test('a card that holds nothing comfortably is offered nothing, not a model that will not run', () => {
  assert.equal(pickJustChatModel([row('qwen3:14b', 9.3, { installed: true })], 4), null);
});

test('Setup and Pick carry the door, and the download goes through the same consent', () => {
  const wizard = read('../src/components/SimpleWizard.tsx');
  assert.match(wizard, /Just want to chat\?/);
  assert.match(wizard, /Skip the show: just let me chat/);
  const app = read('../src/App.tsx');
  assert.match(app, /requestThirdPartyModelDownloads\(\[row\]\);/);
  assert.match(app, /justChat=\{justChatForWizard\}\n\s*onJustChat=\{startJustChat\}/);
  // Declining or failing must not leave the app waiting to open a chat.
  assert.match(app, /if \(!stillComing\) setJustChatTarget\(null\);/);
});

test('a code completer or a specialist is not offered as the one to chat with', () => {
  // Both installed, both bigger than llama3.2:3b, so the largest-first order chose them.
  const choice = pickJustChatModel([
    row('starcoder2:7b', 4.0, { installed: true }),
    row('gpt-oss-safeguard:20b', 9.0, { installed: true }),
    row('phi4-mini:3.8b', 2.5, { installed: true }),
  ], 12);
  assert.equal(choice.model, 'phi4-mini:3.8b', 'none of them is a recommended pick, so size decided');
  const noFormat = pickJustChatModel([
    row('qwen2.5-coder:7b', 4.7, { installed: true, installedModel: { name: 'qwen2.5-coder:7b', model: 'qwen2.5-coder:7b', chatFormat: false } }),
    row('phi4-mini:3.8b', 2.5, { installed: true }),
  ], 12);
  assert.equal(noFormat.model, 'phi4-mini:3.8b', 'a model Ollama reports with no chat format');
});

test('with no Ollama to download into, only a model already here is offered', () => {
  // Only LM Studio running: the download never started and the card sat at 2%.
  assert.equal(pickJustChatModel([row('llama3.2:3b', 2.0)], 12, { canDownload: false }), null);
  const lmStudio = row('qwen3-8b', 5.0, { installed: true, localProvider: 'lm-studio' });
  assert.equal(pickJustChatModel([row('llama3.2:3b', 2.0), lmStudio], 12, { canDownload: false }).model, 'qwen3-8b');
});
