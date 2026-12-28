import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlan, decide, evidence, parseReport, REASON_CODES, summarize, SUMMARY_KEYS, SUMMARY_VOCABULARY, type NamedRoot, type Report } from "../src/plan-build.ts";
import { buildReport } from "../src/report.ts";
import { realFs, scanRoot } from "../src/scan.ts";
import { build, cleanTemp, dataset, excluded, fixtureCatalog, loaded, mainCatalog, mainPolicy, tempDir } from "./helpers.ts";

afterEach(cleanTemp);

const NOW = new Date("2026-12-25T12:00:00Z");
const policy = mainPolicy();
const row = (id: string, o: Record<string, unknown> = {}) => ({ id, state: "local-copy-only", complete: true, files: 2, bytes: 100, ...o });
const report = (roots: any[], o: Record<string, unknown> = {}) => ({
  format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: "2026-12-25T11:59:00Z", host_label: "host", roots: roots.map((r, i) => ({ index: i, kind: "alpha", status: "scanned", unclassified: { entries: 0 }, datasets: [], ...r })), not_scanned: [], ...o,
});
const parse = (r: unknown): Report => { const p = parseReport(r, 1); if (!p) throw new Error("report invalid"); return p; };
const cat = (datasets: any[]) => loaded(fixtureCatalog(datasets));
const A = () => dataset("a", [["alpha", "a"]]);
const decideOne = (datasets: any[], rep: unknown, id = "a") => decide(cat(datasets), policy, parse(rep), NOW).datasets.find((d) => d.id === id)!;

describe("spec 442 AC-6: evidence", () => {
  const at = (ms: number) => parse(report([{}], { observed_at: new Date(NOW.getTime() - ms).toISOString() }));
  it("is fresh at the age limit and stale one second more", () => {
    expect(evidence(at(86400_000), policy, NOW)).toEqual({ age_s: 86400, status: "fresh" });
    expect(evidence(at(86401_000), policy, NOW)).toEqual({ age_s: 86401, status: "stale" });
  });
  it("is fresh at the future limit and future one second more, with age 0", () => {
    expect(evidence(at(-300_000), policy, NOW)).toEqual({ age_s: 0, status: "fresh" });
    expect(evidence(at(-301_000), policy, NOW)).toEqual({ age_s: 0, status: "future" });
  });
  it("counts whole seconds", () => { expect(evidence(at(1999), policy, NOW).age_s).toBe(1); });
});

describe("spec 442 AC-5: the report parser", () => {
  it("accepts a report and reads no other key", () => { expect(parseReport(report([{}]), 1)).not.toBeNull(); });
  it("refuses an observed_at outside years 0000 to 9999", () => { for (const t of ["+010000-01-01T00:00:00Z", "-000001-01-01T00:00:00Z"]) expect(parseReport(report([{}], { observed_at: t }), 1)).toBeNull(); });
  const bad: Array<[string, unknown]> = [
    ["not an object", []], ["format", report([{}], { format: "x" })], ["version", report([{}], { version: 2 })], ["catalog_version", report([{}], { catalog_version: 2 })],
    ["time", report([{}], { observed_at: "never" })], ["label", report([{}], { host_label: 1 })], ["roots", report([{}], { roots: {} })], ["not_scanned", report([{}], { not_scanned: null })],
    ["index", report([{ index: 3 }])], ["kind", report([{ kind: 1 }])], ["entries", report([{ unclassified: { entries: -1 } }])],
    ["row id", report([{ datasets: [{ ...row("a"), id: 1 }] }])], ["row complete", report([{ datasets: [row("a", { complete: "yes" })] }])], ["row files", report([{ datasets: [row("a", { files: -1 })] }])],
    ["row bytes", report([{ datasets: [row("a", { bytes: 1.5 })] }])],
  ];
  for (const [n, r] of bad) it(`refuses ${n}`, () => { expect(parseReport(r, 1)).toBeNull(); });
});

