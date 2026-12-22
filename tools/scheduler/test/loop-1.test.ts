import { openIndex } from "../src/events/index.ts";
import { record as recordEvent } from "../src/events/store.ts";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { driveChain } from "../src/chain/driver.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { MAX_CHAIN_FAILURES, Scheduler } from "../src/service/loop.ts";
import { listClaims, readClaim, writeClaim } from "../src/state/claims.ts";
import { writeToken } from "../src/state/token.ts";
import { HISTORY_ENTRY_MAX, initialChainState, ledgerOf } from "../src/chain/machine.ts";
import { writeLedger } from "../src/state/ledger.ts";
import { pageLink } from "./helpers/mock-github.ts";
import { git } from "./helpers/repo-pair.ts";
import { ghRoutes, impl, plan, scriptedAdapter } from "./helpers/driver-harness.ts";
import { type Drive, issue, routes, setup, claimedPayloads, staleRows, settled, serviceRecords, waitFor, updateMain } from "./helpers/loop-harness.ts";

/**
 * Spec 170: a claim in plan under the real driveChain, so the callback under test is the one the service loop passes.
 * The plan run is held open until `release()`; the implement run after it ends in a wait on pending checks.
 */
async function heldPlanRun() {
  const h = await setup(routes([]), 1, driveChain);
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, 7);
  const sha = git(wt.path, "rev-parse", "HEAD").trim();
  h.gh.routes.unshift(...ghRoutes(sha, { checks: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] }));
  const adapter = scriptedAdapter({ plan: [plan], implement: [impl(sha)] });
  const gate = join(h.pair.root, "release-plan");
  const build = adapter.buildCommand.bind(adapter);
  adapter.buildCommand = (run) => {
    const cmd = build(run);
    if (run.stage !== "plan") return cmd;
    return { ...cmd, argv: ["/bin/sh", "-c", 'while [ ! -e "$1" ]; do sleep 0.05; done; shift; exec "$@"', "sh", gate, ...cmd.argv] };
  };
  h.deps.adapterFor = () => adapter;
  h.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
  await writeClaim(h.paths, { issue: 7, state: initialChainState(7), worktree: wt.path, started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null });
  const stages = () => adapter.ran.map((r) => r.split(":")[0]);
  const handoffs = () => serviceRecords(h.paths).filter((r) => r.kind === "restart-handoff");
  await h.s.tick();
  await waitFor({ "the plan run started": () => stages().length === 1 });
  return { ...h, stages, handoffs, release: () => writeFileSync(gate, "") };
}

