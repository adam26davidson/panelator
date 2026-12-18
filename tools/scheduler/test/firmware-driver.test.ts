import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { ledgerOf, transition, initialChainState, normalizeChainState } from "../src/chain/machine.ts";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { confirmBoardBack, markBricked, readBoard } from "../src/firmware/board.ts";
import type { HilCheckRun } from "../src/github/types.ts";
import { validate } from "../src/schema/validate.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { readLedger } from "../src/state/ledger.ts";
import { commitIn, ghRoutes, head, plan, setup, at } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { spec } from "./helpers/driver-harness.ts";

async function world(files: Record<string, string>) {
  const runs: HilCheckRun[] = [];
  const w = await setup(
    () => ({}),
    (sha) => [...hilRoutes(() => runs), ...ghRoutes(sha)],
    (_pair, wt) => {
      commitIn(wt, files);
      git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
    },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => void logs.push(r);
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: head(w.claim.worktree) }, plan: plan as never });
  return { ...w, claim, runs, logs };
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

  it("runs fix with the failed tests' lines on fail, and fails an invalid output", async () => {
    const w = await world(firmware);
    w.runs.push(hilRun(11, "fail"));
    const failed = await once(w);
    expect(failed.state.stage).toBe("fix");
    expect(failed.state.pendingFixInput).toContain("hil\npush-screen: no frame seen\nserial tail");
    w.runs.push({ ...hilRun(12, "pass"), output_text: "{}" });
    expect((await once(w)).state.pendingFixInput).toContain("HIL result invalid: ");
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

    w.runs.push(hilRun(12, "bricked"));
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

    it("logs a refused re-run as hil-rerun-error and waits", async () => {
      const w = await world(firmware);
      vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValue(new Error("403 refused"));
      w.runs.push(rigRun(11));
      const claim = await once(w);
      expect(claim.state.stage).toBe("verify");
      expect(w.logs).toContainEqual({ kind: "hil-rerun-error", issue: 7, sha: claim.state.pr!.head_sha, error: "403 refused" });
      expect(w.logs.some((l) => l.kind === "hil-rerun")).toBe(false);
    }, 60_000);
  });
});
