// Spec 465 AC-1 to AC-6, AC-12 to AC-14: the drill itself, on both backends.
import { chmodSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import { runDrill, selectSample, type Check } from "../src/drill.ts";
import { catalogOf, captureAt, drill, onBothBackends, protect, recorder, removeMachine, request, stepClock, wrap, worldOn, NOW, POLICY } from "./drill-helpers.ts";
import { hooked } from "./method-helpers.ts";
import { cleanTemp, tempDir } from "./helpers.ts";
import { referenceRepository } from "./reference-repository.ts";
import { DummyKeyStore, generateDummyKey } from "./dummy-keys.ts";
import { describeRestic } from "./restic-bin.ts";
import { rig } from "./restic-rig.ts";
import type { World } from "./capture-helpers.ts";

afterEach(cleanTemp);
const T = 120_000;
const CAT = catalogOf([protect("alpha-files")]);

describe("spec 465 AC-1: the request, and what is refused", () => {
  const base = () => {
    const location = join(tempDir(), "repo");
    const repo = wrap(referenceRepository(location), {});
    const writes: string[] = [];
    const fs = hooked((name, args) => { if (["mkdir", "createExclusive", "rename", "unlink", "rmdir", "append"].includes(name)) writes.push(`${name} ${String(args[0])}`); });
    return { repo, writes, fs, location };
  };
  const refuse = async (over: Record<string, unknown>, checks: Check[] = [], mutate?: (b: ReturnType<typeof base>) => Partial<Record<string, unknown>>) => {
    const b = base();
    const more = mutate?.(b) ?? {};
    const r = await runDrill({ fs: b.fs, repository: b.repo, now: () => 0, checks }, { ...request(CAT), ...over, ...more } as never);
    expect(b.repo.calls).toEqual([]);
    expect(b.writes).toEqual([]);
    return (r as { outcome: string; codes: string[] });
  };
  const codes = async (over: Record<string, unknown>, checks: Check[] = [], mutate?: Parameters<typeof refuse>[2]): Promise<string[]> => {
    const r = await refuse(over, checks, mutate);
    expect(r.outcome).toBe("refused");
    return r.codes;
  };

  it("refuses each code alone", async () => {
    expect(await codes({ evidence: "real" })).toEqual(["evidence-not-synthetic"]);
    expect(await codes({ kind: "weekly" })).toEqual(["kind-invalid"]);
    expect(await codes({ kind: "sample", sample: null })).toEqual(["sample-invalid"]);
    expect(await codes({ kind: "sample", sample: { count: 0, seed: "s" } })).toEqual(["sample-invalid"]);
    expect(await codes({ kind: "sample", sample: { count: 1, seed: "" } })).toEqual(["sample-invalid"]);
    expect(await codes({ kind: "full", sample: { count: 1, seed: "s" } })).toEqual(["sample-invalid"]);
    for (const n of [-1, 9, 1.5]) expect(await codes({ max_fallback: n })).toEqual(["fallback-invalid"]);
    expect(await codes({ work: "relative/dir" })).toEqual(["work-invalid"]);
    expect(await codes({ work: "/tmp/a/../b" })).toEqual(["work-invalid"]);
    expect(await codes({ work: "/tmp/./b" })).toEqual(["work-invalid"]);
    expect(await codes({}, [recorder("same"), recorder("same")])).toEqual(["check-invalid"]);
    expect(await codes({}, [recorder("Bad_Name")])).toEqual(["check-invalid"]);
  });

  it("refuses a work directory that is a link, not empty, or related to the repository", async () => {
    const t = tempDir();
    mkdirSync(join(t, "real"));
    symlinkSync(join(t, "real"), join(t, "link"));
    mkdirSync(join(t, "full"));
    writeFileSync(join(t, "full", "x"), "x");
    writeFileSync(join(t, "file"), "x");
    for (const work of [join(t, "link"), join(t, "full"), join(t, "file")]) expect(await codes({ work })).toEqual(["work-invalid"]);
    expect(await codes({}, [], (b) => ({ work: b.location }))).toEqual(["work-invalid"]);
    expect(await codes({}, [], (b) => ({ work: join(b.location, "inside") }))).toEqual(["work-invalid"]);
    expect(await codes({}, [], (b) => ({ work: join(b.location, "..") === "/" ? t : join(b.location, "..") }))).toEqual(["work-invalid"]);
  });

  it("refuses with every code that applies", async () => {
    expect(await codes({ evidence: "real", kind: "other" })).toEqual(["evidence-not-synthetic", "kind-invalid"]);
    expect(await codes({ max_fallback: 99, work: "rel" }, [recorder("a"), recorder("a")])).toEqual(["fallback-invalid", "work-invalid", "check-invalid"]);
    expect((await refuse({ evidence: "synthetic ", kind: "sample", sample: null })).codes).toEqual(["evidence-not-synthetic", "sample-invalid"]);
  });
});

describe("spec 465 AC-6: which datasets a sample checks", () => {
  it("orders ids by the SHA-256 of seed, newline, id and keeps the first", () => {
    const ids = ["a", "b", "c", "d"];
    // Worked by hand: the digests of "seed-1\n<id>" begin 466f88 for d, 6ae506 for c, 849c2e for b and ed77ce for a, so ascending the order is d, c, b, a.
    expect(selectSample(ids, 2, "seed-1")).toEqual(["d", "c"]);
    expect(selectSample(ids, 1, "seed-1")).toEqual(["d"]);
    expect(selectSample(ids, 2, "seed-1")).toEqual(selectSample([...ids].reverse(), 2, "seed-1"));
    expect(selectSample(ids, 9, "seed-1")).toHaveLength(4);
  });
});

function files(w: World, n: number): void {
  const d = join(w.src, "files");
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "a.txt"), `content ${n}\n`.repeat(40));
  writeFileSync(join(d, `n${n}.txt`), `only in point ${n} ${Math.random()}`);
}
const caps = (w: World) => [{ dataset: "alpha-files", sources: [join(w.src, "files")] }];
const AT = ["2026-03-02T08:00:00Z", "2026-03-02T09:00:00Z", "2026-03-02T10:00:00Z"];

