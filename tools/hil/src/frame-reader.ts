// Asking the board for a frame (spec 246 AC-4 b).
import type { Board } from "./board.ts";
import { assembleDump, DUMP_REQUEST, DumpError, dumpState, isHeaderLine, parseHeader, type Dump } from "./dump.ts";
import { lineIndex } from "./suite/find.ts";

/** Asks for a dump and returns it; a missing part, a bad hash or no dump within `seconds` is an error that says which. */
export async function readFrame(board: Board, seconds: number): Promise<Dump> {
  if (!board.writeLine) throw new DumpError("the run cannot write a line to the board");
  const from = board.lines().length;
  await board.writeLine(DUMP_REQUEST);
  const deadline = board.now() + seconds * 1000;
  const at = await lineIndex(board, /^panelator frame-dump (id=\d+ width=|state=)/, from, deadline);
  if (at < 0) throw new DumpError(`no frame dump within ${seconds} s`);
  const first = board.lines()[at]!;
  const state = dumpState(first);
  if (state !== null) throw new DumpError(`the board answered the dump request with state=${state}`);
  if (!isHeaderLine(first)) throw new DumpError("the frame dump's header is malformed");
  const header = parseHeader(first);
  if (header === null) throw new DumpError("the frame dump's header is malformed");
  // The parts are in; wait until the last arrives, then reassemble.
  const last = new RegExp(`^panelator frame-dump id=${header.id} part=${header.parts} `);
  await lineIndex(board, last, at + 1, deadline);
  return assembleDump(header, board.lines().slice(at + 1));
}
