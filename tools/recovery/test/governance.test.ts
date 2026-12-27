import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { describe, expect, it } from "vitest";
import { conform } from "../src/policy.ts";
import { resolve } from "../src/catalog.ts";
import { checkStores, loadStores, type Register } from "../src/governance.ts";
import { statePaths } from "../../scheduler/src/state/paths.ts";
import { dataset, excluded, fixtureCatalog, fixtureRegister, loaded, mainCatalog, mainPolicy, mainStores, mutatedStores, storesText } from "./helpers.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const codes = (p: Array<{ code: string; subject: string }>): string[] => p.map((x) => `${x.code} ${x.subject}`);

const cat = () => loaded(fixtureCatalog([
  dataset("one", [["alpha", "a"]]),
  excluded("two", [["alpha", "b/c"]], { privacy: "private" }),
]));
const reg = (stores: Record<string, string> = { a: "one", bc: "two" }) => fixtureRegister(cat(), stores);
const found = { src: { a: "a", bc: "b/c" } };

describe("spec 448 AC-1: loadStores", () => {
  it("loads the register on main", () => { expect(loadStores(storesText()).ok).toBe(true); });
  const base = () => JSON.parse(JSON.stringify(reg()));
  const refuse = (name: string, fn: (r: any) => void | string) => it(`refuses ${name}`, () => {
    const r = base();
    const text = fn(r) ?? stringify(r);
    const out = loadStores(text);
    expect(out.ok).toBe(false);
  });
  refuse("text that is not YAML", () => "a: [b");
  refuse("a non-mapping", () => "- a\n- b\n");
  refuse("a duplicate key", () => "version: 1\nversion: 1\nsources: {}\nclassifications: {}\n");
  refuse("a missing top-level key", (r) => { delete r.sources; });
  refuse("an extra top-level key", (r) => { r.extra = 1; });
  refuse("version 2", (r) => { r.version = 2; });
  refuse("a malformed source name", (r) => { r.sources.Bad_Name = r.sources.src; delete r.sources.src; });
  refuse("a missing source key", (r) => { delete r.sources.src.root; });
  refuse("an extra source key", (r) => { r.sources.src.more = 1; });
  refuse("a mistyped root", (r) => { r.sources.src.root = 3; });
  for (const bad of ["/abs/x.ts", "a//b.ts", "./a.ts", "a/../b.ts", "", 5]) refuse(`declared_in ${JSON.stringify(bad)}`, (r) => { r.sources.src.declared_in = bad; });
  refuse("stores that is not a mapping", (r) => { r.sources.src.stores = []; });
  refuse("a malformed store key", (r) => { r.sources.src.stores["1bad"] = "one"; });
  refuse("a malformed dataset id in a store", (r) => { r.sources.src.stores.a = "Bad"; });
  refuse("a malformed classification id", (r) => { r.classifications.Bad = { privacy: "public", treatment: "protect" }; });
  refuse("a classification missing privacy", (r) => { delete r.classifications.one.privacy; });
  refuse("a classification with an extra key", (r) => { r.classifications.one.x = 1; });
  refuse("privacy outside its enumeration", (r) => { r.classifications.one.privacy = "top"; });
  refuse("treatment outside its enumeration", (r) => { r.classifications.one.treatment = "keep"; });
  refuse("exclusion outside its enumeration", (r) => { r.classifications.two.exclusion = "gone"; });
  refuse("exclusion with protect", (r) => { r.classifications.one.exclusion = "disposable"; });
  refuse("exclude without exclusion", (r) => { delete r.classifications.two.exclusion; });
  it("never holds a value of the file in a problem", () => {
    const r = base();
    r.sources.src.declared_in = "/canary-path";
    r.sources.src.stores["canaryKey1!"] = "canary-id";
    r.classifications.one.privacy = "canary-value";
    const out = loadStores(stringify(r));
    expect(out.ok).toBe(false);
    if (!out.ok) for (const p of out.problems) expect(p).not.toMatch(/canary/);
  });
});

