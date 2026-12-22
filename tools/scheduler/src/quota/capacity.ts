import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** Spec 363: observations are evidence, not interchangeable dollar ceilings. */
export type ModelSpend = Record<string, number> | null;
interface Observation {
  window_start: string;
  window_end: string;
  observed_at: string;
  spent_usd: number;
  model_spend_usd: ModelSpend;
}
export type CapacityObservation = (Observation & { kind: "hit"; run_id: string }) | (Observation & { kind: "closed" });

const MAX_AGE_MS = 7 * 86_400_000;
const WINDOWS_PER_KIND = 5;
const MIX_DISTANCE = 0.20;
const CORROBORATING_WINDOWS = 2;

/** Unknown attribution stays unknown; snapshots must never alias the live map. */
export function addModelSpend(mix: ModelSpend, model: string, dollars: number): ModelSpend {
  return mix === null ? null : { ...mix, [model]: (Object.hasOwn(mix, model) ? mix[model] : 0) + dollars };
}

/** Replace by window identity, never by a matching spend. Keep each kind independently. */
export function retainObservations(observations: CapacityObservation[]): CapacityObservation[] {
  const compare = (a: CapacityObservation, b: CapacityObservation) => Date.parse(a.observed_at) - Date.parse(b.observed_at) || Date.parse(a.window_start) - Date.parse(b.window_start);
  const ordered = [...observations].sort(compare);
  const unique = new Map<string, CapacityObservation>();
  for (const o of ordered) unique.set(`${o.kind}|${Date.parse(o.window_start)}`, { ...o, model_spend_usd: o.model_spend_usd == null ? null : { ...o.model_spend_usd } });
  // Replacing a Map value keeps its original insertion position, not its new date.
  const all = [...unique.values()].sort(compare);
  return all.filter((o) => all.filter((p) => p.kind === o.kind).slice(-WINDOWS_PER_KIND).includes(o));
}

export function recordObservation(observations: CapacityObservation[], observation: CapacityObservation): CapacityObservation[] {
  const previous = observations.find((o) => o.kind === observation.kind && Date.parse(o.window_start) === Date.parse(observation.window_start));
  return retainObservations([...observations.filter((o) => o !== previous), { ...observation, spent_usd: Math.max(previous?.spent_usd ?? 0, observation.spent_usd) }]);
}

export function freshObservation(o: CapacityObservation, now: Date): boolean {
  const age = now.getTime() - Date.parse(o.observed_at);
  return age >= 0 && age <= MAX_AGE_MS;
}

function shares(mix: ModelSpend): Record<string, number> | null {
  if (!mix || typeof mix !== "object" || Array.isArray(mix)) return null;
  const values = Object.values(mix);
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const total = values.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  return Object.fromEntries(Object.entries(mix).map(([m, v]) => [m, v / total]));
}

export function compatibleMix(a: ModelSpend, b: ModelSpend): boolean {
  const x = shares(a), y = shares(b);
  if (!x || !y) return false;
  const distance = [...new Set([...Object.keys(x), ...Object.keys(y)])].reduce((d, m) => d + Math.abs((Object.hasOwn(x, m) ? x[m] : 0) - (Object.hasOwn(y, m) ? y[m] : 0)), 0) / 2;
  return distance <= MIX_DISTANCE + 1e-12;
}

export function selectCapacity(observations: CapacityObservation[], now: Date, estimate: number, projectedMix: ModelSpend): number | null {
  const recent = retainObservations(observations).filter((o) => freshObservation(o, now));
  const guards = recent.filter((h) => h.kind === "hit").map((h) => {
    const safe = recent.filter((c) => c.kind === "closed" && Date.parse(c.window_start) !== Date.parse(h.window_start) && Date.parse(c.observed_at) > Date.parse(h.observed_at) && c.spent_usd > h.spent_usd && compatibleMix(c.model_spend_usd, projectedMix));
    return safe.length >= CORROBORATING_WINDOWS ? Math.max(...safe.map((c) => c.spent_usd)) : h.spent_usd;
  }).filter((guard) => guard >= 2 * estimate);
  return guards.length ? Math.min(...guards) : null;
}

export interface WindowDrift {
  detected_at: string;
  run_id: string;
  report_at: string;
  booked_usd: number;
  capacity_usd: number;
  utilization: number;
  resets_at: string;
  corrected_usd: number;
  reported: boolean;
}

export interface EvidenceWindow {
  start: string;
  end: string;
  spent_usd: number;
  model_spend_usd?: ModelSpend;
  sampled: boolean;
  deferred?: string[];
  /** Spec 373 AC-4: the completions added to this window since it opened; absent on a window of an older book. */
  runs?: { run_id: string; cost_usd: number; ended_at: string }[];
  /** Spec 373 AC-4: consecutive reports with the book far above the account. */
  over_reports?: number;
  /** Spec 373 AC-4: set by the first correction of the window's spend from the reported utilisation. */
  drift?: WindowDrift;
  /** Preserved on migration only; new observations are identified by window. */
  sample_usd?: number;
}
export interface EvidenceBook { window: EvidenceWindow | null; capacity: CapacityObservation[] }

