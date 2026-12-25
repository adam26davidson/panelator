import { parseBanner, parseStatus, type Status } from "../lines.ts";
import type { HilTest, TestOutcome } from "./index.ts";

type Mode = "station" | "portal";

interface Boot {
  mode: Mode | null;
  /** The lowest min_internal of the boot's status lines, null when none carries it. */
  min: number | null;
  /** The lowest free_internal of the same lines. */
  free: number | null;
}

const lowest = (a: number | null, b: number): number => (a === null || b < a ? b : a);

/** Splits the run's lines at boot banners; lines before the first banner belong to no boot. */
function boots(lines: readonly string[], commit: string): Boot[] {
  const out: Boot[] = [];
  let current: { judged: boolean; statuses: Status[] } | null = null;
  const close = (): void => {
    if (current === null || !current.judged) return;
    const portal = current.statuses.some((s) => s.setup === "portal");
    const station = current.statuses.some((s) => s.net === "wifi" || s.net === "up");
    const mode: Mode | null = portal ? "portal" : station ? "station" : null;
    let min: number | null = null;
    let free: number | null = null;
    for (const s of current.statuses) {
      if (s.min_internal !== undefined) min = lowest(min, s.min_internal);
      if (s.free_internal !== undefined) free = lowest(free, s.free_internal);
    }
    out.push({ mode, min, free });
  };
  for (const line of lines) {
    const banner = parseBanner(line);
    if (banner) {
      close();
      current = { judged: banner.sha === commit, statuses: [] };
      continue;
    }
    if (current === null) continue;
    const status = parseStatus(line);
    if (status) current.statuses.push(status);
  }
  close();
  return out;
}

/** The internal RAM left with WiFi up, judged by each boot's low-water mark against the floor of its mode (spec 444 AC-3). Last in the suite, so that it sees every boot of the run. */
export const internalRam: HilTest = {
  name: "internal-ram",
  async run(board): Promise<TestOutcome> {
    await board.drain();
    const lines = board.lines();
    if (!lines.some((l) => parseBanner(l) !== null)) return { status: "skip", message: "no boot banner was seen" };
    const judged = boots(lines, board.commit).filter((b) => b.mode !== null);
    if (judged.length === 0) return { status: "skip", message: "no boot of the run had WiFi up" };
    const noField = judged.find((b) => b.min === null);
    if (noField) return { status: "fail", message: `the ${noField.mode} boot's status lines carry no min_internal` };
    const floors = board.config.expected.memory;
    const parts: string[] = [];
    let under = false;
    for (const mode of ["station", "portal"] as const) {
      const of = judged.filter((b) => b.mode === mode);
      if (of.length === 0) {
        parts.push(`${mode} not seen`);
        continue;
      }
      const figure = Math.min(...of.map((b) => b.min!));
      const free = Math.min(...of.map((b) => b.free ?? Number.POSITIVE_INFINITY));
      const floor = floors[`${mode}_min_internal`];
      if (figure < floor) under = true;
      parts.push(`${mode} min_internal=${figure} free_internal=${Number.isFinite(free) ? free : "unknown"} floor=${floor} boots=${of.length}`);
    }
    const message = parts.join(", ");
    return under ? { status: "fail", message: `internal RAM under the floor: ${message}` } : { status: "pass", message };
  },
};
