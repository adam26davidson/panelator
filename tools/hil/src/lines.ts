// The console lines of the firmware: the banner and status line (spec 106 AC-3, AC-4) and the panel line (spec 123
// AC-6). A later child may add fields at the end of the panel or status line, so their parsers tolerate trailing fields.
export interface Banner {
  sha: string;
  idf: string;
  flash_mb: number;
  psram_mb: number;
  reset: string;
}

export interface Status {
  sha: string;
  uptime_s: number;
  resets: number;
  free_heap: number;
  free_psram: number;
  /** The content loop (spec 123 AC-11); absent in an older image's line. */
  frames?: number;
  late?: number;
  fps?: number;
  frame_us_max?: number;
  /** The widget runtime (spec 128 AC-18); absent in an older image's line. */
  frame_us_avg?: number;
  widgets_us_max?: number;
  compose_us_max?: number;
  overruns?: number;
  stopped?: number;
  /** The present path (spec 183 AC-5), read by name; absent in an older image's line. */
  present_us_max?: number;
  flip_us_max?: number;
  /** The network (spec 182 AC-12); absent in an older image's line. */
  net?: "off" | "down" | "wifi" | "up";
  connects?: number;
  rx?: number;
  rx_bytes?: number;
  rx_malformed?: number;
  tx?: number;
  tx_bytes?: number;
  tx_skipped?: number;
  /** The screen (spec 224 AC-14), read by name; absent in an older image's line. */
  screen?: "live" | "config" | "pattern";
  pushes?: number;
  push_refused?: number;
  rx_unknown?: number;
  /** The setup screen and the refused messages (spec 235 AC-10), read by name; absent in an older image's line. */
  setup?: SetupScreen;
  msg_refused?: number;
  /** The board's clock (spec 247 AC-10), read by name; absent in an older image's line. */
  clock?: "unset" | "set";
  unix_s?: number;
  utc_offset_s?: number;
  /** The relay task's longest send and longest receive step since the line before (spec 356 AC-3), read by name; absent in an older image's line. */
  relay_send_us_max?: number;
  relay_read_us_max?: number;
  /** The free internal RAM and its low-water mark since boot (spec 444 AC-2), read by name; absent in an older image's line. */
  free_internal?: number;
  min_internal?: number;
}

export type SetupScreen = "none" | "portal" | "code" | "claimed" | "reset";

const PRESENT_FIELDS = ["present_us_max", "flip_us_max"] as const;

const PANEL_TEXT = ["board", "driver"] as const;
const PANEL_FIELDS = [
  "board", "w", "h", "chain", "scan", "driver", "clk_hz", "depth", "refresh_hz", "brightness", "content_hz", "render_core", "net_core",
] as const;
type PanelText = (typeof PANEL_TEXT)[number];

export type PanelValues = Record<PanelText, string> & Record<Exclude<(typeof PANEL_FIELDS)[number], PanelText>, number>;
export interface PanelError {
  error: string;
  detail: string;
}

const BANNER = /^panelator boot sha=(\S+) idf=(\S+) flash_mb=(\d+) psram_mb=(\d+) reset=([a-z_]+)(?:\s.*)?$/;
const STATUS = /^panelator status sha=(\S+) uptime_s=(\d+) resets=(-?\d+) free_heap=(\d+) free_psram=(\d+)(?: frames=(\d+) late=(\d+) fps=(\d+\.\d+) frame_us_max=(\d+)(?: frame_us_avg=(\d+) widgets_us_max=(\d+) compose_us_max=(\d+) overruns=(\d+) stopped=(\d+)((?:\s.*)?))?)?(?:\s.*)?$/;
const NET_FIELDS = / net=(off|down|wifi|up) connects=(\d+) rx=(\d+) rx_bytes=(\d+) rx_malformed=(\d+) tx=(\d+) tx_bytes=(\d+) tx_skipped=(\d+)(?:\s|$)/;

const isText = (field: string): boolean => (PANEL_TEXT as readonly string[]).includes(field);
const PANEL = new RegExp(`^panelator panel ${PANEL_FIELDS.map((f) => `${f}=(${isText(f) ? "\\S+" : "-?\\d+"})`).join(" ")}(?:\\s.*)?$`);
const PANEL_ERROR = /^panelator panel error=(config|alloc|driver) detail=(\S+)(?:\s.*)?$/;

