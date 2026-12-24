// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { readReplySpeed, speedText } from '../rigmatch-chat/src/lib/replyStats.ts';
import { thinksNow, thinkToSend } from '../rigmatch-chat/src/lib/thinking.ts';
import { parseStore, serializeStore } from '../rigmatch-chat/src/lib/conversationStore.ts';

const read = (path) => readFileSync(new URL(`../rigmatch-chat/${path}`, import.meta.url), 'utf8');

test("a reply's speed is its tokens over the time spent writing them", () => {
  // 64 tokens in 1.6 seconds.
  assert.equal(readReplySpeed({ type: 'done', promptTokens: 812, evalTokens: 64, evalNanos: 1_600_000_000 }), 40);
  // One word in no time at all is not a speed.
  assert.equal(readReplySpeed({ evalTokens: 2, evalNanos: 1_000 }), null);
  assert.equal(readReplySpeed({ evalTokens: 64, evalNanos: 0 }), null, 'an Ollama that does not time it');
  assert.equal(readReplySpeed({ evalTokens: 64 }), null);
  assert.equal(readReplySpeed({ eval_tokens: 64, eval_nanos: 1_600_000_000 }), null, 'the names the Rust side sends, only');
  assert.equal(readReplySpeed(null), null);
});

test('the speed is whole from ten up, one decimal under, and absent when there is none', () => {
  assert.equal(speedText(41.6, 'en-US'), '42 tok/s');
  assert.equal(speedText(4.25, 'en-US'), '4.3 tok/s');
  assert.equal(speedText(4, 'en-US'), '4.0 tok/s');
  for (const bad of [undefined, null, 0, -3, Number.NaN, Infinity, '42']) assert.equal(speedText(bad), null);
});

test('the speed is kept with its reply in the saved chats', () => {
  const chat = {
    id: 'c1', modelName: 'qwen3:8b', personalityId: 'default', title: 'Hi', titleIsAuto: true, createdAt: 1, updatedAt: 2,
    messages: [
      { id: 'm1', role: 'user', content: 'Hi', ts: 1 },
      { id: 'm2', role: 'assistant', content: 'Hello', ts: 2, tokensPerSecond: 40 },
    ],
  };
  const chats = parseStore(serializeStore([chat]), { makeId: (i) => 'x' + i, now: 3, defaultPersonalityId: 'default' });
  assert.equal(chats[0].messages[1].tokensPerSecond, 40);
});

test("a model keeps Ollama's default until thinking is chosen, and one that cannot think is sent nothing", () => {
  const on = { onByDefault: true, canStop: true };
  const off = { onByDefault: false, canStop: true };
  assert.equal(thinksNow(on, undefined), true);
  assert.equal(thinksNow(off, undefined), false);
  assert.equal(thinksNow(on, false), false);
  assert.equal(thinksNow(off, true), true);
  assert.equal(thinkToSend(on, undefined), undefined);
  assert.equal(thinkToSend(on, false), false);
  assert.equal(thinkToSend(null, false), undefined);
  assert.equal(thinkToSend(undefined, true), undefined);
});

test('the choice reaches the request, the summary and the saved settings', () => {
  const app = read('src/App.tsx');
  const api = read('src/lib/ollamaApi.ts');
  assert.match(app, /think: thinkToSend\(contextInfo\[model\]\?\.thinking, settings\.thinkingByModel\[model\]\)/);
  assert.match(app, /think: thinkToSend\(contextInfo\[summarizer\.model\]\?\.thinking/);
  // The Settings window builds a whole new settings object: left out of it,
  // every choice made beside the message box was lost on the next Save.
  assert.match(app, /thinkingByModel: settings\.thinkingByModel,/);
  assert.match(api, /think: options\?\.think \?\? null/);
  assert.match(api, /onDone\?\.\(\{ \.\.\.counts, tokensPerSecond: readReplySpeed\(event\) \}\)/);
});
