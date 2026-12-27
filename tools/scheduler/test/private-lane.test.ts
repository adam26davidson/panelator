import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PrivateLaneConfig } from "../src/config.ts";
import type { JobInfo, LaneApi, RunInfo, WorkflowInfo } from "../src/lanes/api.ts";
import { laneApi } from "../src/lanes/api.ts";
import { ensureLaneClone, lanes } from "../src/lanes/lane.ts";
import { CI_PATH, afterPush, checkLane, countMinutes, jobMinutes, laneReady, laneTick, pushMain, readLane, retryRefused, type LaneCtx } from "../src/lanes/private.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { writeTokenTo } from "../src/lanes/token-file.ts";
import { Octokit } from "octokit";
import { mockGitHub } from "./helpers/mock-github.ts";
import { rm } from "node:fs/promises";

const cfg: PrivateLaneConfig = { repo: "o/sec", actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 };
const err = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

async function world(over: Partial<{ repo: () => Promise<{ private: boolean; has_issues: boolean }>; head: string; main: string | null }> = {}) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "lane-")));
  await ensureStateDirs(paths);
  let now = new Date("2026-12-27T10:00:00Z");
  const notices: { label: string; text: string; contact?: unknown }[] = [];
  const cleared: unknown[] = [];
  const gitCalls: string[][] = [];
  const logs: Record<string, unknown>[] = [];
  const reqs: string[] = [];
  const st = { repo: over.repo ?? (async () => ({ private: true, has_issues: true })), head: over.head ?? "a".repeat(40), main: over.main ?? null as string | null,
    workflows: [] as WorkflowInfo[], runs: [] as RunInfo[], completed: [] as RunInfo[], prRuns: [] as RunInfo[], jobs: {} as Record<number, JobInfo[]>, cancelled: [] as number[], disabled: [] as number[], reruns: [] as number[], mintFails: 0 };
  const api: LaneApi = {
    repo: async () => { reqs.push("repo"); return st.repo(); },
    mainRef: async () => { reqs.push("main"); return st.main; },
    workflows: async () => { reqs.push("workflows"); return st.workflows; },
    disableWorkflow: async (id) => { reqs.push("disable"); st.disabled.push(id); st.workflows.find((w) => w.id === id)!.state = "disabled_manually"; },
    enableWorkflow: async () => { reqs.push("enable"); },
    pushRuns: async (sha) => { reqs.push("pushRuns"); return st.runs.filter((r) => r.head_sha === sha); },
    pullRequestRuns: async () => { reqs.push("prRuns"); return st.prRuns; },
    cancelRun: async (id) => { reqs.push("cancel"); st.cancelled.push(id); },
    completedRuns: async () => { reqs.push("completed"); return st.completed; },
    jobs: async (id) => { reqs.push("jobs"); return st.jobs[id] ?? []; },
    rerunFailed: async (id) => { reqs.push("rerun"); st.reruns.push(id); },
  };
  const app = {
    installationToken: async () => { if (st.mintFails) throw err(st.mintFails); return { token: "t", expires_at: "2099-01-01T00:00:00Z" }; },
    refreshLaneToken: async (p: typeof paths) => { await writeTokenTo(p.privateLaneToken, { token: "ghs_priv", expires_at: "2099-01-01T00:00:00Z" }); return { token: "ghs_priv", expires_at: "2099-01-01T00:00:00Z" }; },
    removeLaneToken: async (p: typeof paths) => { await rm(p.privateLaneToken, { force: true }); },
  };
  const ctx: LaneCtx = {
    cfg, paths, api, app, now: () => now, log: (r) => { logs.push(r); },
    notifier: { notify: async (n) => { notices.push(n); }, clear: async (s) => { cleared.push(s); } },
    publicHead: async () => st.head, isAncestor: async () => false, prepare: async () => {}, git: async (a) => { gitCalls.push(a); return ""; },
  };
  return { ctx, paths, st, notices, cleared, gitCalls, reqs, logs, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}
