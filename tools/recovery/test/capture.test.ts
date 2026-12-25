// Spec 449 AC-6, AC-10 to AC-16 on the reference repository, with injected clock, ids, headroom and liveness.
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { realCaptureFs, type CaptureFs } from "../src/capture-fs.ts";
import { capture, restoreSet, type CaptureResult } from "../src/capture.ts";
import { missingReferences, parseManifest } from "../src/manifest.ts";
import type { Repository } from "../src/repository.ts";
import { lastSuccess, parseRunLog } from "../src/schedule.ts";
import { LIMITS, planOf, world, type CapSpec, type World } from "./capture-helpers.ts";
import { cleanTemp } from "./helpers.ts";
import { hooked } from "./method-helpers.ts";

afterEach(cleanTemp);
const sha = (b: Buffer | string): string => createHash("sha256").update(b).digest("hex");
const ls = (d: string): string[] => readdirSync(d).sort();
/** Every entry under a directory with its kind and, for a file, its bytes' digest: what "byte for byte as they were" compares. */
const tree = (d: string, rel = "", out: Record<string, string> = {}): Record<string, string> => {
  for (const e of readdirSync(join(d, rel), { withFileTypes: true })) {
    const r = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) { out[r] = "dir"; tree(d, r, out); } else out[r] = e.isFile() ? sha(readFileSync(join(d, r))) : "other";
  }
  return out;
};
const log = (w: World) => parseRunLog(readFileSync(join(w.state, "runs.jsonl"), "utf8")).lines;
const simple = (w: World, name = "alpha"): CapSpec => { mkdirSync(join(w.src, name), { recursive: true }); writeFileSync(join(w.src, name, "f.txt"), `${name}-data`); return { dataset: name, sources: [join(w.src, name)] }; };
const must = (r: CaptureResult): Exclude<CaptureResult, { outcome: "refused" | "overlap" }> => { if (r.outcome === "refused" || r.outcome === "overlap") throw new Error(r.outcome); return r; };

describe("spec 449 AC-6: what authorizes a copy", () => {
  const cases: Array<[string, (w: World, caps: CapSpec[]) => Record<string, unknown>]> = [
    ["plan-invalid", (w, c) => ({ plan: planOf(c, { authorizes: "everything" }) })],
    ["evidence-not-fresh", (w, c) => ({ plan: planOf(c, { evidence: { status: "stale" } }) })],
    ["nothing-allowed", () => ({ allow: [] })],
    ["not-in-plan", (w, c) => ({ allow: [c[0]!.dataset, "zzz"] })],
    ["dependency-not-allowed", (w, c) => ({ plan: planOf([{ ...c[0]!, depends_on: ["beta"] }, c[1]!]), allow: [c[0]!.dataset] })],
    ["secret-dataset", (w, c) => ({ plan: planOf([{ ...c[0]!, privacy: "secret" }]) })],
    ["method-unavailable", (w, c) => { const p = planOf(c) as any; p.captures[0].snapshot = "git-bundle"; return { plan: p }; }],
    ["contract-mismatch", (w, c) => { const p = planOf(c) as any; p.captures[0].contract.consistency = "other"; return { plan: p }; }],
    ["path-invalid", () => ({ staging: "relative/staging" })],
    ["path-overlap", (w) => { mkdirSync(join(w.src, "alpha", "inside")); return { staging: join(w.src, "alpha", "inside") }; }],
    ["path-is-link", (w) => { symlinkSync(w.staging, join(w.base, "ln")); return { staging: join(w.base, "ln") }; }],
    ["limits-invalid", () => ({ limits: { ...LIMITS, file_attempts: 0 } })],
  ];
  it.each(cases)("refuses %s alone, having read no source and created nothing", (code, mut) => {
    const calls: string[] = [];
    const w = world({ fs: hooked((name, args) => { calls.push(`${name} ${String(args[0])}`); }) });
    const caps = [simple(w, "alpha"), simple(w, "beta")];
    const req = { ...w.request(caps, ["alpha"]), ...mut(w, caps) } as ReturnType<World["request"]>;
    const r = capture(req, w.deps);
    expect(r).toEqual({ outcome: "refused", reasons: [code] });
    expect(calls.filter((c) => c.includes(w.src))).toEqual([]);
    expect(ls(w.staging)).toEqual(code === "path-is-link" ? [] : []);
    expect(ls(w.state)).toEqual([]);
    expect(w.repo.calls).toEqual(["init"]);
  });
  it("reports every code that holds, in order", () => {
    const w = world();
    const caps = [simple(w)];
    const r = capture({ plan: planOf(caps, { authorizes: "x" }), allow: [], staging: "rel", state: w.state, limits: { ...LIMITS, max_depth: -1 } }, w.deps);
    expect(r).toEqual({ outcome: "refused", reasons: ["plan-invalid", "path-invalid", "limits-invalid"] });
  });
  it("copies only datasets that are in the plan and allowed, in the plan's order", () => {
    const w = world();
    const caps = [simple(w, "alpha"), simple(w, "beta"), simple(w, "gamma")];
    const r = must(capture(w.request(caps, ["gamma", "alpha"]), w.deps));
    expect(r.outcome).toBe("stored");
    expect(log(w)[0]!.dataset_ids).toEqual(["alpha", "gamma"]);
  });
});

