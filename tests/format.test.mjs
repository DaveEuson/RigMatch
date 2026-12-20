// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';

import { describeRunError, getErrorMessage, RUN_ERROR_TEXT } from '../src/lib/format.ts';
import { describeRunFailure } from '../src/lib/runFailure.ts';

/**
 * Every rule here exists because a user saw the raw version: a disk-full pull
 * showed Ollama's own "no space left on device" with a blob path attached, and
 * a ComfyUI that died between the status probe and the run put the Electron IPC
 * wrapper in the failure card's headline.
 */

test('a full disk says so, and says where to look', () => {
  const raw = 'write /home/u/.ollama/models/blobs/sha256-abc: no space left on device';
  const out = describeRunError(raw);
  assert.match(out, /ran out of space/i);
  assert.match(out, /closet/i, 'point at the screen that frees space');
  assert.doesNotMatch(out, /sha256/, 'the blob path helps nobody');
});

test('a dead provider is explained as a dead provider', () => {
  for (const raw of ['fetch failed', 'connect ECONNREFUSED 127.0.0.1:8188', 'socket hang up']) {
    assert.match(describeRunError(raw), /not running/i, raw);
  }
});

test('a bad model tag is not reported as a mystery 404', () => {
  assert.match(describeRunError('pull model manifest: file does not exist'), /not found in the library/i);
});

test('an Ollama too old for the model is told to update, not to check the spelling', () => {
  // Word for word what Ollama 0.35.1 answered for qwen4:35b-a3b-q4_K_M, a tag that exists.
  const raw = 'pull model manifest: 412: \nThe model you are attempting to pull requires a newer version of Ollama.\n\nPlease download the latest version at:\n\n\thttps://ollama.com/download\n';
  const out = describeRunError(raw);
  assert.match(out, /newer Ollama/i);
  assert.match(out, /update ollama/i);
  assert.doesNotMatch(out, /not found in the library/i, 'the name was right');
});

test('a manifest error that is not a missing tag is not called one', () => {
  const raw = 'pull model manifest: Get "https://registry.ollama.ai/v2/library/x/manifests/y": dial tcp: lookup registry.ollama.ai: no such host';
  assert.doesNotMatch(describeRunError(raw), /not found in the library/i);
});

test('a permission error names the likely cause', () => {
  assert.match(describeRunError('EPERM: operation not permitted, open C:\\Temp\\x'), /permission/i);
});

test('the IPC wrapper never reaches the user', () => {
  const wrapped = new Error("Error invoking remote method 'comfy:submit': TypeError: fetch failed");
  const out = getErrorMessage(wrapped);
  assert.doesNotMatch(out, /invoking remote method/i);
  assert.match(out, /not running/i, 'and it is humanized on the way out');
});

test('the "Error:" the IPC wrapper carried goes with it', () => {
  const wrapped = new Error("Error invoking remote method 'ollama:pull': Error: The download of x stopped at 50% before Ollama confirmed it.");
  assert.equal(getErrorMessage(wrapped), 'The download of x stopped at 50% before Ollama confirmed it.');
});

test('the macOS/MLX rule still fires', () => {
  assert.match(describeRunError('llama runner failed: mlx not supported'), /Apple Silicon/i);
});

test('an unrecognized error is passed through rather than mangled', () => {
  assert.equal(describeRunError('Something specific and unusual happened'), 'Something specific and unusual happened');
});

test('a model removed outside RigMatch is not told to check its spelling', () => {
  // Ollama 0.35 and later Ollamas word it differently; both mean "not installed".
  for (const raw of ["model 'llama3.2:3b' not found", 'model "llama3.2:3b" not found, try pulling it first']) {
    const out = describeRunError(raw);
    assert.match(out, /does not have that model installed/i, raw);
    assert.doesNotMatch(out, /spelling/i, raw);
  }
});

test('a pull whose connection dropped says so in words', () => {
  // Ollama's own text when a download lost its connection at 40% on Windows.
  const raw = 'max retries exceeded: read tcp 192.168.1.20:51234->104.21.75.227:443: wsarecv: An existing connection was forcibly closed by the remote host.';
  const out = describeRunError(raw);
  assert.equal(out, 'The download lost its connection. Start it again to pick up where it left off.');
});

test('a reply that is not JSON is not shown as parser text', () => {
  const out = describeRunError('SyntaxError: Unterminated string in JSON at position 55');
  assert.doesNotMatch(out, /SyntaxError|position 55/);
  assert.match(out, /could not be read/i);
});

test('the show says describeRunError advice as it is, not as the provider\'s words', () => {
  // The show runs getErrorMessage, then describeRunFailure.
  const through = (raw) => describeRunFailure(getErrorMessage(new Error(`Error invoking remote method 'benchmark:run': Error: ${raw}`)));
  const gone = through("model 'llama3.2:3b' not found");
  assert.equal(gone.reason, RUN_ERROR_TEXT.modelGone);
  const garbled = through('SyntaxError: Unterminated string in JSON at position 55');
  assert.equal(garbled.reason, 'Ollama sent an answer RigMatch could not read. Run it again, and if it keeps happening, restart Ollama.');
  const lost = through('fetch failed');
  assert.deepEqual(lost, { kind: 'unreachable', reason: 'The connection to Ollama was lost.' });
  for (const raw of ["model 'x' not found", 'fetch failed', 'no space left on device']) {
    assert.doesNotMatch(through(raw).reason, /reported:/, raw);
  }
});
