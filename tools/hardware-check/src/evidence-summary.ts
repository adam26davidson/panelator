// The hardware evidence summary of spec 425: one small, bounded object that
// later parts of the hardware lifecycle exchange instead of raw records.
//
// Allowlist by construction: `summarize` builds every field from a fixed list,
// a calendar day, an instant, a revision label or a bounded integer. It never
// copies input text, and it counts what it drops (as issues without a key name
// or a value). Only `input.now` supplies time.
//
// VERSION RULE: any change to the contract (a key, a list member, a bound, a
// format, a freshness constant) increments `VERSION` in the same pull request,
// and a reader accepts only the versions it was written for. `readSummary`
// accepts version 1 only.

export const SCHEMA = "panelator-hardware-evidence";
export const VERSION = 1;
export const WIRING_REPORT_FRESH_DAYS = 30;
export const PROTOTYPE_CHECK_FRESH_DAYS = 14;
export const HOST_PROBE_FRESH_S = 900;
export const CLOCK_SKEW_S = 120;
export const MAX_ACTIONS = 16;
export const MAX_SUMMARY_BYTES = 8192;

export const UNAVAILABLE_REASONS = ["no-producer", "source-missing", "source-unreadable", "source-malformed"] as const;
export const FRESHNESS = ["current", "stale", "unknown"] as const;
export const DEVKITS = ["ESP32-S3-N16R8", "unknown"] as const;
export const CONNECTIONS = ["usb-only", "external-power", "disconnected", "unknown"] as const;
export const OPTICAL_CHECKS = ["unavailable", "reported-available", "unknown"] as const;
export const HOSTS = ["rig-host", "cloud-runner"] as const;
export const SERIAL_STATES = ["candidate", "absent", "ambiguous", "unknown"] as const;
export const STAGES = ["design", "awaiting-manufacturer", "manufacturing", "shipped", "received", "on-hold", "cancelled", "unknown"] as const;
export const GATES = [
  "local_design_checks", "selected_bom_match", "placement_preview", "final_assembly_report",
  "j4_four_contacts_and_two_anchors", "j3_max_220C_10s_process", "manual_placement_approval",
  "receipt", "fit_and_polarity", "electrical_validation", "optical_validation",
] as const;
export const GATE_STATES = ["passed", "failed", "pending", "preliminary", "untested", "deferred", "unavailable", "unknown"] as const;
export const ACTION_CATEGORIES = ["follow-up", "hold", "investigation", "placement-review", "engineering-report-review", "receipt-check", "unit-test", "other"] as const;
export const ACTION_OWNERS = ["maintainer", "manufacturer", "shipper", "unknown"] as const;
export const ACTION_STATES = ["open", "resolved"] as const;
export const CONFLICTS = [
  "wiring-usb-only-with-attachment", "reported-usb-observed-absent", "reported-disconnected-observed-candidate",
  "host-observations-disagree", "prototype-result-before-receipt", "units-exceed-fabricated", "units-installed-exceed-received",
] as const;
export const ISSUE_SECTIONS = ["record", "reported_wiring", "host_observation", "prototype", "actions", "units"] as const;
export const ISSUE_CODES = ["field-missing", "unrecognized-value", "unknown-key", "time-malformed", "time-in-future", "entry-malformed", "truncated"] as const;

type Of<T extends readonly string[]> = T[number];
export type UnavailableReason = Of<typeof UNAVAILABLE_REASONS>;
export type Freshness = Of<typeof FRESHNESS>;
export type Conflict = Of<typeof CONFLICTS>;
export type IssueSection = Of<typeof ISSUE_SECTIONS>;
export type IssueCode = Of<typeof ISSUE_CODES>;
export type GateState = Of<typeof GATE_STATES>;
export type Tri = boolean | "unknown";

export type RecordInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInput {
  now: Date;
  record?: RecordInput;
  host_observations?: unknown;
  actions?: unknown;
  units?: unknown;
}

export interface Unavailable { status: "unavailable"; reason: UnavailableReason }

