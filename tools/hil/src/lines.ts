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
}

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
  const m = STATUS.exec(line.replace(/\r$/, ""));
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
  return runtime;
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
