// The carried soak count (spec 255 AC-1 to AC-3): the unexpected resets of the board's last-good image, kept in
// <cache>/soak-count.json across the harness's flashes, which erase the count the firmware keeps in NVS. The functions
// over the count are pure; read and write are the two file operations. The caller holds the board lock (spec 106 AC-9).
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Count {
  /** The commit of the image the count is for. */
  sha: string | null;
  /** The resets before the image's current run on the board; -1 when not known. */
  carried: number;
  /** The board's count at the last status line read for this image. */
  seen: number;
  /** True while the board runs the image as the harness last flashed it. */
  open: boolean;
}

/** What the file holds: nothing, something that is not a count, or a count. */
export type Loaded = { state: "missing" } | { state: "invalid" } | { state: "ok"; count: Count };

/** The fields of a status line the count needs. */
export interface Line {
  sha: string;
  resets: number;
}

export const countPath = (cache: string): string => join(cache, "soak-count.json");

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export function readCount(cache: string): Loaded {
  let text: string;
  try {
    text = readFileSync(countPath(cache), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: "missing" };
    return { state: "invalid" };
  }
  try {
    const o: unknown = JSON.parse(text);
    if (typeof o !== "object" || o === null || Array.isArray(o)) return { state: "invalid" };
    const c = o as Record<string, unknown>;
    if (
      (c.sha === null || typeof c.sha === "string") && isInt(c.carried) && c.carried >= -1 && isInt(c.seen) && c.seen >= 0 &&
      typeof c.open === "boolean" && Object.keys(c).length === 4
    ) {
      return { state: "ok", count: { sha: c.sha, carried: c.carried, seen: c.seen, open: c.open } };
    }
  } catch {
    // not JSON
  }
  return { state: "invalid" };
}

/** Writes to a new file, then renames it over the old. */
export function writeCount(cache: string, count: Count): void {
  mkdirSync(cache, { recursive: true });
  const next = join(cache, `soak-count.json.new-${process.pid}`);
  try {
    writeFileSync(next, JSON.stringify(count));
    renameSync(next, countPath(cache));
  } finally {
    rmSync(next, { force: true });
  }
}

/**
 * The reported count of a status line (AC-1) and the count to write, null when the file is to stay as it is.
 * Only an open count of the line's own commit adjusts the board's count.
 */
export function report(loaded: Loaded, line: Line): { resets: number; next: Count | null } {
  const c = loaded.state === "ok" ? loaded.count : null;
  if (!c || !c.open || c.sha !== line.sha) return { resets: line.resets, next: null };
  const carried = line.resets < c.seen ? -1 : c.carried;
  // `seen` is nonnegative even when a board reports its own count as unknown. Still remember every valid read,
  // including when carried is already -1; an unexplained fall (a negative count included) makes carried unknown.
  const seen = line.resets < 0 ? c.seen : line.resets;
  const next = carried === c.carried && seen === c.seen ? null : { ...c, carried, seen };
  return { resets: carried < 0 || line.resets < 0 ? -1 : carried + line.resets, next };
}

/** AC-2, a passing `main` run's image stored as the last-good image. */
export function openNew(sha: string): Count {
  return { sha, carried: 0, seen: 0, open: true };
}

/** AC-2, a flash-back or a restore of the last-good image of commit `sha`. */
export function openBack(loaded: Loaded, sha: string): Count {
  const c = loaded.state === "ok" ? loaded.count : null;
  if (c && c.sha === sha) return { ...c, open: true, seen: 0 };
  return { sha, carried: loaded.state === "invalid" ? -1 : 0, seen: 0, open: true };
}

/** AC-3, the write that begins a flash: null when the count is not open, missing or invalid. */
export function closeBefore(loaded: Loaded, line: Line | null): Count | null {
  if (loaded.state !== "ok" || !loaded.count.open) return null;
  const c = loaded.count;
  if (line && line.sha === c.sha) return { ...c, carried: report(loaded, line).resets, open: false };
  return { ...c, carried: -1, open: false };
}

/** AC-3, the `net-config` command's write: the same image runs on, its own count restarting at 0. */
export function closeNetConfig(loaded: Loaded, line: Line | null): Count | null {
  if (loaded.state !== "ok" || !loaded.count.open) return null;
  const c = loaded.count;
  if (line && line.sha === c.sha) return { ...c, carried: report(loaded, line).resets, seen: 0, open: true };
  return { ...c, carried: -1, seen: 0, open: false };
}

/**
 * The status line with `resets` as the carried count reports it (AC-1); the file is updated when its `seen` or `carried`
 * moves. The caller holds the board lock.
 */
export function reported<T extends Line>(cache: string, status: T | null): T | null {
  if (!status) return null;
  const r = report(readCount(cache), status);
  if (r.next) writeCount(cache, r.next);
  return r.resets === status.resets ? status : { ...status, resets: r.resets };
}
