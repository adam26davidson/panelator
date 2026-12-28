import { chmodSync, linkSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { scanRoot, realFs, type DirLike, type FsPair, type Limits, type StatLike } from "../src/scan.ts";
import { build, cleanTemp, dataset, excluded, fixtureCatalog, isRoot, loaded, mainCatalog, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const L: Limits = { max_depth: 12, max_entries: 200000 };
const cat = loaded(fixtureCatalog([
  dataset("data", [["alpha", "data"]]),
  dataset("sub", [["alpha", "data/sub"]]),
  dataset("whole", [["beta", "."]]),
  dataset("secret", [["alpha", "keys"]], { privacy: "secret", treatment: "exclude", exclusion: "secret-reissue", snapshot: undefined, frequency: undefined, retention: undefined, priority: undefined, validation: undefined, restore: undefined, reason: "Reissued." }),
  excluded("tops", [["alpha", "trees"]], { measure: "top-level" }),
  dataset("deep", [["alpha", "deep/er/est"]]),
]));
const alpha = (root: string, fs: FsPair = realFs, limits: Limits = L, c = cat) => scanRoot(c, "alpha", root, limits, fs);

describe("spec 431 AC-8: metadata only", () => {
  it("makes no call but lstat and opendir/read/close", () => {
    const root = tempDir();
    build(root, { "data/a": "xx", "data/sub/b": "yyy", "keys/k": "s", "x/y/z": "q", "l": { link: "data/a" } });
    const calls = new Set<string>();
    const rec: FsPair = {
      lstat: (p) => { calls.add("lstat"); return realFs.lstat(p); },
      opendir: (p) => {
        calls.add("opendir");
        const d = realFs.opendir(p);
        return { readSync: () => { calls.add("read"); return d.readSync(); }, closeSync: () => { calls.add("close"); d.closeSync(); } };
      },
    };
    alpha(root, rec);
    expect([...calls].sort()).toEqual(["close", "lstat", "opendir", "read"]);
  });
  it("counts files of mode 000 in readable directories, with their sizes, and no denied", () => {
    const root = tempDir();
    build(root, { "data/a": "xx", "data/b": "yyy" });
    chmodSync(join(root, "data/a"), 0);
    chmodSync(join(root, "data/b"), 0);
    const r = alpha(root);
    expect(r.status).toBe("scanned");
    expect(r.datasets.get("data")).toMatchObject({ files: 2, bytes: 5 });
    expect(r.notEntered).toEqual([]);
  });
  it("imports only lstatSync and opendirSync in scan.ts, readFileSync only in catalog.ts, custody.ts (spec 447 AC-4), headroom.ts, plan.ts and s3-plan.ts (spec 456 AC-17), and nothing else risky", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
    const banned = /["']node:(fs\/promises|child_process|net|tls|dgram|http|https|http2|worker_threads)["']/;
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), "utf8");
      const fsImports = [...text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']node:fs["']/g)].flatMap((m) => m[1]!.split(",").map((s) => s.trim()).filter(Boolean));
      expect(/from\s+["']node:fs["']/.test(text) && fsImports.length === 0, `${f} imports node:fs as a whole`).toBe(false);
      expect(/import\s+\*?\s*as?\s*\w*\s*from\s+["']node:fs["']/.test(text), f).toBe(false);
      if (f === "scan.ts") expect(fsImports.sort()).toEqual(["lstatSync", "opendirSync"]);
      else if (f === "capture-fs.ts") {
        expect(fsImports.sort()).toEqual(["closeSync", "constants", "fstatSync", "lstatSync", "mkdirSync", "openSync", "readFileSync", "readSync", "readdirSync", "renameSync", "rmdirSync", "unlinkSync", "writeSync"]);
        for (const n of ["statSync", "realpathSync", "readlinkSync", "symlinkSync", "linkSync", "copyFileSync", "cpSync", "chownSync", "truncateSync", "watch", "watchFile"]) expect(fsImports, n).not.toContain(n);
        expect((text.match(/from\s+["']node:fs["']/g) ?? []).length).toBe(1);
      }
      else if (f === "catalog.ts" || f === "custody.ts" || f === "headroom.ts" || f === "plan.ts" || f === "s3-plan.ts") expect(fsImports).toEqual(["readFileSync"]);
      else expect(fsImports, f).toEqual([]);
      expect(banned.test(text), f).toBe(false);
      expect(text.includes("fetch("), f).toBe(false);
      expect(/require\(/.test(text), f).toBe(false);
    }
  });
});

describe("spec 431 AC-9: traversal", () => {
  it("counts files with size and allocated bytes, links unfollowed, others, directories", () => {
    const root = tempDir();
    build(root, { "data/a": "xx", "data/d/e": "yyy", "data/l": { link: "a" } });
    const r = alpha(root);
    const t = r.datasets.get("data")!;
    expect(t).toMatchObject({ files: 2, directories: 2, links: 1, bytes: 5 });
    expect(t.allocated).toBeGreaterThanOrEqual(5);
    expect(r.links).toBe(1);
  });
  it("counts a hard-linked file once per root", () => {
    const root = tempDir();
    build(root, { "data/a": "xxxx" });
    linkSync(join(root, "data/a"), join(root, "data/b"));
    expect(alpha(root).datasets.get("data")).toMatchObject({ files: 1, bytes: 4 });
  });
  it("never follows a link to a directory outside the root, or a loop", () => {
    const root = tempDir();
    const outside = tempDir();
    build(outside, { "CANARY-file": "z" });
    build(root, { "data/out": { link: outside }, "data/loop": { link: "." }, "data/self": { link: "self" } });
    const seen: string[] = [];
    const rec: FsPair = { lstat: (p) => { seen.push(p); return realFs.lstat(p); }, opendir: (p) => { seen.push(p); return realFs.opendir(p); } };
    const r = alpha(root, rec);
    expect(r.datasets.get("data")).toMatchObject({ links: 3, files: 0, directories: 1 });
    expect(seen.some((p) => p.includes("CANARY"))).toBe(false);
  });
  it("walks depth first in byte order", () => {
    const root = tempDir();
    build(root, { "b/x": "1", "a/y": "1", "a/z/w": "1", "B": "1" });
    const seen: string[] = [];
    const rec: FsPair = { lstat: (p) => { seen.push(p.slice(root.length)); return realFs.lstat(p); }, opendir: realFs.opendir };
    alpha(root, rec);
    expect(seen.slice(1)).toEqual(["/B", "/a", "/a/y", "/a/z", "/a/z/w", "/b", "/b/x"].slice(0, seen.length - 1));
  });
  it("does not cross a directory with another device number", () => {
    const root = tempDir();
    build(root, { "data/m/f": "1", "data/n/f": "1" });
    const rec: FsPair = {
      lstat: (p) => { const s = realFs.lstat(p); return p.endsWith("/data/m") ? ({ ...s, dev: s.dev + 1, isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false } as StatLike) : s; },
      opendir: realFs.opendir,
    };
    const r = alpha(root, rec);
    expect(r.mountBoundaries).toBe(1);
    expect(r.datasets.get("data")).toMatchObject({ files: 1, directories: 3 });
    expect(r.datasets.get("data")!.reasons.has("mount-not-crossed")).toBe(true);
  });
  it("stops at max_depth: one less enters, equal does not", () => {
    const root = tempDir();
    build(root, { "a/b/c/f": "1" });
    expect(alpha(root, realFs, { max_depth: 4, max_entries: 100 }).unclassified.files).toBe(1);
    const r = alpha(root, realFs, { max_depth: 3, max_entries: 100 });
    expect(r.unclassified.files).toBe(0);
    expect(r.notEntered.map((n) => n.code)).toEqual(["depth-limit"]);
    expect(r.status).toBe("scanned");
  });
  it("stops at max_entries: one less scans, equal truncates", () => {
    const root = tempDir();
    build(root, { "a": "1", "b": "1", "c": "1" });
    expect(alpha(root, realFs, { max_depth: 5, max_entries: 4 })).toMatchObject({ status: "scanned", entries: 3 });
    expect(alpha(root, realFs, { max_depth: 5, max_entries: 3 })).toMatchObject({ status: "truncated", entries: 3 });
    expect(alpha(root, realFs, { max_depth: 5, max_entries: 2 })).toMatchObject({ status: "truncated", entries: 2 });
  });
  it("records an entry whose lstat fails as unreadable", () => {
    const root = tempDir();
    build(root, { "data/a": "1", "data/b": "1" });
    const rec: FsPair = { lstat: (p) => { if (p.endsWith("/data/b")) throw Object.assign(new Error("CANARY"), { code: "EIO" }); return realFs.lstat(p); }, opendir: realFs.opendir };
    const r = alpha(root, rec);
    expect(r.unreadableEntries).toBe(1);
    expect(r.datasets.get("data")).toMatchObject({ files: 1, unreadable: 1 });
  });
  it("records a directory whose opendir is refused as denied (injected)", () => {
    const root = tempDir();
    build(root, { "data/closed/f": "1", "data/open/f": "1" });
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { if (p.endsWith("/closed")) throw Object.assign(new Error("x"), { code: "EACCES" }); return realFs.opendir(p); } };
    const r = alpha(root, rec);
    expect(r.deniedDirectories).toBe(1);
    expect(r.notEntered[0]).toMatchObject({ code: "directory-denied", dataset: "data" });
    expect(r.datasets.get("data")).toMatchObject({ files: 1, directories: 3 });
  });
  it.skipIf(isRoot())("records a real directory of mode 000 as denied", () => {
    const root = tempDir();
    build(root, { "data/closed/f": "1" });
    chmodSync(join(root, "data/closed"), 0);
    const r = alpha(root);
    expect(r.deniedDirectories).toBe(1);
    chmodSync(join(root, "data/closed"), 0o755);
  });
  for (const c of ["ENOENT", "ENOTDIR", "EMFILE"]) {
    it(`records an opendir failure ${c} beneath the root as unreadable and goes on (spec 567)`, () => {
      const root = tempDir();
      build(root, { "data/d/f": "1", "data/e": "22" });
      const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { if (p.endsWith("/d")) throw Object.assign(new Error("x"), { code: c }); return realFs.opendir(p); } };
      const r = alpha(root, rec);
      expect(r.datasets.get("data")?.directories).toBe(2);
      expect(r.datasets.get("data")?.files).toBe(1);
      expect(r.datasets.get("data")?.reasons.has("entry-unreadable")).toBe(true);
      expect(r.unreadableEntries).toBe(1);
      expect(r.deniedDirectories).toBe(0);
      expect(r.entries).toBe(3);
    });
  }
  it("lets an opendir failure with no code escape", () => {
    const root = tempDir();
    build(root, { "data/d/f": "1" });
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { if (p.endsWith("/d")) throw new TypeError("x"); return realFs.opendir(p); } };
    expect(() => alpha(root, rec)).toThrow();
  });
  it("records a directory removed between its lstat and its opendir", () => {
    const root = tempDir();
    build(root, { "data/d/f": "1", "data/e": "22" });
    const rec: FsPair = { lstat: (p) => { const s = realFs.lstat(p); if (p.endsWith("/d")) rmSync(p, { recursive: true }); return s; }, opendir: realFs.opendir };
    const r = alpha(root, rec);
    expect(r.status).toBe("scanned");
    expect(r.unreadableEntries).toBe(1);
    expect(r.datasets.get("data")?.reasons.has("entry-unreadable")).toBe(true);
  });
  it("records an unclassified directory that cannot be opened with no dataset", () => {
    const root = tempDir();
    build(root, { "x/y/z": "1" });
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { if (p.endsWith("/x")) throw Object.assign(new Error("x"), { code: "ENOENT" }); return realFs.opendir(p); } };
    const r = alpha(root, rec);
    expect(r.unreadableDatasets.has(null)).toBe(true);
    expect(r.unreadableEntries).toBe(1);
  });
  const failing = (names: string[], readCode: string | undefined, closed: { n: number }, closeCode?: string): DirLike => {
    let i = 0;
    return {
      readSync: () => { if (i < names.length) return { name: names[i++]! }; throw readCode === undefined ? new TypeError("x") : Object.assign(new Error("x"), { code: readCode }); },
      closeSync: () => { closed.n++; if (closeCode) throw Object.assign(new Error("x"), { code: closeCode }); },
    };
  };
  it("keeps the names read before a failing read, below the root", () => {
    const root = tempDir();
    build(root, { "data/d/a": "1", "data/d/b": "22" });
    const closed = { n: 0 };
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => (p.endsWith("/d") ? failing(["b", "a"], "EIO", closed, "EIO") : realFs.opendir(p)) };
    const r = alpha(root, rec);
    expect(r.datasets.get("data")?.files).toBe(2);
    expect(r.unreadableEntries).toBe(1);
    expect(closed.n).toBe(1);
    expect(r.status).toBe("scanned");
  });
  it("keeps the names read before a failing read, in the root's own directory", () => {
    const root = tempDir();
    build(root, { "data/a": "1", "keys/k": "s" });
    const closed = { n: 0 };
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => (p === root ? failing(["keys", "data"], "EIO", closed) : realFs.opendir(p)) };
    const r = alpha(root, rec);
    expect(r.datasets.get("data")?.files).toBe(1);
    expect(r.datasets.get("secret")).toMatchObject({ directories: 1 });
    expect(r.entries).toBe(3);
    expect(r.unreadableEntries).toBe(1);
    expect(r.unreadableDirs).toEqual([[]]);
    expect(closed.n).toBe(1);
    expect(r.status).toBe("scanned");
  });
  it("records a failing close once, and lets an uncoded read failure escape", () => {
    const root = tempDir();
    build(root, { "data/d/a": "1" });
    const closed = { n: 0 };
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => (p.endsWith("/d") ? failing(["a"], "EIO", closed) : realFs.opendir(p)) };
    expect(alpha(root, rec).unreadableEntries).toBe(1);
    const bad: FsPair = { lstat: realFs.lstat, opendir: (p) => (p.endsWith("/d") ? failing(["a"], undefined, closed, "EIO") : realFs.opendir(p)) };
    expect(() => alpha(root, bad)).toThrow(TypeError);
  });
});

