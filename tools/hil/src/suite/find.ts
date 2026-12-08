// Finding a line among those read, or waiting for it.
import type { Board } from "../board.ts";
import { parseBanner } from "../lines.ts";

/** The index of the banner of this boot, or -1. */
export const bannerAt = (board: Board): number => board.lines().findIndex((l) => parseBanner(l) !== null);

/** The index of the first line from `from` on that matches, waiting until `deadline` (board.now() time) for it; else -1. */
export async function lineIndex(board: Board, pattern: RegExp, from: number, deadline: number): Promise<number> {
  for (;;) {
    const at = board.lines().findIndex((l, i) => i >= from && pattern.test(l));
    if (at >= 0) return at;
    const left = deadline - board.now();
    if (left <= 0 || (await board.waitForLine(pattern, left)) === null) {
      return board.lines().findIndex((l, i) => i >= from && pattern.test(l));
    }
  }
}

/** The index of a line already read after the banner, or -1. */
export function seenAt(board: Board, pattern: RegExp): number {
  const from = bannerAt(board);
  return from < 0 ? -1 : board.lines().findIndex((l, i) => i > from && pattern.test(l));
}
