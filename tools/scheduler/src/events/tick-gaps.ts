import type { DatabaseSync } from "node:sqlite";
import { downtimeBetween, readHostState, type Downtime, type DowntimeReason } from "../service/host.ts";
import { readRecentJsonLines } from "../state/jsonl.ts";
import type { StatePaths } from "../state/paths.ts";

/**
 * Spec 342: the stretches of a range in which no tick ran (`tick_gaps`, from the `slots.sample` events) and those in which
 * the scheduler ticked but no chain moved while a claim was held (`idle_windows`). The reflection input and the infra
 * health input both read them here. Reads only.
 */
export const GAP_MINUTES = 15;
export const GAP_TOTAL_MINUTES = 10;
export const IDLE_MINUTES = 60;
export const LIST_MAX = 20;

const MINUTE = 60_000;
/** AC-2: the causes in the order they are listed and chosen. */
const CAUSES = ["sleep", "stopped", "tick-overran", "restart", "host"] as const;
export type GapCause = (typeof CAUSES)[number];

export interface ClaimEntry { issue: number; stage: string | null; since: string | null; quota: boolean }
export interface Totals { count: number; minutes: number }
export interface TickGap {
  from: string; to: string; minutes: number; chains_from: number | null; chains_to: number | null;
  claims: ClaimEntry[]; claims_to: number[]; cause: GapCause | null; downtime: { reason: GapCause; minutes: number }[];
  restarted: { at: string; previous: string } | null;
}
export interface IdleWindow {
  from: string; to: string; minutes: number; open: boolean; claims: ClaimEntry[];
  runs: { issue: number; run_id: string | null; stage: string; minutes: number }[];
  samples: { count: number; full: number };
}
export interface TickGaps {
  tick_gaps: { threshold_minutes: number; total: Totals; gaps: TickGap[]; omitted: number; downtime_error?: string };
  idle_windows: { threshold_minutes: number; total: Totals; windows: IdleWindow[]; omitted: number };
}

interface Sample { at: string; ms: number; row: number }
interface Span { from: number; to: number }
interface ClaimEvent { at: string; kind: string; issue: number; reason: string | null; stage: string | null; quota: number }

const minutes = (ms: number): number => Math.round(ms / (MINUTE / 10)) / 10;
const iso = (ms: number): string => new Date(ms).toISOString();
const totals = (spans: readonly Span[]): Totals => ({ count: spans.length, minutes: minutes(spans.reduce((s, x) => s + x.to - x.from, 0)) });

/** AC-5: the `LIST_MAX` longest (the later one on a tie), in time order. */
function longest<T extends Span>(spans: readonly T[]): { kept: T[]; omitted: number } {
  const kept = [...spans].sort((a, b) => b.to - b.from - (a.to - a.from) || b.from - a.from).slice(0, LIST_MAX).sort((a, b) => a.from - b.from);
  return { kept, omitted: spans.length - kept.length };
}

/** The claims held as the events are replayed; `advance` takes times that never go back. */
function replay(events: readonly ClaimEvent[]) {
  const held = new Set<number>();
  const last = new Map<number, ClaimEvent>();
  let i = 0;
  return (time: number): ClaimEntry[] => {
    for (; i < events.length && Date.parse(events[i]!.at) <= time; i++) {
      const e = events[i]!;
      if (e.kind === "chain.transition") last.set(e.issue, e);
      else if (e.kind === "issue.claimed") held.add(e.issue);
      else if (e.reason !== "postponed") held.delete(e.issue);
    }
    return [...held].sort((a, b) => a - b).map((issue) => {
      const t = last.get(issue);
      return { issue, stage: t?.stage ?? null, since: t?.at ?? null, quota: t?.quota === 1 };
    });
  };
}

