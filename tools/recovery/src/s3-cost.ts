// An offline cost model for the private S3 copy of the recovery repository (spec 456 AC-14, AC-15). It calls nothing and
// reads nothing: it turns inputs and a dated price table into figures and a statement of the shape a launcher gives the
// spend gate of spec 022. The statement is only that; this file makes no reservation and changes no cap.
import type { Prices } from "./s3-options.ts";

const GB = 2 ** 30;
const DAY_MS = 86_400_000;
const LOCK_DAYS = [30, 90, 365];
const PROTECTION = ["versioned", "locked-governance", "locked-compliance"];
const COPY = ["none", "same-region", "other-region"];

export interface Inputs {
  format: "panelator-recovery-s3-inputs"; version: 1; basis: "synthetic" | "measured"; region: string;
  protection: string; lock_days: number | null; copy: string;
  repository_bytes: number; objects_now: number; added_bytes_per_day: number; objects_per_run: number; runs_per_day: number;
  spread: { low: number; high: number }; horizon_months: number;
  drills: { sample_per_month: number; sample_bytes: number; sample_objects: number; full_per_year: number };
  alarms: number; cap_usd: number; committed_usd: number;
}
export interface Line { item: string; usd: number; reason?: string }
export interface Month { month: number; low: number; expected: number; high: number; lines: Line[] }
export interface Estimate {
  format: "panelator-recovery-s3-estimate"; version: 1; basis: string; inputs: Inputs; price_date: string; price_age_days: number;
  months: Month[]; locked_exposure_usd_per_gb: number | null;
  statement: { what: string; expected_monthly_usd: number; why: string };
  fits: boolean; months_within_cap: number; reasons: string[];
}
export type EstimateResult = Estimate | { problems: string[] };

