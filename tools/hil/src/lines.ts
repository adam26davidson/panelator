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
}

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
const STATUS = /^panelator status sha=(\S+) uptime_s=(\d+) resets=(-?\d+) free_heap=(\d+) free_psram=(\d+)(?: frames=(\d+) late=(\d+) fps=(\d+\.\d+) frame_us_max=(\d+))?(?:\s.*)?$/;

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
  return { ...status, frames: Number(m[6]), late: Number(m[7]), fps: Number(m[8]), frame_us_max: Number(m[9]) };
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