export interface ReportedWiring {
  status: "available";
  source: "maintainer" | "unknown";
  reported_on: string | null;
  age_days: number | null;
  freshness: Freshness;
  devkit: Of<typeof DEVKITS>;
  connection: Of<typeof CONNECTIONS>;
  carrier_attached: Tri;
  panel_attached: Tri;
  optical_checks: Of<typeof OPTICAL_CHECKS>;
}
export interface HostObservation {
  status: "available";
  serial: Of<typeof SERIAL_STATES>;
  freshness: Freshness;
  latest: { observed_at: string; serial: Of<typeof SERIAL_STATES>; age_s: number } | null;
  last_candidate: { observed_at: string; age_s: number } | null;
  rejected: number;
  other_host: number;
}
export interface Prototype {
  status: "available";
  revision: string;
  stage: Of<typeof STAGES>;
  checked_on: string | null;
  age_days: number | null;
  freshness: Freshness;
  requirements: { user_soldering: Tri; placements_per_board: number | null; permitted_omissions: number | null };
  gates: Record<Of<typeof GATES>, GateState>;
  gates_not_passed: number;
}
export interface Actions {
  status: "available";
  entries: { category: Of<typeof ACTION_CATEGORIES>; owner: Of<typeof ACTION_OWNERS>; state: Of<typeof ACTION_STATES> }[];
  truncated: boolean;
}
export interface Units {
  status: "available";
  fabricated: number | null;
  assembled: number | null;
  received: number | null;
  installed: number | null;
}
export interface Issue { section: IssueSection; code: IssueCode; count: number }

export interface HardwareEvidenceSummary {
  schema: typeof SCHEMA;
  version: 1;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: Actions | Unavailable;
  units: Units | Unavailable;
  conflicts: Conflict[];
  issues: Issue[];
}

// ---- helpers ----------------------------------------------------------

const DAY_MS = 86_400_000;
const REVISION = /^[A-Z][0-9]{1,2}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

type Obj = Record<string, unknown>;

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
function has(o: Obj, k: string): boolean {
  return Object.hasOwn(o, k) && o[k] !== undefined;
}
function inList<T extends readonly string[]>(list: T, v: unknown): v is T[number] {
  return typeof v === "string" && list.includes(v);
}
function utcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number | null {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, s, ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}
function parseDay(v: unknown): { text: string; day: number } | null {
  if (typeof v !== "string") return null;
  const m = DAY_RE.exec(v);
  if (!m) return null;
  const t = utcMs(+m[1]!, +m[2]!, +m[3]!);
  return t === null ? null : { text: v, day: t / DAY_MS };
}
function parseInstant(v: unknown): { text: string; ms: number } | null {
  if (typeof v !== "string") return null;
  const m = INSTANT_RE.exec(v);
  if (!m) return null;
  if (+m[4]! > 23 || +m[5]! > 59 || +m[6]! > 59) return null;
  const frac = m[7] === undefined ? 0 : +m[7].padEnd(3, "0");
  const t = utcMs(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!, frac);
  return t === null ? null : { text: new Date(t).toISOString(), ms: t };
}
function intIn(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
}

class Issues {
  private m = new Map<string, number>();
  add(section: IssueSection, code: IssueCode, n = 1): void {
    if (n <= 0) return;
    const k = `${ISSUE_SECTIONS.indexOf(section)}:${ISSUE_CODES.indexOf(code)}`;
    this.m.set(k, (this.m.get(k) ?? 0) + n);
  }
  list(): Issue[] {
    return [...this.m.entries()]
      .map(([k, n]) => {
        const [s, c] = k.split(":").map(Number) as [number, number];
        return { s, c, n };
      })
      .sort((a, b) => a.s - b.s || a.c - b.c)
      .map(({ s, c, n }) => ({ section: ISSUE_SECTIONS[s]!, code: ISSUE_CODES[c]!, count: Math.min(n, 999) }));
  }
}

function unknownKeys(o: Obj, allowed: readonly string[], section: IssueSection, issues: Issues, skipped: readonly string[] = []): void {
  let n = 0;
  for (const k of Object.keys(o)) if (!allowed.includes(k) && !skipped.includes(k)) n++;
  issues.add(section, "unknown-key", n);
}
const unavailable = (reason: UnavailableReason): Unavailable => ({ status: "unavailable", reason });