export const PANEL_PATTERN = /panelator panel /;
export const BANNER_PATTERN = /panelator boot /;
export const STATUS_PATTERN = /panelator status /;

export function parseBanner(line: string): Banner | null {
  const m = BANNER.exec(line.replace(/\r$/, ""));
  if (!m) return null;
  return { sha: m[1]!, idf: m[2]!, flash_mb: Number(m[3]), psram_mb: Number(m[4]), reset: m[5]! };
}

export function parseStatus(line: string): Status | null {
  const status = parseStatusFields(line);
  if (status === null) return null;
  // Spec 444 AC-2: both fields or neither, read by name whatever else the line holds.
  const internal = /\sfree_internal=(\d+) min_internal=(\d+)(?=\s|$)/.exec(line.replace(/\r$/, ""));
  return internal ? { ...status, free_internal: Number(internal[1]), min_internal: Number(internal[2]) } : status;
}

function parseStatusFields(line: string): Status | null {
  const text = line.replace(/\r$/, "");
  const m = STATUS.exec(text);
  if (!m) return null;
  const status: Status = { sha: m[1]!, uptime_s: Number(m[2]), resets: Number(m[3]), free_heap: Number(m[4]), free_psram: Number(m[5]) };
  if (m[6] === undefined) return status;
  const loop = { ...status, frames: Number(m[6]), late: Number(m[7]), fps: Number(m[8]), frame_us_max: Number(m[9]) };
  if (m[10] === undefined) return loop;
  const runtime: Status = {
    ...loop,
    frame_us_avg: Number(m[10]), widgets_us_max: Number(m[11]), compose_us_max: Number(m[12]), overruns: Number(m[13]), stopped: Number(m[14]),
  };
  // The fields after these are read by name: other children append theirs in the order they are built.
  for (const field of PRESENT_FIELDS) {
    const found = new RegExp(`\\s${field}=(\\d+)(?=\\s|$)`).exec(m[15]!);
    if (found) runtime[field] = Number(found[1]);
  }
  const screen = / screen=(live|config|pattern)(?=\s|$)/.exec(text);
  if (screen) runtime.screen = screen[1] as NonNullable<Status["screen"]>;
  const setup = / setup=(none|portal|code|claimed|reset)(?=\s|$)/.exec(text);
  if (setup) runtime.setup = setup[1] as SetupScreen;
  for (const field of ["pushes", "push_refused", "rx_unknown", "msg_refused", "relay_send_us_max", "relay_read_us_max"] as const) {
    const found = new RegExp(`\\s${field}=(\\d+)(?=\\s|$)`).exec(text);
    if (found) runtime[field] = Number(found[1]);
  }
  const clock = / clock=(unset|set) unix_s=(\d+) utc_offset_s=(-?\d+)(?=\s|$)/.exec(text);
  if (clock) {
    runtime.clock = clock[1] as NonNullable<Status["clock"]>;
    runtime.unix_s = Number(clock[2]);
    runtime.utc_offset_s = Number(clock[3]);
  }
  const n = NET_FIELDS.exec(text);
  if (!n) return runtime;
  return {
    ...runtime,
    net: n[1] as NonNullable<Status["net"]>, connects: Number(n[2]), rx: Number(n[3]), rx_bytes: Number(n[4]), rx_malformed: Number(n[5]),
    tx: Number(n[6]), tx_bytes: Number(n[7]), tx_skipped: Number(n[8]),
  };
}

/** Either form of the panel line: the values, or the error. */
export function parsePanel(line: string): PanelValues | PanelError | null {
  const text = line.replace(/\r$/, "");
  const failed = PANEL_ERROR.exec(text);
  if (failed) return { error: failed[1]!, detail: failed[2]! };
  const m = PANEL.exec(text);
  if (!m) return null;
  return Object.fromEntries(PANEL_FIELDS.map((f, i) => [f, isText(f) ? m[i + 1]! : Number(m[i + 1])])) as PanelValues;
}

