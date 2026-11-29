// RigMatch — Copyright (c) 2026 Dave Euson. All Rights Reserved. See LICENSE.
/**
 * What snapshot-ollama-capabilities.mjs writes, decided apart from the network
 * so a test can reach it.
 *
 * The file is the app's offline answer for every family the live scan does not
 * open, so a bad run must not shrink it. The script used to start a full run
 * from an empty list, write only the families that answered, and exit 1 after
 * the file was already written: one family answering 500 shrank 273 families
 * to a handful and renewed the date.
 */

/** Every real family page has a description; a page that parsed to neither it nor a size is not one (an error page that answered 200, or markup that changed). */
export function isEmptyRecord(record) {
  return !record?.description && !Object.keys(record?.sizes ?? {}).length;
}

/** A full run that finds fewer than this share of the families already on file read the listing wrong. */
export const MIN_LISTED_SHARE = 0.8;

export function listingLooksWrong(onFile, listed) {
  return onFile > 0 && listed < onFile * MIN_LISTED_SHARE;
}

/**
 * previous: the file as parsed, or null. fresh: family -> record, for the
 * families that were read this run. failed: the families that were not.
 * listed: every family seen on ollama.com this run, or null when the run read
 * only the families it was given.
 *
 * A family that was not read keeps its old record. The date moves, and a
 * family that has left ollama.com is dropped, only on a full run in which
 * every family answered.
 */
export function mergeSnapshot({ previous, fresh, failed, listed, now }) {
  const families = { ...(previous?.families ?? {}) };
  Object.assign(families, fresh);
  const clean = listed != null && failed.length === 0;
  if (clean) {
    for (const family of Object.keys(families)) if (!listed.has(family)) delete families[family];
  }
  return {
    generatedAt: clean || !previous?.generatedAt ? now : previous.generatedAt,
    families: Object.fromEntries(Object.entries(families).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  };
}
