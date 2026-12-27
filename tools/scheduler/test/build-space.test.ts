import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writeClaim, type Claim } from "../src/state/claims.ts";
import { allocatedBytes } from "../src/service/sweep.ts";
import {
  BUILD_FLOOR_BYTES, BUILD_RESERVE_BYTES, BUILD_STAGES, createBuildSpace, LIGHT_RESERVE_BYTES, MIN_NEED_BYTES, needBytes, reserveFor, type BuildSpaceDeps,
} from "../src/runner/build-space.ts";

const GiB = 2 ** 30;

async function setup(free: number | Error, held: Record<string, number> = {}) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-bs-")));
  await ensureStateDirs(paths);
  const log: Record<string, unknown>[] = [];
  const state: { free: number | Error } = { free };
  const deps: BuildSpaceDeps = {
    paths,
    freeSpace: async () => {
      if (state.free instanceof Error) throw state.free;
      return { bytes: state.free, inodes: null };
    },
    walk: async (w) => {
      const v = held[w];
      if (v === undefined) throw new Error("ENOENT");
      return { bytes: v, cut: false };
    },
    now: () => new Date("2026-12-21T12:00:00Z"),
    log: (r) => log.push(r),
  };
  const bs = createBuildSpace(deps);
  const claim = async (issue: number, stage: string, run_id: string | null): Promise<void> => {
    const c: Claim = { issue, state: { ...initialChainState(issue), stage: stage as never }, worktree: `/wt/${issue}`, started_at: "2026-12-21T00:00:00Z", last_activity_at: "2026-12-21T00:00:00Z", run_id };
    await writeClaim(paths, c);
  };
  return { paths, log, state, bs, claim, held };
}

describe("needBytes (spec 362 AC-2)", () => {
  it("reserves per stage and credits held bytes", () => {
    for (const s of BUILD_STAGES) {
      const reserve = s === "implement" || s === "fix" ? BUILD_RESERVE_BYTES : LIGHT_RESERVE_BYTES;
      expect(needBytes(s, 0)).toBe(reserve);
      expect(needBytes(s, 100)).toBe(reserve - 100);
      expect(needBytes(s, 100 * GiB)).toBe(MIN_NEED_BYTES);
    }
    expect(needBytes("fix", 7.5 * GiB)).toBe(MIN_NEED_BYTES);
  });

  it("counts a missing, failed or cut walk as 0 held", async () => {
    const t = await setup(100 * GiB);
    expect((await t.bs.admit(1, "implement", "/nowhere")).need).toBe(BUILD_RESERVE_BYTES);
    const cut = createBuildSpace({ paths: t.paths, freeSpace: async () => ({ bytes: 100 * GiB, inodes: null }), walk: async () => ({ bytes: 5 * GiB, cut: true }), log: () => {} });
    expect((await cut.admit(1, "implement", "/w")).need).toBe(BUILD_RESERVE_BYTES);
  });
});

describe("allocatedBytes", () => {
  it("counts a tree and reports a cut", async () => {
    const dir = mkdtempSync(join(tmpdir(), "panelator-test-ab-"));
    mkdirSync(join(dir, "a"));
    for (let i = 0; i < 5; i++) writeFileSync(join(dir, "a", `f${i}`), "x".repeat(5000));
    const full = await allocatedBytes(dir, 100);
    expect(full.cut).toBe(false);
    expect(full.bytes).toBeGreaterThan(5 * 4096);
    expect((await allocatedBytes(dir, 3)).cut).toBe(true);
    await expect(allocatedBytes(join(dir, "missing"))).rejects.toThrow();
  });
});