// The widget runtime's lines (spec 128 AC-10, AC-11). A later child may add fields at the end of a line.
export const RUNTIME_PATTERN = /panelator runtime /;
export const PLACEMENT_PATTERN = /panelator placement /;
export const FRAME_PATTERN = /panelator frame /;
export const CONFORMANCE_PATTERN = /panelator conformance /;
export const BUDGET_PATTERN = /panelator budget /;

export type RuntimeLine = { wamr: string; mode: string; mem: string; budget_us: number; placements: number } | { error: string };
export interface PlacementLine {
  scene: string;
  i: number;
  module: string;
  state: "running" | "error";
  detail: string;
  tick?: number;
}
export interface FrameLine {
  scene: string;
  tick: number;
  sha256: string;
}
export interface ConformanceLine {
  scenes: number;
  frames: number;
  errors: number;
  ms: number;
}
export interface BudgetLine {
  budget_us: number;
  ended_us: number;
  result: "overrun" | "returned" | "error";
}

const RUNTIME = /^panelator runtime wamr=(\S+) mode=(\S+) mem=(\S+) budget_us=(\d+) placements=(\d+)(?:\s.*)?$/;
const RUNTIME_ERROR = /^panelator runtime error=(\S+)(?:\s.*)?$/;
const PLACEMENT = /^panelator placement scene=(\S+) i=(\d+) module=(\S+) x=-?\d+ y=-?\d+ w=\d+ h=\d+ z=-?\d+ opacity=\d+ hz=\d+ state=(running|error) detail=(\S+)(?: tick=(\d+))?(?:\s.*)?$/;
const FRAME = /^panelator frame scene=(\S+) tick=(\d+) sha256=([0-9a-f]{64})(?:\s.*)?$/;
const CONFORMANCE = /^panelator conformance scenes=(\d+) frames=(\d+) errors=(\d+) ms=(\d+)(?:\s.*)?$/;
const BUDGET = /^panelator budget budget_us=(\d+) ended_us=(\d+) result=(overrun|returned|error)(?:\s.*)?$/;

const match = (re: RegExp, line: string): RegExpExecArray | null => re.exec(line.replace(/\r$/, ""));

export function parseRuntime(line: string): RuntimeLine | null {
  const failed = match(RUNTIME_ERROR, line);
  if (failed) return { error: failed[1]! };
  const m = match(RUNTIME, line);
  return m ? { wamr: m[1]!, mode: m[2]!, mem: m[3]!, budget_us: Number(m[4]), placements: Number(m[5]) } : null;
}

export function parsePlacement(line: string): PlacementLine | null {
  const m = match(PLACEMENT, line);
  if (!m) return null;
  const placement: PlacementLine = { scene: m[1]!, i: Number(m[2]), module: m[3]!, state: m[4] as PlacementLine["state"], detail: m[5]! };
  return m[6] === undefined ? placement : { ...placement, tick: Number(m[6]) };
}

export function parseFrame(line: string): FrameLine | null {
  const m = match(FRAME, line);
  return m ? { scene: m[1]!, tick: Number(m[2]), sha256: m[3]! } : null;
}

export function parseConformance(line: string): ConformanceLine | null {
  const m = match(CONFORMANCE, line);
  return m ? { scenes: Number(m[1]), frames: Number(m[2]), errors: Number(m[3]), ms: Number(m[4]) } : null;
}

export function parseBudget(line: string): BudgetLine | null {
  const m = match(BUDGET, line);
  return m ? { budget_us: Number(m[1]), ended_us: Number(m[2]), result: m[3] as BudgetLine["result"] } : null;
}

// The network's lines (spec 182 AC-3 to AC-8). A later child may add fields at the end of a line.
export const NET_PATTERN = /panelator net /;
export const WIFI_UP_PATTERN = /panelator wifi state=up /;
export const TASKS_PATTERN = /panelator tasks /;
export const CONNECTED_PATTERN = /panelator relay state=connected /;

export type NetLine =
  | { config: "ok"; host: string; port: number; path: string; up_rate: number; up_size: number; max_down: number }
  | { config: "missing" }
  | { config: "invalid"; key: string };
export type WifiLine = { state: "up"; ip: string; rssi: number } | { state: "down"; reason: number };
export type RelayLine =
  | { state: "connected"; attempt: number; ms: number }
  | { state: "retry"; attempt: number; error: string; in_ms: number }
  | { state: "closed"; reason: string; code: number; after_s: number };
