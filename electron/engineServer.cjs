// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.

/**
 * Basalt, Strata and llama.cpp each serve the OpenAI API on this computer.
 * RigMatch attaches to one that is already running: it starts, installs and
 * downloads nothing. Their models travel the app as provider 'lm-studio',
 * the OpenAI-style route that already exists, with `engine` and
 * `providerLabel` saying which program answered.
 */

// Strata, llama.cpp and Basalt all default to 8080. Never Ollama's 11434 or
// LM Studio's 1234: those have their own checks.
const ENGINE_PORTS = [8080];

const PLAIN_ENGINE = { id: 'openai-server', label: 'Local AI server' };

/**
 * Which program is behind an OpenAI-style address, from its model list and
 * its /health answer. Null when there is no model list: nothing to test.
 */
function identifyEngine({ models, health }) {
  const list = models && Array.isArray(models.data) ? models.data : null;
  if (!list) return null;
  const owners = list.map((model) => String(model?.owned_by || '').toLowerCase());
  if (owners.includes('strata')) return { id: 'strata', label: 'Strata' };
  if (owners.some((owner) => owner === 'llamacpp' || owner === 'llama.cpp')) return { id: 'llama.cpp', label: 'llama.cpp' };
  // Basalt names itself as the owner of its models, and its /health says
  // whether the model is loaded (Basalt-RTX40 v0.3.20); the others say only "ok".
  if (owners.includes('basalt') || (health && typeof health.loaded === 'boolean')) return { id: 'basalt', label: 'Basalt' };
  return { ...PLAIN_ENGINE };
}

function engineModels(models, engine, baseUrl) {
  const list = models && Array.isArray(models.data) ? models.data : [];
  return list
    .map((model) => {
      const id = String(model?.id || model?.model || model?.name || '').trim();
      if (!id) return null;
      return {
        name: id,
        model: id,
        // These servers do not say how big the loaded file is.
        sizeGb: 0,
        modifiedAt: typeof model.created === 'number' ? new Date(model.created * 1000).toISOString() : undefined,
        parameterSize: 'Local',
        provider: 'lm-studio',
        engine: engine.id,
        providerLabel: engine.label,
        baseUrl,
      };
    })
    .filter(Boolean);
}

/**
 * One question, not streamed. Thinking is turned off in each spelling these
 * servers read: Basalt takes enable_thinking with reasoning_effort, Strata
 * and llama.cpp take the chat template's own switch. A server ignores the
 * ones it does not know.
 */
function engineChatBody({ model, prompt, maxOutputTokens, reasoningOff, temperature = 0 }) {
  return {
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature,
    max_tokens: maxOutputTokens,
    stream: false,
    ...(reasoningOff
      ? { enable_thinking: false, reasoning_effort: 'none', chat_template_kwargs: { enable_thinking: false } }
      : {}),
  };
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

/**
 * An answer and how fast it was written. Strata and llama.cpp report their
 * own writing time (timings.predicted_ms), which leaves out reading the
 * prompt; Basalt reports none over the API, so its answer is timed by the
 * clock and `speedSource` says which was used. `draftAccepted` is the share
 * of drafted tokens the model kept: draft decoding makes short and code-heavy
 * answers much faster than plain writing, and this is how a reader can tell.
 */
function readEngineChat(response, elapsedMs) {
  const choice = response?.choices?.[0];
  const content = choice?.message?.content;
  const responseText = typeof content === 'string' ? content : '';
  const timings = response?.timings || {};
  const evalCount = positive(response?.usage?.completion_tokens) || positive(timings.predicted_n);
  const serverMs = positive(timings.predicted_ms);
  const drafted = positive(timings.draft_n);
  return {
    responseText,
    evalCount,
    evalDurationSeconds: (serverMs || Math.max(1, elapsedMs)) / 1000,
    speedSource: serverMs ? 'server' : 'clock',
    draftAccepted: drafted ? positive(timings.draft_n_accepted) / drafted : null,
    doneReason: choice?.finish_reason || 'stop',
    promptEvalDurationMs: positive(timings.prompt_ms) || null,
    loadDurationMs: null,
  };
}

/**
 * The engines answering on this computer right now. `fetchJson(url, options,
 * timeoutMs)` is the caller's own: main.cjs passes the one that refuses
 * anything but localhost. A closed port is the usual case and is not an error.
 */
async function probeEngineServers(fetchJson, ports = ENGINE_PORTS) {
  const found = await Promise.all(ports.map(async (port) => {
    const origin = `http://127.0.0.1:${port}`;
    const startedAt = Date.now();
    const models = await fetchJson(`${origin}/v1/models`, {}, 1500).catch(() => null);
    if (!models) return null;
    const health = await fetchJson(`${origin}/health`, {}, 1500).catch(() => null);
    const engine = identifyEngine({ models, health });
    if (!engine) return null;
    const baseUrl = `${origin}/v1`;
    return { ready: true, baseUrl, engine, pingMs: Date.now() - startedAt, models: engineModels(models, engine, baseUrl), error: null };
  }));
  return found.filter(Boolean);
}

/** One question to an engine's OpenAI route, timed. */
async function askEngine(fetchJson, { baseUrl, model, prompt, maxOutputTokens, reasoningOff, signal, timeoutMs }) {
  const startedAt = Date.now();
  const response = await fetchJson(
    `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`,
    { method: 'POST', signal, body: JSON.stringify(engineChatBody({ model, prompt, maxOutputTokens, reasoningOff })) },
    timeoutMs,
  );
  const elapsedMs = Math.max(1, Date.now() - startedAt);
  return { ...readEngineChat(response, elapsedMs), totalDurationMs: elapsedMs, thinkingDisabled: Boolean(reasoningOff) };
}

/**
 * What a finished run on an engine adds to its result: which engine, whether
 * its speed is the server's own figure or the clock's (one clock-timed answer
 * makes it the clock's), and the average share of drafted tokens kept.
 * Nothing for a run on Ollama or LM Studio.
 */
function engineRunSummary(engine, runs) {
  if (!engine) return {};
  const timed = runs.filter((run) => run.speedSource);
  const shares = runs.map((run) => run.draftAccepted).filter((share) => typeof share === 'number');
  return {
    engine: engine.id,
    engineLabel: engine.label,
    speedSource: timed.length > 0 && timed.every((run) => run.speedSource === 'server') ? 'server' : 'clock',
    ...(shares.length ? { draftAccepted: Math.round((shares.reduce((sum, share) => sum + share, 0) / shares.length) * 100) / 100 } : {}),
  };
}

/**
 * The ports to look at: 8080, then up to four the person typed on My PC.
 * Always this computer. Ollama's and LM Studio's ports are left to their own
 * checks, so one server is never listed twice under two names.
 */
function enginePorts(extra) {
  const ports = [...ENGINE_PORTS];
  for (const value of Array.isArray(extra) ? extra : []) {
    const port = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (port === 11434 || port === 1234 || ports.includes(port)) continue;
    if (ports.length >= ENGINE_PORTS.length + 4) break;
    ports.push(port);
  }
  return ports;
}

module.exports = { enginePorts, engineRunSummary, ENGINE_PORTS, identifyEngine, engineModels, engineChatBody, readEngineChat, probeEngineServers, askEngine };
