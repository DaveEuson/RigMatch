// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
'use strict';
/**
 * Sends one Speed score result to the scoreboard (scoreboard/), when the person
 * presses Share and agrees in the dialog.
 *
 * The renderer builds the result (submissionFor, src/lib/rigScoreSubmit.ts) and
 * this sends it from the main process. The renderer's content policy allows
 * only local addresses, and the address is fixed here, so a page can't make
 * RigMatch post anywhere else. The scoreboard checks every field again; this
 * only turns away what is plainly not a result.
 */

/**
 * The scoreboard Worker's address (scoreboard/README.md, step 5). Copies of
 * the app already out there keep using it, so it can't be renamed. Empty hides
 * Share.
 * site/scoreboard.html reads the same address; tests/scoreboardShare.test.mjs
 * checks that the two match.
 */
const SCOREBOARD_URL = 'https://rigmatch-scoreboard.rigmatch.workers.dev';

/** The public board, where "See the board" goes. */
const BOARD_PAGE_URL = 'https://daveeuson.github.io/RigMatch/scoreboard.html';

/** The scoreboard's own cap (MAX_BODY_BYTES in scoreboard/scoreboard.ts). */
const MAX_SUBMISSION_BYTES = 4096;
const SEND_TIMEOUT_MS = 15_000;
/** The scoreboard's answers are a line of JSON; anything longer is not read. */
const MAX_REPLY_CHARS = 2048;

/**
 * Where results go. RIGMATCH_SCOREBOARD_URL points a test at a scoreboard on
 * this computer; it is taken only as a local address, so the variable can't
 * send results to another server.
 */
function scoreboardOrigin(env = process.env) {
  const override = env.RIGMATCH_SCOREBOARD_URL;
  if (override) {
    try {
      const url = new URL(override);
      if (url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')) return url.origin;
    } catch { /* not an address */ }
    return null;
  }
  if (!SCOREBOARD_URL) return null;
  try {
    const url = new URL(SCOREBOARD_URL);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

function scoreboardInfo(env = process.env) {
  return { available: scoreboardOrigin(env) !== null, boardUrl: BOARD_PAGE_URL };
}

/** The scoreboard's own reason, as one short line of plain text. */
function replyError(text) {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed.error === 'string') {
      const line = parsed.error.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
      return line ? line.slice(0, 200) : null;
    }
  } catch { /* not JSON */ }
  return null;
}

/**
 * Sends a result. Answers { ok: true, duplicate } or { ok: false, error } with
 * the reason in words; it never throws.
 */
async function shareRigResult(submission, { env = process.env, fetchImpl = fetch, timeoutMs = SEND_TIMEOUT_MS } = {}) {
  const origin = scoreboardOrigin(env);
  if (!origin) return { ok: false, error: 'Sharing isn\'t set up in this copy of RigMatch.' };
  if (!submission || typeof submission !== 'object' || Array.isArray(submission)) {
    return { ok: false, error: 'That isn\'t a Speed score result.' };
  }
  let body;
  try { body = JSON.stringify(submission); } catch { body = null; }
  if (typeof body !== 'string') return { ok: false, error: 'That isn\'t a Speed score result.' };
  if (Buffer.byteLength(body, 'utf8') > MAX_SUBMISSION_BYTES) return { ok: false, error: 'That is larger than a Speed score result.' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${origin}/v1/results`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: controller.signal,
      // The scoreboard never redirects; following one would send the result somewhere else.
      redirect: 'error',
    });
    const text = (await response.text().catch(() => '')).slice(0, MAX_REPLY_CHARS);
    if (response.status === 201) return { ok: true, duplicate: false };
    if (response.status === 200) return { ok: true, duplicate: true };
    const reason = replyError(text);
    if (response.status === 429) return { ok: false, error: reason ?? 'The scoreboard has had a lot of results from your connection today. Try again tomorrow.' };
    if (response.status === 400 && reason) return { ok: false, error: `The scoreboard turned it down: ${reason}` };
    return { ok: false, error: `The scoreboard didn't take it (error ${response.status}). Try again later.` };
  } catch {
    return {
      ok: false,
      error: controller.signal.aborted
        ? `The scoreboard didn't answer within ${Math.round(timeoutMs / 1000)} seconds. Try again later.`
        : 'RigMatch couldn\'t reach the scoreboard. Check the internet connection and try again.',
    };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  SCOREBOARD_URL,
  BOARD_PAGE_URL,
  MAX_SUBMISSION_BYTES,
  scoreboardOrigin,
  scoreboardInfo,
  shareRigResult,
};