export interface TasksLine {
  core1: string[];
  any: string[];
}

const NET_OK = /^panelator net config=ok host=(\S+) port=(\d+) path=(\S+) up_rate=(\d+) up_size=(\d+) max_down=(\d+)(?:\s.*)?$/;
const NET_MISSING = /^panelator net config=missing(?:\s.*)?$/;
const NET_INVALID = /^panelator net config=invalid key=(ssid|pass|url|ca)(?:\s.*)?$/;
const WIFI_UP = /^panelator wifi state=up ip=(\d+\.\d+\.\d+\.\d+) rssi=(-?\d+)(?:\s.*)?$/;
const WIFI_DOWN = /^panelator wifi state=down reason=(\d+)(?:\s.*)?$/;
const CONNECTED = /^panelator relay state=connected attempt=(\d+) ms=(\d+)(?:\s.*)?$/;
const RETRY = /^panelator relay state=retry attempt=(\d+) error=(dns|tcp|cert|tls|upgrade|timeout|wifi) in_ms=(\d+)(?:\s.*)?$/;
const CLOSED = /^panelator relay state=closed reason=(peer_closed|peer_lost|timeout|too_big|text_frame|protocol|wifi) code=(\d+) after_s=(\d+)(?:\s.*)?$/;
const TASKS = /^panelator tasks core1=(\S*) any=(\S*)(?:\s.*)?$/;

export function parseNet(line: string): NetLine | null {
  const ok = match(NET_OK, line);
  if (ok) {
    return { config: "ok", host: ok[1]!, port: Number(ok[2]), path: ok[3]!, up_rate: Number(ok[4]), up_size: Number(ok[5]), max_down: Number(ok[6]) };
  }
  if (match(NET_MISSING, line)) return { config: "missing" };
  const invalid = match(NET_INVALID, line);
  return invalid ? { config: "invalid", key: invalid[1]! } : null;
}

export function parseWifi(line: string): WifiLine | null {
  const up = match(WIFI_UP, line);
  if (up) return { state: "up", ip: up[1]!, rssi: Number(up[2]) };
  const down = match(WIFI_DOWN, line);
  return down ? { state: "down", reason: Number(down[1]) } : null;
}

export function parseRelay(line: string): RelayLine | null {
  const connected = match(CONNECTED, line);
  if (connected) return { state: "connected", attempt: Number(connected[1]), ms: Number(connected[2]) };
  const retry = match(RETRY, line);
  if (retry) return { state: "retry", attempt: Number(retry[1]), error: retry[2]!, in_ms: Number(retry[3]) };
  const closed = match(CLOSED, line);
  return closed ? { state: "closed", reason: closed[1]!, code: Number(closed[2]), after_s: Number(closed[3]) } : null;
}

export function parseTasks(line: string): TasksLine | null {
  const m = match(TASKS, line);
  const names = (s: string): string[] => (s === "" ? [] : s.split(","));
  return m ? { core1: names(m[1]!), any: names(m[2]!) } : null;
}

// The widget host's per-placement and per-module lines (spec 191 AC-3, AC-4). A later child may add fields at the end.
export const CALLS_PATTERN = /panelator calls /;
export const MODULE_PATTERN = /panelator module /;

export interface CallsLine {
  i: number;
  module: string;
  hz: number;
  calls: number;
  us_avg: number;
  us_max: number;
  overruns: number;
  /** The profile fields of spec 191 AC-16, when the image prints them; spike-load's rule does not read them. */
  profile?: CallsProfile;
}
export interface CallsProfile {
  copy_us: number;
  draw_us: number;
  text_us: number;
  image_us: number;
  /** The layer's composition, mean per frame; absent on an image that does not print it. */
  compose_us?: number;
}
export interface ModuleLine {
  name: string;
  sha256: string;
}

const CALLS = /^panelator calls i=(\d+) module=(\S+) hz=(\d+) calls=(\d+) us_avg=(\d+) us_max=(\d+) overruns=(\d+)(?:\s.*)?$/;
const CALLS_PROFILE = / copy_us=(\d+) draw_us=(\d+) text_us=(\d+) image_us=(\d+)(?:\s|$)/;
const CALLS_COMPOSE = / image_us=\d+ compose_us=(\d+)(?:\s|$)/;
const MODULE = /^panelator module name=(\S+) sha256=([0-9a-f]{64})(?:\s.*)?$/;

