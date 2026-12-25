import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { HilCheckRun } from "../src/github/types.ts";
import { listBlocked } from "../src/state/blocked.ts";
import type { Claim } from "../src/state/claims.ts";
import { commitIn, ghRoutes, head, plan, setup, at, spec } from "./helpers/driver-harness.ts";
import { HIL_WORKFLOW, hilRoutes } from "./helpers/firmware.ts";
import { hilRun } from "./helpers/hil.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";

const MAIN_SHA = "c".repeat(40);
const firmware = { "firmware/main/x.c": "x\n", [HIL_WORKFLOW]: "name: hil\n" };
const tests = (...failed: string[]) => failed.map((name) => ({ name, status: "fail" as const, duration_ms: 1, message: "x" }));
type Update = "unchanged" | "changed" | "none";

async function world(update: Update = "unchanged", mainFail: string[] | null = null) {
  const runs: HilCheckRun[] = [];
  const byHead: Record<string, HilCheckRun[]> = {};
  const w = await setup(
    () => ({}),
    (sha) => [...hilRoutes((h) => byHead[h] ?? runs), ...ghRoutes(sha, {})],
    (_pair, wt) => { commitIn(wt, firmware); git(wt, "push", "-q", "origin", "HEAD:refs/heads/issue-7"); },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
  );
  w.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
  vi.spyOn(w.deps.gh, "workflowRuns").mockImplementation(async () => mainFail ? [{ id: 500, head_sha: MAIN_SHA, head_branch: "main", event: "push", status: "completed", conclusion: "failure", run_attempt: 1, run_started_at: "2026-12-14T10:00:00Z", updated_at: "2026-12-14T10:30:00Z" }] : []);
  if (mainFail) byHead[MAIN_SHA] = [{ ...hilRun(900, "fail", { kind: "main", run_id: 500, tests: tests(...mainFail) }), details_url: "https://github.com/o/r/actions/runs/500" } as HilCheckRun];
  const rerun = vi.spyOn(w.deps.gh, "rerunWorkflowRun");
  const h = head(w.claim.worktree);
  const base = git(w.claim.worktree, "rev-parse", "origin/main").trim();
  const mainUpdate = update === "none" ? null : { pr: 9, approved_head: h, head: h, base, main_sha: base, patch_unchanged: update === "unchanged", security: false };
  const claim = at(w.claim, { stage: "verify", pr: { number: 9, head_sha: h }, plan: plan as never, mainUpdate });
  return { ...w, claim, runs, rerun };
}
type W = Awaited<ReturnType<typeof world>>;
const once = async (w: W, claim: Claim = w.claim) => (await step(w.deps, claim)).claim;
const fail = (id: number, runId: number, ...names: string[]) => hilRun(id, "fail", { run_id: runId, tests: tests(...names) });
const fixes = (w: W) => w.adapter.ran.filter((r: string) => r.startsWith("fix"));
const whats = (w: W) => (existsSync(w.paths.findingsQueue) ? readFileSync(w.paths.findingsQueue, "utf8") : "").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).finding.what as string);
const uncounted = (w: W) => whats(w).filter((x) => x.includes("passed it before the update from main"));

/** Verifies until the head's HIL result changes the chain's step, as e2e-424 does: two steps per failed run. */
describe("spec 440 AC-8: a second board failure in other tests on an update head", () => {
  it("(a) reset-button then portal-screen then a pass: review, no fix, two re-runs, two findings", async () => {
    const w = await world();
    w.runs.push(fail(11, 611, "reset-button"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 611, "portal-screen"));
    c = await once(w, c);
    expect(c.state.stage).toBe("verify");
    c = await once(w, c);
    w.runs.push(hilRun(13, "pass"));
    c = await once(w, c);
    expect(c.state.stage).toBe("review");
    expect(fixes(w)).toEqual([]);
    expect(c.state).toMatchObject({ fixes: 0, rescues: 0 });
    expect(w.rerun.mock.calls.map((m) => m[0])).toEqual([611, 611]);
    const u = uncounted(w);
    expect(u).toHaveLength(2);
    expect(u[0]).toContain("reset-button");
    expect(u[1]).toContain("portal-screen");
  }, 120_000);

  it("(b) reset-button, then reset-button and portal-screen: one fix, one finding, one re-run", async () => {
    const w = await world();
    w.runs.push(fail(11, 611, "reset-button"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 612, "reset-button", "portal-screen"));
    c = await once(w, c);
    expect(c.state.stage).toBe("fix");
    expect(uncounted(w)).toHaveLength(1);
    expect(uncounted(w)[0]).toContain("reset-button");
    expect(w.rerun).toHaveBeenCalledTimes(1);
    expect(c.state.fixes).toBe(0);
  }, 120_000);

  it("(c) as (b) with main failing reset-button: blocked, no fix", async () => {
    const w = await world("unchanged", ["reset-button"]);
    w.runs.push(fail(11, 611, "reset-button"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 612, "reset-button", "portal-screen"));
    c = await once(w, c);
    expect(c.state.stage).toBe("blocked");
    expect(await listBlocked(w.paths)).toHaveLength(1);
    expect(fixes(w)).toEqual([]);
    expect(uncounted(w)).toHaveLength(1);
  }, 120_000);

  it("(d) three failed runs in three tests: two findings, two re-runs, then one fix", async () => {
    const w = await world();
    w.runs.push(fail(11, 611, "reset-button"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 611, "portal-screen"));
    c = await once(w, c);
    c = await once(w, c);
    w.runs.push(fail(13, 611, "relay-connect"));
    c = await once(w, c);
    expect(c.state.stage).toBe("fix");
    expect(uncounted(w)).toHaveLength(2);
    expect(w.rerun).toHaveBeenCalledTimes(2);
  }, 120_000);

  it.each<[string, Update]>([["patch_unchanged false", "changed"], ["no mainUpdate", "none"]])("(e) %s: one re-run, a fix at the second failure, no finding", async (_n, update) => {
    const w = await world(update);
    w.runs.push(fail(11, 611, "reset-button"));
    let c = await once(w);
    c = await once(w, c);
    w.runs.push(fail(12, 612, "portal-screen"));
    c = await once(w, c);
    expect(c.state.stage).toBe("fix");
    expect(uncounted(w)).toHaveLength(0);
    expect(w.rerun).toHaveBeenCalledTimes(1);
  }, 120_000);
});
