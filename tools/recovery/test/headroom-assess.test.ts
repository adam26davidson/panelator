import { describe, expect, it } from "vitest";
import { assess, groupVolumes, parseInventory, type AssessInput, type PathInput, type Reading } from "../src/headroom-assess.ts";
import { MIN_FREE_BYTES, MIN_FREE_INODES, STATE_WRITE_FLOOR_BYTES, STATE_WRITE_FLOOR_INODES, SWEEP_FREE_BYTES, SWEEP_FREE_INODES } from "../../scheduler/src/runner/disk-floors.ts";

const GB = 2 ** 30;
const NOW = new Date("2026-12-25T12:00:00Z");
const ok = (role: "source" | "staging", dev: number): PathInput => ({ role, status: "ok", dev });
const ds = (id: string, o: Record<string, unknown> = {}): any => ({
  id, state: "local-copy-only", complete: true, privacy: "internal", treatment: "protect",
  files: 10, directories: 2, links: 1, other: 0, bytes: 1000, allocated_bytes: 4096, ...o,
});
export const inventory = (datasets: any[], o: Record<string, unknown> = {}): any => ({
  format: "panelator-recovery-inventory", version: 1, catalog_version: 3, observed_at: "2026-12-25T11:59:00Z", host_label: "h",
  roots: [{ index: 0, kind: "alpha", datasets }], ...o,
});
const roomy: Reading = { bytes: 100 * GB, inodes: 10_000_000, used: 5 * GB };
const base = (o: Partial<AssessInput> = {}): AssessInput => ({
  paths: [ok("source", 1), ok("staging", 2)], readings: [roomy, roomy], inventory: inventory([ds("a")]), previousInventory: null, previous: null,
  windowS: 900, maxScratchBytes: null, maxScratchInodes: null, hostLabel: "h", now: NOW, ...o,
});
const run = (o: Partial<AssessInput> = {}): any => assess(base(o)).document;
const codes = (d: any): string[] => d.reasons.map((r: any) => r.code);

describe("spec 441 AC-4: volumes", () => {
  it("groups by device", () => {
    expect(groupVolumes([ok("source", 1), ok("source", 1), ok("staging", 2)]).volumes.map((v) => v.roles)).toEqual([["source"], ["staging"]]);
    const g = groupVolumes([ok("source", 1), ok("source", 1), ok("staging", 1)]);
    expect(g.volumes).toEqual([{ index: 0, roles: ["source", "staging"], first: 0 }]);
    expect(groupVolumes([ok("source", 5), ok("source", 6), ok("staging", 7)]).pathVolume).toEqual([0, 1, 2]);
    const m = groupVolumes([{ role: "source", status: "missing", dev: null }, ok("staging", 2)]);
    expect(m.pathVolume).toEqual([null, 0]);
  });
});

describe("spec 441 AC-5: readings", () => {
  it.each([
    ["NaN", { bytes: NaN, inodes: 5 }], ["negative", { bytes: -1, inodes: 5 }], ["bad inodes", { bytes: 5, inodes: NaN }], ["thrown", null],
  ])("a %s reading is missing", (_n, r) => {
    const d = run({ readings: [r as Reading, roomy] });
    expect(d.volumes[0]).toMatchObject({ level: "unknown", free_bytes: null, free_inodes: null, used_bytes: null });
    expect(d.reasons).toEqual([{ code: "reading-missing", path: null, volume: 0 }]);
    expect(d.decision).toBe("defer");
  });
  it("judges a volume without inodes on bytes only and reports the gap", () => {
    const d = run({ readings: [{ bytes: 100 * GB, inodes: null }, roomy] });
    expect(d.decision).toBe("proceed");
    expect(d.gaps).toContainEqual({ code: "inodes-not-reported", volume: 0 });
    expect(d.volumes[0].used_bytes).toBeNull();
  });
});

