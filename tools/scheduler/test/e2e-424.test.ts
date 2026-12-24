import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { commitIn, ghRoutes, head, plan, setup, at } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { readHilReads } from "../src/firmware/hil.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { spec } from "./helpers/driver-harness.ts";

const MAIN_SHA = "c".repeat(40);
const firmware = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const tests = (...failed: string[]) => failed.map((name) => ({ name, status: "fail" as const, duration_ms: 1, message: "x" }));

async function world(mainRun: { fail: string[] } | { pass: true } | null, labels: string[] | "fails" = []) {
  const runs: HilCheckRun[] = [];
  const byHead: Record<string, HilCheckRun[]> = {};
  const w = await setup(
    () => ({}),
    (sha) => [
      ...(labels === "fails" ? [{ method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ status: 500, body: { message: "boom" } }) } as Route] : []),
      ...hilRoutes((h) => byHead[h] ?? runs), ...ghRoutes(sha, { issueLabels: labels === "fails" ? [] : labels }),
    ],
    (_pair, wt) => { commitIn(wt, firmware); git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7"); },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (r) => void logs.push(r);
  const mainRuns: WorkflowRun[] = mainRun ? [{ id: 500, head_sha: MAIN_SHA, head_branch: "main", event: "push", status: "completed", conclusion: "pass" in mainRun ? "success" : "failure", run_attempt: 1, run_started_at: "2026-12-14T10:00:00Z", updated_at: "2026-12-14T10:30:00Z" }] : [];
  if (mainRun) {
    const base = "fail" in mainRun ? hilRun(900, "fail", { kind: "main", run_id: 500, tests: tests(...mainRun.fail) }) : hilRun(900, "pass", { kind: "main", run_id: 500 });
    byHead[MAIN_SHA] = [{ ...base, details_url: "https://github.com/o/r/actions/runs/500" } as HilCheckRun];
  }
  vi.spyOn(w.deps.gh, "workflowRuns").mockImplementation(async () => mainRuns);
  const rerun = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: head(w.claim.worktree) }, plan: plan as never });
  return { ...w, claim, runs, byHead, logs, rerun };
}
type W = Awaited<ReturnType<typeof world>>;
const once = async (w: W, claim: Claim = w.claim) => (await step(w.deps, claim)).claim;
const fail = (id: number, runId: number, ...names: string[]) => hilRun(id, "fail", { run_id: runId, tests: tests(...names) });