const job = (o: Partial<JobInfo> = {}): JobInfo => ({ started_at: "2026-12-27T10:00:00Z", completed_at: "2026-12-27T10:01:00Z", conclusion: "success", runner_name: "r", steps: 3, run_attempt: 1, ...o });
const run = (id: number, o: Partial<RunInfo> = {}): RunInfo => ({ id, path: CI_PATH, event: "push", status: "completed", conclusion: "success", head_sha: "a".repeat(40), completed_at: "2026-12-27T10:05:00Z", ...o });

describe("spec 550 AC-2: the lanes", () => {
  it("describes the public lane and the private one", () => {
    const p = statePaths("/s");
    expect(lanes({ repo: "o/r" }, p, "/clone")).toEqual([{ name: "public", repo: "o/r", repoDir: "/clone", worktrees: p.worktrees, records: p, tokenFile: p.token }]);
    const [, priv] = lanes({ repo: "o/r", private_lane: cfg }, p, "/clone");
    expect(priv).toMatchObject({ name: "private", repo: "o/sec", repoDir: "/s/lanes/private/repo", worktrees: "/s/lanes/private/worktrees", tokenFile: "/s/lanes/private/token.json" });
    expect(priv!.records.root).toBe("/s/lanes/private/state");
  });
  it("creates the clone with its two remotes and refuses a clone with another origin, changing nothing", async () => {
    const root = mkdtempSync(join(tmpdir(), "lane-"));
    const p = statePaths(root);
    const [, priv] = lanes({ repo: "o/r", private_lane: cfg }, p, "/clone");
    await ensureLaneClone(priv!, "/public/clone");
    const remote = (n: string) => execFileSync("git", ["remote", "get-url", n], { cwd: priv!.repoDir, encoding: "utf8" }).trim();
    expect(remote("origin")).toBe("https://github.com/o/sec.git");
    expect(remote("public")).toBe("/public/clone");
    await ensureLaneClone(priv!, "/public/clone");
    execFileSync("git", ["remote", "set-url", "origin", "https://github.com/o/other.git"], { cwd: priv!.repoDir });
    await expect(ensureLaneClone(priv!, "/public/clone")).rejects.toThrow(/origin/);
    expect(remote("origin")).toBe("https://github.com/o/other.git");
    expect(existsSync(p.privateLaneWorktrees)).toBe(false);
    expect(existsSync(p.privateLaneRecords)).toBe(false);
  });
});

describe("spec 550 AC-6, AC-7: readiness reported once per change", () => {
  it("drives missing, missing, public, ready, ready through three notices", async () => {
    const w = await world();
    const seq: (() => Promise<{ private: boolean; has_issues: boolean }>)[] = [
      async () => { throw err(404); }, async () => { throw err(404); }, async () => ({ private: false, has_issues: true }),
      async () => ({ private: true, has_issues: true }), async () => ({ private: true, has_issues: true }),
    ];
    for (const r of seq) { w.st.repo = r; await checkLane(w.ctx); }
    expect(w.notices.map((n) => n.label)).toEqual(["private-lane-missing", "private-lane-public", "private-lane-ready"]);
    expect(w.notices[0]!.text).toContain("1. On GitHub create");
    expect(w.notices[0]!.text).toContain("3. In Settings");
    expect(w.notices[0]!.text).not.toContain("2. Leave");
    expect(w.notices[1]!.text).toContain("1. On GitHub create");
    expect(w.notices[1]!.text).not.toContain("3. In Settings");
    expect(w.cleared).toHaveLength(3);
    expect((await readLane(w.paths)).reported).toBe("ready");
  });
  it("maps issues-off, 403 and a refused mint to their states, and leaves the state on a 5xx", async () => {
    const w = await world();
    w.st.repo = async () => ({ private: true, has_issues: false });
    expect((await checkLane(w.ctx)).state).toBe("issues-off");
    w.st.repo = async () => { throw err(403); };
    expect((await checkLane(w.ctx)).state).toBe("unreachable");
    w.st.repo = async () => ({ private: true, has_issues: true });
    w.st.mintFails = 403;
    expect((await checkLane(w.ctx)).state).toBe("unreachable");
    w.st.mintFails = 0;
    expect((await checkLane(w.ctx)).state).toBe("ready");
    w.st.repo = async () => { throw err(503); };
    expect(await checkLane(w.ctx)).toEqual({ state: "ready", observed: null });
    expect(await laneReady(w.ctx)).toBe(true);
  });
});

