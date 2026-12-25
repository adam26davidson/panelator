import { lstatSync, readFileSync } from "node:fs";
import type { StatePaths } from "../state/paths.ts";

/** Spec 457 AC-9: the recovery hold. Nothing in this repository writes, renames or removes the file; an operator removes it by hand. */

export interface HoldDocument {
  format: "panelator-recovery-hold";
  version: 1;
  since: string;
  point: string;
  generation: string | null;
  checkpoint_at: string | null;
  positions: { path: string; bytes: number }[];
}

/** The status of a refused start: not 75 (the start gates' retry) and, being 78, one the unit file does not restart. */
export const HOLD_EXIT_CODE = 78;

/** True when the hold file's entry exists, whatever it is; false on ENOENT only; throws on any other error. */
export function isHeld(paths: Pick<StatePaths, "recoveryHold">): boolean {
  try {
    lstatSync(paths.recoveryHold);
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

/** A hold, or an error reading for one, counts as held. */
export function heldOrUnknown(paths: Pick<StatePaths, "recoveryHold">): boolean {
  try {
    return isHeld(paths);
  } catch {
    return true;
  }
}

export function holdExit(paths: Pick<StatePaths, "recoveryHold">): { code: number; line: string } | null {
  if (!heldOrUnknown(paths)) return null;
  return { code: HOLD_EXIT_CODE, line: `panelator-scheduler: recovery hold: ${paths.recoveryHold} exists; an operator removes it after reconciliation` };
}

const str = (v: unknown): v is string => typeof v === "string";

export function parseHold(text: string): HoldDocument | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  const want = ["format", "version", "since", "point", "generation", "checkpoint_at", "positions"];
  if (keys.length !== want.length || !want.every((k) => keys.includes(k))) return null;
  if (o.format !== "panelator-recovery-hold" || o.version !== 1 || !str(o.since) || !str(o.point)) return null;
  const gNull = o.generation === null, aNull = o.checkpoint_at === null;
  if (!(gNull || str(o.generation)) || !(aNull || str(o.checkpoint_at))) return null;
  if (!Array.isArray(o.positions)) return null;
  const positions: { path: string; bytes: number }[] = [];
  for (const p of o.positions) {
    if (typeof p !== "object" || p === null) return null;
    const q = p as Record<string, unknown>;
    if (Object.keys(q).length !== 2 || !str(q.path) || typeof q.bytes !== "number" || !Number.isInteger(q.bytes) || q.bytes < 0) return null;
    positions.push({ path: q.path, bytes: q.bytes });
  }
  if (gNull !== aNull) return null;
  if (gNull && positions.length > 0) return null;
  return { format: "panelator-recovery-hold", version: 1, since: o.since, point: o.point, generation: o.generation as string | null, checkpoint_at: o.checkpoint_at as string | null, positions };
}

/** The hold file's document, or null when it is missing, unreadable or malformed. */
export function readHold(paths: Pick<StatePaths, "recoveryHold">): HoldDocument | null {
  try {
    return parseHold(readFileSync(paths.recoveryHold, "utf8"));
  } catch {
    return null;
  }
}
