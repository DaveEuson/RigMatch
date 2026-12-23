// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
'use strict';

/**
 * The KV cache the local Ollama keeps a chat in. Ollama's FAQ: f16 is the
 * default; q8_0 "uses approximately 1/2 the memory of f16" with "no
 * noticeable impact on the model's quality" as a rule; q4_0 about a quarter,
 * with a small to medium loss. A chat's memory grows with every word, so on
 * a full card this setting decides how long a chat fits.
 *
 * Ollama has no API for its settings, so this reads what it wrote down: the
 * cache the newest model loaded with, else the "server config" line it logs
 * on start. Linux keeps no log file (the journal has it), so there it reads
 * the systemd service's environment. Read-only: nothing here changes Ollama.
 */

const path = require('node:path');
const fs = require('node:fs/promises');

const KV_CACHE_TYPES = ['f16', 'q8_0', 'q4_0'];
/** The settings line is near the top of the log, the loads at the end. */
const LOG_HEAD_BYTES = 64 * 1024;
const LOG_TAIL_BYTES = 1024 * 1024;

/** Where Ollama's app writes its server log; Linux has none. */
function ollamaServerLog({ platform, env = {}, homedir = '' }) {
  if (platform === 'win32') return env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Ollama', 'server.log') : null;
  if (platform === 'darwin') return homedir ? path.posix.join(homedir, '.ollama', 'logs', 'server.log') : null;
  return null;
}

function knownType(value) {
  const type = String(value ?? '').trim().toLowerCase();
  return KV_CACHE_TYPES.includes(type) ? type : null;
}

/**
 * From a server log's text: the cache type the newest model loaded with
 * since the server last started, else the setting the server started with.
 * The load line wins because it is what ran: Ollama falls back to f16 for a
 * model that cannot use a smaller cache. Null when the log has neither.
 */
function kvCacheFromLog(text) {
  const start = String(text ?? '').lastIndexOf('msg="server config"');
  if (start < 0) return null;
  const since = text.slice(start);
  // llama.cpp: "K (f16):  128.00 MiB, V (f16):  128.00 MiB". Ollama's own
  // engine logs no such line, so for its models the setting is the answer.
  const loads = [...since.matchAll(/\bK \(([a-z0-9_]+)\):\s*[\d.]+ MiB, V \(/g)];
  const loaded = loads.length > 0 ? knownType(loads[loads.length - 1][1]) : null;
  if (loaded) return { type: loaded, source: 'loaded' };
  const setting = /OLLAMA_KV_CACHE_TYPE:([^\s\]]*)/.exec(since);
  if (!setting) return null;
  // Empty, or a type Ollama does not know: it runs with f16.
  return { type: knownType(setting[1]) ?? 'f16', source: 'settings' };
}

/** The first and last part of a log, which is all kvCacheFromLog needs. */
async function readLogEnds(file) {
  const handle = await fs.open(file, 'r');
  try {
    const { size } = await handle.stat();
    if (size <= LOG_HEAD_BYTES + LOG_TAIL_BYTES) return (await handle.readFile()).toString('utf8');
    const head = Buffer.alloc(LOG_HEAD_BYTES);
    const tail = Buffer.alloc(LOG_TAIL_BYTES);
    await handle.read(head, 0, LOG_HEAD_BYTES, 0);
    await handle.read(tail, 0, LOG_TAIL_BYTES, size - LOG_TAIL_BYTES);
    return `${head.toString('utf8')}\n${tail.toString('utf8')}`;
  } finally {
    await handle.close();
  }
}

/**
 * The local Ollama's KV cache: { type: 'f16' | 'q8_0' | 'q4_0', source }.
 * source is 'loaded' or 'settings' (its log), 'service' (the Linux service),
 * 'environment' (RigMatch's own, which Ollama shares when started from the
 * same session) or 'default' when nothing says: then it is f16, Ollama's own
 * default.
 *
 * @param {{ platform?: string, env?: Record<string, string | undefined>, homedir?: string,
 *   readText?: (file: string) => Promise<string>,
 *   run?: (command: string, args: string[]) => Promise<{ output: string, error: string | null }> }} [options]
 */
async function readOllamaKvCache({ platform = process.platform, env = process.env, homedir = '', readText = readLogEnds, run } = {}) {
  const log = ollamaServerLog({ platform, env, homedir });
  if (log) {
    try {
      const found = kvCacheFromLog(await readText(log));
      if (found) return found;
    } catch {
      // No log yet: Ollama has never run, or runs from somewhere else.
    }
  }
  if (platform === 'linux' && run) {
    const { output, error } = await run('systemctl', ['show', 'ollama.service', '--property=Environment', '--value']);
    if (!error && output.trim()) {
      const setting = /(?:^|[\s"'])OLLAMA_KV_CACHE_TYPE=([^\s"']*)/.exec(output);
      return { type: knownType(setting?.[1]) ?? 'f16', source: 'service' };
    }
  }
  const fromEnv = knownType(env.OLLAMA_KV_CACHE_TYPE);
  return fromEnv ? { type: fromEnv, source: 'environment' } : { type: 'f16', source: 'default' };
}

module.exports = { KV_CACHE_TYPES, kvCacheFromLog, ollamaServerLog, readOllamaKvCache };
