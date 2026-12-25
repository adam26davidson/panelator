import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ceilCent, estimate, type Estimate, type Inputs } from "../src/s3-cost.ts";
import { LOCK_DAY_CANDIDATES, type Prices } from "../src/s3-options.ts";

const GB = 2 ** 30;
const prices: Prices = {
  version: 1, currency: "USD", price_date: "2026-01-01", source: ["synthetic"], max_age_days: 90,
  regions: { r1: { storage_gb_month: 0.02, put_per_1000: 0.005, list_per_1000: 0.005, get_per_1000: 0.0004, transfer_out_gb: 0.09, inter_region_gb: 0.1, alarm_month: 0.1 } },
};
const base: Inputs = {
  format: "panelator-recovery-s3-inputs", version: 1, basis: "measured", region: "r1", protection: "versioned", lock_days: null, copy: "none",
  repository_bytes: 10 * GB, objects_now: 1000, added_bytes_per_day: GB, objects_per_run: 5, runs_per_day: 24, spread: { low: 0.5, high: 2 }, horizon_months: 2,
  drills: { sample_per_month: 0, sample_bytes: 0, sample_objects: 0, full_per_year: 0 }, alarms: 0, cap_usd: 100, committed_usd: 0,
};
const NOW = new Date("2026-01-10T00:00:00Z");
const est = (o: Partial<Inputs> = {}, n = NOW): Estimate => { const r = estimate({ ...base, ...o }, prices, n); if ("problems" in r) throw new Error(r.problems.join()); return r; };
const line = (e: Estimate, m: number, item: string): number => e.months[m - 1]!.lines.find((l) => l.item === item)!.usd;

describe("spec 456 AC-14: the worked figures", () => {
  it("month 1 expected", () => {
    const e = est();
    expect(line(e, 1, "storage")).toBeCloseTo(0.8, 10);
    expect(line(e, 1, "puts")).toBeCloseTo(0.018, 10);
    expect(line(e, 1, "lists")).toBeCloseTo(0.018, 10);
    expect(e.months[0]!.expected).toBeCloseTo(0.836, 10);
    expect(ceilCent(e.months[0]!.expected)).toBe(0.84);
  });
  it("month 1 and month 2 high", () => {
    const e = est();
    expect(e.months[0]!.high).toBeCloseTo(1.4684, 10);
    expect(ceilCent(e.months[0]!.high)).toBe(1.47);
    expect(e.months[1]!.high).toBeCloseTo(2.6936, 10);
    expect(ceilCent(e.months[1]!.high)).toBe(2.7);
    expect(e.months[0]!.low).toBeLessThan(e.months[0]!.expected);
  });
  it("rounds up to the cent without noise", () => { expect(ceilCent(0.8)).toBe(0.8); expect(ceilCent(0.1 + 0.2)).toBe(0.3); expect(ceilCent(0)).toBe(0); });
  it("has the lines noncurrent_versions and key at 0 with their reasons", () => {
    const e = est();
    expect(e.months[0]!.lines.find((l) => l.item === "noncurrent_versions")).toEqual({ item: "noncurrent_versions", usd: 0, reason: "immutable-keys" });
    expect(e.months[0]!.lines.find((l) => l.item === "key")).toEqual({ item: "key", usd: 0, reason: "sse-s3" });
  });
});