/** Completion-order attribution, deliberately matching the existing live book. */
export function accumulateCompletion(book: EvidenceBook, run: { started_at: string; model: string; cost_usd?: number | null }, sessionWindowMs: number, tracked?: { run_id: string; ended_at: string }): void {
  const start = Date.parse(run.started_at);
  if (!book.window || start >= Date.parse(book.window.end)) {
    const w = book.window;
    // Spec 373 AC-5: a window whose spend was corrected from the account's report teaches the capacity nothing.
    if (w && !w.sampled && !w.drift && w.spent_usd > 0) book.capacity = recordObservation(book.capacity, {
      kind: "closed", window_start: w.start, window_end: w.end, observed_at: w.end,
      spent_usd: w.spent_usd, model_spend_usd: w.model_spend_usd ?? null,
    });
    book.window = { start: new Date(start).toISOString(), end: new Date(start + sessionWindowMs).toISOString(), spent_usd: 0, sampled: false, model_spend_usd: {}, ...(tracked ? { runs: [] } : {}) };
  }
  const cost = run.cost_usd ?? 0;
  if (tracked && book.window.runs) book.window.runs.push({ run_id: tracked.run_id, cost_usd: cost, ended_at: tracked.ended_at });
  book.window.spent_usd = Math.round((book.window.spent_usd + cost) * 1e6) / 1e6;
  book.window.model_spend_usd = addModelSpend(book.window.model_spend_usd ?? null, run.model, cost);
}

export function recordSessionHit(book: EvidenceBook, runId: string, now: Date, statedReset?: string): void {
  const w = book.window;
  if (!w) return;
  if (statedReset) w.end = statedReset;
  // Even an empty hit must not later become a supposedly unhit close.
  w.sampled = true;
  if (w.spent_usd <= 0 || w.drift) return;
  book.capacity = recordObservation(book.capacity, {
    kind: "hit", window_start: w.start, window_end: w.end, observed_at: now.toISOString(),
    spent_usd: w.spent_usd, model_spend_usd: w.model_spend_usd ?? null, run_id: runId,
  });
}

/** Minimal validated historical records; no event publication or cost-history mutation. */
interface HistoricalRun { run_id: string; started_at: string; ended_at: string; harness: string; model: string; cost_usd: number | null }
interface HistoricalLimit { run_id: string; at: string; key: string; scope: string; source: string; resets_at: string }
const validTime = (v: unknown): v is string => typeof v === "string" && Number.isFinite(Date.parse(v));
const object = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Read just the monthly files intersecting seven days plus one session of look-behind.
 * Missing files are partial history, not a scheduling failure. The current completion
 * is excluded: the caller applies it once, after migration, to the preserved book.
 */
export async function reconstructEvidence(eventsDir: string, now: Date, sessionWindowMs: number, excludeRunId?: string): Promise<EvidenceBook & { skipped: number }> {
  const lower = now.getTime() - MAX_AGE_MS - sessionWindowMs;
  const runs = new Map<string, HistoricalRun>();
  const limits = new Map<string, HistoricalLimit>();
  let skipped = 0;
  const month = new Date(lower);
  month.setUTCDate(1); month.setUTCHours(0, 0, 0, 0);
  while (month.getTime() <= now.getTime()) {
    let text: string;
    try { text = await readFile(join(eventsDir, `${month.toISOString().slice(0, 7)}.jsonl`), "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") skipped++;
      month.setUTCMonth(month.getUTCMonth() + 1);
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let e: unknown;
      try { e = JSON.parse(line); } catch { skipped++; continue; }
      if (!object(e)) { skipped++; continue; }
      if (e.kind !== "run.ended" && e.kind !== "quota.limit") continue;
      if (!validTime(e.at) || !object(e.payload)) { skipped++; continue; }
      const time = Date.parse(e.at);
      if (time < lower || time > now.getTime()) continue;
      const p = e.payload;
      const runId = e.run_id ?? p.run_id;
      if (typeof runId !== "string" || !runId || (p.run_id !== undefined && p.run_id !== runId)) { skipped++; continue; }
      if (runId === excludeRunId) continue;
      if (e.kind === "run.ended") {
        if (!validTime(p.started_at) || !validTime(p.ended_at) || Date.parse(p.started_at) > Date.parse(p.ended_at) || Date.parse(p.ended_at) !== time ||
            (p.harness !== "claude" && p.harness !== "pi") || typeof p.model !== "string" || !p.model ||
            !(p.cost_usd === null || (typeof p.cost_usd === "number" && Number.isFinite(p.cost_usd) && p.cost_usd >= 0))) { skipped++; continue; }
        if (!runs.has(runId)) runs.set(runId, { run_id: runId, started_at: p.started_at, ended_at: p.ended_at, harness: p.harness, model: p.model, cost_usd: p.cost_usd });
      } else {
        if (typeof p.key !== "string" || !p.key || typeof p.scope !== "string" || !["session", "weekly", "model", "unknown"].includes(p.scope) || !validTime(p.resets_at) || (p.source !== "stated" && p.source !== "backoff")) { skipped++; continue; }
        if (p.key !== "claude" || p.scope !== "session") continue;
        const l = { run_id: runId, at: e.at, key: p.key, scope: p.scope, source: p.source, resets_at: p.resets_at };
        const previous = limits.get(runId);
        if (!previous || Date.parse(l.at) > Date.parse(previous.at)) limits.set(runId, l);
      }
    }
    month.setUTCMonth(month.getUTCMonth() + 1);
  }
  const book: EvidenceBook = { window: null, capacity: [] };
  for (const r of [...runs.values()].sort((a, b) => Date.parse(a.ended_at) - Date.parse(b.ended_at))) {
    if (r.harness !== "claude") continue;
    accumulateCompletion(book, r, sessionWindowMs);
    const l = limits.get(r.run_id);
    if (l) recordSessionHit(book, r.run_id, new Date(l.at), l.source === "stated" ? l.resets_at : undefined);
  }
  for (const runId of limits.keys()) if (!runs.has(runId)) skipped++;
  book.capacity = book.capacity.filter((o) => freshObservation(o, now));
  return { ...book, skipped };
}

/** The strict comparison is shared with the historical snapshot replay. */
export function exceedsCapacity(spent: number, inFlight: number, estimate: number, capacity: number | null): boolean {
  return capacity !== null && spent + inFlight + estimate > capacity;
}
