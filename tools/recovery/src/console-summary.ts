// The recovery console document (spec 476 AC-1 to AC-3). A pure function of the recovery package's own documents and a clock
// value it is given: it folds them to counts, closed words, instants and whole numbers, and nothing else. It reads no
// clock, file, environment or network, and nothing in the repository calls it until an activation the maintainer approves.
import { DRILL_EVIDENCE, OUTCOMES, ROW_STATES, SUMMARY_FORMAT } from "./drill-record.ts";
import { DUE_STATES, HEALTH_INTERVAL_S, HEALTH_REASONS, parseHealthEvent, readHealth, type HealthEvent } from "./health.ts";

export const MAX_RECOVERY_CONSOLE_BYTES = 16384;
export const CONSOLE_FORMAT = "panelator-recovery-console";
export const CONSOLE_PRIORITIES = ["critical", "standard", "other"] as const;
type Priority = (typeof CONSOLE_PRIORITIES)[number];
export const CONSOLE_CLASSES = ["critical", "standard", "other", "unclassified", "excluded"] as const;

// Lists of sibling files that import node: modules or yaml are copied here; the package's test holds them equal.
export const COVERAGE_STATES = ["unknown", "not-present", "denied", "excluded", "rebuildable", "local-copy-only", "remotely-protected", "restore-verified"] as const;
export const INVENTORY_GAP_CODES = [
  "root-missing", "root-denied", "root-not-a-directory", "root-link", "entry-limit", "depth-limit", "directory-denied", "mount-not-crossed",
  "entry-unreadable", "link-not-followed", "unclassified-entries", "root-not-named", "no-local-root", "local-copy-only", "unique-work-unmeasured", "policy-undecided",
] as const;
export const POLICY_REASON_CODES = [
  "nonconforming", "stale-evidence", "evidence-from-future", "no-evidence", "state-unsupported", "state-denied", "state-unknown", "conflicting-roots", "evidence-incomplete",
  "unknown-dataset", "unclassified-entries",
] as const;
export const POLICY_EVIDENCE = ["fresh", "stale", "future"] as const;
export const PROTECTIONS = ["versioned", "locked-governance", "locked-compliance"] as const;
export const COPIES = ["none", "same-region", "other-region"] as const;
export const BASES = ["synthetic", "measured"] as const;
export const UNAVAILABLE_REASONS = ["no-input", "invalid-input", "expired-input"] as const;
export const DECISIONS = ["proceed", "defer"] as const;

const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const MAX_LIST = 8;
const MAX_NOW_MS = Date.parse("9999-01-01T00:00:00Z");

type Obj = Record<string, unknown>;
export type Counted = Array<{ code: string; count: number }>;
export type Unavailable = { available: false; reason: (typeof UNAVAILABLE_REASONS)[number] };
export interface ConsoleSummaryInput {
  health: unknown; inventory: unknown; policy: unknown; drills: unknown; headroom: unknown; estimate: unknown;
}
export interface ConsoleSummary {
  schema: typeof CONSOLE_FORMAT; version: 1; generated_at: string; fresh_until: string;
  health: Obj; coverage: Obj; drills: Obj; capacity: Obj; cost: Obj;
}

class Invalid extends Error {}
const bad = (): never => { throw new Invalid(); };

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : bad());
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : bad());
const str = (v: unknown): string => (typeof v === "string" ? v : bad());
const bool = (v: unknown): boolean => (typeof v === "boolean" ? v : bad());
const finite = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : bad());
/** A nonnegative whole number: a fraction is cut, a value past the safe range is cut to it, a negative one is zero. */
const nat = (v: unknown): number => Math.min(MAX_SAFE, Math.max(0, Math.floor(finite(v))));
const int = (v: unknown): number => Math.min(MAX_SAFE, Math.max(-MAX_SAFE, Math.trunc(finite(v))));
const natOrNull = (v: unknown): number | null => (v === null ? null : nat(v));
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T => (typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : bad());
const at = (o: Obj, k: string): unknown => (Object.hasOwn(o, k) ? o[k] : bad());

