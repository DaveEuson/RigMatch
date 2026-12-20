// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import { useSyncExternalStore } from 'react';
import { readHuggingFaceToken, subscribeHuggingFaceToken } from '../lib/huggingFaceToken';

/** The saved Hugging Face token, '' for none. Re-renders once it is read from the encrypted store. */
export function useHuggingFaceToken(): string {
  return useSyncExternalStore(subscribeHuggingFaceToken, readHuggingFaceToken);
}
