import { afterAll, describe, expect, it } from "vitest";
import { loadCatalog } from "../src/catalog.ts";
import { conform, loadPolicy } from "../src/policy.ts";
import { dataset, ds, excluded, fixtureCatalog, loaded, mainCatalog, mainPolicy, mutated, mutatedPolicy, policyText } from "./helpers.ts";

const keys = (text: string): string[] => {
  const r = loadPolicy(text);
  return r.ok ? [] : r.problems.map((p) => p.key);
};

describe("spec 442 AC-1: the policy", () => {
  it("loads on main with the values of the tables", () => {
    const r = loadPolicy(policyText());
    expect(r.ok).toBe(true);
    const p = mainPolicy();
    expect(p.version).toBe(1);
    expect(p.evidence).toEqual({ max_age_s: 86400, max_future_s: 300 });
    expect(p.capture_privacy).toEqual(["public", "internal", "private"]);
    expect(p.frequencies.hourly).toEqual({ interval_s: 3600, growth: ["append", "bounded", "static", "churn"] });
    expect(p.frequencies.daily).toEqual({ interval_s: 86400, growth: ["append", "bounded", "static", "churn"] });
    expect(p.frequencies["on-creation"]).toEqual({ interval_s: null, growth: ["append", "static"] });
    expect(p.priorities.critical).toEqual({ rpo_s: 3600, rto_s: 14400, frequencies: ["hourly"] });
    expect(p.priorities.standard).toEqual({ rpo_s: 86400, rto_s: null, frequencies: ["daily", "on-creation"] });
    expect(p.retention["modelled-default"]).toEqual({ hourly: 24, daily: 14, weekly: 8, monthly: 12, keep_last_usable: true });
  });
  it("holds the six contracts of AC-3 on main", () => {
    const s = mainPolicy().snapshots;
    expect(Object.keys(s).sort()).toEqual(["export", "file-copy", "git-bundle", "jsonl-prefix", "sqlite-online", "writer-checkpoint"]);
    expect(s["jsonl-prefix"]).toEqual({ source: "local-root", consistency: "committed-prefix", incomplete_tail: "flag", manifest: ["counts", "digests", "checkpoint"], growth: ["append"] });
    expect(s["sqlite-online"]!.manifest).toEqual(["schema-version", "counts", "digests", "checkpoint"]);
    expect(s.export).toMatchObject({ source: "adapter", consistency: "adapter-export" });
    expect(s["file-copy"]).toMatchObject({ consistency: "file", incomplete_tail: "none", manifest: ["counts", "digests"] });
  });
  const refusals: Array<[string, (p: any) => void, string]> = [
    ["version", (p) => { p.version = 2; }, "version"],
    ["missing top key", (p) => { delete p.evidence; }, "evidence"],
    ["extra top key", (p) => { p.zzz = 1; }, "file"],
    ["age below range", (p) => { p.evidence.max_age_s = 59; }, "max_age_s"],
    ["age above range", (p) => { p.evidence.max_age_s = 2592001; }, "max_age_s"],
    ["future above range", (p) => { p.evidence.max_future_s = 3601; }, "max_future_s"],
    ["future string", (p) => { p.evidence.max_future_s = "1"; }, "max_future_s"],
    ["extra evidence key", (p) => { p.evidence.x = 1; }, "evidence"],
    ["empty privacy", (p) => { p.capture_privacy = []; }, "capture_privacy"],
    ["repeated privacy", (p) => { p.capture_privacy = ["public", "public"]; }, "capture_privacy"],
    ["secret privacy", (p) => { p.capture_privacy.push("secret"); }, "capture_privacy"],
    ["unknown privacy", (p) => { p.capture_privacy = ["other"]; }, "capture_privacy"],
    ["unknown frequency", (p) => { p.frequencies.weekly = { interval_s: 1, growth: ["append"] }; }, "frequencies"],
    ["interval zero", (p) => { p.frequencies.hourly.interval_s = 0; }, "interval_s"],
    ["on-creation with interval", (p) => { p.frequencies["on-creation"].interval_s = 5; }, "interval_s"],
    ["hourly without interval", (p) => { p.frequencies.hourly.interval_s = null; }, "interval_s"],
    ["unknown growth", (p) => { p.frequencies.hourly.growth = ["wild"]; }, "growth"],
    ["empty growth", (p) => { p.frequencies.hourly.growth = []; }, "growth"],
    ["rpo zero", (p) => { p.priorities.critical.rpo_s = 0; }, "rpo_s"],
    ["rto zero", (p) => { p.priorities.critical.rto_s = 0; }, "rto_s"],
    ["unknown priority", (p) => { p.priorities.other = p.priorities.standard; }, "priorities"],
    ["priority frequency unknown", (p) => { p.priorities.critical.frequencies = ["weekly"]; }, "frequencies"],
    ["priority frequency interval above rpo", (p) => { p.priorities.critical.frequencies = ["daily"]; }, "frequencies"],
    ["priority frequency empty", (p) => { p.priorities.critical.frequencies = []; }, "frequencies"],
    ["count out of range", (p) => { p.retention["modelled-default"].daily = 1001; }, "daily"],
    ["count negative", (p) => { p.retention["modelled-default"].hourly = -1; }, "hourly"],
    ["keep_last_usable false", (p) => { p.retention["modelled-default"].keep_last_usable = false; }, "keep_last_usable"],
    ["all counts zero", (p) => { for (const k of ["hourly", "daily", "weekly", "monthly"]) p.retention["modelled-default"][k] = 0; }, "retention"],
    ["unknown retention model", (p) => { p.retention.other = p.retention["modelled-default"]; }, "retention"],
    ["unknown snapshot", (p) => { p.snapshots.other = p.snapshots["file-copy"]; }, "snapshots"],
    ["sqlite consistency", (p) => { p.snapshots["sqlite-online"].consistency = "file"; }, "consistency"],
    ["sqlite manifest", (p) => { p.snapshots["sqlite-online"].manifest = ["digests"]; }, "manifest"],
    ["jsonl consistency", (p) => { p.snapshots["jsonl-prefix"].consistency = "file"; }, "consistency"],
    ["jsonl tail", (p) => { p.snapshots["jsonl-prefix"].incomplete_tail = "none"; }, "incomplete_tail"],
    ["jsonl manifest", (p) => { p.snapshots["jsonl-prefix"].manifest = ["digests"]; }, "manifest"],
    ["checkpoint consistency", (p) => { p.snapshots["writer-checkpoint"].consistency = "file"; }, "consistency"],
    ["checkpoint manifest", (p) => { p.snapshots["writer-checkpoint"].manifest = ["digests"]; }, "manifest"],
    ["online-snapshot elsewhere", (p) => { p.snapshots["file-copy"].consistency = "online-snapshot"; }, "consistency"],
    ["committed-prefix elsewhere", (p) => { p.snapshots["git-bundle"].consistency = "committed-prefix"; }, "consistency"],
    ["owner-checkpoint elsewhere", (p) => { p.snapshots.export.consistency = "owner-checkpoint"; }, "consistency"],
    ["flag elsewhere", (p) => { p.snapshots["file-copy"].incomplete_tail = "flag"; }, "incomplete_tail"],
    ["export source", (p) => { p.snapshots.export.source = "local-root"; }, "source"],
    ["adapter elsewhere", (p) => { p.snapshots["file-copy"].source = "adapter"; }, "source"],
    ["manifest without digests", (p) => { p.snapshots["file-copy"].manifest = ["counts"]; }, "manifest"],
    ["extra contract key", (p) => { p.snapshots["file-copy"].extra = 1; }, "snapshots"],
  ];
  for (const [name, fn, key] of refusals) {
    it(`refuses ${name}`, () => {
      const got = keys(mutatedPolicy(fn));
      expect(got.length).toBeGreaterThan(0);
      expect(got).toContain(key);
    });
  }
  it("refuses text that is not YAML or not a mapping", () => {
    expect(keys("a: [")).toEqual(["file"]);
    expect(keys("- 1")).toEqual(["file"]);
  });
  it("names no value and no unknown key's text", () => {
    const canary = "canarytext7";
    const r = loadPolicy(mutatedPolicy((p) => { p[canary] = 1; p.evidence[canary] = canary; p.snapshots[canary] = {}; p.priorities.critical.frequencies = [canary]; p.evidence.max_age_s = canary; }));
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain(canary);
  });
});

