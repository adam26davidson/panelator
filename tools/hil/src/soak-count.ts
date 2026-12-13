// The carried count of spec 255: the unexpected resets of the last-good image across the harness's own flashes,
// kept in <cache>/soak-count.json. The firmware's count lives in NVS and every flash erases it (spec 255 section 5).
// Read and written only while the board lock is held; written to a new file and renamed over the old.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LiveBoard, type Log } from "./board.ts";
import { parseStatus, STATUS_PATTERN, type Status } from "./lines.ts";
import type { Hardware } from "./restore.ts";
import type { SerialOptions } from "./serial.ts";

/** The options of the read before a flash (spec 255 AC-3): a `reset: false` open, as a soak run's, marked so a fake can script it. */
export type BeforeReadOptions = SerialOptions & { beforeFlash: true };
export const BEFORE_READ: BeforeReadOptions = { reset: false, beforeFlash: true };

/** True when a serial open is the read before a flash. */
export function isBeforeRead(options: SerialOptions): boolean {
  return (options as Partial<BeforeReadOptions>).beforeFlash === true;
}

export interface Count {
  /** The commit of the image this counts for. */
  sha: string | null;
  /** The resets before the board's own count: an integer, -1 when unknown. */
  carried: number;
  /** The board's count at the last status line read for this image. */
  seen: number;
  /** True while the board runs that image as the harness last flashed it. */
  open: boolean;
}

/** What the file holds: nothing, something that is not a count, or a count. */
export interface Stored {
  count: Count | null;
  invalid: boolean;
}

const INVALID: Count = { sha: null, carried: -1, seen: 0, open: false };

export const countPath = (cache: string): string => join(cache, "soak-count.json");

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

export function readCount(cache: string): Stored {
  const path = countPath(cache);
  if (!existsSync(path)) return { count: null, invalid: false };
  try {
    const v = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const ok =
      typeof v === "object" && v !== null && typeof v.sha === "string" && isInt(v.carried) && v.carried >= -1 &&
      isInt(v.seen) && v.seen >= 0 && typeof v.open === "boolean";
    if (ok) return { count: { sha: v.sha as string, carried: v.carried as number, seen: v.seen as number, open: v.open as boolean }, invalid: false };
  } catch {
    // not JSON: invalid like any other content
  }
  return { count: { ...INVALID }, invalid: true };
}

export function writeCount(cache: string, count: Count): void {
  const path = countPath(cache);
  const next = `${path}.new-${process.pid}`;
  writeFileSync(next, JSON.stringify(count));
  renameSync(next, path);
}

/** AC-1: the reported count of a status line, and the count after it (seen updated, carried -1 when a flash went unaccounted). */
export function report(count: Count | null, line: { sha: string; resets: number }): { resets: number; next: Count | null } {
  if (!count || !count.open || count.sha !== line.sha) return { resets: line.resets, next: count };
  if (count.carried < 0 || line.resets < 0) return { resets: -1, next: count };
  if (line.resets < count.seen) return { resets: -1, next: { ...count, carried: -1 } };
  return { resets: count.carried + line.resets, next: { ...count, seen: line.resets } };
}

/** AC-2: the count when a passing `hil` main run stores its image as the last-good image. */
export const fresh = (sha: string): Count => ({ sha, carried: 0, seen: 0, open: true });

/** AC-2: the count when the harness has put the last-good image `commit` back on the board. */
export function reopened(stored: Stored, commit: string): Count {
  const c = stored.count;
  if (c && !stored.invalid && c.sha === commit) return { ...c, open: true, seen: 0 };
  return { sha: commit, carried: stored.invalid ? -1 : 0, seen: 0, open: true };
}

/**
 * AC-3: the count a flash writes, given the count after the before read (`count`, as `report` left it) and the
 * line read. Null when the count is not open, missing or invalid: the flash changes nothing.
 * `keepOpen` is the net-config variant, which keeps the image and so leaves a matching count open.
 */
export function closed(stored: Stored, line: Status | null, keepOpen = false): Count | null {
  const c = stored.count;
  if (!c || stored.invalid || !c.open) return null;
  const matches = line !== null && line.sha === c.sha;
  const carried = matches ? report(c, line).resets : -1;
  if (keepOpen) return matches ? { ...c, carried, seen: 0, open: true } : { ...c, carried: -1, open: false };
  return { ...c, carried, open: false };
}

/** Replaces the resets of a status line by its reported count, persisting the `seen` update (AC-1). */
export function reportStatus(cache: string, status: Status | null): Status | null {
  if (!status) return null;
  const stored = readCount(cache);
  const r = report(stored.invalid ? null : stored.count, status);
  if (r.next && r.next !== stored.count) writeCount(cache, r.next);
  return { ...status, resets: r.resets };
}

export interface BeforeRead {
  /** The line's sha and its reported count, null for both when no line arrived. */
  before: { firmware_sha: string | null; resets: number | null };
  /** Writes the closed count; call when a write to the board's flash begins. */
  commit(): void;
}

/**
 * AC-3: reads the board's status line without resetting it, until one arrives or the soak timeout passes, and works
 * out the closed count. Nothing but the `seen` update of AC-1 is written until `commit()`.
 */
export async function readBefore(
  hw: Pick<Hardware, "serial" | "clock" | "config">,
  cache: string,
  port: string,
  sha: string,
  log: Log,
  keepOpen = false,
): Promise<BeforeRead> {
  const session = await hw.serial.open(port, BEFORE_READ);
  let line: Status | null;
  try {
    const board = new LiveBoard(session, hw.clock, log, sha, hw.config);
    const text = await board.waitForLine(STATUS_PATTERN, hw.config.timeouts_s.soak * 1000);
    line = text === null ? null : parseStatus(text);
  } finally {
    await session.close();
  }
  const reported = reportStatus(cache, line);
  const next = closed(readCount(cache), line, keepOpen);
  return {
    before: { firmware_sha: line?.sha ?? null, resets: reported?.resets ?? null },
    commit: () => {
      if (next) writeCount(cache, next);
    },
  };
}
