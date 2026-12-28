import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { main, type Io } from "../src/inventory.ts";
import { GAP_CODES, type Gap } from "../src/report.ts";
import { realFs, type FsPair, type StatLike } from "../src/scan.ts";
import { build, cleanTemp, dataset, excluded, fixtureCatalog, isRoot, tempDir, mutated } from "./helpers.ts";

afterEach(cleanTemp);
const NOW = new Date("2026-12-24T12:00:00.789Z");
const err = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error("CANARY-message"), { code, ...extra });

function run(argv: string[], o: { fs?: FsPair; env?: Record<string, string | undefined>; home?: string } = {}) {
  const out: string[] = [];
  const e: string[] = [];
  const io: Io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => e.push(s) }, now: () => NOW, home: o.home ?? "/nonexistent-home/user", env: o.env ?? {}, fs: o.fs ?? realFs };
  const code = main(argv, io);
  return { code, out: out.join(""), err: e.join("") };
}
function catalogFile(datasets: unknown[], kinds?: string[]): string {
  const f = join(tempDir(), "catalog.yaml");
  writeFileSync(f, fixtureCatalog(datasets as any[], kinds));
  return f;
}
const json = (s: string): any => JSON.parse(s);

const healthyCatalog = (): string => catalogFile([excluded("ex", [["alpha", "ex"]]), dataset("pr", [["alpha", "pr"]])]);

describe("spec 431 AC-7: refusals", () => {
  const root = (): string => tempDir();
  const bad = (argv: string[], code: string, o?: Parameters<typeof run>[1]) => {
    const r = run(argv, o);
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.split("\n")[0]).toBe(`inventory: ${code}`);
    return r;
  };
  it("refuses usage errors", () => {
    const cf = healthyCatalog();
    const r = root();
    bad([], "usage");
    bad(["--catalog", cf], "usage");
    bad(["--root"], "usage");
    bad(["--root", `alpha`], "usage");
    bad(["--root", `=${r}`], "usage");
    bad(["--root", `nokind=${r}`, "--catalog", cf], "usage");
    bad(["--root", `alpha=${r}`, "--catalog", cf, "--bogus", "1"], "usage");
    for (const v of ["0", "33", "x", "-1", "1.5"]) bad(["--root", `alpha=${r}`, "--catalog", cf, "--max-depth", v], "usage");
    for (const v of ["0", "2000001", "x"]) bad(["--root", `alpha=${r}`, "--catalog", cf, "--max-entries", v], "usage");
    for (const v of ["", "UPPER", "a_b", "x".repeat(33)]) bad(["--root", `alpha=${r}`, "--catalog", cf, "--host-label", v], "usage");
    expect(run(["--root", `alpha=${r}`, "--catalog", cf, "--max-depth", "32", "--max-entries", "2000000", "--host-label", "a-1"]).code).not.toBe(2);
  });
  it("refuses roots", () => {
    const cf = healthyCatalog();
    const r = root();
    for (const p of ["relative/path", "/", `${r}/`, `${r}//x`, `${r}/./x`, `${r}/../x`, `${r}/..`]) bad(["--root", `alpha=${p}`, "--catalog", cf], "root-refused");
    bad(["--root", `alpha=${r}`, "--root", `beta=${r}/inner`, "--catalog", cf], "root-refused");
    bad(["--root", `alpha=${r}`, "--root", `alpha=${r}`, "--catalog", cf], "root-refused");
  });
  it("refuses the home directory, its ancestors, and $HOME", () => {
    const cf = healthyCatalog();
    const r = root();
    bad(["--root", `alpha=${r}`, "--catalog", cf], "root-refused", { home: r });
    bad(["--root", `alpha=${dirname(r)}`, "--catalog", cf], "root-refused", { home: r });
    bad(["--root", `alpha=${r}`, "--catalog", cf], "root-refused", { env: { HOME: join(r, "sub") } });
  });
  it("refuses, under vitest, a root outside the temporary directory, whatever the injected environment", () => {
    const cf = healthyCatalog();
    expect(process.env.VITEST).toBeTruthy();
    bad(["--root", "alpha=/usr/share", "--catalog", cf], "root-refused");
    bad(["--root", "alpha=/usr/share", "--catalog", cf], "root-refused", { env: { VITEST: "" } });
    bad(["--root", `alpha=${tmpdir()}`, "--catalog", cf], "root-refused");
  });
  it("refuses an invalid catalog, naming ids and keys only", () => {
    const f = join(tempDir(), "bad.yaml");
    writeFileSync(f, mutated((c) => { c.datasets[0].growth = "CANARY-value"; c.datasets[1].id = "CANARY id"; c.datasets[1].depends_on = ["nothing"]; c.datasets[2].id = "CANARY cyc"; c.datasets[2].depends_on = ["CANARY cyc"]; }));
    const r = bad(["--root", `scheduler-state=${root()}`, "--catalog", f], "catalog-invalid");
    expect(r.err).toContain("key growth");
    expect(r.err).not.toContain("CANARY");
    bad(["--root", `alpha=${root()}`, "--catalog", join(tempDir(), "missing.yaml")], "catalog-invalid");
  });
  it("prints internal for an unexpected failure", () => {
    const r = root();
    const res = run(["--root", `alpha=${r}`, "--catalog", healthyCatalog()], { fs: { lstat: (p) => { if (p === r) return realFs.lstat(p); throw err("EIO"); }, opendir: () => { throw err("EMFILE"); } } });
    expect(res).toMatchObject({ code: 2, out: "", err: "inventory: internal\n" });
  });
});