describe("spec 424 AC-8: a HIL failure is re-run once before a fix or a block on main", () => {
  it("(a) blocks on main's shared failure after the re-run, runs no fix, re-runs main's run once, and after the resume reaches review with hil green", async () => {
    const w = await world({ fail: ["relay-traffic", "relay-reconnect"] });
    w.runs.push(fail(11, 611, "relay-traffic"));
    let c = await once(w);
    expect(c.state.stage).toBe("verify");
    expect(c.state.checkReruns).toEqual({ head: c.state.pr!.head_sha, checks: ["hil"] });
    c = await once(w, c);
    expect(w.rerun).toHaveBeenCalledTimes(1);
    expect(w.rerun.mock.calls[0]).toContain(611);
    w.runs.push(fail(12, 612, "relay-traffic"));
    c = await once(w, c);
    expect(c.state.stage).toBe("blocked");
    expect(c.state.fixes).toBe(0);
    const [rec] = await listBlocked(w.paths);
    expect(rec!.condition).toMatchObject({ kind: "main_green", check: "hil", tests: ["relay-traffic"], main_run: 500, run_sha: MAIN_SHA });
    expect(w.rerun.mock.calls.map((m) => m[0])).toEqual([611, 500]);
    expect(readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n")).toHaveLength(1);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "main-retest", check: "hil", run_id: 500 }));
    // Main's run passes and the loop's condition test resumes the issue (loop-6.test.ts); with `hil` green it reaches review.
    w.byHead[MAIN_SHA] = [{ ...hilRun(901, "pass", { kind: "main", run_id: 500 }), details_url: "https://github.com/o/r/actions/runs/500" } as HilCheckRun];
    c = await once(w, { ...c, pendingEvent: { type: "unblocked", main_sha: git(w.pair.repo, "rev-parse", "main").trim() } });
    expect(c.state.stage).toBe("verify");
    for (let i = 0; i < 4 && c.state.stage === "verify"; i++) {
      if (i === 1) w.runs.push(hilRun(13, "pass"));
      c = await once(w, c);
    }
    expect(c.state.stage).toBe("review");
    expect(c.state.fixes).toBe(0);
  }, 120_000);

  it("AC-3: a refused re-run of main's HIL run is logged and the block still stands", async () => {
    const w = await world({ fail: ["relay-traffic"] });
    w.rerun.mockImplementation(async (id: number) => { if (id === 500) throw Object.assign(new Error("forbidden"), { status: 403 }); });
    w.runs.push(fail(11, 611, "relay-traffic"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 612, "relay-traffic"));
    c = await once(w, c);
    expect(c.state.stage).toBe("blocked");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "main-retest-refused", check: "hil", run_id: 500 }));
  }, 120_000);

  it("AC-1: unreadable labels and a failed read of main's HIL result leave the event without mainHil: re-run, then the fix", async () => {
    for (const kind of ["labels", "read"] as const) {
      const w = await world({ fail: ["relay-traffic"] }, kind === "labels" ? "fails" : []);
      if (kind === "read") vi.spyOn(w.deps.gh, "workflowRuns").mockRejectedValue(new Error("boom"));
      w.runs.push(fail(11, 611, "relay-traffic"));
      let c = await once(w);
      c = await once(w, c);
      w.runs.push(fail(12, 612, "relay-traffic"));
      c = await once(w, c);
      expect(c.state.stage).toBe("fix");
      expect(await listBlocked(w.paths)).toEqual([]);
      if (kind === "labels") expect(w.logs).toContainEqual(expect.objectContaining({ kind: "issue-labels-unknown", issue: 7 }));
      else expect(w.logs).toContainEqual({ kind: "main-hil-unknown", issue: 7, error: "boom" });
    }
  }, 240_000);

  it("(b) the re-run passing reaches review with no block and no fix", async () => {
    const w = await world({ fail: ["relay-traffic"] });
    w.runs.push(fail(11, 611, "relay-traffic"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(hilRun(12, "pass"));
    expect((await once(w, c)).state.stage).toBe("review");
    expect(await listBlocked(w.paths)).toEqual([]);
  }, 120_000);

  it.each([
    ["(c) main's last run failed another test", { fail: ["relay-traffic"] }],
    ["(d) main's last run passed", { pass: true as const }],
    ["no main result", null],
  ])("%s: one re-run, then the fix, no block", async (_n, main) => {
    const w = await world(main);
    w.runs.push(fail(11, 611, "provision-claim-push"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 612, "provision-claim-push"));
    c = await once(w, c);
    expect(c.state.stage).toBe("fix");
    expect(await listBlocked(w.paths)).toEqual([]);
    expect(w.rerun).toHaveBeenCalledTimes(1);
  }, 120_000);

  it("the stops-pipeline label exempts the issue from the comparison, not from the re-run: re-run, then the fix, and main's HIL result is not read", async () => {
    const w = await world({ fail: ["relay-traffic"] }, ["stops-pipeline"]);
    const read = vi.spyOn(w.deps.gh, "workflowRuns");
    w.runs.push(fail(11, 611, "relay-traffic"));
    let c = await once(w);
    expect(c.state.stage).toBe("verify");
    c = await once(w, c);
    w.runs.push(fail(12, 612, "relay-traffic"));
    c = await once(w, c);
    expect(c.state.stage).toBe("fix");
    expect(read).not.toHaveBeenCalled();
    expect(w.logs).toContainEqual({ kind: "main-comparison-skipped", issue: 7, reason: "stops-pipeline" });
    expect(await listBlocked(w.paths)).toEqual([]);
  }, 120_000);

  it("(i) an invalid completed output is re-run from the check's details_url, never from its summary, then a fresh invalid check reaches the fix", async () => {
    const w = await world(null);
    const invalid = (id: number, url: string | null): HilCheckRun => ({ ...hilRun(id, "fail"), output_text: "{}", details_url: url });
    w.runs.push(invalid(11, "https://github.com/o/r/actions/runs/777"));
    let c = await once(w);
    expect(c.state).toMatchObject({ stage: "verify", hilJudged: 11 });
    c = await once(w, c);
    expect(w.rerun.mock.calls.map((m) => m[0])).toEqual([777]);
    c = await once(w, c);
    expect(w.rerun).toHaveBeenCalledTimes(1);
    expect(c.state.stage).toBe("verify");
    w.runs.push(invalid(12, "https://github.com/o/r/actions/runs/778"));
    expect((await once(w, c)).state.stage).toBe("fix");
  }, 120_000);

  it("(i) a refused judged re-run is asked again, the accepted one persists rerun_at and is not sent twice, and a fresh pass reaches review", async () => {
    const w = await world(null);
    let refusals = 1;
    w.rerun.mockImplementation(async () => { if (refusals-- > 0) throw Object.assign(new Error("conflict"), { status: 409 }); });
    w.runs.push({ ...hilRun(11, "fail"), output_text: "{}", details_url: "https://github.com/o/r/actions/runs/777" });
    let c = await once(w);
    c = await once(w, c);
    expect(w.rerun.mock.calls.map((m) => m[0])).toEqual([777]);
    expect((await readHilReads(w.paths)).find((e) => e.check_run_id === 11)?.rerun_at).toBeUndefined();
    c = await once(w, c);
    expect(w.rerun.mock.calls.map((m) => m[0])).toEqual([777, 777]);
    expect((await readHilReads(w.paths)).find((e) => e.check_run_id === 11)?.rerun_at).toEqual(expect.any(String));
    c = await once(w, c);
    expect(w.rerun).toHaveBeenCalledTimes(2);
    expect(c.state.stage).toBe("verify");
    w.runs.push(hilRun(12, "pass"));
    expect((await once(w, c)).state.stage).toBe("review");
  }, 120_000);

  it("(i) an invalid result with no details_url stays pending with the logged reason, and no run is guessed", async () => {
    const w = await world(null);
    w.runs.push({ ...hilRun(11, "fail"), output_text: "{}", details_url: null });
    let c = await once(w);
    c = await once(w, c);
    expect(c.state.stage).toBe("verify");
    expect(w.rerun).not.toHaveBeenCalled();
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "hil-rerun-error", issue: 7 }));
  }, 120_000);
});
