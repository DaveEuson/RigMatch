// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * What every timed request to Ollama shares: the body the benchmark sends, the
 * check for an Ollama too old for it, and the number reader. Kept apart from
 * benchmarkScoring.cjs, which scores answers and pulls in the agent-tool and
 * drawing-round checks, so the speed test's runner (rigScoreRunner.cjs), and
 * with it the bundled command-line speed test, carries only these. The scorer
 * and the main process import them from benchmarkScoring.cjs as before.
 */

/** The benchmark's /api/generate body: one answer, thinking off, kept loaded for keepAlive. */
function buildBenchmarkGenerateBody({ model, prompt, keepAlive, options }) {
  return {
    model,
    prompt,
    stream: false,
    keep_alive: keepAlive,
    think: false,
    options,
  };
}

/**
 * Models Ollama cannot stop thinking. gpt-oss ignores think:false and spends
 * its answer allowance reasoning, so in a show every answer came back empty
 * and scored 0, beside a note that said thinking was off; as the judge, every
 * verdict was empty. src/lib/modelCatalog.ts keeps the same list for the judge
 * order (tests/gptOssThinking.test.mjs checks the two agree).
 */
const THINKS_REGARDLESS = /(?:^|\/)gpt-oss(?:-safeguard)?(?=[:-]|$)/i;
/** Tokens such a model is given to think, on top of the answer's own allowance. */
const THINKING_ALLOWANCE = 512;

function thinksRegardless(model) {
  return THINKS_REGARDLESS.test(String(model ?? ''));
}

/**
 * A show or judge request with thinking off, made workable for a model that
 * thinks regardless: asked to think briefly ("low", which gpt-oss takes), with
 * room for it on top of the answer's allowance. Any other body is returned as
 * it is. Not for the speed test, whose workload stays the same for every model.
 */
function withThinkingRoom(body) {
  if (body?.think !== false || !thinksRegardless(body.model)) return body;
  const answer = body.options?.num_predict;
  return { ...body, think: 'low', ...(answer ? { options: { ...body.options, num_predict: answer + THINKING_ALLOWANCE } } : {}) };
}

/**
 * An Ollama too old for the `think` switch refuses the whole request with an
 * error naming it. Callers ask again without it. Shared by the main process
 * and the command-line speed test (cli/), which both send think:false.
 */
function isUnsupportedThinkError(error) {
  const message = String(error?.message || error || 'Unknown error').toLowerCase();
  return message.includes('think')
    && (
      message.includes('unknown')
      || message.includes('unsupported')
      || message.includes('invalid')
      || message.includes('unrecognized')
    );
}

function normalizePositiveNumber(value) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) && numberValue > 0 ? numberValue : null;
}

module.exports = {
  THINKING_ALLOWANCE, buildBenchmarkGenerateBody, isUnsupportedThinkError, normalizePositiveNumber, thinksRegardless, withThinkingRoom,
};
