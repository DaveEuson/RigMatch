// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * Which columns of the Models table step aside when it is short of room.
 *
 * Actions takes whatever the other columns leave. On a 1366 laptop, with the
 * filters and the model panel open, that was 54 px, and every row's Add, Get
 * and Test button was cut off at the edge. Read from the table's own width
 * rather than the window's, because the filter panel opens and closes beside it.
 */

/** Starting widths, in the order the columns stand. */
export const MODEL_COLUMN_WIDTHS = {
  // Match is 90: at 76 a decimal score ("92.7 A") was cut to "92.7 A…".
  // From gives back 10 of those 14px; its header is the widest thing in it.
  // Size is 120: the "Fit B" chip sits in front of the size, and with
  // "14.58 GB" beside it the pair needs about 100 inside the cell's padding.
  // Good for gives back 14 of that: App.css already holds its cells to 112.
  model: 156,
  size: 120,
  goodFor: 112,
  maker: 86,
  from: 72,
  status: 110,
  match: 90,
  popularity: 116,
};

export type ModelColumn = keyof typeof MODEL_COLUMN_WIDTHS;

/** Shown only under the Installed filter. */
export const ADDED_COLUMN_WIDTH = 104;

/** Fits "Get" with the copy button beside it, or "Add to Speed Dating", inside the cell's padding. */
export const ACTIONS_MIN_WIDTH = 174;

/**
 * First to go first. Ollama's own API has no pull counts, so Popularity is the
 * least use. The maker moves under the family's name, and From, Maker and what
 * a model is good for are all in the filters.
 */
const YIELD_ORDER: ModelColumn[] = ['popularity', 'from', 'maker', 'goodFor'];

export function columnsThatYield(tableWidth: number, { added = false }: { added?: boolean } = {}): Set<ModelColumn> {
  const gone = new Set<ModelColumn>();
  // Not laid out yet: hiding columns now would flash them in a moment later.
  if (tableWidth <= 0) return gone;
  let needed = ACTIONS_MIN_WIDTH + (added ? ADDED_COLUMN_WIDTH : 0)
    + Object.values(MODEL_COLUMN_WIDTHS).reduce((sum, width) => sum + width, 0);
  for (const column of YIELD_ORDER) {
    if (needed <= tableWidth) break;
    gone.add(column);
    needed -= MODEL_COLUMN_WIDTHS[column];
  }
  return gone;
}