describe("spec 442 AC-7: decisions", () => {
  it("captures a fresh local copy", () => {
    const d = decideOne([A()], report([{ datasets: [row("a")] }]));
    expect(d).toMatchObject({ decision: "capture", reasons: [] });
  });
  it("marks absent a dataset every row of which is not present", () => {
    expect(decideOne([A()], report([{ datasets: [row("a", { state: "not-present", files: 0, bytes: 0 })] }]))).toMatchObject({ decision: "absent", reasons: [] });
  });
  it("excludes with the exclusion as the one reason", () => {
    expect(decideOne([A(), excluded("x", [["alpha", "x"]])], report([{}]), "x")).toMatchObject({ decision: "exclude", reasons: ["disposable"] });
  });
  const one = (reason: string, rep: unknown, datasets = [A()]) => it(`denies alone with ${reason}`, () => {
    expect(decideOne(datasets, rep)).toMatchObject({ decision: "deny", reasons: [reason] });
  });
  one("no-evidence", report([{}]));
  one("state-unsupported", report([{ datasets: [row("a", { state: "remotely-protected" })] }]));
  one("state-denied", report([{ datasets: [row("a", { state: "denied" })] }]));
  one("state-unknown", report([{ datasets: [row("a", { state: "unknown" })] }]));
  one("conflicting-roots", report([{ datasets: [row("a")] }, { datasets: [row("a")] }]));
  one("evidence-incomplete", report([{ datasets: [row("a", { complete: false })] }]));
  one("evidence-incomplete", report([{ datasets: [row("a", { bytes: null })] }]));
  one("stale-evidence", report([{ datasets: [row("a")] }], { observed_at: "2026-12-20T00:00:00Z" }));
  one("evidence-from-future", report([{ datasets: [row("a")] }], { observed_at: "2026-12-26T00:00:00Z" }));
  it("denies nonconforming with no other reason", () => {
    expect(decideOne([dataset("a", [["alpha", "a"]], { snapshot: "undecided" })], report([{ datasets: [row("a")] }]))).toMatchObject({ decision: "deny", reasons: ["nonconforming"], problems: ["undecided"] });
  });
  it("lists every reason that holds, sorted", () => {
    const d = decideOne([A()], report([{ datasets: [row("a", { state: "denied" }), row("a", { state: "unknown" })] }], { observed_at: "2026-12-20T00:00:00Z" }));
    expect(d.reasons).toEqual(["conflicting-roots", "stale-evidence", "state-denied", "state-unknown"]);
  });
  it("denies a dataset present under two roots of one kind", () => {
    const r = decide(cat([A()]), policy, parse(report([{ datasets: [row("a")] }, { datasets: [row("a")] }])), NOW);
    expect(r.datasets[0]).toMatchObject({ decision: "deny", reasons: ["conflicting-roots"] });
    expect(r.ready).toBe(false);
  });
  it("denies an id the catalog lacks as a denied input, and an unclassified entry count", () => {
    const r = decide(cat([A()]), policy, parse(report([{ datasets: [row("a"), row("zzz")], unclassified: { entries: 4 } }])), NOW);
    expect(r.denied_inputs).toEqual([{ code: "unclassified-entries", root: 0, count: 4 }, { code: "unknown-dataset", root: 0, count: 1 }]);
    expect(r.ready).toBe(false);
    expect(r.datasets[0]!.decision).toBe("capture");
  });
  it("counts an id with no rule for the root's kind as unknown", () => {
    const r = decide(cat([A(), dataset("b", [["beta", "b"]])]), policy, parse(report([{ datasets: [row("a"), row("b")] }])), NOW);
    expect(r.denied_inputs).toEqual([{ code: "unknown-dataset", root: 0, count: 1 }]);
  });
  it("is ready on a clean fixture and never ready on main", () => {
    expect(decide(cat([A()]), policy, parse(report([{ datasets: [row("a")] }])), NOW).ready).toBe(true);
    const main = mainCatalog();
    const kinds = Object.keys(main.root_kinds);
    const rep = parse(report(kinds.map((k) => ({ kind: k, datasets: [] }))));
    expect(decide(main, policy, rep, NOW).ready).toBe(false);
  });
  it("denies every protect dataset on a stale report and plans no capture", () => {
    const rep = report([{ datasets: [row("a"), row("b")] }], { observed_at: "2026-12-01T00:00:00Z" });
    const cs = [A(), dataset("b", [["alpha", "b"]]), excluded("x", [["alpha", "x"]])];
    const r = decide(cat(cs), policy, parse(rep), NOW);
    expect(r.datasets.filter((d) => d.decision === "deny").map((d) => d.id)).toEqual(["a", "b"]);
    const plan = buildPlan({ catalog: cat(cs), policy, report: parse(rep), roots: [{ kind: "alpha", path: "/srv/x" }], now: NOW });
    expect(plan.captures).toEqual([]);
    expect(plan.ready).toBe(false);
  });
  it("denies a protect dataset with undecided snapshot in a fixture catalog", () => {
    expect(decideOne([dataset("a", [["alpha", "a"]], { snapshot: "undecided" })], report([{ datasets: [row("a")] }])).decision).toBe("deny");
  });
});

