import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { transition } from "../src/chain/machine.ts";
import type { Claim } from "../src/state/claims.ts";
import type { Route } from "./helpers/mock-github.ts";
import { ghRoutes, setup } from "./helpers/driver-harness.ts";

// Spec 244 AC-13: with a gate job as the required check, verify reads the log of the failed job of the same workflow run.
vi.mock("../src/chain/machine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/machine.ts")>();
  return { ...actual, transition: vi.fn(actual.transition) };
});
const lastEvent = () => vi.mocked(transition).mock.lastCall![1] as { type: string; log: string; step: string | null; failed: string[]; failedId: number; lead?: string };

const url = (run: number, job: number) => `https://github.com/o/r/actions/runs/${run}/job/${job}`;
const run = (id: number, name: string, conclusion: string, details = url(500, id)) => ({ id, name, status: "completed", conclusion, details_url: details });

async function verifyWith(checks: unknown[]) {
  const logRoutes: Route[] = [
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/(\d+)\/logs$/, reply: (m) => ({ body: `LOG OF JOB ${m[1]}\n` }) },
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/(\d+)$/, reply: (m) => ({ body: { steps: [{ name: `step of ${m[1]}`, conclusion: "failure" }] } }) },
  ];
  const w = await setup(() => ({}), (sha) => [...ghRoutes(sha, { checks }), ...logRoutes]);
  const claim: Claim = { ...w.claim, state: { ...w.claim.state, stage: "verify", pr: { number: 9, head_sha: w.sha } } };
  await step(w.deps, claim);
  return lastEvent();
}

describe("verify's failed checks event with a gate job (spec 244 AC-13)", () => {
  it("reads the log and failed step from the first failed job of the gate's workflow run", async () => {
    const e = await verifyWith([
      run(2, "node-rest", "failure"),
      run(3, "backend", "cancelled"),
      run(4, "sdk-rust", "success"),
      run(9, "other-run-job", "failure", url(777, 9)),
      run(1, "test", "failure", url(500, 1)),
    ]);
    expect(e.type).toBe("checks");
    expect(e.lead).toBe("job node-rest failed");
    expect(e.log).toBe("test\njob node-rest failed\nLOG OF JOB 2");
    expect(e.step).toBe("step of 2");
    expect(e.failed).toEqual(["test"]);
    expect(e.failedId).toBe(1);
  });

  it("is as before when no other job of the run failed", async () => {
    const e = await verifyWith([run(1, "test", "failure", url(500, 1)), run(4, "sdk-rust", "success"), run(9, "elsewhere", "failure", url(777, 9))]);
    expect(e.log).toBe("test\nLOG OF JOB 1");
    expect(e.step).toBe("step of 1");
    expect(e.failedId).toBe(1);
  });
});