describe("spec 441 AC-6, AC-7, AC-8: estimate", () => {
  it("sums counted datasets by the larger size", () => {
    const inv = inventory([ds("a"), ds("b", { bytes: 9000, allocated_bytes: 100 }), ds("c", { treatment: "exclude", bytes: 5 }), ds("d", { state: "not-present", treatment: "protect", bytes: null, files: null, allocated_bytes: null })]);
    const d = run({ inventory: inv });
    expect(d.estimate).toMatchObject({ datasets: 2, incomplete: 0, source_bytes: 4096 + 9000, source_inodes: 26 });
  });
  it("defers on an incomplete or denied protected dataset", () => {
    expect(codes(run({ inventory: inventory([ds("a", { complete: false })]) }))).toEqual(["estimate-incomplete"]);
    expect(run({ inventory: inventory([ds("a", { state: "denied", bytes: null, files: null, directories: null, links: null, other: null, allocated_bytes: null })]) }).estimate.incomplete).toBe(1);
  });
  it("rejects invalid inventories", () => {
    for (const bad of [null, [], {}, inventory([], { version: 2 }), inventory([], { observed_at: "x" }), inventory([], { catalog_version: 1.5 }), inventory([ds("a", { bytes: null })]), inventory([ds("a", { complete: "y" })]), inventory([ds("a", { files: -1 })])]) {
      expect(parseInventory(bad)).toBeNull();
    }
    expect(() => assess(base({ inventory: {} }))).toThrow();
  });
  const prev = inventory([ds("a", { bytes: 0, allocated_bytes: 1000, files: 5, directories: 0, links: 0 })], { observed_at: "2026-12-25T11:00:00Z" });
  const cur = inventory([ds("a", { bytes: 0, allocated_bytes: 1000 + 3600, files: 5 + 36, directories: 0, links: 0 })], { observed_at: "2026-12-25T12:00:00Z" });
  it("measures growth and the bounded peak", () => {
    const d = run({ inventory: cur, previousInventory: prev });
    expect(d.estimate.growth).toEqual({ over_s: 3600, bytes_per_hour: 3600, inodes_per_hour: 36 });
    expect(d.estimate).toMatchObject({ allowance_bytes: 900, allowance_inodes: 9, peak_bytes: 4600 + 900, peak_inodes: 41 + 9 });
    expect(d.gaps).not.toContainEqual({ code: "growth-unmeasured", volume: null });
    expect(d.volumes[1]).toMatchObject({ demand_bytes: 5500, demand_inodes: 50 });
    expect(d.volumes[0]).toMatchObject({ demand_bytes: 0 });
  });
  it("gives a shrinking source no allowance", () => {
    const d = run({ inventory: { ...prev, observed_at: "2026-12-25T12:00:00Z" }, previousInventory: { ...cur, observed_at: "2026-12-25T11:00:00Z" } });
    expect(d.estimate.growth.bytes_per_hour).toBeLessThan(0);
    expect(d.estimate.allowance_bytes).toBe(0);
  });
  it("leaves growth unmeasured in every other case", () => {
    for (const p of [null, "x", { ...prev, host_label: "z" }, { ...prev, catalog_version: 9 }, { ...prev, observed_at: "2026-12-25T11:59:30Z" }, { ...prev, observed_at: "2026-12-25T12:30:00Z" }, inventory([ds("zz")], { observed_at: "2026-12-25T11:00:00Z" }), inventory([ds("a", { complete: false })], { observed_at: "2026-12-25T11:00:00Z" })]) {
      const d = run({ inventory: cur, previousInventory: p });
      expect(d.estimate.growth).toBeNull();
      expect(d.gaps).toContainEqual({ code: "growth-unmeasured", volume: null });
      expect(d.decision).toBe("proceed");
    }
  });
  it("defers when a scratch bound is below the peak, and never lowers the peak", () => {
    const peakB = 4096, peakI = 13;
    expect(run({ maxScratchBytes: peakB, maxScratchInodes: peakI }).decision).toBe("proceed");
    for (const o of [{ maxScratchBytes: peakB - 1 }, { maxScratchInodes: peakI - 1 }]) {
      const d = run(o);
      expect(codes(d)).toEqual(["scratch-bound-exceeded"]);
      expect(d.estimate.peak_bytes).toBe(peakB);
    }
  });
  it("does exact arithmetic past 2^53", () => {
    const big = inventory([ds("a", { bytes: 1e13, allocated_bytes: 1e13, files: 1e6, directories: 0, links: 0 })], { observed_at: "2026-12-25T12:00:00Z" });
    const before = inventory([ds("a", { bytes: 0, allocated_bytes: 0, files: 0, directories: 0, links: 0 })], { observed_at: "2026-12-25T11:00:00Z" });
    const d = run({ inventory: big, previousInventory: before, windowS: 86400 });
    expect(d.estimate.allowance_bytes).toBe(1e13 * 24);
  });
});

