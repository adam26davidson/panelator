import { record } from "../events/store.ts";
import type { HilCheckRun } from "../github/types.ts";
import { withStateLock } from "../parameters/store.ts";
import { dropUnnamed, validate } from "../schema/validate.ts";
import type { StatePaths } from "../state/paths.ts";
import { applyResult, type Applied } from "./board.ts";
import { readJson, writeJson } from "./json.ts";

export interface HilResult {
  outcome: "pass" | "fail" | "rig" | "bricked" | "absent";
  kind: "pr" | "main" | "soak";
  sha: string;
  run_id: number;
  board: { status: "ok" | "bricked" | "absent"; firmware_sha: string | null; uptime_s: number | null; resets: number | null; free_heap: number | null; free_psram: number | null };
  tests: { name: string; status: "pass" | "fail" | "skip"; duration_ms: number; message?: string; cause?: "link" }[];
  before?: { firmware_sha: string | null; resets: number | null };
  /** Spec 276 AC-6: the run's samples of the stub's connection, on a run with a relay rig. */
  link?: { samples: number; bytes_sent: number; bytes_retrans: number; rtt_ms_max: number | null; host: "wifi" | "wired" | "unknown"; rssi: number | null };
  reason?: string;
  log: string;
}

/** One entry of `firmware/hil-read.json` (AC-9). */
export interface HilRead {
  check_run_id: number; sha: string; kind: HilResult["kind"] | null; conclusion: string | null; completed_at: string;
  outcome: HilResult["outcome"] | null; firmware_sha: string | null; resets: number | null;
  before_sha?: string | null; before_resets?: number | null;
  /** Spec 361 AC-1: when GitHub accepted the chain's re-run of this result's workflow run; absent means none is known. */
  rerun_at?: string;
}

export type ParsedHil = { ok: true; result: HilResult; unread: string[] } | { ok: false; error: string };

/** The one place a HIL output is validated. Spec 423: a property the schema does not name is dropped first and listed in `unread`; what the schema names is validated as before. */
export function parseHil(text: string | null): ParsedHil {
  let data: unknown;
  try {
    data = JSON.parse(text ?? "");
  } catch (e) {
    return { ok: false, error: text ? (e as Error).message : "the check run has no output text" };
  }
  const unread = dropUnnamed("hil-result", data);
  const v = validate("hil-result", data);
  return v.ok ? { ok: true, result: data as HilResult, unread } : { ok: false, error: v.errors[0]! };
}

/** Spec 453 AC-1: the lead of the failed-check lines: one line per failed test, then the result's reason when no failed test repeats it. */
export function failureCause(parsed: ParsedHil): string {
  if (!parsed.ok) return `HIL result invalid: ${parsed.error}`;
  const failed = parsed.result.tests.filter((t) => t.status === "fail");
  const lines = failed.map((t) => `${t.name}: ${t.message ?? ""}`);
  const reason = (parsed.result as { reason?: unknown }).reason;
  if (typeof reason === "string" && reason !== "" && !failed.some((t) => t.message === reason)) lines.push(`reason: ${reason}`);
  return lines.join("\n");
}

/** AC-2: the failed-check lines of a HIL result (spec 056): the lead of spec 453 AC-1, then the last 200 lines of the console. */
export function failureLines(parsed: ParsedHil): string {
  if (!parsed.ok) return failureCause(parsed);
  const lead = failureCause(parsed);
  const tail = parsed.result.log.replace(/\n$/, "").split("\n").slice(-200);
  return (lead ? [lead, ...tail] : tail).join("\n");
}

/** Spec 405 AC-4: the names of the failed tests in the result's order, joined by `, `; null for an invalid result or none failed. */
export function failedTests(parsed: ParsedHil): string | null {
  if (!parsed.ok) return null;
  const names = parsed.result.tests.filter((t) => t.status === "fail").map((t) => t.name);
  return names.length ? names.join(", ") : null;
}