describe("spec 567: an unreadable directory marks its dataset incomplete", () => {
  const cat = (): string => catalogFile([dataset("pr", [["alpha", "pr"]]), dataset("deep", [["alpha", "pr/inner/x"]]), dataset("seen", [["alpha", "pr/inner/y"]]), excluded("ex", [["alpha", "ex"]])]);
  const failOpen = (suffix: string): FsPair => ({ lstat: realFs.lstat, opendir: (p) => { if (p.endsWith(suffix)) throw err("ENOENT"); return realFs.opendir(p); } });
  it("writes the report with exit 1 and no new code", () => {
    const r = tempDir();
    build(r, { "pr/inner/y/f": "1", "ex/f": "1", "pr/other/f": "1" });
    const res = run(["--root", `alpha=${r}`, "--catalog", cat()], { fs: failOpen("/pr/inner") });
    expect(res.code).toBe(1);
    const doc = json(res.out);
    const byId = (id: string) => doc.roots[0].datasets.find((d: any) => d.id === id);
    expect(doc.roots[0].unreadable_entries).toBe(1);
    expect(byId("pr").reasons).toContain("entry-unreadable");
    expect(byId("pr").complete).toBe(false);
    for (const id of ["deep", "seen"]) { expect(byId(id).reasons).toContain("entry-unreadable"); expect(byId(id).complete).toBe(false); }
    expect(byId("deep").state).toBe("unknown");
    expect(byId("ex").complete).toBe(true);
    expect(doc.gaps.filter((g: any) => g.code === "entry-unreadable").map((g: any) => g.dataset).sort()).toEqual(["deep", "pr", "seen"]);
    for (const g of doc.gaps) expect(GAP_CODES).toContain(g.code);
  });
  it("keeps the state of a dataset strictly below with an entry", () => {
    const r = tempDir();
    build(r, { "pr/inner/y/f": "1" });
    const c = catalogFile([dataset("pr", [["alpha", "pr"]]), dataset("seen", [["alpha", "pr/inner/y"]])]);
    const partial = { readSync: (() => { let i = 0; return () => { if (i++ === 0) return { name: "inner" }; throw err("EIO"); }; })(), closeSync: () => {} };
    const res = run(["--root", `alpha=${r}`, "--catalog", c], { fs: { lstat: realFs.lstat, opendir: (p) => (p.endsWith("/pr") ? partial : realFs.opendir(p)) } });
    expect(res.code).toBe(1);
    const seen = json(res.out).roots[0].datasets.find((d: any) => d.id === "seen");
    expect(seen.state).toBe("local-copy-only");
    expect(seen.complete).toBe(false);
    expect(seen.reasons).toContain("entry-unreadable");
  });
  it("gives a dataset below with an entry its normal state", () => {
    const r = tempDir();
    build(r, { "pr/f": "1" });
    const c = catalogFile([dataset("pr", [["alpha", "pr"]]), dataset("deep", [["alpha", "pr/inner/y"]])]);
    const root = (p: string) => p;
    const res = run(["--root", `alpha=${r}`, "--catalog", c], { fs: { lstat: realFs.lstat, opendir: (p) => { if (root(p).endsWith("/pr")) return { readSync: (() => { let i = 0; return () => (i++ === 0 ? { name: "f" } : (() => { throw err("EIO"); })()); })(), closeSync: () => {} }; return realFs.opendir(p); } } });
    const doc = json(res.out);
    expect(res.code).toBe(1);
    expect(doc.roots[0].datasets.find((d: any) => d.id === "pr").state).toBe("local-copy-only");
    expect(doc.roots[0].datasets.find((d: any) => d.id === "deep").state).toBe("unknown");
  });
  it("records an unclassified directory as a gap with no dataset", () => {
    const r = tempDir();
    build(r, { "ex/f": "1", "stray/f": "1" });
    const res = run(["--root", `alpha=${r}`, "--catalog", cat()], { fs: failOpen("/stray") });
    expect(res.code).toBe(1);
    expect(json(res.out).gaps).toContainEqual({ code: "entry-unreadable", root: 0, dataset: null });
  });
  it("leaks no canary from names or messages", () => {
    const r = tempDir();
    build(r, { "pr/CANARY-dir/f": "1" });
    const res = run(["--root", `alpha=${r}`, "--catalog", cat()], { fs: failOpen("CANARY-dir") });
    expect(res.out + res.err).not.toContain("CANARY");
    const res2 = run(["--root", `alpha=${r}`, "--catalog", cat()], { fs: { lstat: realFs.lstat, opendir: (p) => { const d = realFs.opendir(p); return { readSync: () => { throw err("EIO"); }, closeSync: () => { d.closeSync(); throw err("EIO"); } }; } } });
    expect(res2.out + res2.err).not.toContain("CANARY");
  });
});