export function parseCalls(line: string): CallsLine | null {
  const m = match(CALLS, line);
  if (!m) return null;
  const parsed: CallsLine = { i: Number(m[1]), module: m[2]!, hz: Number(m[3]), calls: Number(m[4]), us_avg: Number(m[5]), us_max: Number(m[6]), overruns: Number(m[7]) };
  const p = CALLS_PROFILE.exec(line.slice(line.indexOf(" overruns=")));
  if (p) {
    parsed.profile = { copy_us: Number(p[1]), draw_us: Number(p[2]), text_us: Number(p[3]), image_us: Number(p[4]) };
    const c = CALLS_COMPOSE.exec(line);
    if (c) parsed.profile.compose_us = Number(c[1]);
  }
  return parsed;
}

// The profile line of spec 191 AC-16, printed by profiling builds only; spike-load's rule does not read it.
export const PROFILE_PATTERN = /panelator profile /;
export interface ProfileLine {
  frames: number;
  widgets_us_avg: number;
  compose_us_avg: number;
  wait_us_avg: number;
  wait_us_max: number;
  convert_us_avg: number;
  convert_us_max: number;
  rest_us_avg: number;
}
const PROFILE =
  /^panelator profile frames=(\d+) widgets_us_avg=(\d+) compose_us_avg=(\d+) wait_us_avg=(\d+) wait_us_max=(\d+) convert_us_avg=(\d+) convert_us_max=(\d+) rest_us_avg=(\d+)(?:\s.*)?$/;

export function parseProfile(line: string): ProfileLine | null {
  const m = match(PROFILE, line);
  if (!m) return null;
  const n = m.slice(1, 9).map(Number);
  return {
    frames: n[0]!,
    widgets_us_avg: n[1]!,
    compose_us_avg: n[2]!,
    wait_us_avg: n[3]!,
    wait_us_max: n[4]!,
    convert_us_avg: n[5]!,
    convert_us_max: n[6]!,
    rest_us_avg: n[7]!,
  };
}

export function parseModule(line: string): ModuleLine | null {
  const m = match(MODULE, line);
  return m ? { name: m[1]!, sha256: m[2]! } : null;
}

// The screen's lines (spec 224 AC-14).
export const HELLO_PATTERN = /panelator hello /;
export const SCREEN_PATTERN = /panelator screen /;
export const STORAGE_PATTERN = /panelator storage /;

export interface HelloLine {
  bytes: number;
  version: string;
  w: number;
  h: number;
}
export interface ScreenLine {
  source: "boot" | "push";
  state: "applied" | "unchanged" | "none" | "refused" | "failed";
  placements?: number;
  bytes?: number;
  sha256?: string;
  stored?: number;
  reason?: string;
}

const HELLO = /^panelator hello bytes=(\d+) version=(\S+) w=(\d+) h=(\d+)(?:\s.*)?$/;
const SCREEN = /^panelator screen source=(boot|push) state=(applied|unchanged|none|refused|failed)((?:\s.*)?)$/;
const STORAGE = /^panelator storage state=(mounted|formatted|failed)(?:\s.*)?$/;

export function parseHello(line: string): HelloLine | null {
  const m = match(HELLO, line);
  return m ? { bytes: Number(m[1]), version: m[2]!, w: Number(m[3]), h: Number(m[4]) } : null;
}

export function parseScreen(line: string): ScreenLine | null {
  const m = match(SCREEN, line);
  if (!m) return null;
  const out: ScreenLine = { source: m[1] as ScreenLine["source"], state: m[2] as ScreenLine["state"] };
  const field = (name: string): string | undefined => new RegExp(`\\s${name}=(\\S+)`).exec(m[3]!)?.[1];
  const number = (name: string): number | undefined => (field(name) === undefined ? undefined : Number(field(name)));
  const set = <K extends keyof ScreenLine>(key: K, value: ScreenLine[K] | undefined): void => {
    if (value !== undefined) out[key] = value;
  };
  set("placements", number("placements"));
  set("bytes", number("bytes"));
  set("sha256", field("sha256"));
  set("stored", number("stored"));
  set("reason", field("reason"));
  return out;
}

