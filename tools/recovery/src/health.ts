// The recovery health model (spec 472 AC-1 to AC-10). It judges values and a clock value it is given and returns one
// bounded, sanitized event. It reads no clock and no file, starts nothing, and nothing in this package calls it.
// The word that turns notices on, `enabled`, is only ever given by a caller: nothing here produces it.
import { GAP_VOCABULARY, type DrillRecord } from "./drill-record.ts";
import { drillReadiness, type Readiness } from "./drill-readiness.ts";
import { due, type DueState, type RunLine } from "./schedule.ts";

export const HEALTH_FORMAT = "panelator-recovery-health";
export const HEALTH_INTERVAL_S = 3600;
export const HEARTBEAT_MISSES = 2;
const MAX_REASONS = 8;
const FUTURE_SLACK_S = 300;

export type Activation = "never-enabled" | "test" | "enabled";
export const ACTIVATIONS: readonly Activation[] = ["never-enabled", "test", "enabled"];
export type AreaState = "disabled" | "test" | "unknown" | "never-run" | "stale" | "partial" | "unhealthy" | "current" | "verified";
export type Area = "evidence" | "heartbeat" | "backup" | "restore" | "capacity";

/** The thirteen codes, in the order of the notice table (AC-11). */
export const HEALTH_CONDITIONS = Object.freeze([
  "evidence-missing", "never-run", "heartbeat-missing", "backup-stale", "backup-never", "backup-failing", "backup-partial",
  "restore-failed", "restore-partial", "restore-stale", "restore-never", "capacity-deferred", "capacity-cost",
] as const);
export type ConditionCode = (typeof HEALTH_CONDITIONS)[number];

export const CONDITION_AREA: Readonly<Record<ConditionCode, Area>> = Object.freeze({
  "evidence-missing": "evidence", "never-run": "heartbeat", "heartbeat-missing": "heartbeat",
  "backup-stale": "backup", "backup-never": "backup", "backup-failing": "backup", "backup-partial": "backup",
  "restore-failed": "restore", "restore-partial": "restore", "restore-stale": "restore", "restore-never": "restore",
  "capacity-deferred": "capacity", "capacity-cost": "capacity",
});

/** Every reason code an input may carry into an event; anything else is counted under `other` (AC-8). */
export const HEALTH_REASONS: readonly string[] = Object.freeze([
  ...GAP_VOCABULARY,
  // the reasons of AC-7
  "runs", "captures", "drills", "headroom", "estimate", "no-schedule", "future",
  // assess of spec 441
  "path-link", "path-not-a-directory", "path-missing", "path-denied", "path-unreadable",
  "estimate-incomplete", "scratch-bound-exceeded", "reading-missing", "volume-low", "peak-exceeds-headroom", "pressure",
  // a run line of spec 449's capture
  "scratch-limit", "staging-write-failed",
  "source-changed", "source-missing", "source-denied", "entry-limit", "depth-limit", "source-busy", "snapshot-invalid",
  // estimate of spec 456
  "cap-zero", "over-cap", "over-cap-within-horizon", "prices-stale", "basis-synthetic",
]);
const KNOWN = new Set(HEALTH_REASONS);

export interface HealthCapture { dataset: string; priority: string; interval_s: number | null; rpo_s: number }
export interface HealthInput {
  activation: string;
  policy: { priorities: Record<string, unknown>; evidence: { max_future_s: number } };
  captures: HealthCapture[] | null;
  runs: RunLine[] | null;
  drills: DrillRecord[] | null;
  headroom: { decision: string; reasons: string[]; next_check_at: string | null } | null;
  estimate: { fits: boolean; reasons: string[] } | null;
}

export interface ReasonCount { code: string; count: number }
export interface Condition {
  code: ConditionCode; area: Area; count: number; total: number; age_s: number | null;
  by_priority: Record<string, number>; reasons: ReasonCount[];
}
export interface KindHealth { state: AreaState; last_real_at: string | null }
export type PriorityRows = Record<DueState, number>;
export interface HealthEvent {
  format: typeof HEALTH_FORMAT; version: 1; at: string; fresh_until: string; activation: Activation; state: AreaState;
  heartbeat: { state: AreaState; last_at: string | null; silence_s: number | null; expected_s: number | null };
  backup: { state: AreaState; last_success_at: string | null; by_priority: Record<string, PriorityRows> };
  restore: { state: AreaState; sample: KindHealth; full: KindHealth };
  capacity: { state: AreaState; next_check_at: string | null };
  conditions: Condition[];
}