describe("spec 582 AC-1 and AC-5: structural ancestors in inventory", () => {
  it("reports classified-only ancestors as healthy and a later sibling as exactly one gap", () => {
    const root = join(tempDir(), "CANARY-root");
    const ancestor = "CANARY-structural";
    build(root, { [`${ancestor}/reminders.json`]: "123" });
    const cf = catalogFile([excluded("work", [["alpha", `${ancestor}/reminders.json`]])]);
    const argv = ["--root", `alpha=${root}`, "--catalog", cf];
    const clean = run(argv);
    expect(clean.code).toBe(0);
    const doc = json(clean.out);
    expect(doc).toMatchObject({ healthy: true, gaps: [] });
    expect(doc.roots[0]).toMatchObject({ status: "scanned", entries: 2,
      unclassified: { entries: 0, top_level_entries: 0, files: 0, bytes: 0, allocated_bytes: 0 } });
    expect(doc.roots[0].datasets).toEqual([expect.objectContaining({ id: "work", state: "excluded", complete: true, files: 1, directories: 0, bytes: 3 })]);
    build(root, { [`${ancestor}/later.json`]: "22" });
    const mixed = run(argv);
    expect(mixed.code).toBe(1);
    const stray = json(mixed.out);
    expect(stray).toMatchObject({ healthy: false, gaps: [{ code: "unclassified-entries", root: 0, dataset: null }] });
    expect(stray.roots[0]).toMatchObject({ entries: 3, unclassified: { entries: 1, top_level_entries: 0, files: 1, bytes: 2 } });
    expect(stray.roots[0].datasets).toEqual(doc.roots[0].datasets);
    for (const result of [clean, mixed]) {
      expect(result.err).toBe("");
      expect(result.out + result.err).not.toContain("CANARY");
      expect(result.out + result.err).not.toContain(root);
    }
  });
  it("keeps an unseen dataset not-present beneath an empty ancestor, without presence or timestamps", () => {
    const root = tempDir();
    build(root, { "hardware/deeper": null });
    const res = run(["--root", `alpha=${root}`, "--catalog", catalogFile([dataset("work", [["alpha", "hardware/deeper/reminders.json"]])])]);
    expect(res.code).toBe(0);
    const doc = json(res.out);
    expect(doc).toMatchObject({ healthy: true, gaps: [] });
    expect(doc.roots[0]).toMatchObject({ status: "scanned", entries: 2, unclassified: { entries: 0, top_level_entries: 0, files: 0, bytes: 0, allocated_bytes: 0 } });
    expect(doc.roots[0].datasets[0]).toMatchObject({ id: "work", state: "not-present", complete: true,
      files: 0, directories: 0, links: 0, other: 0, bytes: 0, allocated_bytes: 0, newest_mtime: null, oldest_mtime: null });
  });
  it("classifies both repository hardware file rules without enrolling the parent", () => {
    const root = tempDir();
    build(root, { "hardware/reminders.json": "{}", "hardware/console-evidence.json": "{}" });
    const res = run(["--root", `scheduler-state=${root}`]);
    expect(res.code).toBe(1);
    const doc = json(res.out);
    expect(doc.healthy).toBe(false);
    expect(doc.roots[0]).toMatchObject({ entries: 3, status: "scanned", unclassified: { entries: 0, top_level_entries: 0, files: 0, bytes: 0, allocated_bytes: 0 } });
    const byId = (id: string) => doc.roots[0].datasets.find((d: any) => d.id === id);
    expect(byId("scheduler-work-state")).toMatchObject({ files: 1, directories: 0, bytes: 2, state: "local-copy-only" });
    expect(byId("scheduler-hardware-console-evidence")).toMatchObject({ files: 1, directories: 0, bytes: 2, state: "excluded" });
    expect(doc.gaps).not.toContainEqual({ code: "unclassified-entries", root: 0, dataset: null });
    expect(doc.gaps).toContainEqual({ code: "local-copy-only", root: 0, dataset: "scheduler-work-state" });
    expect(doc.gaps.some((g: any) => g.root === null)).toBe(true);
    expect(res.err).toBe("");
  });
});

