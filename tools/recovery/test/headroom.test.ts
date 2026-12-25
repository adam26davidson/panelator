import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { main, type Io } from "../src/headroom.ts";
import { realFs, type StatLike } from "../src/scan.ts";
import { cleanTemp, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const GB = 2 ** 30;
const C = "CANARY-9f3a";
const HERE = dirname(fileURLToPath(import.meta.url));
const NOW = new Date("2026-12-25T12:00:00Z");
const ds = (id: string, o: Record<string, unknown> = {}): any => ({ id, state: "local-copy-only", complete: true, treatment: "protect", files: 4, directories: 1, links: 0, other: 0, bytes: 100, allocated_bytes: 4096, ...o });
const inv = (datasets: any[]): any => ({ format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: "2026-12-25T11:59:00Z", host_label: "h", roots: [{ index: 0, kind: "alpha", datasets }] });

function tree() {
  const root = tempDir();
  const src = join(root, `${C}-src`), src2 = join(root, `${C}-src2`), stage = join(root, `${C}-stage`);
  for (const d of [src, src2, stage]) mkdirSync(d);
  writeFileSync(join(src, `${C}-file`), C);
  writeFileSync(join(stage, `${C}-staged`), C);
  const inventory = join(root, `${C}-inv.json`);
  writeFileSync(inventory, JSON.stringify(inv([ds("a")])));
  return { root, src, src2, stage, inventory };
}
function listing(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    const st = lstatSync(p);
    out.push(`${p}|${st.isDirectory() ? "d" : st.isSymbolicLink() ? "l" : "f"}|${st.size}|${st.mtimeMs}`);
    if (st.isDirectory()) out.push(...listing(p));
  }
  return out;
}

interface Rec { lstat: string[]; free: string[]; read: string[] }
function io(o: Partial<Io> = {}, rec: Rec = { lstat: [], free: [], read: [] }) {
  const out: string[] = [], err: string[] = [];
  const i: Io = {
    stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, now: () => NOW, home: "/nonexistent-home", env: { VITEST: "1" },
    lstat: (p) => { rec.lstat.push(p); return realFs.lstat(p); },
    freeSpace: async (p) => { rec.free.push(p); return { bytes: 100 * GB, inodes: 10_000_000 }; },
    readFile: (p) => { rec.read.push(p); return readFileSync(p, "utf8"); },
    ...o,
  };
  const go = async (argv: string[]) => { const code = await main(argv, i); return { code, out: out.join(""), err: err.join("") }; };
  return { go, rec };
}
const args = (t: ReturnType<typeof tree>, extra: string[] = []): string[] => ["--source", t.src, "--staging", t.stage, "--inventory", t.inventory, ...extra];
const fakeStat = (dev: number, kind: "d" | "l" | "f" = "d"): StatLike => ({ isDirectory: () => kind === "d", isSymbolicLink: () => kind === "l", isFile: () => kind === "f", dev, size: 0, blocks: 0, nlink: 1, ino: 1, mtimeMs: 0 });

