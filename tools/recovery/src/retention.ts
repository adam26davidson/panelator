// The retention model (spec 449 AC-18): which recovery points the policy's model keeps, as a dry plan over checkpoints.
// It changes nothing and no function of the package applies it: applying it is repository maintenance, which a later
// decision reconciles with object versions.

export interface RetentionPoint { id: string; checkpoint: string; usable: boolean }
export interface RetentionModel { hourly: number; daily: number; weekly: number; monthly: number; keep_last_usable: boolean }
export interface Kept { id: string; checkpoint: string; reasons: string[] }
export interface Expired { id: string; checkpoint: string; reason: "unusable" | "outside-model" }
export interface RetentionPlan { format: "panelator-recovery-retention-plan"; version: 1; dry_run: true; keep: Kept[]; expire: Expired[] }

const two = (n: number): string => String(n).padStart(2, "0");

function isoWeekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${two(week)}`;
}
const KEYS: Array<[keyof Omit<RetentionModel, "keep_last_usable">, (d: Date) => string]> = [
  ["hourly", (d) => `${d.toISOString().slice(0, 13)}`],
  ["daily", (d) => d.toISOString().slice(0, 10)],
  ["weekly", isoWeekKey],
  ["monthly", (d) => d.toISOString().slice(0, 7)],
];

const order = (a: { checkpoint: string; id: string }, b: { checkpoint: string; id: string }): number =>
  a.checkpoint < b.checkpoint ? -1 : a.checkpoint > b.checkpoint ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

export function planRetention(points: RetentionPoint[], model: RetentionModel, nowMs: number): RetentionPlan {
  const reasons = new Map<string, Set<string>>();
  const add = (id: string, r: string): void => { let s = reasons.get(id); if (!s) reasons.set(id, (s = new Set())); s.add(r); };
  const ms = (p: RetentionPoint): number => Date.parse(p.checkpoint);
  const future = points.filter((p) => ms(p) > nowMs);
  for (const p of future) add(p.id, "future");
  const usable = points.filter((p) => p.usable && ms(p) <= nowMs).sort((a, b) => order(b, a));
  for (const [name, keyOf] of KEYS) {
    const n = model[name];
    const seen = new Set<string>();
    for (const p of usable) {
      const key = keyOf(new Date(ms(p)));
      if (seen.has(key)) continue;
      if (seen.size >= n) break;
      seen.add(key);
      add(p.id, name);
    }
  }
  if (usable[0] !== undefined) add(usable[0].id, "last-usable");
  const keep: Kept[] = [];
  const expire: Expired[] = [];
  for (const p of points) {
    const r = reasons.get(p.id);
    if (r !== undefined) keep.push({ id: p.id, checkpoint: p.checkpoint, reasons: [...r].sort() });
    else expire.push({ id: p.id, checkpoint: p.checkpoint, reason: p.usable ? "outside-model" : "unusable" });
  }
  keep.sort(order);
  expire.sort(order);
  return { format: "panelator-recovery-retention-plan", version: 1, dry_run: true, keep, expire };
}