describe("admit (spec 362 AC-1, AC-3)", () => {
  it("admits at exactly floor + reserve free and defers one byte under", async () => {
    const t = await setup(BUILD_FLOOR_BYTES + BUILD_RESERVE_BYTES);
    expect((await t.bs.admit(1, "implement", "/wt/1")).admitted).toBe(true);
    t.bs.release(1);
    t.state.free = (t.state.free as number) - 1;
    const r = await t.bs.admit(1, "implement", "/wt/1");
    expect(r).toMatchObject({ admitted: false, need: BUILD_RESERVE_BYTES, reserved: 0, floor: BUILD_FLOOR_BYTES, running: [] });
  });

  it("reserves what an admitted build may still write until it is released", async () => {
    const t = await setup(BUILD_FLOOR_BYTES + 5 * GiB + 8 * GiB, { "/wt/1": 3 * GiB });
    expect((await t.bs.admit(1, "implement", "/wt/1")).admitted).toBe(true);
    const second = await t.bs.admit(2, "implement", "/wt/2");
    expect(second).toMatchObject({ admitted: true, reserved: 5 * GiB, running: [1] });
    t.bs.release(2);
    t.state.free = (t.state.free as number) - 1;
    expect((await t.bs.admit(2, "implement", "/wt/2")).admitted).toBe(false);
    t.bs.release(1);
    t.state.free = BUILD_FLOOR_BYTES + 8 * GiB;
    expect((await t.bs.admit(2, "implement", "/wt/2")).admitted).toBe(true);
  });

  it("counts a claim on disk with a run in a build stage, once, and never the asking issue", async () => {
    const t = await setup(1000 * GiB, { "/wt/1": 3 * GiB });
    await t.claim(1, "fix", "run-1");
    await t.claim(2, "review", "run-2");
    await t.claim(3, "implement", null);
    await t.claim(4, "implement", "run-4");
    expect((await t.bs.admit(9, "implement", "/wt/9")).running).toEqual([1, 4]);
    // 4 is both admitted here and on disk: counted once
    await t.bs.admit(4, "implement", "/wt/4");
    const r = await t.bs.admit(9, "implement", "/wt/9");
    expect(r.running).toEqual([1, 4]);
    expect(r.reserved).toBe(5 * GiB + 8 * GiB);
    expect((await t.bs.admit(1, "fix", "/wt/1")).running).toEqual([4, 9]);
  });

  it("decides one at a time: with room for one, one is admitted and one deferred", async () => {
    const t = await setup(BUILD_FLOOR_BYTES + BUILD_RESERVE_BYTES);
    const [a, b] = await Promise.all([t.bs.admit(1, "implement", "/wt/1"), t.bs.admit(2, "implement", "/wt/2")]);
    expect([a.admitted, b.admitted].sort()).toEqual([false, true]);
  });

  it("admits and logs host-space-unknown when free space cannot be read", async () => {
    const t = await setup(new Error("boom"));
    expect((await t.bs.admit(1, "implement", "/wt/1")).admitted).toBe(true);
    expect(t.log).toContainEqual({ kind: "host-space-unknown", path: t.paths.worktrees, error: "boom" });
  });
});

describe("blocked (spec 362 AC-6)", () => {
  it("is set only by a lone deferral after a taken sweep request, logged once, cleared by an admission", async () => {
    const t = await setup(BUILD_FLOOR_BYTES);
    await t.bs.admit(1, "implement", "/wt/1");
    expect(t.bs.blocked()).toBeNull();
    expect(t.bs.takeSweepRequest()).toBe(true);
    expect(t.bs.takeSweepRequest()).toBe(false);
    expect(t.bs.blocked()).toBeNull();
    await t.bs.admit(1, "implement", "/wt/1");
    expect(t.bs.blocked()).toEqual({ issue: 1, stage: "implement", required_bytes: BUILD_FLOOR_BYTES + BUILD_RESERVE_BYTES, at: "2026-12-21T12:00:00.000Z" });
    await t.bs.admit(1, "implement", "/wt/1");
    expect(t.log.filter((r) => r.kind === "build-space-blocked")).toHaveLength(1);
    t.state.free = 100 * GiB;
    await t.bs.admit(1, "implement", "/wt/1");
    expect(t.bs.blocked()).toBeNull();
  });

  it("is never set by a deferral that counts a running build", async () => {
    const t = await setup(BUILD_FLOOR_BYTES + 9 * GiB);
    await t.bs.admit(1, "implement", "/wt/1");
    for (let i = 0; i < 3; i++) {
      expect((await t.bs.admit(2, "implement", "/wt/2")).admitted).toBe(false);
      t.bs.takeSweepRequest();
    }
    expect(t.bs.blocked()).toBeNull();
  });
});

describe("reserveFor (spec 517 AC-3)", () => {
  const st = (stage: string, files: string[][] | null, extra: Record<string, unknown> = {}) => ({
    ...initialChainState(1),
    stage: stage as never,
    plan: files === null ? null : ({ verdict: "ready", domain: "backend", tasks: files.map((f, i) => ({ id: `T${i}`, description: "", files: f })) } as never),
    ...extra,
  });
  it("is light for a plan of light paths", () => {
    expect(reserveFor(st("implement", [["tools/scheduler/src/a.ts"], ["specs/249-x/spec.md"]]))).toBe("light");
    expect(reserveFor(st("fix", [["web/src/a.tsx", ".github/x.yml", "schemas/scheduler/event.json"]]))).toBe("light");
  });
  it("is build for any other path, no plan or no file", () => {
    for (const f of ["backend/crates/wire/src/lib.rs", "firmware/", "sdk/rust/", "widgets/clock/", "schemas/product/", "schemas/", "Cargo.lock", "a.txt", "tools/new-crate/Cargo.toml", "docs/x/build.rs"]) {
      expect(reserveFor(st("implement", [["tools/a.ts", f]])), f).toBe("build");
    }
    expect(reserveFor(st("implement", null))).toBe("build");
    expect(reserveFor(st("implement", [[]]))).toBe("build");
    expect(reserveFor(st("waiting", [["backend/a.rs"]], { resumeStage: "implement" }))).toBe("build");
  });
  it("is light for spec, design, spec-track fix and a waiting one resuming them", () => {
    expect(reserveFor(st("spec", null))).toBe("light");
    expect(reserveFor(st("design", null))).toBe("light");
    expect(reserveFor(st("fix", null, { track: "spec" }))).toBe("light");
    expect(reserveFor(st("waiting", null, { resumeStage: "spec" }))).toBe("light");
    expect(reserveFor(st("waiting", [["tools/a.ts"]], { resumeStage: "implement" }))).toBe("light");
  });
  it("needBytes takes a class", () => {
    expect(needBytes("implement", 0, "light")).toBe(LIGHT_RESERVE_BYTES);
    expect(needBytes("spec", 0, "build")).toBe(BUILD_RESERVE_BYTES);
    expect(needBytes("implement", 100 * GiB, "light")).toBe(MIN_NEED_BYTES);
  });
});

