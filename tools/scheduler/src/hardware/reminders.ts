// Spec 428: the scheduler's step that reminds the maintainer, and only the
// maintainer, of outstanding hardware actions. It starts the hardware-check
// package's reminder command as a child, fences what the child prints by size,
// shape and character set, compares counts and calls the notifier it is handed.
// It imports nothing of the hardware-check package, starts no process itself
// (the starter is a dependency), reads no environment, opens no connection,
// contacts no supplier and authorizes nothing. It emits no event and files no
// issue: the notifier records its own `maintainer.contact` event.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Notifier } from "../notify/types.ts";

export const PLAN_SCHEMA = "panelator-hardware-reminder-plan";
export const PLAN_VERSION = 1;
export const MAX_PLAN_BYTES = 16384;
export const MAX_REMINDER_TEXT = 4096;
export const MAX_MARKS = 40;
export const REMINDER_TEXT_PATTERN = /^[A-Za-z0-9 .,:()'_\n-]*$/;
export const MARK_PATTERN = /^[a-z][a-z-]{0,39}(\/[a-z][a-z-]{0,39}){0,2}$/;
export const REMINDER_TIMEOUT_MS = 10_000;
export const REMINDER_INTERVAL_MS = 600_000;
export const UNAVAILABLE_AFTER_MS = 3_600_000;
export const UNAVAILABLE_REPEAT_MS = 86_400_000;
export const REMINDER_SCRIPT = "tools/hardware-check/src/action-reminders.ts";

export type UnavailableReasonKey = "no-producer" | "source-missing" | "source-unreadable" | "source-malformed" | "reader-failed" | "clock";
const tail = "Nothing is reminded until this clears, so keep your own timers. They resume by themselves and say so.";
export const UNAVAILABLE_TEXTS: Record<UnavailableReasonKey, string> = {
  "no-producer": `Hardware reminders are not running: the register has no reader. ${tail}`,
  "source-missing": `Hardware reminders are not running: the register file is missing. ${tail}`,
  "source-unreadable": `Hardware reminders are not running: the register file cannot be read. ${tail}`,
  "source-malformed": `Hardware reminders are not running: the register file is not a valid register. ${tail}`,
  "reader-failed": `Hardware reminders are not running: the reader failed. ${tail}`,
  clock: `Hardware reminders are not running: the host's clock moved back. ${tail}`,
};

export interface AcceptedPlan {
  schema: typeof PLAN_SCHEMA;
  version: 1;
  day: string;
  status: "ok" | "unavailable";
  reason: null | "no-producer" | "source-missing" | "source-unreadable" | "source-malformed";
  marks: { key: string; count: number }[];
  counts: { open: number; reminded: number; manual: number; scheduled: number; undated: number };
  actions_text: string | null;
  on_text: string | null;
}

const PLAN_KEYS = ["schema", "version", "day", "status", "reason", "marks", "counts", "actions_text", "on_text"];
const COUNT_KEYS = ["open", "reminded", "manual", "scheduled", "undated"];
const REASONS = ["no-producer", "source-missing", "source-unreadable", "source-malformed"];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameKeys = (o: Record<string, unknown>, keys: string[]) => {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
};
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
function isDay(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(0);
  d.setUTCFullYear(+m[1]!, +m[2]! - 1, +m[3]!);
  return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}
const isText = (v: unknown) => v === null || (typeof v === "string" && v.length <= MAX_REMINDER_TEXT && REMINDER_TEXT_PATTERN.test(v));

/** AC-10: the plan only for one line of JSON of the shape of section 4, `null` otherwise. */
export function acceptPlan(output: string): AcceptedPlan | null {
  try {
    if (typeof output !== "string" || Buffer.byteLength(output, "utf8") > MAX_PLAN_BYTES) return null;
    const line = output.endsWith("\n") ? output.slice(0, -1) : output;
    if (line.includes("\n") || line.includes("\r")) return null;
    const p = JSON.parse(line) as unknown;
    if (!isObj(p) || !sameKeys(p, PLAN_KEYS)) return null;
    if (p.schema !== PLAN_SCHEMA || p.version !== PLAN_VERSION || !isDay(p.day)) return null;
    if (p.status === "ok" ? p.reason !== null : !(p.status === "unavailable" && typeof p.reason === "string" && REASONS.includes(p.reason))) return null;
    if (!Array.isArray(p.marks) || p.marks.length > MAX_MARKS) return null;
    const seen = new Set<string>();
    for (const m of p.marks) {
      if (!isObj(m) || !sameKeys(m, ["key", "count"]) || typeof m.key !== "string" || !MARK_PATTERN.test(m.key) || seen.has(m.key) || !isInt(m.count, 1, 99)) return null;
      seen.add(m.key);
    }
    if (!isObj(p.counts) || !sameKeys(p.counts, COUNT_KEYS) || !COUNT_KEYS.every((k) => isInt((p.counts as Record<string, unknown>)[k], 0, 99))) return null;
    if (!isText(p.actions_text) || !isText(p.on_text)) return null;
    return p as unknown as AcceptedPlan;
  } catch {
    return null;
  }
}

// ---- the step ---------------------------------------------------------

export interface ChildRequest {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  timeoutMs: number;
  maxBytes: number;
}
export type ChildOutcome =
  | { outcome: "ok"; stdout: string }
  | { outcome: "spawn-failed" | "timeout" | "exit-nonzero" | "output-refused" };
export type ChildStarter = (req: ChildRequest) => Promise<ChildOutcome>;

export interface HardwareRemindersDeps {
  start: ChildStarter;
  node: string;
  /** Exactly PATH and HOME. */
  env: Record<string, string>;
  repoDir: string;
  block: { register_dir: string; zone: string; hour: number };
  statePath: string;
  notifier: Notifier;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
}

interface State {
  version: 1;
  on: boolean;
  day: string | null;
  marks: Record<string, number>;
  actions_sent_day: string | null;
  failing_since: string | null;
  failing_reason: UnavailableReasonKey | null;
  unavailable_sent_at: string | null;
}
const firstStart = (): State => ({ version: 1, on: false, day: null, marks: {}, actions_sent_day: null, failing_since: null, failing_reason: null, unavailable_sent_at: null });
const REASON_KEYS = Object.keys(UNAVAILABLE_TEXTS);
const isTime = (v: unknown) => v === null || (typeof v === "string" && !Number.isNaN(Date.parse(v)));

function readState(text: string): State | null {
  try {
    const s = JSON.parse(text) as unknown;
    if (!isObj(s) || s.version !== 1 || typeof s.on !== "boolean" || !(s.day === null || isDay(s.day)) || !(s.actions_sent_day === null || isDay(s.actions_sent_day))) return null;
    if (!isObj(s.marks) || !Object.entries(s.marks).every(([k, n]) => MARK_PATTERN.test(k) && isInt(n, 1, 99))) return null;
    if (!isTime(s.failing_since) || !isTime(s.unavailable_sent_at)) return null;
    if (!(s.failing_reason === null || (typeof s.failing_reason === "string" && REASON_KEYS.includes(s.failing_reason)))) return null;
    return s as unknown as State;
  } catch {
    return null;
  }
}

async function writeState(path: string, s: State): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, `${JSON.stringify(s)}\n`);
  await rename(tmp, path);
}