function dayField(o: Obj, key: string, now: number, window: number, section: IssueSection, issues: Issues) {
  let text: string | null = null;
  let age: number | null = null;
  if (!has(o, key)) issues.add(section, "field-missing");
  else {
    const d = parseDay(o[key]);
    if (!d) issues.add(section, "time-malformed");
    else {
      text = d.text;
      const diff = Math.floor(now / DAY_MS) - d.day;
      if (diff >= 0) age = diff;
      else if (diff === -1) age = 0;
      else issues.add(section, "time-in-future");
    }
  }
  const freshness: Freshness = age === null ? "unknown" : age <= window ? "current" : "stale";
  return { text, age, freshness };
}

function tri(o: Obj, key: string, section: IssueSection, issues: Issues, nullOk: boolean): Tri {
  if (!has(o, key)) {
    issues.add(section, "field-missing");
    return "unknown";
  }
  const v = o[key];
  if (v === true || v === false) return v;
  if (v === null && nullOk) return "unknown";
  issues.add(section, "unrecognized-value");
  return "unknown";
}
function listField<T extends readonly string[]>(o: Obj, key: string, list: T, fallback: T[number], section: IssueSection, issues: Issues): T[number] {
  if (!has(o, key)) {
    issues.add(section, "field-missing");
    return fallback;
  }
  if (inList(list, o[key])) return o[key];
  issues.add(section, "unrecognized-value");
  return fallback;
}

// ---- sections ---------------------------------------------------------

const RIG_KEYS = ["reported_on", "source", "devkit", "connection", "carrier_attached", "panel_attached"] as const;

function reportedWiring(rig: Obj, now: number, issues: Issues, conflicts: Set<Conflict>): ReportedWiring {
  const S = "reported_wiring";
  unknownKeys(rig, RIG_KEYS, S, issues);
  const day = dayField(rig, "reported_on", now, WIRING_REPORT_FRESH_DAYS, S, issues);
  const source = listField(rig, "source", ["maintainer", "unknown"] as const, "unknown", S, issues);
  const devkit = listField(rig, "devkit", DEVKITS, "unknown", S, issues);
  const connection = listField(rig, "connection", CONNECTIONS, "unknown", S, issues);
  const carrier = tri(rig, "carrier_attached", S, issues, true);
  const panel = tri(rig, "panel_attached", S, issues, true);
  const selfConflict = connection === "usb-only" && (carrier === true || panel === true);
  if (selfConflict) conflicts.add("wiring-usb-only-with-attachment");
  const optical: Of<typeof OPTICAL_CHECKS> =
    panel === false ? "unavailable" : panel === true && day.freshness === "current" && !selfConflict ? "reported-available" : "unknown";
  return {
    status: "available", source, reported_on: day.text, age_days: day.age, freshness: day.freshness,
    devkit, connection, carrier_attached: carrier, panel_attached: panel, optical_checks: optical,
  };
}

function hostObservation(list: unknown[], now: number, issues: Issues, conflicts: Set<Conflict>): HostObservation {
  const S = "host_observation";
  let rejected = 0;
  let other = 0;
  const byTime = new Map<number, Set<Of<typeof SERIAL_STATES>>>();
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isMap(e)) {
      rejected++;
      issues.add(S, "entry-malformed");
      continue;
    }
    if (has(e, "host") && e.host === "cloud-runner") {
      other++;
      continue;
    }
    const t = parseInstant(has(e, "observed_at") ? e.observed_at : undefined);
    if (!t) {
      rejected++;
      issues.add(S, "time-malformed");
    } else if (t.ms - now > CLOCK_SKEW_S * 1000) {
      rejected++;
      issues.add(S, "time-in-future");
    } else if (e.host !== "rig-host" || !has(e, "serial") || !inList(SERIAL_STATES, e.serial)) {
      rejected++;
      issues.add(S, "entry-malformed");
    } else {
      let s = byTime.get(t.ms);
      if (!s) byTime.set(t.ms, (s = new Set()));
      s.add(e.serial);
    }
  }
  const times = [...byTime.keys()].sort((a, b) => b - a);
  const ageS = (ms: number) => Math.max(0, Math.floor((now - ms) / 1000));
  const serialAt = (ms: number): Of<typeof SERIAL_STATES> => {
    const s = byTime.get(ms)!;
    return s.size === 1 ? [...s][0]! : "unknown";
  };
  let latest: HostObservation["latest"] = null;
  let freshness: Freshness = "unknown";
  let serial: Of<typeof SERIAL_STATES> = "unknown";
  if (times.length > 0) {
    const ms = times[0]!;
    if (byTime.get(ms)!.size > 1) conflicts.add("host-observations-disagree");
    latest = { observed_at: new Date(ms).toISOString(), serial: serialAt(ms), age_s: ageS(ms) };
    freshness = now - ms <= HOST_PROBE_FRESH_S * 1000 ? "current" : "stale";
    if (freshness === "current") serial = latest.serial;
  }
  let lastCandidate: HostObservation["last_candidate"] = null;
  for (const ms of times) {
    const s = byTime.get(ms)!;
    if (s.size === 1 && s.has("candidate")) {
      lastCandidate = { observed_at: new Date(ms).toISOString(), age_s: ageS(ms) };
      break;
    }
  }
  return { status: "available", serial, freshness, latest, last_candidate: lastCandidate, rejected: Math.min(rejected, 999), other_host: Math.min(other, 999) };
}

