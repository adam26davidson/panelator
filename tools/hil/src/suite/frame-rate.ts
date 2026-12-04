// The content loop holds its rate (spec 123 AC-14): two status lines after the one that covers start-up.
import { PANEL_PATTERN, parseBanner, parseStatus, STATUS_PATTERN, type Status } from "../lines.ts";
import type { HilTest } from "./index.ts";

/** The first status line after the banner is set aside; the next two are judged. */
const NEEDED = 3;

export const frameRate: HilTest = {
  name: "frame-rate",
  async run(board) {
    const { expected, timeouts_s } = board.config;
    const bannerAt = board.lines().findIndex((l) => parseBanner(l) !== null);
    if (bannerAt < 0 || !board.lines().some((l, i) => i > bannerAt && PANEL_PATTERN.test(l))) {
      return { status: "skip", message: "no panel line was seen" };
    }
    const seen = board.lines().slice(bannerAt + 1).filter((l) => parseStatus(l) !== null);
    const deadline = board.now() + timeouts_s.frame_rate * 1000;
    while (seen.length < NEEDED) {
      const line = await board.waitForLine(STATUS_PATTERN, Math.max(0, deadline - board.now()));
      if (line === null) {
        return { status: "fail", message: `${seen.length} of ${NEEDED} status lines within ${timeouts_s.frame_rate} s: ${seen.join(" | ")}` };
      }
      if (parseStatus(line)) seen.push(line);
    }
    const lines = seen.slice(1, NEEDED);
    const both = lines.join(" | ");
    const [first, second] = lines.map((l) => parseStatus(l)!) as [Status, Status];
    const missing = [first, second].some((s) => s.fps === undefined);
    if (missing) return { status: "fail", message: `the fields frames, late, fps and frame_us_max are missing: ${both}` };

    const { content_hz, fps_tolerance, max_late } = expected.panel;
    const period_us = 1_000_000 / content_hz;
    const wrong: string[] = [];
    for (const s of [first, second]) {
      if (Math.abs(s.fps! - content_hz) > fps_tolerance + 1e-9) wrong.push(`fps ${s.fps}, expected ${content_hz} within ${fps_tolerance}`);
      if (s.frame_us_max! >= period_us) wrong.push(`frame_us_max ${s.frame_us_max}, not below ${Math.floor(period_us)}`);
    }
    if (second.frames! <= first.frames!) wrong.push(`frames did not rise (${first.frames} to ${second.frames})`);
    if (second.late! - first.late! > max_late) wrong.push(`late rose by ${second.late! - first.late!}, at most ${max_late}`);
    return wrong.length ? { status: "fail", message: `${wrong.join("; ")}: ${both}` } : { status: "pass" };
  },
};
