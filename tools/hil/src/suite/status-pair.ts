// The two status lines frame-rate and runtime-steady judge (spec 123 AC-14, spec 128 AC-17): the first after the
// conformance line, or after the banner when none was seen, covers start-up and is set aside; the next two are judged.
import type { Board } from "../board.ts";
import { CONFORMANCE_PATTERN, parseStatus, STATUS_PATTERN, type Status } from "../lines.ts";
import { bannerAt, seenAt } from "./find.ts";

const NEEDED = 3;

export type StatusPair = { lines: string[]; both: string; first: Status; second: Status } | { missing: string };

export async function statusPair(board: Board): Promise<StatusPair> {
  const timeout = board.config.timeouts_s.frame_rate;
  const conformanceAt = seenAt(board, CONFORMANCE_PATTERN);
  const from = conformanceAt >= 0 ? conformanceAt : bannerAt(board);
  const deadline = (conformanceAt >= 0 ? board.arrivedAt(conformanceAt) : board.now()) + timeout * 1000;
  const seen = board.lines().slice(from + 1).filter((l) => parseStatus(l) !== null);
  while (seen.length < NEEDED) {
    const line = await board.waitForLine(STATUS_PATTERN, Math.max(0, deadline - board.now()));
    if (line === null) return { missing: `${seen.length} of ${NEEDED} status lines within ${timeout} s: ${seen.join(" | ")}` };
    if (parseStatus(line)) seen.push(line);
  }
  const lines = seen.slice(1, NEEDED);
  const [first, second] = lines.map((l) => parseStatus(l)!) as [Status, Status];
  return { lines, both: lines.join(" | "), first, second };
}
