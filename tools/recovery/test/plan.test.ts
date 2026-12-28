import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { main, type Io } from "../src/plan.ts";
import { cleanTemp, dataset, excluded, fixtureCatalog, mutatedPolicy, policyText, tempDir } from "./helpers.ts";

afterEach(cleanTemp);
const NOW = new Date("2026-12-25T12:00:00Z");
const script = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "plan.ts");

const row = (id: string, o: Record<string, unknown> = {}) => ({ id, state: "local-copy-only", complete: true, files: 2, bytes: 100, ...o });
const report = (roots: any[], o: Record<string, unknown> = {}) => ({
  format: "panelator-recovery-inventory", version: 1, catalog_version: 1, observed_at: "2026-12-25T11:59:00Z", host_label: "host",
  roots: roots.map((r, i) => ({ index: i, kind: "alpha", status: "scanned", unclassified: { entries: 0 }, datasets: [], ...r })), not_scanned: [], ...o,
});

interface Run { code: number; out: string; err: string; reads: string[]; firstWriteAfter: number }
function run(argv: string[], files: Record<string, string>, over: Partial<Io> = {}): Run {
  const reads: string[] = [];
  let out = "";
  let err = "";
  let readsAtWrite = -1;
  const io: Io = {
    stdout: { write: (s) => { if (readsAtWrite < 0) readsAtWrite = reads.length; out += s; } }, stderr: { write: (s) => { err += s; } },
    now: () => NOW, home: "/home/someone", env: { HOME: "/home/someone" },
    readFile: (p) => { reads.push(p); if (!(p in files)) throw new Error("missing"); return files[p]!; },
    ...over,
  };
  const code = main(argv, io);
  return { code, out, err, reads, firstWriteAfter: readsAtWrite };
}

const cat = fixtureCatalog([dataset("a", [["alpha", "a"]])]);
const base = { "/f/inv": JSON.stringify(report([{ datasets: [row("a")] }])), "/f/cat": cat, "/f/pol": policyText() };
const args = (extra: string[] = []) => ["--inventory", "/f/inv", "--catalog", "/f/cat", "--policy", "/f/pol", "--root", "alpha=/srv/one", ...extra];

