// RigMatch — Copyright (c) 2026 Dave Euson. MIT License, see LICENSE.
/**
 * The scoreboard's board for one tier, as the Speed score screen shows it:
 * what GET /v1/cards answers (scoreboard/scoreboard.ts), read by
 * electron/scoreboard.cjs, with this PC's row marked.
 */
import type { RigTierId } from './rigScore';

export type RigBoardCard = {
  gpu: string;
  /** Whole GB, as the scoreboard groups cards; null when the result named none. */
  vramGb: number | null;
  results: number;
  decodeTps: number;
  prefillTps: number;
  /** Against the tier's reference machine (1,000); null while the tier has none. */
  points: number | null;
};

export type RigBoard = {
  tier: RigTierId;
  model: string;
  workloadVersion: number;
  reference: { gpu: string; vramGb: number; points: 1000 } | null;
  cards: RigBoardCard[];
};

export type RigBoardReply = { ok: true; board: RigBoard } | { ok: false; error: string };

export type RigBoardRow = RigBoardCard & { mine: boolean };

/** What a result stamps this PC with (RigStamp's gpu and vramGb). */
type CardOfThisPc = { gpu?: string; vramGb?: number } | undefined;

/**
 * Whether a card on the board is this PC's: the same name, and the same
 * memory to the GB, which is how the scoreboard groups results.
 */
export function isMyCard(card: RigBoardCard, mine: CardOfThisPc): boolean {
  if (!mine?.gpu || mine.gpu !== card.gpu) return false;
  const gb = typeof mine.vramGb === 'number' ? Math.round(mine.vramGb) : null;
  return gb === card.vramGb;
}

/** The board's cards in the scoreboard's order, each saying whether it is this PC. */
export function boardRows(board: RigBoard, mine: CardOfThisPc): RigBoardRow[] {
  return board.cards.map((card) => ({ ...card, mine: isMyCard(card, mine) }));
}
