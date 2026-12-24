// The unit acceptance projection of spec 430: the lists `units`, `unit_log` and
// `acceptances` of the private register, read into counts and words for the
// `acceptance` section of version 5 of the evidence summary.
//
// Allowlist by construction: a unit id, a commit and a day are read and never
// copied. What leaves is a bounded integer, a word of a list of
// evidence-summary.ts, a boolean, a revision label, and the one day
// `current.observed_on` (the summary ages it and does not carry it). The
// function reads no file and no clock and never throws.
import {
  ACCEPTANCE_DECISIONS, ISSUE_CODES, PERIPHERALS, PLACES, POWER, RESULT_SOURCES, RESULT_STATES, UNIT_CHECKS, UNIT_CHECK_STATES,
  UNIT_EVENTS, UNIT_KINDS,
} from "./evidence-summary.ts";
import type { IssueCode, RecordInput, RegisterInput } from "./evidence-summary.ts";
import { projectRegister, REGISTER_SCHEMA, REGISTER_VERSION, resolveCurrentAttempt } from "./order-register.ts";

const MALFORMED: RegisterInput = { ok: false, reason: "source-malformed" };
const DAY_MS = 86_400_000;
const COMMIT = /^[0-9a-f]{40}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;

type Obj = Record<string, unknown>;
type Check = (typeof UNIT_CHECKS)[number];
type CheckState = (typeof UNIT_CHECK_STATES)[number];
type Place = "rig" | "bench" | "storage" | "retired" | "unassigned" | "unknown";

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
function get(o: Obj, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}
function pick<T extends string>(list: readonly T[], v: unknown): T | null {
  return typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : null;
}
function calendarDay(y: number, mo: number, d: number): number | null {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime() / DAY_MS;
}
function readDay(v: unknown): { text: string; day: number } | null {
  if (typeof v !== "string") return null;
  const d = DAY_RE.exec(v);
  if (d) {
    const n = calendarDay(+d[1]!, +d[2]!, +d[3]!);
    return n === null ? null : { text: v, day: n };
  }
  const m = INSTANT_RE.exec(v);
  if (!m || +m[4]! > 23 || +m[5]! > 59 || +m[6]! > 59) return null;
  const n = calendarDay(+m[1]!, +m[2]!, +m[3]!);
  return n === null ? null : { text: v.slice(0, 10), day: n };
}
const idOf = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= 64 ? v : null);
const cap = (n: number): number => Math.min(n, 999);

interface Unit { id: string; attempt: string; kind: "assembled" | "bare" | null }
interface Entry {
  idx: number;
  day: number;
  text: string;
  event: "result" | "rework" | "assignment";
  check: Check | null;
  state: string;
  source: string;
  power: string;
  peripherals: string[];
  firmware: boolean;
  to: Place;
}
interface Acc { idx: number; day: number; text: string; decision: string | null; by: unknown; units: unknown[] }

const later = (a: { day: number; idx: number }, b: { day: number; idx: number }) => a.day > b.day || (a.day === b.day && a.idx > b.idx);

function establishes(check: Check, e: Entry): boolean {
  const usbOrExt = e.power === "usb" || e.power === "external";
  switch (check) {
    case "inspection":
    case "fit":
    case "polarity":
      return e.source === "maintainer" && (POWER as readonly string[]).includes(e.power);
    case "power_up":
    case "electrical":
      return e.source === "maintainer" && usbOrExt;
    case "firmware":
      return (e.source === "maintainer" || e.source === "hil") && usbOrExt && e.peripherals.includes("devkit") && e.firmware;
    case "optical":
      return e.source === "maintainer" && e.power === "external" && e.peripherals.includes("devkit") && e.peripherals.includes("panel") && e.firmware;
  }
}

function checkState(check: Check, entries: Entry[], reworkAt: Entry | null): CheckState {
  let best: Entry | null = null;
  for (const e of entries) {
    if (e.event !== "result" || e.check !== check) continue;
    if (reworkAt !== null && !later(e, reworkAt)) continue;
    if (best === null || later(e, best)) best = e;
  }
  if (best === null) return "untested";
  if (best.state === "unknown" || best.state === "deferred") return best.state;
  return establishes(check, best) ? (best.state as CheckState) : "unavailable";
}