describe("spec 442 AC-5: the command's inputs", () => {
  it("reads exactly the three files, once each, before it writes, and none on a root", () => {
    const r = run(args(["--emit", "plan"]), base);
    expect(r.code).toBe(0);
    expect(r.reads.sort()).toEqual(["/f/cat", "/f/inv", "/f/pol"]);
    expect(r.firstWriteAfter).toBe(3);
    expect(r.err).toBe("");
    expect(JSON.parse(r.out).format).toBe("panelator-recovery-capture-plan");
  });
  it("uses the package's own policy and catalog by default", () => {
    const r = run(["--inventory", "/f/inv", "--root", "alpha=/srv/one"], { "/f/inv": base["/f/inv"], [join(dirname(script), "..", "policy.yaml")]: policyText(), [join(dirname(script), "..", "catalog.yaml")]: readFileSync(join(dirname(script), "..", "catalog.yaml"), "utf8") });
    expect(r.code).toBe(2);
    expect(r.err).toBe("plan: usage\n");
  });
  const refuse = (name: string, argv: string[], files: Record<string, string>, err: string) => it(`refuses ${name}`, () => {
    const r = run(argv, files);
    expect(r).toMatchObject({ code: 2, out: "", err });
  });
  refuse("no inventory", ["--root", "alpha=/srv/one"], base, "plan: usage\n");
  refuse("two inventories", args(["--inventory", "/f/inv"]), base, "plan: usage\n");
  refuse("no root", ["--inventory", "/f/inv"], base, "plan: usage\n");
  refuse("an unknown flag", args(["--zzz", "1"]), base, "plan: usage\n");
  refuse("a flag twice", args(["--emit", "plan", "--emit", "plan"]), base, "plan: usage\n");
  refuse("a flag without a value", [...args(), "--emit"], base, "plan: usage\n");
  refuse("a root without =", args(["--root", "alpha"]), base, "plan: usage\n");
  refuse("a bad emit", args(["--emit", "full"]), base, "plan: usage\n");
  refuse("an unknown kind", ["--inventory", "/f/inv", "--catalog", "/f/cat", "--policy", "/f/pol", "--root", "gamma=/srv/one"], base, "plan: usage\n");
  refuse("a missing catalog", args(), { "/f/inv": base["/f/inv"], "/f/pol": policyText() }, "plan: catalog-invalid\n");
  refuse("a missing policy", args(), { "/f/inv": base["/f/inv"], "/f/cat": cat }, "plan: policy-invalid\n");
  refuse("a missing inventory", args(), { "/f/cat": cat, "/f/pol": policyText() }, "plan: inventory-invalid\n");
  refuse("an invalid catalog", args(), { ...base, "/f/cat": cat.replace("growth: static", "growth: wild") }, "plan: catalog-invalid\nproblem: growth\n");
  refuse("a catalog that is not YAML", args(), { ...base, "/f/cat": "a: [" }, "plan: catalog-invalid\nproblem: file\n");
  refuse("an invalid policy", args(), { ...base, "/f/pol": mutatedPolicy((p) => { p.evidence.max_age_s = 1; }) }, "plan: policy-invalid\nproblem: max_age_s\n");
  refuse("an invalid inventory", args(), { ...base, "/f/inv": "{" }, "plan: inventory-invalid\n");
  refuse("a count mismatch", args(["--root", "beta=/srv/two"]), { ...base, "/f/cat": fixtureCatalog([dataset("a", [["alpha", "a"]])]) }, "plan: roots-mismatch\n");
  refuse("a kind mismatch", ["--inventory", "/f/inv", "--catalog", "/f/cat", "--policy", "/f/pol", "--root", "beta=/srv/one"], base, "plan: roots-mismatch\n");
  for (const [n, path] of [["relative", "srv/one"], ["dot", "/srv/./one"], ["doubled", "/srv//one"], ["trailing", "/srv/one/"], ["slash", "/"], ["home", "/home/someone"], ["above home", "/home"]] as const) {
    refuse(`a ${n} root`, ["--inventory", "/f/inv", "--catalog", "/f/cat", "--policy", "/f/pol", "--root", `alpha=${path}`], base, "plan: root-refused\n");
  }
  it("refuses a root equal to $HOME and nested roots", () => {
    const o = { home: "/elsewhere", env: { HOME: "/srv/one" } };
    expect(run(args(), base, o).err).toBe("plan: root-refused\n");
    const two = { ...base, "/f/inv": JSON.stringify(report([{}, {}])) };
    expect(run([...args(), "--root", "alpha=/srv/one/inner"], two).err).toBe("plan: root-refused\n");
    expect(run([...args(), "--root", "alpha=/srv/one"], two).err).toBe("plan: root-refused\n");
  });
  it("prints plan: internal on an unexpected failure", () => {
    const r = run(args(), base, { now: () => { throw new Error("boom with secret"); } });
    expect(r).toMatchObject({ code: 2, out: "", err: "plan: internal\n" });
  });
});

describe("spec 442 AC-7: exit statuses", () => {
  it("is 0 ready, 1 not ready, 2 no document", () => {
    expect(run(args(), base).code).toBe(0);
    expect(run(args(), { ...base, "/f/inv": JSON.stringify(report([{ datasets: [] }])) }).code).toBe(1);
    expect(run([], base).code).toBe(2);
  });
  it("summary is the default and holds no id, kind, path or label", () => {
    const r = run(args(), base);
    expect(JSON.parse(r.out).format).toBe("panelator-recovery-policy-summary");
    for (const s of ["alpha", "/srv", "host", '"a"']) expect(r.out).not.toContain(s);
  });
});