const SKIPPED_PROTOTYPE_KEYS = ["design_commit", "design_pr", "gerber_sha256", "fabrication", "assembly", "blocker", "next"] as const;
const PROTOTYPE_KEYS = ["revision", "stage", "checked_on", "requirements", "evidence"] as const;
const REQUIREMENT_KEYS = ["user_soldering", "placements_per_board", "permitted_omissions"] as const;
const EVIDENCE_WORDS = new Map<string, GateState>([
  ["passed", "passed"], ["confirmed", "passed"], ["failed", "failed"], ["pending", "pending"], ["unconfirmed", "pending"],
  ["preliminary-only", "preliminary"], ["untested", "untested"], ["deferred", "deferred"], ["unavailable", "unavailable"],
]);

function prototype(p: Obj, now: number, issues: Issues, conflicts: Set<Conflict>): Prototype {
  const S = "prototype";
  unknownKeys(p, PROTOTYPE_KEYS, S, issues, SKIPPED_PROTOTYPE_KEYS);
  const day = dayField(p, "checked_on", now, PROTOTYPE_CHECK_FRESH_DAYS, S, issues);
  let revision = "unknown";
  if (!has(p, "revision")) issues.add(S, "field-missing");
  else if (typeof p.revision === "string" && REVISION.test(p.revision)) revision = p.revision;
  else issues.add(S, "unrecognized-value");
  const stage = listField(p, "stage", STAGES, "unknown", S, issues);

  const req: Prototype["requirements"] = { user_soldering: "unknown", placements_per_board: null, permitted_omissions: null };
  if (!has(p, "requirements")) issues.add(S, "field-missing");
  else if (!isMap(p.requirements)) issues.add(S, "unrecognized-value");
  else {
    const r = p.requirements;
    unknownKeys(r, REQUIREMENT_KEYS, S, issues);
    req.user_soldering = tri(r, "user_soldering", S, issues, false);
    for (const k of ["placements_per_board", "permitted_omissions"] as const) {
      if (!has(r, k)) issues.add(S, "field-missing");
      else if (intIn(r[k], 9999)) req[k] = r[k];
      else issues.add(S, "unrecognized-value");
    }
  }

  const gates = Object.fromEntries(GATES.map((g) => [g, "unknown" as GateState])) as Prototype["gates"];
  if (!has(p, "evidence")) issues.add(S, "field-missing");
  else if (!isMap(p.evidence)) issues.add(S, "unrecognized-value");
  else {
    const ev = p.evidence;
    unknownKeys(ev, GATES, S, issues);
    for (const g of GATES) {
      if (!has(ev, g)) issues.add(S, "field-missing");
      else {
        const w = typeof ev[g] === "string" ? EVIDENCE_WORDS.get(ev[g] as string) : undefined;
        if (w) gates[g] = w;
        else issues.add(S, "unrecognized-value");
      }
    }
  }
  const results = [gates.fit_and_polarity, gates.electrical_validation, gates.optical_validation];
  if (gates.receipt !== "passed" && results.some((g) => g === "passed" || g === "failed")) conflicts.add("prototype-result-before-receipt");
  return {
    status: "available", revision, stage, checked_on: day.text, age_days: day.age, freshness: day.freshness,
    requirements: req, gates, gates_not_passed: GATES.filter((g) => gates[g] !== "passed").length,
  };
}

