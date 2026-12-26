import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeSync, existsSync, ftruncateSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROBE } from "./helpers/probe-file.ts";
import { PREFIX } from "./helpers/test-tmpdir.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { ensureStateDirs, statePaths, type StatePaths } from "../src/state/paths.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writeClaim } from "../src/state/claims.ts";
import { writeAgentState } from "../src/standing/state.ts";
import { ActionLog } from "../src/actions/log.ts";
import { applyAction, KINDS, loadActionLevels, registryActionsCheck, type ActionContext } from "../src/actions/index.ts";
import { cargoTargets, HOLDER_WALK_MAX, HOLDER_WALK_MS, lastBuilt, measure, newSweepMemory, readDiskSweep, staleLeftovers, sweepVolumes, TEST_ROOT_PREFIX, type SweepDeps } from "../src/service/sweep.ts";
import { readJsonLines } from "../src/filer/input.ts";
import { StateFileError } from "../src/state/json-file.ts";
import { statfsFreeSpace, type FreeSpace } from "../src/runner/host-space.ts";

const NOW = new Date("2026-11-14T12:00:00Z");
const ago = (min: number): Date => new Date(NOW.getTime() - min * 60_000);
const age = (path: string, min: number): void => utimesSync(path, ago(min), ago(min));
const put = (path: string, files = 3): string => {
  mkdirSync(path, { recursive: true });
  for (let i = 0; i < files; i++) writeFileSync(join(path, `f${i}`), `${i}`);
  return path;
};

let before: string | undefined;
beforeEach(() => { before = process.env.CLAUDE_CODE_TMPDIR; });
afterEach(() => { if (before === undefined) delete process.env.CLAUDE_CODE_TMPDIR; else process.env.CLAUDE_CODE_TMPDIR = before; });

async function world() {
  const pair = repoPair();
  const tmp = mkdtempSync(join(tmpdir(), "sweep-tmp-"));
  process.env.CLAUDE_CODE_TMPDIR = tmp;
  const paths = statePaths(join(pair.root, "state"));
  await ensureStateDirs(paths);
  const worktree = (issue: number, commit: boolean) => {
    const path = join(paths.worktrees, `issue-${issue}`);
    git(pair.repo, "worktree", "add", "-q", "-b", `issue-${issue}`, path, "origin/main");
    if (commit) { writeFileSync(join(path, "new.txt"), "work\n"); git(path, "add", "-A"); git(path, "commit", "-q", "-m", "unpushed work"); }
    return path;
  };
  return { pair, tmp, paths, worktree, deps: { paths, repoDir: pair.repo, now: () => NOW } };
}

/** A Cargo target directory as Cargo leaves it: `CACHEDIR.TAG`, a profile with deps, all last written `min` minutes ago. */
const cargoTarget = (workspace: string, min: number): string => {
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "Cargo.toml"), "[workspace]\n");
  const target = join(workspace, "target");
  put(join(target, "debug", "deps"), 4);
  put(join(target, "debug", ".fingerprint"), 1);
  writeFileSync(join(target, "CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n");
  for (const d of [join(target, "debug", "deps"), join(target, "debug", ".fingerprint"), join(target, "debug"), target]) age(d, min);
  return target;
};

/** A Cargo output directory at the top of a temporary directory: both marks and `debug/deps`; `depsMin` is the age of `debug/deps`. */
const tempOutput = (dir: string, min: number, depsMin = min): string => {
  put(join(dir, "debug", "deps"), 1);
  writeFileSync(join(dir, "CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55\n");
  writeFileSync(join(dir, ".rustc_info.json"), "{}\n");
  for (const f of [join(dir, "debug", "deps", "f0"), join(dir, "CACHEDIR.TAG"), join(dir, ".rustc_info.json")]) age(f, min);
  for (const d of [join(dir, "debug", "deps"), join(dir, "debug")]) age(d, depsMin);
  age(dir, min);
  return dir;
};

it("TEST_ROOT_PREFIX is the test helper's PREFIX", () => expect(TEST_ROOT_PREFIX).toBe(PREFIX));

describe("staleLeftovers", () => {
  it("lists only old panelator-test roots, at each age", async () => {
    const w = await world();
    put(join(w.tmp, `${PREFIX}old`)); age(join(w.tmp, `${PREFIX}old`), 180);
    put(join(w.tmp, `${PREFIX}mid`)); age(join(w.tmp, `${PREFIX}mid`), 20);
    put(join(w.tmp, `${PREFIX}new`)); age(join(w.tmp, `${PREFIX}new`), 10);
    put(join(w.tmp, "claude-1000")); age(join(w.tmp, "claude-1000"), 600);
    const names = async (a: "stale" | "urgent") => (await staleLeftovers(w.tmp, a, w.deps)).map((l) => l.name).sort();
    expect(await names("stale")).toEqual([`${PREFIX}old`]);
    expect(await names("urgent")).toEqual([`${PREFIX}mid`, `${PREFIX}old`]);
    expect(await staleLeftovers(w.paths.root, "stale", w.deps)).toEqual([]);
  });

  it("lists a Cargo output at the top of the temporary directory by its age (spec 409 AC-2)", async () => {
    const w = await world();
    const dir = tempOutput(join(w.tmp, "stage-out"), 180);
    const want = [{ kind: "temp-build-output", name: "stage-out", path: dir }];
    expect(await staleLeftovers(w.tmp, "stale", w.deps)).toEqual(want);
    expect(await staleLeftovers(w.tmp, "urgent", w.deps)).toEqual(want);
    tempOutput(dir, 180, 20);
    expect(await staleLeftovers(w.tmp, "stale", w.deps)).toEqual([]);
    expect(await staleLeftovers(w.tmp, "urgent", w.deps)).toEqual(want);
    tempOutput(dir, 180, 5);
    expect(await staleLeftovers(w.tmp, "stale", w.deps)).toEqual([]);
    expect(await staleLeftovers(w.tmp, "urgent", w.deps)).toEqual([]);
  });

  it("lists no directory without both of Cargo's marks as regular files, no link, no nested target, no file (spec 409 AC-2)", async () => {
    const w = await world();
    const dir = tempOutput(join(w.tmp, "stage-out"), 180);
    const old = (p: string) => age(p, 180);
    mkdirSync(join(w.tmp, "tag-only")); writeFileSync(join(w.tmp, "tag-only", "CACHEDIR.TAG"), "x"); old(join(w.tmp, "tag-only", "CACHEDIR.TAG")); old(join(w.tmp, "tag-only"));
    mkdirSync(join(w.tmp, "info-only")); writeFileSync(join(w.tmp, "info-only", ".rustc_info.json"), "{}"); old(join(w.tmp, "info-only", ".rustc_info.json")); old(join(w.tmp, "info-only"));
    mkdirSync(join(w.tmp, "dir-tag", "CACHEDIR.TAG"), { recursive: true }); writeFileSync(join(w.tmp, "dir-tag", ".rustc_info.json"), "{}");
    old(join(w.tmp, "dir-tag", "CACHEDIR.TAG")); old(join(w.tmp, "dir-tag", ".rustc_info.json")); old(join(w.tmp, "dir-tag"));
    symlinkSync(dir, join(w.tmp, "link"));
    tempOutput(join(w.tmp, "copy", "target"), 180); old(join(w.tmp, "copy"));
    writeFileSync(join(w.tmp, "plain"), "x"); old(join(w.tmp, "plain"));
    for (const a of ["stale", "urgent"] as const) expect(await staleLeftovers(w.tmp, a, w.deps)).toEqual([{ kind: "temp-build-output", name: "stage-out", path: dir }]);
  });

  it("lists no Cargo output owned by another user (spec 409 AC-2)", async () => {
    const w = await world();
    const dir = tempOutput(join(w.tmp, "stage-out"), 180);
    const uid = lstatSync(dir).uid + 1;
    for (const a of ["stale", "urgent"] as const) expect(await staleLeftovers(w.tmp, a, { ...w.deps, uid })).toEqual([]);
  });

  it("lists a test root with both marks once, as a test root (spec 409 AC-2)", async () => {
    const w = await world();
    const dir = tempOutput(join(w.tmp, `${PREFIX}both`), 180);
    expect(await staleLeftovers(w.tmp, "stale", w.deps)).toEqual([{ kind: "test-root", name: `${PREFIX}both`, path: dir }]);
  });

  it("never lists a worktree with a claim, a paused or blocked record, a running agent or an active chain; reports a missing registered one", async () => {
    const w = await world();
    const made = [1, 2, 3, 4, 5].map((n) => w.worktree(n, false));
    for (const p of made) age(p, 600);
    await writeClaim(w.paths, { issue: 1, state: initialChainState(1), worktree: made[0], started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: null });
    writeFileSync(join(w.paths.paused, "2.json"), "{}");
    writeFileSync(join(w.paths.blocked, "3.json"), "{}");
    const standing = put(join(w.paths.worktrees, "standing-infra-health")); age(standing, 600);
    await writeAgentState(w.paths, "infra-health", { last_run: null, next_run: null, pending_events: [], paused: false, paused_by: null, failures: 0, running: { run_id: "r", started_at: NOW.toISOString() } });
    const gone = w.worktree(6, false); age(gone, 600);
    require_rm(gone);
    const listed = await staleLeftovers(w.paths.root, "stale", { ...w.deps, activeIssues: () => [4] });
    expect(listed.map((l) => `${l.kind}:${l.name}`).sort()).toEqual(["missing-worktree:issue-6", "worktree:issue-5"].sort());
  });

  it("lists the Cargo output of a held worktree no chain is running in, never the worktree, at each age", async () => {
    const w = await world();
    const made = [1, 2, 3, 4].map((n) => w.worktree(n, false));
    await writeClaim(w.paths, { issue: 1, state: initialChainState(1), worktree: made[0], started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: null });
    writeFileSync(join(w.paths.paused, "2.json"), "{}");
    writeFileSync(join(w.paths.blocked, "3.json"), "{}");
    await writeClaim(w.paths, { issue: 4, state: initialChainState(4), worktree: made[3], started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: null });
    cargoTarget(made[0], 600); cargoTarget(join(made[0], "backend"), 600);
    cargoTarget(join(made[1], "backend"), 20);
    cargoTarget(join(made[2], "backend"), 10);
    cargoTarget(join(made[3], "backend"), 600);
    for (const p of made) age(p, 600);
    const listed = async (a: "stale" | "urgent") => (await staleLeftovers(w.paths.root, a, { ...w.deps, activeIssues: () => [4] })).map((l) => `${l.kind}:${l.name}`).sort();
    expect(await listed("stale")).toEqual(["build-output:issue-1/backend/target", "build-output:issue-1/target"]);
    expect(await listed("urgent")).toEqual(["build-output:issue-1/backend/target", "build-output:issue-1/target", "build-output:issue-2/backend/target"]);
  });

  it("never lists the Cargo output of a claim with a stage run in it, even without activeIssues (the agent's sweep_volume)", async () => {
    const w = await world();
    const wt = w.worktree(1, false);
    await writeClaim(w.paths, { issue: 1, state: initialChainState(1), worktree: wt, started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: "1-review-1-x" });
    cargoTarget(join(wt, "backend"), 600);
    age(wt, 600);
    expect(await staleLeftovers(w.paths.root, "urgent", w.deps)).toEqual([]);
  });

  it("judges a target by its newest write two levels down, and takes only a target Cargo marked beside a Cargo.toml", async () => {
    const w = await world();
    const wt = w.worktree(1, false);
    const target = cargoTarget(join(wt, "backend"), 600);
    age(join(target, "debug", "deps"), 5);
    expect(NOW.getTime() - (await lastBuilt(target))).toBe(5 * 60_000);
    mkdirSync(join(wt, "web", "target"), { recursive: true });
    writeFileSync(join(wt, "web", "target", "CACHEDIR.TAG"), "x");
    put(join(wt, "target"));
    writeFileSync(join(wt, "Cargo.toml"), "[workspace]\n");
    expect(await cargoTargets(wt)).toEqual([target]);
  });

  it("judges an old standing worktree with no running agent stale", async () => {
    const w = await world();
    const standing = put(join(w.paths.worktrees, "standing-x")); age(standing, 600);
    expect((await staleLeftovers(w.paths.root, "stale", w.deps)).map((l) => l.name)).toEqual(["standing-x"]);
  });
});

function require_rm(path: string): void {
  // a worktree directory the chain forgot: gone on disk, still registered
  execRm(path);
}
import { rmSync } from "node:fs";
const execRm = (p: string): void => rmSync(p, { recursive: true, force: true });

const MIB = 2 ** 20;
/** A file of random bytes, so no file system stores it smaller than it is. */
const big = (path: string, size: number): string => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, randomBytes(size));
  return path;
};
/** The space allocated to `path` and everything under it. */
const allocated = (path: string): number => {
  const st = lstatSync(path);
  return st.blocks * 512 + (st.isDirectory() ? readdirSync(path).reduce((sum, n) => sum + allocated(join(path, n)), 0) : 0);
};
const room: FreeSpace = { bytes: 20 * 2 ** 30, inodes: 1_000_000 };

