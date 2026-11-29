// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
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
import type { SecretBridge } from '../types.ts';

const NAME = 'openrouter-key';
/** What local storage holds after a clear the encrypted store could not carry out. */
const CLEARED = '__rigmatch-cleared__';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type OpenRouterKeyPlace = 'secure' | 'local';

const readLocal = (storage: Storage | null) => {
  try { return storage?.getItem(OPENROUTER_KEY_STORAGE_KEY) ?? ''; } catch { return ''; }
};
const writeLocal = (storage: Storage | null, value: string) => {
  try {
    if (value) storage?.setItem(OPENROUTER_KEY_STORAGE_KEY, value);
    else storage?.removeItem(OPENROUTER_KEY_STORAGE_KEY);
  } catch { /* storage unavailable: the key is not remembered */ }
};
const removeLocal = (storage: Storage | null) => {
  try { storage?.removeItem(OPENROUTER_KEY_STORAGE_KEY); } catch { /* ignore */ }
};

/** The store kept it: it has encryption, and the call did not fail. */
const took = (reply: { available: boolean; error?: boolean } | null) => Boolean(reply?.available && !reply.error);

/** The key, and where it is kept from now on. */
export async function loadOpenRouterKey(bridge: SecretBridge | undefined, storage: Storage | null): Promise<{ value: string; place: OpenRouterKeyPlace }> {
  const local = readLocal(storage);
  const cleared = local === CLEARED;
  const typed = cleared ? '' : local;
  if (!bridge) {
    if (cleared) removeLocal(storage);
    return { value: typed, place: 'local' };
  }
  const stored = await bridge.get(NAME).catch(() => null);
  // No answer, or one that failed: keep what the page has, marker included.
  if (!stored || stored.error) return { value: typed, place: 'local' };
  if (!stored.available) {
    // Nothing encrypted can be read here, so a marker has nothing left to hide.
    if (cleared) removeLocal(storage);
    return { value: typed, place: 'local' };
  }
  if (cleared) {
    const emptied = await bridge.set(NAME, '').catch(() => null);
    if (took(emptied)) {
      removeLocal(storage);
      return { value: '', place: 'secure' };
    }
    return { value: '', place: 'local' };
  }
  if (typed) {
    // The page's copy is the newer one: local storage is only written to by a
    // computer with no encryption, or after the store failed a save.
    const moved = await bridge.set(NAME, typed).catch(() => null);
    if (!took(moved)) return { value: typed, place: 'local' };
    removeLocal(storage);
    return { value: typed, place: 'secure' };
  }
  return { value: stored.value, place: 'secure' };
}

/** Saves the key (an empty one removes it) where loadOpenRouterKey said it is kept. */
export async function saveOpenRouterKey(bridge: SecretBridge | undefined, storage: Storage | null, place: OpenRouterKeyPlace, value: string): Promise<OpenRouterKeyPlace> {
  if (bridge && (place === 'secure' || !value)) {
    const saved = await bridge.set(NAME, value).catch(() => null);
    if (took(saved)) {
      removeLocal(storage);
      return 'secure';
    }
    // A clear the store could not carry out leaves the old key in it. Say so.
    if (!value && (!saved || saved.error)) {
      writeLocal(storage, CLEARED);
      return 'local';
    }
  }
  writeLocal(storage, value);
  return 'local';
}
