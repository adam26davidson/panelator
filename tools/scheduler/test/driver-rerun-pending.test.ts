import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { writeClaim } from "../src/state/claims.ts";
import type { Route } from "./helpers/mock-github.ts";
import { ghRoutes, setup, plan, at, writes } from "./helpers/driver-harness.ts";

/** Spec 192 AC-1 to AC-6: the pending-check re-run goes through the workflow run. */
const url = (n: number) => `https://github.com/o/r/actions/runs/${n}/job/9`;
interface Over { cancel?: number; rerun?: number; readStatus?: string; readError?: number; checks?: unknown[] }

async function run(over: Over = {}) {
  const logs: Record<string, unknown>[] = [];
  const sleeps: number[] = [];
  let reads = 0;
  const checks = over.checks ?? [{ id: 42, name: "test", status: "queued", conclusion: null, details_url: url(500) }];
  const routes = (sha: string): Route[] => [
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/\d+\/cancel$/, reply: () => ({ status: over.cancel ?? 202, body: { message: "x" } }) },
    { method: "GET", path: /^\/repos\/o\/r\/actions\/runs\/\d+$/, reply: () => { reads++; return over.readError ? { status: over.readError, body: { message: "x" } } : { body: { status: over.readStatus ?? "completed", conclusion: "cancelled" } }; } },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/\d+\/rerun$/, reply: () => ({ status: over.rerun ?? 201, body: { message: "Resource not accessible by integration" } }) },
    ...ghRoutes(sha, { checks }),
  ];
  const env = await setup(() => ({ fix: [] }), routes);
  env.deps.log = (r) => { logs.push(r as Record<string, unknown>); };
  env.deps.sleep = async (ms) => { sleeps.push(ms); };
  const c = at(env.claim, { stage: "verify", plan: plan as never, pr: { number: 9, head_sha: env.sha }, pendingSince: new Date(Date.now() - 7 * 3_600_000).toISOString() });
  await writeClaim(env.paths, c);
  const r = await step(env.deps, c);
  const calls = writes(env.gh).filter((w) => w.includes("/actions/runs/") || w.includes("rerequest"));
  expect(calls.some((w) => w.includes("rerequest"))).toBe(false);
  expect(r.claim.state).toMatchObject({ stage: "fix", checksRerun: true });
  return { logs: logs.filter((l) => String(l.kind).startsWith("rerun-check")), sleeps, reads: () => reads, calls };
}

describe("driver: pending-check re-run (spec 192)", () => {
  it("cancels and re-runs a run once for two checks of it, logging both (AC-1)", async () => {
    const two = [{ id: 1, name: "test", status: "queued", conclusion: null, details_url: url(500) }, { id: 2, name: "test", status: "in_progress", conclusion: null, details_url: url(500) }];
    const t = await run({ checks: two });
    expect(t.calls).toEqual(["POST /repos/o/r/actions/runs/500/cancel", "POST /repos/o/r/actions/runs/500/rerun"]);
    expect(t.logs).toMatchObject([{ kind: "rerun-check", check: "test", id: 1, run_id: 500 }, { kind: "rerun-check", id: 2, run_id: 500 }]);
  }, 60_000);
  it("refuses a check with no workflow run, with no call (AC-2)", async () => {
    const t = await run({ checks: [{ id: 42, name: "test", status: "queued", conclusion: null }] });
    expect(t.calls).toEqual([]);
    expect(t.logs).toMatchObject([{ kind: "rerun-check-refused", check: "test", id: 42, reason: "no workflow run in details_url" }]);
  }, 60_000);
  it("reads 24 times with 24 sleeps of 5000 ms, then refuses without a re-run (AC-3, AC-6)", async () => {
    const t = await run({ readStatus: "in_progress" });
    expect(t.reads()).toBe(24);
    expect(t.sleeps).toEqual(Array(24).fill(5000));
    expect(t.calls).toEqual(["POST /repos/o/r/actions/runs/500/cancel"]);
    expect(t.logs).toMatchObject([{ kind: "rerun-check-refused", run_id: 500, reason: "cancel did not complete within 120 s" }]);
  }, 60_000);
  it("treats a 409 cancel as no error and re-runs (AC-4)", async () => {
    const t = await run({ cancel: 409 });
    expect(t.calls).toEqual(["POST /repos/o/r/actions/runs/500/cancel", "POST /repos/o/r/actions/runs/500/rerun"]);
    expect(t.logs).toMatchObject([{ kind: "rerun-check", run_id: 500 }]);
  }, 60_000);
  it("refuses a 422 re-run as not re-runnable (AC-4, AC-5)", async () => {
    const t = await run({ rerun: 422 });
    expect(t.logs).toMatchObject([{ kind: "rerun-check-refused", run_id: 500, reason: "not re-runnable" }]);
  }, 60_000);
  it("logs a 403 re-run as an error (AC-4, AC-5)", async () => {
    const t = await run({ rerun: 403 });
    expect(t.logs).toMatchObject([{ kind: "rerun-check-error", check: "test", id: 42, run_id: 500 }]);
    expect(String(t.logs[0].error)).toMatch(/Resource not accessible/);
  }, 60_000);
  it("logs a failing read as an error (AC-4)", async () => {
    const t = await run({ readError: 404 });
    expect(t.logs).toMatchObject([{ kind: "rerun-check-error", run_id: 500 }]);
    expect(t.calls).toEqual(["POST /repos/o/r/actions/runs/500/cancel"]);
  }, 60_000);
});
