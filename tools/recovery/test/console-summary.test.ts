import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BASES, CONSOLE_CLASSES, CONSOLE_PRIORITIES, consoleSummary, consoleSummaryText, COPIES, COVERAGE_STATES, DECISIONS, INVENTORY_GAP_CODES,
  MAX_RECOVERY_CONSOLE_BYTES, POLICY_EVIDENCE, POLICY_REASON_CODES, PROTECTIONS, UNAVAILABLE_REASONS,
} from "../src/console-summary.ts";
import { DRILL_EVIDENCE, OUTCOMES, ROW_STATES, drillSummary } from "../src/drill-record.ts";
import { ACTIVATIONS, AREA_STATES, assessHealth, DUE_STATES, HEALTH_CONDITIONS, HEALTH_INTERVAL_S, HEALTH_REASONS } from "../src/health.ts";
import { GAP_CODES, STATES } from "../src/report.ts";
import { REASON_CODES, DENIED_INPUT_CODES } from "../src/plan-build.ts";
import { COPY_VALUES, PROTECTION_VALUES } from "../src/s3-options.ts";
import { validate } from "../../scheduler/src/schema/validate.ts";
import { drill, healthyInput } from "./health-fixtures.ts";
import { fixtureDocument, fixtureDocuments, fixtureInputs, FIXTURE_NAMES, NOW_MS } from "./console-fixtures.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const schema = JSON.parse(readFileSync(join(root, "schemas", "scheduler", "recovery-console.json"), "utf8"));
const ok = (v: unknown): boolean => validate("recovery-console", v).ok;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const text = (d: unknown): string => JSON.stringify(d);

describe("spec 476 AC-1: one bounded document", () => {
  const d: any = fixtureDocument("verified");
  it("has the named keys and an instant and its expiry", () => {
    expect(Object.keys(d)).toEqual(["schema", "version", "generated_at", "fresh_until", "health", "coverage", "drills", "capacity", "cost"]);
    expect(d.schema).toBe("panelator-recovery-console");
    expect(d.version).toBe(1);
    expect(d.generated_at).toBe("2026-12-26T10:36:00Z");
    expect(Date.parse(d.fresh_until) - Date.parse(d.generated_at)).toBe(2 * HEALTH_INTERVAL_S * 1000);
    expect(HEALTH_INTERVAL_S * 2).toBe(7200);
  });
  it("is one line of JSON within the bound, for the largest document too", () => {
    for (const n of FIXTURE_NAMES) {
      const t = consoleSummaryText(fixtureDocument(n));
      expect(t.includes("\n")).toBe(false);
      expect(Buffer.byteLength(t)).toBeLessThanOrEqual(MAX_RECOVERY_CONSOLE_BYTES);
    }
    expect(MAX_RECOVERY_CONSOLE_BYTES).toBe(16384);
    expect(Buffer.byteLength(consoleSummaryText(fixtureDocument("largest")))).toBeGreaterThan(8000);
  });
  it("drops the event's overall state", () => { expect(Object.keys(d.health)).not.toContain("state"); });
});

