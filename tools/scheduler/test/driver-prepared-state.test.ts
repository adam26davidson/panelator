import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Adapter, StageRun } from "../src/adapters/types.ts";
import { step } from "../src/chain/driver.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { readLedger } from "../src/state/ledger.ts";
import {
  at, commitIn, deletingRoutes, head, plan, setup, strayBranch,
  type Scripted,
} from "./helpers/driver-harness.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";

const NOW = "2026-10-29T02:58:53.000Z";
const STALE_PR = 9;
const RESULT_PR = 12;
const BRANCH = "issue-7";

/** B -- K -- A locally, B -- R on origin; only K is recorded as held. */
async function preparedWorld(results: (sha: string) => Record<string, Scripted[]>, overrides: Route[] = []) {
  let pair!: ReturnType<typeof repoPair>;
  let b = "", k = "", a = "", r = "";
  const t = await setup(results, (sha) => [
    ...overrides,
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls$/,
      reply: (_m, _body, url) => ({ body:
        url.searchParams.get("head") === `o:${BRANCH}` && url.searchParams.get("state") === "open"
          && originHasBranch(pair) ? [{ number: STALE_PR }] : [],
      }),
    },
    ...deletingRoutes(() => pair, sha, {}),
  ], (p, wt) => {
    pair = p;
    b = head(wt);
    k = commitIn(wt, { "a.txt": "held work at K\n" }, "held K");
    a = commitIn(wt, { "a.txt": "held work advanced to A\n" }, "advanced A");
    strayBranch(p, BRANCH, STALE_PR);
    r = git(p.origin, "rev-parse", `refs/heads/${BRANCH}`).trim();
  });
  const logs: Record<string, unknown>[] = [];
  const launches: { run: StageRun; head: string; remotePresent: boolean }[] = [];
  t.deps.now = () => new Date(NOW);
  t.deps.log = (record) => { logs.push(record); };
  const capture = (run: StageRun) => {
    launches.push({ run, head: head(run.worktree), remotePresent: originHasBranch(pair) });
  };
  const build = t.adapter.buildCommand.bind(t.adapter);
  t.adapter.buildCommand = (run) => { capture(run); return build(run); };
  const claim = at(t.claim, {
    stage: "implement", plan: plan as Claim["state"]["plan"], pr: null,
    heldWork: [{ branch: BRANCH, head: k }], droppedWork: [], resumeSession: null,
    attempt: 2, rescues: 1,
  });
  return { ...t, claim, b, k, a, r, logs, launches, capture };
}

function originHasBranch(pair: ReturnType<typeof repoPair>): boolean {
  return git(pair.origin, "branch", "--list", BRANCH).trim() !== "";
}

/** Shared AC-1 evidence, checked against a freshly loaded claim in each regression. */
async function expectPrepared(w: Awaited<ReturnType<typeof preparedWorld>>, disk: Claim) {
  expect(new Set([w.b, w.k, w.a, w.r]).size).toBe(4);
  expect(git(w.claim.worktree, "rev-parse", `${w.k}^`).trim()).toBe(w.b);
  expect(git(w.claim.worktree, "rev-parse", `${w.a}^`).trim()).toBe(w.k);
  expect(git(w.claim.worktree, "rev-parse", `${w.r}^`).trim()).toBe(w.b);
  expect(git(w.claim.worktree, "merge-base", w.a, w.r).trim()).toBe(w.b);
  expect(w.logs).toContainEqual({ kind: "held-work-advanced", issue: 7, branch: BRANCH, from: w.k, to: w.a });
  expect(w.logs).toContainEqual(expect.objectContaining({ kind: "stale-branch-dropped", issue: 7, branch: BRANCH, prs: [STALE_PR], held: w.a }));
  expect(w.launches).toHaveLength(1);
  expect(w.launches[0]).toMatchObject({ head: w.a, remotePresent: false });
  expect(head(w.claim.worktree)).toBe(w.a);
  expect(originHasBranch(w.pair)).toBe(false);
  expect(disk.state.heldWork).toEqual([{ branch: BRANCH, head: w.a }]);
  expect(disk.state.droppedWork).toHaveLength(1);
  const [entry] = disk.state.droppedWork;
  expect(entry).toEqual({ branch: BRANCH, head: w.r, prs: [STALE_PR], patch: expect.any(String), at: NOW });
  expect(entry.patch).toContain(join(w.paths.patches, "7-"));
  expect(entry.patch).toContain("stale-branch");
  expect(existsSync(entry.patch!)).toBe(true);
  const patch = readFileSync(entry.patch!, "utf8");
  expect(patch).toContain(`From ${w.r} `);
  expect(patch).toContain("stray.txt");
  expect(patch).toContain("+stray attempt");
  expect((await readLedger(w.paths, 7))!.droppedWork).toEqual(disk.state.droppedWork);
  expect(w.logs).toContainEqual(expect.objectContaining({ kind: "stale-branch-dropped", patch: entry.patch }));
  const writes = w.gh.calls.filter((call) => call.method !== "GET");
  const close = writes.findIndex((call) => call.method === "PATCH" && call.url === `/repos/o/r/pulls/${STALE_PR}`);
  const deletion = writes.findIndex((call) => call.method === "DELETE" && call.url === `/repos/o/r/git/refs/heads/${BRANCH}`);
  expect(close).toBeGreaterThanOrEqual(0);
  expect(writes[close].body).toEqual({ state: "closed" });
  expect(deletion).toBeGreaterThan(close);
}