describe("spec 456 AC-14: each line with one input changed", () => {
  it("monitoring is the alarms at the alarm price", () => { expect(line(est({ alarms: 3 }), 1, "monitoring")).toBeCloseTo(0.3, 10); });
  it("drills price gets, listings and transfer out", () => {
    const e = est({ drills: { sample_per_month: 2, sample_bytes: GB, sample_objects: 1000, full_per_year: 12 } });
    // expected month 1: objects 4600 (5 pages), bytes 40 GB; restores 3
    const gets = 2 * 1000 + 4600;
    const out = 2 * GB + 40 * GB;
    const want = (gets / 1000) * 0.0004 + ((3 * 5) / 1000) * 0.005 + (out / GB) * 0.09;
    expect(line(e, 1, "drills")).toBeCloseTo(want, 10);
  });
  it("copies double storage and puts, and other-region adds replication", () => {
    const one = est(), same = est({ copy: "same-region" }), other = est({ copy: "other-region" });
    expect(line(same, 1, "storage")).toBeCloseTo(2 * line(one, 1, "storage"), 10);
    expect(line(same, 1, "puts")).toBeCloseTo(2 * line(one, 1, "puts"), 10);
    expect(line(same, 1, "lists")).toBeCloseTo(line(one, 1, "lists"), 10);
    expect(line(same, 1, "replication")).toBe(0);
    expect(line(other, 1, "replication")).toBeCloseTo(30 * 0.1, 10);
  });
  it("storage grows with the horizon, since nothing is removed", () => {
    const e = est({ horizon_months: 3 });
    expect(line(e, 3, "storage")).toBeCloseTo(((10 + 90) * 0.02), 10);
  });
  it("gives the locked exposure for a locked variant and null otherwise", () => {
    expect(est().locked_exposure_usd_per_gb).toBeNull();
    expect(est({ protection: "locked-governance", lock_days: 90 }).locked_exposure_usd_per_gb).toBeCloseTo(0.02 * 3, 10);
    expect(est({ protection: "locked-compliance", lock_days: 365, copy: "same-region" }).locked_exposure_usd_per_gb).toBeCloseTo((0.02 * 365 / 30) * 2, 10);
  });
  it("holds the lock-day candidates equal to the options file's", () => {
    const here = join(dirname(fileURLToPath(import.meta.url)), "..");
    const o = parse(readFileSync(join(here, "s3-options.yaml"), "utf8"));
    expect(o.protection["locked-governance"].lock_days).toEqual([...LOCK_DAY_CANDIDATES]);
    expect(estimate({ ...base, protection: "locked-governance", lock_days: 30 }, prices, NOW)).not.toHaveProperty("problems");
    expect(estimate({ ...base, protection: "locked-governance", lock_days: 31 }, prices, NOW)).toEqual({ problems: ["lock-days-mismatch"] });
  });
});

describe("spec 456 AC-14: each problem code", () => {
  const codes = (o: unknown): string[] => (estimate(o, prices, NOW) as { problems: string[] }).problems;
  it("refuses an input outside the form, with no figure", () => {
    expect(codes(null)).toEqual(["inputs-type"]);
    expect(codes({ ...base, extra: 1 })).toEqual(["inputs-keys"]);
    const { alarms: _a, ...rest } = base;
    expect(codes(rest)).toEqual(["inputs-keys"]);
    expect(codes({ ...base, format: "x" })).toEqual(["inputs-format"]);
    expect(codes({ ...base, version: 2 })).toEqual(["inputs-version"]);
    expect(codes({ ...base, basis: "guess" })).toEqual(["inputs-basis"]);
    expect(codes({ ...base, region: 5 })).toEqual(["inputs-region"]);
    expect(codes({ ...base, region: "r2" })).toEqual(["region-no-prices"]);
    expect(codes({ ...base, protection: "none" })).toEqual(["inputs-protection"]);
    expect(codes({ ...base, lock_days: 30 })).toEqual(["lock-days-mismatch"]);
    expect(codes({ ...base, protection: "locked-compliance", lock_days: null })).toEqual(["lock-days-mismatch"]);
    expect(codes({ ...base, copy: "three" })).toEqual(["inputs-copy"]);
    expect(codes({ ...base, repository_bytes: -1 })).toEqual(["inputs-number"]);
    expect(codes({ ...base, cap_usd: Number.NaN })).toEqual(["inputs-number"]);
    expect(codes({ ...base, spread: { low: 0, high: 2 } })).toEqual(["inputs-spread"]);
    expect(codes({ ...base, spread: { low: 0.5, high: 0.9 } })).toEqual(["inputs-spread"]);
    expect(codes({ ...base, horizon_months: 0 })).toEqual(["inputs-horizon"]);
    expect(codes({ ...base, horizon_months: 37 })).toEqual(["inputs-horizon"]);
    expect(codes({ ...base, drills: { sample_per_month: 1 } })).toEqual(["inputs-drills"]);
    expect(estimate({ ...base, region: "r2" }, prices, NOW)).not.toHaveProperty("months");
  });
});

