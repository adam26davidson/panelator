// Spec 465 AC-15, AC-16: the record as text, the redacted summary and readiness.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { drillReadiness } from "../src/drill-readiness.ts";
import { DRILL_FORMAT, drillRecordText, drillSummary, emptyCoverage, parseDrillLog, type DrillRecord } from "../src/drill-record.ts";

const MARK = "MARKER-7f3a";
export function record(over: Partial<DrillRecord> = {}): DrillRecord {
  return {
    format: DRILL_FORMAT, version: 1, kind: "full", evidence: "synthetic", at: "2026-03-02T12:00:00Z", outcome: "verified", integrity: "ok",
    attempts: [{ rank: 0, outcome: "verified", codes: {} }], used_rank: 0, checkpoint: "2026-03-02T10:00:00Z",
    loss: [{ priority: "standard", window_s: 7200, rpo_s: 86400, met: true }],
    timing: { verify_s: 1, restore_s: 2, checks_s: 3, total_s: 7, rto_s: null, met: null },
    datasets: [{ id: "alpha-files", priority: "standard", state: "restore-verified", checks: [{ name: "sqlite", status: "passed", codes: [] }] }],
    coverage: { ...emptyCoverage(), "restore-verified": 1 }, gaps: [], scratch: "removed", ...over,
  };
}
const real = (over: Partial<DrillRecord> = {}): DrillRecord => record({ evidence: "real" as never, ...over });

describe("spec 465 AC-15: the record as text", () => {
  it("is one line of JSON with a newline and round-trips", () => {
    const r = record();
    const t = drillRecordText(r);
    expect(t.endsWith("\n")).toBe(true);
    expect(t.trim().includes("\n")).toBe(false);
    expect(parseDrillLog(t + t)).toEqual({ records: [r, r], skipped: 0 });
  });
  it("skips a line that is not a record of this format and version, and guesses nothing", () => {
    const good = drillRecordText(record());
    const bad = [
      "not json", "[]", JSON.stringify({ ...record(), version: 2 }), JSON.stringify({ ...record(), evidence: "maybe" }), JSON.stringify({ ...record(), outcome: "great" }),
      JSON.stringify({ ...record(), format: "other" }), JSON.stringify({ ...record(), datasets: [{ id: "x", priority: "standard", state: "fine", checks: [] }] }),
      JSON.stringify({ ...record(), kind: "weekly" }), JSON.stringify({ ...record(), scratch: "gone" }),
    ];
    const out = parseDrillLog([good, ...bad.map((b) => `${b}\n`)].join(""));
    expect(out.records).toHaveLength(1);
    expect(out.skipped).toBe(bad.length);
  });
});

describe("spec 465 AC-15: the redacted summary", () => {
  it("holds no id, point, path or check name, and counts a code outside the vocabulary as other", () => {
    const r = record({
      datasets: [{ id: `ds-${MARK}`, priority: "standard", state: "check-failed", checks: [{ name: `chk-${MARK}`, status: "failed", codes: [`code-${MARK}`] }] }],
      attempts: [{ rank: 0, outcome: `out-${MARK}`, codes: { [`c-${MARK}`]: 1, "digest-mismatch": 2 } }],
      gaps: [{ code: `code-${MARK}`, count: 2 }, { code: `other-${MARK}`, count: 1 }, { code: "digest-mismatch", count: 2 }, { code: "export-export-invalid", count: 1 }],
      integrity: `int-${MARK}`, checkpoint: `/home/${MARK}/state`,
    });
    const s = drillSummary(r);
    expect(JSON.stringify(s)).not.toContain(MARK);
    expect(s.gaps).toEqual([{ code: "digest-mismatch", count: 2 }, { code: "export-export-invalid", count: 1 }, { code: "other", count: 3 }]);
    expect(s.by_priority).toEqual({ standard: { ...emptyCoverage(), "check-failed": 1 } });
    expect(s.fallback).toBe(false);
    expect(Object.keys(s)).toEqual(["format", "version", "kind", "evidence", "at", "outcome", "integrity", "fallback", "loss", "timing", "coverage", "by_priority", "gaps"]);
    expect(drillSummary(record({ outcome: "fallback", used_rank: 1 })).fallback).toBe(true);
  });
});

const NOW = Date.parse("2026-03-10T00:00:00Z");
const day = (n: number): string => new Date(NOW - n * 86_400_000).toISOString().slice(0, 19) + "Z";
const state = (rs: DrillRecord[], kind: "sample" | "full" = "full") => drillReadiness(rs, NOW).find((x) => x.kind === kind)!;

describe("spec 465 AC-16: a synthetic drill is a test, never a verification", () => {
  it("holds each state", () => {
    expect(drillReadiness([], NOW).map((x) => [x.kind, x.state, x.interval_s])).toEqual([["sample", "never-run", 604_800], ["full", "never-run", 7_862_400]]);
    expect(state([record({ at: day(1) })]).state).toBe("test");
    expect(state([real({ at: day(1) })]).state).toBe("verified");
    expect(state([real({ at: day(1), outcome: "failed", used_rank: null })]).state).toBe("unhealthy");
    expect(state([real({ at: day(1), outcome: "fallback", used_rank: 1 })]).state).toBe("partial");
    expect(state([real({ at: day(1), integrity: "failed" })]).state).toBe("partial");
    expect(state([real({ at: day(1), scratch: "left" })]).state).toBe("partial");
    expect(state([real({ at: day(1), datasets: [{ id: "x", priority: "standard", state: "digest-verified", checks: [] }] })]).state).toBe("partial");
    expect(state([real({ at: day(100) })]).state).toBe("stale");
    expect(state([real({ at: day(8), kind: "sample" })], "sample").state).toBe("stale");
    expect(state([real({ at: day(8), kind: "sample" })], "sample").last_real_at).toBe(day(8));
  });
  it("judges on the newest real record alone, and a full record counts for full only", () => {
    expect(state([real({ at: day(50), outcome: "failed", used_rank: null }), real({ at: day(2) })]).state).toBe("verified");
    expect(state([real({ at: day(2) }), real({ at: day(1), outcome: "failed", used_rank: null })]).state).toBe("unhealthy");
    expect(state([real({ at: day(2) })], "sample").state).toBe("never-run");
    expect(state([record({ at: day(1) }), real({ at: day(3) })]).last_at).toBe(day(1));
    expect(state([record({ at: day(1) }), real({ at: day(3) })]).state).toBe("verified");
  });
  it("a hundred verified synthetic records still give test", () => {
    const rs = Array.from({ length: 100 }, (_, i) => record({ at: day(i % 5), kind: i % 2 === 0 ? "sample" : "full" }));
    expect(drillReadiness(rs, NOW).map((x) => x.state)).toEqual(["test", "test"]);
  });
  it("the quoted word real is in the record and readiness files of src/ and in no other", () => {
    const dir = join(import.meta.dirname, "..", "src");
    const holders = readdirSync(dir).filter((f) => f.endsWith(".ts") && /["'`]real["'`]/.test(readFileSync(join(dir, f), "utf8")));
    expect(holders.sort()).toEqual(["drill-readiness.ts", "drill-record.ts"]);
  });
});
