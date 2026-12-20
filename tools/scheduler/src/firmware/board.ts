import { rm } from "node:fs/promises";
import type { Notifier, NotifyResult } from "../notify/types.ts";
import { record } from "../events/store.ts";
import { withStateLock } from "../parameters/store.ts";
import { validate } from "../schema/validate.ts";
import type { StatePaths } from "../state/paths.ts";
import type { HilResult } from "./hil.ts";
import { readJson, writeJson } from "./json.ts";

export type BoardStatus = "ok" | "absent" | "bricked" | "unknown";
export interface BoardState {
  status: BoardStatus; since: string | null; reason: string | null; check_run_id: number | null; pr: number | null;
  confirmed_at: string | null; confirmed_by: "maintainer" | null;
  /** Spec 295 AC-1: the time of the observation the status rests on. */
  as_of: string | null;
}

/** What applying one HIL result did (spec 295 AC-1). */
export interface Applied { stale: boolean; did: "changed" | "as_of" | "none"; from: BoardStatus; to: BoardStatus }

/** Spec 070 section 8; the project's own steps replace these with the firmware work. */
export const RECOVERY_STEPS = [
  "1. Unplug and replug the board's USB cable.",
  "2. Hold BOOT while pressing RESET to enter download mode.",
  "3. Run the restore command the firmware work provides, which flashes the last-good image from the runner's cache.",
  "4. Wait for the boot banner on the serial console.",
  "5. Run `panelator-scheduler board back`.",
].join("\n");
const ABSENT_STEPS = "Connect the board's USB cable to the laptop.";
const CLOSING = "When the board is back, run `panelator-scheduler board back` on the laptop. Firmware work waits until then; other work continues.";
export const REMINDER_MS = 24 * 3_600_000;

const UNKNOWN: BoardState = { status: "unknown", since: null, reason: null, check_run_id: null, pr: null, confirmed_at: null, confirmed_by: null, as_of: null };

export async function readBoard(p: StatePaths): Promise<BoardState> {
  const state = await readJson<BoardState>(p.board, UNKNOWN);
  const v = validate("board-state", state);
  if (!v.ok) throw new Error(`invalid board.json: ${v.errors.join("; ")}`);
  return state.as_of === undefined ? { ...state, as_of: state.since } : state;
}

/** Whether firmware work is paused (AC-5). */
export const boardHeld = (b: Pick<BoardState, "status">): boolean => b.status === "bricked" || b.status === "absent";

/** The one writer: reads, decides and writes under a lock (the command line and the service both change the board). */
function change(p: StatePaths, at: Date, decide: (old: BoardState) => BoardState | null): Promise<BoardState> {
  return withStateLock(p.board, async () => {
    const old = await readBoard(p);
    const next = decide(old);
    if (!next || next.status === old.status) return old;
    const v = validate("board-state", next);
    if (!v.ok) throw new Error(`invalid board state: ${v.errors.join("; ")}`);
    await writeJson(p.board, next);
    await record(p, "board.changed", at, { from: old.status, to: next.status, reason: next.reason, check_run_id: next.check_run_id });
    return next;
  });
}

/** AC-4 with spec 295 AC-1: what one HIL result does to the board. `bricked` is never left here; a stale result changes nothing. */
export function applyResult(p: StatePaths, at: Date, time: Date, result: HilResult, who: { check_run_id: number; pr: number | null }): Promise<Applied> {
  return withStateLock(p.board, async (): Promise<Applied> => {
    const old = await readBoard(p);
    const t = time.toISOString();
    const stale = old.as_of !== null && time.getTime() <= Date.parse(old.as_of);
    const none: Applied = { stale, did: "none", from: old.status, to: old.status };
    if (stale || old.status === "bricked") return none;
    const status: BoardStatus | null = result.outcome === "bricked" ? "bricked" : result.outcome === "absent" ? "absent" : result.board.status === "ok" ? "ok" : null;
    if (!status) return none;
    if (status === old.status) {
      await writeJson(p.board, { ...old, as_of: t });
      return { stale, did: "as_of", from: old.status, to: status };
    }
    const next: BoardState = {
      status, since: at.toISOString(), reason: result.reason ?? `HIL result: ${status === "ok" ? "the board is seen" : status}`,
      check_run_id: who.check_run_id, pr: who.pr, confirmed_at: old.confirmed_at, confirmed_by: old.confirmed_by, as_of: t,
    };
    const v = validate("board-state", next);
    if (!v.ok) throw new Error(`invalid board state: ${v.errors.join("; ")}`);
    await writeJson(p.board, next);
    await record(p, "board.changed", at, { from: old.status, to: status, reason: next.reason, check_run_id: next.check_run_id });
    return { stale, did: "changed", from: old.status, to: status };
  });
}