describe("spec 550 AC-8: pushMain", () => {
  it("starts no git process, deletes the token and reports public for a repository found public", async () => {
    const w = await world({ repo: async () => ({ private: false, has_issues: true }) });
    await writeTokenTo(w.paths.privateLaneToken, { token: "x", expires_at: "2099-01-01T00:00:00Z" });
    expect((await pushMain(w.ctx)).pushed).toBe(false);
    expect(w.gitCalls).toEqual([]);
    expect(existsSync(w.paths.privateLaneToken)).toBe(false);
    expect((await readLane(w.paths)).state).toBe("public");
    expect(w.notices.map((n) => n.label)).toEqual(["private-lane-public"]);
  });
  it("refuses a commit that does not hold the public head, and a repository that cannot be checked", async () => {
    const w = await world();
    expect((await pushMain(w.ctx, "b".repeat(40))).pushed).toBe(false);
    w.st.repo = async () => { throw err(503); };
    expect((await pushMain(w.ctx)).pushed).toBe(false);
    expect(w.gitCalls).toEqual([]);
  });
  it("fetches from public and pushes the one ref with the lease of the private main last read", async () => {
    const w = await world({ main: null });
    expect((await pushMain(w.ctx)).pushed).toBe(true);
    expect(w.gitCalls).toEqual([["fetch", "--no-tags", "public", "a".repeat(40)], ["push", "--force-with-lease=main:", "origin", `${"a".repeat(40)}:refs/heads/main`]]);
    const x = await world({ main: "c".repeat(40) });
    x.ctx.isAncestor = async () => true;
    expect((await pushMain(x.ctx, "d".repeat(40))).pushed).toBe(true);
    expect(x.gitCalls[1]).toEqual(["push", `--force-with-lease=main:${"c".repeat(40)}`, "origin", `${"d".repeat(40)}:refs/heads/main`]);
  });
});