/** Spec 424 AC-1: the names of the failed tests as a list; empty for an invalid result or none failed. */
export function failedTestNames(parsed: ParsedHil): string[] {
  return parsed.ok ? parsed.result.tests.filter((t) => t.status === "fail").map((t) => t.name) : [];
}

/** The latest HIL check run of a commit, or null. */
export const latestRun = (runs: HilCheckRun[]): HilCheckRun | null => runs.reduce<HilCheckRun | null>((a, b) => (a && a.id > b.id ? a : b), null);

export const readHilReads = (p: StatePaths): Promise<HilRead[]> => readJson<HilRead[]>(p.firmwareHilRead, []);

/** Validates the changed entry, then replaces the file. Call it under the `.take` lock. */
async function writeEntries(p: StatePaths, entries: HilRead[], changed: HilRead): Promise<void> {
  const v = validate("firmware-release", changed, "hil-read");
  if (!v.ok) throw new Error(`invalid hil-read entry: ${v.errors.join("; ")}`);
  await writeJson(p.firmwareHilRead, entries);
}

/** Spec 361 AC-1: records that GitHub accepted the re-run of a read result; no other field or entry changes. */
export function recordRerun(p: StatePaths, checkRunId: number, at: Date): Promise<void> {
  return withStateLock(p.firmwareHilRead + ".take", async () => {
    const entries = await readHilReads(p).catch((e) => { throw new Error(`hil-read.json: ${(e as Error).message}`); });
    const i = entries.findIndex((e) => e.check_run_id === checkRunId);
    if (i < 0) throw new Error(`hil-read.json: no entry for check run ${checkRunId}`);
    const entry: HilRead = { ...entries[i]!, rerun_at: at.toISOString() };
    await writeEntries(p, entries.with(i, entry), entry);
  });
}

/**
 * Reads one completed HIL check run (spec 423: the `hil.result` payload names what the read dropped in `unread`, when anything was). The first read applies the result to the board (before anything else), records
 * `hil.result` and appends its entry; a later read of the same run does none of these (`seen`).
 * With `apply: false` the first read leaves the board alone (AC-6: a result whose run is being re-run after the board came back).
 */
export function takeResult(p: StatePaths, at: Date, run: HilCheckRun, ref: { sha: string; pr: number | null; issue?: number }, opts: { apply: boolean } = { apply: true }): Promise<{ parsed: ParsedHil; seen: boolean; applied: Applied | null; rerun_at: string | null }> {
  return withStateLock(p.firmwareHilRead + ".take", async () => {
    const parsed = parseHil(run.output_text);
    const entries = await readHilReads(p).catch((e) => { throw new Error(`hil-read.json: ${(e as Error).message}`); });
    const known = entries.find((e) => e.check_run_id === run.id);
    if (known) return { parsed, seen: true, applied: null, rerun_at: known.rerun_at ?? null };
    const r = parsed.ok ? parsed.result : null;
    let applied: Applied | null = null;
    if (r) {
      if (opts.apply) applied = await applyResult(p, at, new Date(run.completed_at ?? at.toISOString()), r, { check_run_id: run.id, pr: ref.pr });
      const { log: _log, ...payload } = r;
      const unread = parsed.ok ? parsed.unread : [];
      await record(p, "hil.result", at, unread.length ? { ...payload, unread } : payload, ref.issue === undefined ? {} : { issue: ref.issue });
    }
    const entry: HilRead = {
      check_run_id: run.id, sha: ref.sha, kind: r?.kind ?? null, conclusion: run.conclusion, completed_at: run.completed_at ?? at.toISOString(),
      outcome: r?.outcome ?? null, firmware_sha: r?.board.firmware_sha ?? null, resets: r?.board.resets ?? null,
      before_sha: r?.before?.firmware_sha ?? null, before_resets: r?.before?.resets ?? null,
    };
    await writeEntries(p, [...entries, entry], entry);
    return { parsed, seen: false, applied, rerun_at: null };
  });
}
