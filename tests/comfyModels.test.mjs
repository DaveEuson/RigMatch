// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { assertModelUrl, assertSafeFilename, resolveComfyRoot, verifyComfyFolder } =
  require('../electron/comfyModels.cjs');

/** A throwaway ComfyUI-shaped folder tree. */
async function makeTree({ nested = false, checkpoints = [] } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'comfy-test-'));
  const base = nested ? path.join(root, 'ComfyUI') : root;
  const dir = path.join(base, 'models', 'checkpoints');
  await fs.mkdir(dir, { recursive: true });
  for (const name of checkpoints) await fs.writeFile(path.join(dir, name), 'x');
  return { picked: root, expectedRoot: base };
}

test('only huggingface over https is accepted', () => {
  assert.ok(assertModelUrl('https://huggingface.co/org/repo/resolve/main/x.safetensors'));
  assert.throws(() => assertModelUrl('http://huggingface.co/x'), /https/);
  assert.throws(() => assertModelUrl('https://evil.example/x.safetensors'), /huggingface/);
  assert.throws(() => assertModelUrl('file:///etc/passwd'), /https/);
});

test('a filename cannot escape the folder it was meant for', () => {
  // This writes gigabytes to a path the user chose; "../.." would put one
  // anywhere on the disk.
  assert.equal(assertSafeFilename('sd15.safetensors'), 'sd15.safetensors');
  assert.throws(() => assertSafeFilename('../../evil.safetensors'), /Refusing/);
  assert.throws(() => assertSafeFilename('sub/dir.safetensors'), /Refusing/);
  assert.throws(() => assertSafeFilename('.hidden.safetensors'), /Refusing/);
  assert.throws(() => assertSafeFilename('payload.exe'), /safetensors/);
});

test('both ComfyUI layouts are found', async () => {
  // The portable build nests ComfyUI/models; a git clone has models at root.
  const flat = await makeTree();
  assert.equal(await resolveComfyRoot(flat.picked), flat.expectedRoot);
  const nested = await makeTree({ nested: true });
  assert.equal(await resolveComfyRoot(nested.picked), nested.expectedRoot);
});

test('a folder with no models/checkpoints is rejected with an actionable reason', async () => {
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), 'notcomfy-'));
  const result = await verifyComfyFolder(empty, []);
  assert.equal(result.ok, false);
  assert.match(result.reason, /no models.checkpoints/i);
});

test('the folder of a DIFFERENT ComfyUI is refused', async () => {
  // The real hazard: two installs, and the user picks the one that is not
  // running. Six gigabytes would land where the live server never looks, and
  // the app would report success.
  const tree = await makeTree({ checkpoints: ['sd15.safetensors'] });
  const result = await verifyComfyFolder(tree.picked, ['ltx-video-2b-v0.9.5.safetensors']);
  assert.equal(result.ok, false);
  assert.match(result.reason, /different checkpoints|more than one ComfyUI/i);
});

test('the folder the running server reads is accepted', async () => {
  const tree = await makeTree({ checkpoints: ['ltx-video-2b-v0.9.5.safetensors'] });
  const result = await verifyComfyFolder(tree.picked, ['ltx-video-2b-v0.9.5.safetensors']);
  assert.equal(result.ok, true);
  assert.equal(result.root, tree.expectedRoot);
  assert.equal(result.warning, null);
});

test('a server listing extra checkpoints warns rather than refuses', async () => {
  // A second configured models folder is a real setup, and refusing it would
  // block someone whose choice was fine.
  const tree = await makeTree({ checkpoints: ['sd15.safetensors'] });
  const result = await verifyComfyFolder(tree.picked, ['sd15.safetensors', 'elsewhere.safetensors']);
  assert.equal(result.ok, true);
  assert.match(result.warning, /second models folder/i);
});

test('an empty server listing is consistent with an empty folder', async () => {
  const tree = await makeTree();
  const result = await verifyComfyFolder(tree.picked, []);
  assert.equal(result.ok, true);
});

test('case differences do not read as a different install', async () => {
  // ComfyUI lists what the filesystem gives it, and Windows does not care.
  const tree = await makeTree({ checkpoints: ['SD15.safetensors'] });
  const result = await verifyComfyFolder(tree.picked, ['sd15.safetensors']);
  assert.equal(result.ok, true);
});

// Bug scan 2026-12-15, finding 12: a stopped or busy ComfyUI sent an empty
// listing, which read as "running with no models" and passed any folder as
// verified, so a download could go to an install ComfyUI never reads.
test('with no listing to check against, a folder is taken but marked unchecked', async () => {
  const tree = await makeTree({ checkpoints: ['old_model_only_here.safetensors'] });
  const result = await verifyComfyFolder(tree.picked, null);
  assert.equal(result.ok, true);
  assert.equal(result.checked, false);
  assert.match(result.warning, /could not check that it reads this folder/);
  // The same folder against the real listing is still refused.
  const real = await verifyComfyFolder(tree.picked, ['sd_xl_base_1.0.safetensors']);
  assert.equal(real.ok, false);
});

// Finding 13: the right folder was refused when its checkpoints sit in
// subfolders or come from a folder shared with another app.
test('checkpoints in subfolders match the way ComfyUI lists them', async () => {
  const tree = await makeTree();
  const dir = path.join(tree.expectedRoot, 'models', 'checkpoints');
  await fs.mkdir(path.join(dir, 'SDXL'), { recursive: true });
  await fs.mkdir(path.join(dir, 'SD15', 'old'), { recursive: true });
  await fs.writeFile(path.join(dir, 'SDXL', 'juggernautXL_v9.safetensors'), 'x');
  await fs.writeFile(path.join(dir, 'SD15', 'old', 'dreamshaper_8.ckpt'), 'x');
  for (const listing of [
    ['SDXL\\juggernautXL_v9.safetensors', 'SD15\\old\\dreamshaper_8.ckpt'],
    ['SDXL/juggernautXL_v9.safetensors', 'SD15/old/dreamshaper_8.ckpt'],
  ]) {
    const result = await verifyComfyFolder(tree.picked, listing);
    assert.equal(result.ok, true, listing[0]);
    assert.equal(result.warning, null, listing[0]);
  }
});

test('a linked subfolder of checkpoints is followed, as ComfyUI follows it', async () => {
  const tree = await makeTree();
  const shared = await fs.mkdtemp(path.join(os.tmpdir(), 'shared-models-'));
  await fs.writeFile(path.join(shared, 'v1-5-pruned-emaonly.safetensors'), 'x');
  // A junction needs no admin rights on Windows; elsewhere this is a symlink.
  await fs.symlink(shared, path.join(tree.expectedRoot, 'models', 'checkpoints', 'A1111'), 'junction');
  const result = await verifyComfyFolder(tree.picked, ['A1111\\v1-5-pruned-emaonly.safetensors']);
  assert.equal(result.ok, true);
  assert.equal(result.warning, null);
});

test('an empty folder beside a server listing models elsewhere warns rather than refuses', async () => {
  // ComfyUI ships checkpoints/ with a placeholder file; extra_model_paths.yaml
  // then serves another app's models. That user could download nothing.
  const tree = await makeTree({ checkpoints: ['put_checkpoints_here'] });
  const result = await verifyComfyFolder(tree.picked, ['v1-5-pruned-emaonly.ckpt', 'sd_xl_base_1.0.safetensors']);
  assert.equal(result.ok, true);
  assert.equal(result.root, tree.expectedRoot);
  assert.match(result.warning, /holds no checkpoints yet, and the running ComfyUI lists 2 from somewhere else/);
});
