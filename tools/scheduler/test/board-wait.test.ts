import { describe, expect, it } from "vitest";
import { MAX_BOARD_WAITS } from "../src/gates/index.ts";
import { applyActions, step } from "../src/chain/driver.ts";
import { boardEvidenceParagraph, evidenceInput } from "../src/chain/board-wait.ts";
import { initialChainState, transition } from "../src/chain/machine.ts";
import type { BoardEntry, BoardWait, ChainState } from "../src/chain/types.ts";
import type { HilCheckRun } from "../src/github/types.ts";
import type { Claim } from "../src/state/claims.ts";
import { readClaim } from "../src/state/claims.ts";
import { at, commitIn, ghRoutes, head, onSpec7, plan, setup, inputOf } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { spec } from "./helpers/driver-harness.ts";
import type { Route } from "./helpers/mock-github.ts";

const T0 = Date.parse("2026-12-23T10:00:00Z");
const MIN = 60_000;
const firmware = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const still = { mode: "interp" as const, scene: "host-still" };
const scroll = { mode: "interp" as const, scene: "host-scroll" };
const aot = { mode: "aot" as const, scene: "spike" };

interface Named { output: { text: string | null }; id: number; name: string; status: string; conclusion: string | null; started_at: string; details_url: string | null }
const named = (id: number, name: string, conclusion: string | null, startedMin: number): Named => ({
  id, name, status: conclusion === null ? "in_progress" : "completed", conclusion, started_at: new Date(T0 + startedMin * MIN).toISOString(),
  // The harness creates these check runs through the API: no workflow-run details URL; the run id is in the HIL result.
  details_url: null,
  output: { text: hilRun(id, "pass", { run_id: id * 10 }).output_text },
});

/** A verify world: HIL passes; named check runs and dispatches are kept for the assertions; time is `clock.ms`. */
async function world(files: Record<string, string> = firmware, opts: { main?: Record<string, string>; base?: Record<string, string> } = {}) {
  const hil: HilCheckRun[] = [hilRun(11, "pass")];
  const namedRuns: Named[] = [];
  const dispatches: { ref: string; inputs: Record<string, string> }[] = [];
  const clock = { ms: T0 };
  const extra: Route[] = [
    { method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/, reply: (_m, _b, url) => {
      const n = url.searchParams.get("check_name") ?? "";
      if (n === "hil") return { body: { total_count: hil.length, check_runs: hil.map((r) => ({ id: r.id, name: "hil", status: r.status, conclusion: r.conclusion, completed_at: r.completed_at, html_url: r.html_url, details_url: null, output: { text: r.output_text } })) } };
      if (!n.startsWith("hil-")) return { body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "success" }] } };
      const found = namedRuns.filter((r) => r.name === n);
      return { body: { total_count: found.length, check_runs: found } };
    } },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/workflows\/hil\.yml\/dispatches$/, reply: (_m, b) => { dispatches.push(b as never); return { status: 204, body: null }; } },
  ];
  const w = await setup(
    () => ({ fix: [(run: { worktree: string }) => ({ head_sha: head(run.worktree), addressed: [0] })] }),
    (sha) => [...extra, ...hilRoutes(() => hil).filter((r) => !String(r.path).includes("check-runs")), ...ghRoutes(sha)],
    (pair, wt) => {
      commitIn(wt, files);
      git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
      if (opts.main) { commitIn(pair.repo, opts.main, "main moves"); git(pair.repo, "push", "-q", "origin", "main"); }
    },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, ...opts.base }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  w.deps.now = () => new Date(clock.ms);
  const C = head(w.claim.worktree);
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: C }, plan: plan as never, boardRequest: { head: C, runs: [still, scroll, aot] } });
  const once = async (c: Claim = claim) => (await step(w.deps, c)).claim;
  const comments = () => w.gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/9/comments").map((c) => (c.body as { body: string }).body);
  return { ...w, C, claim, hil, namedRuns, dispatches, clock, once, comments };
}