// The asset lines (spec 376 AC-5, AC-9, AC-10).
export const ASSETS_PATTERN = /panelator assets /;
export const ASSET_PATTERN = /panelator asset name=/;
export const ASSET_DROP_PATTERN = /panelator asset-drop /;

export type AssetsLine = { source: "boot"; state: "off" } | { source: "boot"; count: number; bytes: number; removed: number };
export interface AssetLine {
  name: string;
  result: string;
  bytes: number;
}
export interface AssetDropLine {
  names: number;
  removed: number;
}

const ASSETS = /^panelator assets source=boot (?:state=(off)|count=(\d+) bytes=(\d+) removed=(\d+))(?:\s.*)?$/;
const ASSET = /^panelator asset name=(\S+) result=(\S+) bytes=(\d+)(?:\s.*)?$/;
const ASSET_DROP = /^panelator asset-drop names=(\d+) removed=(\d+)(?:\s.*)?$/;

export function parseAssets(line: string): AssetsLine | null {
  const m = match(ASSETS, line);
  if (!m) return null;
  return m[1] === "off" ? { source: "boot", state: "off" } : { source: "boot", count: Number(m[2]), bytes: Number(m[3]), removed: Number(m[4]) };
}

export function parseAsset(line: string): AssetLine | null {
  const m = match(ASSET, line);
  return m ? { name: m[1]!, result: m[2]!, bytes: Number(m[3]) } : null;
}

export function parseAssetDrop(line: string): AssetDropLine | null {
  const m = match(ASSET_DROP, line);
  return m ? { names: Number(m[1]), removed: Number(m[2]) } : null;
}

/** The state of a storage line, or null for another line. */
export function parseStorage(line: string): "mounted" | "formatted" | "failed" | null {
  const m = match(STORAGE, line);
  return m ? (m[1] as "mounted" | "formatted" | "failed") : null;
}

// The provisioning lines (spec 235 AC-14). No line holds a secret, so a parser reads nothing but what is printed.
export const IDENTITY_PATTERN = /panelator identity /;
export const AUTH_PATTERN = /panelator auth /;
export const MESSAGE_PATTERN = /panelator message /;
export const CLAIM_PATTERN = /panelator claim /;
export const PORTAL_PATTERN = /panelator portal /;
export const SETUP_PATTERN = /panelator setup /;
export const BUTTON_PATTERN = /panelator button /;
export const RESET_PATTERN = /panelator reset /;

export type IdentityLine = { state: "created" | "loaded" | "replaced"; key: string } | { state: "failed" };
export type AuthLine = { key: string; bytes: number } | { state: "no-key" };
export interface MessageLine {
  type: "challenge" | "claim_code" | "claimed" | "factory_reset" | "time";
  reason: string;
}
export type PortalLine =
  | { state: "up"; ssid: string }
  | { state: "failed"; step: "wifi" | "ap" | "dns" | "http" }
  | { state: "done" | "save-failed" }
  | { state: "join-failed"; reason: "wrong-password" | "not-found" | "timeout" | "other" };
export type ButtonLine = { state: "held" } | { state: "released"; held_ms: number };
export interface ResetLine {
  source: "relay" | "button";
  nvs: "ok" | "failed";
  storage: "ok" | "failed" | "none";
  /** Least bytes of the wiping task's stack never used (spec 438 AC-3); null for a line of an image without the field. */
  stack_min: number | null;
}