export const DUE_STATES: readonly DueState[] = ["on-creation", "never-run", "overdue", "due", "current"];
export const AREA_STATES: readonly AreaState[] = ["disabled", "test", "unknown", "never-run", "stale", "partial", "unhealthy", "current", "verified"];
const STATES = AREA_STATES;
const PRECEDENCE: readonly AreaState[] = ["unhealthy", "unknown", "never-run", "partial", "stale", "test", "disabled"];
const PRIORITY_KEY = /^[a-z][a-z0-9-]{0,31}$/;
const TIME_FORM = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const isTime = (v: unknown): v is string => typeof v === "string" && TIME_FORM.test(v) && Number.isFinite(Date.parse(v));
const nat = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const msOf = (s: unknown): number => (typeof s === "string" ? Date.parse(s) : Number.NaN);
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const toActivation = (a: unknown): Activation => (a === "enabled" || a === "test" ? a : "never-enabled");

/** Counts of codes of the closed list; every other code is `other`, at most eight entries, `other` last (AC-8). */
function tally(items: Array<{ code: unknown; count: number }>): ReasonCount[] {
  const known = new Map<string, number>();
  let other = 0;
  for (const it of items) {
    const c = nat(it.count);
    if (c === 0) continue;
    if (typeof it.code === "string" && KNOWN.has(it.code)) known.set(it.code, (known.get(it.code) ?? 0) + c);
    else other += c;
  }
  const sorted = [...known].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]));
  let keep = sorted.length;
  if (keep + (other > 0 ? 1 : 0) > MAX_REASONS) keep = MAX_REASONS - 1;
  for (const [, c] of sorted.slice(keep)) other += c;
  const out = sorted.slice(0, keep).map(([code, count]) => ({ code, count }));
  if (other > 0) out.push({ code: "other", count: other });
  return out;
}
const tallyStrings = (v: unknown): ReasonCount[] => tally(Array.isArray(v) ? v.map((code) => ({ code, count: 1 })) : []);

const first = (states: AreaState[], order: readonly AreaState[]): AreaState | null => order.find((s) => states.includes(s)) ?? null;

function disabledEvent(at: number): HealthEvent {
  return {
    format: HEALTH_FORMAT, version: 1, at: iso(at), fresh_until: iso(at + 2 * HEALTH_INTERVAL_S * 1000), activation: "never-enabled", state: "disabled",
    heartbeat: { state: "disabled", last_at: null, silence_s: null, expected_s: null },
    backup: { state: "disabled", last_success_at: null, by_priority: {} },
    restore: { state: "disabled", sample: { state: "disabled", last_real_at: null }, full: { state: "disabled", last_real_at: null } },
    capacity: { state: "disabled", next_check_at: null },
    conditions: [],
  };
}