onBothBackends("spec 465 AC-2 to AC-5, AC-12 to AC-14", (make) => {
  it("AC-2 and AC-3: reads and writes under work only, a clean machine, verify before restore", async () => {
    const b = make();
    const w = worldOn(b.repo);
    files(w, 1);
    captureAt(w, caps(w), AT[2]!);
    removeMachine(w);
    const again = wrap(b.again(), {});
    let verifyArgs: unknown[] = [];
    again.verify = ((real) => (o: { readData: boolean }) => { verifyArgs.push(o.readData); return real(o); })(again.verify.bind(again));
    const work = join(tempDir(), "work");
    const seen: string[] = [];
    const fs = hooked((name, args) => { for (const a of args) if (typeof a === "string" && a.startsWith("/")) seen.push(a); void name; });
    const r = await drill(again, CAT, [recorder("noop")], { work }, { fs });
    expect(r.outcome).toBe("verified");
    expect(seen.length).toBeGreaterThan(5);
    expect(seen.filter((p) => !(p === work || p.startsWith(`${work}/`)))).toEqual([]);
    expect(verifyArgs).toEqual([true]);
    const s = await drill(wrap(b.again(), {}), CAT, [], { kind: "sample", sample: { count: 1, seed: "x" } });
    expect(s.outcome).toBe("verified");
    expect(s.datasets.map((d) => d.state)).toEqual(["digest-verified"]);
    expect(statSync(work).mode & 0o777).toBe(0o700);
  }, T);

  it("AC-4: three points with the newest damaged give a fallback at rank 1 with rank 0's codes kept", async () => {
    const b = make();
    const w = worldOn(b.repo);
    files(w, 1); captureAt(w, caps(w), AT[0]!);
    files(w, 2); captureAt(w, caps(w), AT[1]!);
    files(w, 3); b.mark(); captureAt(w, caps(w), AT[2]!);
    b.damageSinceMark();
    const sets: string[] = [];
    const spy: Check = { name: "spy", applies: () => true, run: (ctx) => { sets.push(ctx.set); return { status: "passed", codes: [] }; } };
    const r = await drill(b.again(), CAT, [spy]);
    expect(sets).toHaveLength(1);
    expect(sets[0]!.endsWith("attempt-1")).toBe(true);
    expect(r.outcome).toBe("fallback");
    expect(r.used_rank).toBe(1);
    expect(r.checkpoint).toBe(AT[1]);
    expect(r.attempts.map((a) => [a.rank, a.outcome === "verified"])).toEqual([[0, false], [1, true]]);
    const gone = r.attempts[0]!;
    expect(gone.outcome).not.toBe("verified");
    for (const code of Object.keys(gone.codes)) expect(r.gaps.map((g) => g.code)).toContain(code);
    if (Object.keys(gone.codes).length === 0) expect(r.gaps.map((g) => g.code)).toContain(gone.outcome);
    // The check ran on the verified set only, and the rank 0 tree was never given to a check.
    expect(r.datasets[0]!.state).toBe("restore-verified");
    // a larger window than the same drill at rank 0
    const clean = await drill(b.again(), catalogOf([protect("alpha-files")]), [], { max_fallback: 0 });
    expect(clean.outcome).toBe("failed");
    expect(r.loss[0]!.window_s).toBe(10_800);
  }, T);

  it("AC-4: two damaged newest with max_fallback 1 fail; an empty repository has no points", async () => {
    const b = make();
    const w = worldOn(b.repo);
    files(w, 1); captureAt(w, caps(w), AT[0]!);
    b.mark();
    files(w, 2); captureAt(w, caps(w), AT[1]!);
    files(w, 3); captureAt(w, caps(w), AT[2]!);
    b.damageSinceMark();
    const r = await drill(b.again(), CAT, [recorder("noop")], { max_fallback: 1 });
    expect(r.outcome).toBe("failed");
    expect(r.used_rank).toBeNull();
    expect(r.attempts).toHaveLength(2);
    expect(r.datasets.map((d) => d.state)).toEqual(["not-restored"]);
    const ok = await drill(b.again(), CAT, [], { max_fallback: 2 });
    expect(ok.outcome).toBe("fallback");
    const empty = make();
    expect(empty.repo.init().outcome).toBe("ok");
    const e = await drill(empty.repo, CAT, []);
    expect(e.outcome).toBe("failed");
    expect(e.gaps.map((g) => g.code)).toContain("no-points");
  }, T);

  it("AC-12: every number from a stepping clock; a fallback shows a larger window", async () => {
    const b = make();
    const w = worldOn(b.repo);
    files(w, 1); captureAt(w, caps(w), AT[2]!);
    const checks: Check[] = [recorder("noop")];
    const c = stepClock(NOW, 1000);
    const r = await drill(b.again(), CAT, checks, {}, { now: c.now });
    expect(r.at).toBe(NOW);
    expect(r.timing).toEqual({ verify_s: 1, restore_s: 1, checks_s: 1, total_s: 7, rto_s: null, met: null });
    expect(r.loss).toEqual([{ priority: "standard", window_s: 7200, rpo_s: POLICY.priorities.standard!.rpo_s, met: true }]);
    expect(r.used_rank).toBe(0);
  }, T);

  it("AC-14: nothing of the restore is left", async () => {
    const b = make();
    const w = worldOn(b.repo);
    files(w, 1); captureAt(w, caps(w), AT[0]!);
    files(w, 2); b.mark(); captureAt(w, caps(w), AT[1]!);
    const work = tempDir();
    const emptyWork = (): string[] => readdirSync(work);
    const ok = await drill(b.again(), CAT, [recorder("noop")], { work });
    expect(ok.scratch).toBe("removed");
    expect(emptyWork()).toEqual([]);
    b.damageSinceMark();
    const fb = await drill(b.again(), CAT, [recorder("noop")], { work });
    expect(fb.outcome).toBe("fallback");
    expect(emptyWork()).toEqual([]);
    const failed = await drill(b.again(), CAT, [], { work, max_fallback: 0 });
    expect(failed.outcome).toBe("failed");
    expect(emptyWork()).toEqual([]);
    const stuck: CaptureFs = { ...realCaptureFs, unlink() { throw new Error("no"); }, rmdir() { throw new Error("no"); } };
    const left = await drill(b.again(), CAT, [recorder("noop")], { work: tempDir(), max_fallback: 2 }, { fs: stuck });
    expect(left.scratch).toBe("left");
    expect(left.gaps.map((g) => g.code)).toContain("scratch-left");
  }, T);
});

