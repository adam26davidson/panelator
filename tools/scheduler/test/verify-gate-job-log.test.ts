import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { HISTORY_ENTRY_MAX, transition } from "../src/chain/machine.ts";
import type { ChainEvent, ChainState } from "../src/chain/types.ts";
import type { Claim } from "../src/state/claims.ts";
import { cleanJobLog } from "../src/github/job-log.ts";
import type { Route } from "./helpers/mock-github.ts";
import { ghRoutes, setup } from "./helpers/driver-harness.ts";
import { git } from "./helpers/repo-pair.ts";

// Specs 244 AC-13, 584: observe the event while still running the real machine.
vi.mock("../src/chain/machine.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chain/machine.ts")>();
  return { ...actual, transition: vi.fn(actual.transition) };
});
const lastEvent = () => vi.mocked(transition).mock.lastCall![1] as Extract<ChainEvent, { type: "checks" }>;

const url = (run: number, job: number) => `https://github.com/o/r/actions/runs/${run}/job/${job}`;
const run = (id: number, name: string, conclusion: string, details = url(500, id)) => ({ id, name, status: "completed", conclusion, details_url: details });
const culpritChecks = () => [
  run(2, "node-rest", "failure"),
  run(3, "backend", "cancelled"),
  run(4, "sdk-rust", "success"),
  run(9, "other-run-job", "failure", url(777, 9)),
  run(1, "test", "failure", url(500, 1)),
];
const HEAD = "A required check failed:\ntest";
const LEAD = "job node-rest failed";

async function verifyWith(checks: unknown[], options: { track?: ChainState["track"]; log?: string; rejectLog?: boolean; exempt?: boolean } = {}) {
  const track = options.track ?? "issue";
  const logRoutes: Route[] = [
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/(\d+)\/logs$/, reply: (m) => options.rejectLog ? { status: 404, body: { message: "no log" } } : { body: options.log ?? `LOG OF JOB ${m[1]}\n` } },
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/(\d+)$/, reply: (m) => ({ body: { steps: [{ name: `step of ${m[1]}`, conclusion: "failure" }] } }) },
  ];
  const w = await setup(() => ({}), (sha) => [
    ...ghRoutes(sha, { checks, headRef: `${track}-7`, issueLabels: options.exempt ? ["stops-pipeline"] : [] }), ...logRoutes,
  ], (_pair, wt) => {
    if (track !== "issue") {
      git(wt, "checkout", "-q", "-b", `${track}-7`);
      git(wt, "push", "-q", "-u", "origin", `${track}-7`);
    }
  });
  const claim: Claim = { ...w.claim, state: { ...w.claim.state, track, stage: "verify", pr: { number: 9, head_sha: w.sha } } };
  const result = await step(w.deps, claim);
  return { event: lastEvent(), history: result.claim.state.history, sha: w.sha };
}

const failureEntry = (history: string[]) => {
  const entries = history.filter((entry) => entry.startsWith(`${HEAD}\n`));
  expect(entries).toHaveLength(1);
  return entries[0];
};