describe("spec 449 AC-3: what a capture touches", () => {
  it("writes only under the staging and the state, and reads only sources, staging and state", () => {
    const writes: string[] = [];
    const reads: string[] = [];
    let w!: World;
    const W = ["createExclusive", "mkdir", "unlink", "rmdir", "append"];
    const R = ["lstat", "readdir", "openRead", "readFile"];
    const fs = hooked((name, args) => {
      if (W.includes(name)) writes.push(String(args[0]));
      if (name === "rename") writes.push(String(args[0]), String(args[1]));
      if (R.includes(name)) reads.push(String(args[0]));
    });
    w = world({ fs });
    const caps = [simple(w, "alpha")];
    must(capture(w.request(caps), w.deps));
    expect(writes.length).toBeGreaterThan(5);
    for (const p of writes) expect(p.startsWith(w.staging) || p.startsWith(w.state), p).toBe(true);
    for (const p of reads) expect(p.startsWith(w.staging) || p.startsWith(w.state) || p.startsWith(join(w.src, "alpha")), p).toBe(true);
  });
});

describe("spec 449 AC-10 and AC-15: whole or nothing, and the run log", () => {
  it("stores nothing when one dataset fails, and does not advance last success", () => {
    const w = world();
    const a = simple(w, "alpha");
    const c = simple(w, "gamma");
    const caps = [a, { dataset: "beta", sources: [join(w.src, "missing")] }, c];
    const r = must(capture(w.request(caps), w.deps));
    expect(r).toMatchObject({ outcome: "failed", reasons: ["source-missing"], point: null, bytes_added: null, next_check_at: null });
    const pts = w.repo.points();
    expect(pts.outcome === "ok" && pts.points).toEqual([]);
    expect(lastSuccess(log(w), "alpha")).toBeNull();
    expect(ls(w.staging)).toEqual([]);
  });
  it("writes one line per outcome and returns it without the dataset ids", () => {
    const w = world();
    const caps = [simple(w, "alpha")];
    const stored = must(capture(w.request(caps), w.deps));
    w.headroom.next = () => ({ decision: "defer", reasons: ["volume-low"], next_check_at: "2026-03-01T13:00:00Z" });
    const deferred = must(capture(w.request(caps), w.deps));
    w.headroom.next = () => ({ decision: "proceed", reasons: [], next_check_at: null });
    w.repo.failNext = ["wrong-key"];
    const sf = must(capture(w.request(caps), w.deps));
    const lines = log(w);
    expect(lines.map((l) => l.outcome)).toEqual(["stored", "deferred", "store-failed"]);
    expect(stored).toMatchObject({ outcome: "stored", checkpoint: "2026-03-01T12:00:00Z", reasons: [], files: 1, bytes: 10 });
    expect(stored.point).toMatch(/^[0-9a-f]{64}$/);
    expect(deferred).toMatchObject({ outcome: "deferred", reasons: ["volume-low"], next_check_at: "2026-03-01T13:00:00Z", point: null, bytes_added: null });
    expect(sf).toMatchObject({ outcome: "store-failed", reasons: ["wrong-key"] });
    expect(lines.map((l) => { const { dataset_ids, ...rest } = l; return rest; })).toEqual([stored, deferred, sf]);
    expect(lines[0]!.dataset_ids).toEqual(["alpha"]);
    for (const r of [stored, deferred, sf]) expect(JSON.stringify(r)).not.toMatch(/alpha|\/src|\/staging/);
    expect(statSync(join(w.state, "runs.jsonl")).mode & 0o777).toBe(0o600);
    expect(lastSuccess(lines, "alpha")).toBe("2026-03-01T12:00:00Z");
    expect(ls(w.state)).toEqual(["runs.jsonl"]);
  });
  it("skips and counts a torn last line and a line that does not parse", () => {
    const w = world();
    must(capture(w.request([simple(w)]), w.deps));
    const text = readFileSync(join(w.state, "runs.jsonl"), "utf8");
    const p = parseRunLog(`${text}not json\n${text.trim().slice(0, 40)}`);
    expect(p.skipped).toBe(2);
    expect(p.lines).toHaveLength(1);
    expect(lastSuccess(p.lines, "alpha")).not.toBeNull();
    expect(lastSuccess(p.lines, "other")).toBeNull();
  });
  it("ends failed with scratch-limit and staging-write-failed, leaving sources untouched and staging empty", () => {
    for (const [limits, want] of [[{ max_scratch_bytes: 150_000 }, "scratch-limit"], [{ max_scratch_inodes: 6 }, "scratch-limit"]] as const) {
      const w = world();
      mkdirSync(join(w.src, "big"));
      for (const n of ["a", "b", "c"]) writeFileSync(join(w.src, "big", n), n.repeat(100_000));
      const before = tree(w.src);
      const r = must(capture(w.request([{ dataset: "big", sources: [join(w.src, "big")] }], undefined, { limits: { ...LIMITS, ...limits } }), w.deps));
      expect(r).toMatchObject({ outcome: "failed", reasons: [want] });
      expect(ls(w.staging)).toEqual([]);
      expect(readFileSync(join(w.src, "big", "a"), "utf8")).toBe("a".repeat(100_000));
      expect(tree(w.src)).toEqual(before);
    }
    let armed = false;
    const w = world({ fs: hooked((name, a) => { if (name === "createExclusive" && String(a[0]).includes("/staging/")) armed = true; if (armed && name === "write") throw Object.assign(new Error("full"), { code: "ENOSPC" }); }) });
    const caps = [simple(w)];
    const before = tree(w.src);
    expect(Object.keys(before)).toEqual(["alpha", "alpha/f.txt"]);
    const r = must(capture(w.request(caps), w.deps));
    expect(r).toMatchObject({ outcome: "failed", reasons: ["staging-write-failed"] });
    expect(ls(w.staging)).toEqual([]);
    expect(tree(w.src)).toEqual(before);
  });
});