describe("spec 582 AC-4: interrupted structural ancestors in reports", () => {
  for (const mode of ["entries", "depth", "mount", "denied", "open", "read", "close"] as const) {
    it(`keeps ${mode} gaps and descendant completeness without an unclassified directory`, () => {
      const root = tempDir();
      build(root, { "hardware/reminders.json": "1", "hardware/console.json": "22" });
      const cf = catalogFile([dataset("unseen", [["alpha", "hardware/reminders.json"]]), dataset("seen", [["alpha", "hardware/console.json"]])]);
      const partial = mode === "read" || mode === "close";
      const unreadable = partial || mode === "open";
      const touched: string[] = [];
      const fs: FsPair = {
        lstat: (p) => {
          touched.push(p.slice(root.length));
          const st = realFs.lstat(p);
          return mode === "mount" && p.endsWith("/hardware") ? Object.assign(st, { dev: st.dev + 1 }) : st;
        },
        opendir: (p) => {
          if (!p.endsWith("/hardware")) return realFs.opendir(p);
          if (mode === "denied") throw err("EPERM");
          if (mode === "open") throw err("ENOENT");
          if (partial) {
            let i = 0;
            return {
              readSync: () => { if (i++ === 0) return { name: "console.json" }; if (mode === "read") throw err("EIO"); return null; },
              closeSync: () => { if (mode === "close") throw err("EIO"); },
            };
          }
          return realFs.opendir(p);
        },
      };
      const argv = ["--root", `alpha=${root}`, "--catalog", cf];
      if (mode === "entries") argv.push("--max-entries", "1");
      if (mode === "depth") argv.push("--max-depth", "1");
      const res = run(argv, { fs });
      const doc = json(res.out);
      expect(res.code).toBe(1);
      expect(doc.healthy).toBe(false);
      expect(doc.roots[0]).toMatchObject({ status: mode === "entries" ? "truncated" : "scanned", entries: partial ? 2 : 1,
        unclassified: { entries: 0, top_level_entries: 0, files: 0, bytes: 0, allocated_bytes: 0 },
        unreadable_entries: unreadable ? 1 : 0, denied_directories: mode === "denied" ? 1 : 0, mount_boundaries: mode === "mount" ? 1 : 0 });
      const byId = (id: string) => doc.roots[0].datasets.find((d: any) => d.id === id);
      expect(byId("unseen")).toMatchObject({ state: mode === "denied" ? "denied" : "unknown", complete: false, directories: 0, files: 0, newest_mtime: null, oldest_mtime: null });
      expect(byId("seen")).toMatchObject({ state: partial ? "local-copy-only" : mode === "denied" ? "denied" : "unknown", complete: false, directories: 0, files: partial ? 1 : 0 });
      const gap = mode === "entries" ? "entry-limit" : mode === "depth" ? "depth-limit" : mode === "mount" ? "mount-not-crossed" : mode === "denied" ? "directory-denied" : "entry-unreadable";
      const expected: Gap[] = [{ code: gap, root: 0, dataset: null }];
      if (unreadable) for (const id of ["seen", "unseen"]) {
        expected.push({ code: gap, root: 0, dataset: id });
        expect(byId(id).reasons).toEqual(["entry-unreadable"]);
      }
      if (partial) expected.push({ code: "local-copy-only", root: 0, dataset: "seen" });
      expect(doc.gaps).toHaveLength(expected.length);
      expect(doc.gaps).toEqual(expect.arrayContaining(expected));
      expect(touched).toEqual(partial ? ["", "/hardware", "/hardware/console.json"] : ["", "/hardware"]);
      expect(res.err).toBe("");
      expect(res.out + res.err).not.toContain("CANARY");
    });
  }
});

