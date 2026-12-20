// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The user's own Hugging Face access token, for the one kind of download that
 * needs it: a gated repository, where the model's publisher asks you to accept
 * its terms before the files will download.
 *
 * Kept encrypted by the system, like the OpenRouter key (loadSecret in
 * openRouterKey.ts, electron/secretStore.cjs). It sat in local storage as
 * plain text; a token found there is moved on first load. Local storage holds
 * it only where the system has no encryption. It is sent only to
 * huggingface.co and only for a gated file: the downloader strips it before
 * following a redirect to the CDN. Clear Data removes it with the rest.
 *
 * Reads are synchronous, from a copy in memory, so a render can ask whether
 * there is a token. The copy is filled once from the store; subscribe to hear
 * when that, or a save, changes it.
 */
import { loadSecret, saveSecret, type OpenRouterKeyPlace, type SecretSlot } from './openRouterKey.ts';
import type { SecretBridge } from '../types.ts';

export const HUGGING_FACE_TOKEN_STORAGE_KEY = 'rigmatch:hf-token:v1';

const SLOT: SecretSlot = { name: 'hf-token', storageKey: HUGGING_FACE_TOKEN_STORAGE_KEY };

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

let current = '';
let place: OpenRouterKeyPlace = 'local';
let loading: Promise<void> | null = null;
/** A save came first: the load must not put the old token back. */
let written = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of listeners) listener(); };

const pageStorage = (): Storage | null => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};
const pageBridge = (): SecretBridge | undefined => (globalThis as { agentArcade?: { secrets?: SecretBridge } }).agentArcade?.secrets;

/** Fills the copy from the store, moving a plain-text token out of local storage. Runs once. */
export function loadHuggingFaceToken(bridge = pageBridge(), storage = pageStorage()): Promise<void> {
  loading ??= loadSecret(bridge, storage, SLOT).then(({ value, place: now }) => {
    place = now;
    if (written) return;
    current = value.trim();
    tell();
  }).catch(() => { /* nothing readable: no token */ });
  return loading;
}

export function readHuggingFaceToken(): string {
  return current;
}

/** An empty token removes it. The copy changes at once; the store follows. */
export function writeHuggingFaceToken(token: string, bridge = pageBridge(), storage = pageStorage()): Promise<void> {
  current = token.trim();
  written = true;
  tell();
  // A save before the load finished would be overwritten by it: wait for it.
  return loadHuggingFaceToken(bridge, storage)
    .then(() => saveSecret(bridge, storage, SLOT, current ? place : 'secure', current))
    .then((now) => { place = now; })
    .catch(() => { /* the copy in memory still holds it for this session */ });
}

export function subscribeHuggingFaceToken(listener: () => void): () => void {
  listeners.add(listener);
  void loadHuggingFaceToken();
  return () => { listeners.delete(listener); };
}

/** For tests: forget the copy and the load, as a fresh start would. */
export function resetHuggingFaceTokenForTests(): void {
  current = '';
  place = 'local';
  loading = null;
  written = false;
  listeners.clear();
}
