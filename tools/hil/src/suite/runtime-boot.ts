// The widget runtime started in the expected mode (spec 128 AC-16).
import type { Board } from "../board.ts";
import { MODULE_PATTERN, PANEL_PATTERN, parseRuntime, RUNTIME_PATTERN } from "../lines.ts";
import { lineIndex, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";

/** How long the module lines that follow the runtime line are waited on. */
const MODULES_WITHIN_MS = 2000;

/**
 * The runtime line and the module lines right after it (spec 191 AC-4), kept in the check's output so that the
 * dev-log can quote what the image under test reported (AC-11, AC-13): the log's tail is the restored image's.
 */
async function reported(board: Board, at: number): Promise<string> {
  const deadline = board.now() + MODULES_WITHIN_MS;
  // Waits until a line that is not a module line follows them, or the deadline.
  for (;;) {
    let end = at + 1;
    while (end < board.lines().length && MODULE_PATTERN.test(board.lines()[end]!)) end++;
    const left = deadline - board.now();
    if (end < board.lines().length || left <= 0 || (await board.waitForLine(/./, left)) === null) {
      return board.lines().slice(at, end).join("\n");
    }
  }
}

export const runtimeBoot: HilTest = {
  name: "runtime-boot",
  async run(board) {
    const { expected, timeouts_s } = board.config;
    const panelAt = seenAt(board, PANEL_PATTERN);
    if (panelAt < 0) return { status: "skip", message: "no panel line was seen" };
    const deadline = board.arrivedAt(panelAt) + timeouts_s.runtime * 1000;
    const at = await lineIndex(board, RUNTIME_PATTERN, panelAt + 1, deadline);
    const missing = `no runtime line within ${timeouts_s.runtime} s of the panel line`;
    if (at < 0) return { status: "fail", message: missing };
    const line = board.lines()[at]!;
    if (board.arrivedAt(at) > deadline) return { status: "fail", message: `${missing}; seen later: ${line}` };
    const runtime = parseRuntime(line);
    if (!runtime) return { status: "fail", message: `unparsable runtime line: ${line}` };
    if ("error" in runtime) return { status: "fail", message: `the runtime did not start: ${line}` };
    const lines = await reported(board, at);
    const wrong: string[] = [];
    if (runtime.mode !== board.mode) wrong.push(`mode ${runtime.mode}, expected ${board.mode}`);
    const { placements } = expected.runtime;
    if (runtime.placements !== placements) wrong.push(`placements ${runtime.placements}, expected ${placements}`);
    return wrong.length ? { status: "fail", message: `${wrong.join("; ")}:\n${lines}` } : { status: "pass", message: lines };
  },
};
