import { describe, expect, it } from "vitest";
import { readMainHil } from "../src/firmware/main-hil.ts";
import type { HilCheckRun, WorkflowRun } from "../src/github/types.ts";
import { hilRun } from "./helpers/hil.ts";

const cfg = { hil_workflow: "hil.yml", hil_check: "hil" };
const run = (id: number, over: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id, head_sha: `${id}`.padStart(40, "0"), head_branch: "main", event: "push", status: "completed", conclusion: "success", run_attempt: 1,
  run_started_at: `2026-12-14T${String(id % 24).padStart(2, "0")}:00:00Z`, updated_at: `2026-12-14T${String(id % 24).padStart(2, "0")}:30:00Z`, ...over,
});
const check = (id: number, runId: number, outcome: "pass" | "fail", tests: [string, "pass" | "fail"][], kind: "main" | "soak" = "main"): HilCheckRun => ({
  ...hilRun(id, outcome, { kind, run_id: runId, tests: tests.map(([name, status]) => ({ name, status, duration_ms: 1 })) }),
  details_url: `https://github.com/o/r/actions/runs/${runId}`,
});
const world = (runs: WorkflowRun[], checks: Record<string, HilCheckRun[]>) => ({
  workflowRuns: async () => runs,
  checkRunsNamed: async (sha: string) => checks[sha] ?? [],
});

describe("spec 424 AC-1: main's latest applicable HIL result", () => {
  it("takes the newest completed push or dispatch, joined by the run id in the check's details_url", async () => {
    const a = run(10), b = run(11, { event: "workflow_dispatch" });
    const w = world([a, b], { [a.head_sha]: [check(1, 10, "pass", [["x", "pass"]])], [b.head_sha]: [check(2, 11, "fail", [["relay-traffic", "fail"], ["ok", "pass"]])] });
    expect(await readMainHil(w, cfg)).toEqual({ run_id: 11, sha: b.head_sha, passed: false, tests: ["relay-traffic"] });
    const passing = world([a, run(12, { event: "workflow_dispatch" })], { [a.head_sha]: [check(1, 10, "fail", [["t", "fail"]])], [run(12).head_sha]: [check(3, 12, "pass", [["t", "pass"]])] });
    expect(await readMainHil(passing, cfg)).toMatchObject({ run_id: 12, passed: true });
  });
  it("skips soak results, differently named dispatches, other branches, and runs in progress", async () => {
    const a = run(10), soak = run(11, { event: "workflow_dispatch" }), other = run(12, { event: "workflow_dispatch" }), pr = run(13, { head_branch: "issue-1" }), going = run(14, { status: "in_progress", conclusion: null });
    const w = world([a, soak, other, pr, going], { [a.head_sha]: [check(1, 10, "fail", [["t", "fail"]])], [soak.head_sha]: [check(2, 11, "fail", [["s", "fail"]], "soak")] });
    expect(await readMainHil(w, cfg)).toMatchObject({ run_id: 10, passed: false, tests: ["t"] });
  });
  it("joins by identity: runs sharing a SHA are not conflated", async () => {
    const a = run(10, { head_sha: "a".repeat(40) }), b = run(11, { head_sha: "a".repeat(40), event: "workflow_dispatch" });
    const w = world([a, b], { [a.head_sha]: [check(1, 10, "pass", [["t", "pass"]]), check(2, 11, "fail", [["t", "fail"]])] });
    expect(await readMainHil(w, cfg)).toMatchObject({ run_id: 11, passed: false });
  });
  it("answers unknown for an invalid summary, without falling back to an older result", async () => {
    const a = run(10), b = run(11);
    const bad = { ...check(2, 11, "fail", []), output_text: "{}" };
    const w = world([a, b], { [a.head_sha]: [check(1, 10, "pass", [["t", "pass"]])], [b.head_sha]: [bad] });
    expect(await readMainHil(w, cfg)).toBeNull();
  });
  it("answers unknown when there is no run", async () => {
    expect(await readMainHil(world([], {}), cfg)).toBeNull();
  });
  it("answers unknown while the latest applicable run is being re-run, never an older run's result", async () => {
    const a = run(10), b = run(11, { status: "in_progress", conclusion: null, run_attempt: 2 });
    const w = world([a, b], { [a.head_sha]: [check(1, 10, "pass", [["t", "pass"]])], [b.head_sha]: [check(2, 11, "fail", [["relay-traffic", "fail"]])] });
    expect(await readMainHil(w, cfg)).toBeNull();
    const queued = run(11, { status: "queued", conclusion: null, run_attempt: 2 });
    expect(await readMainHil(world([a, queued], { [a.head_sha]: [check(1, 10, "pass", [["t", "pass"]])] }), cfg)).toBeNull();
  });
  it("a soak or a differently named dispatch being re-run does not replace the applicable result", async () => {
    const a = run(10, { updated_at: "2026-12-14T01:00:00Z" });
    const soak = run(11, { event: "workflow_dispatch", status: "in_progress", conclusion: null, run_attempt: 2, updated_at: "2026-12-14T05:00:00Z" });
    const named = run(12, { event: "workflow_dispatch", status: "queued", conclusion: null, run_attempt: 2, updated_at: "2026-12-14T06:00:00Z" });
    const w = world([a, soak, named], { [a.head_sha]: [check(1, 10, "fail", [["relay-traffic", "fail"]])], [soak.head_sha]: [check(2, 11, "pass", [["s", "pass"]], "soak")] });
    expect(await readMainHil(w, cfg)).toMatchObject({ run_id: 10, passed: false, tests: ["relay-traffic"] });
  });
  it("a re-run attempt of an older run does not hide a newer completed result", async () => {
    const a = run(10, { status: "in_progress", conclusion: null, run_attempt: 2, updated_at: "2026-12-14T01:00:00Z" }), b = run(11, { updated_at: "2026-12-14T05:00:00Z" });
    const w = world([a, b], { [b.head_sha]: [check(2, 11, "pass", [["t", "pass"]])] });
    expect(await readMainHil(w, cfg)).toMatchObject({ run_id: 11, passed: true });
  });
});