describe("spec 442 AC-2, AC-3: the catalog decided, no forced migration", () => {
  it("holds no undecided protect dataset on main", () => {
    for (const d of mainCatalog().datasets) if (d.treatment === "protect") for (const k of ["snapshot", "frequency", "retention", "priority", "validation", "restore"] as const) expect(d[k], `${d.id} ${k}`).not.toBe("undecided");
  });
  it("decides the two entries", () => {
    const c = mainCatalog();
    const by = (id: string) => c.datasets.find((d) => d.id === id)!;
    for (const id of ["github-hosting-metadata", "host-tool-versions"]) {
      expect(by(id)).toMatchObject({ snapshot: "export", frequency: "daily", retention: "modelled-default", priority: "standard" });
      expect(by(id).validation!.length).toBeGreaterThan(0);
    }
    expect(by("host-tool-versions").restore).toMatch(/installed by hand/);
    expect(by("host-tool-versions").restore).toMatch(/nothing is installed or started/);
    expect(by("github-hosting-metadata").restore).toMatch(/offline reading/);
    expect(by("github-hosting-metadata").restore).toMatch(/no authority for issue state/);
    expect(c.version).toBe(1);
  });
  it("keeps the event store a JSONL prefix and its index rebuilt, with no sqlite-online dataset", () => {
    const c = mainCatalog();
    const by = (id: string) => c.datasets.find((d) => d.id === id)!;
    expect(by("scheduler-events").snapshot).toBe("jsonl-prefix");
    expect(by("scheduler-events-index")).toMatchObject({ treatment: "exclude", exclusion: "rebuildable", depends_on: ["scheduler-events"] });
    expect(c.datasets.filter((d) => d.treatment === "protect" && d.snapshot === "sqlite-online")).toEqual([]);
  });
});

