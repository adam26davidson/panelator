// The widget runtime started in the expected mode (spec 128 AC-16).
import { PANEL_PATTERN, parseRuntime, RUNTIME_PATTERN } from "../lines.ts";
import { lineIndex, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";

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
    const wrong: string[] = [];
    if (runtime.mode !== board.mode) wrong.push(`mode ${runtime.mode}, expected ${board.mode}`);
    const { placements } = expected.runtime;
    if (runtime.placements !== placements) wrong.push(`placements ${runtime.placements}, expected ${placements}`);
    return wrong.length ? { status: "fail", message: `${wrong.join("; ")}: ${line}` } : { status: "pass" };
  },
};
