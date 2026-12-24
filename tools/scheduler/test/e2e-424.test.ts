import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { commitIn, ghRoutes, head, plan, setup, at } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { spec } from "./helpers/driver-harness.ts";

const MAIN_SHA = "c".repeat(40);
const firmware = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const tests = (...failed: string[]) => failed.map((name) => ({ name, status: "fail" as const, duration_ms: 1, message: "x" }));

async function world(mainRun: { fail: string[] } | { pass: true } | null, labels: string[] = []) {
  const runs: HilCheckRun[] = [];
  const byHead: Record<string, HilCheckRun[]> = {};
  const w = await setup(
    () => ({}),
    (sha) => [...hilRoutes((h) => byHead[h] ?? runs), ...ghRoutes(sha, { issueLabels: labels })],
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
  it("(a) blocks on main's shared failure after the re-run, runs no fix, and re-runs main's run once (the resume is the loop's, loop-6.test.ts)", async () => {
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
  }, 120_000);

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