describe("spec 476 AC-2: each section is its input, or unavailable", () => {
  const all = fixtureInputs("verified");
  const sections = ["health", "coverage", "drills", "capacity", "cost"] as const;
  const inputOf = { health: "health", coverage: "inventory", drills: "drills", capacity: "headroom", cost: "estimate" } as const;
  it("is no-input for null and invalid-input for junk", () => {
    for (const s of sections) {
      expect(consoleSummary({ ...all, [inputOf[s]]: null }, NOW_MS)[s]).toEqual({ available: false, reason: "no-input" });
      for (const junk of s === "drills" ? [1, "x", {}, { format: "x" }, true, [1], [{}]] : [1, "x", [], {}, { format: "x" }, true]) {
        expect((consoleSummary({ ...all, [inputOf[s]]: junk }, NOW_MS) as any)[s]).toEqual({ available: false, reason: "invalid-input" });
      }
    }
  });
  it("is expired-input for a health event past its fresh_until, and none for a healthy one just before", () => {
    const fresh = Date.parse((all.health as any).fresh_until);
    expect((consoleSummary(all, fresh + 1000).health as any).reason).toBe("expired-input");
    expect((consoleSummary(all, fresh).health as any).available).toBe(true);
    expect((consoleSummary(all, Date.parse((all.health as any).at) - 400_000).health as any).reason).toBe("expired-input");
  });
  it("is invalid for an event the parser refuses and for a key of the wrong kind", () => {
    const h: any = clone(all.health);
    h.heartbeat.silence_s = "x";
    expect((consoleSummary({ ...all, health: h }, NOW_MS).health as any).reason).toBe("invalid-input");
    const e: any = clone(all.estimate);
    e.months_within_cap = "x";
    expect((consoleSummary({ ...all, estimate: e }, NOW_MS).cost as any).reason).toBe("invalid-input");
    const hr: any = clone(all.headroom);
    hr.estimate.source_bytes = null;
    expect((consoleSummary({ ...all, headroom: hr }, NOW_MS).capacity as any).reason).toBe("invalid-input");
  });
  it("reads the health event's areas and conditions", () => {
    const h: any = fixtureDocument("mixedCoverage").health;
    expect(h).toMatchObject({ available: true, activation: "enabled", restore: { sample: { state: "verified" }, full: { state: "never-run", last_real_at: null } } });
    expect(h.conditions.map((c: any) => c.code)).toEqual(["backup-stale", "backup-partial", "restore-never"]);
    expect(h.backup.by_priority.standard.overdue).toBe(1);
    expect(h.backup.by_priority.other).toEqual({ "on-creation": 0, "never-run": 0, overdue: 0, due: 0, current: 0 });
  });
  it("folds a priority outside the list into other and keeps all-zero rows", () => {
    const ev: any = clone(all.health);
    ev.backup.by_priority = { critical: { "on-creation": 0, "never-run": 0, overdue: 1, due: 0, current: 0 }, odd: { "on-creation": 0, "never-run": 0, overdue: 2, due: 0, current: 3 } };
    const d: any = consoleSummary({ ...all, health: ev }, NOW_MS).health;
    expect(d.backup.by_priority.other.overdue).toBe(2);
    expect(d.backup.by_priority.other.current).toBe(3);
    expect(d.backup.by_priority.standard.current).toBe(0);
  });
  it("counts coverage states, gaps and the policy part, and nulls the policy keys without one", () => {
    const c: any = fixtureDocument("mixedCoverage").coverage;
    expect(Object.keys(c.states)).toEqual([...COVERAGE_STATES]);
    expect(Object.values(c.states).filter((n) => (n as number) > 0).length).toBeGreaterThanOrEqual(5);
    expect(c.gaps).toEqual([{ code: "local-copy-only", count: 2 }, { code: "directory-denied", count: 1 }]);
    expect(c.evidence).toBe("fresh");
    expect(c.targets.map((t: any) => t.priority)).toEqual(["critical", "standard"]);
    expect(c.classes.map((x: any) => x.class)).toEqual(["critical", "standard", "unclassified", "excluded"]);
    const none: any = consoleSummary({ ...fixtureInputs("mixedCoverage"), policy: null }, NOW_MS).coverage;
    expect(none).toMatchObject({ available: true, evidence: null, ready: null, targets: null, classes: null, reasons: null });
    const junk: any = consoleSummary({ ...fixtureInputs("mixedCoverage"), policy: { format: "x" } }, NOW_MS).coverage;
    expect(junk.evidence).toBeNull();
  });
  it("takes the newest drill of each kind, and two nulls for an empty array", () => {
    const old = drillSummary(drill("sample", NOW_MS - 5 * 86_400_000));
    const newer = drillSummary(drill("sample", NOW_MS - 86_400_000, { outcome: "fallback" }));
    const d: any = consoleSummary({ ...all, drills: [newer, old, drillSummary(drill("full", NOW_MS - 1000))] }, NOW_MS).drills;
    expect(d.sample.at).toBe(newer.at);
    expect(d.sample).toMatchObject({ outcome: "fallback", fallback: true, evidence: DRILL_EVIDENCE[1] });
    expect(d.full.at).toBe(drillSummary(drill("full", NOW_MS - 1000)).at);
    expect(consoleSummary({ ...all, drills: [] }, NOW_MS).drills).toEqual({ available: true, sample: null, full: null });
    expect(Object.keys(d.sample.coverage)).toEqual([...ROW_STATES]);
  });
  it("copies negative growth and a negative price age unchanged and keeps both sections available", () => {
    const s: any = fixtureDocument("shrinkingSource");
    expect(s.capacity.available).toBe(true);
    expect(s.capacity.growth_bytes_per_hour).toBeLessThan(0);
    const f: any = fixtureDocument("futurePrices");
    expect(f.cost.available).toBe(true);
    expect(f.cost.price_age_days).toBe(-3);
    expect(ok(s) && ok(f)).toBe(true);
  });
  it("reads capacity and cost figures", () => {
    const c: any = fixtureDocument("overCap");
    expect(c.capacity).toMatchObject({ decision: "defer", available: true });
    expect(c.capacity.free_bytes).toBe(1000);
    expect(c.cost.fits).toBe(false);
    expect(c.cost.cap_cents).toBe(50);
    expect(c.cost.reasons.map((r: any) => r.code)).toContain("over-cap");
    expect(c.cost.first_month.low_cents).toBeLessThanOrEqual(c.cost.first_month.high_cents);
  });
  it("never throws, on any input", () => {
    const cyc: any = {}; cyc.self = cyc;
    const junk = [undefined, null, 0, NaN, "x", [], {}, cyc, () => 1, Symbol("s"), 10n, { format: "x" }, [null], [cyc]];
    for (const j of junk) {
      expect(() => consoleSummary(j as never, NOW_MS)).not.toThrow();
      expect(() => consoleSummary({ health: j, inventory: j, policy: j, drills: j, headroom: j, estimate: j } as never, NOW_MS)).not.toThrow();
    }
    expect(() => consoleSummary(all, NaN)).not.toThrow();
  });
});