const ACTION_KEYS = ["category", "owner", "state"] as const;
function actions(list: unknown[], issues: Issues): Actions {
  const S = "actions";
  const entries: Actions["entries"] = [];
  let dropped = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isMap(e)) {
      issues.add(S, "entry-malformed");
      continue;
    }
    if (entries.length >= MAX_ACTIONS) {
      dropped++;
      continue;
    }
    unknownKeys(e, ACTION_KEYS, S, issues);
    const pick = <T extends readonly string[]>(k: string, l: T, fb: T[number]): T[number] => {
      if (has(e, k) && inList(l, e[k])) return e[k];
      issues.add(S, "unrecognized-value");
      return fb;
    };
    entries.push({
      category: pick("category", ACTION_CATEGORIES, "other"),
      owner: pick("owner", ACTION_OWNERS, "unknown"),
      state: pick("state", ACTION_STATES, "open"),
    });
  }
  issues.add(S, "truncated", dropped);
  return { status: "available", entries, truncated: dropped > 0 };
}

const UNIT_KEYS = ["fabricated", "assembled", "received", "installed"] as const;
function units(u: Obj, issues: Issues, conflicts: Set<Conflict>): Units {
  const S = "units";
  unknownKeys(u, UNIT_KEYS, S, issues);
  const out: Units = { status: "available", fabricated: null, assembled: null, received: null, installed: null };
  for (const k of UNIT_KEYS) {
    if (!has(u, k) || u[k] === null) continue;
    if (intIn(u[k], 999)) out[k] = u[k];
    else issues.add(S, "unrecognized-value");
  }
  const over = (a: number | null, b: number | null) => a !== null && b !== null && a > b;
  if (over(out.assembled, out.fabricated) || over(out.received, out.fabricated)) conflicts.add("units-exceed-fabricated");
  if (over(out.installed, out.received)) conflicts.add("units-installed-exceed-received");
  return out;
}

// ---- summarize --------------------------------------------------------

export function summarize(input: SummaryInput): HardwareEvidenceSummary {
  const nowDate = input?.now;
  if (!(nowDate instanceof Date) || Number.isNaN(nowDate.getTime())) throw new RangeError("now must be a valid Date");
  const now = nowDate.getTime();
  const issues = new Issues();
  const conflicts = new Set<Conflict>();

  let wiring: ReportedWiring | Unavailable;
  let proto: Prototype | Unavailable;
  const rec = input.record;
  if (rec === undefined) {
    wiring = proto = unavailable("no-producer");
  } else if (isMap(rec) && rec.ok === false && inList(["source-missing", "source-unreadable", "source-malformed"] as const, rec.reason)) {
    wiring = proto = unavailable(rec.reason);
  } else if (!isMap(rec) || rec.ok !== true || !isMap(rec.value)) {
    wiring = proto = unavailable("source-malformed");
  } else {
    const v = rec.value;
    unknownKeys(v, ["rig", "prototype"], "record", issues);
    wiring = !has(v, "rig") ? unavailable("source-missing") : !isMap(v.rig) ? unavailable("source-malformed") : reportedWiring(v.rig, now, issues, conflicts);
    proto = !has(v, "prototype") ? unavailable("source-missing") : !isMap(v.prototype) ? unavailable("source-malformed") : prototype(v.prototype, now, issues, conflicts);
  }

  const host = input.host_observations === undefined ? unavailable("no-producer")
    : Array.isArray(input.host_observations) ? hostObservation(input.host_observations, now, issues, conflicts) : unavailable("source-malformed");
  const act = input.actions === undefined ? unavailable("no-producer")
    : Array.isArray(input.actions) ? actions(input.actions, issues) : unavailable("source-malformed");
  const un = input.units === undefined ? unavailable("no-producer")
    : isMap(input.units) ? units(input.units, issues, conflicts) : unavailable("source-malformed");

  if (wiring.status === "available" && host.status === "available" && wiring.freshness === "current" && host.freshness === "current") {
    if (wiring.connection === "usb-only" && host.serial === "absent") conflicts.add("reported-usb-observed-absent");
    if (wiring.connection === "disconnected" && host.serial === "candidate") conflicts.add("reported-disconnected-observed-candidate");
  }

  return {
    schema: SCHEMA, version: 1, generated_at: nowDate.toISOString(),
    reported_wiring: wiring, host_observation: host, prototype: proto, actions: act, units: un,
    conflicts: CONFLICTS.filter((c) => conflicts.has(c)), issues: issues.list(),
  };
}