describe("spec 431 AC-10: matching, top-level and secret datasets", () => {
  it("assigns the longest rule and the rest to unclassified", () => {
    const root = tempDir();
    build(root, { "data/a": "xx", "data/sub/b": "yyy", "other/c": "q", "top": "z" });
    const r = alpha(root);
    expect(r.datasets.get("data")).toMatchObject({ files: 1, directories: 1, bytes: 2 });
    expect(r.datasets.get("sub")).toMatchObject({ files: 1, bytes: 3 });
    expect(r.unclassified).toMatchObject({ entries: 3, topLevel: 2, files: 2, bytes: 2 });
  });
  it("reports a secret dataset by presence and does not enter its directory", () => {
    const root = tempDir();
    build(root, { "keys/k1": "s", "keys/deeper/k2": "s" });
    const seen: string[] = [];
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { seen.push(p); return realFs.opendir(p); } };
    const r = alpha(root, rec);
    expect(r.datasets.get("secret")).toMatchObject({ files: 0, directories: 1 });
    expect(seen.some((p) => p.endsWith("/keys"))).toBe(false);
  });
  it("enters a top-level dataset's own directory and counts its direct entries only", () => {
    const root = tempDir();
    build(root, { "trees/one/deep/f": "1", "trees/two/f": "1", "trees/file": "1" });
    const seen: string[] = [];
    const rec: FsPair = { lstat: realFs.lstat, opendir: (p) => { seen.push(p.slice(root.length)); return realFs.opendir(p); } };
    const r = alpha(root, rec);
    expect(r.datasets.get("tops")).toMatchObject({ directories: 3, files: 1 });
    expect(seen).toContain("/trees");
    expect(seen).not.toContain("/trees/one");
    expect(r.notEntered).toEqual([]);
  });
  it("enters a directory under a top-level dataset when a rule lies beneath it", () => {
    const c = loaded(fixtureCatalog([excluded("tops", [["alpha", "trees"]], { measure: "top-level" }), dataset("inner", [["alpha", "trees/one/keep"]])]));
    const root = tempDir();
    build(root, { "trees/one/keep/f": "1", "trees/one/other/g": "1", "trees/two/h": "1" });
    const r = alpha(root, realFs, L, c);
    expect(r.datasets.get("inner")).toMatchObject({ files: 1 });
    expect(r.datasets.get("tops")).toMatchObject({ directories: 4, files: 0 });
  });
  it("records a link exactly at a rule's path as link-not-followed", () => {
    const root = tempDir();
    build(root, { "data": { link: "other" }, "other/f": "1" });
    const r = alpha(root);
    expect(r.datasets.get("data")!.linkAtRule).toBe(true);
    expect(r.datasets.get("data")!.reasons.has("link-not-followed")).toBe(true);
  });
  it("on the catalog on main: scheduler-state worktrees is entered, its entries counted, not entered further", () => {
    const root = tempDir();
    build(root, { "worktrees/wt1/src/f": "1", "worktrees/wt2/g": "1", "events/e.jsonl": "{}" });
    const r = scanRoot(mainCatalog(), "scheduler-state", root, L, realFs);
    expect(r.datasets.get("scheduler-worktrees")).toMatchObject({ directories: 3, files: 0 });
    expect(r.datasets.get("scheduler-events")).toMatchObject({ files: 1 });
  });
  it("on the catalog on main: git-checkout .git is counted in full, other directories are not entered", () => {
    const root = tempDir();
    build(root, { ".git/objects/ab/cd": "12345", ".git/HEAD": "ref", "src/deep/f.ts": "1", "README.md": "r" });
    const r = scanRoot(mainCatalog(), "git-checkout", root, L, realFs);
    expect(r.datasets.get("git-repository")).toMatchObject({ files: 2, directories: 3 });
    expect(r.datasets.get("git-working-tree")).toMatchObject({ files: 1, directories: 1 });
    expect(r.notEntered).toEqual([]);
  });
});

