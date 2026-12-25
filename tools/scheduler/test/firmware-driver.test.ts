import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { ledgerOf, transition, initialChainState, normalizeChainState } from "../src/chain/machine.ts";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { confirmBoardBack, markBricked, readBoard } from "../src/firmware/board.ts";
import { readHilReads, takeResult } from "../src/firmware/hil.ts";
import * as hil from "../src/firmware/hil.ts";
import type { HilCheckRun } from "../src/github/types.ts";
import { validate } from "../src/schema/validate.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { readLedger } from "../src/state/ledger.ts";
import { commitIn, ghRoutes, head, plan, setup, at } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilResult, hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { spec } from "./helpers/driver-harness.ts";

/** `main`: what origin's main gains after the PR's branch is cut (spec 293); `base`: files on main when the branch is cut. */
async function world(files: Record<string, string>, opts: { main?: Record<string, string>; base?: Record<string, string>; remove?: string[] } = {}) {
  const runs: HilCheckRun[] = [];
  /** Check runs of one head that replace `runs` for it. */
  const byHead: Record<string, HilCheckRun[]> = {};
  const w = await setup(
    () => ({}),
    (sha) => [...hilRoutes((h) => byHead[h] ?? runs), ...ghRoutes(sha)],
    (_pair, wt) => {
      for (const f of opts.remove ?? []) git(wt, "rm", "-q", f);
      commitIn(wt, files);
      git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
      if (opts.main) {
        commitIn(_pair.repo, opts.main, "main moves");
        git(_pair.repo, "push", "-q", "origin", "main");
      }
    },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, ...opts.base }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => void logs.push(r);
  // Spec 424 AC-4: the issue track re-runs a failed check once per head before any fix; these worlds are of the verifies after it (e2e-424.test.ts holds the first).
  const claimHead = head(w.claim.worktree);
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: claimHead }, plan: plan as never, checkReruns: { head: claimHead, checks: ["hil"] } });
  return { ...w, claim, runs, byHead, logs };
}
const firmware = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const once = async (w: Awaited<ReturnType<typeof world>>, claim: Claim = w.claim) => (await step(w.deps, claim)).claim;
const events = (p: { events: string }) => readFileSync(`${p.events}/${new Date().toISOString().slice(0, 7)}.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("a harness-only PR at verify with the deployed list (spec 291 AC-4)", () => {
  const harness = { "tools/hil/src/run.ts": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
  const deployed = async () => {
    const w = await world(harness);
    w.deps.cfg.firmware = loadConfig(defaultConfigPath).firmware;
    return w;
  };
  it("waits for the HIL check", async () => {
    const w = await deployed();
    const waiting = await once(w);
    expect(waiting.state.stage).toBe("verify");
    expect(waiting.state.pendingSince).not.toBeNull();
    expect(w.gh.calls.some((c) => c.url.includes("check_name"))).toBe(true);
  }, 60_000);
  it("runs fix with the failed tests' lines on fail", async () => {
    const w = await deployed();
    w.runs.push(hilRun(11, "fail"));
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    expect(failed.state.pendingFixInput).toContain("hil\npush-screen: no frame seen\nserial tail");
  }, 60_000);
  it("blocks with the board condition on a brick", async () => {
    const w = await deployed();
    w.runs.push(hilRun(11, "bricked"));
    expect((await once(w)).state.stage).toBe("blocked");
    expect((await readBoard(w.paths)).status).toBe("bricked");
    expect((await listBlocked(w.paths))[0]!.condition.kind).toBe("board");
  }, 60_000);
});

describe("the board gate in verify (spec 070 AC-2, AC-3, AC-5, AC-6)", () => {
  it("neither requires nor reads the HIL check of a PR outside firmware.paths", async () => {
    const w = await world({ "a.txt": "changed\n" });
    expect((await once(w)).state.stage).toBe("review");
    expect(w.gh.calls.some((c) => c.url.includes("check_name"))).toBe(false);
  }, 60_000);

  it("waits for the HIL check, then passes on pass", async () => {
    const w = await world(firmware);
    const waiting = await once(w);
    expect(waiting.state.stage).toBe("verify");
    expect(waiting.state.pendingSince).not.toBeNull();
    w.runs.push(hilRun(11, "pass"));
    expect((await once(w, waiting)).state.stage).toBe("review");
    expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(1);
    expect(events(w.paths).some((e) => e.kind === "ci.check" && e.payload.check === "hil")).toBe(true);
    expect((await readBoard(w.paths)).status).toBe("ok");
  }, 60_000);

  it("passes a HIL result that carries an unknown property (spec 423 AC-3)", async () => {
    const w = await world(firmware);
    const waiting = await once(w);
    w.runs.push({ ...hilRun(11, "pass"), output_text: JSON.stringify({ ...hilResult("pass"), extra: 1 }) });
    expect((await once(w, waiting)).state.stage).toBe("review");
    const hr = events(w.paths).filter((e) => e.kind === "hil.result");
    expect(hr).toHaveLength(1);
    expect(hr[0].payload.unread).toEqual(["/extra"]);
    expect(hr[0].payload).not.toHaveProperty("extra");
    expect(events(w.paths).some((e) => e.kind === "ci.check" && e.payload.check === "hil")).toBe(true);
    expect((await readBoard(w.paths)).status).toBe("ok");
  }, 60_000);

  it("runs fix with the failed tests' lines on fail, and fails an invalid output", async () => {
    const w = await world(firmware);
    w.runs.push(hilRun(11, "fail"));
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    expect(failed.state.pendingFixInput).toContain("hil\npush-screen: no frame seen\nserial tail");
    w.runs.push({ ...hilRun(12, "pass"), output_text: "{}" });
    expect((await once(w)).state.pendingFixInput).toContain("HIL result invalid: ");
  }, 60_000);

  it("a long console does not hide the failed test in the history entry (spec 453 AC-6)", async () => {
    const w = await world(firmware);
    const log = Array.from({ length: 300 }, (_, i) => `console line number ${String(i).padStart(4, "0")} padding`).concat("last console line").join("\n");
    w.runs.push(hilRun(11, "fail", { log }));
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    const entry = failed.state.history.at(-1) as string;
    expect(entry.startsWith("A required check failed:\nhil\npush-screen: no frame seen\n[… ")).toBe(true);
    expect(entry.endsWith("last console line")).toBe(true);
    expect(entry.length).toBeLessThanOrEqual(4000);
    expect(failed.state.pendingFixInput).toBe(`A required check failed:\nhil\npush-screen: no frame seen\n${log.split("\n").slice(-200).join("\n")}`);
  }, 60_000);

  it("blocks with a finding when the head has no HIL workflow", async () => {
    const w = await world({ "firmware/main/x.c": "x\n" });
    expect((await once(w)).state.stage).toBe("blocked");
    expect((await listBlocked(w.paths))[0]!.condition).toMatchObject({ kind: "paths", paths: [HIL_WORKFLOW] });
    expect(JSON.stringify(w.gh.calls.find((c) => c.url.endsWith("/issues/7/comments"))!.body)).toContain("cannot be tested on the board yet");
    const finding = readFileSync(w.paths.findingsQueue, "utf8");
    expect(finding).toContain("firmware PR #9 cannot be tested on the board: .github/workflows/hil.yml does not exist");
    expect(finding).toContain("firmware/main/x.c");
  }, 60_000);

  it("blocks on a brick, re-runs the HIL run once the board is back, and abandons at the bound", async () => {
    const w = await world(firmware);
    w.runs.push(hilRun(11, "bricked", { run_id: 555 }));
    expect((await once(w)).state.stage).toBe("blocked");
    const [rec] = await listBlocked(w.paths);
    expect(rec!.condition.kind).toBe("board");
    expect(rec!.state.board_bricks).toBe(1);
    expect(rec!.state.blocked!.blocks).toBe(0);
    expect(validate("claim", { ...w.claim, state: rec!.state })).toEqual({ ok: true });
    expect((await readLedger(w.paths, 7))!.board_bricks).toBe(1);
    expect(w.gh.calls.filter((c) => c.url.endsWith("/issues/7/comments"))).toHaveLength(1);
    expect(w.notifications).toEqual([]);
    expect(() => readFileSync(w.paths.findingsQueue)).toThrow();

    await confirmBoardBack(w.paths, new Date());
    const resumed = await once(w, { ...w.claim, state: rec!.state, pendingEvent: { type: "unblocked", main_sha: "m" } });
    expect(w.logs).toContainEqual({ kind: "hil-rerun", issue: 7, run_id: 555 });
    // The old result is spent: verify waits for the re-run.
    const waiting = await once(w, resumed);
    expect(waiting.state.stage).toBe("verify");
    expect((await readBoard(w.paths)).status).toBe("ok");

    w.runs.push(hilRun(12, "bricked", {}, new Date(Date.now() + 60_000).toISOString()));
    const final = await once(w, waiting);
    expect(final.state.stage).toBe("abandoned");
    expect(final.state.history.at(-1)).toBe("the PR's firmware bricked the test board 2 times");
  }, 60_000);

  it("does not apply a result that ended while the chain was blocked with its HIL run pending (AC-6)", async () => {
    for (const outcome of ["bricked", "absent"] as const) {
      const w = await world(firmware);
      // The maintainer marks the board bricked while this PR's HIL run is still in progress.
      await markBricked(w.paths, new Date(), "unplugged");
      w.runs.push({ ...hilRun(11, "pass"), status: "in_progress", conclusion: null, completed_at: null });
      expect((await once(w)).state.stage).toBe("blocked");
      const [rec] = await listBlocked(w.paths);
      expect(rec!.state.board_bricks).toBeUndefined();
      // The run ends against the missing board; nobody reads it. Then the board comes back.
      w.runs[0] = hilRun(11, outcome, { run_id: 556 });
      await confirmBoardBack(w.paths, new Date());
      const resumed = await once(w, { ...w.claim, state: rec!.state, pendingEvent: { type: "unblocked", main_sha: "m" } });
      expect(w.logs).toContainEqual({ kind: "hil-rerun", issue: 7, run_id: 556 });
      const waiting = await once(w, resumed);
      expect(waiting.state.stage).toBe("verify");
      expect(waiting.state.board_bricks).toBeUndefined();
      expect((await readBoard(w.paths)).status).toBe("ok");
      expect(events(w.paths).filter((e) => e.kind === "board.changed").map((e) => e.payload.to)).toEqual(["bricked", "ok"]);
      expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(1);
      w.runs.push(hilRun(12, "pass"));
      expect((await once(w, waiting)).state.stage).toBe("review");
    }
  }, 120_000);

  it("blocks without counting when the board is already held, and reads old state with defaults", async () => {
    const w = await world(firmware);
    w.runs.push(hilRun(11, "absent"));
    expect((await once(w)).state.stage).toBe("blocked");
    expect((await listBlocked(w.paths))[0]!.state.board_bricks).toBeUndefined();
    const old = normalizeChainState({ issue: 7 });
    expect(ledgerOf(old)).not.toHaveProperty("board_bricks");
    expect(validate("escalation-ledger", ledgerOf({ ...initialChainState(7), board_bricks: 1 }))).toEqual({ ok: true });
    const state = { ...initialChainState(7), stage: "blocked" as const, pr: { number: 9, head_sha: "h" }, blocked: { on: { kind: "paths" as const, paths: ["a"], main_sha: "m" }, since: null, check: null, main_sha: "m", blocks: 1 } };
    expect(transition(state, { type: "unblocked", main_sha: "m" }).actions.map((a) => a.type)).toEqual(["rebase_push", "verify"]);
  }, 60_000);

  describe("a result the rig's link spoiled is re-run, not fixed (spec 276 AC-8)", () => {
    const reruns = (w: Awaited<ReturnType<typeof world>>) => w.gh.calls.filter((c) => /\/actions\/runs\/\d+\/rerun$/.test(c.url));
    const rigRun = (id: number, run_id = 600 + id) => hilRun(id, "rig", { run_id, link: { samples: 30, bytes_sent: 5000, bytes_retrans: 900, rtt_ms_max: 700, host: "wifi", rssi: -70 } });

    it("re-runs the first and the last allowed, waits, and never starts a fix stage", async () => {
      const w = await world(firmware);
      let claim = await once(w);
      const stages: string[] = [];
      for (const id of [11, 12, 13]) {
        w.runs.push(rigRun(id));
        claim = await once(w, claim);
        stages.push(claim.state.stage);
        expect(w.logs).toContainEqual({ kind: "hil-rerun", issue: 7, run_id: 600 + id, cause: "rig" });
        expect(reruns(w)).toHaveLength(id - 10);
        expect(reruns(w).at(-1)!.url).toContain(`/actions/runs/${600 + id}/rerun`);
      }
      expect(stages).toEqual(["verify", "verify", "verify"]);
      expect(claim.state.pendingFixInput ?? null).toBeNull();
      // The board was seen: the result was applied as a fail result is.
      expect((await readBoard(w.paths)).status).toBe("ok");
    }, 120_000);

    it("reads a second time the same result as pending, with no second re-run", async () => {
      const w = await world(firmware);
      w.runs.push(rigRun(11));
      let claim = await once(w);
      claim = await once(w, claim);
      claim = await once(w, claim);
      expect(claim.state.stage).toBe("verify");
      expect(reruns(w)).toHaveLength(1);
      expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(1);
      expect(events(w.paths).find((e) => e.kind === "hil.result")!.payload).toMatchObject({ outcome: "rig", link: { samples: 30 }, tests: [{ cause: "link" }] });
      expect(events(w.paths).find((e) => e.kind === "hil.result")!.payload).not.toHaveProperty("log");
    }, 60_000);

    it("counts the read past the bound as failed, with its first line, and runs the fix stage as for fail", async () => {
      const w = await world(firmware);
      let claim = await once(w);
      for (const id of [11, 12, 13]) {
        w.runs.push(rigRun(id));
        claim = await once(w, claim);
      }
      w.runs.push(rigRun(14));
      claim = await once(w, claim);
      expect(claim.state.stage).toBe("fix");
      expect(reruns(w)).toHaveLength(3);
      expect(claim.state.pendingFixInput).toContain(
        "hil\nthe rig's link was degraded in 4 runs of this head; the failures below are not known to be the diff's\nrelay-traffic: link degraded: rx rose by 66\nserial tail",
      );
    }, 120_000);

    it("the history entry names the failed test before the omission line (spec 453 AC-6)", async () => {
      const w = await world(firmware);
      let claim = await once(w);
      const log = Array.from({ length: 300 }, (_, i) => `console line number ${String(i).padStart(4, "0")} padding`).concat("last console line").join("\n");
      for (const id of [11, 12, 13, 14]) {
        w.runs.push(hilRun(id, "rig", { run_id: 600 + id, log, link: { samples: 30, bytes_sent: 5000, bytes_retrans: 900, rtt_ms_max: 700, host: "wifi", rssi: -70 } }));
        claim = await once(w, claim);
      }
      expect(claim.state.stage).toBe("fix");
      const entry = claim.state.history.at(-1) as string;
      expect(entry.startsWith("A required check failed:\nhil\nthe rig's link was degraded in 4 runs of this head; the failures below are not known to be the diff's\nrelay-traffic: link degraded: rx rose by 66\n[… ")).toBe(true);
      expect(entry.endsWith("last console line")).toBe(true);
    }, 120_000);

    it("logs a refused re-run as hil-rerun-error and waits", async () => {
      const w = await world(firmware);
      vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValue(new Error("403 refused"));
      w.runs.push(rigRun(11));
      const claim = await once(w);
      expect(claim.state.stage).toBe("verify");
      expect(w.logs).toContainEqual({ kind: "hil-rerun-error", issue: 7, sha: claim.state.pr!.head_sha, error: "403 refused" });
      expect(w.logs.some((l) => l.kind === "hil-rerun")).toBe(false);
      expect((await readHilReads(w.paths))[0]).not.toHaveProperty("rerun_at");
    }, 60_000);
  });

  describe("a re-run GitHub did not accept is asked for again (spec 361 AC-1 to AC-3)", () => {
    type W = Awaited<ReturnType<typeof world>>;
    const reruns = (w: W) => w.logs.filter((l) => l.kind === "hil-rerun");
    const refusals = (w: W) => w.logs.filter((l) => l.kind === "hil-rerun-error");
    const refuse = (w: W, message = "403 refused") => vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValue(new Error(message));
    const resume = async (w: W, rec: Awaited<ReturnType<typeof listBlocked>>[number]) =>
      once(w, { ...w.claim, state: rec.state, pendingEvent: { type: "unblocked", main_sha: "m" } });
    const sevenHoursAgo = () => new Date(Date.now() - 7 * 3_600_000).toISOString();

    it("asks at the next verify, records the acceptance, then asks no more and reaches review", async () => {
      const w = await world(firmware);
      const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValueOnce(new Error("403 refused"));
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      let claim = await once(w);
      expect(refusals(w)).toHaveLength(1);
      expect(reruns(w)).toEqual([]);
      expect((await readHilReads(w.paths))[0]).not.toHaveProperty("rerun_at");
      claim = await once(w, claim);
      expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "rig" }]);
      const entries = await readHilReads(w.paths);
      expect(entries).toHaveLength(1);
      expect(Date.parse(entries[0]!.rerun_at!)).not.toBeNaN();
      claim = await once(w, claim);
      expect(call).toHaveBeenCalledTimes(2);
      expect(claim.state.stage).toBe("verify");
      expect(claim.state.pendingFixInput ?? null).toBeNull();
      expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(1);
      w.runs.push(hilRun(12, "pass"));
      expect((await once(w, claim)).state.stage).toBe("review");
    }, 120_000);

    it("does not count refusals against bounds.rig_reruns", async () => {
      const w = await world(firmware);
      const call = refuse(w);
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      let claim = w.claim;
      for (let i = 0; i < 5; i++) claim = await once(w, claim);
      expect(call).toHaveBeenCalledTimes(5);
      expect(claim.state.stage).toBe("verify");
      expect((await readHilReads(w.paths)).filter((e) => e.outcome === "rig")).toHaveLength(1);
    }, 120_000);

    it("asks once for an entry written with no call after it, as a stop leaves it", async () => {
      const w = await world(firmware);
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      await takeResult(w.paths, new Date(), w.runs[0]!, { sha: w.claim.state.pr!.head_sha, pr: 9, issue: 7 });
      const claim = await once(w, await once(w));
      expect(claim.state.stage).toBe("verify");
      expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "rig" }]);
    }, 60_000);

    it("asks after board back for a rig result first read while the board was held", async () => {
      const w = await world(firmware);
      const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
      await markBricked(w.paths, new Date(), "unplugged");
      w.runs.push(hilRun(11, "rig", { run_id: 611 }, new Date(Date.now() - 60_000).toISOString()));
      expect((await once(w)).state.stage).toBe("blocked");
      expect(call).not.toHaveBeenCalled();
      const [rec] = await listBlocked(w.paths);
      await confirmBoardBack(w.paths, new Date());
      const resumed = await resume(w, rec!);
      expect(call).not.toHaveBeenCalled();
      expect((await once(w, resumed)).state.stage).toBe("verify");
      expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "rig" }]);
    }, 120_000);

    for (const outcome of ["bricked", "absent"] as const) {
      it(`asks at verify after a refused ${outcome} re-run at the resume of a board block`, async () => {
        const w = await world(firmware);
        const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValueOnce(new Error("403 refused"));
        w.runs.push(hilRun(11, outcome, { run_id: 611 }));
        expect((await once(w)).state.stage).toBe("blocked");
        const [rec] = await listBlocked(w.paths);
        const bricks = rec!.state.board_bricks;
        await confirmBoardBack(w.paths, new Date());
        const resumed = await resume(w, rec!);
        expect(refusals(w)).toHaveLength(1);
        expect((await readHilReads(w.paths))[0]).not.toHaveProperty("rerun_at");
        let claim = await once(w, resumed);
        expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "stale" }]);
        claim = await once(w, claim);
        expect(call).toHaveBeenCalledTimes(2);
        expect(claim.state.stage).toBe("verify");
        expect(claim.state.board_bricks).toBe(bricks);
        expect((await readBoard(w.paths)).status).toBe("ok");
        expect((await readHilReads(w.paths))[0]!.rerun_at).toBeDefined();
      }, 120_000);
    }

    it("records an accepted re-run of the resume step, with no cause on its line", async () => {
      const w = await world(firmware);
      w.runs.push(hilRun(11, "absent", { run_id: 611 }));
      await once(w);
      const [rec] = await listBlocked(w.paths);
      await confirmBoardBack(w.paths, new Date());
      await resume(w, rec!);
      expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611 }]);
      expect((await readHilReads(w.paths))[0]!.rerun_at).toBeDefined();
    }, 60_000);

    it("does not log a failed write of the acceptance as a refusal", async () => {
      const w = await world(firmware);
      const write = vi.spyOn(hil, "recordRerun").mockRejectedValueOnce(new Error("disk full"));
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      await expect(once(w)).rejects.toThrow("disk full");
      expect(refusals(w)).toEqual([]);
      write.mockRestore();
    }, 60_000);

    it("names a refusal at the six-hour bound, to the fix stage and in the question", async () => {
      const w = await world(firmware);
      refuse(w, "403 the run is still in progress\nsecond line");
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      const waiting = await once(w);
      const aged = (c: Claim): Claim => ({ ...c, pendingActions: [], state: { ...c.state, pendingSince: sevenHoursAgo() } });
      const name = "hil (its last result needs a re-run of workflow run 611, which was refused: 403 the run is still in progress)";
      const fixing = await once(w, aged(waiting));
      expect(fixing.state.stage).toBe("fix");
      expect(fixing.state.pendingFixInput).toContain(name);
      expect(fixing.state.pendingFixInput).not.toContain("second line");
      const asking = await once(w, aged({ ...waiting, state: { ...waiting.state, checksRerun: true } }));
      expect(asking.state.stage).toBe("question-check");
      expect(JSON.stringify(asking)).toContain(name);
    }, 120_000);

    it("names the check alone at the six-hour bound after an accepted call", async () => {
      const w = await world(firmware);
      w.runs.push(hilRun(11, "rig", { run_id: 611 }));
      const waiting = await once(w);
      const fixing = await once(w, { ...waiting, pendingActions: [], state: { ...waiting.state, pendingSince: sevenHoursAgo() } });
      expect(fixing.state.stage).toBe("fix");
      expect(fixing.state.pendingFixInput).toMatch(/hil have been pending/);
    }, 120_000);
  });
});

describe("a firmware PR cut before main gained the HIL workflow (spec 293)", () => {
  const behind = { main: { [HIL_WORKFLOW]: "name: hil\n" } };
  const behindRecords = (w: { logs: Record<string, unknown>[] }) => w.logs.filter((l) => l.kind === "hil-workflow-behind");

  it("is rebased onto main, not blocked, and then reaches the HIL check (AC-3, AC-5, AC-6)", async () => {
    const w = await world({ "firmware/main/x.c": "x\n" }, behind);
    const first = await once(w);
    expect(first.state.stage).toBe("verify");
    expect(first.pendingEvent ?? null).toBeNull();
    const remote = git(w.pair.repo, "ls-remote", "origin", "refs/heads/issue-7").split("\t")[0]!;
    git(w.pair.repo, "fetch", "-q", "origin");
    expect(() => git(w.pair.repo, "cat-file", "-e", `${remote}:${HIL_WORKFLOW}`)).not.toThrow();
    expect(await listBlocked(w.paths)).toEqual([]);
    expect(() => readFileSync(w.paths.findingsQueue, "utf8")).toThrow();
    expect(w.gh.calls.some((c) => c.url.endsWith("/issues/7/comments"))).toBe(false);
    const kinds = w.logs.map((l) => l.kind);
    expect(kinds.indexOf("hil-workflow-behind")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("rebase-pushed")).toBeGreaterThan(kinds.indexOf("hil-workflow-behind"));
    expect(behindRecords(w)).toEqual([{ kind: "hil-workflow-behind", issue: 7, pr: 9, path: HIL_WORKFLOW, main_sha: git(w.pair.repo, "rev-parse", "origin/main").trim() }]);
    w.runs.push(hilRun(11, "pass"));
    expect((await once(w, first)).state.stage).toBe("review");
    expect(behindRecords(w)).toHaveLength(1);
  }, 60_000);

  it("blocks as before when the PR removes the workflow (AC-4)", async () => {
    const w = await world({ "firmware/main/x.c": "x\n" }, { base: { [HIL_WORKFLOW]: "name: hil\n" }, remove: [HIL_WORKFLOW] });
    expect((await once(w)).state.stage).toBe("blocked");
    expect((await listBlocked(w.paths))[0]!.condition).toMatchObject({ kind: "paths", paths: [HIL_WORKFLOW], source: "gate" });
    expect(readFileSync(w.paths.findingsQueue, "utf8")).toContain("cannot be tested on the board");
    expect(behindRecords(w)).toEqual([]);
  }, 60_000);

  it("leaves a rebase_conflict when the rebase conflicts (AC-3)", async () => {
    const w = await world({ "firmware/main/x.c": "mine\n" }, { base: { "firmware/main/x.c": "base\n" }, main: { [HIL_WORKFLOW]: "name: hil\n", "firmware/main/x.c": "theirs\n" } });
    const out = await once(w);
    expect(out.pendingEvent).toMatchObject({ type: "rebase_conflict" });
    expect(await listBlocked(w.paths)).toEqual([]);
    expect(() => readFileSync(w.paths.findingsQueue, "utf8")).toThrow();
    expect(w.gh.calls.some((c) => c.url.endsWith("/issues/7/comments"))).toBe(false);
  }, 60_000);
});

describe("a failed HIL result is judged once (spec 405)", () => {
  type W = Awaited<ReturnType<typeof world>>;
  const reruns = (w: W) => w.logs.filter((l) => l.kind === "hil-rerun");
  const refusals = (w: W) => w.logs.filter((l) => l.kind === "hil-rerun-error");
  const hilTransitions = (w: W) => events(w.paths).filter((e) => e.kind === "chain.transition" && (e.payload.failed_checks ?? []).includes("hil"));
  /** The fix ran and returned the head unchanged: back at verify, `fixes` as the fix left it. */
  const afterFix = (c: Claim, fixes = 1): Claim => ({ ...c, state: { ...c.state, stage: "verify", fixes, pendingFixInput: null } });
  const failOn = async (w: W, id = 11, extra: Parameters<typeof hilRun>[2] = { run_id: 611 }) => {
    w.runs.push(hilRun(id, "fail", extra));
    return once(w);
  };

  it("re-runs the judged result once, waits, and judges the new result as a first one", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
    const failed = await failOn(w);
    expect(failed.state.stage).toBe("fix");
    expect(failed.state.hilJudged).toBe(11);
    const fixes = failed.state.fixes;
    let c = await once(w, afterFix(failed, fixes));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]).toContain(611);
    expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "judged" }]);
    expect((await readHilReads(w.paths))[0]!.rerun_at).toBeDefined();
    expect(c.state.stage).toBe("verify");
    expect(c.state.fixes).toBe(fixes);
    c = await once(w, c);
    expect(call).toHaveBeenCalledTimes(1);
    expect(c.state.stage).toBe("verify");
    w.runs.push(hilRun(12, "pass"));
    expect((await once(w, c)).state.stage).toBe("review");
  }, 120_000);

  it("is not abandoned at the fix bound by the result it already acted on", async () => {
    const w = await world(firmware);
    const failed = await failOn(w);
    const c = await once(w, afterFix(failed, 4));
    expect(c.state.stage).toBe("verify");
    expect(reruns(w)).toHaveLength(1);
  }, 120_000);

  it("sends the re-run's failure to fix once more, from a check run of its own", async () => {
    const w = await world(firmware);
    const failed = await failOn(w);
    const c = await once(w, afterFix(failed));
    w.runs.push(hilRun(12, "fail", { run_id: 612 }));
    const again = await once(w, c);
    expect(again.state.stage).toBe("fix");
    expect(again.state.hilJudged).toBe(12);
    const t = hilTransitions(w);
    expect(t).toHaveLength(2);
    expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(2);
  }, 120_000);

  it("waits for the HIL check of a new head and asks for no re-run", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
    const failed = await failOn(w);
    w.byHead[failed.state.pr!.head_sha] = [];
    const c = await once(w, afterFix(failed));
    expect(c.state.stage).toBe("verify");
    expect(call).not.toHaveBeenCalled();
  }, 120_000);

  it("waits for a newer HIL check run that is not completed", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
    const failed = await failOn(w);
    w.runs.push({ ...hilRun(12, "pass"), status: "in_progress", conclusion: null, output_text: null } as never);
    const c = await once(w, afterFix(failed));
    expect(c.state.stage).toBe("verify");
    expect(call).not.toHaveBeenCalled();
  }, 120_000);

  it("names a refused request, writes no rerun_at and asks again at the next verify", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValueOnce(new Error("403 refused"));
    const failed = await failOn(w);
    let c = await once(w, afterFix(failed));
    expect(refusals(w)).toHaveLength(1);
    expect((await readHilReads(w.paths))[0]).not.toHaveProperty("rerun_at");
    c = await once(w, c);
    expect(call).toHaveBeenCalledTimes(2);
    expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "judged" }]);
    expect((await readHilReads(w.paths))[0]!.rerun_at).toBeDefined();
  }, 120_000);

  it("re-runs a rig result past bounds.rig_reruns after a fix with the head unchanged", async () => {
    const w = await world(firmware);
    w.deps.cfg.bounds.rig_reruns = 0;
    w.runs.push(hilRun(11, "rig", { run_id: 611 }));
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    expect(failed.state.hilJudged).toBe(11);
    await once(w, afterFix(failed));
    expect(reruns(w)).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 611, cause: "judged" }]);
  }, 120_000);

  it("counts an invalid output as failed, and (spec 424 AC-4, issue track) waits on one it already acted on that names no workflow run, asking for no re-run", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
    w.runs.push({ ...hilRun(11, "pass"), output_text: "{}" });
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    expect(hilTransitions(w)[0]!.payload.failed_step).toBeNull();
    const again = await once(w, afterFix(failed));
    expect(again.state.stage).toBe("verify");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "hil-rerun-error", issue: 7 }));
    expect(call).not.toHaveBeenCalled();
  }, 120_000);

  it("spec 424 AC-8(i): on the spec and design tracks an invalid output is counted as failed at every read, with no wait, no hil-rerun-error and no re-run (spec 405 unchanged)", async () => {
    for (const track of ["spec", "design"] as const) {
      const w = await world(firmware);
      const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
      w.runs.push({ ...hilRun(11, "pass"), output_text: "{}" });
      execFileSync("git", ["-C", w.claim.worktree, "checkout", "-q", "-B", `${track}-7`]);
      execFileSync("git", ["-C", w.claim.worktree, "push", "-q", "origin", `${track}-7`]);
      const start = { ...w.claim, state: { ...w.claim.state, track } } as Claim;
      const failed = await once(w, start);
      expect(failed.state.stage).toBe("fix");
      const again = await once(w, afterFix({ ...failed, state: { ...failed.state, track } } as Claim));
      expect(again.state.stage).toBe("fix");
      expect(w.logs.some((l) => l.kind === "hil-rerun-error")).toBe(false);
      expect(call).not.toHaveBeenCalled();
    }
  }, 120_000);

  it("blocks on a held board and makes no call", async () => {
    const w = await world(firmware);
    const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
    const failed = await failOn(w);
    await markBricked(w.paths, new Date(), "unplugged");
    const c = await once(w, afterFix(failed));
    expect(c.state.stage).toBe("blocked");
    expect(call).not.toHaveBeenCalled();
  }, 120_000);

  it("records the failed tests on the transition", async () => {
    const w = await world(firmware);
    const t = (name: string, status: "pass" | "fail") => ({ name, status, duration_ms: 1 });
    await failOn(w, 11, { run_id: 611, tests: [t("a", "fail"), t("m", "pass"), t("b", "fail")] });
    expect(hilTransitions(w)[0]!.payload).toMatchObject({ failed_checks: ["hil"], failed_step: "a, b" });
  }, 60_000);
});
