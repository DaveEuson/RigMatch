// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The Share dialog's list of what a shared Speed score result contains
 * (RigSubmission, rigScoreSubmit.ts), in words, with this result's values.
 *
 * The rows are made from the submission that will be sent, field by field, so
 * the dialog shows exactly what goes and can't fall behind it: FIELD_LABELS is
 * a full record of RigSubmission's keys, so a new field won't compile until it
 * has a label, and a key the list doesn't know still shows, under its own name.
 * Pure, so tests run it.
 */
import { formatLocale } from './formatLocale.ts';
import { RIG_TIERS } from './rigScore.ts';
import type { RigSubmission } from './rigScoreSubmit.ts';

const FIELD_LABELS: Record<keyof RigSubmission, string> = {
  gpu: 'Graphics card',
  vramGb: 'Graphics memory',
  driverVersion: 'Driver',
  tier: 'Tier',
  model: 'Model',
  quantization: 'Quantization',
  modelDigest: 'Model file',
  prefillTps: 'Reading speed',
  decodeTps: 'Writing speed',
  loadSeconds: 'Load time',
  gpuShare: 'On the graphics card',
  runs: 'Timed runs',
  numCtx: 'Context size',
  workloadVersion: 'Test version',
  ollamaVersion: 'Ollama',
  appVersion: 'RigMatch',
  id: 'Random id',
  v: 'Format',
};

/** The dialog's order: the card first, the bookkeeping last. */
export const SHARE_FIELD_ORDER = Object.keys(FIELD_LABELS) as (keyof RigSubmission)[];

export type ShareRow = { key: string; label: string; value: string; note?: string };

function rowFor(key: string, value: unknown): ShareRow {
  const label = (FIELD_LABELS as Record<string, string>)[key] ?? key;
  const number = (digits: number) => (typeof value === 'number'
    ? value.toLocaleString(formatLocale(), { maximumFractionDigits: digits })
    : String(value));
  switch (key) {
    case 'vramGb': return { key, label, value: typeof value === 'number' ? `${number(1)} GB` : 'Not known' };
    case 'driverVersion':
    case 'ollamaVersion': return { key, label, value: typeof value === 'string' ? value : 'Not known' };
    case 'tier': return { key, label, value: RIG_TIERS.find((tier) => tier.id === value)?.label ?? String(value) };
    case 'modelDigest': {
      const text = String(value);
      return { key, label, value: `${text.slice(0, 19)}…`, note: 'Names the downloaded file. Everyone who downloads it has the same one.' };
    }
    case 'prefillTps':
    case 'decodeTps': return { key, label, value: `${number(1)} tokens a second` };
    case 'loadSeconds': return { key, label, value: `${number(1)} s` };
    case 'gpuShare': return { key, label, value: typeof value === 'number' ? `${Math.round(Math.min(value, 1) * 100)}%` : String(value) };
    case 'numCtx': return { key, label, value: `${number(0)} tokens` };
    case 'id': return { key, label, value: String(value), note: 'Made just now, so a result sent twice counts once. It links to nothing else.' };
    default: return { key, label, value: typeof value === 'number' ? number(2) : String(value) };
  }
}

/** Every field of the submission, in the dialog's order, then any it doesn't know. */
export function shareRows(submission: RigSubmission): ShareRow[] {
  const record = submission as unknown as Record<string, unknown>;
  const known = SHARE_FIELD_ORDER.filter((key) => key in record);
  const unknown = Object.keys(record).filter((key) => !(SHARE_FIELD_ORDER as string[]).includes(key));
  return [...known, ...unknown].map((key) => rowFor(key, record[key]));
}