const TIME_FORM = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DAY_FORM = /^\d{4}-\d{2}-\d{2}$/;
export const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const instant = (v: unknown): string => {
  const s = str(v);
  if (!TIME_FORM.test(s) || !Number.isFinite(Date.parse(s))) return bad();
  return s;
};
const instantOrNull = (v: unknown): string | null => (v === null ? null : instant(v));
const day = (v: unknown): string => {
  const s = str(v).slice(0, 10);
  if (!DAY_FORM.test(s) || !Number.isFinite(Date.parse(s))) return bad();
  return s;
};

const prioOf = (p: unknown): Priority => (p === "critical" || p === "standard" ? p : "other");

/** Counts of codes of a closed list; any other code is `other`; at most eight entries, `other` last. */
function counted(items: Array<{ code: unknown; count: number }>, vocabulary: readonly string[]): Counted {
  const known = new Map<string, number>();
  let other = 0;
  for (const it of items) {
    const c = Math.min(MAX_SAFE, Math.max(0, Math.floor(it.count)));
    if (c === 0) continue;
    if (typeof it.code === "string" && it.code !== "other" && vocabulary.includes(it.code)) known.set(it.code, Math.min(MAX_SAFE, (known.get(it.code) ?? 0) + c));
    else other = Math.min(MAX_SAFE, other + c);
  }
  const sorted = [...known].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  let keep = sorted.length;
  if (keep + (other > 0 ? 1 : 0) > MAX_LIST) keep = MAX_LIST - 1;
  for (const [, c] of sorted.slice(keep)) other = Math.min(MAX_SAFE, other + c);
  const out = sorted.slice(0, keep).map(([code, count]) => ({ code, count }));
  if (other > 0) out.push({ code: "other", count: other });
  return out;
}
const countedCodes = (v: unknown, vocabulary: readonly string[]): Counted => counted(arr(v).map((x) => ({ code: isObj(x) ? x.code : x, count: 1 })), vocabulary);
const countedRows = (v: unknown, vocabulary: readonly string[]): Counted =>
  counted(arr(v).map((x) => { const o = obj(x); return { code: o.code, count: nat(at(o, "count")) }; }), vocabulary);

const unavailable = (reason: Unavailable["reason"]): Unavailable => ({ available: false, reason });

function section(input: unknown, build: (v: unknown) => Obj): Obj {
  if (input === null) return unavailable("no-input");
  try { return { available: true, ...build(input) }; } catch { return unavailable("invalid-input"); }
}

// ---- health ----

function foldPriorities(by: Obj): Record<Priority, Record<string, number>> {
  const out = {} as Record<Priority, Record<string, number>>;
  for (const p of CONSOLE_PRIORITIES) out[p] = Object.fromEntries(DUE_STATES.map((s) => [s, 0]));
  for (const [k, rows] of Object.entries(by)) {
    const r = obj(rows);
    const dst = out[prioOf(k)];
    for (const s of DUE_STATES) dst[s] = Math.min(MAX_SAFE, dst[s]! + nat(at(r, s)));
  }
  return out;
}

function healthSection(input: unknown, nowMs: number): Obj {
  if (input === null) return unavailable("no-input");
  let event: HealthEvent | null = null;
  try { event = parseHealthEvent(`${JSON.stringify(input)}\n`); } catch { event = null; }
  if (event === null) return unavailable("invalid-input");
  if (!readHealth(event, nowMs).fresh) return unavailable("expired-input");
  const e = event;
  return {
    available: true, at: e.at, activation: e.activation,
    heartbeat: { state: e.heartbeat.state, last_at: e.heartbeat.last_at, silence_s: e.heartbeat.silence_s, expected_s: e.heartbeat.expected_s },
    backup: { state: e.backup.state, last_success_at: e.backup.last_success_at, by_priority: foldPriorities(e.backup.by_priority) },
    restore: {
      state: e.restore.state,
      sample: { state: e.restore.sample.state, last_real_at: e.restore.sample.last_real_at },
      full: { state: e.restore.full.state, last_real_at: e.restore.full.last_real_at },
    },
    capacity: { state: e.capacity.state, next_check_at: e.capacity.next_check_at },
    conditions: e.conditions.map((c) => ({
      code: c.code, count: c.count, total: c.total, age_s: c.age_s,
      reasons: counted(c.reasons.map((r) => ({ code: r.code, count: r.count })), HEALTH_REASONS),
    })),
  };
}

// ---- coverage ----