describe("spec 448 AC-2, AC-7: checkStores", () => {
  it("declared: no problem, also for an ancestor rule once the line is there", () => {
    expect(checkStores(reg(), cat(), found)).toEqual([]);
    expect(checkStores(reg(), cat(), { src: { a: "a/deeper/file", bc: "b/c/d" } })).toEqual([]);
  });
  it("missing", () => {
    expect(checkStores(reg({ bc: "two" }), cat(), found)).toEqual([{ code: "store-undeclared", subject: "src.a" }]);
    expect(checkStores(reg({ a: "one", bc: "ghost" }), cat(), found)).toEqual([{ code: "dataset-unknown", subject: "src.bc" }]);
    expect(checkStores(reg(), cat(), { src: { a: "a", bc: "nowhere" } })).toEqual([{ code: "store-unresolved", subject: "src.bc" }]);
    const r = reg(); delete (r.classifications as any).two;
    expect(checkStores(r, cat(), found)).toEqual([{ code: "classification-missing", subject: "two" }]);
    expect(checkStores(reg(), cat(), {})).toEqual([{ code: "source-unknown", subject: "src" }]);
    expect(checkStores(reg(), cat(), { ...found, other: { x: "y" } })).toEqual([{ code: "source-unknown", subject: "other" }]);
    const rr = fixtureRegister(cat(), { a: "one" }, { root: "nokind" });
    expect(checkStores(rr, cat(), found)).toEqual([{ code: "root-unknown", subject: "src" }]);
  });
  it("changed", () => {
    const moved = loaded(fixtureCatalog([dataset("one", [["alpha", "a"], ["alpha", "b/c"]]), excluded("two", [], { privacy: "private" })]));
    expect(checkStores(reg(), moved, found)).toEqual([{ code: "store-mismatch", subject: "src.bc" }]);
    expect(checkStores(reg({ a: "one", bc: "one" }), cat(), found)).toEqual([{ code: "store-mismatch", subject: "src.bc" }]);
    const change = (fn: (d: any[]) => void) => { const d = [dataset("one", [["alpha", "a"]]), excluded("two", [["alpha", "b/c"]], { privacy: "private" })]; fn(d); return loaded(fixtureCatalog(d)); };
    const changed = { code: "classification-changed" };
    expect(checkStores(reg(), change((d) => { d[0].privacy = "private"; }), found)).toEqual([{ ...changed, subject: "one" }]);
    expect(checkStores(reg(), change((d) => { d[1] = dataset("two", [["alpha", "b/c"]], { privacy: "private" }); }), found)).toEqual([{ ...changed, subject: "two" }]);
    expect(checkStores(reg(), change((d) => { d[0] = excluded("one", [["alpha", "a"]]); }), found)).toEqual([{ ...changed, subject: "one" }]);
    expect(checkStores(reg(), change((d) => { d[1].exclusion = "out-of-scope"; }), found)).toEqual([{ ...changed, subject: "two" }]);
    const r = reg(); (r.classifications as any).one.exclusion = "disposable";
    expect(checkStores(r, cat(), found)).toEqual([{ ...changed, subject: "one" }]);
    const removed = loaded(fixtureCatalog([dataset("one", [["alpha", "a"]])]));
    expect(codes(checkStores(reg(), removed, found))).toEqual(["classification-stale two", "dataset-unknown src.bc"]);
    expect(checkStores(reg(), cat(), { src: { a: "a" } })).toEqual([{ code: "store-stale", subject: "src.bc" }]);
  });
  it("one problem per store, the first that applies, and nothing for a source at fault", () => {
    const r = reg({ a: "ghost" });
    expect(checkStores(r, cat(), { src: { a: "zzz", bc: "b/c" } }).filter((p) => p.subject === "src.a")).toEqual([{ code: "dataset-unknown", subject: "src.a" }]);
    expect(checkStores(reg({}), cat(), { src: { a: "zzz" } })).toEqual([{ code: "store-undeclared", subject: "src.a" }]);
    const rr = fixtureRegister(cat(), { stale: "one" }, { root: "nokind" });
    expect(checkStores(rr, cat(), { src: { newKey: "q" } })).toEqual([{ code: "root-unknown", subject: "src" }]);
  });
  it("sorts by code, then subject, and holds no path or sentence", () => {
    const r = reg({ z: "ghost", y: "ghost", a: "one" });
    const out = checkStores(r, cat(), { src: { z: "b/c", y: "b/c", a: "a", q: "b/c" } });
    expect(codes(out)).toEqual(["dataset-unknown src.y", "dataset-unknown src.z", "store-undeclared src.q"]);
    for (const p of out) { expect(Object.keys(p).sort()).toEqual(["code", "subject"]); expect(p.subject).not.toMatch(/b\/c|Disposable/); }
  });
  it("never infers a declaration (AC-3)", () => {
    const r = reg({ a: "one", bc: "two" });
    expect(checkStores(r, cat(), { src: { a: "a", bc: "b/c", fresh: "a/new.json" } })).toEqual([{ code: "store-undeclared", subject: "src.fresh" }]);
  });
  it("the module imports only yaml and catalog.ts and no file is written by the package", () => {
    const text = readFileSync(join(repo, "tools/recovery/src/governance.ts"), "utf8");
    const specs = [...text.matchAll(/^import[^"']*["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(specs.sort()).toEqual(["./catalog.ts", "yaml"]);
    expect(text).not.toMatch(/writeFile|appendFile|node:fs/);
  });
});

describe("spec 448 AC-4, AC-6: the repository's own stores", () => {
  const foundMain = (): Record<string, Record<string, string>> => {
    const p = statePaths("/state") as unknown as Record<string, string>;
    return { "scheduler-state-paths": Object.fromEntries(Object.entries(p).filter(([k]) => k !== "root").map(([k, v]) => [k, relative("/state", v)])) };
  };
  it("agrees with the code", () => {
    expect(checkStores(mainStores(), mainCatalog(), foundMain())).toEqual([]);
    const s = mainStores();
    expect(Object.keys(s.sources)).toEqual(["scheduler-state-paths"]);
    expect(s.sources["scheduler-state-paths"]!.root).toBe("scheduler-state");
    expect(s.sources["scheduler-state-paths"]!.declared_in).toBe("tools/scheduler/src/state/paths.ts");
    for (const src of Object.values(s.sources)) expect(existsSync(join(repo, src.declared_in))).toBe(true);
  });
  it("classifies the two keys", () => {
    const s = mainStores().sources["scheduler-state-paths"]!.stores;
    expect(s.hardwareReminders).toBe("scheduler-work-state");
    expect(s.rigObservations).toBe("scheduler-rig-observations");
    const d = mainCatalog().datasets.find((x) => x.id === "scheduler-rig-observations")!;
    expect([d.treatment, d.exclusion, d.privacy]).toEqual(["exclude", "disposable", "internal"]);
  });
  it("classifies the hardware console evidence file (spec 446 AC-18)", () => {
    const s = mainStores().sources["scheduler-state-paths"]!;
    expect(s.stores.hardwareConsoleEvidence).toBe("scheduler-hardware-console-evidence");
    const cat = mainCatalog();
    expect(resolve(cat, "scheduler-state", "hardware/console-evidence.json")).toBe("scheduler-hardware-console-evidence");
    const d = cat.datasets.find((x) => x.id === "scheduler-hardware-console-evidence")!;
    expect([d.treatment, d.exclusion, d.privacy]).toEqual(["exclude", "disposable", "internal"]);
    expect(d.producers).toEqual(["tools/scheduler/src/state/paths.ts", "tools/scheduler/src/hardware/console-evidence.ts"]);
    expect(cat.datasets.find((x) => x.id === "scheduler-rig-observations")!.producers).toContain("tools/hil/src/console-evidence.ts");
    expect(resolve(cat, "scheduler-state", "hardware/reminders.json")).toBe("scheduler-work-state");
  });
  it("changes on main", () => {
    const c = mainCatalog();
    const priv = JSON.parse(JSON.stringify(c));
    priv.datasets.find((x: any) => x.id === "hil-last-good").privacy = "private";
    expect(checkStores(mainStores(), priv, foundMain())).toEqual([{ code: "classification-changed", subject: "hil-last-good" }]);
    const noClaims = mutatedStores((r) => { delete r.sources["scheduler-state-paths"].stores.claims; });
    expect(checkStores(noClaims, c, foundMain())).toEqual([{ code: "store-undeclared", subject: "scheduler-state-paths.claims" }]);
    const f = foundMain(); f["scheduler-state-paths"]!.newThing = "events/new-thing.json";
    expect(checkStores(mainStores(), c, f)).toEqual([{ code: "store-undeclared", subject: "scheduler-state-paths.newThing" }]);
  });
});

describe("spec 448 AC-5: a store documented in part", () => {
  it("is refused by the conformance check and by the register check", () => {
    const base = mainCatalog();
    const c = JSON.parse(JSON.stringify(base));
    c.datasets.push(dataset("new-store", [["scheduler-state", "new-thing.json"]], { validation: "undecided" }));
    const catalog = loaded(stringify(c));
    expect(conform(catalog, mainPolicy()).some((p) => p.dataset === "new-store" && p.key === "validation" && p.code === "undecided")).toBe(true);
    const r = mutatedStores((x) => { x.sources["scheduler-state-paths"].stores.newThing = "new-store"; });
    const f = { "scheduler-state-paths": { ...Object.fromEntries(Object.keys(mainStores().sources["scheduler-state-paths"]!.stores).map((k) => [k, "x"])), newThing: "new-thing.json" } };
    const out = checkStores(r, catalog, f).filter((p) => p.code === "classification-missing");
    expect(out).toEqual([{ code: "classification-missing", subject: "new-store" }]);
  });
});

describe("spec 448 AC-8, AC-9: the rules in the texts", () => {
  const squash = (s: string): string => s.replace(/\s+/g, " ");
  it("AGENTS.md ends with the section", () => {
    const text = readFileSync(join(repo, "AGENTS.md"), "utf8");
    const heads = [...text.matchAll(/^## .*$/gm)];
    const last = heads[heads.length - 1]!;
    expect(last[0]).toBe("## Persistent data stores");
    const body = squash(text.slice(last.index!));
    for (const ph of ["classifies it in the same pull request", "its owner declares it", "names both files in its interfaces and files section", "raises a finding", "the delivery system's data only", "are outside it"]) expect(body).toContain(ph);
  });
  it("criterion 15 keeps its phrases and criterion 16 (spec 541 AC-5) follows it", () => {
    const lines = readFileSync(join(repo, "agents/profiles/spec/review-criteria.md"), "utf8").split("\n");
    const i14 = lines.findIndex((l) => l.startsWith("14. "));
    const i15 = lines.findIndex((l) => l.startsWith("15. "));
    const i16 = lines.findIndex((l) => l.startsWith("16. "));
    expect(i14).toBeGreaterThan(-1);
    expect(i15).toBeGreaterThan(i14);
    expect(i16).toBeGreaterThan(i15);
    expect(lines.some((l) => l.startsWith("17. "))).toBe(false);
    const c = squash(lines.slice(i15, i16).join(" "));
    for (const ph of ["`tools/recovery/catalog.yaml` and `tools/recovery/stores.yaml`", "left to a broader rule", "is a finding under this criterion", "the delivery system's data only"]) expect(c).toContain(ph);
    const w = squash(lines.slice(i16).join(" ").replace(/ > /g, " "));
    for (const ph of ["A withdrawal pull request (its review input says it is one) has no spec", "criteria 1 to 3, 9 to 13 and 15 do not apply to it", "Criteria 4 to 8 and 14 apply to a withdrawal as the following clause reads them, and only so", "Read for a withdrawal, criterion 5 allows the paths of the withdrawal scope", "deleting a withdrawn spec's files, `spec.md` included, is not an edit that needs a mark", "criterion 8 does not count the part of a design that a withdrawn child covered as uncovered"]) expect(w).toContain(ph);
  });
});