describe("spec 441 AC-9: floors", () => {
  const pairs = [
    ["write-floor", STATE_WRITE_FLOOR_BYTES, STATE_WRITE_FLOOR_INODES], ["launch-floor", MIN_FREE_BYTES, MIN_FREE_INODES], ["low", SWEEP_FREE_BYTES, SWEEP_FREE_INODES],
  ] as const;
  const noDemand = { inventory: inventory([]) };
  it.each(pairs)("grades %s at and one below, bytes and inodes", (level, b, i) => {
    const lvl = (r: Reading): string => run({ ...noDemand, readings: [r, roomy] }).volumes[0].level;
    expect(lvl({ bytes: b - 1, inodes: 10 ** 9 })).toBe(level);
    expect(lvl({ bytes: 10 ** 12, inodes: i - 1 })).toBe(level);
    expect(lvl({ bytes: b, inodes: i })).not.toBe(level === "low" ? "x" : level === "write-floor" ? "write-floor" : "launch-floor");
    if (level === "low") expect(lvl({ bytes: b, inodes: i })).toBe("ok");
    const d = run({ ...noDemand, readings: [{ bytes: b - 1, inodes: 10 ** 9 }, roomy] });
    expect(codes(d)).toEqual(["volume-low"]);
  });
  it("orders the levels write, launch, low", () => {
    const lvl = (bytes: number): string => run({ ...noDemand, readings: [{ bytes, inodes: 10 ** 9 }, roomy] }).volumes[0].level;
    expect(lvl(STATE_WRITE_FLOOR_BYTES - 1)).toBe("write-floor");
    expect(lvl(STATE_WRITE_FLOOR_BYTES)).toBe("launch-floor");
    expect(lvl(MIN_FREE_BYTES)).toBe("low");
  });
  it("defers on a shared volume where its own volume proceeds", () => {
    const inv = inventory([ds("a", { bytes: 3 * GB, allocated_bytes: 3 * GB })]);
    const shared = run({ inventory: inv, paths: [ok("source", 1), ok("staging", 1)], readings: [{ bytes: 4 * GB, inodes: 10 ** 7 }] });
    expect(codes(shared)).toEqual(["peak-exceeds-headroom"]);
    expect(shared.volumes[0]).toMatchObject({ roles: ["source", "staging"], after_bytes: GB });
    const own = run({ inventory: inv, readings: [{ bytes: 4 * GB, inodes: 10 ** 7 }, roomy] });
    expect(own.decision).toBe("proceed");
  });
  it("boundary of the peak: at the line proceeds, one below defers", () => {
    const inv = inventory([ds("a", { bytes: 1000, allocated_bytes: 1000 })]);
    const r = (bytes: number): any => run({ inventory: inv, readings: [roomy, { bytes, inodes: 10 ** 7 }] });
    expect(r(SWEEP_FREE_BYTES + 1000).decision).toBe("proceed");
    expect(codes(r(SWEEP_FREE_BYTES + 999))).toEqual(["peak-exceeds-headroom"]);
    expect(codes(r(SWEEP_FREE_BYTES - 1))).toEqual(["volume-low"]);
  });
  it("peak that fits by bytes and not by inodes", () => {
    const inv = inventory([ds("a", { files: 50_000, directories: 0, links: 0, bytes: 10, allocated_bytes: 10 })]);
    const d = run({ inventory: inv, readings: [roomy, { bytes: 100 * GB, inodes: SWEEP_FREE_INODES + 49_999 }] });
    expect(codes(d)).toEqual(["peak-exceeds-headroom"]);
    expect(run({ inventory: inv, readings: [roomy, { bytes: 100 * GB, inodes: SWEEP_FREE_INODES + 50_000 }] }).decision).toBe("proceed");
  });
});