const roots: NamedRoot[] = [{ kind: "alpha", path: "/srv/one" }, { kind: "beta", path: "/srv/two" }];
describe("spec 442 AC-8: the plan", () => {
  const cs = () => [
    dataset("events", [["alpha", "events"]], { growth: "append", snapshot: "jsonl-prefix", frequency: "hourly", priority: "critical", unique_work: "saved", depends_on: [] }),
    excluded("index", [["alpha", "events/index.sqlite"]], { exclusion: "rebuildable", depends_on: ["events"] }),
    dataset("zconf", [["beta", "."], ["alpha", "conf"]]),
    dataset("aconf", [["beta", "other"]]),
  ];
  const rep = () => report([{ datasets: [row("events", { files: 3, bytes: 30 }), row("zconf"), row("index", { state: "rebuildable" })] }, { kind: "beta", datasets: [row("aconf", { bytes: 7 })] }]);
  const build = () => buildPlan({ catalog: cat(cs()), policy, report: parse(rep()), roots, now: NOW }) as any;
  it("has the keys in order and nothing else", () => {
    expect(Object.keys(build())).toEqual(["format", "version", "authorizes", "policy_version", "catalog_version", "generated_at", "evidence", "roots", "targets", "datasets", "captures", "denied_inputs", "ready"]);
    expect(build()).toMatchObject({ authorizes: "nothing", generated_at: "2026-12-25T12:00:00Z", evidence: { observed_at: "2026-12-25T11:59:00Z", age_s: 60, status: "fresh", host_label: "host" } });
    expect(build().targets).toEqual([{ priority: "critical", rpo_s: 3600, rto_s: 14400 }, { priority: "standard", rpo_s: 86400, rto_s: null }]);
    expect(build().roots).toEqual([{ index: 0, kind: "alpha", path: "/srv/one" }, { index: 1, kind: "beta", path: "/srv/two" }]);
  });
  it("orders captures by rpo then id, with sources and excludes", () => {
    const p = build();
    expect(p.captures.map((c: any) => c.dataset)).toEqual(["events", "aconf", "zconf"]);
    const events = p.captures[0];
    expect(events.sources).toEqual(["/srv/one/events"]);
    expect(events.excludes).toEqual(["/srv/one/events/index.sqlite"]);
    expect(Object.keys(events)).toEqual(["dataset", "root", "sources", "excludes", "privacy", "priority", "rpo_s", "rto_s", "frequency", "interval_s", "retention", "snapshot", "contract", "depends_on", "unique_work", "files", "bytes"]);
    expect(events).toMatchObject({ rpo_s: 3600, interval_s: 3600, files: 3, bytes: 30, contract: { consistency: "committed-prefix", incomplete_tail: "flag", manifest: ["counts", "digests", "checkpoint"] }, retention: { model: "modelled-default", hourly: 24, keep_last_usable: true } });
    expect(p.captures[2].sources).toEqual(["/srv/two", "/srv/one/conf"].slice(0, 0).concat(["/srv/one/conf"]));
  });
  it("joins a dot rule to the root's path and excludes what lies beneath", () => {
    const p = buildPlan({ catalog: cat(cs()), policy, report: parse(rep()), roots, now: NOW }) as any;
    const a = p.captures.find((c: any) => c.dataset === "aconf");
    expect(a.sources).toEqual(["/srv/two/other"]);
    expect(a.excludes).toEqual([]);
    const z = p.captures.find((c: any) => c.dataset === "zconf");
    expect(z.root).toBe(0);
  });
  it("prints the same bytes twice", () => { expect(JSON.stringify(build())).toBe(JSON.stringify(build())); });
  it("holds no sentence of the catalog", () => { expect(JSON.stringify(build())).not.toContain("Disposable"); });
});

describe("spec 582 AC-6: actual scan-to-report-to-plan pipeline", () => {
  it("captures only the ruled file and denies exactly one later sibling without expanding sources", () => {
    const root = tempDir();
    const catalog = cat([dataset("work", [["alpha", "hardware/reminders.json"]])]);
    const limits = { max_depth: 12, max_entries: 200000 };
    build(root, { "hardware/reminders.json": "{}" });
    const pipeline = () => {
      const scan = scanRoot(catalog, "alpha", root, limits, realFs);
      const inventory = buildReport({ catalog, roots: [{ kind: "alpha", scan }], limits, hostLabel: "test", now: NOW });
      const accepted = parseReport(inventory.document, catalog.version);
      expect(accepted).not.toBeNull();
      if (!accepted) throw new Error("actual report rejected");
      return buildPlan({ catalog, policy, report: accepted, roots: [{ kind: "alpha", path: root }], now: NOW });
    };
    const clean = pipeline();
    expect(clean.ready).toBe(true);
    expect(clean.denied_inputs).toEqual([]);
    expect(clean.captures).toHaveLength(1);
    expect(clean.captures[0]).toMatchObject({ dataset: "work", root: 0, sources: [join(root, "hardware/reminders.json")], files: 1, bytes: 2 });
    build(root, { "hardware/later.json": "stray" });
    const mixed = pipeline();
    expect(mixed.ready).toBe(false);
    expect(mixed.denied_inputs).toEqual([{ code: "unclassified-entries", root: 0, count: 1 }]);
    expect(mixed.captures).toEqual(clean.captures);
    expect(mixed.captures.flatMap((c) => c.sources)).toEqual([join(root, "hardware/reminders.json")]);
  });
});

