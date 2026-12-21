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
  return mix === null ? null : { ...mix, [model]: (mix[model] ?? 0) + dollars };
}

/** Replace by window identity, never by a matching spend. Keep each kind independently. */
export function retainObservations(observations: CapacityObservation[]): CapacityObservation[] {
  const ordered = [...observations].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at) || Date.parse(a.window_start) - Date.parse(b.window_start));
  const unique = new Map<string, CapacityObservation>();
  for (const o of ordered) unique.set(`${o.kind}|${o.window_start}`, { ...o, model_spend_usd: o.model_spend_usd === null ? null : { ...o.model_spend_usd } });
  const all = [...unique.values()];
  return all.filter((o) => all.filter((p) => p.kind === o.kind).slice(-WINDOWS_PER_KIND).includes(o));
}

export function recordObservation(observations: CapacityObservation[], observation: CapacityObservation): CapacityObservation[] {
  const previous = observations.find((o) => o.kind === observation.kind && o.window_start === observation.window_start);
  return retainObservations([...observations.filter((o) => o !== previous), { ...observation, spent_usd: Math.max(previous?.spent_usd ?? 0, observation.spent_usd) }]);
}

export function freshObservation(o: CapacityObservation, now: Date): boolean {
  const age = now.getTime() - Date.parse(o.observed_at);
  return age >= 0 && age <= MAX_AGE_MS;
}

function shares(mix: ModelSpend): Record<string, number> | null {
  if (mix === null) return null;
  const values = Object.values(mix);
  if (values.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const total = values.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  return Object.fromEntries(Object.entries(mix).map(([m, v]) => [m, v / total]));
}

export function compatibleMix(a: ModelSpend, b: ModelSpend): boolean {
  const x = shares(a), y = shares(b);
  if (!x || !y) return false;
  const distance = [...new Set([...Object.keys(x), ...Object.keys(y)])].reduce((d, m) => d + Math.abs((x[m] ?? 0) - (y[m] ?? 0)), 0) / 2;
  return distance <= MIX_DISTANCE + 1e-12;
}

export function selectCapacity(observations: CapacityObservation[], now: Date, estimate: number, projectedMix: ModelSpend): number | null {
  const recent = retainObservations(observations).filter((o) => freshObservation(o, now));
  const guards = recent.filter((h) => h.kind === "hit").map((h) => {
    const safe = recent.filter((c) => c.kind === "closed" && c.window_start !== h.window_start && Date.parse(c.observed_at) > Date.parse(h.observed_at) && c.spent_usd > h.spent_usd && compatibleMix(c.model_spend_usd, projectedMix));
    return safe.length >= CORROBORATING_WINDOWS ? Math.max(...safe.map((c) => c.spent_usd)) : h.spent_usd;
  }).filter((guard) => guard >= 2 * estimate);
  return guards.length ? Math.min(...guards) : null;
}

/** The strict comparison is shared with the historical snapshot replay. */
export function exceedsCapacity(spent: number, inFlight: number, estimate: number, capacity: number | null): boolean {
  return capacity !== null && spent + inFlight + estimate > capacity;
}