describe("spec 431 AC-11: the report", () => {
  it("has the keys in order, and repeats byte for byte", () => {
    const r = tempDir();
    build(r, { "ex/f": "1", "stray": "22" });
    const argv = ["--root", `alpha=${r}`, "--catalog", healthyCatalog(), "--host-label", "lap-1"];
    const a = run(argv);
    const b = run(argv);
    expect(a.out).toBe(b.out);
    expect(a.out.endsWith("}\n")).toBe(true);
    const d = json(a.out);
    expect(Object.keys(d)).toEqual(["format", "version", "catalog_version", "observed_at", "host_label", "limits", "roots", "not_scanned", "gaps", "healthy"]);
    expect(d).toMatchObject({ format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: "2026-12-24T12:00:00Z", host_label: "lap-1", limits: { max_depth: 12, max_entries: 200000 } });
    expect(Object.keys(d.roots[0])).toEqual(["index", "kind", "status", "entries", "links", "mount_boundaries", "denied_directories", "unreadable_entries", "datasets", "unclassified"]);
    expect(Object.keys(d.roots[0].datasets[0])).toEqual(["id", "state", "complete", "privacy", "treatment", "files", "directories", "links", "other", "bytes", "allocated_bytes", "newest_mtime", "oldest_mtime", "unique_work", "reasons"]);
    expect(d.roots[0].datasets.map((x: any) => x.id)).toEqual(["ex", "pr"]);
    expect(d.roots[0].unclassified).toMatchObject({ entries: 1, top_level_entries: 1, files: 1, bytes: 2 });
    expect(d.gaps).toEqual([{ code: "unclassified-entries", root: 0, dataset: null }]);
    expect(a.code).toBe(1);
    expect(a.out).not.toContain(r);
  });
  it("defaults the host label", () => {
    expect(json(run(["--root", `alpha=${tempDir()}`, "--catalog", healthyCatalog()]).out).host_label).toBe("unlabelled");
  });
});

describe("spec 431 AC-12: coverage states", () => {
  const mk = (): string => catalogFile([
    excluded("ex", [["alpha", "ex"]]), excluded("rb", [["alpha", "rb"]], { exclusion: "rebuildable", source_of_truth: "derived" }),
    dataset("pr", [["alpha", "pr"]]), dataset("absent", [["alpha", "absent"]]),
    dataset("other", [["beta", "x"]]), dataset("other2", [["gamma", "x"]]), dataset("other3", [["delta", "x"]]),
  ], ["alpha", "beta", "gamma", "delta"]);
  it("reports the six states the command can, and never the other two", () => {
    const cf = mk();
    const base = tempDir();
    build(base, { "a/ex/f": "1", "a/rb/f": "1", "a/pr/f": "1", "c": "file", "d": { link: "a" }, "e/f": "1" });
    const deniedRoot: FsPair = { lstat: (p) => { if (p.endsWith("/denied")) throw err("EACCES"); return realFs.lstat(p); }, opendir: realFs.opendir };
    const r = run(["--root", `alpha=${base}/a`, "--root", `beta=${base}/missing`, "--root", `gamma=${base}/c`, "--root", `delta=${base}/d`, "--catalog", cf]);
    const d = json(r.out);
    const states = (i: number) => Object.fromEntries(d.roots[i].datasets.map((x: any) => [x.id, x.state]));
    expect(states(0)).toEqual({ ex: "excluded", rb: "rebuildable", pr: "local-copy-only", absent: "not-present" });
    expect(states(1)).toEqual({ other: "not-present" });
    expect(states(2)).toEqual({ other2: "unknown" });
    expect(states(3)).toEqual({ other3: "unknown" });
    const r2 = run(["--root", `alpha=${base}/denied`, "--catalog", cf], { fs: deniedRoot });
    expect(json(r2.out).roots[0].datasets.every((x: any) => x.state === "denied")).toBe(true);
    for (const x of [r.out, r2.out]) { expect(x).not.toContain("remotely-protected"); expect(x).not.toContain("restore-verified"); }
  });
  it("reports unknown for a dataset below a directory not entered for depth, and for a truncated root", () => {
    const base = tempDir();
    build(base, { "a/deep/er/ex/f": "1", "a/x": "1", "a/y": "1", "a/z": "1" });
    const c = catalogFile([excluded("ex", [["alpha", "deep/er/ex"]])]);
    const dl = json(run(["--root", `alpha=${base}/a`, "--catalog", c, "--max-depth", "2"]).out);
    expect(dl.roots[0].datasets[0]).toMatchObject({ state: "unknown", complete: false });
    const tr = json(run(["--root", `alpha=${base}/a`, "--catalog", c, "--max-entries", "2"]).out);
    expect(tr.roots[0]).toMatchObject({ status: "truncated" });
    expect(tr.roots[0].datasets[0]).toMatchObject({ state: "unknown", complete: false });
    expect(tr.gaps.some((g: any) => g.code === "entry-limit")).toBe(true);
  });
  it("lists the datasets no named root could show, by state", () => {
    const r = json(run(["--root", `alpha=${tempDir()}`, "--catalog", catalogFile([
      dataset("pr", [["alpha", "pr"]]), dataset("elsewhere", [["beta", "x"]]), excluded("elsewhere-ex", [["beta", "y"]]),
      dataset("nowhere", [], { owner: "maintainer", producers: [] }), excluded("nowhere-ex", [], { exclusion: "rebuildable", source_of_truth: "git" }),
    ])]).out);
    expect(r.not_scanned).toEqual([
      { id: "elsewhere", state: "unknown", reason: "root-not-named" },
      { id: "elsewhere-ex", state: "excluded", reason: "root-not-named" },
      { id: "nowhere", state: "unknown", reason: "no-local-root" },
      { id: "nowhere-ex", state: "rebuildable", reason: "no-local-root" },
    ]);
    expect(r.gaps).toEqual([{ code: "no-local-root", root: null, dataset: "nowhere" }, { code: "root-not-named", root: null, dataset: "elsewhere" }].sort((a, b) => (a.dataset! < b.dataset! ? -1 : 1)));
  });
});

