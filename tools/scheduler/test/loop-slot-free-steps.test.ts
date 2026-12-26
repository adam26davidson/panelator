import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { agentsDir } from "../src/config.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { recordDowntime } from "../src/service/host.ts";
import { writeBlocked } from "../src/state/blocked.ts";
import { listClaims, readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { writePaused } from "../src/state/paused.ts";
import { commitIn, ghRoutes } from "./helpers/driver-harness.ts";
import { dns, grantLog, issue, prClaim, readyClaim, record, rmClaim, routes, serviceRecords, settled, setup, waiting, type Drive, type Harness } from "./helpers/loop-harness.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git } from "./helpers/repo-pair.ts";

// Spec 346: a claim in verify or merge takes one real driver step a tick, whatever the running slots. The agent runs that
// hold the slots are gated stubs; verify and merge go through the real driver against the recording GitHub mock.

type CheckState = "pending" | "success";

/** A scheduler over real claims: each PR head's required check is mutable, and every slot holder is held by `log`. */
async function world(slots: number, opts: { extra?: Route[]; listed?: unknown[] } = {}) {
  const checks = new Map<string, CheckState>();
  const onCheck = new Map<string, () => void>();
  const failing = new Set<string>();
  const checkRuns: Route = {
    method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
    reply: (m) => {
      const sha = m[1]!;
      onCheck.get(sha)?.();
      // main's own head, and any head not set, is green
      const done = (checks.get(sha) ?? "success") === "success";
      return { body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: done ? "completed" : "in_progress", conclusion: done ? "success" : null }] } };
    },
  };
  const log = grantLog();
  // like the driver, the stub asks before its first step, which is how a pending restart learns that a writer is running
  const drive: Drive = async (d, claim, isStopping) => (isStopping(claim) ? claim : log.drive!(d, claim, isStopping));
  // Spec 387 AC-2: a green verify reads its PR once; any PR here is open and not a draft, after a test's own routes.
  const prRead: Route = { method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m) => ({ body: { number: Number(m[1]), head: { ref: `issue-${m[1]}`, sha: "0".repeat(40) }, base: { ref: "main" }, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", html_url: "u", body: "", user: { login: "x" } } }) };
  const h = await setup([checkRuns, ...(opts.extra ?? []), prRead, ...routes(opts.listed ?? [])], slots, drive);
  h.deps.cfg.required_checks = ["test"];
  // a network failure of one head's check read, thrown past Octokit's own retries
  const read = h.deps.gh.checks.bind(h.deps.gh);
  h.deps.gh.checks = async (sha, ...rest) => {
    if (failing.has(sha)) { onCheck.get(sha)?.(); throw dns(); }
    return read(sha, ...rest);
  };
  h.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
  const logs: Record<string, unknown>[] = [];
  h.deps.log = (rec) => { logs.push(rec as Record<string, unknown>); };
  const releaseAll = async () => {
    for (const key of [...log.grants]) await log.release(key, h.s).catch(() => {});
  };
  onTestFinished(releaseAll);

  /** A verify claim on a real PR head whose required check is `state`. */
  const verify = async (n: number, state: CheckState = "pending") => {
    const c = await prClaim(h, n);
    checks.set(c.pr.head_sha, state);
    return { ...c, sha: c.pr.head_sha };
  };
  const reads = (sha: string) => h.gh.calls.filter((c) => c.url.startsWith(`/repos/o/r/commits/${sha}/check-runs`)).length;
  const stage = async (n: number) => (await readClaim(h.paths, n))?.state.stage;
  return { ...h, log, logs, checks, onCheck, failing, verify, reads, stage };
}
type World = Awaited<ReturnType<typeof world>>;

/** Registers `count` standing agents, each due and held by the grant log as `standing:<name>`. */
async function standingAgents(w: World, count: number) {
  const { loadRegistry } = await import("../src/standing/registry.ts");
  const { EVENT_NAMES } = await import("../src/standing/events.ts");
  const { registryActionsCheck } = await import("../src/actions/index.ts");
  const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
  const { ParameterStore } = await import("../src/parameters/store.ts");
  const { initializeAgents, readAgentState, writeAgentState } = await import("../src/standing/state.ts");
  const all = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
  const names = ["action-audit", ...Object.keys(all).filter((n) => n !== "action-audit")].slice(0, count);
  w.deps.registry = Object.fromEntries(names.map((n) => [n, all[n]!]));
  w.deps.parameters = new ParameterStore(w.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), w.deps.cfg, w.deps.registry));
  await initializeAgents(w.paths, w.deps.registry, w.deps.parameters, w.deps.now());
  for (const name of names) await writeAgentState(w.paths, name, { ...(await readAgentState(w.paths, name))!, next_run: w.deps.now().toISOString() });
  w.deps.runStanding = async (_d, def) => { await w.log.hold(`standing:${def.name}`); };
}

