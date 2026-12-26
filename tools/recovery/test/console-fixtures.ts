// Test-only: the ten recovery console documents of spec 476 AC-19, each built with `consoleSummary` from synthetic inputs made
// by the package's own functions and a clock value given here. Nothing here reads a clock, a file or the network.
import { consoleSummary, type ConsoleSummary, type ConsoleSummaryInput } from "../src/console-summary.ts";
import { drillSummary } from "../src/drill-record.ts";
import { assess } from "../src/headroom-assess.ts";
import { assessHealth, HEALTH_CONDITIONS, HEALTH_REASONS, type HealthEvent } from "../src/health.ts";
import { parseReport, summarize } from "../src/plan-build.ts";
import { estimate } from "../src/s3-cost.ts";
import type { Prices } from "../src/s3-options.ts";
import { dataset, excluded, fixtureCatalog, loaded, mainPolicy } from "./helpers.ts";
import { DAY, drill, healthyInput, HOUR, notStored, stored, synthetic } from "./health-fixtures.ts";

const GB = 2 ** 30;
export const NOW_MS = Date.parse("2026-12-26T10:36:00Z");
const iso = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`;
export const FIXTURE_NAMES = ["disabled", "synthetic", "hostWasOff", "mixedCoverage", "overCap", "sectionsUnavailable", "shrinkingSource", "futurePrices", "largest", "verified"] as const;
export type FixtureName = (typeof FIXTURE_NAMES)[number];

export const PRICES: Prices = {
  version: 1, currency: "USD", price_date: "2026-12-12", source: ["synthetic"], max_age_days: 90,
  regions: { r1: { storage_gb_month: 0.02, put_per_1000: 0.005, list_per_1000: 0.005, get_per_1000: 0.0004, transfer_out_gb: 0.09, inter_region_gb: 0.1, alarm_month: 0.1 } },
};
const INPUTS = {
  format: "panelator-recovery-s3-inputs", version: 1, basis: "measured", region: "r1", protection: "versioned", lock_days: null, copy: "none",
  repository_bytes: 10 * GB, objects_now: 1000, added_bytes_per_day: GB, objects_per_run: 5, runs_per_day: 24, spread: { low: 0.5, high: 2 }, horizon_months: 2,
  drills: { sample_per_month: 0, sample_bytes: 0, sample_objects: 0, full_per_year: 0 }, alarms: 0, cap_usd: 100, committed_usd: 0,
};
export function estimateFor(over: Record<string, unknown> = {}, prices: Prices = PRICES, nowMs: number = NOW_MS): any {
  const r = estimate({ ...INPUTS, ...over }, prices, new Date(nowMs));
  if ("problems" in r) throw new Error(r.problems.join());
  return r;
}

const ds = (id: string, o: Record<string, unknown> = {}): any => ({
  id, state: "local-copy-only", complete: true, privacy: "internal", treatment: "protect", files: 10, directories: 2, links: 1, other: 0, bytes: 1000, allocated_bytes: 4096, ...o,
});
export const inventoryReport = (datasets: any[], o: Record<string, unknown> = {}): any => ({
  format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: iso(NOW_MS - 30 * 60_000), host_label: "canary-host",
  limits: { max_depth: 8, max_entries: 1000 }, roots: [{ index: 0, kind: "alpha", status: "scanned", datasets }], not_scanned: [], gaps: [], healthy: true, ...o,
});
const roomy = { bytes: 100 * GB, inodes: 10_000_000, used: 5 * GB };
export function headroomFor(over: Record<string, unknown> = {}): any {
  return assess({
    paths: [{ role: "source", status: "ok", dev: 1 }, { role: "staging", status: "ok", dev: 2 }], readings: [roomy, roomy],
    inventory: inventoryReport([ds("a"), ds("b", { bytes: 9000 })], { catalog_version: 3, host_label: "h" }), previousInventory: null, previous: null,
    windowS: 900, maxScratchBytes: null, maxScratchInodes: null, hostLabel: "h", now: new Date(NOW_MS), ...over,
  }).document;
}
export function policySummary(): any {
  const cat = loaded(fixtureCatalog([
    dataset("a", [["alpha", "a"]], { priority: "critical" }), dataset("b", [["alpha", "b"]]), dataset("c", [["alpha", "c"]]), excluded("x", [["alpha", "x"]]),
  ]));
  const row = (id: string, o: Record<string, unknown> = {}) => ({ id, state: "local-copy-only", complete: true, files: 2, bytes: 100, ...o });
  const rep = parseReport({
    format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: iso(NOW_MS - 30 * 60_000), host_label: "canary-host",
    roots: [{ index: 0, kind: "alpha", status: "scanned", unclassified: { entries: 0 }, datasets: [row("a"), row("b"), row("c", { state: "denied", bytes: null, files: null })] }], not_scanned: [],
  }, 1);
  return summarize({ catalog: cat, policy: mainPolicy(), report: rep!, roots: [{ kind: "alpha", path: "/canary/p" }], now: new Date(NOW_MS) } as any);
}

const sum = (r: ReturnType<typeof drill>) => drillSummary(r);
const goodDrills = (): any[] => [sum(drill("sample", NOW_MS - 15 * 60_000)), sum(drill("full", NOW_MS - 6 * 60_000))];
const goodInventory = (): any => inventoryReport([ds("a", { state: "restore-verified" }), ds("b"), ds("c", { state: "remotely-protected" })]);

function inputs(over: Partial<ConsoleSummaryInput> = {}): ConsoleSummaryInput {
  return {
    health: assessHealth(healthyInput(NOW_MS), NOW_MS), inventory: goodInventory(), policy: policySummary(), drills: goodDrills(),
    headroom: headroomFor(), estimate: estimateFor({ basis: "measured" }, PRICES), ...over,
  };
}

function largestInput(): ConsoleSummaryInput {
  const ev = assessHealth(healthyInput(NOW_MS), NOW_MS) as HealthEvent;
  const reasons = [...HEALTH_REASONS.slice(0, 7).map((code) => ({ code, count: Number.MAX_SAFE_INTEGER })), { code: "other", count: Number.MAX_SAFE_INTEGER }];
  ev.conditions = HEALTH_CONDITIONS.map((code) => ({
    code, area: ({ "evidence-missing": "evidence", "never-run": "heartbeat", "heartbeat-missing": "heartbeat", "backup-stale": "backup", "backup-never": "backup", "backup-failing": "backup", "backup-partial": "backup", "restore-failed": "restore", "restore-partial": "restore", "restore-stale": "restore", "restore-never": "restore", "capacity-deferred": "capacity", "capacity-cost": "capacity" } as const)[code],
    count: Number.MAX_SAFE_INTEGER, total: Number.MAX_SAFE_INTEGER, age_s: Number.MAX_SAFE_INTEGER, by_priority: {}, reasons,
  })) as HealthEvent["conditions"];
  const BIG = Number.MAX_SAFE_INTEGER;
  const lossRows = [{ priority: "critical", window_s: BIG, rpo_s: BIG, met: false }, { priority: "standard", window_s: BIG, rpo_s: BIG, met: false }];
  const dr = (kind: string): any => ({
    ...sum(drill(kind as "sample", NOW_MS)), loss: lossRows, timing: { verify_s: 1, restore_s: 1, checks_s: 1, total_s: BIG, rto_s: BIG, met: false },
    coverage: { "restore-verified": BIG, "digest-verified": BIG, "check-failed": BIG, "not-in-set": BIG, "not-restored": BIG },
    gaps: HEALTH_REASONS.slice(0, 9).map((code, i) => ({ code, count: BIG - i })),
  });
  const pol = policySummary();
  pol.classes = ["critical", "standard", "other", "unclassified", "excluded"].map((c) => ({ class: c, datasets: BIG, capture: BIG, deny: BIG, absent: BIG, exclude: BIG, bytes: BIG }));
  pol.reasons = ["nonconforming", "stale-evidence", "evidence-from-future", "no-evidence", "state-unsupported", "state-denied", "state-unknown", "conflicting-roots", "evidence-incomplete"].map((code, i) => ({ code, count: BIG - i }));
  const inv = goodInventory();
  inv.gaps = ["root-missing", "root-denied", "root-not-a-directory", "root-link", "entry-limit", "depth-limit", "directory-denied", "mount-not-crossed", "entry-unreadable"].map((code) => ({ code, root: 0, dataset: null }));
  const head = headroomFor();
  Object.assign(head, { decision: "defer", next_check_at: "2026-12-26T11:00:00Z", reasons: HEALTH_REASONS.slice(0, 9).map((code) => ({ code, path: null, volume: null })) });
  Object.assign(head.estimate, { source_bytes: BIG, peak_bytes: BIG, growth: { over_s: 3600, bytes_per_hour: -BIG, inodes_per_hour: 0 }, incomplete: BIG });
  head.volumes = [{ free_bytes: BIG, after_bytes: BIG }];
  const est = estimateFor({ cap_usd: 1_000_000, horizon_months: 36, lock_days: 365, protection: "locked-compliance", copy: "other-region" });
  Object.assign(est, { price_age_days: -BIG, months_within_cap: BIG, reasons: HEALTH_REASONS.slice(0, 9), statement: { ...est.statement, expected_monthly_usd: 90071992547409.91 } });
  est.inputs = { ...est.inputs, repository_bytes: BIG, added_bytes_per_day: BIG, cap_usd: 90071992547409.91, committed_usd: 90071992547409.91 };
  return { health: ev, inventory: inv, policy: pol, drills: [dr("sample"), dr("full")], headroom: head, estimate: est };
}

export function fixtureInputs(name: FixtureName): ConsoleSummaryInput {
  switch (name) {
    case "disabled": return inputs({ health: assessHealth({ activation: "never-enabled" } as never, NOW_MS) });
    case "synthetic": return inputs({
      health: assessHealth(healthyInput(NOW_MS, { activation: "test", drills: [synthetic("sample", NOW_MS - DAY * 1000), synthetic("full", NOW_MS - DAY * 1000)] }), NOW_MS),
      drills: [sum(synthetic("sample", NOW_MS - 3600_000)), sum(synthetic("full", NOW_MS - 3600_000))], estimate: estimateFor({ basis: "synthetic" }),
    });
    case "hostWasOff": return inputs({ health: assessHealth(healthyInput(NOW_MS, { runs: [stored(NOW_MS - 30 * HOUR * 1000)] }), NOW_MS) });
    case "mixedCoverage": return inputs({
      health: assessHealth(healthyInput(NOW_MS, {
        runs: [stored(NOW_MS - 30 * 60_000, ["alpha-hourly"]), stored(NOW_MS - 3 * DAY * 1000, ["beta-daily"]), notStored(NOW_MS - 20 * 60_000, "interrupted", ["source-busy"])],
        drills: [drill("sample", NOW_MS - DAY * 1000)],
      }), NOW_MS),
      inventory: inventoryReport([ds("a", { state: "restore-verified" }), ds("b", { state: "remotely-protected" }), ds("c"), ds("d", { state: "denied", bytes: null, files: null, directories: null, links: null, other: null, allocated_bytes: null }), ds("e", { state: "unknown", complete: false }), ds("f", { state: "not-present", bytes: null, files: null, directories: null, links: null, other: null, allocated_bytes: null })],
        { gaps: [{ code: "local-copy-only", root: 0, dataset: "c" }, { code: "directory-denied", root: 0, dataset: "d" }, { code: "local-copy-only", root: 0, dataset: "x" }] }),
      drills: [sum(drill("sample", NOW_MS - DAY * 1000))],
    });
    case "overCap": {
      const old: Prices = { ...PRICES, price_date: "2026-06-01" };
      return inputs({
        health: assessHealth(healthyInput(NOW_MS, { headroom: { decision: "defer", reasons: ["peak-exceeds-headroom"], next_check_at: "2026-12-26T11:30:00Z" }, estimate: { fits: false, reasons: ["over-cap", "prices-stale"] } }), NOW_MS),
        headroom: headroomFor({ readings: [roomy, { bytes: 1000, inodes: 100, used: 0 }] }), estimate: estimateFor({ cap_usd: 0.5 }, old),
      });
    }
    case "sectionsUnavailable": return { health: assessHealth(healthyInput(NOW_MS), NOW_MS), inventory: null, policy: null, drills: null, headroom: null, estimate: null };
    case "shrinkingSource": {
      const prev = inventoryReport([ds("a", { bytes: 50_000_000 })], { catalog_version: 3, host_label: "h", observed_at: iso(NOW_MS - 3600_000 - 60_000) });
      const cur = inventoryReport([ds("a", { bytes: 1000 })], { catalog_version: 3, host_label: "h", observed_at: iso(NOW_MS - 60_000) });
      return inputs({ headroom: headroomFor({ inventory: cur, previousInventory: prev }) });
    }
    case "futurePrices": return inputs({ estimate: estimateFor({}, { ...PRICES, price_date: "2026-12-29" }) });
    case "largest": return largestInput();
    case "verified": return inputs();
  }
}

export const fixtureDocument = (name: FixtureName): ConsoleSummary => consoleSummary(fixtureInputs(name), NOW_MS);
export const fixtureDocuments = (): Record<FixtureName, ConsoleSummary> => Object.fromEntries(FIXTURE_NAMES.map((n) => [n, fixtureDocument(n)])) as Record<FixtureName, ConsoleSummary>;