describe("spec 456 AC-15: a statement, never a reservation", () => {
  it("states the high case of the last month rounded up, in the three fields of the gate", () => {
    const s = est().statement;
    expect(Object.keys(s).sort()).toEqual(["expected_monthly_usd", "what", "why"]);
    expect(s.expected_monthly_usd).toBe(2.7);
    expect(s.what.length).toBeGreaterThanOrEqual(10);
    expect(s.why.length).toBeGreaterThanOrEqual(10);
    expect(s.what + s.why).toMatch(/recovery repository/);
    expect(s.what + s.why).toMatch(/design/);
  });
  it("fits within the cap with a commitment", () => {
    const e = est({ committed_usd: 2, cap_usd: 5 });
    expect(e).toMatchObject({ fits: true, months_within_cap: 2, reasons: [] });
  });
  it("counts the leading months that fit", () => {
    expect(est({ committed_usd: 2, cap_usd: 4.5 })).toMatchObject({ fits: false, months_within_cap: 1, reasons: ["over-cap-within-horizon"] });
  });
  it("names a zero cap and an exceeded cap", () => {
    expect(est({ cap_usd: 0 })).toMatchObject({ fits: false, months_within_cap: 0, reasons: ["cap-zero"] });
    expect(est({ cap_usd: 1 })).toMatchObject({ months_within_cap: 0, reasons: ["over-cap"] });
  });
  it("names stale prices by the age counted from the price date", () => {
    expect(est({}, new Date("2026-04-01T00:00:00Z"))).toMatchObject({ price_age_days: 90, reasons: [], fits: true });
    expect(est({}, new Date("2026-04-02T00:00:00Z"))).toMatchObject({ price_age_days: 91, reasons: ["prices-stale"], fits: false });
  });
  it("names a synthetic basis, in the order of the reasons", () => {
    expect(est({ basis: "synthetic" })).toMatchObject({ fits: false, months_within_cap: 2, reasons: ["basis-synthetic"] });
    expect(est({ basis: "synthetic", cap_usd: 0 }, new Date("2027-01-01T00:00:00Z")).reasons).toEqual(["cap-zero", "prices-stale", "basis-synthetic"]);
  });
});

describe("spec 456 AC-15: calls nothing", () => {
  const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
  const added = ["s3-mirror.ts", "s3-versions.ts", "s3-options.ts", "s3-cost.ts", "s3-plan.ts"];
  const files = [
    ...readdirSync(join(pkg, "src")).filter((f) => added.includes(f)).map((f) => join(pkg, "src", f)),
    ...readdirSync(join(pkg, "infra")).map((f) => join(pkg, "infra", f)),
    join(pkg, "s3-options.yaml"), join(pkg, "s3-prices.yaml"),
  ];
  const names = ["reserve" + "Spend", "set" + "Parameter", "aws_cap" + "_usd"];
  const code = (t: string): string => t.split("\n").map((l) => l.replace(/\/\/.*$/, "").replace(/(^|\s)#.*$/, "")).join("\n");
  it("names no part of the gate outside a comment, imports nothing of the scheduler and reads no state", () => {
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const f of files) {
      const t = code(readFileSync(f, "utf8"));
      for (const n of names) expect(t.includes(n), `${f} ${n}`).toBe(false);
      expect(/from\s+["'][^"']*scheduler/.test(t), f).toBe(false);
      expect(/panelator-scheduler|state_dir/.test(t), f).toBe(false);
    }
  });
  it("imports nothing but types in s3-cost.ts", () => {
    const t = readFileSync(join(pkg, "src", "s3-cost.ts"), "utf8");
    const imports = [...t.matchAll(/^import\s.*$/gm)].map((m) => m[0]);
    expect(imports.length).toBeGreaterThan(0);
    for (const i of imports) expect(i).toMatch(/^import type /);
  });
});