/** `as_of` only moves forward. */
const later = (a: string | null, at: Date): string => (a !== null && Date.parse(a) > at.getTime() ? a : at.toISOString());

/** The `board_back` kind's write, the only way out of `bricked`. From `ok` or `unknown` nothing changes. */
export function confirmBoardBack(p: StatePaths, at: Date): Promise<{ before: BoardStatus }> {
  let before: BoardStatus = "unknown";
  return change(p, at, (old) => {
    before = old.status;
    if (!boardHeld(old)) return null;
    return { status: "ok", since: at.toISOString(), reason: "confirmed by the maintainer", check_run_id: null, pr: null, confirmed_at: at.toISOString(), confirmed_by: "maintainer", as_of: later(old.as_of, at) };
  }).then(() => ({ before }));
}

/** The `board_bricked` kind's write. */
export function markBricked(p: StatePaths, at: Date, reason: string): Promise<BoardState> {
  return change(p, at, (old) => ({ ...old, status: "bricked", since: at.toISOString(), reason, check_run_id: null, pr: null, as_of: later(old.as_of, at) }));
}

export function alertText(b: BoardState, repo: string): string {
  return [
    `The test board is ${b.status}.`,
    `Reason: ${b.reason ?? "(none given)"}`,
    ...(b.pr === null ? [] : [`PR #${b.pr}`]),
    ...(b.check_run_id === null ? [] : [`Check run: https://github.com/${repo}/runs/${b.check_run_id}`]),
    "",
    b.status === "absent" ? ABSENT_STEPS : RECOVERY_STEPS,
    "",
    CLOSING,
  ].join("\n");
}

export interface AlertDeps {
  paths: StatePaths;
  repo: string;
  now: () => Date;
  notifier: Notifier;
  log: (rec: Record<string, unknown>) => void;
}

interface Alerted { status: BoardStatus; since: string | null; alerted_at: string; reminded_at: string | null }

/** Spec 285: the message owed for the board's present state, if any (one per change, one reminder after 24 hours), told through the Notifier. */
export function sendBoardAlert(d: AlertDeps): Promise<void> {
  return withStateLock(d.paths.firmwareAlert + ".send", async () => {
    const board = await readBoard(d.paths);
    let sent = await readJson<Alerted | null>(d.paths.firmwareAlert, null);
    if (sent && !(sent.status === board.status && sent.since === board.since)) {
      // AC-5: the change the record was for has ended.
      try {
        await d.notifier.clear?.({ issue: 0, gate: "firmware", labelPrefix: "board-" });
      } catch (e) {
        d.log({ kind: "board-alert-clear-failed", error: (e as Error).message });
        return;
      }
      await rm(d.paths.firmwareAlert, { force: true });
      sent = null;
    }
    if (!boardHeld(board)) return;
    const at = d.now();
    if (sent && (sent.reminded_at || at.getTime() - Date.parse(sent.alerted_at) < REMINDER_MS)) return;
    let result: NotifyResult | void;
    try {
      result = await d.notifier.notify({ issue: 0, gate: "firmware", label: `board-${board.status}`, text: alertText(board, d.repo) });
    } catch (e) {
      d.log({ kind: "board-alert-failed", error: (e as Error).message });
      return;
    }
    if (result && result.channel === "suppressed") {
      d.log({ kind: "board-alert-unsent", status: board.status, channel: "suppressed" });
      return;
    }
    await writeJson(d.paths.firmwareAlert, sent ? { ...sent, reminded_at: at.toISOString() } : { status: board.status, since: board.since, alerted_at: at.toISOString(), reminded_at: null });
  });
}