const ID = { issue: 0, gate: "hardware" } as const;

/** One run of the step. It never throws and never rejects. */
export async function hardwareReminders(deps: HardwareRemindersDeps): Promise<void> {
  try {
    await run(deps);
  } catch (e) {
    try {
      deps.log({ kind: "hardware-reminders-error", error: e instanceof Error ? e.message.slice(0, 200) : "error" });
    } catch {
      // nothing more can be said
    }
  }
}

async function run(d: HardwareRemindersDeps): Promise<void> {
  let state = firstStart();
  try {
    const loaded = readState(await readFile(d.statePath, "utf8"));
    if (loaded) state = loaded;
    else d.log({ kind: "hardware-reminders-state-reset", reason: "shape" });
  } catch (e) {
    if ((e as { code?: unknown } | null)?.code !== "ENOENT") d.log({ kind: "hardware-reminders-state-reset", reason: "unreadable" });
  }

  // read the plan
  let plan: AcceptedPlan | null = null;
  let failure: UnavailableReasonKey | null = null;
  let res: ChildOutcome;
  try {
    res = await d.start({
      command: d.node,
      args: [join(d.repoDir, REMINDER_SCRIPT), "--register", d.block.register_dir, "--zone", d.block.zone, "--hour", String(d.block.hour)],
      cwd: d.repoDir,
      env: d.env,
      timeoutMs: REMINDER_TIMEOUT_MS,
      maxBytes: MAX_PLAN_BYTES,
    });
  } catch {
    res = { outcome: "spawn-failed" };
  }
  if (res.outcome !== "ok") {
    d.log({ kind: "hardware-reminders-failed", reason: res.outcome });
    failure = "reader-failed";
  } else {
    plan = acceptPlan(res.stdout);
    if (plan === null) {
      d.log({ kind: "hardware-reminders-failed", reason: "output-refused" });
      failure = "reader-failed";
    } else if (plan.status === "unavailable") failure = plan.reason!;
    else if (state.day !== null && plan.day < state.day) failure = "clock";
  }
  if (failure !== null || plan === null) {
    await failed(d, state, failure ?? "reader-failed");
    return;
  }

  // a read succeeded
  const save = () => writeState(d.statePath, state);
  if (state.failing_since !== null || state.failing_reason !== null) {
    state.failing_since = null;
    state.failing_reason = null;
  }
  if (state.unavailable_sent_at !== null) await d.notifier.clear?.({ ...ID, label: "reminders-unavailable" });
  if ((!state.on || state.unavailable_sent_at !== null) && plan.on_text !== null) {
    try {
      await d.notifier.notify({ ...ID, label: "reminders-on", text: plan.on_text });
      state.on = true;
      state.unavailable_sent_at = null;
      await save();
    } catch (e) {
      d.log({ kind: "hardware-reminders-notify-failed", label: "reminders-on", error: e instanceof Error ? e.message.slice(0, 200) : "error" });
    }
  }

  const marks: Record<string, number> = Object.fromEntries(plan.marks.map((m) => [m.key, m.count]));
  const hadMarks = Object.keys(state.marks).length > 0;
  const newWork = plan.marks.some((m) => m.count > (state.marks[m.key] ?? 0));
  if (newWork) {
    await d.notifier.clear?.({ ...ID, label: "actions" });
    state.actions_sent_day = null;
  }
  state.marks = marks;
  state.day = plan.day;
  await save();
  if (!newWork && hadMarks && plan.marks.length === 0) await d.notifier.clear?.({ ...ID, label: "actions" });

  if (plan.marks.length > 0 && plan.actions_text !== null && plan.day !== state.actions_sent_day) {
    try {
      await d.notifier.notify({ ...ID, label: "actions", text: plan.actions_text });
    } catch (e) {
      d.log({ kind: "hardware-reminders-notify-failed", label: "actions", error: e instanceof Error ? e.message.slice(0, 200) : "error" });
      return;
    }
    state.actions_sent_day = plan.day;
    await save();
  }
}

async function failed(d: HardwareRemindersDeps, state: State, reason: UnavailableReasonKey): Promise<void> {
  if (!state.on && reason === "source-missing") return;
  const now = d.now().getTime();
  if (state.failing_since === null) state.failing_since = new Date(now).toISOString();
  state.failing_reason = reason;
  const since = Date.parse(state.failing_since);
  const last = state.unavailable_sent_at === null ? null : Date.parse(state.unavailable_sent_at);
  if (now - since >= UNAVAILABLE_AFTER_MS && (last === null || now - last >= UNAVAILABLE_REPEAT_MS)) {
    try {
      await d.notifier.notify({ ...ID, label: "reminders-unavailable", text: UNAVAILABLE_TEXTS[reason] });
      state.unavailable_sent_at = new Date(now).toISOString();
      await d.notifier.clear?.({ ...ID, label: "reminders-on" });
    } catch (e) {
      d.log({ kind: "hardware-reminders-notify-failed", label: "reminders-unavailable", error: e instanceof Error ? e.message.slice(0, 200) : "error" });
    }
  }
  await writeState(d.statePath, state);
}
