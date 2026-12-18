// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
// LLM-as-judge for App Builder results.
//
// Structure checks ("has a canvas, has key handlers") and the syntax check can't
// tell a working app from one that parses fine but crashes on the first tick —
// qwen2.5 built a valid-but-wrong Tetris (a flat array treated as a 2D grid,
// `.map()` on a number) that scored 100/S for a blank screen. Catching that is a
// reasoning task: read the code, trace it, decide if it actually works. This module
// asks a judge model to do exactly that.
//
// The network call is injected as `generate`, so the prompt builder and the (fiddly)
// verdict parser are pure and unit-testable. On any failure the caller falls back to
// the structural score, so judging is strictly additive.

export type AppJudgeVerdict = { score: number; reason: string };

// Builds the grading prompt. Names the specific failure modes to look for so a
// modest local judge has the best chance of catching real runtime/logic bugs.
export function buildAppJudgePrompt(code: string, taskDescription?: string): string {
  const task = (taskDescription ?? '').trim();
  return [
    'You are a strict code reviewer grading a single-file HTML app an AI was asked to build. Grade ONLY whether the app actually works — do not rewrite it.',
    '',
    task ? `THE APP WAS SUPPOSED TO BE: ${task}` : 'Judge whether it is a complete, working app of the kind its own title/markup implies.',
    '',
    'THE CODE:',
    '```html',
    code.trim(),
    '```',
    '',
    'Trace the code and decide if it RUNS and DOES what was asked. Watch specifically for:',
    '- Runtime crashes: undefined variables, calling a method on the wrong type (e.g. `.map()` on a number), wrong data shapes (a flat array used as a 2D grid), off-by-one or logic bugs that break it.',
    '- A blank/non-functional result: structurally plausible code that draws nothing or does nothing when run.',
    '- Stubs or placeholders (`/* ... */`, TODO) left in place of real logic.',
    '',
    'Scoring guide:',
    '- 0-25: does not run, crashes, or shows a blank/broken screen.',
    '- 30-55: runs but is largely non-functional or missing core features.',
    '- 60-80: mostly works, with noticeable bugs or missing pieces.',
    '- 85-100: complete and genuinely working.',
    '',
    'Respond with ONLY a compact JSON object and nothing else:',
    '{"score": <integer 0-100>, "reason": "<one sentence naming the biggest problem, or confirming it works>"}',
  ].join('\n');
}

// Each balanced {...} in the text, the last one first. JSON strings are
// respected, so a brace inside a reason does not end the object early.
const MAX_OBJECTS = 64;
function jsonObjectsFromEnd(text: string): string[] {
  const objects: string[] = [];
  for (let start = text.lastIndexOf('{'); start !== -1 && objects.length < MAX_OBJECTS; start = start > 0 ? text.lastIndexOf('{', start - 1) : -1) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (ch === '\\') i += 1;
        else if (ch === '"') inString = false;
      } else if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { objects.push(text.slice(start, i + 1)); break; }
      }
    }
  }
  return objects;
}

function lastMatch(text: string, pattern: RegExp): RegExpExecArray | null {
  let last: RegExpExecArray | null = null;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) last = match;
  return last;
}

// Extracts a 0-100 score (and optional reason) from the judge's raw output.
// Tolerant of code fences, prose around the JSON, "score: 85", "85/100", "85%",
// and a cut-off JSON answer; returns null when nothing usable is found.
//
// Judges often quote the app's code before their verdict, and games nearly
// always have `let score = 0`. Reading the first "score" in the text gave a
// working app 0 and an F, in the App Builder, the Code job and Auto-improve
// (bug scan 2026-12-15, finding 19). So the verdict is the LAST JSON object
// with a score; without one, the last quoted "score" key; then a line that is
// only a "Score: N" label. JavaScript's `score = 0` and `score: 0,` never count.
export function parseAppJudgeVerdict(text: string | null | undefined): AppJudgeVerdict | null {
  if (text == null) return null;
  let raw = String(text).trim();
  if (!raw) return null;
  raw = raw.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();

  const inRange = (n: number) => (Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null);
  let score: number | null = null;
  let reason = '';

  for (const candidate of jsonObjectsFromEnd(raw)) {
    let parsed: unknown;
    try { parsed = JSON.parse(candidate); } catch { continue; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
    const verdict = parsed as { score?: unknown; reason?: unknown };
    if (verdict.score == null) continue;
    // A score key out of range is the verdict, and it is unusable: no other
    // number in the text stands in for it.
    score = inRange(Number(verdict.score));
    if (typeof verdict.reason === 'string') reason = verdict.reason.slice(0, 200);
    return score == null ? null : { score, reason };
  }
  // A quoted key: a JSON answer cut off before its closing brace.
  // \d+ (not \d{1,3}) so an out-of-range "1000" is captured whole and rejected
  // by inRange rather than truncated to a valid-looking "100".
  const quotedKey = lastMatch(raw, /["']score["']\s*:\s*["']?(\d+)/gi);
  if (quotedKey) {
    score = inRange(Number(quotedKey[1]));
    const quotedReason = /["']reason["']\s*:\s*"((?:[^"\\]|\\.)*)/i.exec(raw.slice(quotedKey.index));
    if (quotedReason) reason = quotedReason[1].replace(/\\(.)/g, '$1').slice(0, 200);
    return score == null ? null : { score, reason };
  }
  // "Score: 40" or "**Score:** 85/100" on a line of its own making. Not
  // "score = 0" (no colon) and not "score: 0," (an object literal).
  const label = lastMatch(raw, /^[ \t>*_#-]*score[ \t*_]*:[ \t*_]*(\d+)(?![\d,;])/gim);
  if (label) score = inRange(Number(label[1]));
  if (score == null) {
    const ratio = raw.match(/\b(\d+)\s*(?:\/\s*100|%)/);
    if (ratio) score = inRange(Number(ratio[1]));
  }
  // No bare-integer fallback: grabbing the first number in prose (e.g. "has 2
  // bugs") would grade a stray count as the score. If nothing score-shaped is
  // found, return null so the caller falls back rather than trusting a guess.

  return score == null ? null : { score, reason };
}

// Runs the judge over one app. `generate(judgePrompt)` must resolve to the judge
// model's raw text. Returns a verdict, or null on any failure (caller falls back).
export async function judgeAppBuilder(options: {
  code: string;
  taskDescription?: string;
  generate: (judgePrompt: string) => Promise<string>;
}): Promise<AppJudgeVerdict | null> {
  const { code, taskDescription, generate } = options;
  if (!code || typeof generate !== 'function') return null;
  let output: string;
  try {
    output = await generate(buildAppJudgePrompt(code, taskDescription));
  } catch {
    return null;
  }
  return parseAppJudgeVerdict(output);
}