describe("spec 431 AC-13: unique work", () => {
  it("reports none, saved and possible", () => {
    const base = tempDir();
    build(base, { "n/f": "1", "s/a": "12", "s/b": "123", "p/f": "1" });
    const cf = catalogFile([
      excluded("n", [["alpha", "n"]]), dataset("s", [["alpha", "s"]], { unique_work: "saved" }),
      excluded("p", [["alpha", "p"]], { unique_work: "possible" }), excluded("q", [["alpha", "q"]], { unique_work: "possible" }),
    ]);
    const d = json(run(["--root", `alpha=${base}`, "--catalog", cf]).out);
    const by = Object.fromEntries(d.roots[0].datasets.map((x: any) => [x.id, x.unique_work]));
    expect(by).toEqual({ n: { kind: "none" }, s: { kind: "saved", files: 2, bytes: 5 }, p: { kind: "possible", measured: false }, q: { kind: "possible", measured: false } });
    expect(d.gaps.filter((g: any) => g.code === "unique-work-unmeasured")).toEqual([{ code: "unique-work-unmeasured", root: 0, dataset: "p" }]);
  });
});

describe("spec 431 AC-14: gaps and the exit status", () => {
  it("exits 0 with a healthy report, 1 with gaps", () => {
    const r = tempDir();
    build(r, { "ex/f": "1" });
    const h = run(["--root", `alpha=${r}`, "--catalog", healthyCatalog()]);
    expect(h.code).toBe(0);
    expect(json(h.out)).toMatchObject({ gaps: [], healthy: true });
    build(r, { "pr/f": "1" });
    const g = run(["--root", `alpha=${r}`, "--catalog", healthyCatalog()]);
    expect(g.code).toBe(1);
    expect(json(g.out).gaps).toEqual([{ code: "local-copy-only", root: 0, dataset: "pr" }]);
  });
  it("on the catalog on main, no run is healthy", () => {
    const res = run(["--root", `scheduler-state=${tempDir()}`]);
    expect(res.code).toBe(1);
    expect(json(res.out).healthy).toBe(false);
  });
  it("holds every gap code and no other", () => {
    const base = tempDir();
    build(base, {
      "CANARY-a/prot/sub/f": "1", "CANARY-a/uniq/f": "1", "CANARY-a/lnk": { link: "CANARY-uniq" }, "CANARY-a/dn/f": "1", "CANARY-a/mt/f": "1", "CANARY-a/ur": "1", "CANARY-a/stray": "1",
      "CANARY-c": "CANARY-file", "CANARY-d": { link: "CANARY-a" }, "CANARY-eps/f": "1", "CANARY-z/1": "1", "CANARY-z/2": "1", "CANARY-z/3": "1", "CANARY-z/4": "1", "CANARY-z/5": "1", "CANARY-z/6": "1", "CANARY-z/7": "1", "CANARY-z/8": "1", "CANARY-z/9": "1", "CANARY-z/10": "1", "CANARY-z/11": "1", "CANARY-z/12": "1", "CANARY-z/13": "1",
    });
    const cf = catalogFile([
      dataset("prot", [["alpha", "prot"]]), excluded("uniq", [["alpha", "uniq"]], { unique_work: "possible" }), excluded("lnk", [["alpha", "lnk"]]),
      excluded("dn", [["alpha", "dn"]]), excluded("mt", [["alpha", "mt"]]), excluded("ur", [["alpha", "ur"]]),
      excluded("on-b", [["beta", "x"]]), excluded("on-c", [["gamma", "x"]]), excluded("on-d", [["delta", "x"]]), excluded("on-e", [["eps", "x"]]), excluded("on-z", [["zeta", "x"]]),
      dataset("unnamed", [["omega", "x"]]), dataset("nowhere", [], { owner: "maintainer", producers: [], snapshot: "undecided" }),
    ], ["alpha", "beta", "gamma", "delta", "eps", "zeta", "omega"]);
    const fs: FsPair = {
      lstat: (p) => {
        if (p.endsWith("/CANARY-a/ur")) throw err("EIO");
        if (p.endsWith("/CANARY-eps")) throw err("EACCES");
        const s = realFs.lstat(p);
        return p.endsWith("/CANARY-a/mt") ? ({ ...s, dev: s.dev + 1, isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false } as StatLike) : s;
      },
      opendir: (p) => { if (p.endsWith("/CANARY-a/dn")) throw err("EACCES"); return realFs.opendir(p); },
    };
    const res = run(["--root", `alpha=${base}/CANARY-a`, "--root", `beta=${base}/CANARY-nope`, "--root", `gamma=${base}/CANARY-c`, "--root", `delta=${base}/CANARY-d`, "--root", `eps=${base}/CANARY-eps`, "--root", `zeta=${base}/CANARY-z`,
      "--catalog", cf, "--max-depth", "2", "--max-entries", "12"], { fs });
    expect(res.code).toBe(1);
    const d = json(res.out);
    expect([...new Set(d.gaps.map((g: any) => g.code))].sort()).toEqual([...GAP_CODES].sort());
    expect(d.healthy).toBe(false);
    expect(res.out + res.err).not.toContain("CANARY");
    expect(d.roots.map((x: any) => x.status)).toEqual(["scanned", "missing", "not-a-directory", "link", "denied", "truncated"]);
    expect(d.gaps).toContainEqual({ code: "directory-denied", root: 0, dataset: "dn" });
    expect(d.gaps).toContainEqual({ code: "policy-undecided", root: null, dataset: "nowhere" });
  });
});