describe("spec 449 AC-12: staging and storage pressure", () => {
  it("defers at each of the three places and stores nothing", () => {
    for (const at of [1, 2, 3]) {
      const w = world();
      const caps = [simple(w, "alpha"), simple(w, "beta")];
      const before = tree(w.src);
      expect(Object.keys(before)).toHaveLength(4);
      let n = 0;
      w.headroom.next = () => (++n === at ? { decision: "defer", reasons: ["volume-low", "x"], next_check_at: "2026-03-02T00:00:00Z" } : { decision: "proceed", reasons: [], next_check_at: null });
      const r = must(capture(w.request(caps), w.deps));
      expect(r).toMatchObject({ outcome: "deferred", reasons: ["volume-low", "x"], next_check_at: "2026-03-02T00:00:00Z" });
      expect(w.repo.calls).toEqual(["init"]);
      expect(ls(w.staging)).toEqual([]);
      expect(tree(w.src)).toEqual(before);
    }
  });
  it("creates the run's staging with modes 0700 and 0600 and a marker, and removes nothing else", () => {
    const modes: Array<[string, number]> = [];
    const w = world({ fs: hooked((name, args) => { if (name === "createExclusive" || name === "mkdir") modes.push([name, 0]); void args; }) });
    mkdirSync(join(w.staging, "other"));
    mkdirSync(join(w.staging, `run-${"a".repeat(32)}`));
    mkdirSync(join(w.staging, "keep"));
    writeFileSync(join(w.staging, "keep", ".panelator-recovery-staging"), "");
    let during: string[] = [];
    const orig = w.repo.store;
    w.repo.store = (dir, tag) => {
      const root = join(dir, "..");
      during = [statSync(root).mode & 0o777, statSync(dir).mode & 0o777, statSync(join(root, ".panelator-recovery-staging")).mode & 0o777, statSync(join(dir, "manifest.json")).mode & 0o777].map(String);
      return orig(dir, tag);
    };
    must(capture(w.request([simple(w)]), w.deps));
    expect(during).toEqual([0o700, 0o700, 0o600, 0o600].map(String));
    expect(ls(w.staging)).toEqual(["keep", "other", `run-${"a".repeat(32)}`]);
  });
});

