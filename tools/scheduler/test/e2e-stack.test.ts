import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { listClaims } from "../src/state/claims.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { APPROVE, CHANGES, PLAN, expectSettled, recordWorlds, repoFiles, specOf } from "./helpers/e2e-chain.ts";

// Leaves this file's worlds for e2e-event-kinds.test.ts (spec 026 AC-2).
recordWorlds("e2e-stack");

/** Spec 486 AC-14: two approved chains, X (issue 7, PR 9) made the holder by spec 403's update, and Y (issue 8, PR 10) behind it. */
describe("end to end: a chain behind the merge hold is stacked (spec 486)", () => {
  const branchOf = (run: StageRun) => git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim();
  const approve = (file: string) => ({ ...APPROVE, criteria: [{ criterion: "AC-1", judged: "met", evidence: [`${file}:1`], carried: false }] });
  const eventsOf = (w: ChainWorld) => readdirSync(w.paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(w.paths.events, f), "utf8").trim().split("\n")).map((s) => JSON.parse(s) as { kind: string; issue?: number; payload: Record<string, unknown> });
  const PENDING = { status: "in_progress", conclusion: null };
  const OK = { status: "completed", conclusion: "success" };

  async function world(opts: { xReview2: unknown; fix?: boolean }) {
    let w!: ChainWorld;
    const gate = { y: true, x: true };
    let yHead = "";
    let x0 = "";
    let xReviews = 0;
    const plan = (run: StageRun) => ({ ...PLAN, tasks: [{ id: "T1", description: "d", files: branchOf(run) === "issue-7" ? ["a.txt", "backend/x.rs"] : ["other.txt"] }] });
    const implement = (run: StageRun) => {
      const x = branchOf(run) === "issue-7";
      const sha = w.push(run, x ? { "a.txt": "pr 9\n" } : { "other.txt": "second PR\n" });
      w.openPr(run, x ? 9 : 10, sha, x ? "Closes #7" : "Closes #8");
      if (x) x0 = sha; else yHead = sha;
      return { pr_number: x ? 9 : 10, head_sha: sha, tasks_done: ["T1"] };
    };
    const review = (run: StageRun) => {
      if (branchOf(run) === "issue-8") return approve("other.txt");
      xReviews++;
      if (xReviews === 1) { w.moveMain({ "backend/types.rs": "new interface\n" }); return approve("a.txt"); }
      return typeof opts.xReview2 === "function" ? (opts.xReview2 as (r: StageRun) => unknown)(run) : opts.xReview2;
    };
    const many = <T>(f: T) => Array.from({ length: 12 }, () => f);
    w = await chainWorld({
      files: repoFiles({ spec: specOf(["other.txt", "backend/x.rs"]) }), second: { body: "Spec: specs/010-thing/spec.md" }, slots: 2,
      results: { plan: many(plan), implement: many(implement), review: many(review), fix: many((run: StageRun) => ({ head_sha: w.push(run, { "a.txt": "fixed\n" }, "fix"), addressed: [0] })) },
    });
    const xNow = () => git(w.pair.origin, "rev-parse", "issue-7").trim();
    w.setChecks((sha) => (gate.y && sha === yHead) || (gate.x && sha === xNow() && sha !== x0) ? PENDING : OK);
    const yClaim = async () => (await listClaims(w.paths)).find((c) => c.issue === 8);
    /** One tick; the gates open as the story reaches them. */
    const tick = async () => {
      await w.tick();
      if (gate.y && x0 && xNow() !== x0) gate.y = false;
      if (gate.x && (await yClaim())?.state.stack) gate.x = false;
    };
    return { w, tick, yClaim, x0: () => x0, yHead: () => yHead };
  }
  const merged = (w: ChainWorld) => w.prs.get(9)?.merged && w.prs.get(10)?.merged;

  it("a train of two: Y is stacked on X's head, and merges when main holds that head's tree with no update from main", async () => {
    const { w, tick, yHead } = await world({ xReview2: approve("a.txt") });
    for (let n = 0; n < 80 && !merged(w); n++) await tick();
    expect(merged(w), JSON.stringify({ logs: w.logs.filter((l) => /merge/.test(String(l.kind))), claims: await listClaims(w.paths) }, null, 2)).toBe(true);
    const events = eventsOf(w);
    const stack = events.filter((e) => e.kind === "merge.stack" && e.issue === 8);
    expect(stack).toHaveLength(1);
    expect(stack[0].payload).toMatchObject({ pr: 10, before: yHead(), base_pr: 9, ended_by: "merged" });
    expect(events.filter((e) => e.kind === "merge.main_update").map((e) => e.issue)).toEqual([7]);
    expect(events.filter((e) => e.kind === "merge.hold" && e.issue === 8).map((e) => e.payload.ended_by)).toEqual(["merged"]);
    const head = stack[0].payload.head as string;
    expect(git(w.pair.origin, "rev-parse", "main^{tree}").trim()).toBe(git(w.pair.origin, "rev-parse", `${head}^{tree}`).trim());
    expect(git(w.pair.origin, "rev-list", "--parents", "-n", "1", head).trim().split(" ")[1]).toBe(yHead());
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", issue: 8, result: "stacked" }));
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-stack", issue: 8, result: "merged", landed: "same" }));
    await expectSettled(w);
  }, 180_000);

  it("a holder that fails: Y returns to its approved head with its approvals, is not stacked again, and merges by spec 439's route", async () => {
    const { w, tick, yHead } = await world({ xReview2: (() => { let n = 0; return () => (++n === 1 ? { ...CHANGES, criteria: [{ criterion: "AC-1", judged: "not_met", evidence: ["a.txt:1"], carried: false }] } : approve("a.txt")); })() });
    for (let n = 0; n < 120 && !merged(w); n++) await tick();
    expect(merged(w), JSON.stringify({ logs: w.logs.filter((l) => /merge/.test(String(l.kind))), claims: await listClaims(w.paths) }, null, 2)).toBe(true);
    const events = eventsOf(w);
    const stack = events.filter((e) => e.kind === "merge.stack" && e.issue === 8);
    expect(stack.map((e) => e.payload.ended_by)).toEqual(["ahead"]);
    expect(stack[0].payload.before).toBe(yHead());
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-stack", issue: 8, result: "undone", reason: "ahead" }));
    expect(w.logs.filter((l) => l.kind === "merge-stack" && l.issue === 8 && l.result === "stacked")).toHaveLength(1);
    await expectSettled(w);
  }, 180_000);

  it("a main moved by hand: Y sends no merge request for its stacked head, is undone with reason test and merges by spec 403's update", async () => {
    const { w, tick, yHead } = await world({ xReview2: approve("a.txt") });
    const real = w.deps.fetchOrigin;
    let armed = true;
    w.deps.fetchOrigin = async () => {
      if (armed && w.prs.get(9)?.merged) { armed = false; w.moveMain({ "hand.txt": "by hand\n" }); }
      await real();
    };
    for (let n = 0; n < 120 && !merged(w); n++) await tick();
    expect(merged(w), JSON.stringify({ logs: w.logs.filter((l) => /merge/.test(String(l.kind))), claims: await listClaims(w.paths) }, null, 2)).toBe(true);
    expect(armed).toBe(false);
    const events = eventsOf(w);
    const stack = events.filter((e) => e.kind === "merge.stack" && e.issue === 8);
    expect(stack.map((e) => e.payload.ended_by)).toEqual(["test"]);
    expect(stack[0].payload.before).toBe(yHead());
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", issue: 8, result: "stack-broken", failed: "a" }));
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "merge-freshness", issue: 8, result: "updated" }));
    expect(w.mergeRequests.filter((n) => n === 10)).toHaveLength(1);
    expect(w.mergeRequests.at(-1)).toBe(10);
    await expectSettled(w);
  }, 180_000);
});