export function projectAcceptance(register: RegisterInput, record: RecordInput | undefined, now: Date): RegisterInput {
  try {
    if (!isMap(register)) return MALFORMED;
    if (register.ok === false) {
      const r = register.reason;
      return r === "source-missing" || r === "source-unreadable" || r === "source-malformed" ? { ok: false, reason: r } : MALFORMED;
    }
    if (register.ok !== true || !isMap(register.value)) return MALFORMED;
    const reg = register.value;
    if (get(reg, "schema") !== REGISTER_SCHEMA || get(reg, "version") !== REGISTER_VERSION) return MALFORMED;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return MALFORMED;
    const today = Math.floor(now.getTime() / DAY_MS);

    const issues = new Map<IssueCode, number>();
    const issue = (c: IssueCode, n = 1) => void (n > 0 && issues.set(c, (issues.get(c) ?? 0) + n));
    const list = (name: string): unknown[] => {
      const v = get(reg, name);
      if (v === undefined) return [];
      if (!Array.isArray(v)) {
        issue("unrecognized-value");
        return [];
      }
      return v;
    };

    let revision = "unknown";
    const order = projectRegister(register, record, now);
    if (order.ok === true && isMap(order.value) && isMap(order.value.order) && typeof order.value.order.revision === "string") revision = order.value.order.revision;

    // the kept attempts, as spec 427 reads them
    const attempts = new Set<string>();
    for (const e of Array.isArray(get(reg, "attempts")) ? (get(reg, "attempts") as unknown[]) : []) {
      const id = isMap(e) ? idOf(get(e, "id")) : null;
      if (id !== null && !attempts.has(id)) attempts.add(id);
    }
    const currentId = resolveCurrentAttempt(register, now)?.id ?? null;

    // units
    const units = new Map<string, Unit>();
    for (const e of list("units")) {
      const id = isMap(e) ? idOf(get(e, "id")) : null;
      const at = isMap(e) ? get(e, "attempt") : undefined;
      if (!isMap(e) || id === null || units.has(id) || typeof at !== "string" || !attempts.has(at)) {
        issue("entry-malformed");
        continue;
      }
      const kind = pick(UNIT_KINDS, get(e, "kind"));
      if (kind === null) issue("unrecognized-value");
      units.set(id, { id, attempt: at, kind });
    }

    const words = (v: unknown): string[] => {
      if (v === undefined) return [];
      if (!Array.isArray(v)) {
        issue("unrecognized-value");
        return [];
      }
      const out: string[] = [];
      for (const m of v) {
        if (pick(PERIPHERALS, m) === null) issue("unrecognized-value");
        else if (!out.includes(m as string)) out.push(m as string);
      }
      return out;
    };
    const word = <T extends string>(list_: readonly T[], v: unknown): T | "unknown" => {
      const w = pick(list_, v);
      if (w === null) {
        issue("unrecognized-value");
        return "unknown";
      }
      return w;
    };

    // the log
    const log = new Map<string, Entry[]>();
    const rawLog = list("unit_log");
    for (let idx = 0; idx < rawLog.length; idx++) {
      const e = rawLog[idx];
      const uid = isMap(e) ? get(e, "unit") : undefined;
      const event = isMap(e) ? pick(UNIT_EVENTS, get(e, "event")) : null;
      if (!isMap(e) || typeof uid !== "string" || !units.has(uid) || event === null) {
        issue("entry-malformed");
        continue;
      }
      let check: Check | null = null;
      if (event === "result") {
        check = pick(UNIT_CHECKS, get(e, "check"));
        if (check === null) {
          issue("entry-malformed");
          continue;
        }
      }
      const d = readDay(get(e, "observed"));
      if (d === null) {
        issue("time-malformed");
        continue;
      }
      if (d.day - today >= 2) {
        issue("time-in-future");
        continue;
      }
      const entry: Entry = {
        idx, day: d.day, text: d.text, event, check, state: "unknown", source: "unknown", power: "unknown", peripherals: [], firmware: false, to: "unknown",
      };
      if (event === "result") {
        entry.state = word(RESULT_STATES, get(e, "state"));
        entry.source = word(RESULT_SOURCES, get(e, "source"));
        entry.power = word(POWER, get(e, "power"));
        entry.peripherals = words(get(e, "peripherals"));
        const fw = get(e, "firmware");
        entry.firmware = typeof fw === "string" && COMMIT.test(fw);
      } else if (event === "assignment") {
        entry.to = word(PLACES, get(e, "to"));
        entry.peripherals = words(get(e, "peripherals"));
      }
      let l = log.get(uid);
      if (!l) log.set(uid, (l = []));
      l.push(entry);
    }

    // acceptances
    const accs: Acc[] = [];
    const rawAcc = list("acceptances");
    for (let idx = 0; idx < rawAcc.length; idx++) {
      const e = rawAcc[idx];
      const at = isMap(e) ? get(e, "attempt") : undefined;
      if (!isMap(e) || typeof at !== "string" || !attempts.has(at)) {
        issue("entry-malformed");
        continue;
      }
      const d = readDay(get(e, "observed"));
      if (d === null) {
        issue("time-malformed");
        continue;
      }
      if (d.day - today >= 2) {
        issue("time-in-future");
        continue;
      }
      const us = get(e, "units");
      if (us !== undefined && !Array.isArray(us)) issue("unrecognized-value");
      if (at !== currentId) continue;
      accs.push({ idx, day: d.day, text: d.text, decision: pick(ACCEPTANCE_DECISIONS, get(e, "decision")), by: get(e, "by"), units: Array.isArray(us) ? us : [] });
    }

    let otherAttempts = 0;
    for (const u of units.values()) if (u.attempt !== currentId) otherAttempts++;

    let current: Obj | null = null;
    if (currentId !== null) {
      const mine = [...units.values()].filter((u) => u.attempt === currentId);
      const assigned: Record<Place, number> = { rig: 0, bench: 0, storage: 0, retired: 0, unassigned: 0, unknown: 0 };
      const checks = Object.fromEntries(UNIT_CHECKS.map((c) => [c, Object.fromEntries(UNIT_CHECK_STATES.map((s) => [s, 0]))])) as Record<Check, Record<CheckState, number>>;
      const supports = { fit_and_polarity: false, electrical_validation: false, optical_validation: false };
      const passingIds = new Set<string>();
      let assembled = 0;
      let bare = 0;
      let reworked = 0;
      let passing = 0;
      let rigPanel: boolean | "unknown" = "unknown";
      let rigUnits = 0;
      let observed: { day: number; text: string } | null = null;
      for (const u of mine) {
        const entries = log.get(u.id) ?? [];
        let rework: Entry | null = null;
        let assignment: Entry | null = null;
        for (const e of entries) {
          if (observed === null || e.day > observed.day) observed = { day: e.day, text: e.text };
          if (e.event === "rework" && (rework === null || later(e, rework))) rework = e;
          if (e.event === "assignment" && (assignment === null || later(e, assignment))) assignment = e;
        }
        if (rework !== null) reworked++;
        const place: Place = assignment === null ? "unassigned" : assignment.to;
        assigned[place]++;
        if (place === "rig") {
          rigUnits++;
          rigPanel = assignment!.peripherals.includes("panel");
        }
        if (u.kind === "bare") bare++;
        if (u.kind !== "assembled") continue;
        assembled++;
        const st = {} as Record<Check, CheckState>;
        for (const c of UNIT_CHECKS) {
          st[c] = checkState(c, entries, rework);
          checks[c][st[c]]++;
        }
        if (UNIT_CHECKS.every((c) => st[c] === "passed")) {
          passing++;
          passingIds.add(u.id);
        }
        if (st.fit === "passed" && st.polarity === "passed") supports.fit_and_polarity = true;
        if (st.power_up === "passed" && st.electrical === "passed") supports.electrical_validation = true;
        if (st.optical === "passed") supports.optical_validation = true;
      }
      if (rigUnits !== 1) rigPanel = "unknown";

      let latestAcc: Acc | null = null;
      for (const a of accs) {
        if (latestAcc === null || later(a, latestAcc)) latestAcc = a;
        if (observed === null || a.day > observed.day) observed = { day: a.day, text: a.text };
      }
      let qualification = "not-recorded";
      let acceptedPassing = 0;
      let evidenceAfter = false;
      if (latestAcc !== null) {
        if (latestAcc.by === "maintainer" && latestAcc.decision === "accepted") qualification = "accepted";
        else if (latestAcc.by === "maintainer" && latestAcc.decision === "rejected") qualification = "rejected";
        else {
          qualification = "unknown";
          issue("unrecognized-value");
        }
        if (qualification === "accepted") {
          const named = new Set<string>();
          for (const m of latestAcc.units) if (typeof m === "string" && passingIds.has(m)) named.add(m);
          acceptedPassing = named.size;
          for (const u of mine) for (const e of log.get(u.id) ?? []) if (e.day > latestAcc.day) evidenceAfter = true;
        }
      }
      for (const c of UNIT_CHECKS) for (const s of UNIT_CHECK_STATES) checks[c][s] = cap(checks[c][s]);
      for (const k of Object.keys(assigned) as Place[]) assigned[k] = cap(assigned[k]);
      current = {
        registered: cap(mine.length), assembled: cap(assembled), bare: cap(bare), assigned, rig_panel: rigPanel, reworked: cap(reworked),
        checks, passing_units: cap(passing), supports, qualification, accepted_passing: cap(acceptedPassing),
        evidence_after_acceptance: evidenceAfter, observed_on: observed === null ? null : (observed as { text: string }).text,
      };
    }

    return {
      ok: true,
      value: {
        revision,
        other_attempts: cap(otherAttempts),
        current,
        issues: [...issues.entries()]
          .sort((x, y) => ISSUE_CODES.indexOf(x[0]) - ISSUE_CODES.indexOf(y[0]))
          .map(([code, n]) => ({ code, count: cap(n) })),
      },
    };
  } catch {
    return MALFORMED;
  }
}
