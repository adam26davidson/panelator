// Spec 465 AC-18: what goes wrong is exercised, on both backends. No check runs on a failed tree.
import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { MANIFEST_FORMAT, manifestText, type Manifest } from "../src/manifest.ts";
import { sqliteCheck } from "../src/drill-checks.ts";
import { readRestoredDatabase } from "../src/method-sqlite-online.ts";
import { runDrill, type Check } from "../src/drill.ts";
import { realCaptureFs } from "../src/capture-fs.ts";
import type { Repository } from "../src/repository.ts";
import { catalogOf, captureAt, drill, onBothBackends, protect, recorder, request, wrap, worldOn, type Backend, POLICY, stepClock, NOW } from "./drill-helpers.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { hooked } from "./method-helpers.ts";
import type { World } from "./capture-helpers.ts";

afterEach(cleanTemp);
const T = 180_000;
const CAT = catalogOf([protect("alpha-files")]);
const AT = ["2026-03-02T08:00:00Z", "2026-03-02T09:00:00Z", "2026-03-02T10:00:00Z"];
const FILE = "data/alpha-files/0/a.txt";
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");

function put(w: World, n: number): void {
  const d = join(w.src, "files");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "a.txt"), `content ${n}\n`.repeat(40));
  writeFileSync(join(d, `n${n}.txt`), `only in point ${n} ${Math.random()}`);
}
/** Two points; the newest is the one a wrapper alters. */
function two(b: Backend): World {
  const w = worldOn(b.repo);
  put(w, 1); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[1]!);
  put(w, 2); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[2]!);
  return w;
}
/** Applies `alter` to the first restore only. */
const once = (real: Repository, alter: (target: string) => void) => { let n = 0; return wrap(real, { afterRestore: (_p, t) => { if (n++ === 0) alter(t); } }); };

async function expectFallback(b: Backend, alter: (target: string) => void, codes: string[]): Promise<void> {
  two(b);
  const seen = recorder("noop");
  const sets: string[] = [];
  const spy: Check = { name: "spy", applies: () => true, run: (ctx) => { sets.push(ctx.set); return { status: "passed", codes: [] }; } };
  const r = await drill(once(b.again(), alter), CAT, [seen, spy]);
  expect(r.outcome).toBe("fallback");
  expect(r.used_rank).toBe(1);
  for (const c of codes) { expect(r.attempts[0]!.codes).toHaveProperty(c); expect(r.gaps.map((g) => g.code)).toContain(c); }
  expect(sets).toHaveLength(1);
  expect(sets[0]!.endsWith("attempt-1")).toBe(true);
  expect(seen.ran).toEqual(["alpha-files"]);
  const none = await drill(once(b.again(), alter), CAT, [seen], { max_fallback: 0 });
  expect(none.outcome).toBe("failed");
  expect(seen.ran).toEqual(["alpha-files"]);
  expect(none.datasets[0]!.state).toBe("not-restored");
}

onBothBackends("spec 465 AC-18: damage", (make) => {
  it("corrupt repository data: integrity is not ok, then a fallback, or a failure without one", async () => {
    const b = make();
    const w = worldOn(b.repo);
    put(w, 1); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[1]!);
    put(w, 2); b.mark(); captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }], AT[2]!);
    b.damageSinceMark();
    const repo = (): Repository => b.name === "reference" ? wrap(b.again(), { verify: () => ({ outcome: "failed" }) }) : b.again();
    const sets: string[] = [];
    const spy: Check = { name: "spy", applies: () => true, run: (ctx) => { sets.push(ctx.set); return { status: "passed", codes: [] }; } };
    const fb = await drill(repo(), CAT, [spy], { max_fallback: 1 });
    expect(sets).toHaveLength(1);
    expect(sets[0]!.endsWith("attempt-1")).toBe(true);
    expect(fb.integrity).not.toBe("ok");
    expect(fb.outcome).toBe("fallback");
    expect(fb.gaps.map((g) => g.code)).toContain("repository-unhealthy");
    const noneSeen = recorder("noop");
    const none = await drill(repo(), CAT, [noneSeen], { max_fallback: 0 });
    expect(none.outcome).toBe("failed");
    expect(noneSeen.ran).toEqual([]);
    expect(none.integrity).not.toBe("ok");
  }, T);

  it("corrupt restored file: digest-mismatch, then fallback", async () => {
    await expectFallback(make(), (t) => appendFileSync(join(t, FILE), "x"), ["digest-mismatch"]);
  }, T);
  it("missing file and extra file: missing-file, extra-file", async () => {
    await expectFallback(make(), (t) => rmSync(join(t, FILE)), ["missing-file"]);
    await expectFallback(make(), (t) => writeFileSync(join(t, "data", "alpha-files", "0", "extra.txt"), "x"), ["extra-file"]);
  }, T);
  it("unsafe entry: a link leaving the target is never read or changed", async () => {
    const outside = join(tempDir(), "outside.txt");
    writeFileSync(outside, "SENTINEL");
    const b = make();
    two(b);
    const opened: string[] = [];
    const fs = hooked((name, args) => { if (name === "openRead" || name === "readFile") opened.push(String(args[0])); });
    const sets: string[] = [];
    const spy: Check = { name: "spy", applies: () => true, run: (ctx) => { sets.push(ctx.set); return { status: "passed", codes: [] }; } };
    const r = await drill(once(b.again(), (t) => symlinkSync(outside, join(t, "data", "alpha-files", "0", "link"))), CAT, [spy], {}, { fs });
    expect(sets).toHaveLength(1);
    expect(sets[0]!.endsWith("attempt-1")).toBe(true);
    expect(r.outcome).toBe("fallback");
    expect(r.attempts[0]!.codes).toHaveProperty("unsafe-entry");
    expect(opened.some((p) => p === outside || p.endsWith("/link"))).toBe(false);
    expect(readFileSync(outside, "utf8")).toBe("SENTINEL");
  }, T);
});