describe("spec 441 AC-2: refusals", () => {
  it.each<[string, (t: ReturnType<typeof tree>) => string[], string]>([
    ["no source", (t) => ["--staging", t.stage, "--inventory", t.inventory], "usage"],
    ["65 sources", (t) => [...Array(65).fill(["--source", t.src]).flat(), "--staging", t.stage, "--inventory", t.inventory], "usage"],
    ["no staging", (t) => ["--source", t.src, "--inventory", t.inventory], "usage"],
    ["two staging", (t) => [...args(t), "--staging", t.stage], "usage"],
    ["no inventory", (t) => ["--source", t.src, "--staging", t.stage], "usage"],
    ["unknown flag", (t) => [...args(t), `--${C}`, "x"], "usage"],
    ["repeated flag", (t) => [...args(t, ["--host-label", "a", "--host-label", "b"])], "usage"],
    ["flag without value", (t) => [...args(t), "--window-s"], "usage"],
    ["window low", (t) => args(t, ["--window-s", "59"]), "usage"],
    ["window high", (t) => args(t, ["--window-s", "86401"]), "usage"],
    ["scratch zero", (t) => args(t, ["--max-scratch-bytes", "0"]), "usage"],
    ["scratch big", (t) => args(t, ["--max-scratch-inodes", "9007199254740992"]), "usage"],
    ["scratch text", (t) => args(t, ["--max-scratch-bytes", C]), "usage"],
    ["label", (t) => args(t, ["--host-label", "Bad_Label"]), "usage"],
    ["relative", (t) => ["--source", `${C}/rel`, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["dot segment", (t) => ["--source", `${t.src}/../${C}`, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["trailing slash", (t) => ["--source", `${t.src}/`, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["double slash", (t) => ["--source", `${t.root}//${C}`, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["root", (t) => ["--source", "/", "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["staging inside source", (t) => ["--source", t.root, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["source inside staging", (t) => ["--source", join(t.stage, "x"), "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["same path", (t) => ["--source", t.stage, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["outside tmp under vitest", (t) => ["--source", `/var/${C}`, "--staging", t.stage, "--inventory", t.inventory], "path-refused"],
    ["input file outside tmp", (t) => ["--source", t.src, "--staging", t.stage, "--inventory", `/etc/${C}`], "path-refused"],
    ["inventory unreadable", (t) => ["--source", t.src, "--staging", t.stage, "--inventory", join(t.root, `${C}-none`)], "inventory-invalid"],
  ])("refuses %s", async (_n, mk, code) => {
    const t = tree();
    const rec: Rec = { lstat: [], free: [], read: [] };
    const r = await io({}, rec).go(mk(t));
    expect(r).toEqual({ code: 2, out: "", err: `headroom: ${code}\n` });
    expect(rec.lstat).toEqual([]);
    expect(rec.free).toEqual([]);
  });
  it("refuses home and its ancestors, from the injected home and from HOME", async () => {
    const t = tree();
    for (const [home, env] of [[t.src, {}], [`${t.src}/deeper`, {}], ["/nonexistent", { HOME: t.src }]] as const) {
      const r = await io({ home, env: { VITEST: "1", ...env } }).go(args(t));
      expect(r.err).toBe("headroom: path-refused\n");
    }
  });
  it("refuses an inventory that is not a report", async () => {
    const t = tree();
    writeFileSync(t.inventory, "{}");
    expect((await io().go(args(t))).err).toBe("headroom: inventory-invalid\n");
    writeFileSync(t.inventory, JSON.stringify(inv([ds("a", { bytes: null })])));
    expect((await io().go(args(t))).err).toBe("headroom: inventory-invalid\n");
  });
  it("prints internal for an unexpected failure", async () => {
    const t = tree();
    const r = await io({ now: () => { throw new Error(C); } }).go(args(t));
    expect(r).toEqual({ code: 2, out: "", err: "headroom: internal\n" });
  });
});

describe("spec 441 AC-3: calls", () => {
  it("makes exactly the named lstat, free-space and read calls, for a proceed and a defer", async () => {
    const t = tree();
    const prev = join(t.root, "prev.json"), prevInv = join(t.root, "previnv.json");
    writeFileSync(prev, "x"); writeFileSync(prevInv, "x");
    const extra = ["--previous", prev, "--previous-inventory", prevInv];
    const same = (): Partial<Io> => ({ lstat: (p) => { rec.lstat.push(p); return fakeStat(p === t.stage ? 2 : 1); } });
    let rec: Rec = { lstat: [], free: [], read: [] };
    const a = io(same(), rec);
    const r1 = await a.go(["--source", t.src, "--source", t.src2, "--staging", t.stage, "--inventory", t.inventory, ...extra]);
    expect(r1.code).toBe(0);
    expect(rec.lstat).toEqual([t.src, t.src2, t.stage]);
    expect(rec.free).toEqual([t.src, t.stage]);
    expect(rec.read).toEqual([t.inventory, prevInv, prev]);
    rec = { lstat: [], free: [], read: [] };
    const b = io({ ...same(), freeSpace: async (p) => { rec.free.push(p); return { bytes: GB, inodes: 10 ** 7 }; } }, rec);
    expect((await b.go(args(t))).code).toBe(1);
    expect(rec.lstat).toEqual([t.src, t.stage]);
    expect(rec.free).toEqual([t.src, t.stage]);
    expect(rec.read).toEqual([t.inventory]);
  });
  it("reads only the permitted imports in the sources", () => {
    const src = (f: string): string => readFileSync(join(HERE, "..", "src", f), "utf8");
    const imports = (t: string): Array<{ names: string; from: string }> => [...t.matchAll(/^import\s+(?:type\s+)?(?:\{([^}]*)\}|\*\s+as\s+\w+|\w+)\s+from\s+"([^"]+)"/gm)].map((m) => ({ names: (m[1] ?? "").trim(), from: m[2]! }));
    const h = imports(src("headroom.ts")), a = imports(src("headroom-assess.ts"));
    expect(h.filter((i) => i.from === "node:fs").map((i) => i.names)).toEqual(["readFileSync"]);
    expect(a.filter((i) => i.from.startsWith("node:"))).toEqual([]);
    for (const i of [...h, ...a]) {
      if (i.from.startsWith("node:") || i.from.startsWith("./")) continue;
      expect(i.from).toBe("../../scheduler/src/runner/disk-floors.ts");
    }
    expect(a.filter((i) => !i.from.startsWith("../../")).length).toBe(0);
    expect(src("headroom.ts")).not.toMatch(/\b(opendir|stat|realpath|access|mkdir|writeFile|rename|rm|unlink|spawn|exec|connect)\w*Sync?\(/);
  });
});

describe("spec 441 AC-11: exit statuses and every reason", () => {
  it("exits 0, 1 and 2", async () => {
    const t = tree();
    const proceed = await io().go(args(t));
    expect(proceed.code).toBe(0);
    expect(JSON.parse(proceed.out).decision).toBe("proceed");
    expect(proceed.out + proceed.err).not.toContain(C);
    expect((await io({ freeSpace: async () => { throw new Error(C); } }).go(args(t))).code).toBe(1);
    expect((await io().go([])).code).toBe(2);
  });
  it("reaches every reason and gap code without changing the tree or printing a canary", async () => {
    const t = tree();
    writeFileSync(join(t.root, `${C}-file`), C);
    symlinkSync(t.src, join(t.root, `${C}-link`));
    const before = listing(t.root);
    const seen = new Set<string>(), gaps = new Set<string>();
    const go = async (argv: string[], o: Partial<Io> = {}) => {
      const r = await io(o).go(argv);
      expect(r.out + r.err).not.toContain(C);
      const d = JSON.parse(r.out);
      for (const x of d.reasons) seen.add(x.code);
      for (const x of d.gaps) gaps.add(x.code);
      return d;
    };
    const inv0 = ["--inventory", t.inventory];
    const nostage = join(t.root, `${C}-nostage`);
    await go(["--source", t.src, "--staging", nostage, ...inv0]);
    expect(() => lstatSync(nostage)).toThrow();
    const throwing = (code: string) => (p: string): StatLike => { if (p.endsWith("-src2")) { throw Object.assign(new Error(C), { code }); } return realFs.lstat(p); };
    await go(["--source", join(t.root, `${C}-nothing`), "--source", join(t.root, `${C}-file`), "--source", join(t.root, `${C}-link`), "--source", t.src, "--staging", t.stage, ...inv0]);
    await go(["--source", t.src2, "--staging", t.stage, ...inv0], { lstat: throwing("EACCES") });
    await go(["--source", t.src2, "--staging", t.stage, ...inv0], { lstat: throwing("EIO") });
    await go(args(t), { freeSpace: async () => { throw new Error(C); } });
    await go(args(t), { freeSpace: async () => ({ bytes: GB, inodes: null }) });
    await go(args(t, ["--max-scratch-bytes", "1"]));
    writeFileSync(t.inventory, JSON.stringify(inv([ds("a", { complete: false })])));
    await go(args(t));
    const expectedReasons = ["path-missing", "path-denied", "path-not-a-directory", "path-link", "path-unreadable", "reading-missing", "volume-low", "estimate-incomplete", "scratch-bound-exceeded"];
    for (const c of expectedReasons) expect(seen.has(c), c).toBe(true);
    expect(gaps.has("inodes-not-reported")).toBe(true);
    expect(gaps.has("growth-unmeasured")).toBe(true);
    expect(gaps.has("trend-unmeasured")).toBe(true);
    expect(listing(t.root).filter((l) => !l.includes("inv.json"))).toEqual(before.filter((l) => !l.includes("inv.json")));
    expect(() => lstatSync(join(t.root, `${C}-nothing`))).toThrow();
  });
  it("reads an unusable earlier report as absent and never stops the check", async () => {
    const t = tree();
    const empty = join(t.root, `${C}-empty`), nul = join(t.root, `${C}-nul`), gone = join(t.root, `${C}-gone`);
    writeFileSync(empty, ""); writeFileSync(nul, "\0\0\0\0");
    for (const f of [gone, empty, nul]) {
      for (const [flag, gap] of [["--previous", "trend-unmeasured"], ["--previous-inventory", "growth-unmeasured"]] as const) {
        const r = await io().go(args(t, [flag, f]));
        expect(r.code).toBe(0);
        expect(r.err).toBe("");
        expect(r.out).not.toContain(C);
        expect(JSON.parse(r.out).gaps.map((g: any) => g.code)).toContain(gap);
      }
    }
  });
  it("reaches peak-exceeds-headroom and pressure on injected readings", async () => {
    const t = tree();
    writeFileSync(t.inventory, JSON.stringify(inv([ds("a", { bytes: 3 * GB, allocated_bytes: 3 * GB })])));
    const before = listing(t.root);
    const shared = io({ lstat: () => fakeStat(1), freeSpace: async () => ({ bytes: 4 * GB, inodes: 10 ** 7 }) });
    const sr = await shared.go(args(t));
    expect(sr.out + sr.err).not.toContain(C);
    expect(JSON.parse(sr.out).reasons[0].code).toBe("peak-exceeds-headroom");
    const fr = await io().go(args(t));
    expect(fr.out + fr.err).not.toContain(C);
    const first = JSON.parse(fr.out);
    const prev = join(t.root, "prev.json");
    writeFileSync(prev, JSON.stringify({ ...first, observed_at: "2026-12-25T11:57:00Z", volumes: first.volumes.map((v: any) => ({ ...v, free_bytes: v.free_bytes + 90 * GB })) }));
    const r = await io({ freeSpace: async () => ({ bytes: 10 * GB, inodes: 10 ** 7 }) }).go(args(t, ["--previous", prev]));
    expect(r.out + r.err).not.toContain(C);
    expect(JSON.parse(r.out).reasons.map((x: any) => x.code)).toContain("pressure");
    expect(listing(t.root).filter((l) => !l.includes("inv.json") && !l.includes("prev.json"))).toEqual(before.filter((l) => !l.includes("inv.json")));
  });
});

describe("spec 441 AC-13: child process", () => {
  it("prints a report with the keys of AC-12 and no canary, and refuses cleanly", () => {
    const t = tree();
    const script = join(HERE, "..", "src", "headroom.ts");
    const go = (argv: string[]) => spawnSync(process.execPath, [script, ...argv], { encoding: "utf8", env: { ...process.env } });
    const ok = go(args(t));
    expect([0, 1]).toContain(ok.status);
    expect(ok.stdout + ok.stderr).not.toContain(C);
    expect(Object.keys(JSON.parse(ok.stdout))).toEqual(["format", "version", "observed_at", "host_label", "window_s", "concurrent_runs", "floors", "paths", "volumes", "estimate", "decision", "reasons", "gaps", "next_check_at"]);
    for (const argv of [[], ["--source", `/${C}`, "--staging", t.stage, "--inventory", t.inventory], [...args(t), `--${C}`, "x"]]) {
      const r = go(argv);
      expect(r.status).toBe(2);
      expect(r.stdout).toBe("");
      expect(r.stdout + r.stderr).not.toContain(C);
    }
  });
});