function policyPart(policy: unknown): Obj {
  const none = { evidence: null, ready: null, targets: null, classes: null, reasons: null };
  try {
    const p = obj(policy);
    if (p.format !== "panelator-recovery-policy-summary" || p.version !== 1) return none;
    const ev = oneOf(at(obj(at(p, "evidence")), "status"), POLICY_EVIDENCE);
    const ready = bool(at(p, "ready"));
    const targets = arr(at(p, "targets")).map((t) => {
      const o = obj(t);
      return { priority: o.priority, rpo_s: nat(at(o, "rpo_s")), rto_s: natOrNull(at(o, "rto_s")) };
    }).filter((t) => t.priority === "critical" || t.priority === "standard")
      .sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "critical" ? -1 : 1)).slice(0, 2);
    const merged = new Map<string, Record<string, number>>();
    for (const c of arr(at(p, "classes"))) {
      const o = obj(c);
      const raw = at(o, "class");
      const name = raw === "unclassified" || raw === "excluded" ? raw : prioOf(raw);
      const row = merged.get(name) ?? { datasets: 0, capture: 0, deny: 0, absent: 0, exclude: 0, bytes: 0 };
      for (const k of Object.keys(row)) row[k] = Math.min(MAX_SAFE, row[k]! + nat(at(o, k)));
      merged.set(name, row);
    }
    const classes = CONSOLE_CLASSES.filter((n) => merged.has(n)).map((n) => ({ class: n, ...merged.get(n)! }));
    const reasons = countedRows(at(p, "reasons"), POLICY_REASON_CODES);
    return { evidence: ev, ready, targets, classes, reasons };
  } catch { return none; }
}

function coverageSection(inventory: unknown, policy: unknown): Obj {
  return section(inventory, (v) => {
    const r = obj(v);
    if (r.format !== "panelator-recovery-inventory" || r.version !== 1) return bad();
    const observed = instant(at(r, "observed_at"));
    const states = Object.fromEntries(COVERAGE_STATES.map((s) => [s, 0]));
    const row = (d: unknown): void => { const s = oneOf(at(obj(d), "state"), COVERAGE_STATES); states[s] = Math.min(MAX_SAFE, states[s]! + 1); };
    for (const root of arr(at(r, "roots"))) for (const d of arr(at(obj(root), "datasets"))) row(d);
    for (const d of arr(at(r, "not_scanned"))) row(d);
    const gaps = countedCodes(at(r, "gaps"), INVENTORY_GAP_CODES);
    return { observed_at: observed, states, gaps, ...policyPart(policy) };
  });
}

// ---- drills ----

function drillEntry(s: Obj): Obj & { at: string } {
  if (s.format !== SUMMARY_FORMAT || s.version !== 1) return bad();
  const timing = obj(at(s, "timing"));
  const loss = arr(at(s, "loss")).map((l) => {
    const o = obj(l);
    return { priority: o.priority, window_s: nat(at(o, "window_s")), rpo_s: nat(at(o, "rpo_s")), met: bool(at(o, "met")) };
  }).filter((l) => l.priority === "critical" || l.priority === "standard")
    .sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "critical" ? -1 : 1)).slice(0, 2);
  const cov = obj(at(s, "coverage"));
  return {
    at: instant(at(s, "at")), evidence: oneOf(at(s, "evidence"), DRILL_EVIDENCE), outcome: oneOf(at(s, "outcome"), OUTCOMES as readonly string[]),
    fallback: bool(at(s, "fallback")), total_s: nat(at(timing, "total_s")), rto_s: natOrNull(at(timing, "rto_s")),
    rto_met: at(timing, "met") === null ? null : bool(at(timing, "met")), loss,
    coverage: Object.fromEntries(ROW_STATES.map((k) => [k, nat(at(cov, k))])),
    gaps: countedRows(at(s, "gaps"), HEALTH_REASONS),
  };
}

function drillsSection(input: unknown): Obj {
  return section(input, (v) => {
    const list = arr(v).map((x) => { const o = obj(x); return { kind: oneOf(at(o, "kind"), ["sample", "full"] as const), entry: drillEntry(o) }; });
    const newest = (kind: string): Obj | null => {
      let best: (typeof list)[number] | null = null;
      for (const x of list) if (x.kind === kind && (best === null || Date.parse(x.entry.at) > Date.parse(best.entry.at))) best = x;
      return best === null ? null : best.entry;
    };
    return { sample: newest("sample"), full: newest("full") };
  });
}