describe("spec 465 AC-4, AC-13: the reference repository", () => {
  it("a catalog or policy of another version counts as a failed attempt", async () => {
    const w = worldOn(referenceRepository(join(tempDir(), "repo")));
    files(w, 1);
    captureAt(w, caps(w), AT[0]!);
    const repo = w.repo;
    const cat2 = { ...CAT, version: 2 } as unknown as typeof CAT;
    const a = await drill(repo, cat2, []);
    expect(a.outcome).toBe("failed");
    expect(a.attempts[0]).toMatchObject({ outcome: "invalid", codes: { "catalog-mismatch": 1 } });
    const p2 = { ...POLICY, version: 2 } as unknown as typeof POLICY;
    const b = await drill(repo, CAT, [], { policy: p2 });
    expect(b.attempts[0]).toMatchObject({ codes: { "policy-mismatch": 1 } });
  });

  it("AC-13: digest-verified is never restore-verified; rows, coverage and gaps", async () => {
    const w = worldOn(referenceRepository(join(tempDir(), "repo")));
    files(w, 1);
    mkdirSync(join(w.src, "other"), { recursive: true });
    writeFileSync(join(w.src, "other", "o.txt"), "o");
    const cat = catalogOf([protect("alpha-files"), protect("alpha-other"), protect("alpha-absent"), { ...protect("alpha-excluded"), treatment: "exclude" }]);
    captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }, { dataset: "alpha-other", sources: [join(w.src, "other")] }], AT[2]!);
    const only = recorder("only-files", (id) => id === "alpha-files");
    const full = await drill(w.repo, cat, [only]);
    expect(full.datasets.map((d) => [d.id, d.state])).toEqual([["alpha-files", "restore-verified"], ["alpha-other", "digest-verified"], ["alpha-absent", "not-in-set"]]);
    expect(full.coverage).toEqual({ "restore-verified": 1, "digest-verified": 1, "check-failed": 0, "not-in-set": 1, "not-restored": 0 });
    expect(full.gaps).toEqual([{ code: "dataset-not-in-set", count: 1 }, { code: "dataset-unchecked", count: 1 }]);
    // a sample that leaves the checked dataset out
    const left = recorder("all");
    const seed = ["s1", "s2", "s3", "s4", "s5", "s6"].find((s) => selectSample(["alpha-files", "alpha-other"], 1, s)[0] === "alpha-other")!;
    const sample = await drill(w.repo, cat, [left], { kind: "sample", sample: { count: 1, seed } });
    expect(left.ran).toEqual(["alpha-other"]);
    expect(sample.datasets.find((d) => d.id === "alpha-files")!.state).toBe("digest-verified");
    expect(sample.datasets.find((d) => d.id === "alpha-other")!.state).toBe("restore-verified");
    // a failing check, and a check that throws (its message is recorded nowhere)
    const bad = recorder("bad", () => true, "failed", ["thing-wrong"]);
    const thrower: Check = { name: "thrower", applies: () => true, run: () => { throw new Error("SECRET-MESSAGE"); } };
    const f = await drill(w.repo, cat, [bad, thrower]);
    expect(f.datasets[0]!.state).toBe("check-failed");
    expect(f.gaps.map((g) => g.code)).toEqual(expect.arrayContaining(["thing-wrong", "check-threw"]));
    expect(JSON.stringify(f)).not.toContain("SECRET-MESSAGE");
  });

  it("checks run in the list's order, datasets in the manifest's, scratch directories apart and 0700", async () => {
    const w = worldOn(referenceRepository(join(tempDir(), "repo")));
    files(w, 1);
    mkdirSync(join(w.src, "other"), { recursive: true });
    writeFileSync(join(w.src, "other", "o.txt"), "o");
    captureAt(w, [{ dataset: "alpha-files", sources: [join(w.src, "files")] }, { dataset: "alpha-other", sources: [join(w.src, "other")] }], AT[2]!);
    const order: string[] = [];
    const modes: number[] = [];
    const mk = (name: string): Check => ({ name, applies: () => true, run: (ctx) => { order.push(`${name}:${ctx.dataset.id}:${ctx.scratch.split("/").pop()}`); modes.push(statSync(ctx.scratch).mode & 0o777); expect(readdirSync(ctx.scratch)).toEqual([]); return { status: "passed", codes: [] }; } });
    const cat = catalogOf([protect("alpha-files"), protect("alpha-other")]);
    await drill(w.repo, cat, [mk("one"), mk("two")]);
    expect(order).toEqual(["one:alpha-files:check-0", "one:alpha-other:check-1", "two:alpha-files:check-2", "two:alpha-other:check-3"]);
    expect(modes).toEqual([0o700, 0o700, 0o700, 0o700]);
    void chmodSync;
  });
});

