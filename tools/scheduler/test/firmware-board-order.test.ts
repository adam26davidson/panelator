import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { confirmBoardBack, markBricked, readBoard } from "../src/firmware/board.ts";
import { readHilReads } from "../src/firmware/hil.ts";
import type { HilCheckRun } from "../src/github/types.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { readLedger } from "../src/state/ledger.ts";
import { commitIn, ghRoutes, head, plan, setup, at, spec } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";

async function world(bounds?: { board_bricks: number }) {
  const runs: HilCheckRun[] = [];
  const w = await setup(
    () => ({}),
    (sha) => [...hilRoutes(() => runs), ...ghRoutes(sha)],
    (_pair, wt) => {
      commitIn(wt, { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" });
      git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7");
    },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  if (bounds) w.deps.cfg.bounds.board_bricks = bounds.board_bricks;
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => void logs.push(r);
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: head(w.claim.worktree) }, plan: plan as never });
  return { ...w, claim, runs, logs };
}
type W = Awaited<ReturnType<typeof world>>;
const once = async (w: W, claim: Claim = w.claim) => (await step(w.deps, claim)).claim;
const t = (ms: number) => new Date(Date.now() + ms).toISOString();
const reruns = (w: W) => w.gh.calls.filter((c) => /\/actions\/runs\/\d+\/rerun$/.test(c.url));
const events = (p: { events: string }) => readFileSync(`${p.events}/${new Date().toISOString().slice(0, 7)}.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("a stale bricked or absent result at verify is re-run, not judged (spec 295 AC-4)", () => {
  for (const outcome of ["bricked", "absent"] as const) {
    it(`re-runs a stale ${outcome} result once, with no strike and no fix, then reaches review on the re-run's pass`, async () => {
      const w = await world();
      await markBricked(w.paths, new Date(Date.now() - 120_000), "unplugged");
      await confirmBoardBack(w.paths, new Date());
      w.runs.push(hilRun(11, outcome, { run_id: 700 }, t(-60_000)));
      let claim = await once(w);
      expect(claim.state.stage).toBe("verify");
      expect(claim.state.board_bricks).toBeUndefined();
      expect(claim.state.pendingFixInput ?? null).toBeNull();
      expect(w.logs.filter((l) => l.kind === "hil-rerun")).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 700, cause: "stale" }]);
      expect((await readBoard(w.paths)).status).toBe("ok");
      claim = await once(w, claim);
      expect(claim.state.stage).toBe("verify");
      expect(reruns(w)).toHaveLength(1);
      expect((await readLedger(w.paths, 7))?.board_bricks).toBeUndefined();
      w.runs.push(hilRun(12, "pass", {}, t(60_000)));
      expect((await once(w, claim)).state.stage).toBe("review");
    }, 120_000);
  }

  for (const outcome of ["bricked", "absent"] as const) {
    it(`asks again for a refused re-run of a stale ${outcome} result, and no more once accepted (spec 361 AC-2)`, async () => {
      const w = await world();
      const call = vi.spyOn(w.deps.gh, "rerunWorkflowRun").mockRejectedValueOnce(new Error("403 refused"));
      await markBricked(w.paths, new Date(Date.now() - 120_000), "unplugged");
      await confirmBoardBack(w.paths, new Date());
      w.runs.push(hilRun(11, outcome, { run_id: 700 }, t(-60_000)));
      let claim = await once(w);
      expect(w.logs.filter((l) => l.kind === "hil-rerun")).toEqual([]);
      expect((await readHilReads(w.paths))[0]).not.toHaveProperty("rerun_at");
      claim = await once(w, claim);
      expect(w.logs.filter((l) => l.kind === "hil-rerun")).toEqual([{ kind: "hil-rerun", issue: 7, run_id: 700, cause: "stale" }]);
      expect(call.mock.calls).toEqual([[700], [700]]);
      claim = await once(w, claim);
      expect(call).toHaveBeenCalledTimes(2);
      expect(claim.state.stage).toBe("verify");
      expect(claim.state.board_bricks).toBeUndefined();
      expect((await readLedger(w.paths, 7))?.board_bricks).toBeUndefined();
      expect((await readBoard(w.paths)).status).toBe("ok");
      const entries = await readHilReads(w.paths);
      expect(entries).toHaveLength(1);
      expect(entries[0]!.rerun_at).toBeDefined();
      expect(events(w.paths).filter((e) => e.kind === "hil.result")).toHaveLength(1);
      w.runs.push(hilRun(12, "pass", {}, t(60_000)));
      expect((await once(w, claim)).state.stage).toBe("review");
    }, 120_000);
  }

  it("blocks on the board without a strike when the stale result is first read while the board is held", async () => {
    const w = await world();
    await markBricked(w.paths, new Date(), "unplugged");
    w.runs.push(hilRun(11, "bricked", {}, t(-60_000)));
    expect((await once(w)).state.stage).toBe("blocked");
    const [rec] = await listBlocked(w.paths);
    expect(rec!.condition.kind).toBe("board");
    expect(rec!.state.board_bricks).toBeUndefined();
    expect(reruns(w)).toHaveLength(0);
  }, 60_000);
});

describe("a bricked result counts only against the PR that turned a working board (spec 295 AC-5)", () => {
  it("never abandons a PR whose results are read while the board is held, and counts a brick of a confirmed board", async () => {
    const w = await world({ board_bricks: 2 });
    // PR A bricked the board.
    await markBricked(w.paths, new Date(Date.now() - 300_000), "PR A's image");
    w.runs.push(hilRun(11, "bricked", { run_id: 801 }, t(-30_000)));
    let claim = await once(w);
    expect(claim.state.stage).toBe("blocked");
    expect(claim.state.board_bricks ?? (await listBlocked(w.paths))[0]!.state.board_bricks).toBeUndefined();
    expect((await readLedger(w.paths, 7))?.board_bricks).toBeUndefined();
    // A second such result on the same head: still blocked, never abandoned.
    w.runs.push(hilRun(12, "bricked", { run_id: 802 }, t(-20_000)));
    claim = await once(w);
    expect(claim.state.stage).toBe("blocked");
    expect((await readLedger(w.paths, 7))?.board_bricks).toBeUndefined();
    // After board back, a re-run that ends bricked after the confirmation counts one.
    await confirmBoardBack(w.paths, new Date());
    const [rec] = await listBlocked(w.paths);
    const resumed = await once(w, { ...w.claim, state: rec!.state, pendingEvent: { type: "unblocked", main_sha: "m" } });
    const waiting = await once(w, resumed);
    expect(waiting.state.stage).toBe("verify");
    expect(waiting.state.board_bricks).toBeUndefined();
    w.runs.push(hilRun(13, "bricked", { run_id: 803 }, t(60_000)));
    const after = await once(w, waiting);
    expect(after.state.stage).toBe("blocked");
    expect((await readLedger(w.paths, 7))?.board_bricks).toBe(1);
  }, 120_000);
});