describe("measure (spec 323)", () => {
  it("gives each holder its inodes and allocated bytes (AC-1)", async () => {
    const w = await world();
    put(join(w.tmp, "big"), 30); put(join(w.tmp, "small"), 2); put(join(w.tmp, "mid"), 10);
    const m = await measure(w.tmp, { ...room, inodes: 500 }, undefined, w.deps);
    expect(m.holders.map((x) => x.name)).toEqual(["big", "mid", "small"]);
    expect(m.holders[0]).toEqual({ name: "big", inodes: 31, bytes: allocated(join(w.tmp, "big")), mtime: lstatSync(join(w.tmp, "big")).mtime.toISOString() });
    expect(HOLDER_WALK_MAX).toBe(500_000);
    expect(HOLDER_WALK_MS).toBe(45_000);
  });

  it("counts a sparse file by its blocks, a hard-linked file once, and follows no symlink (AC-1)", async () => {
    const w = await world();
    const outside = mkdtempSync(join(tmpdir(), "sweep-outside-"));
    big(join(outside, "f"), MIB);
    mkdirSync(join(w.tmp, "a"));
    const fd = openSync(join(w.tmp, "a", "sparse"), "w"); ftruncateSync(fd, 512 * MIB); closeSync(fd);
    big(join(w.tmp, "a", "one"), MIB);
    mkdirSync(join(w.tmp, "b"));
    linkSync(join(w.tmp, "a", "one"), join(w.tmp, "b", "two"));
    symlinkSync(outside, join(w.tmp, "b", "link"));
    const m = await measure(w.tmp, room, undefined, w.deps);
    const total = m.holders.reduce((sum, h) => sum + h.bytes, 0);
    expect(total).toBe(allocated(join(w.tmp, "a")) + allocated(join(w.tmp, "b")) - lstatSync(join(w.tmp, "a", "one")).blocks * 512);
    expect(total).toBeLessThan(100 * MIB);
    expect(m.holders.map((h) => h.inodes).sort()).toEqual([3, 3]);
    expect(m.usage.walked_bytes).toBe(total);
  });

  it("marks what the entry bound or the time bound cut short or did not reach (AC-1)", async () => {
    const w = await world();
    put(join(w.paths.worktrees, "standing-a"), 6);
    put(join(w.paths.runs, "r1"), 6);
    const byEntries = await measure(w.paths.root, room, undefined, w.deps, 4);
    expect(byEntries.usage.cut).toBe(true);
    expect(byEntries.holders.find((h) => h.name === "worktrees")).toMatchObject({ inodes: 4, cut: true });
    expect(byEntries.holders.find((h) => h.name === "runs")).toMatchObject({ inodes: 0, bytes: 0, cut: true });
    expect(byEntries.largest).toEqual([expect.objectContaining({ name: "worktrees/standing-a", cut: true })]);
    let t = 0;
    const byTime = await measure(w.paths.root, room, undefined, { ...w.deps, clock: () => (t += 20_000) });
    expect(byTime.usage.cut).toBe(true);
    expect(byTime.holders.find((h) => h.name === "runs")).toMatchObject({ cut: true });
    const whole = await measure(w.paths.root, room, undefined, w.deps);
    expect(whole.usage.cut).toBeUndefined();
    expect(whole.holders.every((h) => !h.cut)).toBe(true);
  });

  it("reads no directory queued before the time bound or the entry bound was reached (AC-1)", async () => {
    const w = await world();
    const runs = ["r1", "r2", "r3", "r4", "r5"].map((n) => put(join(w.paths.runs, n)));
    const read: string[] = [];
    const real = fsp.readdir;
    const spy = vi.spyOn(fsp, "readdir").mockImplementation(((path: string, ...rest: []) => {
      read.push(path);
      return real(path, ...rest);
    }) as typeof fsp.readdir);
    syncBuiltinESMExports();
    try {
      // The time is up on the second look after `runs` was read: its entries are counted and queued by then.
      let looks = 0;
      const clock = () => (read.includes(w.paths.runs) && ++looks > 1 ? HOLDER_WALK_MS : 0);
      const byTime = await measure(w.paths.root, room, undefined, { ...w.deps, clock });
      expect(byTime.holders.find((h) => h.name === "runs")).toMatchObject({ inodes: 6, cut: true });
      expect(byTime.largest!.map((p) => [p.name, p.cut]).sort()).toEqual(runs.map((_, i) => [`runs/r${i + 1}`, true]));
      expect(read).toContain(w.paths.runs);
      expect(read.filter((p) => runs.includes(p))).toEqual([]);
      read.length = 0;
      // `worktrees`, `runs` and its five entries.
      const byEntries = await measure(w.paths.root, room, undefined, w.deps, 7);
      expect(byEntries.holders.find((h) => h.name === "runs")).toMatchObject({ inodes: 6, cut: true });
      expect(read).toContain(w.paths.runs);
      expect(read.filter((p) => runs.includes(p))).toEqual([]);
      read.length = 0;
      await measure(w.paths.root, room, undefined, w.deps);
      expect(read.filter((p) => runs.includes(p)).sort()).toEqual(runs);
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it("ranks by inodes only when inodes are short, else by bytes (AC-2)", async () => {
    const w = await world();
    put(join(w.tmp, "many"), 40);
    for (let i = 0; i < 40; i++) writeFileSync(join(w.tmp, "many", `f${i}`), "");
    big(join(w.tmp, "large", "f"), 4 * MIB);
    const lead = async (inodes: number | null) => (await measure(w.tmp, { bytes: 1, inodes }, undefined, w.deps)).holders[0].name;
    expect(await lead(500)).toBe("many");
    expect(await lead(1_000_000)).toBe("large");
    expect(await lead(null)).toBe("large");
  });

  it("breaks the state directory down into parts with who holds them, and its largest files (AC-3)", async () => {
    const w = await world();
    const claim = (issue: number, run_id: string | null) => writeClaim(w.paths, { issue, state: initialChainState(issue), worktree: join(w.paths.worktrees, `issue-${issue}`), started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id });
    const wt = (name: string, size: number) => big(join(w.paths.worktrees, name, "f"), size);
    await claim(1, "1-implement-1-x"); wt("issue-1", 9 * MIB);
    await claim(2, null); writeFileSync(join(w.paths.paused, "2.json"), "{}"); wt("issue-2", 8 * MIB);
    writeFileSync(join(w.paths.paused, "3.json"), "{}"); writeFileSync(join(w.paths.blocked, "3.json"), "{}"); wt("issue-3", 7 * MIB);
    writeFileSync(join(w.paths.blocked, "4.json"), "not json"); wt("issue-4", 6 * MIB);
    const target = cargoTarget(join(w.paths.worktrees, "issue-1", "backend"), 0);
    big(join(target, "debug", "deps", "lib.rlib"), 10 * MIB);
    const m = await measure(w.paths.root, room, undefined, w.deps);
    expect(m.largest!.map((p) => [p.name, p.held])).toEqual([
      ["worktrees/issue-1", "running"], ["worktrees/issue-1/backend/target", "running"], ["worktrees/issue-2", "claim"], ["worktrees/issue-3", "paused"], ["worktrees/issue-4", "blocked"],
    ]);
    expect(m.largest![0].bytes).toBe(allocated(join(w.paths.worktrees, "issue-1")));
    expect(m.largest![1].bytes).toBe(allocated(target));
    expect(m.files!.map((f) => f.name)).toEqual(["worktrees/issue-1/backend/target/debug/deps/lib.rlib", "worktrees/issue-1/f", "worktrees/issue-2/f", "worktrees/issue-3/f", "worktrees/issue-4/f"]);
    expect(m.files![0].bytes).toBe(lstatSync(join(target, "debug", "deps", "lib.rlib")).blocks * 512);
    expect(m.holders.map((h) => h.name)).toContain("claims");
  });

  it("holds an unparsable claim as a claim, a record-less worktree as none, and a run directory without held (AC-3)", async () => {
    const w = await world();
    big(join(w.paths.worktrees, "issue-5", "f"), 3 * MIB);
    writeFileSync(join(w.paths.claims, "5.json"), "not json");
    big(join(w.paths.worktrees, "issue-6", "f"), 2 * MIB);
    big(join(w.paths.runs, "r1", "log"), MIB);
    const m = await measure(w.paths.root, room, undefined, w.deps);
    expect(m.largest!.map((p) => [p.name, p.held])).toEqual([["worktrees/issue-5", "claim"], ["worktrees/issue-6", "none"], ["runs/r1", undefined]]);
    expect("held" in m.largest![2]).toBe(false);
    const tmp = await measure(w.tmp, room, undefined, w.deps);
    expect(tmp.largest).toBeUndefined();
    expect(tmp.files).toBeUndefined();
  });

  it("reports the rest of the volume and the change since the previous measurement (AC-4)", async () => {
    const w = await world();
    big(join(w.tmp, "a", "f"), MIB);
    const first = (await measure(w.tmp, { bytes: 5000, inodes: null, used: 100 * MIB }, undefined, w.deps)).usage;
    const walked = allocated(join(w.tmp, "a"));
    expect(first).toEqual({ at: NOW.toISOString(), free_bytes: 5000, walked_bytes: walked, used_bytes: 100 * MIB, elsewhere_bytes: 100 * MIB - walked });
    big(join(w.tmp, "a", "g"), 2 * MIB);
    const grown = allocated(join(w.tmp, "a")) - walked;
    const next = (await measure(w.tmp, { bytes: 1000, inodes: null, used: 200 * MIB }, { ...first, at: "then" }, w.deps)).usage;
    expect(next.change).toEqual({ since: "then", free_bytes: -4000, walked_bytes: grown, elsewhere_bytes: 100 * MIB - grown });
    const bare = (await measure(w.tmp, { bytes: 1000, inodes: null }, first, w.deps)).usage;
    expect(bare).not.toHaveProperty("used_bytes");
    expect(bare).not.toHaveProperty("elsewhere_bytes");
    expect(bare.change).not.toHaveProperty("elsewhere_bytes");
    expect((await measure(w.tmp, { bytes: 1, inodes: null, used: 0 }, undefined, w.deps)).usage.elsewhere_bytes).toBe(0);
    expect((await measure(w.tmp, room, first, w.deps, 1)).usage).not.toHaveProperty("change");
    expect((await measure(w.tmp, room, { ...first, cut: true }, w.deps)).usage).not.toHaveProperty("change");
  });

  it("reads the bytes in use from the file system (AC-4)", async () => {
    expect((await statfsFreeSpace(tmpdir())).used).toBeGreaterThan(0);
  });
});

describe("sweep_volume", () => {
  const ctxOf = (w: Awaited<ReturnType<typeof world>>, lines: Record<string, unknown>[] = []): ActionContext => ({
    paths: w.paths, parameters: undefined as never, log: new ActionLog(w.paths.actionsLog, w.paths), levels: loadActionLevels("agents/actions.yaml"),
    gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} }, now: () => NOW, repoDir: w.pair.repo, serviceLog: (r) => lines.push(r),
  });
  const run = (c: ActionContext, args: Record<string, unknown>, agent = "scheduler") => applyAction(c, { agent, run_id: "tick", kind: "sweep_volume", args, why: "stale leftovers on a checked volume" }, ["sweep_volume"]);

  it("is registered at level 1", () => {
    expect(registryActionsCheck("agents/actions.yaml")).toContain("sweep_volume");
    expect(Object.keys(KINDS)).toContain("sweep_volume");
  });

  it("refuses an unchecked path, a bad age and extra arguments", async () => {
    const w = await world();
    const c = ctxOf(w);
    expect((await run(c, { path: "/etc", age: "stale" })).reason).toContain("checked volume");
    expect((await run(c, { path: w.tmp, age: "now" })).reason).toContain("stale or urgent");
    expect((await run(c, { path: w.tmp, age: "stale", extra: 1 })).status).toBe("refused");
    expect((await run(c, { path: w.tmp })).status).toBe("refused");
  });

  it("releases a finished issue's stale target in a fresh worktree, and keeps a held one (spec 511 AC-6)", async () => {
    const w = await world();
    const wt = w.worktree(9, false);
    const target = cargoTarget(wt, 180);
    writeFileSync(join(wt, "keep.txt"), "x");
    age(wt, 5);
    const listed = async (a: "stale" | "urgent", extra: Partial<SweepDeps> = {}) => (await staleLeftovers(w.paths.root, a, { ...w.deps, ...extra })).map((l) => `${l.kind}:${l.name}`);
    expect(await listed("stale")).toEqual(["build-output:issue-9/target"]);
    expect((await run(ctxOf(w), { path: w.paths.root, age: "stale" })).status).toBe("applied");
    expect(existsSync(target)).toBe(false);
    expect(existsSync(wt)).toBe(true);
    expect(existsSync(join(wt, "Cargo.toml"))).toBe(true);
    expect(existsSync(join(wt, "keep.txt"))).toBe(true);
    cargoTarget(wt, 180); age(wt, 5);
    expect(await listed("stale", { activeIssues: () => [9] })).toEqual([]);
    expect(await listed("urgent", { activeIssues: () => [9] })).toEqual([]);
    cargoTarget(wt, 5); age(wt, 5);
    expect(await listed("stale")).toEqual([]);
    expect(existsSync(target)).toBe(true);
    cargoTarget(wt, 180); age(wt, 5);
    await writeClaim(w.paths, { issue: 9, state: initialChainState(9), worktree: wt, started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: "9-implement-1-x" });
    expect(await listed("stale")).toEqual([]);
    expect(await listed("urgent")).toEqual([]);
  });

  it("saves the swept worktree's commits with the bytes git wrote (spec 415 AC-7)", async () => {
    const w = await world();
    const w8 = w.worktree(8, true);
    writeFileSync(join(w8, "probe.dat"), PROBE);
    git(w8, "add", "probe.dat");
    git(w8, "commit", "-q", "-m", "probe");
    age(w8, 600);
    const c = ctxOf(w);
    expect((await run(c, { path: w.tmp, age: "stale" })).status).toBe("applied");
    expect((await run(c, { path: w.paths.root, age: "stale" })).status).toBe("applied");
    const patches = readdirSync(w.paths.patchesSweep);
    expect(patches).toHaveLength(1);
    expect(readFileSync(join(w.paths.patchesSweep, patches[0])).includes(PROBE.subarray(0, PROBE.length - 1))).toBe(true);
  });

  it("removes only the stale root and the unclaimed worktree, and saves the worktree's commits (AC-4)", async () => {
    const w = await world();
    put(join(w.tmp, `${PREFIX}stale`)); age(join(w.tmp, `${PREFIX}stale`), 180);
    put(join(w.tmp, `${PREFIX}fresh`));
    put(join(w.tmp, "claude-1000")); put(join(w.tmp, "node-compile-cache")); writeFileSync(join(w.tmp, "unrelated"), "x");
    const w7 = w.worktree(7, false), w8 = w.worktree(8, true);
    await writeClaim(w.paths, { issue: 7, state: initialChainState(7), worktree: w7, started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: null });
    age(w7, 600); age(w8, 600);
    put(join(w.paths.runs, "r1")); put(join(w.paths.usage, "u"), 2);
    const snapshot = () => ({ tmp: readdirSync(w.tmp).sort(), runs: readdirSync(join(w.paths.runs, "r1")), usage: readdirSync(join(w.paths.usage, "u")), cc: readdirSync(join(w.tmp, "claude-1000")), unrelated: readFileSync(join(w.tmp, "unrelated"), "utf8") });
    const lines: Record<string, unknown>[] = [];
    const c = ctxOf(w, lines);
    expect((await run(c, { path: w.tmp, age: "stale" })).status).toBe("applied");
    expect((await run(c, { path: w.paths.root, age: "stale" })).status).toBe("applied");
    expect(existsSync(join(w.tmp, `${PREFIX}stale`))).toBe(false);
    expect(existsSync(join(w.tmp, `${PREFIX}fresh`))).toBe(true);
    expect(snapshot().tmp).toEqual([`${PREFIX}fresh`, "claude-1000", "node-compile-cache", "unrelated"].sort());
    expect(existsSync(w8)).toBe(false);
    expect(existsSync(w7)).toBe(true);
    const patches = readdirSync(w.paths.patchesSweep);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatch(/^issue-8-/);
    expect(readFileSync(join(w.paths.patchesSweep, patches[0]), "utf8")).toContain("unpushed work");
    expect(git(w.pair.repo, "worktree", "list")).not.toContain("issue-8");
    const rows = await readJsonLines<{ status: string; undo: unknown; agent: string }>(w.paths.actionsLog);
    expect(rows.map((r) => [r.status, r.undo, r.agent])).toEqual([["applied", null, "scheduler"], ["applied", null, "scheduler"]]);
    expect(lines.map((l) => l.kind)).toEqual(["disk-sweep", "disk-sweep"]);
    expect(lines[1]).toMatchObject({ removed: ["issue-8"], patches: [join(w.paths.patchesSweep, patches[0])] });
    expect(snapshot().runs).toEqual(["f0", "f1", "f2"]);
  });

  it("removes the Cargo output of a blocked worktree and keeps its files, its commits and its registration", async () => {
    const w = await world();
    const w9 = w.worktree(9, true);
    writeFileSync(join(w.paths.blocked, "9.json"), "{}");
    const target = cargoTarget(join(w9, "backend"), 600);
    age(w9, 600);
    const lines: Record<string, unknown>[] = [];
    expect((await run(ctxOf(w, lines), { path: w.paths.root, age: "stale" })).status).toBe("applied");
    expect(existsSync(target)).toBe(false);
    expect(readFileSync(join(w9, "new.txt"), "utf8")).toBe("work\n");
    expect(readFileSync(join(w9, "backend", "Cargo.toml"), "utf8")).toBe("[workspace]\n");
    expect(git(w9, "log", "-1", "--format=%s")).toContain("unpushed work");
    expect(git(w.pair.repo, "worktree", "list")).toContain("issue-9");
    expect(existsSync(w.paths.patchesSweep) ? readdirSync(w.paths.patchesSweep) : []).toEqual([]);
    // target, CACHEDIR.TAG, debug, deps and its 4 files, .fingerprint and its file
    expect(lines).toEqual([expect.objectContaining({ kind: "disk-sweep", removed: ["issue-9/backend/target"], freed_inodes: 10, patches: [] })]);
  });

  it("removes only a Cargo output not written to for the age at the top of the temporary directory (spec 409 AC-4)", async () => {
    const w = await world();
    tempOutput(join(w.tmp, "stage-out"), 180);
    tempOutput(join(w.tmp, "stage-live"), 180, 5);
    put(join(w.tmp, "claude-1000")); mkdirSync(join(w.tmp, "cache")); writeFileSync(join(w.tmp, "cache", "CACHEDIR.TAG"), "x"); writeFileSync(join(w.tmp, "unrelated"), "x");
    for (const p of ["claude-1000", "cache", "unrelated"]) age(join(w.tmp, p), 600);
    const keep = () => {
      const walk = (p: string): string[] => lstatSync(p).isDirectory() ? [p, ...readdirSync(p).flatMap((n) => walk(join(p, n)))] : [p];
      return ["stage-live", "claude-1000", "cache", "unrelated"].flatMap((n) => walk(join(w.tmp, n))).sort();
    };
    const snapshot = keep();
    const lines: Record<string, unknown>[] = [];
    expect((await run(ctxOf(w, lines), { path: w.tmp, age: "stale" })).status).toBe("applied");
    expect(existsSync(join(w.tmp, "stage-out"))).toBe(false);
    expect(keep()).toEqual(snapshot);
    expect(existsSync(w.paths.patchesSweep) ? readdirSync(w.paths.patchesSweep) : []).toEqual([]);
    // stage-out, its two marks, debug, deps and one file
    expect(lines).toEqual([expect.objectContaining({ kind: "disk-sweep", removed: ["stage-out"], freed_inodes: 6, patches: [] })]);
  });

  it("at the urgent age takes a root 20 minutes old and leaves one 10 minutes old", async () => {
    const w = await world();
    put(join(w.tmp, `${PREFIX}a`)); age(join(w.tmp, `${PREFIX}a`), 20);
    put(join(w.tmp, `${PREFIX}b`)); age(join(w.tmp, `${PREFIX}b`), 10);
    expect((await run(ctxOf(w), { path: w.tmp, age: "urgent" })).status).toBe("applied");
    expect(readdirSync(w.tmp)).toEqual([`${PREFIX}b`]);
  });
});

describe("sweepVolumes", () => {
  type Space = Record<string, FreeSpace>;
  async function tickWorld(space: () => Space) {
    const w = await world();
    const logs: Record<string, unknown>[] = [], notes: { gate: string; label: string; text: string }[] = [], events: { event: string; payload: Record<string, unknown> }[] = [];
    let now = NOW;
    const memory = newSweepMemory();
    const hook: { notify?: (n: unknown) => Promise<void>; emit?: () => Promise<void>; buildSpace?: SweepDeps["buildSpace"]; outside?: SweepDeps["outside"] } = {};
    const deps = (): SweepDeps => ({
      memory, buildSpace: hook.buildSpace, outside: hook.outside,
      paths: w.paths, repoDir: w.pair.repo, agentsDir: "agents", now: () => now, gh: { rerunWorkflowRun: async () => {}, cancelWorkflowRun: async () => {} },
      freeSpace: async (p) => { const s = space()[p]; if (!s) throw new Error("no such volume"); return s; },
      log: (r) => logs.push(r), notifier: { notify: async (n) => { await hook.notify?.(n); notes.push(n); } }, emitEvent: async (event, payload) => { await hook.emit?.(); events.push({ event, payload: payload as Record<string, unknown> }); },
    });
    return { ...w, logs, notes, events, hook, step: () => sweepVolumes(deps()), advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
  }
  const ample = (w: { tmp: string; paths: StatePaths }): Space => ({ [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 1_000_000 }, [w.paths.root]: { bytes: 20 * 2 ** 30, inodes: 1_000_000 } });

  // Spec 498 AC-1, AC-2: the hourly sweep reads the free space again after a removal; the floors stay on the first reading.
  const staleRoot = (w: { tmp: string }) => {
    const root = join(w.tmp, `${PREFIX}stale`);
    big(join(root, "blob"), 4 * MIB);
    return root;
  };
  const GIB = 2 ** 30;

  it("hourly removal: the report and measurement hold the reading after it (spec 498 AC-1)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    const root = staleRoot(w);
    put(join(w.tmp, "other"));
    const F = allocated(root);
    const at = (gone: boolean): Space => ({ ...ample(w), [w.tmp]: { bytes: 20 * GIB - (gone ? 0 : F), inodes: 1_000_000, used: 100 * GIB + (gone ? 0 : F) } });
    // the world's reader answers by whether the root still exists
    const spaceOf = () => at(!existsSync(root));
    space = new Proxy({} as Space, { get: (_t, k: string) => spaceOf()[k], has: (_t, k: string) => k in spaceOf() });
    await w.step();
    const first = (await readDiskSweep(w.paths))!.volumes.find((v) => v.path === w.tmp)!;
    expect(existsSync(root)).toBe(true);
    age(root, 180);
    w.advance(3600_000);
    await w.step();
    expect(existsSync(root)).toBe(false);
    const second = (await readDiskSweep(w.paths))!.volumes.find((v) => v.path === w.tmp)!;
    expect(second.free_bytes).toBe(20 * GIB);
    expect(second.usage!.used_bytes).toBe(first.usage!.used_bytes! - F);
    expect(second.usage!.elsewhere_bytes).toBe(first.usage!.elsewhere_bytes);
    expect(second.usage!.change).toEqual(expect.objectContaining({ walked_bytes: -F, free_bytes: F, elsewhere_bytes: 0 }));
  });

  it("hourly removal: a failed later reading is logged and the first reading stands (spec 498 AC-1)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    const root = staleRoot(w); age(root, 180);
    const all = ample(w);
    space = new Proxy({} as Space, { get: (_t, k: string) => (k === w.tmp && !existsSync(root) ? undefined : all[k]), has: () => true });
    await w.step();
    expect(w.logs.filter((l) => l.kind === "host-space-unknown")).toEqual([expect.objectContaining({ path: w.tmp, error: "no such volume" })]);
    const rep = (await readDiskSweep(w.paths))!.volumes.find((v) => v.path === w.tmp)!;
    expect(rep.free_bytes).toBe(20 * GIB);
  });

  it("hourly removal: the floors are judged on the first reading (spec 498 AC-2)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    const root = staleRoot(w); age(root, 180);
    const all = ample(w);
    const low: FreeSpace = { bytes: GIB, inodes: 1_000_000 };
    space = new Proxy({} as Space, { get: (_t, k: string) => (k === w.tmp && !existsSync(root) ? low : all[k]), has: () => true });
    await w.step();
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep"]);
    let rep = (await readDiskSweep(w.paths))!.volumes.find((v) => v.path === w.tmp)!;
    expect(rep.free_bytes).toBe(GIB);
    expect(rep.low_since).toBeUndefined();
    expect(w.notes).toEqual([]); expect(w.events).toEqual([]);
    w.advance(60_000);
    await w.step();
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep", "disk-sweep-urgent", "disk-sweep-holders"]);
    rep = (await readDiskSweep(w.paths))!.volumes.find((v) => v.path === w.tmp)!;
    expect(rep.low_since).toBeDefined();
  });

  it("sweeps urgently once for a waiting build above the sweep floors, and not again without a new request (spec 362 AC-5)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    let asked = true;
    w.hook.buildSpace = { takeSweepRequest: () => { const r = asked; asked = false; return r; }, blocked: () => null };
    const urgent = async (): Promise<number> => (await readJsonLines<{ kind?: string; args?: { age?: string } }>(w.paths.actionsLog)).filter((r) => r.kind === "sweep_volume" && r.args?.age === "urgent").length;
    await w.step();
    const lines = w.logs.filter((l) => l.kind === "disk-sweep-urgent");
    expect(lines).toEqual([{ kind: "disk-sweep-urgent", path: w.paths.root, free_bytes: 20 * 2 ** 30, free_inodes: 1_000_000, reason: "build-waiting" }]);
    expect(await urgent()).toBe(1);
    expect((await readDiskSweep(w.paths))?.volumes.find((v) => v.path === w.paths.root)?.low_since).toBeUndefined();
    w.logs.length = 0;
    await w.step();
    expect(w.logs.filter((l) => l.kind === "disk-sweep-urgent")).toEqual([]);
    expect(await urgent()).toBe(1);
  });

  it("alarms once for a blocked build above the launch floors, and recovers when it is no longer blocked (spec 362 AC-6)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    let blocked: { issue: number; stage: string; required_bytes: number; at: string } | null = { issue: 9, stage: "implement", required_bytes: 10 * 2 ** 30, at: "2026-12-21T12:00:00Z" };
    w.hook.buildSpace = { takeSweepRequest: () => false, blocked: () => blocked };
    await w.step();
    await w.step();
    const clause = ", with issue #9's implement stage waiting for 10240 MiB";
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0].text).toContain(`20480 MiB and 1000000 free inodes${clause}`);
    expect(w.logs.filter((l) => l.kind === "disk-sweep-alarm")).toHaveLength(1);
    expect(w.events.filter((e) => e.event === "infra_alarm")).toHaveLength(1);
    expect(readFileSync(w.paths.findingsQueue, "utf8")).toContain(clause);
    blocked = null;
    await w.step();
    expect(w.logs.filter((l) => l.kind === "disk-sweep-recovered")).toHaveLength(1);
  });

  it("sweeps stale leftovers once an hour and logs nothing when there are none", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    await w.step();
    expect(w.logs).toEqual([]);
    expect((await readDiskSweep(w.paths))?.volumes.map((v) => v.removed)).toEqual([0, 0]);
    put(join(w.tmp, `${PREFIX}old`)); age(join(w.tmp, `${PREFIX}old`), 180);
    await w.step();
    expect(existsSync(join(w.tmp, `${PREFIX}old`))).toBe(true);
    w.advance(3600_000);
    await w.step();
    expect(existsSync(join(w.tmp, `${PREFIX}old`))).toBe(false);
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep"]);
    expect((await readDiskSweep(w.paths))?.volumes[0]).toMatchObject({ path: w.tmp, removed: 1 });
    expect(w.notes).toEqual([]);
  });

  it("sweeps urgently under a sweep floor, alarms once when still under a launch floor, and recovers", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    put(join(w.tmp, `${PREFIX}fresh`));
    space = { ...ample(w), [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 500 } };
    await w.step();
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep-urgent", "disk-sweep-alarm"]);
    expect(w.notes).toHaveLength(1);
    expect(w.notes[0]).toMatchObject({ gate: "infra", label: "disk_full" });
    expect(w.notes[0].text).toContain(w.tmp);
    expect(w.notes[0].text).toContain("500");
    expect(w.notes[0].text).toContain(`${PREFIX}fresh`);
    const queue = readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(queue).toHaveLength(1);
    expect(queue[0].finding).toMatchObject({ what: "host volume low after sweep", where: w.tmp, stops_pipeline: true });
    expect(w.events).toHaveLength(1);
    expect(w.events[0].payload).toMatchObject({ kind: "disk_full", path: w.tmp });
    expect("issue" in w.events[0].payload).toBe(false);
    expect((await readDiskSweep(w.paths))?.volumes[0].episode?.alarmed).toBe(true);
    w.advance(60_000);
    await w.step();
    expect(w.notes).toHaveLength(1);
    expect(w.events).toHaveLength(1);
    space = ample(w);
    w.advance(60_000);
    await w.step();
    expect(w.logs.at(-1)).toMatchObject({ kind: "disk-sweep-recovered", path: w.tmp });
    expect((await readDiskSweep(w.paths))?.volumes[0].episode).toBeUndefined();
  });

  it("does the alarm's four parts in order, notification first (spec 114 AC-4)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    const order: string[] = [];
    w.hook.notify = async () => { order.push("notify"); };
    const log = w.logs.push.bind(w.logs);
    w.logs.push = (...r) => { if (r[0]!.kind === "disk-sweep-alarm") order.push("log"); return log(...r); };
    space = { ...ample(w), [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 500 } };
    await w.step();
    expect(order).toEqual(["notify", "log"]);
    expect(w.events).toHaveLength(1);
  });

  it("with every state write failing: one notification, nothing appended; the first sweep that can write appends one finding and one event (spec 114 AC-4)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    space = { ...ample(w), [w.paths.root]: { bytes: 1000, inodes: 1_000_000 } };
    const sw = installEnospc(w.paths.root);
    w.hook.emit = async () => { if (sw.on) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
    try {
      for (let i = 0; i < 3; i++) { w.advance(60_000); await w.step().catch(() => {}); }
      expect(w.notes).toHaveLength(1);
      expect(w.events).toHaveLength(0);
      expect(existsSync(w.paths.findingsQueue)).toBe(false);
      sw.on = false;
      w.advance(60_000);
      await w.step().catch(() => {});
      w.advance(60_000);
      await w.step().catch(() => {});
      expect(w.notes).toHaveLength(1);
      const queue = readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({ timestamp: new Date(NOW.getTime() + 60_000).toISOString(), finding: { what: "host volume low after sweep" } });
      expect(w.events.filter((e) => e.event === "infra_alarm")).toHaveLength(1);
    } finally { sw.restore(); }
  });

  // Spec 501 AC-1: a full state volume does not stop the urgent sweep.
  it("removes the stale test root on both volumes while every state write fails (spec 501 AC-1)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    const root = join(w.tmp, `${PREFIX}full`);
    put(root); age(root, 20);
    space = { [w.tmp]: { bytes: 1000, inodes: 1_000_000 }, [w.paths.root]: { bytes: 1000, inodes: 1_000_000 } };
    const sw = installEnospc(w.paths.root);
    let rejection = "";
    try {
      await w.step().catch((e: unknown) => { rejection = String(e); });
      expect(existsSync(root)).toBe(false);
      expect(existsSync(w.paths.actionsLog)).toBe(false);
      expect(w.logs.filter((l) => l.kind === "disk-sweep-urgent")).toHaveLength(2);
      const removal = w.logs.filter((l) => l.kind === "disk-sweep" && l.path === w.tmp);
      expect(removal).toHaveLength(1);
      expect(JSON.stringify(removal[0].removed)).toContain(`${PREFIX}full`);
      expect(rejection).not.toContain("sweep_volume");
    } finally { sw.restore(); }
  });

  /** Captures the ids of the rows held while the service log cannot be written: the line goes to stderr. */
  const heldLines = () => {
    const lines: { id: string; status: string; error: string }[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation(((chunk: unknown) => {
      for (const l of String(chunk).split("\n")) { const i = l.indexOf("{"); if (i >= 0 && l.includes('"action-row-held"')) lines.push(JSON.parse(l.slice(i))); }
      return true;
    }) as typeof process.stderr.write);
    return { lines, stop: () => spy.mockRestore() };
  };
  const readEvents = (paths: StatePaths) => fsp.readdir(paths.events).then(async (names) => (await Promise.all(names.filter((n) => /^\d{4}-\d{2}\.jsonl$/.test(n)).map((n) => readJsonLines<{ kind: string; payload: { id?: string } }>(join(paths.events, n))))).flat());

  it("writes the held rows before the next step reads a volume, each id once in the log and the event store (spec 501 AC-3)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    const both: Space = { [w.tmp]: { bytes: 1000, inodes: 1_000_000 }, [w.paths.root]: { bytes: 1000, inodes: 1_000_000 } };
    let firstRead: string[] | null = null;
    space = new Proxy({} as Space, { get: (_t, k: string) => { firstRead ??= existsSync(w.paths.actionsLog) ? readFileSync(w.paths.actionsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l).id) : []; return both[k]; }, has: (_t, k: string) => k in both });
    const sw = installEnospc(w.paths.root);
    const held = heldLines();
    try {
      await w.step().catch(() => {});
      const ids = held.lines.map((l) => l.id);
      expect(ids).toHaveLength(2);
      expect(held.lines.every((l) => l.status === "applied")).toBe(true);
      expect(existsSync(w.paths.actionsLog)).toBe(false);
      sw.on = false;
      firstRead = null;
      for (let i = 0; i < 2; i++) {
        w.advance(60_000);
        await w.step();
        if (i === 0) expect(firstRead).toEqual(ids);
        const rows = (await readJsonLines<{ id: string; agent: string; status: string; args: { path: string; age: string } }>(w.paths.actionsLog));
        expect(rows.slice(0, 2).map((r) => r.id)).toEqual(ids);
        for (const id of ids) {
          const mine = rows.filter((r) => r.id === id);
          expect(mine).toHaveLength(1);
          expect(mine[0]).toMatchObject({ agent: "scheduler", status: "applied", args: { age: "urgent" } });
        }
        expect(rows.slice(0, 2).map((r) => r.args.path).sort()).toEqual([w.tmp, w.paths.root].sort());
        const events = await readEvents(w.paths);
        for (const id of ids) expect(events.filter((e) => e.kind === "action" && e.payload.id === id)).toHaveLength(1);
      }
    } finally { held.stop(); sw.restore(); }
  });

  it("a worktree whose work cannot be saved stays, and its held row is written as failed (spec 501 AC-5)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    const wt = w.worktree(5, false);
    writeFileSync(join(wt, "dirty.txt"), "unsaved\n");
    age(wt, 600);
    space = { ...ample(w), [w.paths.root]: { bytes: 1000, inodes: 1_000_000 } };
    const sw = installEnospc(w.paths.root);
    const held = heldLines();
    try {
      await w.step().catch(() => {});
      expect(existsSync(wt)).toBe(true);
      expect(existsSync(join(wt, "dirty.txt"))).toBe(true);
      expect(held.lines).toHaveLength(1);
      expect(held.lines[0].status).toBe("failed");
      sw.on = false;
      w.advance(60_000);
      await w.step().catch(() => {});
      const row = (await readJsonLines<{ id: string; status: string; reason?: string }>(w.paths.actionsLog)).find((r) => r.id === held.lines[0].id);
      expect(row?.status).toBe("failed");
      expect(row?.reason).toMatch(/^could not remove/);
    } finally { held.stop(); sw.restore(); }
  });

  it("a notification that rejects with a space failure is sent again by the next sweep and not by the third (spec 114 AC-4)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    let calls = 0;
    w.hook.notify = async () => { calls++; if (calls === 1) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
    space = { ...ample(w), [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 500 } };
    await w.step();
    expect(w.notes).toHaveLength(0);
    w.advance(60_000); await w.step();
    expect(w.notes).toHaveLength(1);
    w.advance(60_000); await w.step();
    expect(calls).toBe(2);
  });

  it("sweeps but does not alarm between the sweep floors and the launch floors", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    put(join(w.tmp, `${PREFIX}old`)); age(join(w.tmp, `${PREFIX}old`), 180);
    space = { ...ample(w), [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 50_000 } };
    await w.step();
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep-urgent", "disk-sweep", "disk-sweep-holders"]);
    expect(w.notes).toEqual([]);
    expect(w.events).toEqual([]);
  });

  const short = (w: { tmp: string; paths: StatePaths }, free: Partial<FreeSpace> = {}): Space => ({ ...ample(w), [w.tmp]: { bytes: 2 ** 30, inodes: 1_000_000, ...free } });
  const spellLines = (logs: Record<string, unknown>[]) => logs.filter((l) => l.kind === "disk-sweep-holders");

  it("measures a low spell once, when it starts, and again for the next spell (spec 323 AC-5)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    put(join(w.tmp, "claude-1000"));
    space = short(w);
    for (let i = 0; i < 3; i++) { await w.step(); w.advance(60_000); }
    expect(spellLines(w.logs)).toHaveLength(1);
    expect(Object.keys(spellLines(w.logs)[0])).toEqual(["kind", "path", "free_bytes", "free_inodes", "usage", "holders"]);
    expect((await readDiskSweep(w.paths))?.volumes[0]).toMatchObject({ low_since: NOW.toISOString(), holders: [{ name: "claude-1000" }], usage: { at: NOW.toISOString() } });
    expect((await readDiskSweep(w.paths))?.volumes[1]).toMatchObject({ largest: [], files: expect.any(Array) });
    expect(w.notes).toEqual([]);
    expect(w.events).toEqual([]);
    space = ample(w);
    await w.step();
    expect((await readDiskSweep(w.paths))?.volumes[0].low_since).toBeUndefined();
    w.advance(60_000);
    space = short(w);
    await w.step();
    expect(spellLines(w.logs)).toHaveLength(2);
  });

  it("does not start the spell again when disk-sweep.json cannot be written (spec 323 AC-5)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    space = short(w);
    const sw = installEnospc(w.paths.root);
    try {
      for (let i = 0; i < 3; i++) { await w.step().catch(() => {}); w.advance(60_000); }
      expect(await readDiskSweep(w.paths)).toBeNull();
      expect(spellLines(w.logs)).toHaveLength(1);
    } finally { sw.restore(); }
  });

  it("writes no holders line when the alarm is raised on that tick, nor when the urgent sweep lifts the volume (spec 323 AC-5)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    space = short(w, { bytes: 100 * 2 ** 20 });
    await w.step();
    expect(w.logs.map((l) => l.kind)).toEqual(["disk-sweep-urgent", "disk-sweep-alarm"]);
    const lifted = await tickWorld(() => space);
    let reads = 0;
    space = short(lifted);
    const low = space[lifted.tmp];
    Object.defineProperty(space, lifted.tmp, { get: () => (reads++ === 0 ? low : ample(lifted)[lifted.tmp]) });
    await lifted.step();
    expect(lifted.logs.map((l) => l.kind)).toEqual(["disk-sweep-urgent"]);
    expect((await readDiskSweep(lifted.paths))?.volumes[0].low_since).toBeUndefined();
  });

  it("says where the bytes are in the alarm's line, event, message and finding, and removes nothing (spec 323 AC-6)", async () => {
    const MiB = 2 ** 20, GiB = 2 ** 30;
    let space: Space = {};
    const w = await tickWorld(() => space);
    const on = (bytes: number, used: number): Space => ({ [w.tmp]: { bytes: 20 * GiB, inodes: 1_000_000 }, [w.paths.root]: { bytes, inodes: 1_000_000, used } });
    space = on(20 * GiB, 100 * GiB);
    await w.step();
    const wt = w.worktree(7, false);
    await writeClaim(w.paths, { issue: 7, state: initialChainState(7), worktree: wt, started_at: NOW.toISOString(), last_activity_at: NOW.toISOString(), run_id: "7-implement-1-x" });
    const target = cargoTarget(join(wt, "backend"), 600);
    big(join(target, "debug", "deps", "lib.rlib"), 8 * MiB);
    big(join(w.paths.runs, "r1", "out.log"), 4 * MiB);
    space = on(100 * MiB, 101 * GiB);
    w.advance(60_000);
    await w.step();
    const line = w.logs.find((l) => l.kind === "disk-sweep-alarm") as Record<string, any>;
    expect(Object.keys(line)).toEqual(["kind", "path", "free_bytes", "free_inodes", "removed", "usage", "holders", "largest", "files"]);
    expect(line.removed).toBe(0);
    expect(existsSync(target)).toBe(true);
    const rise = GiB - line.usage.change.walked_bytes;
    const evidence = JSON.parse(readFileSync(w.paths.findingsQueue, "utf8").trim()).finding.evidence as string;
    for (const record of [line, w.events[0].payload as Record<string, any>]) {
      expect(record.largest).toContainEqual(expect.objectContaining({ name: "worktrees/issue-7/backend/target", held: "running" }));
      expect(record.files).toContainEqual(expect.objectContaining({ name: "runs/r1/out.log" }));
      expect(record.usage.change).toMatchObject({ since: NOW.toISOString(), elsewhere_bytes: rise });
    }
    for (const text of [w.notes[0].text, evidence]) {
      expect(text).toMatch(/`worktrees\/issue-7\/backend\/target` \(8 MiB, held: running\)/);
      expect(text).toContain("`runs/r1/out.log` (4 MiB)");
      expect(text).toContain("Used elsewhere on the volume: ");
      expect(text).toContain(`elsewhere on the volume +${Math.floor(rise / MiB)} MiB.`);
      expect(text).toContain(`Change since ${NOW.toISOString()}: free space -`);
    }
  });

  it("names what uses the volume outside the state directory, and what changed, without a path (spec 519 AC-5)", async () => {
    const MiB = 2 ** 20, GiB = 2 ** 30;
    let space: Space = {};
    const w = await tickWorld(() => space);
    let cache = 100 * MiB, docker = 2 * GiB;
    w.hook.outside = async () => [
      { name: "deleted-open", skipped: "unavailable" }, { name: "docker", path: "/secret/docker/root", bytes: docker },
      { name: "temp", path: "/secret/tmp", skipped: "other-volume" }, { name: "hil-runner", skipped: "missing" },
      { name: "cache", path: "/secret/home/.cache", bytes: cache }, { name: "repository", path: "/secret/repo", skipped: "overlap" },
    ];
    const on = (bytes: number, used: number): Space => ({ [w.tmp]: { bytes: 20 * GiB, inodes: 1_000_000 }, [w.paths.root]: { bytes, inodes: 1_000_000, used } });
    space = on(20 * GiB, 100 * GiB);
    await w.step();
    cache += 5000 * MiB;
    space = on(100 * MiB, 106 * GiB);
    w.advance(60_000);
    await w.step();
    const line = w.logs.find((l) => l.kind === "disk-sweep-alarm") as Record<string, any>;
    expect(Object.keys(line)[5]).toBe("usage");
    expect(line.usage.outside).toHaveLength(6);
    expect((w.events[0].payload as Record<string, any>).usage.change.outside).toEqual({ docker: 0, cache: 5000 * MiB });
    const evidence = JSON.parse(readFileSync(w.paths.findingsQueue, "utf8").trim()).finding.evidence as string;
    for (const text of [w.notes[0].text, evidence]) {
      expect(text).toMatch(/Used elsewhere on the volume: [^.]*\. Outside the state directory: `deleted-open` \(not available\); `docker` \(2048 MiB\); `temp` \(another file system\); `hil-runner` \(absent\); `cache` \(5100 MiB\); `repository` \(overlaps another entry\)\. Not attributed: \d+ MiB\./);
      expect(text).toContain(`Change outside the state directory since ${NOW.toISOString()}: \`docker\` +0 MiB; \`cache\` +5000 MiB; not attributed `);
      expect(text).not.toContain("/secret");
    }
  });

  it("judges a volume with no inodes on bytes only, and skips one whose space cannot be read", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    space = { [w.tmp]: { bytes: 20 * 2 ** 30, inodes: null } };
    await w.step();
    expect(w.logs).toEqual([{ kind: "host-space-unknown", path: w.paths.root, error: "no such volume" }]);
    expect(w.notes).toEqual([]);
  });
  const corrupt: [string, string][] = [
    ["empty", ""], ["whitespace-only", " \n\t"], ["NUL-filled", "\u0000".repeat(64)], ["truncated", '{"last_at":'], ["non-object", "[1]"],
  ];
  const unreadable = (logs: Record<string, unknown>[]) => logs.filter((l) => l.kind === "state-file-unreadable");
  const readError = async (paths: StatePaths): Promise<StateFileError> => readDiskSweep(paths).then(() => { throw new Error("readable"); }, (e) => e as StateFileError);
  const root = (w: { tmp: string }, name: string, min?: number): string => {
    const path = put(join(w.tmp, `${PREFIX}${name}`));
    if (min !== undefined) age(path, min);
    return path;
  };

  it.each(corrupt)("rebuilds a %s report on this tick and keeps the hourly interval (spec 328 AC-1, AC-2)", async (_name, text) => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    const old = root(w, "old", 180), fresh = root(w, "fresh");
    const standing = put(join(w.paths.worktrees, "standing-x")); age(standing, 600);
    writeFileSync(w.paths.diskSweep, text);
    const error = await readError(w.paths);
    await w.step();
    expect(unreadable(w.logs)).toEqual([{ kind: "state-file-unreadable", file: w.paths.diskSweep, error: error.message }]);
    expect(w.logs.map((l) => l.kind)).toEqual(["state-file-unreadable", "disk-sweep", "disk-sweep"]);
    const rows = await readJsonLines<{ status: string; kind: string; args: unknown }>(w.paths.actionsLog);
    expect(rows.map((r) => [r.kind, r.status, r.args])).toEqual([w.tmp, w.paths.root].map((path) => ["sweep_volume", "applied", { path, age: "stale" }]));
    expect([existsSync(old), existsSync(standing), existsSync(fresh)]).toEqual([false, false, true]);
    const report = await readDiskSweep(w.paths);
    expect(report?.last_at).toBe(NOW.toISOString());
    expect(report?.volumes.map((v) => [v.path, v.free_bytes, v.free_inodes, v.removed])).toEqual([[w.tmp, 20 * 2 ** 30, 1_000_000, 1], [w.paths.root, 20 * 2 ** 30, 1_000_000, 1]]);
    expect([w.notes, w.events, existsSync(w.paths.findingsQueue)]).toEqual([[], [], false]);
    const later = root(w, "later", 180);
    w.advance(60_000);
    await w.step();
    expect(existsSync(later)).toBe(true);
    w.advance(3600_000);
    await w.step();
    expect(existsSync(later)).toBe(false);
    expect(unreadable(w.logs)).toHaveLength(1);
  });

  it("logs nothing about a missing or readable report (spec 328 AC-1)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    await w.step();
    w.advance(60_000);
    await w.step();
    expect(w.logs).toEqual([]);
    expect((await readDiskSweep(w.paths))?.last_at).toBe(NOW.toISOString());
  });

  it("still rejects an initial read error that is not a StateFileError (spec 328 AC-1)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space); space = ample(w);
    const old = root(w, "old", 180);
    Object.defineProperty(w.paths, "diskSweep", { get: () => { throw new TypeError("unrelated"); } });
    await expect(w.step()).rejects.toThrow(new TypeError("unrelated"));
    expect(existsSync(old)).toBe(true);
    expect(w.logs).toEqual([]);
  });

  it("sweeps and alarms past a directory at the report path, and keeps the replacement error visible (spec 328 AC-4)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    space = { ...ample(w), [w.tmp]: { bytes: 20 * 2 ** 30, inodes: 500 } };
    const old = root(w, "old", 180);
    mkdirSync(w.paths.diskSweep);
    const error = await readError(w.paths);
    expect(error).toBeInstanceOf(StateFileError);
    await expect(w.step()).rejects.toMatchObject({ code: expect.stringMatching(/^(EISDIR|ENOTEMPTY|EEXIST)$/) });
    expect(unreadable(w.logs)).toEqual([{ kind: "state-file-unreadable", file: w.paths.diskSweep, error: error.message }]);
    expect(existsSync(old)).toBe(false);
    expect([w.notes.length, w.events.length]).toEqual([1, 1]);
    expect(statSync(w.paths.diskSweep).isDirectory()).toBe(true);
  });

  it("sweeps urgently, alarms in order with current numbers, and does not repeat the alarm when the report is corrupted again (spec 328 AC-3)", async () => {
    let space: Space = {};
    const w = await tickWorld(() => space);
    const low: FreeSpace = { bytes: 20 * 2 ** 30, inodes: 500 };
    let reads = 0;
    space = { ...ample(w), [w.tmp]: low };
    // The second read, after the urgent action, gives another number: it is the one judged and reported.
    Object.defineProperty(space, w.tmp, { get: () => (reads++ === 0 ? low : { ...low, inodes: 600 }) });
    const old = root(w, "old", 20);
    const order: string[] = [];
    let failEmit = true;
    w.hook.notify = async () => { order.push("notify"); };
    w.hook.emit = async () => {
      order.push("alarm");
      if (failEmit) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    };
    const push = w.logs.push.bind(w.logs);
    w.logs.push = (...r) => {
      if (r[0]!.kind === "disk-sweep-alarm") order.push(`log:${existsSync(w.paths.findingsQueue)}`);
      return push(...r);
    };
    const queue = () => readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    writeFileSync(w.paths.diskSweep, "");
    await w.step();
    expect(existsSync(old)).toBe(false);
    expect(reads).toBe(2);
    expect(order).toEqual(["notify", "log:false", "alarm"]);
    expect(w.notes[0].text).toContain("600 free inodes");
    expect(queue()).toHaveLength(1);
    expect(queue()[0].finding.evidence).toContain("600 free inodes");
    expect(w.logs.find((l) => l.kind === "disk-sweep-alarm")).toMatchObject({ path: w.tmp, free_inodes: 600 });
    expect((await readDiskSweep(w.paths))?.volumes[0].episode).toEqual({ since: NOW.toISOString(), alarmed: true });

    failEmit = false;
    for (let i = 0; i < 2; i++) {
      writeFileSync(w.paths.diskSweep, "\u0000".repeat(8));
      w.advance(60_000);
      await w.step();
    }
    expect(order).toEqual(["notify", "log:false", "alarm", "alarm"]);
    expect(queue()).toHaveLength(1);
    expect(w.events).toHaveLength(1);
    expect(w.events[0].payload).toMatchObject({ kind: "disk_full", path: w.tmp, since: NOW.toISOString(), free_inodes: 600 });
    expect((await readDiskSweep(w.paths))?.volumes[0].episode).toEqual({ since: NOW.toISOString(), alarmed: true });
  });

  it("keeps sweeping and alarming while the report cannot be replaced, then replaces it (spec 328 AC-4)", async () => {
    const { installEnospc } = await import("./helpers/enospc-fs.mjs");
    let space: Space = {};
    const w = await tickWorld(() => space);
    let inspected = 0;
    const low: FreeSpace = { bytes: 20 * 2 ** 30, inodes: 500 };
    space = { ...ample(w), [w.tmp]: low };
    Object.defineProperty(space, w.tmp, { get: () => { inspected++; return low; } });
    const corrupted = "\u0000".repeat(16);
    writeFileSync(w.paths.diskSweep, corrupted);
    const sw = installEnospc(w.paths.diskSweep + ".tmp");
    w.hook.emit = async () => { if (sw.on) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" }); };
    try {
      for (let i = 0; i < 2; i++) {
        const old = root(w, `old${i}`, 20);
        const seen = inspected;
        await expect(w.step()).rejects.toThrow("ENOSPC");
        expect(inspected).toBeGreaterThan(seen);
        expect(existsSync(old)).toBe(false);
        expect(w.notes).toHaveLength(1);
        expect(readFileSync(w.paths.diskSweep, "utf8")).toBe(corrupted);
        w.advance(60_000);
      }
      expect(w.events).toEqual([]);
      sw.on = false;
      await w.step();
      w.advance(60_000);
      await w.step();
    } finally { sw.restore(); }
    expect((await readDiskSweep(w.paths))?.volumes[0].episode).toEqual({ since: NOW.toISOString(), alarmed: true });
    expect(w.notes).toHaveLength(1);
    expect(w.logs.filter((l) => l.kind === "disk-sweep-alarm")).toHaveLength(1);
    expect(w.events).toHaveLength(1);
    expect(readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
  });
});

describe("readDiskSweep (spec 132 AC-2)", () => {
  it("rejects an unreadable report naming its path, and returns a missing or valid one as before", async () => {
    const paths = statePaths(mkdtempSync(join(tmpdir(), "sweep-read-")));
    await ensureStateDirs(paths);
    expect(await readDiskSweep(paths)).toBeNull();
    writeFileSync(paths.diskSweep, JSON.stringify({ last_at: NOW.toISOString(), volumes: [] }));
    expect(await readDiskSweep(paths)).toEqual({ last_at: NOW.toISOString(), volumes: [] });
    writeFileSync(paths.diskSweep, "");
    const read = readDiskSweep(paths);
    await expect(read).rejects.toBeInstanceOf(StateFileError);
    await expect(read).rejects.toMatchObject({ file: paths.diskSweep, message: `${paths.diskSweep}: empty file` });
  });
});