describe("spec 431 AC-16: unusable roots", () => {
  it("reports each beside a readable root, which is scanned in full", () => {
    const base = tempDir();
    build(base, { "ok/ex/f": "1", "ok/ex/g": "22", "file": "x", "dir/f": "1", "lnk": { link: "dir" }, "closed/f": "1" });
    const closed = !isRoot();
    if (closed) chmodSync(join(base, "closed"), 0);
    const cf = catalogFile([excluded("ex", [["alpha", "ex"], ["beta", "ex"], ["gamma", "ex"], ["delta", "ex"], ["eps", "ex"]])], ["alpha", "beta", "gamma", "delta", "eps"]);
    const argv = ["--root", `alpha=${base}/ok`, "--root", `beta=${base}/missing`, "--root", `gamma=${base}/file`, "--root", `delta=${base}/lnk`];
    if (closed) argv.push("--root", `eps=${base}/closed`);
    const res = run([...argv, "--catalog", cf]);
    if (closed) chmodSync(join(base, "closed"), 0o755);
    expect(res.code).toBe(1);
    const d = json(res.out);
    expect(d.roots[0]).toMatchObject({ status: "scanned" });
    expect(d.roots[0].datasets[0]).toMatchObject({ state: "excluded", files: 2, bytes: 3, complete: true });
    expect(d.roots.slice(1, 4).map((r: any) => [r.status, r.datasets[0].state])).toEqual([["missing", "not-present"], ["not-a-directory", "unknown"], ["link", "unknown"]]);
    expect(d.gaps.map((g: any) => g.code)).toEqual(expect.arrayContaining(["root-missing", "root-not-a-directory", "root-link"]));
    if (closed) expect(d.roots[4]).toMatchObject({ status: "denied" });
  });
});

