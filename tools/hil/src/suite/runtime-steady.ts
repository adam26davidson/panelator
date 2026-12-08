// The live widgets are all still running (spec 128 AC-17). Overruns are counted, not failed.
import { parsePlacement, parseRuntime, PLACEMENT_PATTERN, RUNTIME_PATTERN, type PlacementLine } from "../lines.ts";
import { bannerAt, seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";
import { statusPair } from "./status-pair.ts";

export const runtimeSteady: HilTest = {
  name: "runtime-steady",
  async run(board) {
    const { expected } = board.config;
    const runtimeAt = seenAt(board, RUNTIME_PATTERN);
    const runtime = runtimeAt < 0 ? null : parseRuntime(board.lines()[runtimeAt]!);
    if (!runtime || "error" in runtime) return { status: "skip", message: "no runtime line was seen" };
    const pair = await statusPair(board);
    if ("missing" in pair) return { status: "fail", message: pair.missing };
    const { first, second, both } = pair;

    const wrong: string[] = [];
    for (const s of [first, second]) {
      if (s.stopped !== 0) wrong.push(`stopped ${s.stopped ?? "missing"}, expected 0`);
    }
    const { live_scene, placements } = expected.runtime;
    // Read after the wait above, so a placement that ended in error meanwhile counts.
    const seen = board
      .lines()
      .slice(bannerAt(board) + 1)
      .filter((l) => PLACEMENT_PATTERN.test(l))
      .map((l) => ({ line: l, p: parsePlacement(l) }))
      .filter((x): x is { line: string; p: PlacementLine } => x.p?.scene === live_scene);
    for (let i = 0; i < placements; i++) {
      if (!seen.some((x) => x.p.i === i && x.p.state === "running")) wrong.push(`no running placement line for ${live_scene} i=${i}`);
    }
    for (const x of seen) if (x.p.state === "error") wrong.push(`a placement is in error: ${x.line}`);
    if (wrong.length) return { status: "fail", message: `${wrong.join("; ")}: ${both}` };
    return { status: "pass", message: `overruns ${first.overruns} then ${second.overruns}` };
  },
};