describe("spec 449 AC-13: runs are serialized", () => {
  it("returns overlap for a second capture started inside a method, having done nothing", () => {
    let w!: World;
    let inner: CaptureResult | null = null;
    let seen: string[] = [];
    let fired = false;
    const fs = hooked((name, args) => {
      if (name === "read" && !fired) {
        fired = true;
        const before = w.repo.calls.length;
        const d2 = { ...w.deps, fs: realCaptureFs, isAlive: () => true };
        seen = ls(w.staging);
        inner = capture(w.request([{ dataset: "alpha", sources: [join(w.src, "alpha")] }]), d2);
        expect(w.repo.calls.length).toBe(before);
        expect(ls(w.staging)).toEqual(seen);
      }
      void args;
    });
    w = world({ fs });
    const caps = [simple(w)];
    const r = must(capture(w.request(caps), w.deps));
    expect(inner).toEqual({ outcome: "overlap" });
    expect(seen).toHaveLength(1);
    expect(r.outcome).toBe("stored");
    const p = w.repo.points();
    expect(p.outcome === "ok" && p.points).toHaveLength(1);
    expect(log(w)).toHaveLength(1);
    expect(existsSync(join(w.state, "lock"))).toBe(false);
  });

  const DEAD = { run: `run-${"e".repeat(32)}`, pid: 999_999, started_at: "2026-03-01T11:00:00Z" };
  const staleLock = (w: World): string => {
    const lock = join(w.state, "lock");
    mkdirSync(lock);
    writeFileSync(join(lock, "info.json"), JSON.stringify(DEAD));
    return lock;
  };
  it("lets one of two captures take a dead lock over: the second, started while the first holds its claim, is overlap", () => {
    let w!: World;
    let inner: CaptureResult | null = null;
    let during: string[] = [];
    const fs = hooked((name, args) => {
      // The first taker holds its claim and is about to put its info in place.
      if (name === "rename" && String(args[1]).endsWith("/lock/info.json") && inner === null) {
        during = ls(join(w.state, "lock"));
        inner = capture(w.request([{ dataset: "alpha", sources: [join(w.src, "alpha")] }]), { ...w.deps, fs: realCaptureFs });
        expect(ls(join(w.state, "lock"))).toEqual(during);
      }
    });
    w = world({ fs });
    const lock = staleLock(w);
    const caps = [simple(w)];
    const r = must(capture(w.request(caps), w.deps));
    expect(during).toContain("claim-0");
    expect(inner).toEqual({ outcome: "overlap" });
    expect(r.outcome).toBe("stored");
    expect(log(w).map((l) => l.outcome)).toEqual(["interrupted", "stored"]);
    expect(log(w)[0]!.run).toBe(DEAD.run);
    const p = w.repo.points();
    expect(p.outcome === "ok" && p.points).toHaveLength(1);
    expect(existsSync(lock)).toBe(false);
  });
  it("withdraws when the lock it judged dead names a live run by the time it holds the claim", () => {
    let w!: World;
    const LIVE = { run: `run-${"a".repeat(32)}`, pid: 424_242, started_at: "2026-03-01T11:59:59Z" };
    const calls: string[] = [];
    const fs = hooked((name, args) => {
      calls.push(`${name} ${String(args[0])}`);
      // Between this capture's reading of the dead lock and its claim, another capture took the lock over.
      if (name === "createExclusive" && String(args[0]).endsWith("/lock/claim-0")) writeFileSync(join(w.state, "lock", "info.json"), JSON.stringify(LIVE));
    });
    w = world({ fs });
    const lock = staleLock(w);
    const caps = [simple(w)];
    const r = capture(w.request(caps), { ...w.deps, isAlive: (pid) => pid === LIVE.pid });
    expect(r).toEqual({ outcome: "overlap" });
    // The live run's lock is as it was: not removed, not renamed, its info intact, no claim left in it.
    expect(ls(lock)).toEqual(["info.json"]);
    expect(JSON.parse(readFileSync(join(lock, "info.json"), "utf8"))).toEqual(LIVE);
    expect(calls.some((c) => c === `rmdir ${lock}` || c === `rename ${lock}` || c === `unlink ${join(lock, "info.json")}`)).toBe(false);
    expect(ls(w.state)).toEqual(["lock"]);
    expect(ls(w.staging)).toEqual([]);
    expect(w.repo.calls).toEqual(["init"]);
  });
  it("takes a lock that has no info yet as held, and takes it over only once it is old", () => {
    const w = world();
    const lock = join(w.state, "lock");
    mkdirSync(lock);
    const caps = [simple(w)];
    // Another capture is between making the lock and writing its info: the injected clock is not past the lock's time.
    w.clock.ms = statSync(lock).mtimeMs + 1000;
    expect(capture(w.request(caps), w.deps)).toEqual({ outcome: "overlap" });
    expect(ls(lock)).toEqual([]);
    expect(ls(w.state)).toEqual(["lock"]);
    expect(ls(w.staging)).toEqual([]);
    expect(w.repo.calls).toEqual(["init"]);
    // A claim left by a taker that is still at work holds it too, however old the lock.
    w.clock.ms = statSync(lock).mtimeMs + 3_600_000;
    writeFileSync(join(lock, "claim-0"), "");
    w.clock.ms = statSync(join(lock, "claim-0")).mtimeMs + 1000;
    expect(capture(w.request(caps), w.deps)).toEqual({ outcome: "overlap" });
    expect(ls(lock)).toEqual(["claim-0"]);
    // Its maker died before writing the info: once old, the lock and the claim are passed over.
    w.clock.ms = statSync(join(lock, "claim-0")).mtimeMs + 3_600_000;
    const r = must(capture(w.request(caps), w.deps));
    expect(r.outcome).toBe("stored");
    expect(log(w).map((l) => [l.outcome, l.run])).toEqual([["interrupted", "unknown"], ["stored", r.run]]);
    expect(existsSync(lock)).toBe(false);
  });
});