describe("spec 431 AC-15: nothing private leaves", () => {
  const C = "CANARY-9f3a";
  const canaryTree = (): { base: string; root: string } => {
    const base = tempDir();
    const root = join(base, `${C}-root`);
    build(root, {
      [`ex/${C}-file`]: C, [`ex/${C}-dir/${C}-inner`]: C, [`ex/${C}-link`]: { link: `${C}-target` },
      [`${C}-stray`]: C, [`${C}-stray-dir/${C}`]: C, [`keys/${C}-k`]: C, [`keys/${C}-d/${C}`]: C,
      [`trees/${C}-one/${C}-deep/f`]: C, [`ex/${C}-closed/f`]: C, [`ex/${C}-bad`]: C,
    });
    return { base, root };
  };
  const bad: FsPair = {
    lstat: (p) => { if (p.endsWith(`${C}-bad`)) throw err("EIO", { message: C }); return realFs.lstat(p); },
    opendir: (p) => { if (p.endsWith(`${C}-closed`)) throw err("EACCES", { message: `${C} denied` }); return realFs.opendir(p); },
  };
  const cf = (): string => catalogFile([
    excluded("ex", [["alpha", "ex"]]), dataset("pr", [["alpha", "pr"]]),
    dataset("sec", [["alpha", "keys"]], { privacy: "secret", treatment: "exclude", exclusion: "secret-reissue", reason: "Reissued.", snapshot: undefined, frequency: undefined, retention: undefined, priority: undefined, validation: undefined, restore: undefined }),
    excluded("tl", [["alpha", "trees"]], { measure: "top-level" }),
  ]);
  it("prints no canary in a run with gaps, through main", () => {
    const { root } = canaryTree();
    const r = run(["--root", `alpha=${root}`, "--catalog", cf()], { fs: bad });
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain("CANARY");
    const d = json(r.out);
    expect(d.roots[0].unclassified.entries).toBeGreaterThan(0);
  });
  it("reports secret datasets by presence alone and top-level datasets without bytes", () => {
    const { root } = canaryTree();
    const d = json(run(["--root", `alpha=${root}`, "--catalog", cf()], { fs: bad }).out);
    const by = (id: string) => d.roots[0].datasets.find((x: any) => x.id === id);
    for (const k of ["files", "directories", "links", "other", "bytes", "allocated_bytes", "newest_mtime", "oldest_mtime"]) expect(by("sec")[k], k).toBeNull();
    expect(by("tl").bytes).toBeNull();
    expect(by("tl").allocated_bytes).toBeNull();
    expect(typeof by("tl").files).toBe("number");
    expect(typeof by("tl").directories).toBe("number");
    expect(typeof by("ex").bytes).toBe("number");
  });
  it("prints no canary in a healthy run", () => {
    const base = tempDir();
    const root = join(base, `${C}-root`);
    build(root, { [`ex/${C}-file`]: C, [`ex/${C}-link`]: { link: `${C}-target` } });
    const r = run(["--root", `alpha=${root}`, "--catalog", healthyCatalog()]);
    expect(r.code).toBe(0);
    expect(r.out + r.err).not.toContain("CANARY");
  });
  it("prints no canary in any refusal", () => {
    const { root } = canaryTree();
    const cases: string[][] = [
      ["--root", `alpha=${C}/relative`], ["--root", `${C}=${root}`], ["--root", C], ["--root", `alpha=${root}`, `--${C}`, C],
      ["--root", `alpha=${root}`, "--max-depth", C], ["--root", `alpha=${root}`, "--max-entries", C], ["--root", `alpha=${root}`, "--host-label", C],
      ["--root", `alpha=${root}`, "--catalog", `/${C}/missing.yaml`], ["--root", `alpha=${root}`, "--root", `beta=${root}/${C}`],
      ["--root", `alpha=/${C}/outside`], [`--${C}`],
    ];
    for (const argv of cases) { const r = run([...argv, ...(argv.includes("--catalog") ? [] : ["--catalog", cf()])]); expect(r.code, argv.join(" ")).toBe(2); expect(r.out + r.err).not.toContain("CANARY"); }
    const badCat = join(tempDir(), "c.yaml");
    writeFileSync(badCat, `version: 1\nroot_kinds:\n  ${C}: {describes: x}\ndatasets:\n  - id: ${C}\n    ${C}: ${C}\n`);
    const r = run(["--root", `alpha=${root}`, "--catalog", badCat]);
    expect(r).toMatchObject({ code: 2, out: "" });
    expect(r.err).not.toContain("CANARY");
  });
  it("prints no canary as a child process, for a run and for refusals", () => {
    const { root } = canaryTree();
    const script = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "inventory.ts");
    const catalog = cf();
    const go = (argv: string[]) => spawnSync(process.execPath, [script, ...argv], { encoding: "utf8", env: { ...process.env } });
    const ok = go(["--root", `alpha=${root}`, "--catalog", catalog]);
    expect(ok.status).toBe(1);
    expect(ok.stdout + ok.stderr).not.toContain("CANARY");
    expect(json(ok.stdout).format).toBe("panelator-recovery-inventory");
    for (const argv of [["--root", `alpha=${C}`, "--catalog", catalog], ["--root", `${C}=${root}`, "--catalog", catalog], ["--root", `alpha=${root}`, `--${C}`, "x", "--catalog", catalog], []]) {
      const r = go(argv);
      expect(r.status).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stdout + r.stderr).not.toContain("CANARY");
    }
  });
});