describe("verify's failed checks event with a gate job (spec 244 AC-13, spec 584)", () => {
  it("reads the log and failed step from the first failed job of the gate's workflow run", async () => {
    const { event: e } = await verifyWith(culpritChecks());
    expect(e.type).toBe("checks");
    expect(e.lead).toBe(LEAD);
    expect(e.log).toBe(`test\n${LEAD}\nLOG OF JOB 2`);
    expect(e.step).toBe("step of 2");
    expect(e.failed).toEqual(["test"]);
    expect(e.failedId).toBe(1);
  });

  it.each(["issue", "spec", "design"] as const)("keeps attribution and pre-marker text on the %s track with main comparison", async (track) => {
    const log = "pre-marker context\nFAIL example.test.ts\nAssertionError: expected 1\nlast line";
    const { event: e, history, sha } = await verifyWith(culpritChecks(), { track, log });
    expect(e).toMatchObject({ status: "failed", lead: LEAD, log: `test\n${LEAD}\n${log}`, failed: ["test"], failedId: 1, step: "step of 2", passed: ["sdk-rust"], sensitive: false, main: { sha, failed: ["test"], pending: [], stale: [] } });
    expect(failureEntry(history)).toBe(`${HEAD}\n${LEAD}\n${log}`);
  });

  it("also keeps the lead when main comparison is exempt", async () => {
    const log = "context\nFAIL example.test.ts";
    const { event: e, history } = await verifyWith(culpritChecks(), { log, exempt: true });
    expect(e.lead).toBe(LEAD);
    expect(e.log).toBe(`test\n${LEAD}\n${log}`);
    expect(e).not.toHaveProperty("main");
    expect(failureEntry(history)).toBe(`${HEAD}\n${LEAD}\n${log}`);
  });

  it.each([true, false])("keeps attribution and the tail of an over-cap excerpt (marker: %s)", async (marker) => {
    // All 200 retained lines exceed the cap, independently of any discarded prefix.
    const lines = Array.from({ length: 200 }, (_, i) => `${i === 20 && marker ? "FAIL example.test.ts" : `console ${i}`} ${"x".repeat(60)}`);
    const retained = lines.join("\n");
    expect(retained.length).toBeGreaterThan(HISTORY_ENTRY_MAX);
    const raw = `discarded prefix\n${retained}\n`;
    expect(cleanJobLog(raw, 200)).toBe(retained);
    const { event: e, history } = await verifyWith(culpritChecks(), { log: raw });
    expect(e.lead).toBe(LEAD);
    expect(e.log).toBe(`test\n${LEAD}\n${retained}`);
    const entry = failureEntry(history);
    expect(entry.startsWith(`${HEAD}\n${LEAD}\n[… `)).toBe(true);
    const omission = /\n\[… (\d+) characters of the excerpt omitted\]\n/.exec(entry)!;
    expect(omission).not.toBeNull();
    const kept = entry.slice(omission.index + omission[0].length);
    expect(kept.length).toBeGreaterThan(0);
    expect(retained.endsWith(kept)).toBe(true);
    expect(entry.endsWith(lines.at(-1)!)).toBe(true);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
  });

  it("keeps the culprit lead when reading its log rejects", async () => {
    const { event: e, history } = await verifyWith(culpritChecks(), { rejectLog: true });
    expect(e.lead).toBe(LEAD);
    expect(e.log).toBe(`test\n${LEAD}\n(no log for node-rest)`);
    expect(e.step).toBe("step of 2");
    expect(failureEntry(history)).toBe(`${HEAD}\n${LEAD}\n(no log for node-rest)`);
  });

  it("is as before when no other job of the run failed", async () => {
    const { event: e } = await verifyWith([run(1, "test", "failure", url(500, 1)), run(4, "sdk-rust", "success"), run(9, "elsewhere", "failure", url(777, 9))]);
    expect(e).not.toHaveProperty("lead");
    expect(e.log).toBe("test\nLOG OF JOB 1");
    expect(e.step).toBe("step of 1");
    expect(e.failed).toEqual(["test"]);
    expect(e.failedId).toBe(1);
    expect(e.passed).toEqual(["sdk-rust"]);
    expect(e.sensitive).toBe(false);
  });

  it.each([true, false])("preserves no-culprit history rules (marker: %s)", async (marker) => {
    const log = marker ? "context\nFAIL example.test.ts\nlast line" : Array.from({ length: 200 }, (_, i) => `plain ${i} ${"x".repeat(60)}`).join("\n");
    const { event: e, history } = await verifyWith([run(1, "test", "failure")], { log });
    expect(e).not.toHaveProperty("lead");
    expect(e.log).toBe(`test\n${log}`);
    const entry = failureEntry(history);
    if (log.includes("FAIL")) expect(entry).toBe(`${HEAD}\nFAIL example.test.ts\nlast line`);
    else {
      expect(entry.startsWith(`${HEAD}\n[… `)).toBe(true);
      expect(entry.endsWith(log.slice(-100))).toBe(true);
      expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    }
  });
});