describe("spec 449 AC-14: interruption and resume", () => {
  const dying = (arm: (name: string, args: unknown[]) => boolean) => {
    let dead = false;
    return hooked((name, args) => { if (!dead && arm(name, args)) dead = true; if (dead) throw new Error("process died"); });
  };
  it.each([
    ["inside a method", () => dying((n) => n === "read")],
    ["after the manifest", () => { let armed = false; return dying((n, a) => { if (n === "createExclusive" && String(a[0]).endsWith("manifest.json")) armed = true; return armed && n === "close"; }); }],
  ])("recovers after a stop %s", (_name, mk) => {
    const w = world({ fs: mk() });
    const caps = [simple(w)];
    expect(() => capture(w.request(caps), w.deps)).toThrow("process died");
    expect(existsSync(join(w.state, "lock"))).toBe(true);
    const w2 = { ...w.deps, fs: realCaptureFs };
    const r = must(capture(w.request(caps), w2));
    expect(r.outcome).toBe("stored");
    expect(log(w).map((l) => l.outcome)).toEqual(["interrupted", "stored"]);
    expect(log(w)[0]!.run).toBe(`run-${"1".padStart(32, "0")}`);
    expect(ls(w.staging)).toEqual([]);
    expect(w.repo.calls.filter((c) => c === "clearStaleLocks")).toHaveLength(1);
  });
  it("recovers after a stop inside the store", () => {
    const w = world();
    const caps = [simple(w)];
    const orig = w.repo;
    const dead: Repository = { ...orig, kind: orig.kind, location: orig.location, store: () => { throw new Error("process died"); }, version: () => orig.version(), clearStaleLocks: () => orig.clearStaleLocks() } as Repository;
    expect(() => capture(w.request(caps), { ...w.deps, repository: dead })).toThrow("process died");
    const r = must(capture(w.request(caps), w.deps));
    expect(r.outcome).toBe("stored");
    expect(log(w).map((l) => l.outcome)).toEqual(["interrupted", "stored"]);
    expect(ls(w.staging)).toEqual([]);
  });
  it("tries a store again after clearStaleLocks, at most store_attempts times, and only for failed and no-exit", () => {
    const w = world();
    const caps = [simple(w)];
    w.repo.failNext = ["no-exit"];
    expect(must(capture(w.request(caps), w.deps)).outcome).toBe("stored");
    expect(w.repo.calls.slice(1)).toEqual(["version", "store", "clearStaleLocks", "store"]);
    expect(w.repo.stores).toHaveLength(1);
    w.repo.calls.length = 0;
    w.repo.failNext = ["failed", "no-exit", "failed"];
    expect(must(capture(w.request(caps), w.deps))).toMatchObject({ outcome: "store-failed", reasons: ["failed"], point: null });
    expect(w.repo.calls.filter((c) => c === "store")).toHaveLength(3);
    w.repo.calls.length = 0;
    w.repo.failNext = ["key-unavailable"];
    expect(must(capture(w.request(caps), w.deps))).toMatchObject({ outcome: "store-failed", reasons: ["key-unavailable"] });
    expect(w.repo.calls.filter((c) => c === "store")).toHaveLength(1);
    const p = w.repo.points();
    expect(p.outcome === "ok" && p.points).toHaveLength(1);
  });
});