describe("spec 442 AC-10: redaction", () => {
  // Sequential Node startups can exceed Vitest's five-second default on a loaded host.
  const CHILD_TEST_TIMEOUT_MS = 60_000;
  const OBS = `${new Date().toISOString().slice(0, 19)}Z`;
  const files = (canary: string, dir: string) => {
    const c = canary;
    const catalog = stringify({
      version: 1, root_kinds: { [`${c}kind`]: { describes: c } },
      datasets: [
        { ...dataset(`${c}-ok`, [[`${c}kind`, "ok"]]), owner: c, validation: c, restore: c },
        { ...excluded(`${c}-x`, [[`${c}kind`, "x"]]), owner: c, reason: c },
      ],
    });
    const inv = report([{ kind: `${c}kind`, datasets: [row(`${c}-ok`), row(`${c}-unknown`)], unclassified: { entries: 1 } }], { host_label: c, extra: c, observed_at: OBS });
    const ready = report([{ kind: `${c}kind`, datasets: [row(`${c}-ok`)] }], { host_label: c, extra: c, observed_at: OBS });
    const p = (n: string) => join(dir, `${c}-${n}`);
    writeFileSync(p("cat.yaml"), catalog);
    writeFileSync(p("pol.yaml"), policyText());
    writeFileSync(p("inv.json"), JSON.stringify(inv));
    writeFileSync(p("ready.json"), JSON.stringify(ready));
    writeFileSync(p("badcat.yaml"), catalog.replace("growth: static", "growth: wild"));
    return { p, c };
  };
  const argvFor = (p: (n: string) => string, c: string, inv: string, emit: string, extra: string[] = []) =>
    ["--inventory", p(inv), "--catalog", p("cat.yaml"), "--policy", p("pol.yaml"), "--root", `${c}kind=/srv/${c}/root`, "--emit", emit, ...extra];
  const child = (argv: string[]) => { const r = spawnSync(process.execPath, [script, ...argv], { encoding: "utf8", env: { ...process.env, VITEST: "" } }); return { code: r.status, out: r.stdout, err: r.stderr }; };

  it("prints no canary in a summary, for ready, every-reason runs and each refusal, through main and as a child", () => {
    const { p, c } = files("canaryzz9", tempDir());
    const runs = [
      argvFor(p, c, "ready.json", "summary"), argvFor(p, c, "inv.json", "summary"), argvFor(p, c, "inv.json", "bogus"), ["--inventory", p("inv.json")],
      [...argvFor(p, c, "inv.json", "summary").slice(0, 4), "--catalog", p("badcat.yaml"), ...argvFor(p, c, "inv.json", "summary").slice(6)],
      argvFor(p, c, "missing.json", "summary"), argvFor(p, c, "inv.json", "summary", ["--root", `${c}kind=/srv/${c}/root/in`]),
      ["--inventory", p("inv.json"), "--catalog", p("cat.yaml"), "--policy", p("pol.yaml"), "--root", `${c}kind=relative/${c}`],
    ];
    for (const a of runs) {
      const io = { stdout: { write: (s: string) => { outs += s; } }, stderr: { write: (s: string) => { errs += s; } } };
      let outs = "";
      let errs = "";
      main(a, { ...io, now: () => new Date(), home: "/home/x", env: {}, readFile: (f) => readFileSync(f, "utf8") });
      expect(outs + errs).not.toContain(c);
      const ch = child(a);
      expect(ch.out + ch.err).not.toContain(c);
    }
  }, CHILD_TEST_TIMEOUT_MS);
  it("prints no canary for policy-invalid, roots-mismatch and every reason code, through main and as a child", () => {
    const { p, c } = files("canaryzz9", tempDir());
    const k = `${c}kind`;
    const ids = ["nc", "no", "su", "sd", "sk", "cf", "ei", "ok"].map((n) => `${c}-${n}`);
    const [nc, no, su, sd, sk, cf, ei, ok] = ids as [string, string, string, string, string, string, string, string];
    const catalog = fixtureCatalog(
      [dataset(nc, [[k, "nc"]], { snapshot: "undecided" }), ...[no, su, sd, sk, cf, ei, ok].map((id) => dataset(id, [[k, id.slice(c.length + 1)]]))],
      [k],
    );
    writeFileSync(p("multi.yaml"), catalog);
    writeFileSync(p("badpol.yaml"), mutatedPolicy((q) => { q.evidence.max_age_s = 1; }));
    const rep = (observed: string) => report([
      { kind: k, datasets: [row(su, { state: "remotely-protected" }), row(sd, { state: "denied" }), row(sk, { state: "unknown" }), row(cf), row(ei, { complete: false }), row(ok), row(`${c}-zz`)], unclassified: { entries: 3 } },
      { kind: k, datasets: [row(cf)] },
    ], { host_label: c, observed_at: observed });
    const now = new Date();
    writeFileSync(p("mix.json"), JSON.stringify(rep(`${now.toISOString().slice(0, 19)}Z`)));
    writeFileSync(p("stale.json"), JSON.stringify(rep("2020-01-01T00:00:00Z")));
    writeFileSync(p("future.json"), JSON.stringify(rep("2099-01-01T00:00:00Z")));
    const two = [`--root`, `${k}=/srv/${c}/one`, "--root", `${k}=/srv/${c}/two`];
    const a = (inv: string, emit: string, cat = "multi.yaml", pol = "pol.yaml", roots = two) =>
      ["--inventory", p(inv), "--catalog", p(cat), "--policy", p(pol), ...roots, "--emit", emit];
    const runs = [
      a("mix.json", "summary"), a("stale.json", "summary"), a("future.json", "summary"),
      a("mix.json", "summary", "multi.yaml", "badpol.yaml"), a("mix.json", "summary", "multi.yaml", "pol.yaml", two.slice(0, 2)),
      a("mix.json", "plan", "multi.yaml", "badpol.yaml"),
    ];
    const codes = new Set<string>();
    for (const argv of runs) {
      let outs = "";
      let errs = "";
      main(argv, { stdout: { write: (x) => { outs += x; } }, stderr: { write: (x) => { errs += x; } }, now: () => now, home: "/home/x", env: {}, readFile: (f) => readFileSync(f, "utf8") });
      expect(outs + errs).not.toContain(c);
      const ch = child(argv);
      expect(ch.out + ch.err).not.toContain(c);
      if (outs.startsWith("{") && argv[argv.length - 1] === "summary") for (const r of JSON.parse(outs).reasons) codes.add(r.code);
    }
    expect([...codes].sort()).toEqual(["conflicting-roots", "evidence-from-future", "evidence-incomplete", "no-evidence", "nonconforming", "stale-evidence", "state-denied", "state-unknown", "state-unsupported", "unclassified-entries", "unknown-dataset"]);
  }, CHILD_TEST_TIMEOUT_MS);
  it("prints exactly the fixed lines for a bad growth in a canary-named dataset", () => {
    const { p, c } = files("canaryzz9", tempDir());
    const a = ["--inventory", p("inv.json"), "--catalog", p("badcat.yaml"), "--policy", p("pol.yaml"), "--root", `${c}kind=/srv/${c}`];
    expect(child(a)).toEqual({ code: 2, out: "", err: "plan: catalog-invalid\nproblem: growth\n" });
  }, CHILD_TEST_TIMEOUT_MS);
  it("keeps the canary out of a plan's standard error, and in its output only in the five places", () => {
    const dir = tempDir();
    const one = files("canaryzz9", dir);
    const two = files("secondone7", dir);
    const o1 = child(argvFor(one.p, one.c, "ready.json", "plan"));
    expect(o1.err).toBe("");
    expect(o1.code).toBe(0);
    expect(o1.out).toContain(one.c);
    const o2 = child(argvFor(two.p, two.c, "ready.json", "plan"));
    expect(o2.out).not.toContain("canaryzz9");
    const norm = (t: string) => { const d = JSON.parse(t.replaceAll("secondone7", "canaryzz9")); delete d.generated_at; delete d.evidence.age_s; return d; };
    expect(norm(o2.out)).toEqual(norm(o1.out));
    const doc = JSON.parse(o1.out);
    expect(JSON.stringify({ ...doc, datasets: undefined, captures: undefined, roots: undefined, evidence: { ...doc.evidence, host_label: undefined } })).not.toContain("canaryzz9");
  }, CHILD_TEST_TIMEOUT_MS);
});
