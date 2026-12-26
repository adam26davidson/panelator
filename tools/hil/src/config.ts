import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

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

/** What the relay tests expect of the board and ask of the stub (spec 182 AC-13). */
export interface RelayExpected {
  path: string;
  down_rate: number;
  down_size: number;
  up_rate: number;
  up_size: number;
  rate_tolerance: number;
  /** How far below the baseline's fps a relay window may be (spec 182 AC-14). */
  fps_tolerance: number;
  down_s: number;
  core1_tasks: string[];
  unpinned_tasks: string[];
}

/** What the screen tests expect (spec 224 AC-19): the file under tools/hil/screens/, the widget it runs and its rate. */
export interface ScreensExpected {
  file: string;
  module: string;
  hz: number;
  /** How far the widget's calls may be from the rate times the window's seconds. */
  calls_slack: number;
  /** How many LEDs narrower the panel of screen-refused's screen is. */
  narrower_by: number;
}

/** What the provisioning tests expect (spec 235 AC-19, AC-20). */
export interface ProvisioningExpected {
  /** The claim code the stub sends (spec 232 AC-1's pattern) and the board name it sends. */
  claim_code: string;
  claimed_name: string;
  /** The test account the end-to-end test signs in to (spec 309 AC-5). */
  account: string;
  /** How long BOOT is held for the short press and for the reset. */
  hold_short_s: number;
  hold_long_s: number;
  /** The range of held_ms of the short press, and the tolerance beyond it. */
  held_min_ms: number;
  held_max_ms: number;
  held_tolerance_ms: number;
  /** The rig's second WiFi interface, for the portal test (spec 280 AC-5). */
  portal_if: string;
  /** The least `largest` of any heap line with the portal up (spec 294 AC-3 c). */
  portal_largest_min: number;
}

/** What counts as a link-degraded span (spec 276 AC-3). */
export interface LinkExpected {
  retrans_share: number;
  rtt_ms: number;
  settle_s: number;
}

/** What the time tests expect (spec 247 AC-12): the zone and rule time-set has the stub send, and how far the board's clock may be from the host's. */
export interface TimeExpected {
  zone: string;
  rule: string;
  /** The offset of the rule, in seconds. */
  utc_offset_s: number;
  tolerance_s: number;
}

/** The floors of the internal RAM left with WiFi up, in bytes (spec 444 AC-4): the lowest min_internal of a boot as a station and as the portal's access point. */
export interface MemoryExpected {
  station_min_internal: number;
  portal_min_internal: number;
}

export type Mode = "interp" | "aot";

export interface BoardConfig {
  expected: { flash_mb: number; psram_mb: number; panel: PanelExpected; runtime: RuntimeExpected; relay: RelayExpected; screens: ScreensExpected; provisioning: ProvisioningExpected; link: LinkExpected; time: TimeExpected; memory: MemoryExpected };
  port_prefixes: string[];
  /** The spike measurement (spec 191 AC-7, AC-8). */
  spike: { window_s: number };
  timeouts_s: { banner: number; status: number; soak: number; lock: number; download_mode: number; flash: number; panel: number; frame_rate: number; runtime: number; conformance: number; wifi: number; relay_connect: number; reconnect: number; liveness: number; screen_apply: number; auth: number; reset: number; link: number; frame_dump: number; portal: number; time: number; backend: number; claim: number; reader_attach: number };
}

export function loadConfig(path = new URL("../board.json", import.meta.url)): BoardConfig {
  const config = JSON.parse(readFileSync(path, "utf8")) as BoardConfig;
  checkLink(config);
  checkMemory(config);
  need("timeouts_s.reader_attach", config.timeouts_s?.reader_attach, (n) => n > 0, "above 0");
  return config;
}

const need = (name: string, value: unknown, ok: (n: number) => boolean, what: string): void => {
  if (typeof value !== "number" || !Number.isFinite(value) || !ok(value)) throw new Error(`board.json: ${name} must be a number ${what}`);
};

/** The link figures must be numbers in range (spec 276 AC-3); the error names the field. */
function checkLink(config: BoardConfig): void {
  const link = config.expected?.link as Partial<Record<keyof LinkExpected, unknown>> | undefined;
  need("expected.link.retrans_share", link?.retrans_share, (n) => n > 0 && n < 1, "above 0 and below 1");
  need("expected.link.rtt_ms", link?.rtt_ms, (n) => n > 0, "above 0");
  need("expected.link.settle_s", link?.settle_s, (n) => n > 0, "above 0");
  need("timeouts_s.link", config.timeouts_s?.link, (n) => n > 0, "above 0");
}

/** The floors must be integers of 0 or more (spec 444 AC-4); the error names the key. */
function checkMemory(config: BoardConfig): void {
  const memory = config.expected?.memory as Partial<Record<keyof MemoryExpected, unknown>> | undefined;
  for (const key of ["station_min_internal", "portal_min_internal"] as const) {
    const value = memory?.[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new Error(`board.json: expected.memory.${key} must be an integer of 0 or more`);
  }
}

/** The repository the harness runs from. */
const REPO = new URL("../../../", import.meta.url).pathname;

/** The placements of a live scene, read by spec 191 AC-2's rule: firmware/scenes/ first, the suite's otherwise; both is an error. */
export function livePlacements(scene: string, repo = REPO): number {
  const mine = join(repo, "firmware", "scenes", `${scene}.json`);
  const suite = join(repo, "sdk", "conformance", "scenes", `${scene}.json`);
  if (existsSync(mine) && existsSync(suite)) throw new Error(`scene ${scene} is in both ${mine} and ${suite}`);
  const path = existsSync(mine) ? mine : suite;
  if (!existsSync(path)) throw new Error(`no scene ${scene}: neither ${mine} nor ${suite} exists`);
  return (JSON.parse(readFileSync(path, "utf8")) as { placements: unknown[] }).placements.length;
}

/** What the runtime tests expect of a run with this scene and budget (spec 191 AC-7); left out, board.json's own. */
export function forRun(config: BoardConfig, run: { scene?: string; budgetUs?: number }, repo = REPO): BoardConfig {
  const runtime = { ...config.expected.runtime };
  if (run.scene !== undefined) {
    runtime.live_scene = run.scene;
    runtime.placements = livePlacements(run.scene, repo);
  }
  if (run.budgetUs !== undefined) runtime.budget_us = run.budgetUs;
  return { ...config, expected: { ...config.expected, runtime } };
}