/** The samples of the range, with the last one before it and the first one after it (a gap may reach past either end). */
function readSamples(db: DatabaseSync, from: string, to: string): Sample[] {
  const select = "SELECT at, rowid AS row FROM events WHERE kind = 'slots.sample'";
  const before = db.prepare(`${select} AND at < ? ORDER BY at DESC, rowid DESC LIMIT 1`).all(from);
  const inside = db.prepare(`${select} AND at >= ? AND at < ? ORDER BY at, rowid`).all(from, to);
  const after = db.prepare(`${select} AND at >= ? ORDER BY at, rowid LIMIT 1`).all(to);
  return ([...before, ...inside, ...after] as unknown as { at: string; row: number }[]).map((s) => ({ ...s, ms: Date.parse(s.at) }));
}

export async function readTickGaps(paths: StatePaths, db: DatabaseSync, range: { from: string; to: string }): Promise<TickGaps> {
  const lo = Date.parse(range.from), hi = Date.parse(range.to);
  const from = iso(lo), to = iso(hi);
  const samples = readSamples(db, from, to);

  const counted: Span[] = [];
  const listed: (Span & { first: Sample; last: Sample })[] = [];
  /** Every listed-size gap, also one that ends after the range: no idle window holds any part of it. */
  const silent: Span[] = [];
  for (let i = 1; i < samples.length; i++) {
    const first = samples[i - 1]!, last = samples[i]!;
    const span = { from: first.ms, to: last.ms }, length = last.ms - first.ms;
    if (length >= GAP_MINUTES * MINUTE) silent.push(span);
    if (last.ms < lo || last.ms >= hi) continue;
    if (length > GAP_TOTAL_MINUTES * MINUTE) counted.push(span);
    if (length >= GAP_MINUTES * MINUTE) listed.push({ ...span, first, last });
  }

  const events = db.prepare(`SELECT at, kind, issue, json_extract(payload, '$.reason') AS reason, json_extract(payload, '$.to') AS stage,
    json_type(payload, '$.quota') IS 'true' AS quota FROM events
    WHERE kind IN ('chain.transition', 'issue.claimed', 'issue.released') AND at < ? AND issue IS NOT NULL ORDER BY at, rowid`).all(to) as unknown as ClaimEvent[];

  return { tick_gaps: await tickGaps(paths, db, events, counted, listed), idle_windows: idleWindows(db, events, silent, lo, hi) };
}

async function tickGaps(paths: StatePaths, db: DatabaseSync, events: ClaimEvent[], counted: Span[], listed: (Span & { first: Sample; last: Sample })[]): Promise<TickGaps["tick_gaps"]> {
  const { kept, omitted } = longest(listed);
  let downtime: Downtime[] = [];
  let downtimeError: string | undefined;
  try {
    downtime = (await readHostState(paths)).downtime;
  } catch (e) {
    downtimeError = (e as Error).message;
  }
  // No log option: the other readers of the service log report its skipped lines (AC-3).
  const log = kept.length
    ? await readRecentJsonLines<{ at: string; kind?: unknown; previous?: unknown; started_at?: unknown }>(paths.serviceLog, kept[0]!.first.at)
    : [];
  const intervals: Record<GapCause, Downtime[]> = { sleep: [], stopped: [], "tick-overran": [], restart: [], host: [] };
  for (const d of downtime) intervals[d.reason].push(d);
  for (const r of log) {
    if (r.kind === "tick-overran" && typeof r.started_at === "string") intervals["tick-overran"].push({ from: r.started_at, to: r.at, reason: "tick-overran" as DowntimeReason });
  }
  const chains = db.prepare("SELECT json_extract(payload, '$.chains') AS chains FROM events WHERE rowid = ?");
  const chainsOf = (s: Sample): number | null => (chains.get(s.row) as { chains: number | null }).chains ?? null;
  const claimsAt = replay(events);
  const gaps = kept.map((g): TickGap => {
    const claims = claimsAt(g.from);
    const claimsTo = claimsAt(g.to).map((c) => c.issue);
    const covered = CAUSES.map((reason) => ({ reason, ms: downtimeBetween(intervals[reason], g.from, g.to) })).filter((c) => c.ms > 0);
    const started = log.find((r) => r.kind === "started" && Date.parse(r.at) > g.from && Date.parse(r.at) <= g.to);
    return {
      from: g.first.at, to: g.last.at, minutes: minutes(g.to - g.from), chains_from: chainsOf(g.first), chains_to: chainsOf(g.last),
      claims, claims_to: claimsTo,
      cause: covered.find((c) => c.ms >= (g.to - g.from) / 2)?.reason ?? null,
      downtime: covered.map((c) => ({ reason: c.reason, minutes: minutes(c.ms) })),
      restarted: started ? { at: started.at, previous: String(started.previous ?? "unknown") } : null,
    };
  });
  return { threshold_minutes: GAP_MINUTES, total: totals(counted), gaps, omitted, ...(downtimeError === undefined ? {} : { downtime_error: downtimeError }) };
}