describe("spec 476 AC-3: closed words, counted, nothing private", () => {
  it("counts at most eight entries with other last", () => {
    const hr: any = clone(fixtureInputs("verified").headroom);
    hr.reasons = [...HEALTH_REASONS.slice(0, 12).map((code) => ({ code, path: null, volume: null })), { code: "weird", path: null, volume: null }];
    const r: any = (consoleSummary({ ...fixtureInputs("verified"), headroom: hr }, NOW_MS).capacity as any).reasons;
    expect(r).toHaveLength(8);
    expect(r[7]).toEqual({ code: "other", count: 6 });
    expect(r.slice(0, 7).every((x: any) => x.count === 1)).toBe(true);
    expect(r.slice(0, 7).map((x: any) => x.code)).toEqual(HEALTH_REASONS.slice(0, 12).slice().sort().slice(0, 7));
  });
  it("holds no canary from any string position that is not a closed word or any map key", () => {
    const C = "CANARY-9f3a";
    const inp: any = clone(fixtureInputs("mixedCoverage"));
    inp.health.conditions.forEach((c: any) => c.reasons.push({ code: C, count: 1 }));
    inp.health.backup.by_priority[C] = { "on-creation": 1, "never-run": 1, overdue: 1, due: 1, current: 1 };
    inp.inventory.host_label = C; inp.inventory.roots[0].kind = C; inp.inventory.roots[0].datasets[0].id = C;
    inp.inventory.gaps.push({ code: C, root: C, dataset: C });
    inp.policy.policy_version = C; inp.policy.catalog_version = C; inp.policy.reasons.push({ code: C, count: 2 });
    inp.policy.targets.push({ priority: C, rpo_s: 1, rto_s: 1 }); inp.policy.classes.push({ class: C, datasets: 1, capture: 1, deny: 1, absent: 1, exclude: 1, bytes: 1 });
    inp.drills = [{ ...inp.drills[0], integrity: C, by_priority: { [C]: {} }, gaps: [{ code: C, count: 3 }], loss: [{ priority: C, window_s: 1, rpo_s: 1, met: true }] }];
    inp.headroom.host_label = C; inp.headroom.reasons.push({ code: C, path: C, volume: null });
    inp.estimate.price_date = "2026-12-12"; inp.estimate.statement.what = C; inp.estimate.statement.why = C; inp.estimate.inputs.region = C; inp.estimate.reasons.push(C);
    const t = consoleSummaryText(consoleSummary(inp, NOW_MS));
    expect(t).not.toContain(C);
    expect(t).not.toMatch(/canary-host|\/canary/);
    for (const n of FIXTURE_NAMES) expect(consoleSummaryText(fixtureDocument(n))).not.toMatch(/canary|host_label|statement/);
  });
});