describe("a verify claim's check is read while every slot is held (spec 346 AC-1 to AC-3, AC-6)", () => {
  it.each([
    { name: "one slot, one chain agent", slots: 1, chains: 1, standing: 0, verifies: 1 },
    { name: "four slots, all chain agents", slots: 4, chains: 4, standing: 0, verifies: 1 },
    { name: "one slot, a standing agent", slots: 1, chains: 0, standing: 1, verifies: 1 },
    { name: "four slots, all standing agents", slots: 4, chains: 0, standing: 4, verifies: 2 },
    { name: "four slots, a mixture", slots: 4, chains: 2, standing: 2, verifies: 2 },
    { name: "one slot, more held claims than slots", slots: 1, chains: 1, standing: 0, verifies: 3 },
  ])("$name: pending then green leaves verify on the next tick", async ({ slots, chains, standing, verifies }) => {
    const w = await world(slots);
    if (standing) await standingAgents(w, standing);
    for (let n = 1; n <= chains; n++) await readyClaim(w, n);
    const claims = [];
    for (let i = 0; i < verifies; i++) claims.push({ n: 11 + i, ...(await w.verify(11 + i)) });
    await w.s.tick();
    await settled(w.s, slots);
    const grants = [...w.log.grants];
    expect(grants).toHaveLength(slots);
    for (const c of claims) {
      expect(w.reads(c.sha)).toBe(1);
      expect(await w.stage(c.n)).toBe("verify");
      w.checks.set(c.sha, "success");
    }
    const t = await w.s.tick();
    for (const c of claims) {
      expect(w.reads(c.sha)).toBe(2);
      expect(await w.stage(c.n)).toBe("review");
    }
    expect(w.log.grants).toEqual(grants);
    expect(w.s.active).toBe(slots);
    expect(t.held).toBe(chains + verifies);
    expect(t.errors).toEqual([]);
  }, 90_000);

  it("with a free slot reads once a tick, and grants the next agent stage in listing order in the same tick", async () => {
    const w = await world(1);
    const c = await w.verify(3);
    await w.s.tick();
    expect(w.reads(c.sha)).toBe(1);
    expect(w.log.grants).toEqual([]);
    await readyClaim(w, 5);
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:5"]);
    expect(w.reads(c.sha)).toBe(2);
    await rmClaim(w, 5);
    await w.log.release("chain:5", w.s);
    await readyClaim(w, 6);
    w.checks.set(c.sha, "success");
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.reads(c.sha)).toBe(3);
    // the claim that left verify keeps its place ahead of the higher-numbered one
    expect(w.log.grants).toEqual(["chain:5", "chain:3"]);
  }, 60_000);

  it("keeps the pending window over successive ticks, with no postponement and no wake", async () => {
    const w = await world(1);
    let wakes = 0;
    w.s.wake = () => { wakes++; };
    await readyClaim(w, 1);
    const c = await w.verify(3);
    const since = w.deps.now().toISOString();
    for (let tick = 1; tick <= 3; tick++) {
      await w.s.tick();
      expect(w.reads(c.sha)).toBe(tick);
      const state = (await readClaim(w.paths, 3))!.state;
      expect(state).toMatchObject({ stage: "verify", pendingSince: since });
      expect(state.postponedUntil ?? null).toBeNull();
      w.setNow(new Date(w.deps.now().getTime() + 60_000));
    }
    expect(wakes).toBe(0);
  }, 60_000);

  it.each([
    { name: "inside the six-hour bound once downtime is subtracted", ago: 7, downtime: 2, stage: "verify" },
    { name: "past the six-hour bound", ago: 9, downtime: 2, stage: "fix" },
  ])("$name", async ({ ago, downtime, stage }) => {
    const w = await world(1);
    await readyClaim(w, 1);
    const c = await w.verify(3);
    const now = w.deps.now().getTime();
    const claim = (await readClaim(w.paths, 3))!;
    await writeClaim(w.paths, { ...claim, state: { ...claim.state, pendingSince: new Date(now - ago * 3_600_000).toISOString() } });
    await recordDowntime(w.paths, { from: new Date(now - 4 * 3_600_000).toISOString(), to: new Date(now - (4 - downtime) * 3_600_000).toISOString(), reason: "host" });
    await w.s.tick();
    await settled(w.s, 1);
    expect(await w.stage(3)).toBe(stage);
    // the re-run of the checks is attempted before the fix is saved; the mock's run names no workflow run to re-run
    expect(w.logs.filter((r) => r.kind === "rerun-check-refused")).toHaveLength(stage === "fix" ? 1 : 0);
    expect(w.log.grants).toEqual(["chain:1"]);
    expect(w.reads(c.sha)).toBeGreaterThan(0);
  }, 60_000);
});