describe("spec 582 AC-1 to AC-3: structural rule ancestors", () => {
  const fileOnly = loaded(fixtureCatalog([dataset("work", [["alpha", "hardware/reminders.json"]])]));
  const zero = { entries: 0, topLevel: 0, files: 0, bytes: 0, allocated: 0 };

  it("counts a two-segment rule's file, not its parent, with only the file's timestamp", () => {
    const root = tempDir();
    build(root, { "hardware/reminders.json": "123" });
    const fs: FsPair = { lstat: (p) => Object.assign(realFs.lstat(p), { mtimeMs: p.endsWith(".json") ? 1000 : 9000 }), opendir: realFs.opendir };
    const r = alpha(root, fs, L, fileOnly);
    expect(r).toMatchObject({ status: "scanned", entries: 2, unclassified: zero });
    expect([...r.datasets.keys()]).toEqual(["work"]);
    expect(r.datasets.get("work")).toEqual({ files: 1, directories: 0, links: 0, other: 0, bytes: 3,
      allocated: realFs.lstat(join(root, "hardware/reminders.json")).blocks * 512,
      newest: 1000, oldest: 1000, unreadable: 0, linkAtRule: false, reasons: new Set() });
  });
  it("exempts ancestors at every depth shared by two datasets without assigning them to either", () => {
    const c = loaded(fixtureCatalog([
      dataset("one", [["alpha", "hardware/deep/one.json"]]),
      dataset("two", [["alpha", "hardware/deep/two.json"]]),
    ]));
    const root = tempDir();
    build(root, { "hardware/deep/one.json": "1", "hardware/deep/two.json": "22" });
    const r = alpha(root, realFs, L, c);
    expect(r).toMatchObject({ entries: 4, unclassified: zero });
    expect(r.datasets.get("one")).toMatchObject({ files: 1, directories: 0, bytes: 1 });
    expect(r.datasets.get("two")).toMatchObject({ files: 1, directories: 0, bytes: 2 });
  });
  it("does not manufacture a dataset tally or timestamps from an empty ancestor", () => {
    const root = tempDir();
    build(root, { hardware: null });
    const r = alpha(root, realFs, L, fileOnly);
    expect(r).toMatchObject({ status: "scanned", entries: 1, unclassified: zero });
    expect(r.datasets.size).toBe(0);
  });
  it("keeps later siblings, links and wholly unmatched subtrees unclassified with exact counts", () => {
    const root = tempDir();
    build(root, { "hardware/reminders.json": "1", "hardware/later.json": "22", "hardware/stray/sub/f": "333", "hardware/link": { link: "reminders.json" } });
    const r = alpha(root, realFs, L, fileOnly);
    const allocated = ["hardware/later.json", "hardware/stray/sub/f"].reduce((n, p) => n + realFs.lstat(join(root, p)).blocks * 512, 0);
    expect(r).toMatchObject({ entries: 7, links: 1 });
    expect(r.unclassified).toEqual({ entries: 5, topLevel: 0, files: 2, bytes: 5, allocated });
    expect(r.datasets.get("work")).toMatchObject({ files: 1, directories: 0, bytes: 1 });
  });
  it("checks path segments and only rules for the scanned kind", () => {
    const root = tempDir();
    build(root, { "hardwarex/f": "1", hardware: null });
    const c = loaded(fixtureCatalog([dataset("work", [["beta", "hardware/reminders.json"]]), dataset("other", [["alpha", "hardwarex-other/f"]])]));
    const r = alpha(root, realFs, L, c);
    expect(r.unclassified).toMatchObject({ entries: 3, topLevel: 2, files: 1, bytes: 1 });
    expect(r.datasets.size).toBe(0);
    const segment = alpha(root, realFs, L, fileOnly);
    expect(segment.unclassified).toMatchObject({ entries: 2, topLevel: 1, files: 1, bytes: 1 });
  });
  for (const kind of ["file", "link", "other", "unreadable"] as const) {
    it(`does not exempt an ancestor path observed as ${kind}`, () => {
      const root = tempDir();
      build(root, { hardware: kind === "link" ? { link: "elsewhere" } : "123" });
      const opened: string[] = [];
      const fs: FsPair = {
        lstat: (p) => {
          if (p.endsWith("/hardware") && kind === "unreadable") throw Object.assign(new Error("x"), { code: "EIO" });
          const st = realFs.lstat(p);
          return p.endsWith("/hardware") && kind === "other" ? Object.assign(st, { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false }) : st;
        },
        opendir: (p) => { opened.push(p); return realFs.opendir(p); },
      };
      const r = alpha(root, fs, L, fileOnly);
      expect(r).toMatchObject({ entries: 1, unreadableEntries: kind === "unreadable" ? 1 : 0, links: kind === "link" ? 1 : 0 });
      expect(r.unclassified).toEqual({ entries: 1, topLevel: 1, files: kind === "file" ? 1 : 0, bytes: kind === "file" ? 3 : 0,
        allocated: kind === "file" ? realFs.lstat(join(root, "hardware")).blocks * 512 : 0 });
      expect(r.unreadableDatasets).toEqual(new Set(kind === "unreadable" ? [null] : []));
      expect(r.datasets.size).toBe(0);
      expect(opened).toEqual([root]);
    });
  }
  it("applies ordinary equal, ancestor, longest and dot matches before structural exemption", () => {
    const c = loaded(fixtureCatalog([
      dataset("outer", [["alpha", "hardware"]]), dataset("inner", [["alpha", "hardware/sub"]]),
      dataset("file", [["alpha", "hardware/sub/reminders.json"]]), dataset("whole", [["alpha", "."]]),
    ]));
    const root = tempDir();
    build(root, { "hardware/other/f": "1", "hardware/sub/reminders.json": "22", "elsewhere/f": "333" });
    const r = alpha(root, realFs, L, c);
    expect(r.unclassified).toEqual(zero);
    expect(r.datasets.get("outer")).toMatchObject({ directories: 2, files: 1, bytes: 1 });
    expect(r.datasets.get("inner")).toMatchObject({ directories: 1, files: 0 });
    expect(r.datasets.get("file")).toMatchObject({ directories: 0, files: 1, bytes: 2 });
    expect(r.datasets.get("whole")).toMatchObject({ directories: 1, files: 1, bytes: 3 });
  });
  it("reaches secret and top-level rules through structural ancestors without expanding measurement", () => {
    const c = loaded(fixtureCatalog([
      excluded("secret", [["alpha", "hardware/keys"]], { privacy: "secret", exclusion: "secret-reissue" }),
      excluded("tops", [["alpha", "hardware/trees"]], { measure: "top-level" }),
    ]));
    const root = tempDir();
    build(root, { "hardware/keys/k": "secret", "hardware/trees/direct": "1", "hardware/trees/deeper/f": "22" });
    const opened: string[] = [];
    const r = alpha(root, { lstat: realFs.lstat, opendir: (p) => { opened.push(p.slice(root.length)); return realFs.opendir(p); } }, L, c);
    expect(r.unclassified).toEqual(zero);
    expect(r.datasets.get("secret")).toMatchObject({ directories: 1, files: 0 });
    expect(r.datasets.get("tops")).toMatchObject({ directories: 2, files: 1, bytes: 1 });
    expect(opened).toEqual(["", "/hardware", "/hardware/trees"]);
  });
});