const IDENTITY = /^panelator identity state=(created|loaded|replaced) key=([0-9a-f]{16})(?:\s.*)?$/;
const IDENTITY_FAILED = /^panelator identity state=failed(?:\s.*)?$/;
const AUTH = /^panelator auth key=([0-9a-f]{16}) bytes=(\d+)(?:\s.*)?$/;
const AUTH_NO_KEY = /^panelator auth state=no-key(?:\s.*)?$/;
const MESSAGE = /^panelator message type=(challenge|claim_code|claimed|factory_reset|time) state=refused reason=(\S+)(?:\s.*)?$/;
const CLAIM = /^panelator claim state=(code|claimed)(?:\s.*)?$/;
const PORTAL_UP = /^panelator portal state=up ssid=(\S+)(?:\s.*)?$/;
const PORTAL_FAILED = /^panelator portal state=failed step=(wifi|ap|dns|http)(?:\s.*)?$/;
const PORTAL_END = /^panelator portal state=(done|save-failed)(?:\s.*)?$/;
const PORTAL_JOIN = /^panelator portal state=join-failed reason=(wrong-password|not-found|timeout|other)(?:\s.*)?$/;
const SETUP = /^panelator setup screen=(none|portal|code|claimed|reset)(?:\s.*)?$/;
const BUTTON_HELD = /^panelator button state=held(?:\s.*)?$/;
const BUTTON_RELEASED = /^panelator button state=released held_ms=(\d+)(?:\s.*)?$/;
const RESET = /^panelator reset source=(relay|button) nvs=(ok|failed) storage=(ok|failed|none)(?: stack_min=(\d+))?(?!\S| stack_min=)(?:\s.*)?$/;

export function parseIdentity(line: string): IdentityLine | null {
  const m = match(IDENTITY, line);
  if (m) return { state: m[1] as "created" | "loaded" | "replaced", key: m[2]! };
  return match(IDENTITY_FAILED, line) ? { state: "failed" } : null;
}

export function parseAuth(line: string): AuthLine | null {
  const m = match(AUTH, line);
  if (m) return { key: m[1]!, bytes: Number(m[2]) };
  return match(AUTH_NO_KEY, line) ? { state: "no-key" } : null;
}

export function parseMessage(line: string): MessageLine | null {
  const m = match(MESSAGE, line);
  return m ? { type: m[1] as MessageLine["type"], reason: m[2]! } : null;
}

export function parseClaim(line: string): "code" | "claimed" | null {
  const m = match(CLAIM, line);
  return m ? (m[1] as "code" | "claimed") : null;
}

export function parsePortal(line: string): PortalLine | null {
  const up = match(PORTAL_UP, line);
  if (up) return { state: "up", ssid: up[1]! };
  const failed = match(PORTAL_FAILED, line);
  if (failed) return { state: "failed", step: failed[1] as "wifi" | "ap" | "dns" | "http" };
  const end = match(PORTAL_END, line);
  if (end) return { state: end[1] as "done" | "save-failed" };
  const join = match(PORTAL_JOIN, line);
  return join ? { state: "join-failed", reason: join[1] as "wrong-password" | "not-found" | "timeout" | "other" } : null;
}

/** The screen of a setup line, or null for another line. */
export function parseSetup(line: string): SetupScreen | null {
  const m = match(SETUP, line);
  return m ? (m[1] as SetupScreen) : null;
}

export function parseButton(line: string): ButtonLine | null {
  if (match(BUTTON_HELD, line)) return { state: "held" };
  const m = match(BUTTON_RELEASED, line);
  return m ? { state: "released", held_ms: Number(m[1]) } : null;
}

export function parseReset(line: string): ResetLine | null {
  const m = match(RESET, line);
  return m ? { source: m[1] as ResetLine["source"], nvs: m[2] as ResetLine["nvs"], storage: m[3] as ResetLine["storage"], stack_min: m[4] === undefined ? null : Number(m[4]) } : null;
}

export interface DiagHeapLine {
  internal: number;
  dma: number;
  largest: number;
}
export interface DiagClientLine {
  client: "joined" | "left";
  aid: number;
  stations: number;
}
export const DIAG_HEAP_PATTERN = /panelator portal-diag heap /;
export const DIAG_ALLOC_PATTERN = /panelator portal-diag alloc /;
export const DIAG_CLIENT_PATTERN = /panelator portal-diag client=/;
const DIAG_HEAP = /^panelator portal-diag heap internal=(\d+) dma=(\d+) largest=(\d+)$/;
const DIAG_ALLOC = /^panelator portal-diag alloc refused=(\d+) min=(\d+) max=(\d+) caps=([0-9a-f]{8})$/;
const DIAG_CLIENT = /^panelator portal-diag client=(joined|left) aid=(\d+) stations=(\d+)$/;
/** The WiFi driver's own warning and error lines, which a portal-diag image lets through (spec 280 AC-3 c). */
const DRIVER_LINE = /^[WE] \(\d+\) wifi:/;

