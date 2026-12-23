/**
 * Spec 380: the Claude window plan measures the five-hour window and the week in the utilisation Claude reports.
 * Everything here is pure: no file, clock or log access. The caller passes the inputs and `now`.
 */
import type { RateLimits } from "../adapters/types.ts";

export type WindowName = "five_hour" | "seven_day";
export const WINDOWS: readonly WindowName[] = ["five_hour", "seven_day"];
/** AC-2: a span closes into a sample when it holds this many dollars. */
export const SPAN_USD: Record<WindowName, number> = { five_hour: 10, seven_day: 40 };
/** AC-2: a span with at least this share of its dollars on one model is that model's sample. */
export const BUCKET_SHARE = 0.9;
/** AC-2: samples kept per bucket. */
export const SAMPLES_KEPT = 12;
/** AC-3: samples needed for a rate. */
export const SAMPLES_NEEDED = 4;

export interface ReportWindow { utilization: number; resets_at: string }
export interface Report { at: string; run_id: string; five_hour: ReportWindow; seven_day: ReportWindow }
export interface Span { resets_at: string; points: number; usd: number; model_usd: Record<string, number> }
export type Sample = Span & { closed_at: string; bucket: string };
export interface SinceEntry { run_id: string; model: string; cost_usd: number; ended_at: string }
export type Measure = "utilisation" | "dollars";
export interface ClaudeUsage {
  report: Report | null;
  unreported_at: string | null;
  since: SinceEntry[];
  open: Record<WindowName, Span | null>;
  samples: Record<WindowName, Sample[]>;
  deferred: Record<WindowName, Record<string, string>>;
  measure: Measure;
}
/** What a completion needs: the fields of a usage record this module reads. */
export interface Completion {
  run_id: string; model: string; cost_usd?: number | null; started_at: string; ended_at: string; rate_limits?: RateLimits | null;
}

export const emptyUsage = (): ClaudeUsage => ({
  report: null, unreported_at: null, since: [], open: { five_hour: null, seven_day: null },
  samples: { five_hour: [], seven_day: [] }, deferred: { five_hour: {}, seven_day: {} }, measure: "dollars",
});

/** A value read from disk may lack fields: fill them so nothing below throws on a partial book. */
export function normalizeUsage(raw: unknown): ClaudeUsage {
  const e = emptyUsage();
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ClaudeUsage>;
  const rec = (x: unknown): Record<string, string> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, string>) : {});
  const arr = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
  const rep = r.report as Report | null | undefined;
  const okRep = !!rep && typeof rep === "object" && [rep.five_hour, rep.seven_day].every((w) => !!w && Number.isFinite(w.utilization) && Number.isFinite(ms(w.resets_at))) && Number.isFinite(ms(rep.at));
  const span = (s: unknown): Span | null => (s && typeof s === "object" && Number.isFinite((s as Span).points) && Number.isFinite((s as Span).usd) ? { ...(s as Span), model_usd: { ...((s as Span).model_usd ?? {}) } } : null);
  return {
    report: okRep ? rep! : null,
    unreported_at: typeof r.unreported_at === "string" ? r.unreported_at : null,
    since: arr<SinceEntry>(r.since).filter((s) => s && typeof s.run_id === "string" && typeof s.model === "string" && Number.isFinite(ms(s.ended_at)) && Number.isFinite(s.cost_usd)),
    open: { five_hour: span(r.open?.five_hour), seven_day: span(r.open?.seven_day) },
    samples: { five_hour: arr<Sample>(r.samples?.five_hour).filter((s) => s && s.usd > 0 && Number.isFinite(s.points)), seven_day: arr<Sample>(r.samples?.seven_day).filter((s) => s && s.usd > 0 && Number.isFinite(s.points)) },
    deferred: { five_hour: rec(r.deferred?.five_hour), seven_day: rec(r.deferred?.seven_day) },
    measure: r.measure === "utilisation" ? "utilisation" : e.measure,
  };
}

const ms = (s: string | null | undefined): number => (typeof s === "string" ? Date.parse(s) : NaN);

/** Spec 373 AC-3: the time of a report. */
export function reportTime(c: Completion): number {
  const started = ms(c.started_at), ended = ms(c.ended_at), at = ms(c.rate_limits?.at);
  return Number.isFinite(at) && at >= started && at <= ended ? at : started;
}