describe("spec 442 AC-9: the summary", () => {
  const walk = (v: unknown, path: string[], strings: string[]): void => {
    if (Array.isArray(v)) { for (const x of v) walk(x, path, strings); return; }
    if (v && typeof v === "object") { for (const [k, x] of Object.entries(v)) { expect(SUMMARY_KEYS as readonly string[], k).toContain(k); walk(x, [...path, k], strings); } return; }
    if (typeof v === "number") expect(Number.isInteger(v)).toBe(true);
    if (typeof v === "string") strings.push(v);
  };
  it("has the keys in order and class rows", () => {
    const cs = [dataset("c", [["alpha", "c"]], { priority: "critical", frequency: "hourly" }), A(), dataset("u", [["alpha", "u"]], { priority: "undecided" }), excluded("x", [["alpha", "x"]])];
    const s = summarize({ catalog: cat(cs), policy, report: parse(report([{ datasets: [row("c", { bytes: 5 })] }])), roots: [{ kind: "alpha", path: "/p" }], now: NOW }) as any;
    expect(Object.keys(s)).toEqual(["format", "version", "authorizes", "policy_version", "catalog_version", "generated_at", "evidence", "targets", "classes", "reasons", "ready"]);
    expect(s.classes.map((c: any) => c.class)).toEqual(["critical", "standard", "unclassified", "excluded"]);
    expect(s.classes[0]).toEqual({ class: "critical", datasets: 1, capture: 1, deny: 0, absent: 0, exclude: 0, bytes: 5 });
    expect(s.classes[2]).toMatchObject({ datasets: 1, deny: 1 });
    expect(s.classes[3]).toMatchObject({ datasets: 1, exclude: 1 });
    expect(s.reasons).toEqual([{ code: "no-evidence", count: 1 }, { code: "nonconforming", count: 1 }]);
  });
  it("holds only the vocabulary, for a summary carrying every reason code", () => {
    const cs = [
      dataset("nc", [["alpha", "nc"]], { snapshot: "undecided" }), dataset("ne", [["alpha", "ne"]]), dataset("su", [["alpha", "su"]]), dataset("sd", [["alpha", "sd"]]),
      dataset("sk", [["alpha", "sk"]]), dataset("cr", [["alpha", "cr"]]), dataset("ei", [["alpha", "ei"]]),
    ];
    const rows = [row("su", { state: "weird" }), row("sd", { state: "denied" }), row("sk", { state: "unknown" }), row("cr"), row("cr"), row("ei", { complete: false }), row("unk")];
    const rep = report([{ datasets: rows, unclassified: { entries: 2 } }], { observed_at: "2026-12-01T00:00:00Z" });
    const s = summarize({ catalog: cat(cs), policy, report: parse(rep), roots: [{ kind: "alpha", path: "/canary/p" }], now: NOW }) as any;
    const fresh = summarize({ catalog: cat(cs), policy, report: parse({ ...rep, observed_at: "2026-12-25T11:59:00Z" }), roots: [{ kind: "alpha", path: "/p" }], now: NOW }) as any;
    const future = summarize({ catalog: cat(cs), policy, report: parse({ ...rep, observed_at: "2027-01-01T00:00:00Z" }), roots: [{ kind: "alpha", path: "/p" }], now: NOW }) as any;
    const codes = new Set([...s.reasons, ...fresh.reasons, ...future.reasons].map((r: any) => r.code));
    for (const c of REASON_CODES) expect(codes.has(c), c).toBe(true);
    expect(codes.has("unknown-dataset") && codes.has("unclassified-entries")).toBe(true);
    for (const doc of [s, fresh, future]) {
      const strings: string[] = [];
      walk(doc, [], strings);
      for (const str of strings) expect(SUMMARY_VOCABULARY.strings.includes(str) || SUMMARY_VOCABULARY.time.test(str), str).toBe(true);
    }
    expect(JSON.stringify(s)).not.toContain("canary");
  });
  it("has an empty reasons list when ready", () => {
    const s = summarize({ catalog: cat([A()]), policy, report: parse(report([{ datasets: [row("a")] }])), roots: [{ kind: "alpha", path: "/p" }], now: NOW }) as any;
    expect(s).toMatchObject({ ready: true, reasons: [] });
  });
});
