import { describe, expect, it } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import type { CommitPullRequest } from "../src/github/types.ts";
import type { Claim } from "../src/state/claims.ts";
import { BATCH_DEADLINE_MS, BATCH_IDLE_AFTER_MS, classifyUpdate, RestartPolicy, servingStep, writingStep, type Urgency } from "../src/service/restart.ts";

const HOUR = 3600_000;
const T0 = Date.parse("2026-10-12T12:00:00Z");
const idle = { active: false, writers: false };
const busy = { active: true, writers: true };
const serving = { active: true, writers: false };

function policy() {
  let now = T0;
  const log: Record<string, unknown>[] = [];
  let restricted = 0;
  const p = new RestartPolicy({ now: () => new Date(now), write: (r) => log.push(r), onRestrict: () => restricted++ });
  return { p, log, at: (ms: number) => { now = T0 + ms; }, restricted: () => restricted };
}
const urgent: Urgency = { urgency: "stops-pipeline", prs: [3], issues: [4], causes: [] };

describe("RestartPolicy (spec 345 AC-2 to AC-6, AC-9)", () => {
  it("fixes the batch's four and six hours at the first observation", () => {
    expect([BATCH_IDLE_AFTER_MS, BATCH_DEADLINE_MS]).toEqual([4 * HOUR, 6 * HOUR]);
    const t = policy();
    t.p.observe("a");
    t.at(3 * HOUR);
    t.p.observe("b");
    expect(t.p.snapshot()).toMatchObject({ phase: "batching", sha: "b", first_observed_at: "2026-10-12T12:00:00.000Z", earliest_at: "2026-10-12T16:00:00.000Z", deadline_at: "2026-10-12T18:00:00.000Z" });
    expect(t.log.map((r) => r.event)).toEqual(["queued", "extended"]);
    expect(t.restricted()).toBe(0);
  });

  it("restarts an idle process at four hours and not before", () => {
    const t = policy();
    t.p.observe("a");
    t.at(4 * HOUR - 1);
    t.p.advance(idle);
    expect(t.p.phase).toBe("batching");
    expect(t.p.admitsNew).toBe(true);
    t.at(4 * HOUR);
    t.p.advance(busy);
    expect(t.p.phase).toBe("batching");
    t.p.advance(idle);
    expect(t.p.phase).toBe("draining");
    expect(t.p.snapshot()?.reason).toBe("idle");
    expect(t.restricted()).toBe(1);
  });

  it("serving-drains at six hours, even after a clock jump, then fully drains once no writer is left, once", () => {
    const t = policy();
    t.p.observe("a");
    t.at(6 * HOUR - 1);
    t.p.advance(busy);
    expect(t.p.phase).toBe("batching");
    t.at(30 * HOUR);
    t.p.advance(busy);
    t.p.advance(busy);
    expect(t.p.phase).toBe("serving-drain");
    expect(t.p.admitsNew).toBe(false);
    t.p.advance(serving);
    expect(t.p.phase).toBe("draining");
    expect(t.log.filter((r) => r.event === "phase").map((r) => [r.phase, r.reason])).toEqual([["serving-drain", "deadline"], ["draining", "deadline"]]);
    expect(t.restricted()).toBe(1);
  });

  it("enters the full drain at once when the deadline finds no writer", () => {
    const t = policy();
    t.p.observe("a");
    t.at(6 * HOUR);
    t.p.advance(serving);
    expect(t.p.phase).toBe("draining");
  });

  it.each(["clean", "batching", "serving-drain", "draining"] as const)("an urgent update from %s ends in the full drain", (from) => {
    const t = policy();
    if (from !== "clean") t.p.observe("a");
    if (from === "serving-drain") { t.at(6 * HOUR); t.p.advance(busy); }
    if (from === "draining") t.p.promote(urgent);
    t.p.observe("b");
    t.p.promote(urgent);
    expect(t.p.phase).toBe("draining");
    expect(t.p.snapshot()).toMatchObject({ prs: [3], issues: [4] });
    expect(t.restricted()).toBe(1);
    // Nothing moves a drain back.
    t.p.observe("c");
    t.p.advance(busy);
    expect(t.p.phase).toBe("draining");
  });

  it("an ordinary verdict promotes nothing, an unknown one drains", () => {
    const t = policy();
    t.p.observe("a");
    t.p.promote({ urgency: "ordinary", prs: [], issues: [], causes: [] });
    expect(t.p.phase).toBe("batching");
    t.p.promote({ urgency: "unknown", prs: [], issues: [], causes: ["why"] });
    expect(t.log.at(-1)).toMatchObject({ event: "promoted", phase: "draining", reason: "unknown", causes: ["why"] });
  });

  const claim = (stage: string, over: Record<string, unknown> = {}, rest: Partial<Claim> = {}): Claim => ({
    issue: 7, worktree: "/w", started_at: "", last_activity_at: "", run_id: null, ...rest,
    state: { ...initialChainState(7), stage: stage as never, ...over },
  });
  it.each([
    ["verify", {}, true, false], ["merge", {}, true, false], ["review", {}, true, false],
    ["review", { rescueRun: true }, true, false], ["review", { conversation: {} }, false, true],
    ["claimed", {}, false, false], ["spec", {}, false, true], ["design", {}, false, true], ["plan", {}, false, true],
    ["implement", {}, false, true], ["fix", { rescueRun: true }, false, true], ["question-check", {}, false, true], ["no-change-check", {}, false, true],
    ["waiting", { resumeStage: "review" }, true, false], ["waiting", { resumeStage: "fix" }, false, false],
    ["done", {}, true, false],
  ] as const)("%s %o: serving %s, writing %s", (stage, over, servingIt, writing) => {
    expect(servingStep(claim(stage, over))).toBe(servingIt);
    expect(writingStep(claim(stage, over))).toBe(writing);
  });
  it("takes a pending event or pending actions as bookkeeping", () => {
    const answered = claim("plan", {}, { pendingEvent: { type: "answered", answer: "a", questionId: 1 } });
    const ending = claim("done", {}, { pendingActions: [{ type: "ensure_closed" }] });
    for (const c of [answered, ending]) expect([servingStep(c), writingStep(c)]).toEqual([true, false]);
  });
});