describe("replay of issue 1086's deferral (spec 517 AC-4)", () => {
  const HELD = 791_220_224;
  const run = async (plans: boolean) => {
    const t = await setup(27_481_145_344, { "/wt/1086": HELD, "/wt/1072": HELD, "/wt/1046": HELD, "/wt/1627": HELD });
    const put = async (issue: number, files: string[]) => {
      const base = initialChainState(issue);
      const c: Claim = {
        issue,
        state: { ...base, stage: "implement", plan: plans ? ({ verdict: "ready", domain: "x", tasks: [{ id: "T1", description: "", files }] } as never) : null },
        worktree: `/wt/${issue}`, started_at: "2026-12-23T00:00:00Z", last_activity_at: "2026-12-23T00:00:00Z", run_id: "r",
      };
      await writeClaim(t.paths, c);
    };
    await put(1072, ["backend/crates/"]);
    await put(1046, ["tools/scheduler/", "schemas/scheduler/"]);
    await put(1627, ["agents/stages/"]);
    return t.bs.admit(1086, "implement", "/wt/1086", "build");
  };
  it("admits with the plans", async () => {
    const r = await run(true);
    expect(r.admitted).toBe(true);
    expect(r.reserved).toBe(8_872_456_192);
  });
  it("defers without them", async () => {
    expect((await run(false)).admitted).toBe(false);
  });
  it("counts an in-process light admission with its own reserve", async () => {
    const t = await setup(100 * GiB, { "/wt/1": 0, "/wt/2": 0 });
    await t.bs.admit(1, "implement", "/wt/1", "light");
    expect((await t.bs.admit(2, "implement", "/wt/2", "build")).reserved).toBe(LIGHT_RESERVE_BYTES);
  });
});

describe("spec 558 AC-4: admissions keyed by lane and issue", () => {
  it("counts public and private issue 7 together, releases them independently, and scans both lanes' claims after a restart", async () => {
    const t = await setup(200 * GiB);
    const pub = t.paths, priv = statePaths(mkdtempSync(join(tmpdir(), "panelator-test-bs-")));
    await ensureStateDirs(priv);
    const bs = createBuildSpace({ paths: pub, privatePaths: priv, freeSpace: async () => ({ bytes: 200 * GiB, inodes: null }), walk: async () => ({ bytes: 0, cut: false }), log: () => {} });
    expect((await bs.admit(7, "implement", "/wt/pub")).admitted).toBe(true);
    const second = await bs.admit(7, "implement", "/wt/priv", undefined, "private");
    expect(second.running).toEqual([7]);
    expect(second.reserved).toBeGreaterThan(0);
    bs.release(7, "private");
    const third = await bs.admit(8, "implement", "/wt/8");
    expect(third.running).toEqual([7]);
    bs.release(7);
    expect((await bs.admit(9, "implement", "/wt/9")).running).toEqual([8]);
    // after a restart nothing is admitted in memory; a build stage claimed in each lane counts
    const claimIn = async (p: typeof pub, issue: number) => writeClaim(p, { issue, state: { ...initialChainState(issue), stage: "implement" as never }, worktree: `/wt/${issue}`, started_at: "2026-12-21T00:00:00Z", last_activity_at: "2026-12-21T00:00:00Z", run_id: "r" } as Claim);
    await claimIn(pub, 7);
    await claimIn(priv, 7);
    const fresh = createBuildSpace({ paths: pub, privatePaths: priv, freeSpace: async () => ({ bytes: 200 * GiB, inodes: null }), walk: async () => ({ bytes: 0, cut: false }), log: () => {} });
    expect((await fresh.admit(20, "implement", "/wt/20")).running).toEqual([7, 7]);
  });
});