describe("spec 582 AC-4: interrupted structural ancestors", () => {
  const c = loaded(fixtureCatalog([dataset("work", [["alpha", "hardware/reminders.json"]])]));
  for (const mode of ["entries", "depth", "mount", "denied", "open", "read", "close"] as const) {
    it(`preserves ${mode} accounting and traversal bounds at the exempt directory`, () => {
      const root = tempDir();
      build(root, { "hardware/reminders.json": "123" });
      const stats: string[] = [];
      const opened: string[] = [];
      let closed = 0;
      const fail = (code: string) => Object.assign(new Error("CANARY-error"), { code });
      const fs: FsPair = {
        lstat: (p) => {
          stats.push(p.slice(root.length));
          const st = realFs.lstat(p);
          return mode === "mount" && p.endsWith("/hardware") ? Object.assign(st, { dev: st.dev + 1 }) : st;
        },
        opendir: (p) => {
          opened.push(p.slice(root.length));
          if (!p.endsWith("/hardware")) return realFs.opendir(p);
          if (mode === "denied") throw fail("EACCES");
          if (mode === "open") throw fail("EMFILE");
          if (mode === "read" || mode === "close") {
            let i = 0;
            return {
              readSync: () => { if (i++ === 0) return { name: "reminders.json" }; if (mode === "read") throw fail("EIO"); return null; },
              closeSync: () => { closed++; if (mode === "close") throw fail("EIO"); },
            };
          }
          return realFs.opendir(p);
        },
      };
      const limits = { max_entries: mode === "entries" ? 1 : L.max_entries, max_depth: mode === "depth" ? 1 : L.max_depth };
      const partial = mode === "read" || mode === "close";
      const unreadable = partial || mode === "open";
      const r = alpha(root, fs, limits, c);
      expect(r).toMatchObject({ status: mode === "entries" ? "truncated" : "scanned", entries: partial ? 2 : 1,
        unclassified: { entries: 0, topLevel: 0, files: 0, bytes: 0, allocated: 0 },
        mountBoundaries: mode === "mount" ? 1 : 0, deniedDirectories: mode === "denied" ? 1 : 0,
        unreadableEntries: unreadable ? 1 : 0 });
      const notEntered = mode === "depth" ? "depth-limit" : mode === "mount" ? "mount-not-crossed" : mode === "denied" ? "directory-denied" : null;
      expect(r.notEntered).toEqual(notEntered ? [{ code: notEntered, segments: ["hardware"], dataset: null }] : []);
      expect(r.unreadableDirs).toEqual(unreadable ? [["hardware"]] : []);
      expect(r.unreadableDatasets).toEqual(new Set(unreadable ? [null] : []));
      expect(stats).toEqual(partial ? ["", "/hardware", "/hardware/reminders.json"] : ["", "/hardware"]);
      expect(opened).toEqual(["entries", "depth", "mount"].includes(mode) ? [""] : ["", "/hardware"]);
      expect(closed).toBe(partial ? 1 : 0);
      if (partial) expect(r.datasets.get("work")).toMatchObject({ files: 1, directories: 0, bytes: 3 });
      else expect(r.datasets.size).toBe(0);
    });
  }
});

describe("spec 431 AC-9: the root itself", () => {
  it("examines a missing root, a file, a link and a closed directory", () => {
    const base = tempDir();
    build(base, { "file": "x", "dir/f": "1", "lnk": { link: "dir" }, "closed/f": "1" });
    expect(alpha(join(base, "nope")).status).toBe("missing");
    expect(alpha(join(base, "file")).status).toBe("not-a-directory");
    expect(alpha(join(base, "lnk")).status).toBe("link");
    if (!isRoot()) {
      chmodSync(join(base, "closed"), 0);
      expect(alpha(join(base, "closed")).status).toBe("denied");
      chmodSync(join(base, "closed"), 0o755);
    }
    const inj: FsPair = { lstat: () => { throw Object.assign(new Error("x"), { code: "EACCES" }); }, opendir: realFs.opendir };
    expect(alpha(base, inj).status).toBe("denied");
  });
});