describe("spec 442 AC-4: conformance", () => {
  const policy = mainPolicy();
  const pol = (fn: (p: any) => void) => {
    const r = loadPolicy(mutatedPolicy(fn));
    if (!r.ok) throw new Error("fixture policy invalid");
    return r.policy;
  };
  const run = (datasets: any[], p = policy) => conform(loaded(fixtureCatalog(datasets)), p);
  it("finds no problem on main", () => { expect(conform(mainCatalog(), policy)).toEqual([]); });
  const a = (o: Record<string, unknown> = {}, rules: Array<[string, string]> = [["alpha", "a"]]) => dataset("a", rules, o);
  const cases: Array<[string, () => any[], string, string, ((p: any) => void)?]> = [
    ["undecided", () => [a({ retention: "undecided" })], "retention", "undecided"],
    ["priority-unknown", () => [a()], "priority", "priority-unknown", (p) => { delete p.priorities.standard; p.frequencies.daily.growth = ["append"]; }],
    ["snapshot-unknown", () => [a()], "snapshot", "snapshot-unknown", (p) => { delete p.snapshots["file-copy"]; }],
    ["frequency-not-allowed", () => [a({ frequency: "hourly" })], "frequency", "frequency-not-allowed"],
    ["privacy-not-capturable", () => [a({ privacy: "private" })], "privacy", "privacy-not-capturable", (p) => { p.capture_privacy = ["public", "internal"]; }],
    ["growth frequency", () => [a({ frequency: "on-creation", growth: "churn" })], "frequency", "growth-not-accepted"],
    ["growth snapshot", () => [a({ snapshot: "jsonl-prefix", growth: "churn" })], "snapshot", "growth-not-accepted"],
    ["source-mismatch local", () => [a({ owner: "maintainer", producers: [] }, [])], "match", "source-mismatch"],
    ["source-mismatch adapter", () => [a({ snapshot: "export" })], "match", "source-mismatch"],
    ["saved-work-priority", () => [a({ unique_work: "saved" })], "priority", "saved-work-priority"],
    ["disposable-saved-work", () => [excluded("a", [["alpha", "a"]], { unique_work: "saved" })], "exclusion", "disposable-saved-work"],
    ["rebuildable-from-unprotected", () => [excluded("a", [["alpha", "a"]], { exclusion: "rebuildable", depends_on: ["b"] }), excluded("b", [["alpha", "b"]])], "depends_on", "rebuildable-from-unprotected"],
  ];
  for (const [name, datasets, key, code, fn] of cases) {
    it(`holds ${name}`, () => {
      expect(run(datasets(), fn ? pol(fn) : policy)).toContainEqual({ dataset: "a", key, code });
    });
  }
  const codes = (datasets: any[]) => run(datasets);
  it("holds retention-unknown for a policy value that lacks the model (the loader refuses such a file)", () => {
    const p = structuredClone(policy);
    p.retention = {};
    expect(run([a()], p)).toContainEqual({ dataset: "a", key: "retention", code: "retention-unknown" });
  });
  it("sorts problems and carries no catalog value but ids and key names", () => {
    const canary = "canarytext7";
    const got = codes([
      dataset("b", [["alpha", "b"]], { owner: canary, validation: canary, restore: canary, retention: "undecided", priority: "undecided" }),
      dataset("a", [["alpha", "a"]], { owner: canary, snapshot: "undecided", frequency: "hourly" }),
    ]);
    expect(got.length).toBeGreaterThan(2);
    expect(JSON.stringify(got)).not.toContain(canary);
    const sorted = [...got].sort((x, y) => (x.dataset + x.key + x.code < y.dataset + y.key + y.code ? -1 : 1));
    expect(got).toEqual(sorted);
    for (const p of got) expect(Object.keys(p)).toEqual(["dataset", "key", "code"]);
  });
  it("chains rebuildable through a conforming protect dataset", () => {
    const ok = codes([dataset("p", [["alpha", "p"]]), excluded("r", [["alpha", "r"]], { exclusion: "rebuildable", depends_on: ["p"] })]);
    expect(ok).toEqual([]);
    const bad = codes([dataset("p", [["alpha", "p"]], { retention: "undecided" }), excluded("r", [["alpha", "r"]], { exclusion: "rebuildable", depends_on: ["p"] })]);
    expect(bad).toContainEqual({ dataset: "r", key: "depends_on", code: "rebuildable-from-unprotected" });
  });
  it("lets a rebuildable dataset with no dependency stand", () => {
    expect(codes([excluded("r", [["alpha", "r"]], { exclusion: "rebuildable", source_of_truth: "git" })])).toEqual([]);
  });
  it("keeps the helpers used", () => { expect(typeof mutated).toBe("function"); expect(ds).toBeTypeOf("function"); });
});
afterAll(() => undefined);
