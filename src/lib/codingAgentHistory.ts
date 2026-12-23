// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Each model's latest coding-agent check on this PC, kept in this computer's
 * storage under the app's namespace, so Clear Data removes them with
 * everything else. One per model: a newer check replaces an older one.
 */
import type { CodingResult } from './codingAgentCheck.ts';
import { writeLocalJson } from './safeStorage.ts';

export const CODING_KEY = 'rigmatch:coding-check:v1';
/** Models with a saved check; the oldest go first. */
export const CODING_LIMIT = 12;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumberOrNull = (value: unknown) => value === null || (typeof value === 'number' && Number.isFinite(value));

function isJob(value: unknown): boolean {
  return isRecord(value) && typeof value.id === 'string' && typeof value.score === 'number' && typeof value.verdict === 'string'
    && typeof value.description === 'string';
}

/** One saved entry, checked: a bad one is dropped, never the whole list. */
export function isCodingResult(value: unknown): value is CodingResult {
  return isRecord(value) && typeof value.id === 'string' && typeof value.completedAt === 'string' && typeof value.model === 'string'
    && (value.tools === 'ok' || value.tools === 'unsupported')
    && Array.isArray(value.jobs) && value.jobs.every(isJob)
    && (value.long === null || (isRecord(value.long) && typeof value.long.status === 'string' && typeof value.long.numCtx === 'number'))
    && isNumberOrNull(value.firstReplySeconds) && isNumberOrNull(value.writeTps) && isNumberOrNull(value.gpuShare) && isNumberOrNull(value.roomTokens)
    && isRecord(value.verdict) && typeof value.verdict.kind === 'string' && typeof value.verdict.headline === 'string'
    && Array.isArray(value.verdict.reasons) && value.verdict.reasons.every((reason) => typeof reason === 'string')
    && isRecord(value.stamp) && typeof value.stamp.appVersion === 'string';
}

const newestFirst = (a: CodingResult, b: CodingResult) => b.completedAt.localeCompare(a.completedAt);

export function parseCodingResults(raw: unknown): CodingResult[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.filter(isCodingResult).sort(newestFirst).filter((result) => !seen.has(result.model) && Boolean(seen.add(result.model)));
}

/** The list with a new check at the top, replacing the same model's older one, capped. */
export function addCodingResult(results: CodingResult[], result: CodingResult, limit = CODING_LIMIT): CodingResult[] {
  return [result, ...results.filter((entry) => entry.model !== result.model)].sort(newestFirst).slice(0, limit);
}

export function readCodingResults(): CodingResult[] {
  try {
    const text = window.localStorage.getItem(CODING_KEY);
    return text ? parseCodingResults(JSON.parse(text)) : [];
  } catch {
    return [];
  }
}

export function saveCodingResults(results: CodingResult[]): boolean {
  return writeLocalJson(CODING_KEY, results);
}