describe("spec 449 AC-11 and AC-16: the manifest and the restore", () => {
  it("writes the same manifest bytes for the same sources, clock and run id", () => {
    const texts: string[] = [];
    for (let i = 0; i < 2; i++) {
      const w = world();
      const caps = [simple(w, "alpha"), simple(w, "beta")];
      const r = must(capture(w.request(caps), w.deps));
      texts.push(readFileSync(join(w.repoDir, "points", r.point!, "set", "manifest.json"), "utf8"));
    }
    expect(texts[0]).toBe(texts[1]);
    const m = parseManifest(texts[0]!)!;
    expect(Object.keys(m)).toEqual(["format", "version", "run", "checkpoint", "plan", "repository", "datasets", "complete"]);
    expect(m.plan).toEqual({ policy_version: 3, catalog_version: 5, generated_at: "2026-03-01T00:00:00Z" });
    expect(m.repository).toEqual({ kind: "reference", version: "reference-1" });
    expect(Object.keys(m.datasets[0]!)).toEqual(["id", "snapshot", "privacy", "priority", "counts", "schema", "files", "incomplete_tails", "skipped"]);
    expect(m.datasets[0]!.files[0]).toEqual({ path: "data/alpha/0/f.txt", bytes: 10, sha256: sha("alpha-data") });
    expect(texts[0]).not.toContain(process.cwd());
  });

  const evidence = (w: World, mutate?: (att: Array<{ file: string; sha256: string; bytes: number }>) => void) => {
    const refs: Array<{ sha256: string; bytes: number }> = [];
    const atts: Array<{ file: string; sha256: string; bytes: number }> = [];
    for (const rev of ["rev1", "rev2"]) {
      mkdirSync(join(w.src, "hw", rev), { recursive: true });
      const list = [0, 1].map((i) => { const body = `${rev}-attachment-${i}`; writeFileSync(join(w.src, "hw", rev, `att${i}.bin`), body); const e = { file: join(w.src, "hw", rev, `att${i}.bin`), sha256: sha(body), bytes: body.length }; atts.push(e); refs.push({ sha256: e.sha256, bytes: e.bytes }); return e; });
      writeFileSync(join(w.src, "hw", rev, "index.json"), JSON.stringify(list.map(({ sha256, bytes }) => ({ sha256, bytes }))));
    }
    mutate?.(atts);
    return refs;
  };
  it.each([
    ["all present", undefined, null],
    ["one removed", (a: any[]) => unlinkSync(a[1].file), 1],
    ["one changed by a byte", (a: any[]) => appendFileSync(a[2].file, "x"), 2],
  ])("matches the references of a hardware evidence fixture: %s", (_n, mutate, altered) => {
    const w = world();
    const refs = evidence(w, mutate as any);
    const r = must(capture(w.request([{ dataset: "hw", sources: [join(w.src, "hw")] }]), w.deps));
    const man = parseManifest(readFileSync(join(w.repoDir, "points", r.point!, "set", "manifest.json"), "utf8"))!;
    const miss = missingReferences(man, refs);
    // Exactly the altered attachment's reference, and no other.
    expect(refs).toHaveLength(4);
    expect(miss).toEqual(altered === null ? [] : [refs[altered]]);
    const target = join(w.base, "restored");
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, r.point!, target)).toEqual({ outcome: "verified" });
    const back = parseManifest(readFileSync(join(target, "manifest.json"), "utf8"))!;
    expect(missingReferences(back, refs)).toEqual(miss);
  });

  it("restores a set of the three methods and verifies it", () => {
    const w = world();
    mkdirSync(join(w.src, "j")); mkdirSync(join(w.src, "d"));
    writeFileSync(join(w.src, "j", "a.jsonl"), '{"a":1}\n{"a":2}\n{"half');
    const db = new DatabaseSync(join(w.src, "d", "x.db"));
    db.exec("CREATE TABLE t (v); INSERT INTO t VALUES (1),(2),(3)");
    db.close();
    const caps = [simple(w, "f"), { dataset: "j", sources: [join(w.src, "j")], snapshot: "jsonl-prefix" }, { dataset: "d", sources: [join(w.src, "d")], snapshot: "sqlite-online" }];
    const r = must(capture(w.request(caps), w.deps));
    expect(r.outcome).toBe("stored");
    const target = join(w.base, "out");
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, r.point!, target)).toEqual({ outcome: "verified" });
    const man = parseManifest(readFileSync(join(target, "manifest.json"), "utf8"))!;
    expect(man.datasets.map((d) => d.counts)).toEqual([{ files: 1, bytes: 6 }, { files: 1, bytes: 16, lines: 2 }, { files: 1, bytes: expect.any(Number), rows: 3 }]);
    expect(man.datasets[1]!.incomplete_tails).toEqual([{ path: "data/j/0/a.jsonl", bytes: 6 }]);
    const again = restoreSet({ fs: realCaptureFs, repository: w.repo }, r.point!, target);
    expect(again).toEqual({ outcome: "refused", reasons: ["target-not-empty"] });
  });

  const alter: Array<[string, (t: string) => void]> = [
    ["missing-file", (t) => unlinkSync(join(t, "data/alpha/0/f.txt"))],
    ["digest-mismatch", (t) => { chmodSync(join(t, "data/alpha/0/f.txt"), 0o600); writeFileSync(join(t, "data/alpha/0/f.txt"), "alpha-datA"); }],
    ["unsafe-entry", (t) => symlinkSync("/etc/passwd", join(t, "link"))],
    ["extra-file", (t) => writeFileSync(join(t, "extra"), "x")],
    ["unsafe-path", (t) => { const m = JSON.parse(readFileSync(join(t, "manifest.json"), "utf8")); m.datasets[0].files[0].path = "../x"; writeFileSync(join(t, "manifest.json"), JSON.stringify(m)); }],
    ["manifest-invalid", (t) => writeFileSync(join(t, "manifest.json"), "{}")],
  ];
  it.each(alter)("reports %s for an altered tree", (code, fn) => {
    const w = world();
    const r = must(capture(w.request([simple(w, "alpha")]), w.deps));
    const altered = { ...w.repo, restore: (p: string, t: string) => { const x = w.repo.restore(p, t); fn(t); return x; } } as Repository;
    const res = restoreSet({ fs: realCaptureFs, repository: altered }, r.point!, join(w.base, "out"));
    expect(res.outcome).toBe("invalid");
    expect(Object.keys((res as any).codes)).toContain(code);
  });
  it("passes on the repository's own outcome when the restore failed", () => {
    const w = world();
    expect(restoreSet({ fs: realCaptureFs, repository: w.repo }, "nope", join(w.base, "o"))).toEqual({ outcome: "failed" });
  });
});
