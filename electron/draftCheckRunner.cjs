// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The draft decoding check's runner: how much faster one model writes with
 * draft decoding on than off, on this computer, for code and for chat.
 *
 * Ollama's replies say nothing about drafting (draftDecoding.cjs), so the only
 * honest figure is the same answer timed both ways. Two prompts, because a
 * draft guesses code far better than conversation, and one figure for both
 * would mislead either way. Temperature 0 and a fixed seed, so with drafting
 * on and off the model writes the same words, and only the speed differs; the
 * texts are handed back so the renderer can say whether they matched.
 *
 * Drafting is set when a model loads, so each way is its own load: on as the
 * model normally runs (its own setting, or four words ahead for a built-in
 * draft that is off by default), then off with draft_num_predict 0.
 *
 * As with the other checks, anything else loaded means it does not start, it
 * never pulls a model, and it unloads only one it loaded itself.
 *
 * Pure apart from the calls it is handed, so tests drive it with a fake Ollama.
 */
const { draftingFromShow } = require('./draftDecoding.cjs');
const { isUnsupportedThinkError: thinkRefused, normalizePositiveNumber } = require('./ollamaRequest.cjs');
const { assertValidModelName } = require('./security.cjs');
const { RIG_KEEP_ALIVE, isOutOfMemory, listedNames, loadedOnceOursLeave, sameModel, stillLeaving, weightsDigest } = require('./rigScoreRunner.cjs');

/** Ollama's own default: four words guessed ahead. */
const DRAFT_AHEAD = 4;
const DRAFT_OPTIONS = Object.freeze({ temperature: 0, seed: 7, num_ctx: 4096, num_predict: 256 });
const DRAFT_PROMPTS = Object.freeze([
  {
    id: 'code',
    text: 'Write a Python function that takes a list of dictionaries with "name" and "age" keys and returns the names of everyone aged 18 or over, sorted alphabetically. Include type hints and a docstring. Reply with only the code.',
  },
  {
    id: 'chat',
    text: 'A friend just told me their job interview went badly and they feel low. Write a short, warm message I could send back.',
  },
]);
const LOAD_TIMEOUT_MS = 10 * 60 * 1000;
const ANSWER_TIMEOUT_MS = 3 * 60 * 1000;

function normalizeDraftRequest(request = {}) {
  return { model: assertValidModelName(request.model) };
}

/**
 * Run the check. Resolves with a status rather than throwing for every
 * outcome a person can meet, as the other checks do.
 *
 * deps: as runCodingCheck's (codingAgentRunner.cjs), without makeNonce.
 */
async function runDraftCheck({
  request,
  baseUrl,
  fetchJson,
  readMachine,
  unloadModel,
  beforeRun = async () => {},
  releaseWaitMs,
  isUnsupportedThinkError = thinkRefused,
  signal,
  onProgress = () => {},
}) {
  const plan = normalizeDraftRequest(request);
  if (signal?.aborted) return { status: 'stopped' };
  onProgress({ phase: 'checking' });
  let loading = false;
  try {
    const machine = await readMachine();
    const tags = await fetchJson(`${baseUrl}/api/tags`, { signal }, 4000);
    if (!listedNames(tags).some((name) => sameModel(name, plan.model))) return { status: 'not-installed' };
    const [version, show] = await Promise.all([
      fetchJson(`${baseUrl}/api/version`, { signal }, 3000).catch(() => null),
      fetchJson(`${baseUrl}/api/show`, { method: 'POST', body: JSON.stringify({ model: plan.model }), signal }, 8000).catch(() => null),
    ]);
    const drafting = draftingFromShow(show);
    if (!drafting) return { status: 'no-draft' };

    await beforeRun();
    if (signal?.aborted) return { status: 'stopped' };
    const { others, ours } = await loadedOnceOursLeave({ fetchJson, baseUrl, signal, waitMs: releaseWaitMs });
    if (others.length) return { status: 'busy', loadedModels: others };
    if (ours.length) return { status: 'failed', error: stillLeaving(ours) };

    let thinkSwitch = true;
    const answer = async (prompt, options, timeoutMs) => {
      const body = { model: plan.model, messages: [{ role: 'user', content: prompt }], stream: false, think: false, keep_alive: RIG_KEEP_ALIVE, options };
      if (!thinkSwitch) delete body.think;
      const send = () => fetchJson(`${baseUrl}/api/chat`, { method: 'POST', body: JSON.stringify(body), signal }, timeoutMs);
      loading = true;
      try {
        return await send();
      } catch (error) {
        if (!thinkSwitch || signal?.aborted || !isUnsupportedThinkError(error)) throw error;
        thinkSwitch = false;
        delete body.think;
        return send();
      }
    };

    // On as the model normally runs; a built-in draft that is off by default is switched on.
    const ways = [
      { id: 'on', options: drafting !== 'off' ? DRAFT_OPTIONS : { ...DRAFT_OPTIONS, draft_num_predict: DRAFT_AHEAD } },
      { id: 'off', options: { ...DRAFT_OPTIONS, draft_num_predict: 0 } },
    ];
    const runs = {};
    for (const way of ways) {
      runs[way.id] = [];
      for (const [index, prompt] of DRAFT_PROMPTS.entries()) {
        if (signal?.aborted) return { status: 'stopped' };
        onProgress({ phase: 'answer', drafting: way.id, prompt: prompt.id, index: runs.on.length + (runs.off?.length ?? 0) + 1, of: ways.length * DRAFT_PROMPTS.length });
        const reply = await answer(prompt.text, way.options, index === 0 ? LOAD_TIMEOUT_MS : ANSWER_TIMEOUT_MS);
        const tokens = normalizePositiveNumber(reply?.eval_count) ?? 0;
        const seconds = (normalizePositiveNumber(reply?.eval_duration) ?? 0) / 1e9;
        runs[way.id].push({
          id: prompt.id,
          tokens,
          tps: tokens && seconds ? tokens / seconds : null,
          text: typeof reply?.message?.content === 'string' ? reply.message.content : '',
        });
      }
      // Another program's model loaded meanwhile shares the card, and the timing with it.
      const listing = await fetchJson(`${baseUrl}/api/ps`, { signal }, 3000).catch(() => null);
      const beside = listedNames(listing).filter((name) => !sameModel(name, plan.model));
      if (beside.length) return { status: 'shared', loadedModels: beside };
    }

    return {
      status: 'done',
      drafting,
      runs,
      ollamaVersion: typeof version?.version === 'string' ? version.version : undefined,
      modelDigest: weightsDigest(show),
      quantization: typeof show?.details?.quantization_level === 'string' ? show.details.quantization_level : undefined,
      machine,
    };
  } catch (error) {
    if (signal?.aborted) return { status: 'stopped' };
    if (loading && isOutOfMemory(error)) return { status: 'too-big', error: String(error?.message ?? error) };
    return { status: 'failed', error: String(error?.message ?? error) };
  } finally {
    if (loading) {
      onProgress({ phase: 'unloading' });
      try { await unloadModel(baseUrl, plan.model); } catch { /* best effort: keep_alive frees it soon anyway */ }
    }
  }
}

module.exports = { DRAFT_AHEAD, DRAFT_OPTIONS, DRAFT_PROMPTS, normalizeDraftRequest, runDraftCheck };
