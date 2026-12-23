// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Whether an installed model writes with draft decoding, from what Ollama's
 * /api/show says about it.
 *
 * Draft decoding (speculative decoding) has a small, fast model guess the next
 * few words and the real model check them all at once, keeping those it would
 * have written itself. The answer is the same; it comes faster, more so where
 * the next words are easy to guess (code) than where they are not (chat). So a
 * speed measured with drafting on is not the model's speed alone, and RigMatch
 * says so beside it.
 *
 * How Ollama decides, read from its source (server/routes.go,
 * llm/llama_server.go, December 2026):
 *  - A model shipped with a separate draft model (a draft layer in its
 *    manifest, which /api/show's Modelfile text prints as a DRAFT line)
 *    drafts by default, four words ahead.
 *  - A model with a draft built into its own weights (MTP) drafts only when
 *    draft_num_predict is set, by its Modelfile or by the request.
 *  - draft_num_predict 0 turns drafting off. It is set when the model loads,
 *    so changing it loads the model again.
 * Ollama's replies say nothing about drafting, so whether it helped is found
 * by timing the same answers with it on and off (draftCheckRunner.cjs).
 */

/** The draft_num_predict a model's Modelfile sets, or null when it sets none. */
function draftSetting(parameters) {
  const match = String(parameters ?? '').match(/^\s*draft_num_predict\s+(-?\d+)\s*$/m);
  return match ? Number(match[1]) : null;
}

/** Qwen 3.5 builds whose draft layers show only in the full tensor list (Ollama's hasLegacyQwenMTPDraft). */
const LEGACY_MTP_ARCHITECTURES = new Set(['qwen35', 'qwen35moe']);

/**
 * How this model drafts as Ollama runs it by default:
 *  - 'separate': a draft model ships with it, and drafting is on.
 *  - 'built-in': its own weights draft, and its Modelfile switches that on.
 *  - 'off': it can draft, but does not unless asked to, so the check can
 *    compare the two.
 *  - undefined: nothing says it can draft.
 * A built-in draft left off is found by the layers its weights declare
 * (model_info's nextn_predict_layers, the sign Ollama itself reads). Older
 * Qwen 3.5 builds show theirs only in the tensor list, which /api/show leaves
 * out, so those architectures count as able to: timing settles it.
 */
function draftingFromShow(shown) {
  const modelfile = typeof shown?.modelfile === 'string' ? shown.modelfile : '';
  const setting = draftSetting(shown?.parameters);
  const info = shown?.model_info && typeof shown.model_info === 'object' ? shown.model_info : {};
  const separate = /^DRAFT\s+\S/m.test(modelfile);
  const ownLayers = Object.entries(info).some(([key, value]) => key.endsWith('.nextn_predict_layers') && Number(value) > 0)
    || LEGACY_MTP_ARCHITECTURES.has(info['general.architecture']);
  if (separate) return setting !== null && setting <= 0 ? 'off' : 'separate';
  if (setting !== null && setting > 0) return 'built-in';
  return ownLayers ? 'off' : undefined;
}

module.exports = { draftSetting, draftingFromShow };