/** The memory line of spec 280 AC-3 (a). */
export function parseDiagHeap(line: string): DiagHeapLine | null {
  const m = DIAG_HEAP.exec(line);
  return m ? { internal: Number(m[1]), dma: Number(m[2]), largest: Number(m[3]) } : null;
}

export interface DiagAllocLine {
  refused: number;
  min: number;
  max: number;
  caps: number;
}

/** The refused-allocation line of spec 294 AC-1. */
export function parseDiagAlloc(line: string): DiagAllocLine | null {
  const m = DIAG_ALLOC.exec(line);
  return m ? { refused: Number(m[1]), min: Number(m[2]), max: Number(m[3]), caps: parseInt(m[4]!, 16) } : null;
}

/** The client line of spec 280 AC-3 (b). */
export function parseDiagClient(line: string): DiagClientLine | null {
  const m = DIAG_CLIENT.exec(line);
  return m ? { client: m[1] as "joined" | "left", aid: Number(m[2]), stations: Number(m[3]) } : null;
}

/** Whether the line is a warning or an error of the WiFi driver. */
export const isDriverLine = (line: string): boolean => DRIVER_LINE.test(line);

export type ProbeOutcome = { kind: "joined"; chan: number } | { kind: "failed"; text: string } | { kind: "unlisted" };
export type BoardReason = "saw-client" | "driver" | "silent" | "no-diag";
export type Cause =
  | { cause: "open"; reason: string }
  | { cause: "adapter"; reason: string }
  | { cause: "board"; boardReason: BoardReason; reason: string };

/** The cause of a failed join (spec 280 AC-8), the rows in this order: `open`, `adapter`, `board`. */
export function causeOf(join: { step: "scan" | "join" }, probe: ProbeOutcome, board: { diag: boolean; clientJoined: number; driverLines: number }): Cause {
  if (join.step === "scan" || probe.kind === "unlisted") {
    return {
      cause: "open",
      reason: join.step === "scan"
        ? "the board's access point was not listed, so no client ever tried it and neither the adapter nor the board can be judged"
        : "the rig's network has no 2.4 GHz side to probe, so the adapter is not judged and the board stays possible",
    };
  }
  if (probe.kind === "failed") return { cause: "adapter", reason: "the adapter authenticated to no access point on 2.4 GHz, so the board is not yet judged" };
  const chan = probe.chan;
  const heard = `the adapter is heard on 2.4 GHz (channel ${chan}) and the board's access point did not take it`;
  if (!board.diag) return { cause: "board", boardReason: "no-diag", reason: `${heard}; the image has no diagnostic lines` };
  if (board.clientJoined > 0) return { cause: "board", boardReason: "saw-client", reason: `${heard}; the access point associated the client and a later step failed` };
  if (board.driverLines > 0) return { cause: "board", boardReason: "driver", reason: `${heard}; the driver warned while the client tried` };
  return { cause: "board", boardReason: "silent", reason: `${heard}; the access point printed nothing while the client tried` };
}

// The board's time (spec 247 AC-7, AC-8).
export const TIME_PATTERN = /panelator time /;
export const TZ_PATTERN = /panelator tz /;

export interface TimeLine {
  unix_ms: number;
  zone: string;
  first: boolean;
}
export interface TzLine {
  source: "relay" | "boot";
  state: "stored" | "unchanged" | "store-failed" | "refused" | "loaded" | "none" | "failed";
  zone: string;
  utc_offset_s: number;
}

const TIME = /^panelator time unix_ms=(\d+) zone=(\S+) first=([01])(?:\s.*)?$/;
const TZ = /^panelator tz source=(relay|boot) state=(stored|unchanged|store-failed|refused|loaded|none|failed) zone=(\S+) utc_offset_s=(-?\d+)(?:\s.*)?$/;

export function parseTime(line: string): TimeLine | null {
  const m = match(TIME, line);
  return m ? { unix_ms: Number(m[1]), zone: m[2]!, first: m[3] === "1" } : null;
}

export function parseTz(line: string): TzLine | null {
  const m = match(TZ, line);
  return m ? { source: m[1] as TzLine["source"], state: m[2] as TzLine["state"], zone: m[3]!, utc_offset_s: Number(m[4]) } : null;
}
