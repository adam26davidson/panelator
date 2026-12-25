// The options file and the price table of the private S3 plan (spec 456 AC-12, AC-13, AC-16). Reads no file: the command does.
// A problem is a fixed code, never a value from a file.
import { parse } from "yaml";

export const REGIONS = ["us-east-2", "us-east-1", "us-west-2", "eu-central-1"] as const;
export const PROTECTION_VALUES = ["versioned", "locked-governance", "locked-compliance"] as const;
export const COPY_VALUES = ["none", "same-region", "other-region"] as const;
export const LOCK_DAY_CANDIDATES = [30, 90, 365] as const;
const NOTES = ["cli-profile-default", "other-us", "outside-us"];
const COVERS = ["bucket-mistake", "region-loss"];
const FORBIDDEN_KEYS = ["chosen", "default", "selected", "recommended"];

export const PREFLIGHT_IDS = [
  "dataset-allowlist", "measured-size-and-change", "account-and-region", "permissions", "protection-and-retention", "prices-reread", "cost-within-cap",
  "key-recovery", "restore-rehearsal", "transport-reviewed", "store-classified", "approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements",
] as const;
const MAINTAINER_IDS = ["approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements", "account-and-region", "protection-and-retention"];
const APPROVALS = ["approve-provisioning", "approve-private-uploads", "approve-recovery-key-arrangements"];
export const APPROVAL_PHRASE = "the maintainer's explicit answer to a question raised for that act";
export const NOT_FOLLOWING_PHRASE = "a merged pull request, a configured profile, a budget balance or a successful dry run";

export interface PreflightItem { id: string; asks: string; evidence: string; approver: "maintainer" | "operator" }
export interface ProtectionOption {
  describes: string; writer_can_remove: boolean; maintenance_can_remove_at_once: boolean; removable_before_lock_days_by_any_role: boolean;
  commitment_irreversible: boolean; lock_days?: number[];
}
export interface Options {
  version: 1;
  regions: Record<string, { notes: string[] }>;
  protection: Record<string, ProtectionOption>;
  copy: Record<string, { describes: string; covers: string[]; "account-loss": false }>;
  noncurrent_expiry: string[];
  preflight: PreflightItem[];
}
export type LoadedOptions = { ok: true; options: Options } | { ok: false; problems: string[] };

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameSet = (a: string[], b: readonly string[]): boolean => a.length === b.length && b.every((x) => a.includes(x));
const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

function forbiddenKey(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(forbiddenKey);
  if (!isObj(v)) return false;
  return Object.entries(v).some(([k, x]) => FORBIDDEN_KEYS.includes(k) || forbiddenKey(x));
}

