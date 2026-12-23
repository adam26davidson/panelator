import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { ChainState } from "../src/chain/types.ts";
import type { Claim } from "../src/state/claims.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";
import { ghRoutes, onSpec7, setup } from "./helpers/driver-harness.ts";

/** Spec 398 AC-1 and AC-6: what the driver reads of main's checks, and how it applies `retest_main`. */
describe("driver: a stale result on main is re-tested (spec 398)", () => {
  const url = (run: number) => `https://github.com/o/r/actions/runs/${run}/job/600`;
  const failedRun = { id: 41, name: "test", status: "completed", conclusion: "failure", details_url: url(500) };
  const hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const mainRun = (over: Record<string, unknown> = {}) => ({ id: 77, name: "test", status: "completed", conclusion: "success", details_url: url(700), completed_at: hours(48), ...over });
  const mainSha = (pair: ReturnType<typeof repoPair>) => git(pair.repo, "rev-parse", "origin/main").trim();

  type Opts = { main: (n: number) => unknown[]; rerun?: number; onMainRead?: (pair: ReturnType<typeof repoPair>) => void };
  const world = async (o: Opts) => {
    let pairRef: ReturnType<typeof repoPair> | null = null;
    let mainReads = 0;
    const routes = (sha: string): Route[] => [
      ...ghRoutes(sha, { headRef: "spec-7", prs: { 9: { headRef: "spec-7" } } }).filter((r) => !/check-runs|rerequest/.test(String(r.path))),
      {
        method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
        reply: (m) => {
          const runs = m[1] === mainSha(pairRef!) ? o.main(++mainReads) : [failedRun];
          if (m[1] === mainSha(pairRef!) && mainReads === 1) o.onMainRead?.(pairRef!);
          return { body: { total_count: runs.length, check_runs: runs } };
        },
      },
      { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/(\d+)\/rerun$/, reply: () => ({ status: o.rerun ?? 201, body: o.rerun ? { message: "no" } : {} }) },
      { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/(\d+)\/rerun-failed-jobs$/, reply: () => ({ status: 201, body: {} }) },
      { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/\d+\/logs$/, reply: () => ({ body: "FAIL x\n" }) },
    ];
    const w = await setup(() => ({}), (sha) => routes(sha), onSpec7);
    pairRef = w.pair;
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (rec) => { logs.push(rec); };
    const head = git(w.claim.worktree, "rev-parse", "HEAD").trim();
    const claim: Claim = { ...w.claim, state: { ...w.claim.state, stage: "verify", track: "spec", pr: { number: 9, head_sha: head } } as ChainState };
    const r = await step(w.deps, claim);
    const posts = w.gh.calls.filter((c) => c.method === "POST").map((c) => c.url);
    return { ...w, r, logs, posts, retest: logs.filter((l) => String(l.kind).startsWith("main-retest")) };
  };

  it("AC-1, AC-6: a stale run is re-run whole once, the PR's jobs are not re-run, and the step waits", async () => {
    const w = await world({ main: () => [mainRun()] });
    expect(w.posts.filter((u) => u.endsWith("/rerun"))).toEqual(["/repos/o/r/actions/runs/700/rerun"]);
    expect(w.posts.filter((u) => u.endsWith("/rerun-failed-jobs"))).toEqual([]);
    expect(w.retest).toEqual([{ kind: "main-retest", issue: 7, sha: mainSha(w.pair), check: "test", run_id: 700 }]);
    expect(w.r.status).toBe("waiting");
    expect(w.r.claim.state).toMatchObject({ stage: "verify", checkRerun: null, mainRetest: { asked: mainSha(w.pair) }, fixes: 0 });
  }, 60_000);

  it("AC-1: the run with the latest completed_at is the one re-run", async () => {
    const w = await world({ main: () => [mainRun({ id: 78, details_url: url(701), completed_at: hours(72) }), mainRun(), mainRun({ id: 79, details_url: url(702), completed_at: null })] });
    expect(w.posts.filter((u) => u.endsWith("/rerun"))).toEqual(["/repos/o/r/actions/runs/700/rerun"]);
  }, 60_000);

  it("AC-1: a run in progress on main is waited for: no request at all, and mainRetest records the wait", async () => {
    const w = await world({ main: () => [mainRun({ status: "in_progress", conclusion: null, completed_at: null })] });
    expect(w.posts).toEqual([]);
    expect(w.r.status).toBe("waiting");
    expect(w.r.claim.state.mainRetest).toMatchObject({ asked: null });
  }, 60_000);

  it.each([
    ["a recent run", () => [mainRun({ completed_at: hours(1) })]],
    ["a run with no completed_at", () => [mainRun({ completed_at: null })]],
    ["a run whose completed_at does not parse", () => [mainRun({ completed_at: "never" })]],
    ["no run on main's head", () => []],
  ])("AC-1: %s is neither stale nor pending: the PR's failed jobs are re-run, main's run is not", async (_n, main) => {
    const w = await world({ main });
    expect(w.posts).toEqual(["/repos/o/r/actions/runs/500/rerun-failed-jobs"]);
    expect(w.retest).toEqual([]);
    expect(w.r.claim.state.mainRetest).toBeNull();
  }, 60_000);

  it("AC-1: a main read that fails gives empty lists: logged, and the PR's failed jobs are re-run", async () => {
    const w = await world({ main: () => { throw new Error("boom"); } });
    expect(w.logs.find((l) => l.kind === "main-checks-unknown")).toMatchObject({ issue: 7 });
    expect(w.posts).toEqual(["/repos/o/r/actions/runs/500/rerun-failed-jobs"]);
  }, 60_000);

  it.each([403, 404, 409, 422])("AC-6: a %i from the re-run is logged as not re-runnable and the step still waits", async (rerun) => {
    const w = await world({ main: () => [mainRun()], rerun });
    expect(w.retest).toEqual([expect.objectContaining({ kind: "main-retest-refused", reason: "not re-runnable", run_id: 700, check: "test" })]);
    expect(w.r.status).toBe("waiting");
    expect(w.posts.filter((u) => u.endsWith("/rerun-failed-jobs"))).toEqual([]);
  }, 60_000);

  it("AC-6: any other error is logged as main-retest-error", async () => {
    const w = await world({ main: () => [mainRun()], rerun: 500 });
    expect(w.retest).toEqual([expect.objectContaining({ kind: "main-retest-error", check: "test", error: expect.any(String) })]);
    expect(w.r.status).toBe("waiting");
  }, 60_000);

  it("AC-6: a second read that finds the run in progress makes no request", async () => {
    const w = await world({ main: (n) => [n === 1 ? mainRun() : mainRun({ status: "in_progress", conclusion: null, completed_at: null })] });
    expect(w.retest).toEqual([expect.objectContaining({ kind: "main-retest-refused", reason: "already running" })]);
    expect(w.posts).toEqual([]);
  }, 60_000);

  it("AC-6: a run whose details_url names no workflow run is refused", async () => {
    const w = await world({ main: () => [mainRun({ details_url: "https://example.com/x" })] });
    expect(w.retest).toEqual([expect.objectContaining({ kind: "main-retest-refused", reason: "no workflow run in details_url" })]);
    expect(w.posts).toEqual([]);
  }, 60_000);

  it("AC-6: when origin/main has moved, no request is made", async () => {
    const w = await world({
      main: () => [mainRun()],
      onMainRead: (pair) => { git(pair.repo, "update-ref", "refs/remotes/origin/main", git(pair.repo, "commit-tree", "origin/main^{tree}", "-m", "main moves").trim()); },
    });
    expect(w.retest).toEqual([expect.objectContaining({ kind: "main-retest-refused", reason: "main moved" })]);
    expect(w.posts).toEqual([]);
  }, 60_000);
});