/** The usable report of a completion, with its time, or null. */
export function usableReport(c: Completion): { t: number; five_hour: ReportWindow; seven_day: ReportWindow } | null {
  const t = reportTime(c);
  const rl = c.rate_limits;
  if (!Number.isFinite(t) || !rl || !rl.five_hour || !rl.seven_day) return null;
  for (const w of [rl.five_hour, rl.seven_day]) {
    if (typeof w.utilization !== "number" || !Number.isFinite(w.utilization) || !(ms(w.resets_at) > t)) return null;
  }
  return { t, five_hour: { utilization: rl.five_hour.utilization, resets_at: rl.five_hour.resets_at }, seven_day: { utilization: rl.seven_day.utilization, resets_at: rl.seven_day.resets_at } };
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** The 12 latest samples of each bucket, in their order. */
function keepSamples(samples: Sample[]): Sample[] {
  const drop = new Set<Sample>();
  const byBucket = new Map<string, Sample[]>();
  for (const s of samples) byBucket.set(s.bucket, [...(byBucket.get(s.bucket) ?? []), s]);
  for (const list of byBucket.values()) {
    const ordered = list.map((s, i) => ({ s, i })).sort((a, b) => ms(a.s.closed_at) - ms(b.s.closed_at) || a.i - b.i);
    for (const { s } of ordered.slice(0, Math.max(0, ordered.length - SAMPLES_KEPT))) drop.add(s);
  }
  return samples.filter((s) => !drop.has(s));
}

const bucketOf = (modelUsd: Record<string, number>): string => {
  const total = sum(Object.values(modelUsd));
  if (total > 0) for (const [m, v] of Object.entries(modelUsd)) if (v / total >= BUCKET_SHARE) return m;
  return "mixed";
};

/** AC-2 for one window: the old and the new report, the dollars between them. */
function pair(cu: ClaudeUsage, k: WindowName, old: Report, now: ReportWindow, t: number, usd: number, byModel: Record<string, number>): void {
  if (ms(old[k].resets_at) !== ms(now.resets_at)) { cu.open[k] = null; return; }
  const points = now.utilization - old[k].utilization;
  if (!(usd > 0) || !(points >= 0)) return;
  const span: Span = cu.open[k] ?? { resets_at: now.resets_at, points: 0, usd: 0, model_usd: {} };
  span.points += points;
  span.usd += usd;
  for (const [m, v] of Object.entries(byModel)) span.model_usd[m] = (span.model_usd[m] ?? 0) + v;
  cu.open[k] = span;
  if (span.usd >= SPAN_USD[k]) {
    cu.samples[k] = keepSamples([...cu.samples[k], { ...span, closed_at: new Date(t).toISOString(), bucket: bucketOf(span.model_usd) }]);
    cu.open[k] = null;
  }
}

/** AC-1 steps 1 and 2 with AC-2: the report of `c` replaces the book's when later, with the pair it forms. Returns the time of a usable report, else null. */
function applyReportStep(cu: ClaudeUsage, c: Completion): { rep: NonNullable<ReturnType<typeof usableReport>>; carried: boolean } | null {
  const rep = usableReport(c);
  let carried = false;
  if (rep && (!cu.report || rep.t > ms(cu.report.at))) {
    carried = true;
    if (cu.report) {
      const between = cu.since.filter((s) => ms(s.ended_at) <= rep.t);
      const byModel: Record<string, number> = {};
      for (const s of between) byModel[s.model] = (byModel[s.model] ?? 0) + s.cost_usd;
      const usd = sum(between.map((s) => s.cost_usd));
      for (const k of WINDOWS) pair(cu, k, cu.report, rep[k], rep.t, usd, byModel);
    }
    cu.report = { at: new Date(rep.t).toISOString(), run_id: c.run_id, five_hour: rep.five_hour, seven_day: rep.seven_day };
    cu.since = cu.since.filter((s) => ms(s.ended_at) > rep.t);
  }
  if (rep) cu.unreported_at = null;
  return rep ? { rep, carried } : null;
}

/** AC-1 steps 1 to 3 with AC-2: one Claude completion. Returns false when the completion could not be read. */
export function applyCompletion(cu: ClaudeUsage, c: Completion): boolean {
  const ended = ms(c.ended_at);
  if (!Number.isFinite(ended) || !Number.isFinite(ms(c.started_at)) || typeof c.run_id !== "string" || typeof c.model !== "string") return false;
  const cost = typeof c.cost_usd === "number" && Number.isFinite(c.cost_usd) ? c.cost_usd : 0;
  const applied = applyReportStep(cu, c);
  if (!applied) cu.unreported_at = c.ended_at;
  const carried = applied?.carried ?? false;
  if (cu.report && (carried || ended > ms(cu.report.at))) cu.since.push({ run_id: c.run_id, model: c.model, cost_usd: cost, ended_at: c.ended_at });
  return true;
}

/** Spec 383 AC-4 step 2: a probe's report as steps 1 and 2 of a completion, with no `since` entry. A report that is not usable changes nothing. */
export function applyReport(cu: ClaudeUsage, c: Completion): { applied: boolean; at: string | null } {
  const r = applyReportStep(cu, c);
  return r ? { applied: true, at: new Date(r.rep.t).toISOString() } : { applied: false, at: null };
}

/** AC-1 step 4 and the expiry of deferral keys, at `now`. */
export function settle(cu: ClaudeUsage, now: Date): void {
  const n = now.getTime();
  if (cu.report) {
    const reset = ms(cu.report.seven_day.resets_at);
    if (reset <= n) cu.since = cu.since.filter((s) => ms(s.ended_at) > reset);
  }
  for (const k of WINDOWS) {
    for (const [key, until] of Object.entries(cu.deferred[k])) if (!(ms(until) > n)) delete cu.deferred[k][key];
  }
}

/** AC-3: the value at 0-based position floor((n-1)/2) of the ascending order. */
export const lowerMedian = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]!;
const ratio = (s: Sample): number => s.points / s.usd;