describe("board dispatch and wait (spec 406 AC-3 to AC-5)", () => {
  it("dispatches nothing while the head's hil is pending, then the first entry only", async () => {
    const w = await world();
    w.hil.length = 0;
    const waiting = await w.once();
    expect(waiting.state.boardRequest).toBeTruthy();
    expect(w.dispatches).toHaveLength(0);
    w.hil.push(hilRun(11, "pass"));
    const c = await w.once(waiting);
    expect(w.dispatches).toEqual([{ ref: "issue-7", inputs: { soak: "false", mode: "interp", scene: "host-still", budget_us: "" } }]);
    expect(c.state).toMatchObject({ stage: "verify", fixes: 0, pendingSince: null, boardWaits: 1, boardRequest: null });
    expect(c.state.boardWait!.hil).toEqual({ conclusion: "success", run_id: 900, url: "https://github.com/o/r/actions/runs/900" });
    expect(c.state.boardWait!.entries.map((e) => [e.check, e.dispatches])).toEqual([["hil-interp-host-still", 1], ["hil-interp-host-scroll", 0], ["hil-aot", 0]]);
    expect(w.comments().join("\n")).toContain("hil-interp-host-still, hil-interp-host-scroll, hil-aot");
    expect(w.comments()).toHaveLength(1);
    expect((await readClaim(w.paths, 7))!.state.boardWait!.entries[0]!.dispatched_at).toBe(new Date(T0).toISOString());
  }, 60_000);

  it("dispatches one entry at a time, in order, and does not repeat after a restart", async () => {
    const w = await world();
    let c = await w.once();
    c = await w.once(c);
    c = await w.once((await readClaim(w.paths, 7))!);
    expect(w.dispatches).toHaveLength(1);
    w.clock.ms += 5 * MIN;
    w.namedRuns.push(named(1, "hil-interp-host-still", "success", 1));
    c = await w.once(c);
    expect(w.dispatches.map((d) => d.inputs.scene)).toEqual(["host-still", "host-scroll"]);
    expect(c.state.boardWait!.entries[0]).toMatchObject({ conclusion: "success", run_id: 10, url: "https://github.com/o/r/actions/runs/10" });
    expect(c.state.fixes).toBe(0);
  }, 60_000);

  it("dispatches again after 30 minutes, ends as unreported after 60, and does not count downtime", async () => {
    const w = await world();
    w.deps.cfg.firmware!.paths = ["firmware/**"];
    const claim = at(w.claim, { boardRequest: { head: w.C, runs: [aot] } });
    let c = await w.once(claim);
    expect(w.dispatches).toHaveLength(1);
    w.clock.ms += 29 * MIN;
    c = await w.once(c);
    expect(w.dispatches).toHaveLength(1);
    w.clock.ms += 2 * MIN;
    c = await w.once(c);
    expect(w.dispatches).toHaveLength(2);
    // 25 of the next 31 minutes were downtime: the scheduler was not running.
    w.deps.host = { downtimeMs: () => 25 * MIN } as never;
    w.clock.ms += 31 * MIN;
    c = await w.once(c);
    expect(w.dispatches).toHaveLength(2);
    expect(c.state.boardWait!.entries[0]!.conclusion).toBeNull();
    w.deps.host = undefined;
    w.clock.ms += 30 * MIN;
    c = await w.once(c);
    expect(w.dispatches).toHaveLength(2);
    expect(c.state.stage).toBe("fix");
    expect(c.state.boardWait!.entries[0]).toMatchObject({ conclusion: "unreported", run_id: null, url: null });
    expect(c.state.fixes).toBe(0);
  }, 60_000);

  it("does not dispatch an entry whose latest check run on C succeeded, and still counts the wait", async () => {
    const w = await world();
    w.namedRuns.push(named(3, "hil-aot", "success", -60));
    const c = await w.once(at(w.claim, { boardRequest: { head: w.C, runs: [aot] } }));
    expect(w.dispatches).toHaveLength(0);
    expect(c.state.boardWaits).toBe(1);
    expect(c.state.stage).toBe("fix");
    expect(c.state.boardEvidenceRun).toBe(true);
    expect(c.state.fixes).toBe(0);
    expect(c.state.boardWait!.entries[0]).toMatchObject({ conclusion: "success", run_id: 30, url: "https://github.com/o/r/actions/runs/30" });
    expect(c.state.pendingFixInput).toContain("hil (the pull request's own check; mode interp, scene spike, no budget): workflow run 900 https://github.com/o/r/actions/runs/900, conclusion success");
    expect(c.state.pendingFixInput).toContain("hil-aot (mode aot, scene spike): workflow run 30 https://github.com/o/r/actions/runs/30, conclusion success");
  }, 60_000);

  it("drops a request on a head that moved, and a wait on another head, with a note", async () => {
    const w = await world();
    const c = await w.once(at(w.claim, { boardRequest: { head: "f".repeat(40), runs: [aot] } }));
    expect(w.dispatches).toHaveLength(0);
    expect(c.state.boardRequest).toBeNull();
    expect(c.state.stage).toBe("review");
    expect(c.state.history.join("\n")).toContain("board runs dropped");
    const t = transition({ ...initialChainState(7), stage: "verify", pr: { number: 9, head_sha: w.C }, boardWait: { head: w.C, hil: { conclusion: "success", run_id: 1, url: "u" }, entries: [{ run: aot, check: "hil-aot", dispatches: 1, dispatched_at: "x", conclusion: null, run_id: null, url: null }] } }, { type: "head_moved", head_sha: "e".repeat(40) });
    expect(t.state.boardWait).toBeNull();
    expect(t.state.history.join("\n")).toContain("board runs dropped");
  }, 60_000);
});