/** The next cent, undisturbed by floating-point noise below a millionth of a cent. */
export const ceilCent = (x: number): number => Math.ceil(Number((x * 100).toFixed(6))) / 100;

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const keysAre = (v: Record<string, unknown>, k: string[]): boolean => Object.keys(v).length === k.length && k.every((x) => x in v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function check(i: unknown, prices: Prices): string[] {
  if (!isObj(i)) return ["inputs-type"];
  const p: string[] = [];
  const bad = (c: string): void => { if (!p.includes(c)) p.push(c); };
  const top = ["format", "version", "basis", "region", "protection", "lock_days", "copy", "repository_bytes", "objects_now", "added_bytes_per_day", "objects_per_run", "runs_per_day", "spread", "horizon_months", "drills", "alarms", "cap_usd", "committed_usd"];
  if (!keysAre(i, top)) { bad("inputs-keys"); return p; }
  if (i.format !== "panelator-recovery-s3-inputs") bad("inputs-format");
  if (i.version !== 1) bad("inputs-version");
  if (i.basis !== "synthetic" && i.basis !== "measured") bad("inputs-basis");
  if (typeof i.region !== "string") bad("inputs-region");
  else if (!isObj(prices.regions[i.region])) bad("region-no-prices");
  if (!PROTECTION.includes(i.protection)) bad("inputs-protection");
  else if (i.protection === "versioned" ? i.lock_days !== null : !LOCK_DAYS.includes(i.lock_days)) bad("lock-days-mismatch");
  if (!COPY.includes(i.copy)) bad("inputs-copy");
  for (const k of ["repository_bytes", "objects_now", "added_bytes_per_day", "objects_per_run", "runs_per_day", "alarms", "cap_usd", "committed_usd"]) if (!num(i[k])) bad("inputs-number");
  const s = i.spread;
  if (!isObj(s) || !keysAre(s, ["low", "high"]) || !(typeof s.low === "number" && typeof s.high === "number" && s.low > 0 && s.low <= 1 && s.high >= 1 && Number.isFinite(s.high))) bad("inputs-spread");
  if (!Number.isInteger(i.horizon_months) || i.horizon_months < 1 || i.horizon_months > 36) bad("inputs-horizon");
  const d = i.drills;
  if (!isObj(d) || !keysAre(d, ["sample_per_month", "sample_bytes", "sample_objects", "full_per_year"]) || !Object.values(d).every(num)) bad("inputs-drills");
  return p;
}

export function estimate(inputs: unknown, prices: Prices, now: Date): EstimateResult {
  const problems = check(inputs, prices);
  if (problems.length > 0) return { problems };
  const i = inputs as Inputs;
  const p = prices.regions[i.region]!;
  const copies = i.copy === "none" ? 1 : 2;
  const runs = i.runs_per_day * 30;

  const month = (f: number, m: number): Line[] => {
    const bytes = i.repository_bytes + f * i.added_bytes_per_day * 30 * m;
    const objects = i.objects_now + f * i.objects_per_run * runs * m;
    const pages = Math.ceil(objects / 1000);
    const restores = i.drills.sample_per_month + i.drills.full_per_year / 12;
    const gets = i.drills.sample_per_month * i.drills.sample_objects + (i.drills.full_per_year / 12) * objects;
    const out = i.drills.sample_per_month * i.drills.sample_bytes + (i.drills.full_per_year / 12) * bytes;
    return [
      { item: "storage", usd: (bytes / GB) * p.storage_gb_month * copies },
      { item: "puts", usd: ((f * i.objects_per_run * runs * copies) / 1000) * p.put_per_1000 },
      { item: "lists", usd: ((runs * pages) / 1000) * p.list_per_1000 },
      { item: "drills", usd: (gets / 1000) * p.get_per_1000 + (restores * pages / 1000) * p.list_per_1000 + (out / GB) * p.transfer_out_gb },
      { item: "replication", usd: i.copy === "other-region" ? ((f * i.added_bytes_per_day * 30) / GB) * p.inter_region_gb : 0 },
      { item: "noncurrent_versions", usd: 0, reason: "immutable-keys" },
      { item: "key", usd: 0, reason: "sse-s3" },
      { item: "monitoring", usd: i.alarms * p.alarm_month },
    ];
  };
  const total = (lines: Line[]): number => lines.reduce((a, l) => a + l.usd, 0);
  const months: Month[] = [];
  for (let m = 1; m <= i.horizon_months; m++) {
    const lines = month(1, m);
    months.push({ month: m, low: total(month(i.spread.low, m)), expected: total(lines), high: total(month(i.spread.high, m)), lines });
  }

  let within = 0;
  if (i.cap_usd !== 0) for (const mo of months) { if (mo.high + i.committed_usd <= i.cap_usd + 1e-9) within++; else break; }
  const price_age_days = Math.floor((now.getTime() - Date.parse(prices.price_date)) / DAY_MS);
  const reasons: string[] = [];
  if (i.cap_usd === 0) reasons.push("cap-zero");
  else if (within === 0) reasons.push("over-cap");
  else if (within < i.horizon_months) reasons.push("over-cap-within-horizon");
  if (price_age_days > prices.max_age_days) reasons.push("prices-stale");
  if (i.basis === "synthetic") reasons.push("basis-synthetic");

  return {
    format: "panelator-recovery-s3-estimate", version: 1, basis: i.basis, inputs: i, price_date: prices.price_date, price_age_days, months,
    locked_exposure_usd_per_gb: i.lock_days === null ? null : (p.storage_gb_month * i.lock_days) / 30 * copies,
    statement: {
      what: "Monthly cost of the private S3 copy of the recovery repository (high case, last month of the horizon)",
      expected_monthly_usd: ceilCent(months[months.length - 1]!.high),
      why: "Planned by the data protection and recovery design (spec 456): an offline estimate, which reserves nothing.",
    },
    fits: within === i.horizon_months && reasons.length === 0, months_within_cap: within, reasons,
  };
}
