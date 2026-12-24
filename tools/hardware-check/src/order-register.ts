// The private order register of spec 427: one file, read only, projected into
// the three sections of version 2 of the evidence summary.
//
// Allowlist by construction: only the keys named in spec 427 AC-3 to AC-9 are
// read. No key name and no value is copied: every word leaves through a list of
// evidence-summary.ts, a revision through a pattern, a count through a bound,
// and a day as the ten characters of a validated day. Everything else in the
// register (order numbers, prices, notes, due dates) is never read.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { parseAllDocuments } from "yaml";
import {
  ACTION_CATEGORIES, ACTION_OWNERS, ACTION_STATES, ASPECTS, BATCH_LABELS, DISPOSITIONS, EVIDENCE_KINDS, EVIDENCE_STATES,
  ISSUE_CODES, JOB_STATES, SHIPMENT_STATES,
} from "./evidence-summary.ts";
import type { IssueCode, RecordInput, RegisterInput } from "./evidence-summary.ts";

export const MAX_REGISTER_BYTES = 1048576;
export const REGISTER_SCHEMA = "panelator-hardware-register";
export const REGISTER_VERSION = 1;

const MALFORMED: RegisterInput = { ok: false, reason: "source-malformed" };
const DAY_MS = 86_400_000;
const REVISION = /^[A-Z][0-9]{1,2}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/;

type Obj = Record<string, unknown>;

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
function get(o: Obj, k: string): unknown {
  return Object.hasOwn(o, k) ? o[k] : undefined;
}
function intIn(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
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
/** A day or an instant of spec 425 AC-5; the day is the first ten characters. */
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

export function parseRegister(text: string): RegisterInput {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_REGISTER_BYTES) return MALFORMED;
    const docs = parseAllDocuments(text, { logLevel: "silent" });
    const list = Array.isArray(docs) ? docs : [docs];
    if (list.length !== 1) return MALFORMED;
    const doc = list[0]!;
    if (doc.errors.length > 0) return MALFORMED;
    return { ok: true, value: doc.toJS() as unknown };
  } catch {
    return MALFORMED;
  }
}

export function loadRegister(dir: string): RegisterInput {
  let fd: number | null = null;
  try {
    const file = `${dir}/register.yaml`;
    let st;
    try {
      st = lstatSync(file);
    } catch (e) {
      const code = (e as { code?: unknown } | null)?.code;
      return { ok: false, reason: code === "ENOENT" || code === "ENOTDIR" ? "source-missing" : "source-unreadable" };
    }
    if (!st.isFile()) return { ok: false, reason: "source-unreadable" };
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const fst = fstatSync(fd);
    if (!fst.isFile()) return { ok: false, reason: "source-unreadable" };
    if (fst.size > MAX_REGISTER_BYTES) return MALFORMED;
    const buf = Buffer.alloc(fst.size);
    let at = 0;
    while (at < buf.length) {
      const n = readSync(fd, buf, at, buf.length - at, at);
      if (n === 0) break;
      at += n;
    }
    return parseRegister(buf.subarray(0, at).toString("utf8"));
  } catch {
    return { ok: false, reason: "source-unreadable" };
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // nothing to report
      }
    }
  }
}

// ---- projection -------------------------------------------------------

interface Pkg { revision: string | null; commit: string | null; sha: string | null }
interface Attempt { pkg: string | null; replaces: string | null }
interface Best { day: number; text: string; state: string; count: number | null }

const noUnknown = <T extends string>(l: readonly T[]) => l.filter((x) => x !== "unknown");
const STATE_LISTS: Record<string, readonly string[]> = {
  disposition: noUnknown(DISPOSITIONS), "batch-label": noUnknown(BATCH_LABELS), fabrication: noUnknown(JOB_STATES),
  assembly: noUnknown(JOB_STATES), shipment: noUnknown(SHIPMENT_STATES),
};
const EVIDENCE_WORDS = noUnknown(EVIDENCE_STATES);

export interface DueRule { zone: string; hour: number }

