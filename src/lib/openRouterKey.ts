// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Where the OpenRouter key is kept: encrypted by the system through the main
 * process (electron/secretStore.cjs) wherever it can be, and in the page's
 * local storage only where it cannot (no bridge, or a Linux desktop with no
 * keyring). It was always local storage, as plain text.
 *
 * A key already in local storage is moved on first load: written to the
 * encrypted store, then removed from local storage once the store took it.
 *
 * A save the encrypted store fails (the file is locked, the disk is full, the
 * Keychain refuses) falls back to local storage, and that copy is the newer
 * one: when both places hold a key, local storage wins and is moved on the
 * next load. Clearing the key through a failed store leaves a marker in local
 * storage instead of nothing, or the old encrypted key would come back.
 */
import { OPENROUTER_KEY_STORAGE_KEY } from './appConfig.ts';
import type { SecretBridge, SecretName } from '../types.ts';

/** A credential: its name in the encrypted store, and its old local storage key. */
export type SecretSlot = { name: SecretName; storageKey: string };

const OPENROUTER: SecretSlot = { name: 'openrouter-key', storageKey: OPENROUTER_KEY_STORAGE_KEY };
/** What local storage holds after a clear the encrypted store could not carry out. */
const CLEARED = '__rigmatch-cleared__';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type OpenRouterKeyPlace = 'secure' | 'local';

const readLocal = (storage: Storage | null, key: string) => {
  try { return storage?.getItem(key) ?? ''; } catch { return ''; }
};
const writeLocal = (storage: Storage | null, key: string, value: string) => {
  try {
    if (value) storage?.setItem(key, value);
    else storage?.removeItem(key);
  } catch { /* storage unavailable: the key is not remembered */ }
};
const removeLocal = (storage: Storage | null, key: string) => {
  try { storage?.removeItem(key); } catch { /* ignore */ }
};

/** The store kept it: it has encryption, and the call did not fail. */
const took = (reply: { available: boolean; error?: boolean } | null) => Boolean(reply?.available && !reply.error);

/** The key, and where it is kept from now on. */
export async function loadOpenRouterKey(bridge: SecretBridge | undefined, storage: Storage | null): Promise<{ value: string; place: OpenRouterKeyPlace }> {
  return loadSecret(bridge, storage, OPENROUTER);
}

/** Saves the key (an empty one removes it) where loadOpenRouterKey said it is kept. */
export async function saveOpenRouterKey(bridge: SecretBridge | undefined, storage: Storage | null, place: OpenRouterKeyPlace, value: string): Promise<OpenRouterKeyPlace> {
  return saveSecret(bridge, storage, OPENROUTER, place, value);
}

/** Any credential in the store, moved there from local storage as the OpenRouter key is. */
export async function loadSecret(bridge: SecretBridge | undefined, storage: Storage | null, slot: SecretSlot): Promise<{ value: string; place: OpenRouterKeyPlace }> {
  const NAME = slot.name;
  const local = readLocal(storage, slot.storageKey);
  const cleared = local === CLEARED;
  const typed = cleared ? '' : local;
  if (!bridge) {
    if (cleared) removeLocal(storage, slot.storageKey);
    return { value: typed, place: 'local' };
  }
  const stored = await bridge.get(NAME).catch(() => null);
  // No answer, or one that failed: keep what the page has, marker included.
  if (!stored || stored.error) return { value: typed, place: 'local' };
  if (!stored.available) {
    // Nothing encrypted can be read here, so a marker has nothing left to hide.
    if (cleared) removeLocal(storage, slot.storageKey);
    return { value: typed, place: 'local' };
  }
  if (cleared) {
    const emptied = await bridge.set(NAME, '').catch(() => null);
    if (took(emptied)) {
      removeLocal(storage, slot.storageKey);
      return { value: '', place: 'secure' };
    }
    return { value: '', place: 'local' };
  }
  if (typed) {
    // The page's copy is the newer one: local storage is only written to by a
    // computer with no encryption, or after the store failed a save.
    const moved = await bridge.set(NAME, typed).catch(() => null);
    if (!took(moved)) return { value: typed, place: 'local' };
    removeLocal(storage, slot.storageKey);
    return { value: typed, place: 'secure' };
  }
  return { value: stored.value, place: 'secure' };
}

/** Saves a credential (an empty one removes it) where loadSecret said it is kept. */
export async function saveSecret(bridge: SecretBridge | undefined, storage: Storage | null, slot: SecretSlot, place: OpenRouterKeyPlace, value: string): Promise<OpenRouterKeyPlace> {
  const NAME = slot.name;
  if (bridge && (place === 'secure' || !value)) {
    const saved = await bridge.set(NAME, value).catch(() => null);
    if (took(saved)) {
      removeLocal(storage, slot.storageKey);
      return 'secure';
    }
    // A clear the store could not carry out leaves the old key in it. Say so.
    if (!value && (!saved || saved.error)) {
      writeLocal(storage, slot.storageKey, CLEARED);
      return 'local';
    }
  }
  writeLocal(storage, slot.storageKey, value);
  return 'local';
}