/** AC-3: the general rate of a window, or null. */
export function generalRate(cu: ClaudeUsage, k: WindowName): number | null {
  const latest = cu.samples[k].map((s, i) => ({ s, i })).sort((a, b) => ms(b.s.closed_at) - ms(a.s.closed_at) || b.i - a.i).slice(0, SAMPLES_KEPT).map((x) => x.s);
  return latest.length >= SAMPLES_NEEDED ? lowerMedian(latest.map(ratio)) : null;
}

/** AC-3: the rate of a model, or null when the window has no general rate. */
export function modelRate(cu: ClaudeUsage, k: WindowName, model: string): number | null {
  const general = generalRate(cu, k);
  if (general === null) return null;
  const own = cu.samples[k].filter((s) => s.bucket === model);
  return own.length >= SAMPLES_NEEDED ? lowerMedian(own.map(ratio)) : general;
}

export type MeasureReason = "no-report" | "no-rate" | "stale-report";
export interface MeasureAt { measure: Measure; reason?: MeasureReason; report_at: string | null; five_hour_rate: number | null; seven_day_rate: number | null }

/** AC-4: which measure decides at `now`. */
export function measureAt(cu: ClaudeUsage, now: Date): MeasureAt {
  const five = generalRate(cu, "five_hour"), seven = generalRate(cu, "seven_day");
  const base = { report_at: cu.report?.at ?? null, five_hour_rate: five, seven_day_rate: seven };
  if (!cu.report) return { measure: "dollars", reason: "no-report", ...base };
  if (five === null || seven === null) return { measure: "dollars", reason: "no-rate", ...base };
  const reset = ms(cu.report.five_hour.resets_at);
  const current = cu.unreported_at === null || (reset <= now.getTime() && reset > ms(cu.unreported_at));
  if (!current) return { measure: "dollars", reason: "stale-report", ...base };
  return { measure: "utilisation", ...base };
}

export interface Projection {
  window: WindowName;
  /** The reported utilisation counted (0 after a passed reset). */
  utilization: number;
  /** Dollars of the counted `since` entries. */
  since_usd: number;
  /** The rate-weighted dollars of since, in flight, candidate and protected. */
  ahead: number;
  projection: number;
  over: boolean;
  /** The window's end: the reported reset when ahead, else the latest a new window can end. */
  end: string;
}

/**
 * AC-5: the projection of one window. `extra` is the dollars by model beyond the counted `since` entries (the reservations in
 * flight, the candidate's estimate and, for a hold, the protected dollars).
 */
export function project(cu: ClaudeUsage, k: WindowName, now: Date, extra: Record<string, number>, sessionWindowMs: number): Projection | null {
  const rep = cu.report;
  if (!rep) return null;
  const n = now.getTime();
  const reset = ms(rep[k].resets_at);
  const ahead = reset > n;
  const counted = ahead ? cu.since : cu.since.filter((s) => ms(s.ended_at) > reset);
  const byModel: Record<string, number> = {};
  for (const s of counted) byModel[s.model] = (byModel[s.model] ?? 0) + s.cost_usd;
  for (const [m, v] of Object.entries(extra)) byModel[m] = (byModel[m] ?? 0) + v;
  let add = 0;
  for (const [m, usd] of Object.entries(byModel)) {
    const rate = modelRate(cu, k, m);
    if (rate === null) return null;
    add += rate * usd;
  }
  const U = ahead ? rep[k].utilization : 0;
  const projection = U + add;
  const end = ahead ? rep[k].resets_at : new Date(n + (k === "five_hour" ? sessionWindowMs : 7 * 86_400_000)).toISOString();
  return { window: k, utilization: U, since_usd: sum(counted.map((s) => s.cost_usd)), ahead: projection - U, projection, over: projection > 1, end };
}