export function assessHealth(input: HealthInput, nowMs: number): HealthEvent {
  const now = Math.floor(nowMs / 1000) * 1000;
  const activation = toActivation(input?.activation);
  const event = disabledEvent(now);
  if (activation === "never-enabled") return event;
  event.activation = activation;

  const { policy } = input;
  const bucket = (p: unknown): string => (typeof p === "string" && PRIORITY_KEY.test(p) && Object.hasOwn(policy.priorities ?? {}, p) ? p : "other");
  const futureMs = now + nat(policy.evidence?.max_future_s) * 1000;
  const captures = Array.isArray(input.captures) ? input.captures : null;
  const runs = Array.isArray(input.runs) ? input.runs : null;
  const drills = Array.isArray(input.drills) ? input.drills : null;
  const headroom = input.headroom ?? null;
  const estimate = input.estimate ?? null;
  const conditions = new Map<ConditionCode, Condition>();
  const add = (code: ConditionCode, c: Partial<Condition>): void => {
    conditions.set(code, { code, area: CONDITION_AREA[code], count: 0, total: 0, age_s: null, by_priority: {}, reasons: [], ...c });
  };

  // evidence (AC-7)
  const lines = (runs ?? []).filter((l) => Number.isFinite(msOf(l.ended_at))).sort((a, b) => msOf(a.ended_at) - msOf(b.ended_at));
  const schedule = captures === null ? [] : captures.filter((c) => c.interval_s !== null);
  const missing: string[] = [];
  if (runs === null) missing.push("runs");
  if (captures === null) missing.push("captures");
  if (drills === null) missing.push("drills");
  if (headroom === null) missing.push("headroom");
  if (estimate === null) missing.push("estimate");
  if (captures !== null && schedule.length === 0) missing.push("no-schedule");
  const futureLine = lines.some((l) => msOf(l.ended_at) > futureMs);
  const futureRecord = (drills ?? []).some((r) => msOf(r.at) > futureMs);
  if (futureLine || futureRecord) missing.push("future");
  if (missing.length > 0) add("evidence-missing", { count: missing.length, total: 7, reasons: tallyStrings(missing) });

  const hbUnknown = runs === null || captures === null || schedule.length === 0 || futureLine;
  const restoreUnknown = drills === null || futureRecord;
  const capUnknown = runs === null || headroom === null || estimate === null;

  // heartbeat and backups (AC-3, AC-4)
  if (hbUnknown) {
    event.heartbeat.state = "unknown";
    event.backup.state = "unknown";
  } else {
    const caps = captures!;
    const expected = Math.min(...schedule.map((c) => c.interval_s as number));
    event.heartbeat.expected_s = nat(expected);
    const newest = lines[lines.length - 1];
    if (newest === undefined) {
      event.heartbeat.state = "never-run";
      add("never-run", { count: 1, total: 1 });
    } else {
      event.heartbeat.last_at = iso(msOf(newest.ended_at));
      const silence = Math.max(0, Math.floor((now - msOf(newest.ended_at)) / 1000));
      event.heartbeat.silence_s = silence;
      if (silence > HEARTBEAT_MISSES * expected) {
        event.heartbeat.state = "stale";
        add("heartbeat-missing", { count: Math.floor(silence / expected), total: 0, age_s: silence });
      } else event.heartbeat.state = "current";
    }

    const rows = due(caps.map((c) => ({ dataset: c.dataset, interval_s: c.interval_s, rpo_s: c.rpo_s })), lines, now);
    const byPrio: Record<string, PriorityRows> = {};
    const pick = (pred: (s: DueState) => boolean): Record<string, number> => {
      const o: Record<string, number> = {};
      rows.forEach((r, i) => { if (caps[i]!.interval_s !== null && pred(r.state)) { const k = bucket(caps[i]!.priority); o[k] = (o[k] ?? 0) + 1; } });
      return o;
    };
    rows.forEach((r, i) => {
      const k = bucket(caps[i]!.priority);
      byPrio[k] ??= { "on-creation": 0, "never-run": 0, overdue: 0, due: 0, current: 0 };
      byPrio[k]![r.state]++;
    });
    event.backup.by_priority = byPrio;
    let lastOk: string | null = null;
    for (const l of lines) if (l.outcome === "stored" && l.checkpoint !== null && (lastOk === null || l.checkpoint > lastOk)) lastOk = l.checkpoint;
    event.backup.last_success_at = lastOk !== null && isTime(lastOk) ? lastOk : null;

    const idx = rows.map((r, i) => ({ r, i })).filter((x) => caps[x.i]!.interval_s !== null);
    const overdue = idx.filter((x) => x.r.state === "overdue");
    const never = idx.filter((x) => x.r.state === "never-run");
    let trailing = 0;
    while (trailing < lines.length && lines[lines.length - 1 - trailing]!.outcome !== "stored") trailing++;
    const failing = newest !== undefined && (newest.outcome === "failed" || newest.outcome === "store-failed");
    const interrupted = newest !== undefined && newest.outcome === "interrupted";
    if (newest !== undefined) {
      if (overdue.length > 0) {
        add("backup-stale", { count: overdue.length, total: idx.length, age_s: Math.max(...overdue.map((x) => x.r.age_s ?? 0)), by_priority: pick((s) => s === "overdue") });
      }
      if (never.length > 0) add("backup-never", { count: never.length, total: idx.length, by_priority: pick((s) => s === "never-run") });
      if (failing) add("backup-failing", { count: trailing, total: lines.length, reasons: tallyStrings(newest.reasons) });
      if (interrupted) add("backup-partial", { count: trailing, total: lines.length, reasons: tallyStrings(newest.reasons) });
    }
    event.backup.state = newest === undefined ? "never-run" : failing ? "unhealthy" : never.length === idx.length ? "never-run"
      : overdue.length > 0 ? "stale" : interrupted || never.length > 0 ? "partial" : "current";
  }

  // restores (AC-5)
  if (restoreUnknown) {
    event.restore.state = "unknown";
    event.restore.sample.state = "unknown";
    event.restore.full.state = "unknown";
  } else {
    const kinds = drillReadiness(drills!, now);
    const sample = kinds[0]!, full = kinds[1]!;
    event.restore.sample = { state: sample.state, last_real_at: sample.last_real_at === null ? null : iso(msOf(sample.last_real_at)) };
    event.restore.full = { state: full.state, last_real_at: full.last_real_at === null ? null : iso(msOf(full.last_real_at)) };
    const inState = (...s: Readiness[]) => kinds.filter((k) => s.includes(k.state));
    const gapsOf = (s: Readiness): ReasonCount[] => tally(inState(s).flatMap((k) => {
      let best: DrillRecord | null = null;
      for (const r of drills!) if (r.kind === k.kind && r.evidence !== "synthetic" && (best === null || msOf(r.at) > msOf(best.at))) best = r;
      return (best?.gaps ?? []).map((g) => ({ code: g.code, count: g.count }));
    }));
    const bad = inState("unhealthy"), part = inState("partial"), old = inState("stale"), none = inState("never-run", "test");
    if (bad.length > 0) add("restore-failed", { count: bad.length, total: 2, reasons: gapsOf("unhealthy") });
    if (part.length > 0) add("restore-partial", { count: part.length, total: 2, reasons: gapsOf("partial") });
    if (old.length > 0) {
      const ages = old.map((k) => Math.max(0, Math.floor((now - msOf(k.last_real_at)) / 1000)));
      add("restore-stale", { count: old.length, total: 2, age_s: Math.max(...ages) });
    }
    if (none.length > 0) add("restore-never", { count: none.length, total: 2 });
    event.restore.state = first(kinds.map((k) => k.state as AreaState), ["unhealthy", "partial", "stale", "never-run", "test"]) ?? "verified";
  }

  // capacity (AC-6)
  if (capUnknown) event.capacity.state = "unknown";
  else {
    const newest = lines[lines.length - 1];
    const deferring = headroom!.decision === "defer";
    const lineDefers = newest !== undefined && newest.outcome === "deferred";
    let trailing = 0;
    while (trailing < lines.length && lines[lines.length - 1 - trailing]!.outcome === "deferred") trailing++;
    const cost = estimate!.fits !== true;
    let next: unknown = null;
    if (lineDefers || deferring) {
      next = deferring ? headroom!.next_check_at : newest!.next_check_at;
      add("capacity-deferred", {
        count: trailing, total: lines.length,
        reasons: tally([...(lineDefers ? tallyInput(newest!.reasons) : []), ...tallyInput(headroom!.reasons)]),
      });
    }
    event.capacity.next_check_at = isTime(next) ? next : null;
    if (cost) add("capacity-cost", { count: 1, total: 1, reasons: tallyStrings(estimate!.reasons) });
    event.capacity.state = cost ? "unhealthy" : lineDefers || deferring ? "partial" : "current";
  }

  if (activation === "test") {
    for (const a of [event.heartbeat, event.backup, event.restore, event.capacity]) if (a.state === "current" || a.state === "verified") a.state = "test";
    for (const k of [event.restore.sample, event.restore.full]) if (k.state === "verified") k.state = "test";
  }
  event.conditions = HEALTH_CONDITIONS.filter((c) => conditions.has(c)).map((c) => conditions.get(c)!);
  event.state = first([event.heartbeat.state, event.backup.state, event.restore.state, event.capacity.state], PRECEDENCE) ?? "verified";
  return event;
}