// ---- capacity ----

function capacitySection(input: unknown): Obj {
  return section(input, (v) => {
    const h = obj(v);
    if (h.format !== "panelator-recovery-headroom" || h.version !== 1) return bad();
    const est = obj(at(h, "estimate"));
    const growth = at(est, "growth");
    const vols = arr(at(h, "volumes")).map(obj);
    const free = vols.map((x) => at(x, "free_bytes")).filter((x) => x !== null).map(nat);
    const after = vols.map((x) => at(x, "after_bytes")).filter((x) => x !== null).map(nat);
    return {
      observed_at: instant(at(h, "observed_at")), decision: oneOf(at(h, "decision"), DECISIONS), next_check_at: instantOrNull(at(h, "next_check_at")),
      reasons: countedCodes(at(h, "reasons"), HEALTH_REASONS),
      source_bytes: nat(at(est, "source_bytes")), peak_bytes: nat(at(est, "peak_bytes")),
      growth_bytes_per_hour: growth === null ? null : int(at(obj(growth), "bytes_per_hour")),
      incomplete: nat(at(est, "incomplete")),
      free_bytes: free.length === 0 ? null : Math.min(...free), after_bytes: after.length === 0 ? null : Math.min(...after),
    };
  });
}

// ---- cost ----

const cents = (usd: unknown): number => Math.min(MAX_SAFE, Math.max(0, Math.round(finite(usd) * 100)));
const monthOf = (m: unknown): Obj => { const o = obj(m); return { low_cents: cents(at(o, "low")), expected_cents: cents(at(o, "expected")), high_cents: cents(at(o, "high")) }; };

function costSection(input: unknown): Obj {
  return section(input, (v) => {
    const e = obj(v);
    if (e.format !== "panelator-recovery-s3-estimate" || e.version !== 1) return bad();
    const i = obj(at(e, "inputs"));
    const months = arr(at(e, "months"));
    if (months.length === 0) return bad();
    const lock = at(i, "lock_days");
    return {
      basis: oneOf(at(e, "basis"), BASES), price_date: day(at(e, "price_date")), price_age_days: int(at(e, "price_age_days")),
      horizon_months: nat(at(i, "horizon_months")), protection: oneOf(at(i, "protection"), PROTECTIONS), copy: oneOf(at(i, "copy"), COPIES),
      lock_days: lock === null ? null : nat(lock),
      repository_bytes: nat(at(i, "repository_bytes")), added_bytes_per_day: nat(at(i, "added_bytes_per_day")),
      fits: bool(at(e, "fits")), months_within_cap: nat(at(e, "months_within_cap")), reasons: countedCodes(at(e, "reasons"), HEALTH_REASONS),
      expected_monthly_cents: cents(at(obj(at(e, "statement")), "expected_monthly_usd")),
      cap_cents: cents(at(i, "cap_usd")), committed_cents: cents(at(i, "committed_usd")),
      first_month: monthOf(months[0]), last_month: monthOf(months[months.length - 1]),
    };
  });
}

/** The recovery console document at `nowMs`. It never throws: a section it cannot read is unavailable, with a reason. */
export function consoleSummary(input: ConsoleSummaryInput, nowMs: number): ConsoleSummary {
  const now = Math.floor(Math.min(MAX_NOW_MS, Math.max(0, Number.isFinite(nowMs) ? nowMs : 0)) / 1000) * 1000;
  const i = isObj(input) ? input : ({} as Obj);
  const get = (k: string): unknown => (Object.hasOwn(i, k) && i[k] !== undefined ? i[k] : null);
  const guard = (f: () => Obj): Obj => { try { return f(); } catch { return unavailable("invalid-input"); } };
  return {
    schema: CONSOLE_FORMAT, version: 1, generated_at: iso(now), fresh_until: iso(now + 2 * HEALTH_INTERVAL_S * 1000),
    health: guard(() => healthSection(get("health"), now)),
    coverage: guard(() => coverageSection(get("inventory"), get("policy"))),
    drills: guard(() => drillsSection(get("drills"))),
    capacity: guard(() => capacitySection(get("headroom"))),
    cost: guard(() => costSection(get("estimate"))),
  };
}

export function consoleSummaryText(document: ConsoleSummary): string {
  return JSON.stringify(document);
}