interface Run { issue: number; run_id: string | null; stage: string; from: number; to: number }

function idleWindows(db: DatabaseSync, events: ClaimEvent[], silent: Span[], lo: number, hi: number): TickGaps["idle_windows"] {
  // A run that ended before the range can neither mark it nor be in flight in it.
  const runs: Run[] = (db.prepare(`SELECT issue, run_id, at, json_extract(payload, '$.stage') AS stage, json_extract(payload, '$.started_at') AS started_at,
      json_extract(payload, '$.ended_at') AS ended_at FROM events WHERE kind = 'run.ended' AND at >= ? AND issue > 0`).all(iso(lo)) as unknown as
    { issue: number; run_id: string | null; at: string; stage: string | null; started_at: string | null; ended_at: string | null }[])
    .map((r) => ({ issue: r.issue, run_id: r.run_id, stage: String(r.stage), from: Date.parse(r.started_at ?? ""), to: Date.parse(r.ended_at ?? r.at) }))
    .filter((r) => !Number.isNaN(r.from))
    .sort((a, b) => a.from - b.from);
  const marks = [...events.map((e) => Date.parse(e.at)), ...runs.map((r) => r.from)].filter((t) => t > lo && t < hi).sort((a, b) => a - b);

  // The range without the gaps, then cut at every mark.
  const stretches: Span[] = [];
  let start = lo, m = 0;
  const cut = (end: number) => {
    for (; m < marks.length && marks[m]! <= end; m++) {
      if (marks[m]! <= start) continue;
      stretches.push({ from: start, to: marks[m]! });
      start = marks[m]!;
    }
    if (end > start) stretches.push({ from: start, to: end });
  };
  for (const g of silent) {
    if (g.to <= start || g.from >= hi) continue;
    cut(Math.max(start, g.from));
    start = Math.min(hi, g.to);
  }
  cut(hi);

  const sampled = db.prepare(`SELECT count(*) AS count, coalesce(sum(json_extract(payload, '$.active') >= json_extract(payload, '$.slots')), 0) AS full
    FROM events WHERE kind = 'slots.sample' AND at >= ? AND at < ?`);
  const claimsAt = replay(events);
  const found: (Span & { claims: ClaimEntry[]; samples: { count: number; full: number } })[] = [];
  for (const s of stretches) {
    if (s.to - s.from < IDLE_MINUTES * MINUTE) continue;
    const claims = claimsAt(s.from);
    if (!claims.length) continue;
    const { count, full } = sampled.get(iso(s.from), iso(s.to)) as { count: number; full: number };
    if (count) found.push({ ...s, claims, samples: { count, full } });
  }
  const { kept, omitted } = longest(found);
  const windows = kept.map((w): IdleWindow => ({
    from: iso(w.from), to: iso(w.to), minutes: minutes(w.to - w.from), open: w.to === hi, claims: w.claims,
    runs: runs.filter((r) => Math.min(r.to, w.to) > Math.max(r.from, w.from))
      .map((r) => ({ issue: r.issue, run_id: r.run_id, stage: r.stage, minutes: minutes(Math.min(r.to, w.to) - Math.max(r.from, w.from)) })),
    samples: w.samples,
  }));
  return { threshold_minutes: IDLE_MINUTES, total: totals(found), windows, omitted };
}
