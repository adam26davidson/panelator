// The content loop holds its rate (spec 123 AC-14). With the widgets running (a placement line was seen) no speed is
// judged: whether a mode holds 60 Hz with headroom is the runtime measurement's judgment (spec 128 AC-17).
import { PANEL_PATTERN, PLACEMENT_PATTERN, type Status } from "../lines.ts";
import { seenAt } from "./find.ts";
import type { HilTest } from "./index.ts";
import { statusPair } from "./status-pair.ts";

const RUNTIME_FIELDS = ["frame_us_avg", "widgets_us_max", "compose_us_max", "overruns", "stopped"] as const;

export const frameRate: HilTest = {
  name: "frame-rate",
  async run(board) {
    const { expected } = board.config;
    if (seenAt(board, PANEL_PATTERN) < 0) return { status: "skip", message: "no panel line was seen" };
    const pair = await statusPair(board);
    if ("missing" in pair) return { status: "fail", message: pair.missing };
    const { first, second, both } = pair;
    if ([first, second].some((s) => s.fps === undefined)) {
      return { status: "fail", message: `the fields frames, late, fps and frame_us_max are missing: ${both}` };
    }

    const { content_hz, fps_tolerance, max_late } = expected.panel;
    const period_us = 1_000_000 / content_hz;
    const strict: string[] = [];
    for (const s of [first, second]) {
      if (Math.abs(s.fps! - content_hz) > fps_tolerance + 1e-9) strict.push(`fps ${s.fps}, expected ${content_hz} within ${fps_tolerance}`);
      if (s.frame_us_max! >= period_us) strict.push(`frame_us_max ${s.frame_us_max}, not below ${Math.floor(period_us)}`);
    }
    const stuck = second.frames! <= first.frames! ? `frames did not rise (${first.frames} to ${second.frames})` : null;
    if (stuck) strict.push(stuck);
    if (second.late! - first.late! > max_late) strict.push(`late rose by ${second.late! - first.late!}, at most ${max_late}`);

    if (seenAt(board, PLACEMENT_PATTERN) < 0) {
      return strict.length ? { status: "fail", message: `${strict.join("; ")}: ${both}` } : { status: "pass" };
    }
    const wrong: string[] = [];
    const lacks = (s: Status) => RUNTIME_FIELDS.some((f) => s[f] === undefined);
    if (lacks(first) || lacks(second)) wrong.push(`the fields ${RUNTIME_FIELDS.join(", ")} are missing`);
    if (stuck) wrong.push(stuck);
    for (const s of [first, second]) {
      if (s.fps! > content_hz + fps_tolerance + 1e-9) wrong.push(`fps ${s.fps}, the loop runs ahead of ${content_hz}`);
    }
    if (wrong.length) return { status: "fail", message: `${wrong.join("; ")}: ${both}` };
    const note = strict.length ? `not judged with the widgets running: ${strict.join("; ")}: ` : "";
    return { status: "pass", message: `${note}${both}` };
  },
};