// ---- readSummary ------------------------------------------------------

function exact(o: Obj, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
}
const isTri = (v: unknown) => v === true || v === false || v === "unknown";
const isAge = (v: unknown) => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const isDayOrNull = (v: unknown) => v === null || parseDay(v) !== null;
const isInstant = (v: unknown) => typeof v === "string" && parseInstant(v)?.text === v;

function section(v: unknown, check: (o: Obj) => boolean): boolean {
  if (!isMap(v)) return false;
  if (v.status === "unavailable") return exact(v, ["status", "reason"]) && inList(UNAVAILABLE_REASONS, v.reason);
  return v.status === "available" && check(v);
}

const checkers: Record<string, (o: Obj) => boolean> = {
  reported_wiring: (o) =>
    exact(o, ["status", "source", "reported_on", "age_days", "freshness", "devkit", "connection", "carrier_attached", "panel_attached", "optical_checks"]) &&
    (o.source === "maintainer" || o.source === "unknown") && isDayOrNull(o.reported_on) && isAge(o.age_days) &&
    inList(FRESHNESS, o.freshness) && inList(DEVKITS, o.devkit) && inList(CONNECTIONS, o.connection) &&
    isTri(o.carrier_attached) && isTri(o.panel_attached) && inList(OPTICAL_CHECKS, o.optical_checks),
  host_observation: (o) => {
    if (!exact(o, ["status", "serial", "freshness", "latest", "last_candidate", "rejected", "other_host"])) return false;
    const l = o.latest;
    const c = o.last_candidate;
    const latestOk = l === null || (isMap(l) && exact(l, ["observed_at", "serial", "age_s"]) && isInstant(l.observed_at) && inList(SERIAL_STATES, l.serial) && isAge(l.age_s) && l.age_s !== null);
    const candOk = c === null || (isMap(c) && exact(c, ["observed_at", "age_s"]) && isInstant(c.observed_at) && isAge(c.age_s) && c.age_s !== null);
    return latestOk && candOk && inList(SERIAL_STATES, o.serial) && inList(FRESHNESS, o.freshness) && intIn(o.rejected, 999) && intIn(o.other_host, 999);
  },
  prototype: (o) => {
    if (!exact(o, ["status", "revision", "stage", "checked_on", "age_days", "freshness", "requirements", "gates", "gates_not_passed"])) return false;
    const r = o.requirements;
    const g = o.gates;
    return (o.revision === "unknown" || (typeof o.revision === "string" && REVISION.test(o.revision))) &&
      inList(STAGES, o.stage) && isDayOrNull(o.checked_on) && isAge(o.age_days) && inList(FRESHNESS, o.freshness) &&
      isMap(r) && exact(r, REQUIREMENT_KEYS) && isTri(r.user_soldering) &&
      (r.placements_per_board === null || intIn(r.placements_per_board, 9999)) &&
      (r.permitted_omissions === null || intIn(r.permitted_omissions, 9999)) &&
      isMap(g) && exact(g, GATES) && GATES.every((k) => inList(GATE_STATES, g[k])) && intIn(o.gates_not_passed, 11);
  },
  actions: (o) =>
    exact(o, ["status", "entries", "truncated"]) && typeof o.truncated === "boolean" && Array.isArray(o.entries) && o.entries.length <= MAX_ACTIONS &&
    o.entries.every((e: unknown) => isMap(e) && exact(e, ACTION_KEYS) && inList(ACTION_CATEGORIES, e.category) && inList(ACTION_OWNERS, e.owner) && inList(ACTION_STATES, e.state)),
  units: (o) => exact(o, ["status", ...UNIT_KEYS]) && UNIT_KEYS.every((k) => o[k] === null || intIn(o[k], 999)),
};

function increasing(idx: number[]): boolean {
  return idx.every((x, i) => x >= 0 && (i === 0 || x > idx[i - 1]!));
}

export function readSummary(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummary }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION && isInstant(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "actions", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS.indexOf(c as Conflict) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS.indexOf(i.section as IssueSection) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummary } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