export function loadOptions(text: string): LoadedOptions {
  let raw: unknown;
  try { raw = parse(text); } catch { return { ok: false, problems: ["file"] }; }
  if (!isObj(raw)) return { ok: false, problems: ["file"] };
  const problems: string[] = [];
  const bad = (c: string): void => { if (!problems.includes(c)) problems.push(c); };
  if (!sameSet(Object.keys(raw), ["version", "regions", "protection", "copy", "noncurrent_expiry", "preflight"])) bad("keys");
  if (raw.version !== 1) bad("version");
  if (forbiddenKey(raw)) bad("forbidden-key");

  const regions = raw.regions;
  if (!isObj(regions) || !sameSet(Object.keys(regions), REGIONS)) bad("regions");
  else for (const [r, v] of Object.entries(regions)) {
    if (!isObj(v) || !sameSet(Object.keys(v), ["notes"]) || !Array.isArray(v.notes) || v.notes.some((n: unknown) => typeof n !== "string" || !NOTES.includes(n))) { bad("region-notes"); continue; }
    if ((v.notes as string[]).includes("cli-profile-default") !== (r === "us-east-2")) bad("region-notes");
  }

  const protection = raw.protection;
  if (!isObj(protection) || !sameSet(Object.keys(protection), PROTECTION_VALUES)) bad("protection");
  else for (const [name, v] of Object.entries(protection)) {
    const locked = name !== "versioned";
    const keys = ["describes", "writer_can_remove", "maintenance_can_remove_at_once", "removable_before_lock_days_by_any_role", "commitment_irreversible", ...(locked ? ["lock_days"] : [])];
    if (!isObj(v) || !sameSet(Object.keys(v), keys) || !str(v.describes)) { bad("protection-fields"); continue; }
    for (const b of keys.slice(1, 5)) if (typeof v[b] !== "boolean") bad("protection-fields");
    if (v.writer_can_remove !== false) bad("protection-values");
    if (v.maintenance_can_remove_at_once !== !locked) bad("protection-values");
    if (v.removable_before_lock_days_by_any_role !== !locked) bad("protection-values");
    if (v.commitment_irreversible !== (name === "locked-compliance")) bad("protection-values");
    if (locked && (!Array.isArray(v.lock_days) || !sameSet(v.lock_days.map(String), LOCK_DAY_CANDIDATES.map(String)) || v.lock_days.length !== 3)) bad("lock-days");
  }

  const copy = raw.copy;
  if (!isObj(copy) || !sameSet(Object.keys(copy), COPY_VALUES)) bad("copy");
  else for (const v of Object.values(copy)) {
    if (!isObj(v) || !sameSet(Object.keys(v), ["describes", "covers", "account-loss"]) || !str(v.describes)) { bad("copy-fields"); continue; }
    if (v["account-loss"] !== false) bad("copy-account-loss");
    if (!Array.isArray(v.covers) || v.covers.some((c: unknown) => typeof c !== "string" || !COVERS.includes(c))) bad("copy-covers");
  }

  if (!Array.isArray(raw.noncurrent_expiry) || raw.noncurrent_expiry.length !== 1 || raw.noncurrent_expiry[0] !== "none") bad("noncurrent-expiry");

  const pre = raw.preflight;
  if (!Array.isArray(pre) || pre.length !== PREFLIGHT_IDS.length) bad("preflight");
  else pre.forEach((it: unknown, i: number) => {
    if (!isObj(it) || !sameSet(Object.keys(it), ["id", "asks", "evidence", "approver"]) || !str(it.asks) || !str(it.evidence)) { bad("preflight-fields"); return; }
    if (it.id !== PREFLIGHT_IDS[i]) { bad("preflight-id"); return; }
    if (it.approver !== (MAINTAINER_IDS.includes(it.id) ? "maintainer" : "operator")) bad("preflight-approver");
    if (APPROVALS.includes(it.id) && !(it.asks.includes(APPROVAL_PHRASE) && it.asks.includes(NOT_FOLLOWING_PHRASE))) bad("preflight-approval-text");
  });

  return problems.length > 0 ? { ok: false, problems } : { ok: true, options: raw as unknown as Options };
}

export const PRICE_FIELDS = ["storage_gb_month", "put_per_1000", "list_per_1000", "get_per_1000", "transfer_out_gb", "inter_region_gb", "alarm_month"] as const;
export type PriceField = (typeof PRICE_FIELDS)[number];
export type RegionPrices = Record<PriceField, number>;
export interface Prices { version: 1; currency: "USD"; price_date: string; source: string[]; max_age_days: number; regions: Record<string, RegionPrices> }
export type LoadedPrices = { ok: true; prices: Prices } | { ok: false; problems: string[] };

export function loadPrices(text: string, regions: readonly string[] = REGIONS): LoadedPrices {
  let raw: unknown;
  try { raw = parse(text); } catch { return { ok: false, problems: ["prices-file"] }; }
  if (!isObj(raw)) return { ok: false, problems: ["prices-file"] };
  const problems: string[] = [];
  const bad = (c: string): void => { if (!problems.includes(c)) problems.push(c); };
  if (!sameSet(Object.keys(raw), ["version", "currency", "price_date", "source", "max_age_days", "regions"])) bad("prices-keys");
  if (raw.version !== 1) bad("prices-version");
  if (raw.currency !== "USD") bad("prices-currency");
  const date = raw.price_date instanceof Date ? raw.price_date.toISOString().slice(0, 10) : raw.price_date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) bad("prices-date");
  if (!Array.isArray(raw.source) || raw.source.length === 0 || raw.source.some((s: unknown) => !str(s))) bad("prices-source");
  if (raw.max_age_days !== 90) bad("prices-max-age");
  if (!isObj(raw.regions) || !sameSet(Object.keys(raw.regions), regions)) bad("prices-regions");
  else for (const v of Object.values(raw.regions)) {
    if (!isObj(v) || !sameSet(Object.keys(v), PRICE_FIELDS) || PRICE_FIELDS.some((f) => typeof v[f] !== "number" || !(v[f] > 0) || !Number.isFinite(v[f]))) bad("prices-figures");
  }
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, prices: { ...(raw as any), price_date: date } as Prices };
}
