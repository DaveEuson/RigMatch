// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
import type { ModelRow } from '../types';
import { getFirstModelPicks } from './firstModel.ts';
import { isSpecialistModel } from './chooseLineup.ts';
import { USABLE_VRAM_MIN_GB, canJoinComparison, getFriendlyModelName, getHardwareFit, getModelCapabilities, isCompletionOnly, isImageGenerationModel } from './modelCatalog.ts';
import { nonChatKind } from './modelKind.ts';

/**
 * The one model "Just let me chat" uses.
 *
 * The show answers "which model is best on my PC". Someone who came to replace
 * a chat service did not ask that, so this answers a smaller question: which
 * model should I talk to, now. It prefers what is already on the PC, because a
 * model that is there starts in seconds and a download does not.
 */
export type JustChatChoice = {
  /** The row's name, which is what chat and the download queue take. */
  model: string;
  /** What to call it on screen. */
  name: string;
  sizeGb: number | null;
  installed: boolean;
};

const COMFORTABLE = new Set(['sweet-spot', 'good']);

function canChat(row: ModelRow): boolean {
  if (row.runtime === 'comfyui') return false;
  if (isImageGenerationModel(row)) return false;
  // A model that only embeds text, or only makes pictures, has no chat to offer.
  const capabilities = getModelCapabilities(row);
  if (capabilities && capabilities.includes('embedding') && !capabilities.includes('completion')) return false;
  // Nor does a decision model (kev, d3), which scores text, or a speech model.
  if (nonChatKind(row)) return false;
  // The show's own test for a model that can hold a conversation, and its
  // specialists: starcoder2 (no chat format) and gpt-oss-safeguard (answers
  // with a policy verdict) were offered as "a good all-round model".
  return canJoinComparison(row) && !isCompletionOnly(row) && !isSpecialistModel(row.displayName);
}

export function pickJustChatModel(
  rows: ModelRow[],
  vramGb: number,
  /** Ollama answers, so a download can start. With only LM Studio running, the offer sat at "Getting X ready… 2%". */
  { canDownload = true }: { canDownload?: boolean } = {},
): JustChatChoice | null {
  const choice = (row: ModelRow): JustChatChoice => ({
    model: row.displayName,
    name: getFriendlyModelName(row.displayName),
    sizeGb: row.sizeGb ?? null,
    installed: row.installed,
  });
  // On a PC whose graphics memory holds no model, everything runs on the
  // processor, and no fit there is comfortable: "Small pick" is the best
  // there is. Asked for comfort, the card never appeared on such a PC, even
  // with llama3.2:3b installed. A mixture that leans on system memory (its
  // fitOverride) is not a small pick: it loads for a long time.
  const onProcessor = vramGb < USABLE_VRAM_MIN_GB;
  const fits = (row: ModelRow) => {
    const fit = getHardwareFit(row, vramGb);
    return COMFORTABLE.has(fit.tone) || (onProcessor && fit.recommend && !row.fitOverride);
  };
  const picks = getFirstModelPicks('chat', vramGb).map((pick) => pick.id);
  const byName = new Map(rows.map((row) => [row.displayName, row]));

  // 1. A recommended chat model that is already here.
  for (const id of picks) {
    const row = byName.get(id);
    if (row?.installed && canChat(row)) return choice(row);
  }

  // 2. Any chat model already here that this PC holds comfortably. The largest
  //    is the usual quality order within one machine's headroom.
  const present = rows
    .filter((row) => row.installed && canChat(row) && fits(row))
    .sort((a, b) => (b.sizeGb ?? 0) - (a.sizeGb ?? 0));
  if (present.length > 0) return choice(present[0]);

  // 3. A recommended one to download: it has to be fetchable and known in size.
  if (!canDownload) return null;
  for (const id of picks) {
    const row = byName.get(id);
    if (row && !row.installed && canChat(row) && row.canDownload !== false && !row.cloudOnly
      && (row.sizeGb ?? 0) > 0 && fits(row)) {
      return choice(row);
    }
  }
  return null;
}