const tallyInput = (v: unknown): Array<{ code: unknown; count: number }> => (Array.isArray(v) ? v.map((code) => ({ code, count: 1 })) : []);

export function healthEventText(event: HealthEvent): string {
  return `${JSON.stringify(event)}\n`;
}

// ---- reading an event back (AC-9) ----

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNat = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const keysAre = (o: Record<string, unknown>, k: string[]): boolean => Object.keys(o).length === k.length && k.every((x) => Object.hasOwn(o, x));
const stateOf = (v: unknown, verifiedOk: boolean): v is AreaState => typeof v === "string" && (STATES as readonly string[]).includes(v) && (verifiedOk || v !== "verified");
const timeOrNull = (v: unknown): boolean => v === null || isTime(v);
const natOrNull = (v: unknown): boolean => v === null || isNat(v);
const prioKey = (k: string): boolean => PRIORITY_KEY.test(k);

function validReasons(v: unknown): boolean {
  return Array.isArray(v) && v.length <= MAX_REASONS && v.every((r) => isObj(r) && keysAre(r, ["code", "count"]) && typeof r.code === "string" && (KNOWN.has(r.code) || r.code === "other") && isNat(r.count));
}

function validCondition(c: unknown): c is Condition {
  if (!isObj(c) || !keysAre(c, ["code", "area", "count", "total", "age_s", "by_priority", "reasons"])) return false;
  if (typeof c.code !== "string" || !(HEALTH_CONDITIONS as readonly string[]).includes(c.code) || CONDITION_AREA[c.code as ConditionCode] !== c.area) return false;
  if (!isNat(c.count) || !isNat(c.total) || !natOrNull(c.age_s) || !isObj(c.by_priority)) return false;
  if (!Object.entries(c.by_priority).every(([k, n]) => prioKey(k) && isNat(n))) return false;
  return validReasons(c.reasons);
}