describe("spec 550 AC-9: workflows and the runs a push starts", () => {
  it("disables every workflow but ci.yml and cancels only the push runs of the pushed commit", async () => {
    const w = await world({ main: null });
    await pushMain(w.ctx);
    w.st.workflows = [{ id: 1, path: CI_PATH, state: "active" }, { id: 2, path: ".github/workflows/hil.yml", state: "active" }];
    w.st.runs = [run(10, { status: "in_progress" }), run(11, { status: "completed" }), run(12, { head_sha: "z" }), run(13, { path: ".github/workflows/hil.yml", status: "queued" })];
    w.advance(60_000);
    await afterPush(w.ctx);
    expect(w.st.disabled).toEqual([2]);
    expect(w.st.cancelled).toEqual([10, 13]);
    expect((await readLane(w.paths)).pushed?.ci_seen).toBe(true);
  });
  it("turns to actions-off when no ci.yml run is listed in ten minutes, and the daily check pushes once and returns to ready", async () => {
    const w = await world({ main: null });
    await checkLane(w.ctx);
    await pushMain(w.ctx);
    w.advance(11 * 60_000);
    await afterPush(w.ctx);
    expect((await readLane(w.paths)).state).toBe("actions-off");
    expect(existsSync(w.paths.privateLaneToken)).toBe(false);
    // the maintainer turns Actions on; the public main has moved
    w.st.main = "e".repeat(40);
    w.gitCalls.length = 0;
    w.advance(25 * 3_600_000);
    await laneTick(w.ctx);
    expect(w.gitCalls.filter((g) => g[0] === "push")).toHaveLength(1);
    w.st.runs = [run(20, { status: "in_progress" })];
    w.advance(45_000);
    await laneTick(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
  });
  it("pushes nothing and stays actions-off when the heads are equal", async () => {
    const w = await world({ main: "a".repeat(40) });
    await checkLane(w.ctx);
    const { updateLane } = await import("../src/lanes/private.ts");
    await updateLane(w.paths, (f) => { f.state = "actions-off"; });
    w.advance(25 * 3_600_000);
    await laneTick(w.ctx);
    expect(w.gitCalls).toEqual([]);
    expect((await readLane(w.paths)).state).toBe("actions-off");
  });
});

describe("spec 550 AC-10: minutes", () => {
  it("rounds each job up to a whole minute", () => {
    expect(jobMinutes({ started_at: "2026-12-27T10:00:00Z", completed_at: "2026-12-27T10:01:01Z" })).toBe(2);
    expect(jobMinutes({ started_at: "2026-12-27T10:00:00Z", completed_at: "2026-12-27T10:01:00Z" })).toBe(1);
  });
  it("counts a run once, and sends the 80% notice once a month", async () => {
    const w = await world();
    w.st.completed = [run(1)];
    w.st.jobs[1] = [job({ completed_at: "2026-12-27T10:21:01Z" }), job({ completed_at: "2026-12-27T11:00:00Z", started_at: "2026-12-27T10:00:00Z" })];
    await countMinutes(w.ctx);
    await countMinutes(w.ctx);
    const lines = readFileSync(w.paths.privateLaneMinutes, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toEqual([{ run: 1, path: CI_PATH, event: "push", month: "2026-12", minutes: 22 + 60 }]);
    w.st.completed = [run(1), run(2)];
    w.st.jobs[2] = [job({ completed_at: "2026-12-27T11:00:00Z", started_at: "2026-12-26T00:00:00Z" })];
    for (let i = 0; i < 2; i++) await countMinutes(w.ctx);
    expect(w.notices.filter((n) => n.label === "private-lane-minutes-80")).toHaveLength(1);
  });
  it("turns a refused job into one funds notice and the re-run that starts clears it", async () => {
    const w = await world();
    await checkLane(w.ctx);
    w.st.completed = [run(5, { conclusion: "failure" })];
    w.st.jobs[5] = [job({ conclusion: "failure", steps: 0, runner_name: null, started_at: null, completed_at: null })];
    await countMinutes(w.ctx);
    await countMinutes(w.ctx);
    expect((await readLane(w.paths)).state).toBe("minutes");
    const funds = w.notices.filter((n) => n.label === "private-lane-minutes");
    expect(funds).toHaveLength(1);
    expect(funds[0]!.contact).toMatchObject({ kind: "funds", request: { type: "funds", amount_usd: 25 } });
    expect(funds[0]!.text).toContain("0.008");
    expect(funds[0]!.text).toContain("secure production-grade product");
    await retryRefused(w.ctx);
    expect(w.st.reruns).toEqual([5]);
    w.st.jobs[5] = [job({ conclusion: null, steps: 0, runner_name: null, started_at: null, completed_at: null, run_attempt: 2 })];
    await retryRefused(w.ctx);
    expect(w.st.reruns).toEqual([5]);
    w.st.jobs[5] = [job({ run_attempt: 2 })];
    await retryRefused(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
    expect(w.notices.at(-1)!.label).toBe("private-lane-ready");
  });
});

describe("spec 550 AC-10: a run with a started job and a refused job", () => {
  it("stays in minutes, asks for the re-run and clears only when a job of the re-run starts", async () => {
    const w = await world();
    await checkLane(w.ctx);
    w.st.completed = [run(77, { conclusion: "failure" })];
    const refusedJob = { conclusion: "failure", steps: 0, runner_name: null, started_at: null, completed_at: null };
    w.st.jobs[77] = [job({ runner_name: "GitHub Actions 3", steps: 4 }), job(refusedJob)];
    await laneTick(w.ctx, { force: true });
    expect((await readLane(w.paths)).state).toBe("minutes");
    expect(w.st.reruns).toEqual([77]);
    expect(w.notices.at(-1)!.label).toBe("private-lane-minutes");
    w.st.jobs[77] = [job({ runner_name: "GitHub Actions 3", steps: 4 }), job({ ...refusedJob, conclusion: null, run_attempt: 2 })];
    await retryRefused(w.ctx);
    expect((await readLane(w.paths)).state).toBe("minutes");
    w.st.jobs[77] = [job({ runner_name: "GitHub Actions 3", steps: 4 }), job({ run_attempt: 2 })];
    await retryRefused(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
  });
});

describe("spec 550 AC-6: a forced check that could not tell stays pending", () => {
  it("laneTick reports pending on a 502 and not once a state is observed", async () => {
    const w = await world({ repo: async () => { throw err(502); } });
    expect((await laneTick(w.ctx, { force: true })).pending).toBe(true);
    w.st.repo = async () => ({ private: true, has_issues: true });
    expect((await laneTick(w.ctx, { force: true })).pending).toBe(false);
  });
});

describe("spec 550 AC-4: the lane token refresh while ready", () => {
  it("refreshLaneIfReady writes the token on the timer and only when the lane is ready", async () => {
    const { refreshLaneIfReady } = await import("../src/lanes/private.ts");
    const w = await world();
    await refreshLaneIfReady(w.ctx, { force: true });
    expect(existsSync(w.paths.privateLaneToken)).toBe(false);
    await checkLane(w.ctx);
    await refreshLaneIfReady(w.ctx, { force: true });
    expect(existsSync(w.paths.privateLaneToken)).toBe(true);
  });
});

describe("spec 550 AC-11: the lane starts no chain", () => {
  it("a day's ticks ask for the repository, its workflows, runs and jobs and nothing else", async () => {
    const w = await world({ main: "a".repeat(40) });
    w.st.workflows = [{ id: 1, path: CI_PATH, state: "active" }];
    for (let i = 0; i < 50; i++) { await laneTick(w.ctx); w.advance(45_000 * 2); }
    const kinds = new Set(w.reqs);
    for (const k of kinds) expect(["repo", "main", "workflows", "disable", "enable", "pushRuns", "cancel", "completed", "jobs", "rerun"]).toContain(k);
    expect(existsSync(w.paths.privateLaneWorktrees)).toBe(false);
    expect(existsSync(w.paths.privateLaneRecords)).toBe(false);
    expect(await laneReady(w.ctx)).toBe(true);
    expect(existsSync(w.paths.privateLaneToken)).toBe(true);
  });
});

describe("spec 550 AC-6 to AC-10: the requests", () => {
  it("map to the REST routes with their filters", async () => {
    const gh = mockGitHub([
      { method: "GET", path: /^\/repos\/o\/sec$/, reply: () => ({ body: { private: true, has_issues: true } }) },
      { method: "GET", path: /^\/repos\/o\/sec\/git\/ref\/heads\/main$/, reply: () => ({ status: 409, body: { message: "Git Repository is empty." } }) },
      { method: "GET", path: /^\/repos\/o\/sec\/actions\/workflows$/, reply: () => ({ body: { total_count: 1, workflows: [{ id: 3, path: CI_PATH, state: "active" }] } }) },
      { method: "PUT", path: /^\/repos\/o\/sec\/actions\/workflows\/3\/disable$/, reply: () => ({ status: 204, body: null }) },
      { method: "GET", path: /^\/repos\/o\/sec\/actions\/runs$/, reply: () => ({ body: { total_count: 1, workflow_runs: [{ id: 9, path: `${CI_PATH}@refs/heads/main`, event: "push", status: "completed", conclusion: "success", head_sha: "s", updated_at: "2026-12-27T10:00:00Z" }] } }) },
      { method: "GET", path: /^\/repos\/o\/sec\/actions\/runs\/9\/jobs$/, reply: () => ({ body: { total_count: 1, jobs: [{ started_at: "a", completed_at: "b", conclusion: "success", runner_name: "r", steps: [{}, {}] }] } }) },
    ]);
    const api = laneApi(new Octokit({ auth: "t", request: { fetch: gh.fetch }, throttle: { enabled: false } } as never), "o/sec");
    expect(await api.repo()).toEqual({ private: true, has_issues: true });
    expect(await api.mainRef()).toBeNull();
    expect(await api.workflows()).toEqual([{ id: 3, path: CI_PATH, state: "active" }]);
    await api.disableWorkflow(3);
    expect((await api.pushRuns("s"))[0]).toMatchObject({ id: 9, path: CI_PATH });
    expect(gh.calls.find((c) => c.url.includes("head_sha=s"))!.url).toContain("event=push");
    expect(gh.calls.find((c) => c.url.includes("head_sha=s"))!.url).toContain("branch=main");
    expect((await api.jobs(9))[0]).toMatchObject({ runner_name: "r", steps: 2 });
    await api.completedRuns();
    expect(gh.calls.some((c) => c.url.includes("status=completed"))).toBe(true);
  });
});

describe("spec 550 AC-1: without the setting", () => {
  it("removes a stale lane token, creates no lane directory and makes no request", async () => {
    const { buildLaneCtx } = await import("../src/lanes/wire.ts");
    const paths = statePaths(mkdtempSync(join(tmpdir(), "lane-")));
    await writeTokenTo(paths.privateLaneToken, { token: "x", expires_at: "2099-01-01T00:00:00Z" });
    const ctx = await buildLaneCtx({ cfg: { repo: "o/r" }, paths, app: {} as never, notifier: { notify: async () => {} }, repoDir: "/x", binDir: "/b", now: () => new Date(), log: () => {} });
    expect(ctx).toBeUndefined();
    expect(existsSync(paths.privateLaneToken)).toBe(false);
    expect(existsSync(paths.privateLaneClone)).toBe(false);
    expect(existsSync(paths.privateLaneWorktrees)).toBe(false);
  });
});

describe("spec 558 AC-15: the recovery from actions-off while a fix holds the lane", () => {
  const ledgerRow = (state: string) => JSON.stringify({ id: "G1", ref: null, title: "t", severity: "high", paths: [], created_at: "2026-12-01T00:00:00Z", state, at: "2026-12-01T00:00:00Z", by: "private-chain", private_issue: 3 }) + "\n";
  async function off(state: string | null, main: string) {
    const w = await world({ main: null });
    await checkLane(w.ctx);
    await pushMain(w.ctx);
    w.advance(11 * 60_000);
    await afterPush(w.ctx);
    expect((await readLane(w.paths)).state).toBe("actions-off");
    if (state) { const { mkdir, writeFile } = await import("node:fs/promises"); const { dirname } = await import("node:path"); await mkdir(dirname(w.paths.advisoryLedger), { recursive: true }); await writeFile(w.paths.advisoryLedger, ledgerRow(state)); }
    w.st.main = main;
    w.st.head = "e".repeat(40);
    w.gitCalls.length = 0;
    w.advance(25 * 3_600_000);
    return w;
  }
  it("pushes nothing and logs the deferral once when a held fix merged work into the private main; keeps the token", async () => {
    const w = await off("private", "d".repeat(40));
    await laneTick(w.ctx);
    expect(w.gitCalls.filter((g) => g[0] === "push")).toEqual([]);
    expect(w.logs.filter((l) => l.kind === "private-lane-recover-deferred")).toHaveLength(1);
    expect(w.logs.find((l) => l.kind === "private-lane-recover-deferred")).toMatchObject({ advisory: "G1" });
    expect((await readLane(w.paths)).state).toBe("actions-off");
    expect(existsSync(w.paths.privateLaneToken)).toBe(true);
  });
  it("pushes once as before when the private main is the last pushed commit", async () => {
    const w = await off("private", "a".repeat(40));
    const sha = (await readLane(w.paths)).pushed!.sha;
    w.st.main = sha;
    await laneTick(w.ctx);
    expect(w.gitCalls.filter((g) => g[0] === "push")).toHaveLength(1);
  });
  it("returns to ready on a ci.yml pull_request run created after the listing ended, and not on one within it", async () => {
    const w = await off("landing", "d".repeat(40));
    const at = Date.parse((await readLane(w.paths)).pushed!.at);
    w.st.prRuns = [run(31, { event: "pull_request", created_at: new Date(at + 5 * 60_000).toISOString() })];
    await laneTick(w.ctx);
    expect((await readLane(w.paths)).state).toBe("actions-off");
    w.st.prRuns = [run(32, { event: "pull_request", created_at: new Date(at + 11 * 60_000).toISOString() })];
    w.advance(25 * 3_600_000);
    await laneTick(w.ctx);
    expect((await readLane(w.paths)).state).toBe("ready");
    expect(w.gitCalls.filter((g) => g[0] === "push")).toEqual([]);
  });
  it("deletes the token in actions-off when no row holds the lane", async () => {
    const w = await off(null, "a".repeat(40));
    await writeTokenTo(w.paths.privateLaneToken, { token: "x", expires_at: "2099-01-01T00:00:00Z" });
    await laneTick(w.ctx, { force: true });
    expect(existsSync(w.paths.privateLaneToken)).toBe(false);
  });
});