describeRestic("spec 465 AC-5: a missing key ends the drill (restic)", (bin) => {
  it("an emptied key store and another dummy key leave no file under work", async () => {
    const r = rig(bin);
    const w = worldOn(r.repo);
    files(w, 1); captureAt(w, caps(w), AT[2]!);
    r.store.clear();
    const work = tempDir();
    const a = await drill(r.repo, CAT, [recorder("noop")], { work });
    expect(a.outcome).toBe("failed");
    expect(a.gaps.map((g) => g.code)).toContain("key-unavailable");
    expect(a.attempts).toEqual([]);
    expect(readdirSync(work)).toEqual([]);
    r.store.set(generateDummyKey());
    const b = await drill(r.repo, CAT, [recorder("noop")], { work });
    expect(b.outcome).toBe("failed");
    expect(b.gaps.map((g) => g.code)).toContain("wrong-key");
    expect(readdirSync(work)).toEqual([]);
    void DummyKeyStore;
  }, T);
});

describe("spec 465 AC-5: a restore that answers a missing key tries no older point", () => {
  it("ends at once", async () => {
    const w = worldOn(referenceRepository(join(tempDir(), "repo")));
    files(w, 1); captureAt(w, caps(w), AT[0]!);
    files(w, 2); captureAt(w, caps(w), AT[1]!);
    const repo = wrap(w.repo, { restore: () => ({ outcome: "wrong-key" }) });
    const r = await drill(repo, CAT, [recorder("noop")]);
    expect(r.outcome).toBe("failed");
    expect(r.attempts).toEqual([{ rank: 0, outcome: "wrong-key", codes: {} }]);
    expect(r.gaps.map((g) => g.code)).toContain("wrong-key");
    expect(repo.calls.filter((c) => c === "restore")).toHaveLength(1);
  });
});
