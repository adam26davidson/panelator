import { appendFileSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet } from "../src/capture.ts";
import { DatasetError } from "../src/method.ts";
import { writerCheckpoint } from "../src/method-writer-checkpoint.ts";
import { METHODS, world } from "./capture-helpers.ts";
import { AT, WC, plan, syntheticExport } from "./checkpoint-world.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { hooked, runMethod } from "./method-helpers.ts";
import { rig } from "./restic-rig.ts";
import { describeRestic } from "./restic-bin.ts";
import type { Repository } from "../src/repository.ts";

afterEach(cleanTemp);
const bind = (root: string, exp: string, over: Record<string, unknown> = {}) => ({ root, export: exp, now: () => AT + 60_000, max_age_s: 3600, ...over });
/** Changes one hexadecimal digit of the claims/1.json digest in the document. */
const flip = (d: string): void => { const t = readFileSync(join(d, "checkpoint.json"), "utf8"); writeFileSync(join(d, "checkpoint.json"), t.replace(/("path": "claims\/1\.json",\s+"bytes": \d+,\s+"sha256": ")([0-9a-f])/, (_m, a: string, c: string) => `${a}${c === "0" ? "1" : "0"}`)); };
const A = "/a/state", B = "/b/export";

describe("spec 457 AC-6: the binding", () => {
  it("throws on relative paths, dot segments, overlap and a bad age", () => {
    const m = writerCheckpoint(bind(A, B));
    expect(m).toMatchObject({ consistency: "owner-checkpoint", incomplete_tail: "none" });
    for (const bad of [bind("a", B), bind(A, "b"), bind("/a/../x", B), bind(A, "/b/./c"), bind(A, A), bind(A, "/a/state/x"), bind("/a/state/x", A), bind(A, B, { max_age_s: 0 }), bind(A, B, { max_age_s: 1.5 })]) expect(() => writerCheckpoint(bad)).toThrow();
  });
});

describe("spec 457 AC-6: run", () => {
  const WCSRC = (root: string) => [join(root, "claims"), join(root, "main-checks.json")];
  const code = (f: () => unknown): string | null => { try { f(); return null; } catch (e) { return e instanceof DatasetError ? e.code : `other:${String(e)}`; } };
  const staged = (staging: string): string[] => { try { return readdirSync(join(staging, "set"), { recursive: true }) as string[]; } catch { return []; } };

  it("stages file and directory sources, the document, and no incomplete tail", async () => {
    const { root, dest } = await syntheticExport();
    const h = runMethod(writerCheckpoint(bind(root, dest)), WCSRC(root));
    const out = h.run();
    const paths = out.files.map((f) => f.path);
    expect(paths).toContain("data/ds/0/1.json");
    expect(paths).toContain("data/ds/1/main-checks.json");
    expect(paths).toContain("data/ds/checkpoint.json");
    expect(out.incomplete_tails).toEqual([]);
    expect(out.counts.files).toBe(out.files.length);
    expect([...paths].sort()).toEqual(paths);
    expect(readFileSync(join(h.staging, "set/data/ds/checkpoint.json"))).toEqual(readFileSync(join(dest, "checkpoint.json")));
    expect(readFileSync(join(h.staging, "set/data/ds/0/1.json"))).toEqual(readFileSync(join(root, "claims/1.json")));
  });

  it("a document altered by one byte fails every dataset, not only the one whose file it names", async () => {
    const { root, dest } = await syntheticExport();
    flip(dest);
    for (const srcs of [[join(root, "claims")], [join(root, "telegram"), join(root, "notify")], [join(root, "contacts"), join(root, "credentials"), join(root, "console")]]) {
      expect(code(() => runMethod(writerCheckpoint(bind(root, dest)), srcs).run())).toBe("snapshot-invalid");
    }
  });

  it("a source whose path is absent contributes nothing", async () => {
    const { root, dest } = await syntheticExport();
    const out = runMethod(writerCheckpoint(bind(root, dest)), [join(root, "merge-watch.json")]).run();
    expect(out.files.map((f) => f.path)).toEqual(["data/ds/checkpoint.json"]);
  });

  it("fails with snapshot-invalid and stages nothing for each defect", async () => {
    const defects: Array<[string, (root: string, dest: string) => void, Record<string, unknown>?, string[]?]> = [
      ["document missing", (_r, d) => rmSync(join(d, "checkpoint.json"))],
      ["document malformed", (_r, d) => writeFileSync(join(d, "checkpoint.json"), "{}")],
      ["document altered by one byte", (_r, d) => flip(d)],
      ["from the future", () => {}, { now: () => AT - 1000 }],
      ["too old", () => {}, { now: () => AT + 3601_000 }],
      ["a source outside root", () => {}, {}, ["/elsewhere/claims"]],
      ["a source not in paths", (r) => writeFileSync(join(r, "x"), ""), {}, ["@root/x"]],
      ["a listed file missing", (_r, d) => rmSync(join(d, "files/claims/1.json"))],
      ["a file of another size", (_r, d) => appendFileSync(join(d, "files/claims/1.json"), " ")],
      ["same size, other content", (_r, d) => { const p = join(d, "files/claims/1.json"); const b = readFileSync(p); b[b.length - 2] ^= 1; writeFileSync(p, b); }],
      ["an unlisted regular file", (_r, d) => writeFileSync(join(d, "files/claims/extra.json"), "{}")],
    ];
    for (const [name, mutate, over, srcs] of defects) {
      const { root, dest } = await syntheticExport();
      mutate(root, dest);
      const sources = srcs ? srcs.map((s) => s.replace("@root", root)) : WCSRC(root);
      const h = runMethod(writerCheckpoint(bind(root, dest, over)), sources);
      expect(code(() => h.run()), name).toBe("snapshot-invalid");
      expect(staged(h.staging).filter((p) => /\.json$/.test(p)), name).toEqual([]);
    }
  });

  it("stages nothing when a later file fails (verified before staging)", async () => {
    const { root, dest } = await syntheticExport();
    rmSync(join(dest, "files/main-checks.json"));
    const h = runMethod(writerCheckpoint(bind(root, dest)), WCSRC(root));
    expect(code(() => h.run())).toBe("snapshot-invalid");
    expect(staged(h.staging).filter((p) => /\.json$/.test(p))).toEqual([]);
  });

  it("reads every file under the export and none under root, though the live files differ", async () => {
    const { root, dest } = await syntheticExport();
    writeFileSync(join(root, "claims/1.json"), "LIVE DIFFERENT");
    const seen: string[] = [];
    const fs = hooked((name, args) => { if (!["write", "close", "createExclusive", "mkdir", "rename", "unlink", "rmdir", "append"].includes(name) && typeof args[0] === "string") seen.push(args[0]); });
    const h = runMethod(writerCheckpoint(bind(root, dest)), WCSRC(root), { fs, staging: join(tempDir(), "run-y") });
    h.run();
    const reads = seen.filter((p) => !p.startsWith(h.staging));
    expect(reads.length).toBeGreaterThan(0);
    for (const p of reads) { expect(p.startsWith(dest), p).toBe(true); expect(p.startsWith(root), p).toBe(false); }
  });
});

function ac7(name: string, mk: () => { repo: Repository }): void {
  describe(`spec 457 AC-7: one generation for the set (${name})`, () => {
    const IDS = WC;
    async function run(mutate: (dest: string) => void = () => {}, age = 60_000) {
      const w = world({ repository: mk().repo });
      const { root, dest } = await syntheticExport();
      mutate(dest);
      const m = writerCheckpoint(bind(root, dest, { now: () => AT + age }));
      const deps = { ...w.deps, methods: { ...METHODS, "writer-checkpoint": m } };
      w.deps.repository.init();
      const res = capture({ plan: plan(root, IDS), allow: IDS, staging: w.staging, state: w.state, limits: w.request([]).limits }, deps);
      return { w, res, root, dest, repository: deps.repository };
    }
    it("stores, restores verified, and the three documents are identical", async () => {
      const { w, res, repository, dest } = await run();
      expect(res).toMatchObject({ outcome: "stored" });
      const point = (res as { point: string }).point;
      const target = join(tempDir(), "restored");
      expect(restoreSet({ fs: realCaptureFs, repository }, point, target)).toEqual({ outcome: "verified" });
      const docs = IDS.map((id) => readFileSync(join(target, "data", id, "checkpoint.json")));
      expect(docs[1]).toEqual(docs[0]); expect(docs[2]).toEqual(docs[0]);
      expect(docs[0]).toEqual(readFileSync(join(dest, "checkpoint.json")));
      void w;
    }, 120_000);
    for (const [label, mutate, age] of [
      ["removed", (d: string) => rmSync(join(d, "checkpoint.json")), 60_000],
      ["altered by one byte", (d: string) => flip(d), 60_000],
      ["older than max_age_s", () => {}, 7200_000],
    ] as const) it(`stores nothing when the document is ${label}`, async () => {
      const { res, repository } = await run(mutate, age);
      expect(res).toMatchObject({ outcome: "failed", reasons: ["snapshot-invalid"] });
      expect(repository.points()).toMatchObject({ points: [] });
    }, 120_000);
  });
}
ac7("test-only backend", () => ({ repo: world().repo }));
describeRestic("spec 457 AC-7: on the pinned Restic", (bin) => {
  ac7("restic", () => ({ repo: rig(bin).repo }));
});