describe("spec 476 AC-4: the contract is a closed schema", () => {
  const enums = (node: any, path: string[]): string[][] => {
    let at = node;
    for (const p of path) at = at.properties?.[p] ?? at.oneOf?.find((x: any) => x.properties?.[p])?.properties?.[p] ?? at.items?.properties?.[p] ?? at.oneOf?.find((x: any) => x.items)?.items?.properties?.[p];
    return at.enum ?? at.items?.properties?.code?.enum;
  };
  const avail = (s: string): any => schema.properties[s].oneOf.find((x: any) => x.properties.available.const === true);
  it("holds each enumeration equal to its list in the recovery sources, in order", () => {
    const h = avail("health").properties;
    expect(h.activation.enum).toEqual([...ACTIVATIONS]);
    for (const a of ["heartbeat", "backup", "restore", "capacity"]) expect(h[a].properties.state.enum).toEqual([...AREA_STATES]);
    expect(h.restore.properties.sample.properties.state.enum).toEqual([...AREA_STATES]);
    expect(Object.keys(h.backup.properties.by_priority.properties)).toEqual([...CONSOLE_PRIORITIES]);
    expect(Object.keys(h.backup.properties.by_priority.properties.critical.properties)).toEqual([...DUE_STATES]);
    expect(h.conditions.items.properties.code.enum).toEqual([...HEALTH_CONDITIONS]);
    expect(h.conditions.maxItems).toBe(13);
    expect(schema.$defs["health-reasons"].items.properties.code.enum).toEqual([...HEALTH_REASONS, "other"]);
    expect(schema.$defs["gap-codes"].items.properties.code.enum).toEqual([...GAP_CODES, "other"]);
    expect(schema.$defs["policy-reasons"].items.properties.code.enum).toEqual([...REASON_CODES, ...DENIED_INPUT_CODES, "other"]);
    const c = avail("coverage").properties;
    expect(Object.keys(c.states.properties)).toEqual([...STATES]);
    expect(c.evidence.oneOf[0].enum).toEqual(["fresh", "stale", "future"]);
    expect(c.classes.oneOf[0].items.properties.class.enum).toEqual([...CONSOLE_CLASSES]);
    const dr = avail("drills").properties.sample.oneOf[1].properties;
    expect(Object.keys(dr.coverage.properties)).toEqual([...ROW_STATES]);
    expect(dr.outcome.enum).toEqual([...OUTCOMES]);
    expect(dr.evidence.enum).toEqual([...DRILL_EVIDENCE]);
    const k = avail("cost").properties;
    expect(k.protection.enum).toEqual([...PROTECTION_VALUES]);
    expect(k.copy.enum).toEqual([...COPY_VALUES]);
    expect(k.basis.enum).toEqual(["synthetic", "measured"]);
    expect(avail("capacity").properties.decision.enum).toEqual(["proceed", "defer"]);
    for (const s of ["health", "coverage", "drills", "capacity", "cost"]) {
      const u = schema.properties[s].oneOf.find((x: any) => x.properties.available.const === false);
      expect(u.properties.reason.enum).toEqual(s === "health" ? [...UNAVAILABLE_REASONS] : ["no-input", "invalid-input"]);
    }
    expect(enums).toBeTypeOf("function");
  });
  it("keeps the local lists equal to the siblings'", () => {
    expect([...INVENTORY_GAP_CODES]).toEqual([...GAP_CODES]);
    expect([...COVERAGE_STATES]).toEqual([...STATES]);
    expect([...POLICY_REASON_CODES]).toEqual([...REASON_CODES, ...DENIED_INPUT_CODES]);
    expect([...PROTECTIONS]).toEqual([...PROTECTION_VALUES]);
    expect([...COPIES]).toEqual([...COPY_VALUES]);
    expect([...BASES]).toEqual(["synthetic", "measured"]);
    expect([...POLICY_EVIDENCE]).toEqual(["fresh", "stale", "future"]);
    expect([...DECISIONS]).toEqual(["proceed", "defer"]);
  });
  it("validates every fixture document, including negative growth and negative price age", () => {
    for (const [n, d] of Object.entries(fixtureDocuments())) expect(validate("recovery-console", d), n).toEqual({ ok: true });
  });
  it("matches the committed console fixture file", () => {
    const file = JSON.parse(readFileSync(join(root, "console", "test", "recovery-documents.json"), "utf8"));
    expect(file).toEqual(JSON.parse(JSON.stringify(fixtureDocuments())));
  });
  const mutate = (f: (d: any) => void): any => { const d: any = clone(fixtureDocument("mixedCoverage")); f(d); return d; };
  it("refuses an extra key, an unlisted string, a ninth counted entry and version 2", () => {
    expect(ok(mutate((d) => { d.extra = 1; }))).toBe(false);
    expect(ok(mutate((d) => { d.health.heartbeat.extra = 1; }))).toBe(false);
    expect(ok(mutate((d) => { d.health.activation = "maybe"; }))).toBe(false);
    expect(ok(mutate((d) => { d.coverage.gaps = Array.from({ length: 9 }, () => ({ code: "other", count: 1 })); }))).toBe(false);
    expect(ok(mutate((d) => { d.coverage.gaps = [{ code: "invented", count: 1 }]; }))).toBe(false);
    expect(ok(mutate((d) => { d.version = 2; }))).toBe(false);
    expect(ok(mutate((d) => { d.generated_at = "yesterday"; }))).toBe(false);
  });
  it("refuses a negative in a nonnegative field, a fraction anywhere, and a signed value outside the bounds", () => {
    const M = Number.MAX_SAFE_INTEGER;
    expect(ok(mutate((d) => { d.capacity.source_bytes = -1; }))).toBe(false);
    expect(ok(mutate((d) => { d.cost.expected_monthly_cents = -1; }))).toBe(false);
    expect(ok(mutate((d) => { d.cost.expected_monthly_cents = 1.5; }))).toBe(false);
    expect(ok(mutate((d) => { d.capacity.growth_bytes_per_hour = 1.5; }))).toBe(false);
    expect(ok(mutate((d) => { d.cost.price_age_days = 0.5; }))).toBe(false);
    for (const [k, f] of [["capacity", "growth_bytes_per_hour"], ["cost", "price_age_days"]] as const) {
      for (const v of [-M, M, 0, -1]) expect(ok(mutate((d) => { d[k][f] = v; })), `${f} ${v}`).toBe(true);
      for (const v of [-M - 2, M + 2]) expect(ok(mutate((d) => { d[k][f] = v; })), `${f} ${v}`).toBe(false);
    }
    expect(ok(mutate((d) => { d.capacity.growth_bytes_per_hour = null; }))).toBe(true);
  });
});