describe("a merge claim advances while every slot is held (spec 346 AC-2, AC-6)", () => {
  async function mergeWorld(pr: { head?: string; mergeable?: boolean } = {}) {
    let head = "";
    const gh = ghRoutes("", { prs: { 107: { headRef: "issue-7", head: () => pr.head ?? head, mergeable: pr.mergeable } } }).filter((r) => r.method !== "POST" || !String(r.path).includes("graphql"));
    const w = await world(1, { extra: gh });
    await readyClaim(w, 1);
    await w.s.tick();
    await settled(w.s, 1);
    // the only slot is held before the merge claim exists, so its step cannot run in a free one
    const c = await prClaim(w, 7, { stage: "merge" });
    head = c.pr.head_sha;
    expect(w.s.active).toBe(1);
    await w.s.tick();
    expect(w.s.active).toBe(1);
    expect(w.log.grants).toEqual(["chain:1"]);
    const merges = () => w.gh.calls.filter((x) => x.method === "PUT" && x.url === "/repos/o/r/pulls/107/merge");
    return { ...w, merges, head };
  }

  it("merges a merge-ready PR and ends its chain", async () => {
    const w = await mergeWorld();
    expect(w.merges()).toEqual([expect.objectContaining({ body: expect.objectContaining({ sha: w.head }) })]);
    expect(await readClaim(w.paths, 7)).toBeNull();
  }, 60_000);

  it("sends a moved head back to verify with no merge", async () => {
    const moved = "f".repeat(40);
    const w = await mergeWorld({ head: moved });
    expect(w.merges()).toEqual([]);
    expect((await readClaim(w.paths, 7))?.state).toMatchObject({ stage: "verify", pr: { number: 107, head_sha: moved } });
  }, 60_000);

  it("takes the existing transition for a PR GitHub will not merge", async () => {
    const w = await mergeWorld({ mergeable: false });
    expect(w.merges()).toEqual([]);
    expect(w.logs.filter((r) => r.kind === "transition" && r.issue === 7)).toEqual([expect.objectContaining({ event: "merge_result" })]);
    expect(await w.stage(7)).not.toBe("merge");
  }, 60_000);

  it("updates a stale spec head without an agent slot and returns it to verify (spec 403)", async () => {
    let head = "";
    const w = await world(1, { extra: ghRoutes("", { prs: { 12: { headRef: "spec-7", head: () => head } } }).filter((r) => r.method !== "POST" || !String(r.path).includes("graphql")) });
    await readyClaim(w, 1);
    await w.s.tick();
    await settled(w.s, 1);
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 7);
    git(wt.path, "checkout", "-qb", "spec-7");
    head = commitIn(wt.path, { "specs/010-thing/notes.md": "notes\n" }, "spec work");
    git(wt.path, "push", "-qu", "origin", "spec-7");
    const main = commitIn(w.pair.repo, { "tools/rules.ts": "main changes\n" });
    git(w.pair.repo, "push", "-q", "origin", "main");
    await writeClaim(w.paths, {
      issue: 7, state: { ...initialChainState(7), stage: "merge", track: "spec", pr: { number: 12, head_sha: head } }, worktree: wt.path,
      started_at: w.deps.now().toISOString(), last_activity_at: w.deps.now().toISOString(), run_id: null,
    });
    await w.s.tick();
    const c = (await readClaim(w.paths, 7))!;
    expect(c.state).toMatchObject({ stage: "verify", track: "spec", mainUpdate: null });
    expect(c.state.pr!.head_sha).not.toBe(head);
    expect(git(wt.path, "show", "-s", "--format=%P").trim()).toBe(`${head} ${main}`);
    expect(w.gh.calls.filter((r) => r.method === "PUT" && r.url.includes("/pulls/12/merge"))).toHaveLength(0);
    expect(w.s.active).toBe(1);
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);
  it("saves the plan stage after a spec PR merges, with no agent run", async () => {
    let head = "";
    const w = await world(1, { extra: ghRoutes("", { prs: { 12: { headRef: "spec-7", head: () => head } } }).filter((r) => r.method !== "POST" || !String(r.path).includes("graphql")) });
    await readyClaim(w, 1);
    await w.s.tick();
    await settled(w.s, 1);
    const wt = await ensureWorktree(w.pair.repo, w.pair.worktrees, 7);
    git(wt.path, "checkout", "-q", "-b", "spec-7");
    head = commitIn(wt.path, { "specs/010-thing/notes.md": "notes\n" }, "spec work");
    git(wt.path, "push", "-q", "-u", "origin", "spec-7");
    await writeClaim(w.paths, {
      issue: 7, state: { ...initialChainState(7), stage: "merge", track: "spec", pr: { number: 12, head_sha: head } }, worktree: wt.path,
      started_at: w.deps.now().toISOString(), last_activity_at: w.deps.now().toISOString(), run_id: null,
    });
    expect(w.s.active).toBe(1);
    await w.s.tick();
    expect((await readClaim(w.paths, 7))?.state).toMatchObject({ stage: "plan", track: "issue", pr: null });
    expect(w.s.active).toBe(1);
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);
});

describe("failures and fences of the slot-free step (spec 346 AC-5, AC-6)", () => {
  const noPr = (w: Harness, n: number) => writeClaim(w.paths, {
    issue: n, state: { ...initialChainState(n), stage: "verify" }, worktree: join(w.pair.worktrees, `issue-${n}`),
    started_at: w.deps.now().toISOString(), last_activity_at: w.deps.now().toISOString(), run_id: null,
  });

  it("counts one claim's failure, still advances the next, and releases after three", async () => {
    const w = await world(1);
    await readyClaim(w, 1);
    await noPr(w, 2);
    const c = await w.verify(3, "success");
    await w.s.tick();
    await settled(w.s, 1);
    expect((await readClaim(w.paths, 2))?.state.chainFailures).toMatchObject({ count: 1, last: "verify without a PR (issue 2)" });
    expect(await w.stage(3)).toBe("review");
    expect(w.reads(c.sha)).toBe(1);
    await w.s.tick();
    await w.s.tick();
    expect((await readClaim(w.paths, 2))?.state.chainFailures).toMatchObject({ count: 3 });
    expect((await w.s.tick()).released).toEqual([2]);
    expect(w.logs.filter((r) => r.kind === "error" && r.issue === 2).length).toBeGreaterThanOrEqual(3);
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);

  it("records a transient outage, waits for its retry time, and clears it and the failure count on success", async () => {
    const w = await world(1);
    await readyClaim(w, 1);
    const c = await w.verify(3);
    const claim = (await readClaim(w.paths, 3))!;
    await writeClaim(w.paths, { ...claim, state: { ...claim.state, chainFailures: { count: 2, last: "boom" } } });
    w.failing.add(c.sha);
    await w.s.tick();
    const failed = (await readClaim(w.paths, 3))!;
    expect(failed.outage).toMatchObject({ count: 1 });
    expect(failed.state.chainFailures).toMatchObject({ count: 2 });
    const reads = w.reads(c.sha);
    await w.s.tick();
    expect(w.reads(c.sha)).toBe(reads);
    w.failing.clear();
    w.setNow(new Date(Date.parse(failed.outage!.retry_at) + 1000));
    await w.s.tick();
    const after = (await readClaim(w.paths, 3))!;
    expect(w.reads(c.sha)).toBe(reads + 1);
    expect(after.outage).toBeUndefined();
    expect(after.state.chainFailures).toBeNull();
    expect(serviceRecords(w.paths).filter((r) => r.kind === "transient-outage-over")).toHaveLength(1);
  }, 60_000);

  it("steps no claim that is active, paused or blocked", async () => {
    const w = await world(2);
    await readyClaim(w, 1);
    await w.s.tick();
    await settled(w.s, 1);
    // the running drive's claim now reads verify; its PR check must not be read by a second driver
    const active = await w.verify(1);
    const paused = await w.verify(7);
    await writePaused(w.paths, record());
    const blocked = await w.verify(8);
    const b = (await readClaim(w.paths, 8))!;
    await writeBlocked(w.paths, {
      issue: 8, state: { ...b.state, stage: "blocked" }, worktree: b.worktree, since: w.deps.now().toISOString(),
      condition: { kind: "paths", paths: ["a.txt"], main_sha: git(w.pair.repo, "rev-parse", "origin/main").trim() }, pr: { number: 108, head_sha: blocked.sha }, last_check: null,
    });
    await w.s.tick();
    expect([active, paused, blocked].map((c) => w.reads(c.sha))).toEqual([0, 0, 0]);
  }, 60_000);

  it("applies a rebase_conflict event on a verify claim without launching the fix", async () => {
    const w = await world(1);
    await readyClaim(w, 1);
    await w.verify(3);
    const claim = (await readClaim(w.paths, 3))!;
    await writeClaim(w.paths, { ...claim, pendingEvent: { type: "rebase_conflict", detail: "a.txt" } } as Claim);
    await w.s.tick();
    await settled(w.s, 1);
    const after = (await readClaim(w.paths, 3))!;
    expect(after.state).toMatchObject({ stage: "fix", conflictPending: true });
    expect(after.pendingEvent).toBeUndefined();
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);

  it.each(["stopping", "restart pending", "host paused"])("steps nothing when %s", async (fence) => {
    const w = await world(1);
    const c = await w.verify(3);
    if (fence === "stopping") w.s.stop("test");
    if (fence === "restart pending") w.deps.fastForward = async () => ({ moved: true, changedPaths: ["tools/scheduler/src/service/loop.ts"] });
    if (fence === "host paused") w.deps.freeSpace = async () => ({ bytes: 0, inodes: 0 });
    await w.s.tick();
    expect(w.reads(c.sha)).toBe(0);
  }, 60_000);

  it("steps a verify claim in a serving drain and steps nothing in the full drain (spec 345)", async () => {
    const w = await world(1);
    await readyClaim(w, 1);
    const c = await w.verify(3);
    const start = w.deps.now().getTime();
    w.deps.fastForward = async () => ({ moved: true, changedPaths: ["tools/scheduler/src/service/loop.ts"], after: "ordinary-1", commits: [{ sha: "c1", changedPaths: ["tools/scheduler/src/service/loop.ts"] }] });
    w.deps.gh.commitPullRequests = async () => [{ number: 5, head_ref: "issue-5", body: "", merged: true, labels: [] }] as Awaited<ReturnType<typeof w.deps.gh.commitPullRequests>>;
    w.deps.gh.issueLabels = async () => ["in-progress"];
    await w.s.tick();
    await settled(w.s, 1);
    w.deps.fastForward = async () => ({ moved: false, changedPaths: [] });
    // claim 1's implement run is a writer, so past the deadline the drain serves the ready steps
    w.setNow(new Date(start + 6 * 3_600_000));
    // a new pending window, so the jump does not also reach the six-hour check bound
    const claim = (await readClaim(w.paths, 3))!;
    await writeClaim(w.paths, { ...claim, state: { ...claim.state, pendingSince: w.deps.now().toISOString() } });
    const t = await w.s.tick();
    expect(t.restart?.phase).toBe("serving-drain");
    expect(w.reads(c.sha)).toBe(2);
    expect(await w.stage(3)).toBe("verify");
    w.checks.set(c.sha, "success");
    await w.s.tick();
    expect(await w.stage(3)).toBe("review");
    expect(serviceRecords(w.paths).filter((r) => r.kind === "restart-handoff")).toEqual([]);
    await rmClaim(w, 1);
    await w.log.release("chain:1", w.s);
    const after = await w.s.tick();
    expect(after.restartPending).toBe(true);
    expect(w.reads(c.sha)).toBe(3);
  }, 60_000);

  it("hands off a claim the serving drain fences after its step (spec 345 AC-8)", async () => {
    const w = await world(1);
    await readyClaim(w, 1);
    await w.verify(3);
    const claim = (await readClaim(w.paths, 3))!;
    const start = w.deps.now().getTime();
    w.deps.fastForward = async () => ({ moved: true, changedPaths: ["tools/scheduler/src/service/loop.ts"], after: "ordinary-1", commits: [{ sha: "c1", changedPaths: ["tools/scheduler/src/service/loop.ts"] }] });
    w.deps.gh.commitPullRequests = async () => [{ number: 5, head_ref: "issue-5", body: "", merged: true, labels: [] }] as Awaited<ReturnType<typeof w.deps.gh.commitPullRequests>>;
    w.deps.gh.issueLabels = async () => ["in-progress"];
    await w.s.tick();
    await settled(w.s, 1);
    w.deps.fastForward = async () => ({ moved: false, changedPaths: [] });
    await writeClaim(w.paths, { ...claim, pendingEvent: { type: "rebase_conflict", detail: "a.txt" } } as Claim);
    w.setNow(new Date(start + 6 * 3_600_000));
    await w.s.tick();
    expect(await w.stage(3)).toBe("fix");
    expect(serviceRecords(w.paths).filter((r) => r.kind === "restart-handoff")).toEqual([expect.objectContaining({ issue: 3, stage: "fix", phase: "serving-drain" })]);
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);

  it("starts no second step after a stop during the first", async () => {
    const w = await world(1);
    const first = await w.verify(3, "success");
    const second = await w.verify(4, "success");
    w.onCheck.set(first.sha, () => w.s.stop("test"));
    await w.s.tick();
    expect(w.reads(second.sha)).toBe(0);
    expect(await w.stage(4)).toBe("verify");
    // the stop also keeps the claim that left verify from being granted
    expect(await w.stage(3)).toBe("review");
    expect(w.log.grants).toEqual([]);
  }, 60_000);

  it("starts no second step once a step's failure pauses the host", async () => {
    const w = await world(1);
    const first = await w.verify(3);
    const second = await w.verify(4);
    w.failing.add(first.sha);
    w.onCheck.set(first.sha, () => w.setProbe("EAI_AGAIN"));
    await w.s.tick();
    expect(w.reads(second.sha)).toBe(0);
  }, 60_000);

  it("gives the free slot to an answered resume, not to the claim the step moved out of verify", async () => {
    const w = await world(1, { listed: [waiting()] });
    const c = await w.verify(3, "success");
    await writePaused(w.paths, record({ phase: "resuming", answer: "Use the file store.", reply_comment_id: 501 }));
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.reads(c.sha)).toBe(1);
    expect(await w.stage(3)).toBe("review");
    expect(w.log.grants).toEqual(["chain:7"]);
  }, 60_000);

  it("spec 370 AC-2: a stopper the step moved out of verify gets the free slot ahead of an answered resume; ordinary control keeps the resume first", async () => {
    const run = async (labels: string[]) => {
      const w = await world(1, { listed: [waiting(), issue(3, labels)] });
      const c = await w.verify(3, "success");
      await writePaused(w.paths, record({ phase: "resuming", answer: "Use the file store.", reply_comment_id: 501 }));
      await w.s.tick();
      await settled(w.s, 1);
      expect(w.reads(c.sha)).toBe(1);
      expect(await w.stage(3)).toBe("review");
      return w.log.grants;
    };
    expect(await run(["validated", "class:product"])).toEqual(["chain:7"]);
    expect(await run(["validated", "class:product", "stops-pipeline"])).toEqual(["chain:3"]);
  }, 60_000);

  it("leaves the held count and refused claims as before", async () => {
    const w = await world(1, { listed: [issue(9)] });
    await w.verify(3);
    const t = await w.s.tick();
    expect(t.held).toBe(1);
    expect(t.claimed).toEqual([]);
    expect((await listClaims(w.paths)).map((c) => c.issue)).toEqual([3]);
  }, 60_000);
});

describe("the chain that holds the next merge, and a chain that waits at merge (spec 439 AC-6, AC-7)", () => {
  const heads: Record<number, string> = {};
  const prRoute: Route = { method: "GET", path: /^\/repos\/o\/r\/pulls\/(10\d)$/, reply: (m) => ({ body: { number: Number(m[1]), head: { ref: `issue-${Number(m[1]) - 100}`, sha: heads[Number(m[1])] }, base: { ref: "main" }, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", html_url: "u", body: "", user: { login: "x" } } }) };
  const withHold = async (w: World, n: number, stage: "review" | "verify", since: string) => {
    const { pr } = await prClaim(w, n, { stage });
    heads[pr.number] = pr.head_sha;
    if (stage === "verify") w.checks.set(pr.head_sha, "pending");
    const c = (await readClaim(w.paths, n))!;
    await writeClaim(w.paths, { ...c, state: { ...c.state, mergeHold: { pr: pr.number, head: pr.head_sha, since } } });
  };

  it("AC-6: with one free slot the holder's review starts before an earlier-listed claim; without a holder the first listed starts", async () => {
    const w = await world(1, { extra: [prRoute] });
    await readyClaim(w, 1);
    await withHold(w, 3, "review", new Date(w.deps.now().getTime() - 60_000).toISOString());
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:3"]);
  }, 60_000);

  it("AC-6: a ready pipeline-stopping launch comes before the holder's review", async () => {
    const w = await world(1, { extra: [prRoute], listed: [issue(5, ["validated", "class:product", "stops-pipeline"])] });
    await readyClaim(w, 1);
    await withHold(w, 3, "review", new Date(w.deps.now().getTime() - 60_000).toISOString());
    const stopper = await prClaim(w, 5, { stage: "review" });
    heads[stopper.pr.number] = stopper.pr.head_sha;
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:5"]);
  }, 60_000);

  it("AC-6: an answered resume comes before the holder's review", async () => {
    const w = await world(1, { extra: [prRoute], listed: [waiting()] });
    await readyClaim(w, 1);
    await withHold(w, 3, "review", new Date(w.deps.now().getTime() - 60_000).toISOString());
    await writePaused(w.paths, record({ phase: "resuming", answer: "Use the file store.", reply_comment_id: 501 }));
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:7"]);
  }, 60_000);

  it("spec 486 AC-10: the stacked claims of the train start in train order, ahead of an earlier-listed claim outside it", async () => {
    const w = await world(2, { extra: [prRoute] });
    await readyClaim(w, 1);
    const since = new Date(w.deps.now().getTime() - 60_000).toISOString();
    await withHold(w, 3, "review", since);
    const { pr } = await prClaim(w, 4, { stage: "review" });
    heads[pr.number] = pr.head_sha;
    const holder = (await readClaim(w.paths, 3))!;
    const c = (await readClaim(w.paths, 4))!;
    const at = new Date(w.deps.now().getTime() - 30_000).toISOString();
    await writeClaim(w.paths, { ...c, state: { ...c.state, mergeHold: { pr: pr.number, head: pr.head_sha, since: at },
      stack: { pr: pr.number, base_pr: holder.state.pr!.number, base_issue: 3, before: "a".repeat(40), head: pr.head_sha, base: holder.state.pr!.head_sha, main_sha: "b".repeat(40), since: at, patch_unchanged: true, judged_paths: null } } });
    await w.s.tick();
    await settled(w.s, 2);
    expect(w.log.grants).toEqual(["chain:3", "chain:4"]);
  }, 60_000);

  const stackOn = async (w: World, n: number, baseIssue: number, ageMs: number) => {
    const { pr } = await prClaim(w, n, { stage: "review" });
    heads[pr.number] = pr.head_sha;
    const base = (await readClaim(w.paths, baseIssue))!;
    const c = (await readClaim(w.paths, n))!;
    const at = new Date(w.deps.now().getTime() - ageMs).toISOString();
    await writeClaim(w.paths, { ...c, state: { ...c.state, mergeHold: { pr: pr.number, head: pr.head_sha, since: at },
      stack: { pr: pr.number, base_pr: base.state.pr!.number, base_issue: baseIssue, before: "a".repeat(40), head: pr.head_sha, base: base.state.pr!.head_sha, main_sha: "b".repeat(40), since: at, patch_unchanged: true, judged_paths: null } } });
  };

  it("spec 486 AC-10: a holder and two stacked claims start in train order, whatever their numbers, ahead of an earlier-listed claim", async () => {
    const w = await world(4, { extra: [prRoute] });
    await readyClaim(w, 1);
    await withHold(w, 3, "review", new Date(w.deps.now().getTime() - 60_000).toISOString());
    // Issue 6 is stacked on the holder and issue 4 on issue 6: the train is 3, 6, 4.
    await stackOn(w, 6, 3, 40_000);
    await stackOn(w, 4, 6, 20_000);
    await w.s.tick();
    await settled(w.s, 4);
    expect(w.log.grants).toEqual(["chain:3", "chain:6", "chain:4", "chain:1"]);
  }, 60_000);

  it("spec 486 AC-10: the stacked claims are ranked also when the holder is not among the claims that may start", async () => {
    const w = await world(2, { extra: [prRoute] });
    await readyClaim(w, 1);
    // The holder is in verify with its checks pending: it takes no running slot.
    await withHold(w, 3, "verify", new Date(w.deps.now().getTime() - 60_000).toISOString());
    await stackOn(w, 6, 3, 40_000);
    await stackOn(w, 4, 6, 20_000);
    await w.s.tick();
    await settled(w.s, 2);
    expect(w.log.grants).toEqual(["chain:6", "chain:4"]);
  }, 60_000);

  it("spec 486 AC-10: a ready pipeline-stopping launch comes before the train's", async () => {
    const w = await world(1, { extra: [prRoute], listed: [issue(5, ["validated", "class:product", "stops-pipeline"])] });
    await readyClaim(w, 1);
    await withHold(w, 3, "review", new Date(w.deps.now().getTime() - 60_000).toISOString());
    await stackOn(w, 6, 3, 40_000);
    const stopper = await prClaim(w, 5, { stage: "review" });
    heads[stopper.pr.number] = stopper.pr.head_sha;
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:5"]);
  }, 60_000);

  it("AC-6: without a holder the first claim in listing order starts", async () => {
    const w = await world(1, { extra: [prRoute] });
    await readyClaim(w, 1);
    const { pr } = await prClaim(w, 3, { stage: "review" });
    heads[pr.number] = pr.head_sha;
    await w.s.tick();
    await settled(w.s, 1);
    expect(w.log.grants).toEqual(["chain:1"]);
  }, 60_000);

  it("AC-2, AC-7: a claim that waits at merge takes no slot and is not expired when the waits outlast liveness_hours", async () => {
    const w = await world(1, { extra: [prRoute] });
    w.deps.cfg.liveness_hours = 1;
    let wall = w.deps.now().getTime();
    let mono = 0;
    const advance = (min: number) => { wall += min * 60_000; mono += min * 60_000; w.setNow(new Date(wall)); w.setMono(mono); };
    const { pr } = await prClaim(w, 5, { stage: "merge", approvals: { pr: 105, head_sha: "0".repeat(40), normal: true, security: false } });
    heads[pr.number] = pr.head_sha;
    const waiter = (await readClaim(w.paths, 5))!;
    // Spec 486 AC-1: the chain was stacked on this head once, so it waits (a chain that may be stacked is stacked, not left waiting).
    await writeClaim(w.paths, { ...waiter, state: { ...waiter.state, stackedOnce: { pr: 105, head: pr.head_sha }, approvals: { pr: 105, head_sha: pr.head_sha, normal: true, security: false } } });
    await withHold(w, 3, "verify", new Date(wall - 60_000).toISOString());
    for (let i = 0; i < 5; i++) {
      // Each hold ahead is another chain's, renewed with fresh activity.
      const holder = (await readClaim(w.paths, 3))!;
      await writeClaim(w.paths, { ...holder, last_activity_at: new Date(wall).toISOString(), state: { ...holder.state, mergeHold: { ...holder.state.mergeHold!, since: new Date(wall - 60_000).toISOString() } } });
      await w.s.tick();
      expect(await w.stage(5)).toBe("merge");
      expect(w.log.grants).toEqual([]);
      advance(40);
    }
    expect((await readClaim(w.paths, 5))?.state.mergeQueued).toMatchObject({ pr: 105 });
    expect(w.logs.filter((r) => r.kind === "merge-order" && r.issue === 5 && r.result === "hold-wait")).toHaveLength(1);
  }, 60_000);
});