describe("spec 441 AC-10: sudden pressure", () => {
  const layout = (d: any): any => ({ paths: d.paths.map((p: any) => ({ role: p.role, volume: p.volume })) });
  const earlier = (free: number, o: Record<string, unknown> = {}, secs = 180, inodes: number | null = 10_000_000): any => {
    const d = run({ inventory: inventory([]), readings: [{ bytes: free, inodes }, roomy] });
    return { ...d, ...layout(d), observed_at: new Date(NOW.getTime() - secs * 1000).toISOString().slice(0, 19) + "Z", ...o };
  };
  const now = (free: number, previous: any): any => run({ inventory: inventory([]), readings: [{ bytes: free, inodes: 10_000_000 }, roomy], previous });
  it("flags a fall at the rate of #972", () => {
    const d = now(11e9, earlier(21e9));
    expect(d.volumes[0].trend).toMatchObject({ over_s: 180, fall_bytes: 10e9, projected_fall_bytes: 50e9, fall_inodes: 0, projected_fall_inodes: 0 });
    expect(codes(d)).toEqual(["pressure"]);
    expect(d.gaps).not.toContainEqual({ code: "trend-unmeasured", volume: null });
  });
  it("sees no pressure in a steady or rising volume", () => {
    expect(codes(now(11e9, earlier(11e9)))).toEqual([]);
    const d = now(11e9, earlier(5e9));
    expect(codes(d)).toEqual([]);
    expect(d.volumes[0].trend).toMatchObject({ fall_bytes: -6e9, projected_fall_bytes: 0 });
  });
  it("puts the projection one byte either side of the floor", () => {
    // fall 100 over 900 s with window 900 projects 100
    const free = SWEEP_FREE_BYTES + 100;
    expect(codes(now(free, earlier(free + 100, {}, 900)))).toEqual([]);
    expect(codes(now(free - 0, earlier(free + 101, {}, 900)))).toEqual(["pressure"]);
  });
  it("judges the present reading afresh", () => {
    const d = now(SWEEP_FREE_BYTES - 1, earlier(100e9, {}, 60));
    expect(codes(d)).toEqual(["volume-low"]);
  });
  it("treats each unusable earlier report as absent", () => {
    const good = earlier(20e9);
    for (const bad of [null, "", "\0\0\0", { ...good, format: "x" }, { ...good, version: 2 }, { ...good, host_label: "z" }, earlier(20e9, {}, 0), earlier(20e9, {}, 86401), { ...good, paths: [good.paths[0]] }, { ...good, paths: [good.paths[1], good.paths[0]] }, { ...good, volumes: "x" }]) {
      const d = now(11e9, bad);
      expect(d.volumes.every((v: any) => v.trend === null)).toBe(true);
      expect(d.gaps).toContainEqual({ code: "trend-unmeasured", volume: null });
      expect(d.decision).toBe("proceed");
    }
  });
});

describe("spec 441 AC-11, AC-12, AC-14: reasons, report, purity", () => {
  it("reasons for every unusable path, sorted", () => {
    const d = run({ paths: [{ role: "source", status: "missing", dev: null }, { role: "source", status: "denied", dev: null }, { role: "source", status: "not-a-directory", dev: null }, { role: "source", status: "link", dev: null }, { role: "source", status: "unreadable", dev: null }, ok("staging", 2)], readings: [roomy] });
    expect(codes(d)).toEqual(["path-denied", "path-link", "path-missing", "path-not-a-directory", "path-unreadable"]);
    expect(d.reasons[1]).toEqual({ code: "path-link", path: 3, volume: null });
  });
  it("proceeds with a null next check and defers one window on", () => {
    expect(run().next_check_at).toBeNull();
    const d = run({ readings: [null, roomy] });
    expect(d.next_check_at).toBe("2026-12-25T12:15:00Z");
  });
  it("has the keys of AC-12 in order and integers only", () => {
    const d = run({ maxScratchBytes: 10 ** 9 });
    expect(Object.keys(d)).toEqual(["format", "version", "observed_at", "host_label", "window_s", "concurrent_runs", "floors", "paths", "volumes", "estimate", "decision", "reasons", "gaps", "next_check_at"]);
    expect(Object.keys(d.floors)).toEqual(["low", "launch", "write"]);
    expect(Object.keys(d.paths[0])).toEqual(["index", "role", "status", "volume"]);
    expect(Object.keys(d.volumes[0])).toEqual(["index", "roles", "level", "free_bytes", "free_inodes", "used_bytes", "demand_bytes", "demand_inodes", "after_bytes", "after_inodes", "trend"]);
    expect(Object.keys(d.estimate)).toEqual(["datasets", "incomplete", "source_bytes", "source_inodes", "growth", "allowance_bytes", "allowance_inodes", "peak_bytes", "peak_inodes", "max_scratch_bytes", "max_scratch_inodes"]);
    const nums: unknown[] = [];
    JSON.stringify(d, (_k, v) => { if (typeof v === "number") nums.push(v); return v; });
    expect(nums.every(Number.isInteger)).toBe(true);
  });
  it("is pure: the same input gives equal bytes", () => {
    const i = base({ readings: [{ bytes: 5 * GB, inodes: null }, roomy] });
    expect(JSON.stringify(assess(i))).toBe(JSON.stringify(assess(i)));
  });
});