/** The reminder day of spec 428 AC-1: the wall-clock date in the zone, or the day before until the rule's hour. */
export function reminderDay(now: Date, rule: DueRule): string {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new RangeError("now must be a valid Date");
  if (rule === null || typeof rule !== "object" || typeof rule.zone !== "string" || !Number.isInteger(rule.hour) || rule.hour < 0 || rule.hour > 23) {
    throw new RangeError("invalid due rule");
  }
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", {
      timeZone: rule.zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
    }).formatToParts(now);
  } catch {
    throw new RangeError("invalid due rule");
  }
  const n = (t: string): number => Number(parts.find((x) => x.type === t)?.value);
  const y = n("year");
  const mo = n("month");
  const d = n("day");
  const h = n("hour") % 24;
  if (![y, mo, d, h].every(Number.isInteger)) throw new RangeError("invalid due rule");
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, h >= rule.hour ? d : d - 1);
  const yy = String(dt.getUTCFullYear()).padStart(4, "0");
  return `${yy}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function projectRegister(register: RegisterInput, record: RecordInput | undefined, now: Date): RegisterInput {
  return project(register, record, now, undefined);
}

export function projectRegisterV3(register: RegisterInput, record: RecordInput | undefined, now: Date, rule: DueRule): RegisterInput {
  return project(register, record, now, rule);
}

type ListOf = (name: string) => unknown[];

/** The packages and attempts of a register and the current attempt: the last one in file order that no other replaces. */
function readAttempts(list: ListOf, idOf: (v: unknown) => string | null, issue: (c: IssueCode) => void) {
  const packages = new Map<string, Pkg>();
  for (const e of list("packages")) {
    const id = isMap(e) ? idOf(get(e, "id")) : null;
    if (!isMap(e) || id === null || packages.has(id)) {
      issue("entry-malformed");
      continue;
    }
    const rev = get(e, "revision");
    const c = get(e, "design_commit");
    const h = get(e, "gerber_sha256");
    packages.set(id, {
      revision: typeof rev === "string" && REVISION.test(rev) ? rev : null,
      commit: typeof c === "string" && COMMIT.test(c) ? c : null,
      sha: typeof h === "string" && SHA256.test(h) ? h : null,
    });
  }

  // attempts
  const attempts = new Map<string, Attempt>();
  const rawReplaces = new Map<string, unknown>();
  for (const e of list("attempts")) {
    const id = isMap(e) ? idOf(get(e, "id")) : null;
    if (!isMap(e) || id === null || attempts.has(id)) {
      issue("entry-malformed");
      continue;
    }
    const p = get(e, "package");
    const pkg = typeof p === "string" && packages.has(p) ? p : null;
    if (pkg === null) issue("unrecognized-value");
    attempts.set(id, { pkg, replaces: null });
    rawReplaces.set(id, get(e, "replaces"));
  }
  const replacedIds = new Set<string>();
  for (const [id, a] of attempts) {
    const r = rawReplaces.get(id);
    if (r === undefined || r === null) continue;
    if (typeof r === "string" && r !== id && attempts.has(r)) {
      a.replaces = r;
      replacedIds.add(r);
    } else issue("unrecognized-value");
  }
  let currentId: string | null = null;
  for (const id of attempts.keys()) if (!replacedIds.has(id)) currentId = id;
  return { packages, attempts, replacedIds, currentId };
}


const DUE_ORDER = ["unreadable", "overdue", "today", "none", "scheduled"] as const;

function project(register: RegisterInput, record: RecordInput | undefined, now: Date, rule: DueRule | undefined): RegisterInput {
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
    const issue = (c: IssueCode) => issues.set(c, (issues.get(c) ?? 0) + 1);
    const list = (name: string): unknown[] => {
      const v = get(reg, name);
      if (v === undefined) return [];
      if (!Array.isArray(v)) {
        issue("unrecognized-value");
        return [];
      }
      return v;
    };
    const idOf = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= 64 ? v : null);

    const { packages, attempts, replacedIds, currentId } = readAttempts(list, idOf, issue);

    // dated entries: observations and evidence
    const latest = new Map<string, { day: number; text: string }>();
    const byAttempt = new Map<string, Map<string, Best>>();
    const dated = (name: string, keyName: "aspect" | "kind", isEvidence: boolean) => {
      for (const e of list(name)) {
        const aid = isMap(e) ? get(e, "attempt") : undefined;
        if (!isMap(e) || typeof aid !== "string" || !attempts.has(aid)) {
          issue("entry-malformed");
          continue;
        }
        const key = get(e, keyName);
        if (!isEvidence && key === "payment") continue;
        const k = pick(isEvidence ? EVIDENCE_KINDS : ASPECTS, key);
        if (k === null) {
          issue("entry-malformed");
          continue;
        }
        const raw = get(e, "observed");
        const d = readDay(raw);
        if (d === null) {
          issue("time-malformed");
          continue;
        }
        if (d.day - today >= 2) {
          issue("time-in-future");
          continue;
        }
        const words = isEvidence ? EVIDENCE_WORDS : STATE_LISTS[k]!;
        let state = pick(words as readonly string[], get(e, "state"));
        if (state === null) {
          issue("unrecognized-value");
          state = "unknown";
        }
        let count: number | null = null;
        if (!isEvidence && (k === "fabrication" || k === "assembly")) {
          const c = get(e, "count");
          if (c !== undefined && c !== null) {
            if (intIn(c, 999)) count = c;
            else issue("unrecognized-value");
          }
        }
        let m = byAttempt.get(aid);
        if (!m) byAttempt.set(aid, (m = new Map()));
        const mk = `${isEvidence ? "e" : "o"}:${k}`;
        const prev = m.get(mk);
        if (!prev || d.day >= prev.day) m.set(mk, { day: d.day, text: d.text, state, count });
        const l = latest.get(aid);
        if (!l || d.day > l.day) latest.set(aid, { day: d.day, text: d.text });
      }
    };
    dated("observations", "aspect", false);
    dated("evidence", "kind", true);

    // receipts
    const received = new Map<string, number>();
    for (const e of list("receipts")) {
      const aid = isMap(e) ? get(e, "attempt") : undefined;
      const boards = isMap(e) ? get(e, "boards") : undefined;
      if (typeof aid !== "string" || !attempts.has(aid) || !intIn(boards, 999)) {
        issue("entry-malformed");
        continue;
      }
      received.set(aid, (received.get(aid) ?? 0) + boards);
    }

    // actions
    const open: Obj[] = [];
    const resolved: Obj[] = [];
    const reminderToday = rule === undefined ? 0 : (() => {
      const m = DAY_RE.exec(reminderDay(now, rule))!;
      return calendarDay(+m[1]!, +m[2]!, +m[3]!)!;
    })();
    for (const e of list("actions")) {
      if (!isMap(e)) {
        issue("entry-malformed");
        continue;
      }
      const state = pick(ACTION_STATES, get(e, "state"));
      const base: Obj = {
        category: pick(ACTION_CATEGORIES, get(e, "category")),
        owner: pick(ACTION_OWNERS, get(e, "owner")),
        state,
      };
      if (rule !== undefined) {
        let due = "none";
        let overdueDays: number | null = null;
        if (state !== "resolved") {
          const raw = get(e, "due_on");
          if (raw !== undefined && raw !== null) {
            const m = typeof raw === "string" ? DAY_RE.exec(raw) : null;
            const n = m ? calendarDay(+m[1]!, +m[2]!, +m[3]!) : null;
            if (n === null) {
              due = "unreadable";
              issue("time-malformed");
            } else if (n > reminderToday) due = "scheduled";
            else if (n === reminderToday) due = "today";
            else {
              due = "overdue";
              overdueDays = Math.min(reminderToday - n, 99);
            }
          }
        }
        const rawAttempt = get(e, "attempt");
        let attemptRel = "none";
        if (rawAttempt !== undefined) {
          if (typeof rawAttempt === "string" && attempts.has(rawAttempt)) attemptRel = rawAttempt === currentId ? "current" : "earlier";
          else {
            attemptRel = "unknown";
            issue("unrecognized-value");
          }
        }
        const rawReminder = get(e, "reminder");
        let reminder = "automatic";
        if (rawReminder === "manual") reminder = "manual";
        else if (rawReminder !== undefined && rawReminder !== "automatic") issue("unrecognized-value");
        Object.assign(base, { due, overdue_days: overdueDays, attempt: attemptRel, reminder });
      }
      (state === "resolved" ? resolved : open).push(base);
    }
    if (rule !== undefined) {
      const rank = (x: Obj) => DUE_ORDER.indexOf(x.due as (typeof DUE_ORDER)[number]);
      open.sort((x, y) => rank(x) - rank(y) || (x.due === "overdue" ? (y.overdue_days as number) - (x.overdue_days as number) : 0));
    }

    // the current attempt
    let current: Obj | null = null;
    let revision = "unknown";
    const units = { fabricated: null as number | null, assembled: null as number | null, received: null as number | null, installed: null };
    if (currentId !== null) {
      const a = attempts.get(currentId)!;
      const m = byAttempt.get(currentId);
      const o = (aspect: string) => m?.get(`o:${aspect}`);
      const word = <T extends string>(b: Best | undefined, fallback: T): T => (b ? (b.state as T) : fallback);
      const pkg = a.pkg === null ? undefined : packages.get(a.pkg);
      if (pkg?.revision) revision = pkg.revision;
      const proto = record && record.ok === true && isMap(record.value) ? get(record.value, "prototype") : undefined;
      let match: string = "unknown";
      if (pkg && pkg.revision && pkg.commit && pkg.sha && isMap(proto)) {
        const pr = get(proto, "revision");
        const pc = get(proto, "design_commit");
        const ph = get(proto, "gerber_sha256");
        if (typeof pr === "string" && REVISION.test(pr) && typeof pc === "string" && COMMIT.test(pc) && typeof ph === "string" && SHA256.test(ph)) {
          match = pr === pkg.revision && pc === pkg.commit && ph === pkg.sha ? "matches-record" : "differs-from-record";
        }
      }
      const evidence: Record<string, string> = {};
      for (const k of EVIDENCE_KINDS) evidence[k] = m?.get(`e:${k}`)?.state ?? "unknown";
      current = {
        disposition: word(o("disposition"), "unknown"),
        batch_label: word(o("batch-label"), "unknown"),
        fabrication: word(o("fabrication"), "unknown"),
        assembly: word(o("assembly"), "unknown"),
        shipment: word(o("shipment"), "unknown"),
        replaces_earlier: a.replaces !== null,
        package: match,
        evidence,
        observed_on: latest.get(currentId)?.text ?? null,
      };
      units.fabricated = o("fabrication")?.count ?? null;
      units.assembled = o("assembly")?.count ?? null;
      units.received = received.has(currentId) ? Math.min(received.get(currentId)!, 999) : null;
    }

    const out = [...issues.entries()]
      .sort((x, y) => ISSUE_CODES.indexOf(x[0]) - ISSUE_CODES.indexOf(y[0]))
      .map(([code, n]) => ({ code, count: Math.min(n, 999) }));
    return {
      ok: true,
      value: {
        actions: [...open, ...resolved],
        units,
        order: {
          revision,
          attempts: Math.min(attempts.size, 99),
          replaced: Math.min(replacedIds.size, 99),
          current,
          issues: out,
        },
      },
    };
  } catch {
    return MALFORMED;
  }
}

/** The current attempt of spec 427 AC-3: its id, its package's hash and whether its disposition is `cancelled`. */
export function resolveCurrentAttempt(register: RegisterInput, now: Date): { id: string; gerber_sha256: string | null; cancelled: boolean } | null {
  try {
    if (!isMap(register) || register.ok !== true || !isMap(register.value)) return null;
    const reg = register.value;
    if (get(reg, "schema") !== REGISTER_SCHEMA || get(reg, "version") !== REGISTER_VERSION) return null;
    if (!(now instanceof Date) || Number.isNaN(now.getTime())) return null;
    const today = Math.floor(now.getTime() / DAY_MS);
    const list: ListOf = (name) => {
      const v = get(reg, name);
      return Array.isArray(v) ? v : [];
    };
    const idOf = (v: unknown): string | null => (typeof v === "string" && v.length >= 1 && v.length <= 64 ? v : null);
    const { packages, attempts, currentId } = readAttempts(list, idOf, () => undefined);
    if (currentId === null) return null;
    let best: { day: number; state: string } | null = null;
    for (const e of list("observations")) {
      if (!isMap(e) || get(e, "attempt") !== currentId || get(e, "aspect") !== "disposition") continue;
      const d = readDay(get(e, "observed"));
      if (d === null || d.day - today >= 2) continue;
      const state = pick(STATE_LISTS.disposition as readonly string[], get(e, "state")) ?? "unknown";
      if (!best || d.day >= best.day) best = { day: d.day, state };
    }
    const a = attempts.get(currentId)!;
    const p = a.pkg === null ? undefined : packages.get(a.pkg);
    return { id: currentId, gerber_sha256: p?.sha ?? null, cancelled: best?.state === "cancelled" };
  } catch {
    return null;
  }
}
