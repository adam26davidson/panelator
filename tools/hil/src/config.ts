import { readFileSync } from "node:fs";

/** What the test board's panel line and content loop must show (spec 123 AC-12). */
export interface PanelExpected {
  board: string;
  w: number;
  h: number;
  chain: number;
  scan: number;
  driver: string;
  depth: number;
  min_refresh_hz: number;
  brightness_max: number;
  content_hz: number;
  fps_tolerance: number;
  max_late: number;
  render_core: number;
  net_core: number;
}

/** What the widget runtime's lines must show (spec 128 AC-15). */
export interface RuntimeExpected {
  placements: number;
  live_scene: string;
  budget_us: number;
  budget_slack_us: number;
  scenes: string[];
}

export type Mode = "interp" | "aot";

export interface BoardConfig {
  expected: { flash_mb: number; psram_mb: number; panel: PanelExpected; runtime: RuntimeExpected };
  port_prefixes: string[];
  timeouts_s: { banner: number; status: number; soak: number; lock: number; download_mode: number; flash: number; panel: number; frame_rate: number; runtime: number; conformance: number };
}

export function loadConfig(path = new URL("../board.json", import.meta.url)): BoardConfig {
  return JSON.parse(readFileSync(path, "utf8")) as BoardConfig;
}
