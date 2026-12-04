// The panel started as configured (spec 123 AC-13): the panel line, against board.json's expected values.
import { PANEL_PATTERN, parseBanner, parsePanel } from "../lines.ts";
import type { HilTest } from "./index.ts";

const EQUAL = ["board", "w", "h", "chain", "scan", "driver", "depth", "content_hz", "render_core", "net_core"] as const;

export const panelBoot: HilTest = {
  name: "panel-boot",
  async run(board) {
    const { expected, timeouts_s } = board.config;
    const bannerAt = board.lines().findIndex((l) => parseBanner(l) !== null);
    if (bannerAt < 0) return { status: "skip", message: "no boot banner was seen" };
    const deadline = board.arrivedAt(bannerAt) + timeouts_s.panel * 1000;
    const missing = { status: "fail", message: `no panel line within ${timeouts_s.panel} s of the banner` } as const;
    // boot-banner has read on past the banner, so the line may be here already.
    let at = board.lines().findIndex((l, i) => i > bannerAt && PANEL_PATTERN.test(l));
    if (at < 0) {
      if ((await board.waitForLine(PANEL_PATTERN, Math.max(0, deadline - board.now()))) === null) return missing;
      at = board.lines().length - 1;
    }
    const line = board.lines()[at]!;
    if (board.arrivedAt(at) > deadline) return { status: "fail", message: `${missing.message}; seen later: ${line}` };

    const panel = parsePanel(line);
    if (!panel) return { status: "fail", message: `unparsable panel line: ${line}` };
    if ("error" in panel) return { status: "fail", message: `the panel did not start: ${line}` };
    const want = expected.panel;
    const wrong: string[] = EQUAL.filter((f) => panel[f] !== want[f]).map((f) => `${f} ${panel[f]}, expected ${want[f]}`);
    if (panel.brightness > want.brightness_max) wrong.push(`brightness ${panel.brightness}, at most ${want.brightness_max}`);
    if (panel.refresh_hz < want.min_refresh_hz) wrong.push(`refresh_hz ${panel.refresh_hz}, at least ${want.min_refresh_hz}`);
    return wrong.length ? { status: "fail", message: `${wrong.join("; ")}: ${line}` } : { status: "pass" };
  },
};