describe("Scheduler.tick", () => {
  it("records a completed main check once across two service instances", async () => {
    const { s, deps, paths, gh, watch } = await setup([
      ...routes([]),
      { method: "GET", path: /^\/repos\/o\/r\/commits\/[^/]+\/check-runs$/, reply: () => ({ body: { total_count: 1, check_runs: [{ id: 42, name: "test", status: "completed", conclusion: "success" }] } }) },
    ]);
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    deps.registry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    // The main watcher runs while an agent subscribes to `ci_failure_main` (spec 008).
    for (const def of Object.values(deps.registry)) def.trigger = def.name === "action-audit" ? { events: ["ci_failure_main"] } : def.trigger;
    deps.cfg.required_checks = ["test"];
    await s.tick(); s.stop("restart test");
    const restarted = watch(new Scheduler(deps));
    await restarted.tick(); restarted.stop("test done");
    expect(gh.calls.filter(c => c.url.includes("/check-runs"))).toHaveLength(2);
    const db = openIndex(paths);
    expect(db.prepare("SELECT count(*) AS n FROM events WHERE kind = 'ci.check' AND json_extract(payload, '$.check') = 'test'").get()).toEqual({ n: 1 });
    db.close(); expect(gh.unmatched).toEqual([]);
  }, 30000);
  it('a due standing agent takes the free slot before shortlist and never overlaps itself',async()=>{
    const {s,deps,paths}=await setup(routes([issue(1)]));
    const {loadRegistry}=await import('../src/standing/registry.ts');
    const {EVENT_NAMES}=await import('../src/standing/events.ts');
    const {registryActionsCheck}=await import('../src/actions/index.ts');
    const {loadParameterDefinitions}=await import('../src/parameters/definitions.ts');
    const {ParameterStore}=await import('../src/parameters/store.ts');
    const {initializeAgents,readAgentState,writeAgentState}=await import('../src/standing/state.ts');
    const all=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')));
    deps.registry={'action-audit':all['action-audit']};deps.parameters=new ParameterStore(paths,loadParameterDefinitions(join(agentsDir,'parameters.yaml'),deps.cfg,deps.registry));
    await initializeAgents(paths,deps.registry,deps.parameters,deps.now());
    const state=(await readAgentState(paths,'action-audit'))!;await writeAgentState(paths,'action-audit',{...state,next_run:deps.now().toISOString()});
    let calls=0,finish!:()=>void;const pending=new Promise<void>(r=>{finish=r;});deps.runStanding=async()=>{calls++;await pending;};
    expect((await s.tick()).claimed).toEqual([]);expect(s.active).toBe(1);expect((await s.tick()).claimed).toEqual([]);expect(calls).toBe(1);
    finish();await settled(s);expect(s.active).toBe(0);
  },30000);
  it("claims only as many issues as there are slots, in rank order, and labels the rest of the decisions (AC-1, AC-2, AC-5)", async () => {
    const { s, gh, started, paths } = await setup(routes([issue(2), issue(1), issue(3, ["validated"])]));
    const t = await s.tick();
    expect(t.held).toBe(0);
    // No class/spec is system work, preferred at the initial 0.75 work share.
    expect(t.claimed).toEqual([3]);
    for (let w = 0; w < 800 && (started.length === 0 || s.active > 0); w++) await new Promise((r) => setTimeout(r, 25));
    expect(started).toEqual([3]);
    expect((await listClaims(paths)).map((c) => c.issue)).toEqual([3]);
    expect(gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/3/labels")?.body).toEqual({ labels: ["in-progress"] });
    const t2 = await s.tick();
    expect(t2.claimed).toEqual([]);
  }, 30_000);

  it("records issue.eligible with stops_pipeline for an issue with and without the label (spec 063 AC-5)", async () => {
    const { s, paths } = await setup(routes([issue(2), issue(1, ["validated", "class:product", "stops-pipeline"])]));
    await s.tick();
    const db = openIndex(paths);
    const rows = db.prepare("SELECT issue, payload FROM events WHERE kind = 'issue.eligible' ORDER BY issue").all() as { issue: number; payload: string }[];
    db.close();
    expect(rows.map((r) => [r.issue, JSON.parse(r.payload)])).toEqual([
      [1, expect.objectContaining({ rank: 0, stops_pipeline: true, created_at: "2026-10-01T00:00:00Z" })],
      [2, expect.objectContaining({ rank: 1, stops_pipeline: false, created_at: "2026-10-02T00:00:00Z" })],
    ]);
  }, 30_000);

  it("records issue.eligible with bottleneck and ranked_by for an issue with and without a ranking label (spec 240 AC-7)", async () => {
    const { s, paths } = await setup(routes([issue(2), issue(1, ["validated", "class:product", "ranked:meta"])]));
    await s.tick();
    const db = openIndex(paths);
    const rows = db.prepare("SELECT issue, payload FROM events WHERE kind = 'issue.eligible' ORDER BY issue").all() as { issue: number; payload: string }[];
    db.close();
    expect(rows.map((r) => [r.issue, JSON.parse(r.payload)])).toEqual([
      [1, expect.objectContaining({ bottleneck: true, ranked_by: ["meta-reflection"], stops_pipeline: false })],
      [2, expect.objectContaining({ bottleneck: false, ranked_by: [], stops_pipeline: false })],
    ]);
  }, 30_000);

  it("writes a new claim with no slot field (spec 034 AC-1)", async () => {
    const { s, paths } = await setup(routes([issue(3, ["validated"])]));
    expect((await s.tick()).claimed).toEqual([3]);
    const parsed = JSON.parse(readFileSync(join(paths.claims, "3.json"), "utf8"));
    expect("slot" in parsed).toBe(false);
    for (const k of ["issue", "state", "worktree", "started_at", "last_activity_at", "run_id"]) expect(k in parsed).toBe(true);
    expect(claimedPayloads(paths, 3)).toStrictEqual([{}]); // spec 095 AC-1
  }, 30_000);

  it("claims two with slots: 2", async () => {
    const { s } = await setup(routes([issue(2), issue(1)]), 2);
    expect((await s.tick()).claimed).toEqual([1, 2]);
  }, 30_000);

  it("claims no second issue in the tick that claims a stops-pipeline issue, with slots: 2 (spec 370 AC-1)", async () => {
    const { s, paths } = await setup(routes([issue(2), issue(1, ["validated", "stops-pipeline"])]), 2);
    expect((await s.tick()).claimed).toEqual([1]);
    expect((await listClaims(paths)).map((c) => c.issue)).toEqual([1]);
  }, 30_000);

  it("claims a second issue once the stopper's label is gone, and records nothing held (spec 370 AC-1 control)", async () => {
    const { s } = await setup(routes([issue(2), issue(1, ["validated", "priority"])]), 2);
    expect((await s.tick()).claimed).toEqual([1, 2]);
  }, 30_000);

  it("an ordinary launch is not served until the stopper's child has spawned, however slow its preparation (spec 370 AC-2)", async () => {
    const seen: string[] = [];
    let open = () => {};
    const barrier = new Promise<void>((r) => { open = r; });
    const drive: Drive = async (d, claim) => {
      const stopper = claim.issue === 2;
      if (stopper) await barrier; // the stopper prepares slowly
      const grant = await d.launchGate!.admit({ issue: claim.issue, stage: "implement", runId: `r${claim.issue}`, standing: false });
      seen.push(`spawn ${claim.issue}`);
      grant.started();
      grant.release();
      return { ...claim, state: { ...claim.state, stage: "verify" } };
    };
    const { s, pair, paths } = await setup(routes([issue(1, ["in-progress"]), issue(2, ["in-progress", "stops-pipeline"])]), 2, drive);
    for (const [n, at] of [[1, "2026-10-12T10:00:00Z"], [2, "2026-10-12T11:00:00Z"]] as const) {
      const wt = await ensureWorktree(pair.repo, pair.worktrees, n);
      await writeClaim(paths, { issue: n, state: initialChainState(n), worktree: wt.path, started_at: at, last_activity_at: at, run_id: null, pendingEvent: { type: "answered", answer: "yes", questionId: n } });
    }
    await s.tick();
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual([]); // the ordinary drive is fast, and waits at the gate
    open();
    await waitFor({ both: () => seen.length === 2 });
    expect(seen).toEqual(["spawn 2", "spawn 1"]);
  }, 30_000);

  it("a drive that yields for priority before any step leaves the chain's failure count as it was; a drive that returns clears it (spec 370 AC-6)", async () => {
    let open = () => {};
    const barrier = new Promise<void>((r) => { open = r; });
    let yields = true;
    const drive: Drive = async (d, claim) => {
      if (claim.issue === 2) { await barrier; return claim; }
      if (yields && d.yieldForPriority!(claim.issue)) return claim;
      return claim;
    };
    const { s, pair, paths } = await setup(routes([issue(1, ["in-progress"]), issue(2, ["in-progress", "stops-pipeline"])]), 2, drive);
    for (const [n, at] of [[1, "2026-10-12T10:00:00Z"], [2, "2026-10-12T11:00:00Z"]] as const) {
      const wt = await ensureWorktree(pair.repo, pair.worktrees, n);
      const state = { ...initialChainState(n), stage: "implement" as const, ...(n === 1 ? { chainFailures: { count: 2, last: "boom" } } : {}) };
      await writeClaim(paths, { issue: n, state, worktree: wt.path, started_at: at, last_activity_at: at, run_id: null });
    }
    await s.tick();
    await waitFor({ yielded: () => s.active === 1 });
    expect((await readClaim(paths, 1))!.state.chainFailures).toEqual({ count: 2, last: "boom" });
    open();
    await waitFor({ idle: () => s.active === 0 });
    yields = false;
    await s.tick();
    await waitFor({ idle: () => s.active === 0 });
    expect((await readClaim(paths, 1))!.state.chainFailures).toBeNull();
  }, 30_000);

  it("a stopper's drive that ends without a launch releases the waiting ordinary launch (spec 370 AC-2)", async () => {
    const seen: string[] = [];
    const drive: Drive = async (d, claim) => {
      if (claim.issue === 2) { await new Promise((r) => setTimeout(r, 30)); seen.push("stopper ended"); return claim; }
      (await d.launchGate!.admit({ issue: claim.issue, stage: "implement", runId: "r1", standing: false })).started();
      seen.push("spawn 1");
      return { ...claim, state: { ...claim.state, stage: "verify" } };
    };
    const { s, pair, paths } = await setup(routes([issue(1, ["in-progress"]), issue(2, ["in-progress", "stops-pipeline"])]), 2, drive);
    for (const [n, at] of [[1, "2026-10-12T10:00:00Z"], [2, "2026-10-12T11:00:00Z"]] as const) {
      const wt = await ensureWorktree(pair.repo, pair.worktrees, n);
      await writeClaim(paths, { issue: n, state: initialChainState(n), worktree: wt.path, started_at: at, last_activity_at: at, run_id: null, pendingEvent: { type: "answered", answer: "yes", questionId: n } });
    }
    await s.tick();
    await waitFor({ both: () => seen.length === 2 });
    expect(seen).toEqual(["stopper ended", "spawn 1"]);
  }, 30_000);

  it("an ordinary drive yields at its next stage boundary for a ready stopper that found no slot (spec 370 AC-2)", async () => {
    const seen: string[] = [];
    let open = () => {};
    const barrier = new Promise<void>((r) => { open = r; });
    const drive: Drive = async (_d, claim, isStopping) => {
      seen.push(`drive ${claim.issue}`);
      if (claim.issue === 1) { await barrier; seen.push(`boundary yields ${await isStopping!(claim)}`); }
      return claim.issue === 1 ? claim : { ...claim, state: { ...claim.state, stage: "verify" } };
    };
    const { s, pair, paths } = await setup(routes([issue(1, ["in-progress"]), issue(2, ["in-progress", "stops-pipeline"])]), 1, drive);
    const claimFor = async (n: number, at: string) => {
      const wt = await ensureWorktree(pair.repo, pair.worktrees, n);
      await writeClaim(paths, { issue: n, state: initialChainState(n), worktree: wt.path, started_at: at, last_activity_at: at, run_id: null, pendingEvent: { type: "answered", answer: "yes", questionId: n } });
    };
    await claimFor(1, "2026-10-12T10:00:00Z");
    await s.tick();
    expect(seen).toEqual(["drive 1"]);
    await claimFor(2, "2026-10-12T11:00:00Z");
    await s.tick(); // the only slot is taken: the stopper is ready and unserved
    open();
    await waitFor({ yielded: () => seen.length === 2 });
    expect(seen[1]).toBe("boundary yields true");
    await waitFor({ idle: () => s.active === 0 });
    // Spec 370 AC-6: the hold's start is kept in the claim, and is no activity.
    const held = (await readClaim(paths, 1))!;
    expect(held.priority_hold).toEqual({ since: expect.any(String) });
    expect(held.last_activity_at).toBe("2026-10-12T10:00:00Z");
    await s.tick();
    expect(seen[2]).toBe("drive 2");
  }, 30_000);

  it("does not expire a claim for the time its launch was held behind a stopper; a hold that ended long ago still expires (spec 370 AC-6)", async () => {
    for (const [hold, released] of [[{ since: "2026-10-12T09:10:00Z" }, []], [{ since: "2026-10-12T09:10:00Z", until: "2026-10-12T09:20:00Z" }, [7]], [undefined, [7]]] as const) {
      const drive: Drive = async (_d, claim) => claim;
      const { s, paths, pair, setNow } = await setup(routes([]), 1, drive);
      const wt = join(pair.worktrees, "issue-7");
      git(pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
      await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:00:00Z", run_id: null, ...(hold ? { priority_hold: { ...hold } } : {}) });
      // 30 minutes of host downtime inside the held interval is counted once.
      writeFileSync(paths.host, JSON.stringify({ paused: null, last_seen_at: "2026-10-12T12:30:00Z", downtime: [{ from: "2026-10-12T10:00:00Z", to: "2026-10-12T10:30:00Z", reason: "host" }] }));
      setNow(new Date("2026-10-12T12:30:00Z"));
      const t = await s.tick();
      expect(t.released).toEqual(released);
      // The restarted process finds no stopper holding the claim: the open hold is closed, and the claim is started.
      if (!released.length) expect((await readClaim(paths, 7))!.priority_hold).toEqual({ since: "2026-10-12T09:10:00Z", until: "2026-10-12T12:30:00.000Z" });
      await waitFor({ idle: () => s.active === 0 });
    }
  }, 60_000);

  it("starts an answered stopper's claim before a lower-numbered ordinary answered claim with one slot (spec 370 AC-2)", async () => {
    const { s, started, pair, paths } = await setup(routes([issue(1, ["in-progress"]), issue(2, ["in-progress", "stops-pipeline"])]), 1);
    for (const [n, at] of [[1, "2026-10-12T10:00:00Z"], [2, "2026-10-12T11:00:00Z"]] as const) {
      const wt = await ensureWorktree(pair.repo, pair.worktrees, n);
      await writeClaim(paths, { issue: n, state: initialChainState(n), worktree: wt.path, started_at: at, last_activity_at: at, run_id: null, pendingEvent: { type: "answered", answer: "yes", questionId: n } });
    }
    await s.tick();
    expect(started).toEqual([2]);
  }, 30_000);

  it("claims an issue whose spec is missing, to start at the spec stage, with no label but in-progress (spec 006 AC-19)", async () => {
    const bad = { ...issue(4), body: "Spec: specs/999-none/spec.md" };
    const { s, gh, paths, notifications } = await setup(routes([bad]));
    const t = await s.tick();
    expect(t.claimed).toEqual([4]);
    const [c] = await listClaims(paths);
    expect(c.state.specProblem).toMatch(/not found on main/);
    expect(gh.calls.filter((c) => c.method === "POST" && c.url.endsWith("/labels")).map((c) => c.body)).toEqual([{ labels: ["in-progress"] }]);
    expect(gh.calls.find((c) => c.method === "POST" && c.url.endsWith("/comments"))).toBeUndefined();
    expect(notifications).toEqual([]);
  }, 30_000);

  it("seeds a new claim from the issue's escalation ledger (spec 006 AC-7)", async () => {
    const { s, paths } = await setup(routes([issue(7)]));
    await writeLedger(paths, 7, ledgerOf({ ...initialChainState(7), rescues: 1, history: ["plan failed"] }));
    expect((await s.tick()).claimed).toEqual([7]);
    const [c] = await listClaims(paths);
    expect(c.state.rescues).toBe(1);
    expect(c.state.history).toEqual(["plan failed"]);
  }, 30_000);

  const uiSpec = () => readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-webui.md"), "utf8");
  const labelPosts = (gh: { calls: { method: string; url: string; body?: unknown }[] }) => gh.calls.filter((c) => c.method === "POST" && /\/labels$/.test(c.url));

  it("claims a UI issue without design artifacts for the design stage and applies no needs-design-stage label (spec 029 AC-1)", async () => {
    const { s, gh, notifications, paths } = await setup(routes([issue(4)]), 1, undefined, uiSpec());
    const t = await s.tick();
    expect(t.claimed).toEqual([4]);
    const [c] = await listClaims(paths);
    expect(c.state.designProblem).toMatch(/editor-empty\.mobile\.png/);
    expect(labelPosts(gh).map((x) => x.body)).toEqual([{ labels: ["in-progress"] }]);
    expect(notifications).toEqual([]);
  }, 30_000);

  it("removes needs-design-stage from a parked issue once, with one comment, and claims it (spec 029 AC-8)", async () => {
    const parked = issue(4, ["validated", "class:product", "needs-design-stage"]);
    const rs = routes([parked]);
    const { s, gh, paths, deps, watch } = await setup(rs, 1, undefined, uiSpec());
    const t = await s.tick();
    expect(gh.calls.filter((c) => c.method === "DELETE").map((c) => c.url)).toEqual(["/repos/o/r/issues/4/labels/needs-design-stage"]);
    expect(gh.calls.filter((c) => c.url === "/repos/o/r/issues/4/comments" && c.method === "POST")).toHaveLength(1);
    expect(JSON.parse(readFileSync(paths.designRelabelled, "utf8"))).toEqual([4]);
    expect(t.claimed).toEqual([4]);
    expect(labelPosts(gh).map((x) => x.body)).toEqual([{ labels: ["in-progress"] }]);

    // A restart over the same state directory, with the label back on GitHub: nothing is removed or posted again.
    rs[1] = { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (_m, _b, url) => ({ body: [parked], headers: pageLink(url, 1, 1) }) };
    for (const c of await listClaims(paths)) await rm(join(paths.claims, `${c.issue}.json`), { force: true });
    gh.calls.length = 0;
    const again = watch(new Scheduler(deps, { driveChain: async (_d, claim) => claim }));
    await again.tick();
    expect(gh.calls.filter((c) => c.method === "DELETE")).toEqual([]);
    expect(gh.calls.filter((c) => c.url === "/repos/o/r/issues/4/comments" && c.method === "POST")).toEqual([]);
  }, 30_000);

  it("leaves an issue without the label alone and never creates the design state file (spec 029 AC-8)", async () => {
    const { s, gh, paths } = await setup(routes([issue(4)]), 1, undefined, uiSpec());
    await s.tick();
    expect(gh.calls.filter((c) => c.method === "DELETE")).toEqual([]);
    expect(existsSync(paths.designRelabelled)).toBe(false);
  }, 30_000);

  it("does not claim when the issue list is incomplete (review focus 1)", async () => {
    const rs = routes([issue(1)]);
    rs[2] = { method: "POST", path: /^\/graphql$/, reply: () => ({ body: { data: { repository: { issues: { totalCount: 3 } } } } }) };
    const { s, allowErrors } = await setup(rs);
    allowErrors(/^issue list incomplete/);
    const t = await s.tick();
    expect(t.claimed).toEqual([]);
    expect(t.errors[0]).toMatch(/incomplete/);
  }, 30_000);

  it("releases a stale claim whose issue lost in-progress on GitHub (review focus 2)", async () => {
    const { s, deps, paths, pair } = await setup(routes([], { 7: ["validated"] }));
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    await recordEvent(paths, "issue.claimed", deps.now(), {}, { issue: 7 });
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(await listClaims(paths)).toEqual([]);
    // Spec 096 AC-1: the drop records the release of the claim the store holds open.
    expect(staleRows(paths)).toEqual([
      ["issue.claimed", 7, {}],
      ["issue.released", 7, { reason: "stopped" }],
    ]);
  }, 30_000);

  it("records nothing for a stale claim whose issue.claimed was never recorded (spec 096 AC-2)", async () => {
    const { s, deps, paths, pair } = await setup(routes([], { 7: ["validated"] }));
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(await listClaims(paths)).toEqual([]);
    expect(staleRows(paths)).toEqual([]);
  }, 30_000);

  it("records nothing for a stale claim already closed by an earlier release (spec 096 AC-2)", async () => {
    const { s, deps, paths, pair } = await setup(routes([], { 7: ["validated"] }));
    await recordEvent(paths, "issue.claimed", deps.now(), {}, { issue: 7 });
    await recordEvent(paths, "issue.released", deps.now(), { reason: "done" }, { issue: 7 });
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(await listClaims(paths)).toEqual([]);
    expect(staleRows(paths)).toEqual([
      ["issue.claimed", 7, {}],
      ["issue.released", 7, { reason: "done" }],
    ]);
  }, 30_000);

  it("ends a postponed claim with one stopped release when the stale claim is dropped (spec 342 AC-10)", async () => {
    const { s, deps, paths, pair } = await setup(routes([], { 7: ["validated"] }));
    await recordEvent(paths, "issue.claimed", deps.now(), {}, { issue: 7 });
    await recordEvent(paths, "issue.released", deps.now(), { reason: "postponed" }, { issue: 7 });
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(staleRows(paths)).toEqual([
      ["issue.claimed", 7, {}],
      ["issue.released", 7, { reason: "postponed" }],
      ["issue.released", 7, { reason: "stopped" }],
    ]);
  }, 30_000);

  it("records nothing when a done release follows the postponed one (spec 342 AC-10)", async () => {
    const { s, deps, paths, pair } = await setup(routes([], { 7: ["validated"] }));
    await recordEvent(paths, "issue.claimed", deps.now(), {}, { issue: 7 });
    await recordEvent(paths, "issue.released", deps.now(), { reason: "postponed" }, { issue: 7 });
    await recordEvent(paths, "issue.released", deps.now(), { reason: "done" }, { issue: 7 });
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(staleRows(paths).map((r) => r[2])).toEqual([{}, { reason: "postponed" }, { reason: "done" }]);
  }, 30_000);

  it("releases a claim with no run and no activity for the liveness window, saving a patch (AC-15)", async () => {
    const { s, deps, paths, pair, gh, setNow, notifications } = await setup(routes([]));
    const wt = join(pair.worktrees, "issue-7");
    git(pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
    writeFileSync(join(wt, "wip.txt"), "wip\n");
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:00:00Z", run_id: null });
    // Spec 282 AC-3: 30 minutes of recorded downtime inside the idle time.
    writeFileSync(paths.host, JSON.stringify({ paused: null, last_seen_at: "2026-10-12T12:30:00Z", downtime: [{ from: "2026-10-12T10:00:00Z", to: "2026-10-12T10:30:00Z", reason: "host" }] }));
    setNow(new Date("2026-10-12T12:30:00Z"));
    const t = await s.tick();
    expect(t.released).toEqual([7]);
    expect(notifications.filter((n) => n.gate === "liveness")).toEqual([]);
    expect(serviceRecords(paths).filter((r) => r.kind === "liveness-released")).toEqual([
      expect.objectContaining({ kind: "liveness-released", issue: 7, stage: "implement", last_activity_at: "2026-10-12T09:00:00Z", idle_ms: 3 * 3600_000, downtime_ms: 1_800_000 }),
    ]);
    expect(readdirSync(paths.patches)).toHaveLength(1);
    expect(gh.calls.find((c) => c.url === "/repos/o/r/issues/7/comments")).toBeTruthy();
    expect(gh.calls.find((c) => c.method === "DELETE" && c.url.endsWith("/labels/in-progress"))).toBeTruthy();
    // Spec 012 AC-2: the expiry bypasses step(), and still records the chain's leaving implement.
    const db = openIndex(paths);
    const rows = db.prepare("SELECT kind, issue, payload FROM events WHERE kind IN ('chain.transition', 'issue.released') ORDER BY at, rowid").all() as { kind: string; issue: number; payload: string }[];
    db.close();
    expect(rows.map((r) => [r.kind, r.issue, JSON.parse(r.payload)])).toEqual([
      ["chain.transition", 7, expect.objectContaining({ from: "implement", to: "released", event: "liveness_expired", track: "issue" })],
      ["issue.released", 7, { reason: "stopped" }],
    ]);
  }, 30_000);

  it("does not expire or start a chain postponed to a quota reset still ahead (spec 013 AC-5)", async () => {
    const { s, paths, pair, setNow, started } = await setup(routes([]));
    const wt = join(pair.worktrees, "issue-7");
    git(pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-12T16:10:00Z" }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:00:00Z", run_id: null });
    setNow(new Date("2026-10-12T12:30:00Z"));
    const t = await s.tick();
    expect(t.released).toEqual([]);
    expect(started).toEqual([]);
    expect(await listClaims(paths)).toHaveLength(1);
  }, 30_000);

  it("resumes a claim found on disk after a restart (AC-31)", async () => {
    const { s, deps, paths, pair, started } = await setup(routes([]));
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    await s.tick();
    for (let w = 0; w < 800 && (started.length === 0 || s.active > 0); w++) await new Promise((r) => setTimeout(r, 25));
    expect(started).toEqual([7]);
  }, 30_000);

  it("flags a restart when tools/scheduler changed on main (AC-17)", async () => {
    const { s, deps, started } = await setup(routes([]));
    updateMain(deps, "urgent");
    const t = await s.tick();
    expect(t.restartPending).toBe(true);
    expect(started).toEqual([-1]);
  }, 30_000);

  it("releases a chain whose driveChain rejects MAX_CHAIN_FAILURES times with a chain_error: the error, a finding, the ledger (ruling 7b, C7)", async () => {
    expect(MAX_CHAIN_FAILURES).toBe(3);
    const errors: Record<string, unknown>[] = [];
    let calls = 0;
    const { s, deps, paths, pair, gh } = await setup(routes([]), 1, async () => { calls++; throw new Error("boom"); });
    deps.log = (rec) => { if (rec.kind === "error") errors.push(rec); };
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    for (let i = 1; i <= 3; i++) {
      const t = await s.tick();
      expect(t.released).toEqual([]);
      // The error is logged before the failure count is written and the chain leaves the active set: wait for both.
      for (let w = 0; w < 800 && (errors.length < i || s.active > 0); w++) await new Promise((r) => setTimeout(r, 25));
      expect(errors).toHaveLength(i);
      expect(errors[i - 1]).toMatchObject({ kind: "error", issue: 7, error: "boom" });
    }
    const t4 = await s.tick();
    expect(calls).toBe(3);
    expect(t4.released).toEqual([7]);
    expect(await listClaims(paths)).toEqual([]);
    expect(gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments")).toBeTruthy();
    expect(gh.calls.find((c) => c.method === "DELETE" && c.url === "/repos/o/r/issues/7/labels/in-progress")).toBeTruthy();
    expect(readFileSync(paths.serviceLog, "utf8")).toContain('"kind":"chain-error"');
    // C7: the comment carries the real error, a finding is queued, and the ledger counts the release.
    const comment = gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments")!.body as { body: string };
    expect(comment.body).toContain("boom");
    expect(readFileSync(paths.findingsQueue, "utf8")).toContain("chain released after repeated scheduler errors");
    const ledger = JSON.parse(readFileSync(join(paths.escalations, "7.json"), "utf8"));
    expect(ledger).toMatchObject({ chainErrors: 1, chainFailures: null });
    expect(ledger.history.at(-1)).toBe("chain error in implement (counted): boom");
  }, 30_000);

  it("keeps the failure count across a restart: a new Scheduler reads it from the claim (C7)", async () => {
    let calls = 0;
    const { deps, paths, pair, watch } = await setup(routes([]), 1, async () => { calls++; throw new Error("boom"); });
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    for (let i = 0; i < 2; i++) {
      const s = watch(new Scheduler(deps, { driveChain: async () => { calls++; throw new Error(`boom ${i}`); } }));
      await s.tick();
      await settled(s);
    }
    expect((await listClaims(paths))[0].state.chainFailures).toEqual({ count: 2, last: "boom 1" });
    expect(JSON.parse(readFileSync(join(paths.escalations, "7.json"), "utf8")).chainFailures).toEqual({ count: 2, last: "boom 1" });
    // A drive that returns resets the count.
    const returning = watch(new Scheduler(deps, { driveChain: async (_d, c) => c }));
    await returning.tick();
    await settled(returning);
    expect((await listClaims(paths))[0].state.chainFailures).toBeNull();
    expect(calls).toBe(2);
    // Tm6: the error kept is clipped like a history entry.
    const long = watch(new Scheduler(deps, { driveChain: async () => { throw new Error("x".repeat(HISTORY_ENTRY_MAX + 50)); } }));
    await long.tick();
    await settled(long);
    expect((await listClaims(paths))[0].state.chainFailures?.last).toHaveLength(HISTORY_ENTRY_MAX);
  }, 30_000);

  it("scans for children on the first tick, on a move of main, and only then (spec 031 AC-3)", async () => {
    const { s, deps } = await setup(routes([]));
    let scans = 0;
    deps.scanChildren = async () => { scans++; };
    await s.tick();
    expect(scans).toBe(1); // first tick, main did not move
    await s.tick();
    expect(scans).toBe(1); // not moved, not first
    deps.fastForward = async () => ({ moved: true, changedPaths: ["docs/designs/x.md"] });
    await s.tick();
    expect(scans).toBe(2);
  }, 30_000);

  it("records a failed children scan and still completes the tick (spec 031 AC-3)", async () => {
    const { s, deps, paths, allowErrors } = await setup(routes([issue(1)]));
    allowErrors(/^children scan: /);
    deps.scanChildren = async () => { throw new Error("github down"); };
    const t = await s.tick();
    expect(t.errors).toContain("children scan: github down");
    expect(t.claimed).toEqual([1]);
    expect(readFileSync(paths.serviceLog, "utf8")).toContain('"kind":"children-scan-failed"');
  }, 30_000);

  it("does not scan when the fast-forward failed (spec 031 AC-3)", async () => {
    const { s, deps, allowErrors } = await setup(routes([]));
    allowErrors(/^freshness: /);
    let scans = 0;
    deps.scanChildren = async () => { scans++; };
    deps.fastForward = async () => { throw new Error("not a fast-forward"); };
    const t = await s.tick();
    expect(t.errors).toEqual([expect.stringMatching(/^freshness: /)]);
    expect(scans).toBe(0);
  }, 30_000);

  it("records a freshness error and still lists and claims when fast-forward fails (ruling 7c)", async () => {
    const { s, deps, allowErrors } = await setup(routes([issue(1)]));
    allowErrors(/^freshness: /);
    deps.fastForward = async () => { throw new Error("not a fast-forward"); };
    const t = await s.tick();
    expect(t.errors[0]).toMatch(/freshness/);
    expect(t.claimed).toEqual([1]);
  }, 30_000);
  it("writes the claim file before the claim label, so a failed claim leaves no orphaned in-progress (review fix 1)", async () => {
    const { s, gh, paths, allowErrors } = await setup(routes([issue(1)]));
    allowErrors(/^claim 1: /);
    rmSync(paths.worktrees, { recursive: true, force: true });
    writeFileSync(paths.worktrees, "not a directory\n");
    const t = await s.tick();
    expect(t.errors[0]).toMatch(/claim 1/);
    expect(t.claimed).toEqual([]);
    expect(gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/1/labels")).toBeUndefined();
    expect(await listClaims(paths)).toEqual([]);
  }, 30_000);

  it("claims nothing once a restart is pending and requests the restart from the idle tick (review fix 2, AC-17)", async () => {
    const { s, deps, gh, started } = await setup(routes([issue(1)]));
    updateMain(deps, "urgent");
    const t = await s.tick();
    expect(t.restartPending).toBe(true);
    expect(t.claimed).toEqual([]);
    expect(gh.calls.find((c) => c.method === "POST" && c.url === "/repos/o/r/issues/1/labels")).toBeUndefined();
    expect(started).toContain(-1);
  }, 30_000);

  it("stops a drive at the next stage boundary once a restart is pending, requests the restart once, and the next process takes the chain up there (spec 170 AC-1, AC-2, AC-3, AC-5)", async () => {
    const h = await heldPlanRun();
    updateMain(h.deps, "urgent");
    const t = await h.s.tick();
    expect(t.restartPending).toBe(true);
    expect(h.started).toEqual([]);
    h.release();
    await settled(h.s);
    expect(h.stages()).toEqual(["plan"]);
    expect((await listClaims(h.paths))[0].state.stage).toBe("implement");
    expect(h.started).toEqual([-1]);
    expect(h.handoffs()).toEqual([expect.objectContaining({ kind: "restart-handoff", issue: 7, stage: "implement", phase: "draining" })]);

    h.deps.fastForward = async () => ({ moved: false, changedPaths: [] });
    const next = h.watch(new Scheduler(h.deps, { driveChain }));
    await next.tick();
    await settled(next);
    expect(h.stages()).toEqual(["plan", "implement"]);
  }, 60_000);

  it("goes on into the next stage in the same drive when no restart is pending, with no hand-off line (spec 170 AC-4)", async () => {
    const h = await heldPlanRun();
    h.deps.fastForward = async () => ({ moved: true, changedPaths: ["docs/designs/x.md"] });
    expect((await h.s.tick()).restartPending).toBe(false);
    h.release();
    await settled(h.s);
    expect(h.stages()).toEqual(["plan", "implement"]);
    expect((await listClaims(h.paths))[0].state.stage).toBe("verify");
    expect(h.started).toEqual([]);
    expect(h.handoffs()).toEqual([]);
  }, 60_000);

  it("writes no hand-off line for a drive that returns on a wait while a restart is pending (spec 170 AC-3, AC-6)", async () => {
    let finish = () => {};
    const { s, deps, paths, pair, started } = await setup(routes([]), 1, async (_d, claim, isStopping) => {
      isStopping(claim);
      await new Promise<void>((r) => { finish = r; });
      return claim;
    });
    await writeClaim(paths, { issue: 7, state: { ...initialChainState(7), stage: "implement" }, worktree: join(pair.worktrees, "issue-7"), started_at: deps.now().toISOString(), last_activity_at: deps.now().toISOString(), run_id: null });
    await s.tick();
    updateMain(deps, "urgent", ["agents/stages/plan.md"]);
    await s.tick();
    finish();
    await settled(s);
    expect(started).toEqual([-1]);
    expect(serviceRecords(paths).filter((r) => r.kind === "restart-handoff")).toEqual([]);
  }, 30_000);

  it("refreshes token.json at the start of a tick when it expires within 5 minutes (I3)", async () => {
    const { s, deps, paths } = await setup(routes([]));
    let refreshes = 0;
    deps.refreshToken = async () => { refreshes++; };
    await writeToken(paths, { token: "ghs_x", expires_at: new Date(deps.now().getTime() + 2 * 60_000).toISOString() });
    await s.tick();
    expect(refreshes).toBe(1);
  }, 30_000);
});