/** The event of a text line, or null for anything that is not an event of this format and version in full. */
export function parseHealthEvent(text: string): HealthEvent | null {
  if (typeof text !== "string" || !text.endsWith("\n") || text.slice(0, -1).includes("\n")) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!isObj(j) || !keysAre(j, ["format", "version", "at", "fresh_until", "activation", "state", "heartbeat", "backup", "restore", "capacity", "conditions"])) return null;
  if (j.format !== HEALTH_FORMAT || j.version !== 1 || !isTime(j.at) || !isTime(j.fresh_until)) return null;
  if (Date.parse(j.fresh_until) !== Date.parse(j.at) + 2 * HEALTH_INTERVAL_S * 1000) return null;
  if (j.activation !== "never-enabled" && j.activation !== "test" && j.activation !== "enabled") return null;
  if (!stateOf(j.state, true)) return null;
  const { heartbeat: h, backup: b, restore: r, capacity: c } = j;
  if (!isObj(h) || !keysAre(h, ["state", "last_at", "silence_s", "expected_s"]) || !stateOf(h.state, false) || !timeOrNull(h.last_at) || !natOrNull(h.silence_s) || !natOrNull(h.expected_s)) return null;
  if (!isObj(b) || !keysAre(b, ["state", "last_success_at", "by_priority"]) || !stateOf(b.state, false) || !timeOrNull(b.last_success_at) || !isObj(b.by_priority)) return null;
  for (const [k, rows] of Object.entries(b.by_priority)) {
    if (!prioKey(k) || !isObj(rows) || !keysAre(rows, [...DUE_STATES]) || !DUE_STATES.every((s) => isNat(rows[s]))) return null;
  }
  if (!isObj(r) || !keysAre(r, ["state", "sample", "full"]) || !stateOf(r.state, true)) return null;
  for (const k of [r.sample, r.full]) if (!isObj(k) || !keysAre(k, ["state", "last_real_at"]) || !stateOf(k.state, true) || !timeOrNull(k.last_real_at)) return null;
  if (!isObj(c) || !keysAre(c, ["state", "next_check_at"]) || !stateOf(c.state, false) || !timeOrNull(c.next_check_at)) return null;
  if (!Array.isArray(j.conditions) || !j.conditions.every(validCondition)) return null;
  const order = (j.conditions as Condition[]).map((x) => HEALTH_CONDITIONS.indexOf(x.code));
  if (order.some((n, i) => i > 0 && n <= order[i - 1]!)) return null;
  if (j.activation === "never-enabled" && j.conditions.length > 0) return null;
  const derived = first([h.state, b.state, r.state, c.state], PRECEDENCE) ?? "verified";
  if (derived !== j.state) return null;
  return j as unknown as HealthEvent;
}

export interface HealthReading { fresh: boolean; state: AreaState; heartbeat: AreaState; backup: AreaState; restore: AreaState; capacity: AreaState }

/** An event nobody renewed is not a healthy one: past `fresh_until`, or from after the reader's clock, every state is unknown. */
export function readHealth(event: HealthEvent, nowMs: number): HealthReading {
  const fresh = nowMs <= Date.parse(event.fresh_until) && Date.parse(event.at) <= nowMs + FUTURE_SLACK_S * 1000;
  if (!fresh) return { fresh: false, state: "unknown", heartbeat: "unknown", backup: "unknown", restore: "unknown", capacity: "unknown" };
  return { fresh: true, state: event.state, heartbeat: event.heartbeat.state, backup: event.backup.state, restore: event.restore.state, capacity: event.capacity.state };
}