describe("persisting a wait before its comment (spec 406 AC-4)", () => {
  it.each([false, true])("survives a stop after posting the comment (already successful: %s)", async (succeeded) => {
    const w = await world();
    if (succeeded) w.namedRuns.push(named(3, "hil-aot", "success", -60));
    const comment = w.deps.gh.comment.bind(w.deps.gh);
    w.deps.gh.comment = async (...args) => {
      const result = await comment(...args);
      if (args[1].startsWith("Waiting for board runs")) {
        const saved = (await readClaim(w.paths, 7))!;
        expect(saved.state.boardRequest).toBeNull();
        expect(saved.state.boardWaits).toBe(1);
        expect(saved.state.boardWait!.head).toBe(w.C);
        expect(saved.state.boardWait!.entries[0]!.dispatches).toBe(succeeded ? 0 : 1);
        throw new Error("stop after comment");
      }
      return result;
    };
    await expect(w.once(at(w.claim, { boardRequest: { head: w.C, runs: [aot] } }))).rejects.toThrow("stop after comment");
    w.deps.gh.comment = comment;
    const restarted = await w.once((await readClaim(w.paths, 7))!);
    expect(restarted.state.boardWaits).toBe(1);
    expect(w.comments().filter((c) => c.startsWith("Waiting for board runs"))).toHaveLength(1);
    expect(w.dispatches).toHaveLength(succeeded ? 0 : 1);
  }, 60_000);
});

describe("the scheduler's own rebase (spec 406 AC-6)", () => {
  it.each(["request", "wait"] as const)("drops an open %s when rebase_push changes the head, with a record", async (kind) => {
    const w = await world(firmware, { main: { "other.txt": "main moved\n" } });
    const c = kind === "request" ? w.claim : await w.once();
    const dispatches = w.dispatches.length;
    await applyActions(w.deps, c, [{ type: "rebase_push" }]);
    expect(c.state.pr!.head_sha).not.toBe(w.C);
    expect(c.state.boardRequest).toBeNull();
    expect(c.state.boardWait ?? null).toBeNull();
    expect(c.state.history.join("\n")).toContain("board runs dropped");
    expect(c.state.history.join("\n")).toContain("the scheduler's own rebase");
    expect(w.dispatches).toHaveLength(dispatches);
  }, 60_000);
});

describe("a request that is not honoured (spec 406 AC-2, AC-8)", () => {
  it("is refused without a firmware block", async () => {
    const w = await world();
    w.deps.cfg.firmware = undefined;
    const c = await w.once();
    expect(w.dispatches).toHaveLength(0);
    expect(w.comments().join("\n")).toContain("no firmware block");
    expect(c.state).toMatchObject({ stage: "review", boardRequest: null });
  }, 60_000);
  it("is refused when the diff touches no firmware path", async () => {
    const w = await world({ "a.txt": "changed\n" });
    const c = await w.once();
    expect(w.dispatches).toHaveLength(0);
    expect(w.comments().join("\n")).toContain("touches no path of firmware.paths");
    expect(c.state.stage).toBe("review");
    expect(c.state.boardWaits ?? 0).toBe(0);
  }, 60_000);
  it("is refused as a fifth wait", async () => {
    const w = await world();
    const c = await w.once(at(w.claim, { boardWaits: MAX_BOARD_WAITS }));
    expect(w.dispatches).toHaveLength(0);
    expect(w.comments().join("\n")).toContain("already had 4 board waits");
    expect(c.state.stage).toBe("review");
  }, 60_000);
});

