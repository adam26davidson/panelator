import { readFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import { describe, expect, it } from "vitest";
import { main, type Io } from "../src/custody.ts";
import { catalogPath } from "../src/catalog.ts";
import { custodyPath, renderChecklist } from "../src/custody-register.ts";
import { dataset, excluded, fixtureCatalog, mainRegister } from "./helpers.ts";

const CANARY = "CANARY-7f3a91";
const LOW = CANARY.toLowerCase();
function run(argv: string[], files: Record<string, string>): { code: number; out: string; err: string; reads: string[] } {
  let out = "", err = "";
  const reads: string[] = [];
  const io: Io = {
    stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } },
    readFile: (p) => { reads.push(p); const f = files[p]; if (f === undefined) throw new Error(`no ${p}`); return f; },
  };
  const code = main(argv, io);
  return { code, out, err, reads };
}
const mainFiles = (): Record<string, string> => ({ [custodyPath()]: readFileSync(custodyPath(), "utf8"), [catalogPath()]: readFileSync(catalogPath(), "utf8") });

describe("spec 447 AC-4: the command", () => {
  it("reads exactly the two default paths", () => {
    const r = run([], mainFiles());
    expect(r.reads).toEqual([custodyPath(), catalogPath()]);
  });
  it("reads exactly the two flagged paths", () => {
    const f = mainFiles();
    const r = run(["--catalog", "/c.yaml", "--custody", "/r.yaml"], { "/r.yaml": f[custodyPath()]!, "/c.yaml": f[catalogPath()]! });
    expect(r.reads).toEqual(["/r.yaml", "/c.yaml"]);
    expect(r.code).toBe(0);
  });
  it("prints the summary for main and exits 0", () => {
    const r = run(["--emit", "summary"], mainFiles());
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const o = JSON.parse(r.out);
    expect(Object.keys(o)).toEqual(["version", "conformant", "classes", "recover", "reissue", "problems"]);
    expect(o).toEqual({ version: 1, conformant: true, classes: 7, recover: 3, reissue: 4, problems: [] });
    expect(r.out.endsWith("\n")).toBe(true);
  });
  for (const argv of [["--bogus", "x"], ["--emit"], ["--emit", "plan"], ["--custody"], ["stray"], ["--emit", "summary", "--emit", "summary"]]) {
    it(`usage error for ${argv.join(" ")}`, () => {
      const r = run(argv, mainFiles());
      expect(r).toMatchObject({ code: 2, out: "", err: "custody: usage\n", reads: [] });
    });
  }
  it("exits 1 with register-invalid and distinct problem keys", () => {
    const f = mainFiles();
    const bad = parse(f[custodyPath()]!);
    bad.classes[0].zzz = 1; bad.classes[1].zzz = 1; bad.version = 3;
    f[custodyPath()] = stringify(bad);
    const r = run([], f);
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toBe("custody: register-invalid\nproblem: classes\nproblem: version\n");
    const u = run([], { ...f, [custodyPath()]: "a: [" });
    expect(u.err).toBe("custody: register-invalid\nproblem: file\n");
    const m = run([], { [catalogPath()]: f[catalogPath()]! });
    expect(m).toMatchObject({ code: 1, out: "", err: "custody: register-invalid\n" });
  });
  it("exits 1 with catalog-invalid alone", () => {
    const f = mainFiles();
    for (const bad of ["a: [", "version: 9\n"]) {
      const r = run([], { ...f, [catalogPath()]: bad });
      expect(r).toMatchObject({ code: 1, out: "", err: "custody: catalog-invalid\n" });
    }
    expect(run([], { [custodyPath()]: f[custodyPath()]! })).toMatchObject({ code: 1, err: "custody: catalog-invalid\n" });
  });
  it("exits 1 on a nonconformant register, listing codes only", () => {
    const f = mainFiles();
    const reg = parse(f[custodyPath()]!);
    reg.classes[5].datasets = ["nope"];
    f[custodyPath()] = stringify(reg);
    const r = run([], f);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toMatchObject({ conformant: false, problems: ["dataset-unclaimed", "dataset-unknown"] });
  });
  it("prints the checklist, same bytes twice, and nothing for a nonconformant register", () => {
    const f = mainFiles();
    const a = run(["--emit", "checklist"], f);
    expect(a.code).toBe(0);
    expect(a.out).toBe(renderChecklist(mainRegister()));
    expect(run(["--emit", "checklist"], f).out).toBe(a.out);
    const reg = parse(f[custodyPath()]!);
    reg.classes[5].datasets = [];
    const n = run(["--emit", "checklist"], { ...f, [custodyPath()]: stringify(reg) });
    expect(n).toMatchObject({ code: 1, out: "", err: "custody: nonconformant\n" });
  });
  it("leaks no canary on any stream", () => {
    const step = (id: string) => [{ id, text: `A ${CANARY} sentence.` }];
    const cls = (id: string, method: string, datasets: string[]): any => ({
      id: `${id}-${CANARY.toLowerCase()}`, holds: `Holds ${CANARY}.`, method, datasets, needs: [],
      ...(method === "recover" ? { copies: 1, lost: `Lost ${CANARY}.`, procedures: { establish: step("a"), verify: step("a"), rotate: step("a"), lost: step("a") } } : { procedures: { reissue: step("a") } }),
    });
    const catalog = fixtureCatalog([
      excluded(`s-one-${LOW}`, [["alpha", "one"]], { privacy: "secret", exclusion: "secret-reissue" }),
      excluded(`s-two-${LOW}`, [["alpha", "two"]], { privacy: "secret", exclusion: "secret-independent-recovery" }),
      dataset(`plain-${LOW}`, [["alpha", "plain"]], { validation: `Compare ${CANARY}.` }),
    ]);
    const good = { version: 1, classes: [cls("a", "reissue", [`s-one-${LOW}`]), cls("b", "reissue", [`s-two-${LOW}`])] };
    const all = { version: 1, classes: [
      { ...cls("a", "recover", [`s-one-${LOW}`, `unk-${LOW}`, `plain-${LOW}`]) }, { ...cls("b", "reissue", [`s-one-${LOW}`]) },
    ] };
    const bad = { version: 1, classes: [{ ...cls("a", "reissue", []), [CANARY]: 1 }] };
    const paths = { r: `/${CANARY}/r.yaml`, c: `/${CANARY}/c.yaml` };
    const runs = [
      [stringify(good), catalog], [stringify(all), catalog], [stringify(bad), catalog], [stringify(good), `${CANARY}: [`], [`${CANARY}: [`, catalog],
    ] as const;
    let conformant = false;
    const codes = new Set<string>();
    runs.forEach(([r, c], i) => {
      const x = run(["--custody", paths.r, "--catalog", paths.c], { [paths.r]: r, [paths.c]: c });
      expect(x.out + x.err, `run ${i}`).not.toContain(CANARY);
      expect((x.out + x.err).toLowerCase(), `run ${i} ids`).not.toContain(LOW);
      if (i === 0) conformant = x.code === 0;
      if (i === 1) for (const code of JSON.parse(x.out).problems) codes.add(code);
    });
    expect(conformant).toBe(true);
    expect([...codes].sort()).toEqual(["dataset-claimed-twice", "dataset-not-secret", "dataset-unclaimed", "dataset-unknown", "recover-in-reissue-dataset"]);
  });
});