describe("classifyUpdate (spec 345 AC-6)", () => {
  const pr = (number: number, over: Partial<CommitPullRequest> = {}): CommitPullRequest => ({ number, merged: true, head_ref: `issue-${number + 100}`, body: "", labels: [], ...over });
  const SRC = ["tools/scheduler/src/a.ts"];
  const DOC = ["docs/a.md"];
  const commit = (sha: string, changedPaths = SRC) => ({ sha, changedPaths });
  function gh(pulls: Record<string, CommitPullRequest[] | Error>, labels: Record<number, string[] | Error> = {}) {
    const asked: string[] = [];
    return {
      asked,
      deps: {
        label: "stops-pipeline",
        gh: {
          commitPullRequests: async (sha: string) => { asked.push(sha); const r = pulls[sha] ?? []; if (r instanceof Error) throw r; return r; },
          issueLabels: async (n: number) => { asked.push(`#${n}`); const r = labels[n] ?? []; if (r instanceof Error) throw r; return r; },
        },
      },
    };
  }

  it("is ordinary when every PR and issue is read and none is labelled", async () => {
    const t = gh({ a: [pr(1), pr(2, { merged: false, labels: ["stops-pipeline"] })] });
    expect(await classifyUpdate([commit("a")], t.deps)).toEqual({ urgency: "ordinary", prs: [1], issues: [101], causes: [] });
  });

  it("finds an urgent issue of an earlier commit, resolved by branch or body, and reads each PR and issue once", async () => {
    const same = pr(2, { head_ref: "fix-x", body: "Closes #55" });
    const t = gh({ a: [pr(1)], b: [same], c: [same], d: [pr(3, { head_ref: "y", body: "Refs #55" })] }, { 55: ["stops-pipeline"] });
    const u = await classifyUpdate(["a", "b", "c", "d"].map((s) => commit(s)), t.deps);
    expect(u.urgency).toBe("stops-pipeline");
    expect(u.issues.sort()).toEqual([101, 55].sort());
    expect(t.asked.filter((x) => x === "#55")).toHaveLength(1);
  });

  it("takes the label directly on a merged PR, and on an irrelevant commit of the range", async () => {
    const t = gh({ a: [pr(1)], b: [pr(2, { head_ref: "x", labels: ["stops-pipeline"] })] });
    expect((await classifyUpdate([commit("a"), commit("b", DOC)], t.deps)).urgency).toBe("stops-pipeline");
  });

  it.each([
    ["no range", undefined, {}, {}],
    ["a direct commit", [commit("a")], {}, {}],
    ["a PR naming no issue", [commit("a")], { a: [pr(1, { head_ref: "x" })] }, {}],
    ["a failed association read", [commit("a")], { a: new Error("boom") }, {}],
    ["a missing issue", [commit("a")], { a: [pr(1)] }, { 101: new Error("Not Found") }],
  ] as const)("is unknown for %s", async (_name, commits, pulls, labels) => {
    const u = await classifyUpdate(commits as never, gh(pulls as never, labels as never).deps);
    expect(u.urgency).toBe("unknown");
    expect(u.causes).not.toEqual([]);
  });

  it("does not hold an irrelevant commit without a PR or issue against the range", async () => {
    const t = gh({ a: [pr(1)], c: [pr(3, { head_ref: "x" })] });
    expect((await classifyUpdate([commit("a"), commit("b", DOC), commit("c", DOC)], t.deps)).urgency).toBe("ordinary");
  });
});