describe("the evidence run (spec 406 AC-7)", () => {
  const entry = (run: typeof aot, conclusion: string | null): BoardEntry => ({ run, check: run.scene === "spike" ? "hil-aot" : `hil-interp-${run.scene}`, dispatches: 1, dispatched_at: new Date(T0).toISOString(), conclusion, run_id: conclusion ? 5 : null, url: conclusion ? "https://github.com/o/r/actions/runs/5" : null });
  const waitOf = (C: string, ...c: (string | null)[]): BoardWait => ({ head: C, hil: { conclusion: "success", run_id: 4, url: "https://github.com/o/r/actions/runs/4" }, entries: [entry(aot, c[0]!)] });

  it("starts without a rebase when origin/main has moved, and tells the run so", async () => {
    const w = await world({ "a.txt": "changed\n" }, { main: { "other.txt": "main moved\n" }, base: firmware });
    const claim = at(w.claim, { boardRequest: null, boardWait: waitOf(w.C, null) });
    w.namedRuns.push(named(7, "hil-aot", "success", 1));
    const c = await w.once(claim);
    expect(c.state.stage).toBe("fix");
    expect(c.state.pendingFixInput).toContain("did not rebase");
    expect(c.state.pendingFixInput).toContain("hil-aot (mode aot, scene spike): workflow run 70 https://github.com/o/r/actions/runs/70, conclusion success");
    expect(c.state.pendingFixInput).toContain("hil (the pull request's own check; mode interp, scene spike, no budget): workflow run 4");
    const after = await w.once(c);
    expect(w.adapter.ran).toEqual([expect.stringMatching(/^fix:/)]);
    expect(head(w.claim.worktree)).toBe(w.C);
    expect(after.state.fixes).toBe(0);
    expect(after.state.stage).toBe("verify");
    expect(inputOf(w.paths, "7-fix").fix_input).toContain("did not rebase");
    const next = await w.once(after);
    expect(next.state.stage).toBe("review");
    expect(next.state.boardWait!.head).toBe(w.C);
  }, 120_000);

  it("verifies a moved head instead of launching a queued evidence fix on it", async () => {
    const w = await world();
    const waiting = at(w.claim, { boardRequest: null, boardWait: waitOf(w.C, null) });
    w.namedRuns.push(named(7, "hil-aot", "success", 1));
    const queued = await w.once(waiting);
    expect(queued.state.boardEvidenceRun).toBe(true);
    commitIn(w.claim.worktree, { "firmware/main/x.c": "new measured input\n" });
    const advanced = head(w.claim.worktree);
    git(w.claim.worktree, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
    // Leave the local worktree on C: preparation must notice the remote advance after syncing.
    git(w.claim.worktree, "reset", "--hard", w.C);
    const after = await w.once(queued);
    expect(w.adapter.ran).toEqual([]);
    expect(after.state).toMatchObject({ stage: "verify", pr: { head_sha: advanced }, boardEvidenceRun: false, pendingFixInput: null, fixes: 0 });
    expect(after.state.history.join("\n")).toContain("board runs dropped: the head moved");
    // AC-9: the ended wait on C is kept, so the stages that follow are still told whether the measured inputs changed.
    expect(after.state.boardWait).toEqual(queued.state.boardWait);
    git(w.claim.worktree, "reset", "--hard", advanced);
    expect(await boardEvidenceParagraph(w.deps, after)).toMatch(/hil-aot concluded success on .*Files matching firmware\.paths differ[^]*- firmware\/main\/x\.c/);
    // The kept wait is ended: green checks on the new head start no second evidence run, and the review follows.
    const next = await w.once(after);
    expect(w.adapter.ran.some((r) => r.startsWith("fix:"))).toBe(false);
    expect(next.state.boardEvidenceRun).toBe(false);
    expect(next.state.boardWait!.head).toBe(w.C);
  }, 120_000);

  it("counts one fix when a conclusion is not success, none when all are", async () => {
    const base = { ...initialChainState(7), stage: "verify" as const, pr: { number: 9, head_sha: "a".repeat(40) }, plan: plan as never };
    const ev = (conclusion: string) => ({ type: "board" as const, action: "evidence" as const, sensitive: false, at: "x", wait: waitOf("a".repeat(40), conclusion), input: "in" });
    const ok = transition(base, ev("success"));
    const bad = transition(base, ev("failure"));
    const result = { type: "stage_ok" as const, stage: "fix" as const, result: { head_sha: "b".repeat(40), addressed: [0] }, scope: { ok: true as const } };
    expect(transition(ok.state, result).state.fixes).toBe(0);
    expect(transition(bad.state, result).state.fixes).toBe(1);
    expect(ok.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
    // At the fix bound the all-success evidence run still starts.
    expect(transition({ ...base, fixes: 2 }, ev("success")).actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
  });

  it("starts another counted wait when the evidence run asks again, and reviews only after one that does not", () => {
    const C = "a".repeat(40);
    const evidence: ChainState = { ...initialChainState(7), stage: "fix", pr: { number: 9, head_sha: C }, plan: plan as never, boardEvidenceRun: true, boardWaits: 1, boardWait: waitOf(C, "success") };
    const again = transition(evidence, { type: "stage_ok", stage: "fix", result: { head_sha: "b".repeat(40), addressed: [0], board_runs: [aot] }, scope: { ok: true } });
    expect(again.state.boardRequest).toEqual({ head: "b".repeat(40), runs: [aot] });
    expect(again.state.boardWaits).toBe(1);
    expect(again.state.stage).toBe("verify");
    const done = transition(evidence, { type: "stage_ok", stage: "fix", result: { head_sha: "b".repeat(40), addressed: [0] }, scope: { ok: true } });
    expect(done.state.boardRequest).toBeNull();
    expect(done.state.boardWait).toBeTruthy();
  });

  it("evidenceInput names C, each run and says what is not a success", () => {
    const text = evidenceInput(waitOf("c".repeat(40), "unreported"), false);
    expect(text).toContain("c".repeat(40));
    expect(text).toContain("conclusion unreported");
    expect(text).toContain("At least one conclusion is not `success`");
  });
});

describe("a request through an intermediate repair (spec 406 AC-2)", () => {
  it.each(["description", "scope"] as const)("keeps the request through a same-head %s fix", (kind) => {
    const C = "a".repeat(40);
    const state: ChainState = { ...initialChainState(7), stage: kind === "scope" ? "implement" : "fix", pr: { number: 9, head_sha: C }, plan: plan as never };
    const repair = transition(state, kind === "scope" ? {
      type: "stage_ok", stage: "implement",
      result: { pr_number: 9, head_sha: C, tasks_done: ["T1"], board_runs: [aot] },
      scope: { ok: false, violations: ["extra.ts: outside plan file scope"] },
    } : {
      type: "stage_ok", stage: "fix",
      result: { head_sha: C, addressed: [0], board_runs: [aot] },
      scope: { ok: true }, body: { ok: false, reason: "missing verification" },
    });
    expect(repair.state.stage).toBe("fix");
    expect(repair.state.boardRequest).toEqual({ head: C, runs: [aot] });
    const repaired = transition(repair.state, { type: "stage_ok", stage: "fix", result: { head_sha: C, addressed: [0] }, scope: { ok: true } });
    expect(repaired.state.stage).toBe("verify");
    expect(repaired.state.boardRequest).toEqual({ head: C, runs: [aot] });
    const changed = transition(repair.state, { type: "stage_ok", stage: "fix", result: { head_sha: "b".repeat(40), addressed: [0] }, scope: { ok: true } });
    expect(changed.state.boardRequest).toBeNull();
  });
});

describe("a failed check and the request (spec 406 AC-3)", () => {
  it("drops the request and tells the fix", () => {
    const C = "a".repeat(40);
    const state: ChainState = { ...initialChainState(7), stage: "verify", pr: { number: 9, head_sha: C }, plan: plan as never, boardRequest: { head: C, runs: [aot, still] }, checkReruns: { head: C, checks: ["test"] } };
    const t = transition(state, { type: "checks", status: "failed", log: "test\nboom", sensitive: false, at: "x" });
    expect(t.state.boardRequest).toBeNull();
    expect(t.state.pendingFixInput).toContain("hil-aot, hil-interp-host-still");
    expect(t.state.pendingFixInput).toContain(`were not dispatched because that check failed on ${C}`);
  });
  it.each(["pending", "stale", "failed"] as const)("keeps the request while main's result is %s, and tells the fix that follows", (status) => {
    const C = "a".repeat(40);
    const state: ChainState = { ...initialChainState(7), stage: "verify", pr: { number: 9, head_sha: C }, plan: plan as never, boardRequest: { head: C, runs: [aot] }, checkReruns: { head: C, checks: ["test"] } };
    const waiting = transition(state, { type: "checks", status: "failed", log: "test\nboom", sensitive: false, at: "2026-12-23T10:00:00Z", main: { sha: "m", failed: status === "failed" ? ["test"] : [], pending: status === "pending" ? ["test"] : [], stale: status === "stale" ? ["test"] : [] } });
    expect(waiting.state.stage).toBe(status === "failed" ? "blocked" : "verify");
    expect(waiting.state.boardRequest).toEqual({ head: C, runs: [aot] });
    const resumed = status === "failed" ? transition(waiting.state, { type: "unblocked", main_sha: "n" }).state : waiting.state;
    const fix = transition(resumed, { type: "checks", status: "failed", log: "test\nboom", sensitive: false, at: "2026-12-23T10:01:00Z" });
    expect(fix.state.boardRequest).toBeNull();
    expect(fix.state.pendingFixInput).toContain(`were not dispatched because that check failed on ${C}`);
  });
  it("posts the wait's comment only after the claim is written", () => {
    const C = "a".repeat(40);
    const wait: BoardWait = { head: C, hil: { conclusion: "success", run_id: 1, url: "u" }, entries: [{ run: aot, check: "hil-aot", dispatches: 1, dispatched_at: "x", conclusion: null, run_id: null, url: null }] };
    const t = transition({ ...initialChainState(7), stage: "verify", pr: { number: 9, head_sha: C }, boardRequest: { head: C, runs: [aot] } }, { type: "board", action: "wait", wait, dispatch: 0, counted: true, comment: "Waiting", sensitive: false, at: "x" });
    expect(t.actions.find((a) => a.type === "pr_comment")).toMatchObject({ claimFirst: true });
    expect(t.actions.map((a) => a.type).indexOf("board_dispatch")).toBeLessThan(t.actions.map((a) => a.type).indexOf("pr_comment"));
  });
});

describe("Board evidence paragraph (spec 406 AC-9)", () => {
  const ended = (C: string, conclusion = "success"): BoardWait => ({ head: C, hil: { conclusion: "success", run_id: 4, url: "u" }, entries: [{ run: aot, check: "hil-aot", dispatches: 1, dispatched_at: "x", conclusion, run_id: 5, url: "u" }] });
  it("says no firmware file differs after a rebase that changes only another file", async () => {
    const w = await world(firmware, { main: { "other.txt": "main moved\n" } });
    const c = at(w.claim, { boardRequest: null, boardWait: ended(w.C) });
    git(w.claim.worktree, "fetch", "-q", "origin");
    git(w.claim.worktree, "rebase", "-q", "origin/main");
    expect(head(w.claim.worktree)).not.toBe(w.C);
    expect(await boardEvidenceParagraph(w.deps, c)).toMatch(/^Board evidence: .*hil-aot.*No file matching firmware\.paths differs/);
  }, 60_000);
  it("lists the firmware files that differ, and says when C cannot be read", async () => {
    const w = await world();
    commitIn(w.claim.worktree, { "firmware/main/y.c": "y\n" });
    const c = at(w.claim, { boardRequest: null, boardWait: ended(w.C) });
    expect(await boardEvidenceParagraph(w.deps, c)).toContain("- firmware/main/y.c");
    const lost = at(w.claim, { boardRequest: null, boardWait: ended("d".repeat(40)) });
    expect(await boardEvidenceParagraph(w.deps, lost)).toContain("could not be read");
  }, 60_000);
  it("is absent when the wait did not end all success or is still open", async () => {
    const w = await world();
    expect(await boardEvidenceParagraph(w.deps, at(w.claim, { boardRequest: null, boardWait: ended(w.C, "failure") }))).toBeNull();
    expect(await boardEvidenceParagraph(w.deps, at(w.claim, { boardRequest: null, boardWait: null }))).toBeNull();
  }, 60_000);
});

describe("the result's board_runs in the driver (spec 406 AC-1)", () => {
  const run = async (track: "spec" | "issue", board_runs: unknown) => {
    const w = await setup(
      (sha) => ({ fix: [{ head_sha: sha, addressed: [], board_runs }] }),
      (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: sha } } }),
      track === "spec" ? onSpec7 : (_pair, wt) => { commitIn(wt, { "a.txt": "b\n" }); git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7"); },
    );
    const c = at(w.claim, { stage: "fix", track, pr: { number: track === "spec" ? 12 : 9, head_sha: w.sha }, pendingFixInput: "x", plan: plan as never });
    return (await step(w.deps, c)).claim.state.history.join("\n");
  };
  it("fails a result with the field on the spec track and a request with a duplicate or the pull request's own hil", async () => {
    expect(await run("spec", [aot])).toContain("result: invalid board_runs: not allowed on the spec and design tracks");
    expect(await run("issue", [aot, aot])).toContain("result: invalid board_runs: hil-aot appears twice");
    expect(await run("issue", [{ mode: "interp", scene: "spike" }])).toContain("result: invalid board_runs");
  }, 120_000);
});