describe("spec 477: the prepared stage uses the current claim state", () => {
  it("keeps the advanced hold and dropped work on disk when checking the successful result throws (AC-1, AC-2)", async () => {
    const resultError = "prepared-state result PR lookup refused";
    const result = (sha: string) => ({ pr_number: RESULT_PR, head_sha: sha, tasks_done: ["T1"], findings: [] });
    const w = await preparedWorld((sha) => ({ implement: [result(sha)] }), [{
      method: "GET", path: /^\/repos\/o\/r\/pulls\/12$/,
      reply: () => ({ status: 422, body: { message: resultError } }),
    }]);
    await writeClaim(w.paths, w.claim);
    await expect(step(w.deps, w.claim)).rejects.toThrow(resultError);
    // Reload immediately: no second step or service-loop write may repair the checkpoint.
    const disk = (await readClaim(w.paths, 7))!;
    expect(disk.stageRun).toMatchObject({
      stage: "implement", attempt: 2, run_id: w.launches[0].run.runId,
      result: result(w.a),
    });
    expect(w.adapter.ran).toHaveLength(1);
    expect(w.gh.calls.filter((call) => call.method === "GET" && call.url === `/repos/o/r/pulls/${RESULT_PR}`)).toHaveLength(1);
    await expectPrepared(w, disk);
  }, 60_000);
  it("persists the cut session beside the prepared state through the waiting transition (AC-1, AC-3)", async () => {
    const w = await preparedWorld(() => ({ implement: [] }));
    const adapter: Adapter = {
      ...w.adapter, quotaHarness: "claude",
      judge: () => ({
        outcome: "failed", apiErrorStatus: 429, finalText: null,
        reason: "You've hit your session limit · resets 8:10am (Europe/Berlin)",
      }),
    };
    w.deps.adapterFor = () => adapter;
    w.deps.stages.implement = {
      ...w.deps.stages.implement, harness: "claude", model: "claude-sonnet-5-5", fallback: undefined,
    };
    await writeClaim(w.paths, w.claim);
    expect((await readClaim(w.paths, 7))!.state.resumeSession).toBeNull();
    const outcome = await step(w.deps, w.claim);
    const disk = (await readClaim(w.paths, 7))!;
    expect(outcome.status).toBe("waiting");
    expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-5"]);
    expect(w.launches).toHaveLength(1);
    const { run } = w.launches[0];
    expect(run.resume).toBeUndefined();
    expect(run.sessionId).toEqual(expect.any(String));
    expect(run.sessionId.length).toBeGreaterThan(0);
    const expectedSession = {
      harness: adapter.harness, model: run.model, session_id: run.sessionId,
      worktree: run.worktree, cut_run_id: run.runId,
    };
    for (const claim of [outcome.claim, disk]) {
      expect(claim.state).toMatchObject({
        stage: "waiting", resumeStage: "implement", postponedUntil: "2026-10-29T07:10:00.000Z",
        attempt: 2, rescues: 1,
      });
      expect(claim.state.resumeSession).toEqual(expectedSession);
      expect(claim.state.heldWork).toEqual([{ branch: BRANCH, head: w.a }]);
      expect(claim.state.droppedWork).toEqual(disk.state.droppedWork);
    }
    expect(w.logs.filter((record) => record.kind === "quota-cut-kept")).toEqual([{
      kind: "quota-cut-kept", issue: 7, stage: "implement", run_id: run.runId, session_id: run.sessionId,
    }]);
    expect(w.logs).toContainEqual(expect.objectContaining({
      kind: "quota-limit", key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", source: "stated",
    }));
    await expectPrepared(w, disk);
  }, 60_000);
});