describe("spec 476 AC-5: pure, and called by nothing", () => {
  const src = join(here, "..", "src");
  const file = readFileSync(join(src, "console-summary.ts"), "utf8");
  it("imports no node: module and nothing outside the package's own pure files", () => {
    const mods = [...file.matchAll(/(?:from|import)\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    expect(mods.sort()).toEqual(["./drill-record.ts", "./health.ts"]);
    expect(/Date\.now|new Date\(\)|process\.|fetch\(/.test(file)).toBe(false);
  });
  it("is imported by no file of the repository's sources", () => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "node_modules" ? [] : walk(join(dir, e.name))) : e.name.endsWith(".ts") || e.name.endsWith(".tsx") ? [join(dir, e.name)] : []));
    for (const d of ["tools/recovery/src", "tools/scheduler/src", "tools/scheduler/bin", "console/src"]) {
      for (const f of walk(join(root, d))) {
        if (f.endsWith("console-summary.ts")) continue;
        expect(/console-summary/.test(readFileSync(f, "utf8")), f).toBe(false);
      }
    }
  });
});

describe("spec 476 AC-19: the fixtures", () => {
  it("builds the ten named documents with the states each names", () => {
    const d: any = fixtureDocuments();
    expect(d.disabled.health.activation).toBe("never-enabled");
    expect(d.disabled.health.conditions).toEqual([]);
    expect(d.synthetic.health.activation).toBe("test");
    expect(d.synthetic.drills.sample.evidence).toBe("synthetic");
    expect(d.synthetic.cost.basis).toBe("synthetic");
    expect(d.hostWasOff.health.conditions.map((c: any) => c.code)).toEqual(["heartbeat-missing", "backup-stale"]);
    expect(d.mixedCoverage.drills.full).toBeNull();
    expect(d.overCap.capacity.decision).toBe("defer");
    expect(["coverage", "drills", "capacity", "cost"].every((s) => d.sectionsUnavailable[s].reason === "no-input")).toBe(true);
    expect(d.largest.health.conditions).toHaveLength(13);
    expect(d.largest.health.conditions.every((c: any) => c.reasons.length === 8)).toBe(true);
    expect(d.verified.health.restore.state).toBe("verified");
    expect(d.verified.health.backup.state).toBe("current");
    expect(d.verified.cost.fits).toBe(true);
    expect(assessHealth(healthyInput(NOW_MS), NOW_MS).state).toBe("verified");
  });
});
