import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { fileDesignChildren } from "../src/children/scan.ts";
import { liftFilerBlocks } from "../src/filer/blocked.ts";
import { openIndex } from "../src/events/index.ts";
import { listBlocked } from "../src/state/blocked.ts";
import { listClaims } from "../src/state/claims.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { APPROVE, PLAN, PARENT, agents, expectSettled, inputsOf, recordWorlds, repoFiles, rev, specOf } from "./helpers/e2e-chain.ts";

recordWorlds("e2e-plan-wait");

const WAIT = { verdict: "waiting", waits_for: [5], reason: "#5 supplies the prerequisite type", findings: [] };
const predecessor = { number: 5, title: "Prerequisite type", body: "Spec: specs/005-type/spec.md" };
const blockedFile = (w: ChainWorld) => join(w.paths.blocked, "7.json");
const waitComments = (w: ChainWorld) => w.comments.filter((c) => c.body.startsWith("This issue waits for other issues:"));
const issue7Labels = (w: ChainWorld) => w.labelLog.filter((s) => !s.startsWith("#"));
const events = (w: ChainWorld, kind: string) => {
  const db = openIndex(w.paths);
  try { return (db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = ? ORDER BY rowid").all(kind) as { payload: string }[]).map((r) => JSON.parse(r.payload)); }
  finally { db.close(); }
};
const healthy = (w: ChainWorld) => {
  expect(w.gh.unmatched).toEqual([]);
  expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
};

// Spec 391 AC-7: real loop, driver, machine, storage, GitHub client and origin. Only the stage adapter is scripted.
describe("recorded worlds: a plan waits for prerequisite issues (spec 391)", () => {
  for (const child of [false, true]) {
    it(`releases its slot, waits without labels and replans on landed work${child ? "; a file child survives both unblock scans" : ""}`, async () => {
      let w!: ChainWorld;
      let landed = "";
      let resumedHead = "";
      let waiting = true;
      const a = agents(() => w);
      const plan = (run: StageRun) => {
        if (run.issue === 8) return PLAN;
        if (waiting) return WAIT;
        resumedHead = rev(run);
        expect(resumedHead).toBe(landed);
        expect(readFileSync(join(run.worktree, "predecessor.txt"), "utf8")).toBe("the prerequisite type\n");
        return PLAN;
      };
      const implement = (run: StageRun) => {
        if (run.issue === 7) expect(resumedHead).toBe(landed);
        return a.implement(run.issue === 7 ? 9 : 10, { "a.txt": `issue ${run.issue}\n` })(run);
      };
      w = await chainWorld({
        files: repoFiles(), predecessors: [predecessor], slots: 1,
        issueBody: `Spec: specs/010-thing/spec.md${child ? `\n\n<!-- panelator-child:${PARENT}:thing -->` : ""}`,
        second: { body: "Spec: specs/010-thing/spec.md" },
        results: { plan: [plan, plan, plan], implement: [implement, implement], review: [APPROVE, APPROVE] },
      });
      await w.tick();
      expect(waitComments(w)).toHaveLength(1);
      const record = JSON.parse(readFileSync(blockedFile(w), "utf8"));
      expect(record).toMatchObject({ issue: 7, condition: { kind: "issues", issues: [5] }, state: { stage: "blocked", waits: 1, plan: null } });
      expect(record).not.toHaveProperty("pr");
      expect(w.prs.get(9)).toBeUndefined();
      expect((await listClaims(w.paths)).some((c) => c.issue === 7)).toBe(false);
      expect(w.scheduler.active).toBe(0);
      expect(w.labels.has("blocked")).toBe(false);
      const labelsBefore = issue7Labels(w);
      const commentsBefore = [...w.comments];
      const recordBefore = readFileSync(blockedFile(w), "utf8");
      await w.tick();
      // A one-slot world can claim #8 on the same tick or the next, although #7 is still waiting.
      expect(w.adapter.runs.some((r) => r.input.issue.number === 8)).toBe(true);
      expect(inputsOf(w, "plan").filter((i) => i.issue.number === 7)).toHaveLength(1);
      expect(readFileSync(blockedFile(w), "utf8")).toBe(recordBefore);
      expect(issue7Labels(w)).toEqual(labelsBefore);
      expect(w.comments).toEqual(commentsBefore);
      expect(waitComments(w)).toHaveLength(1);
      if (child) {
        // The design lists the merged spec as a file child, not a planned child with a filing block.
        const scan = await fileDesignChildren({ gh: w.deps.gh, paths: w.paths, botLogin: w.deps.botLogin, now: w.deps.now, log: w.deps.log,
          designs: new Map([[PARENT, w.onMain(PARENT)!]]) });
        expect(scan).toEqual({ filed: [], unblocked: [], errors: [] });
        const lifted = await liftFilerBlocks({ gh: w.deps.gh, botLogin: w.deps.botLogin, log: w.deps.log, issues: await w.deps.gh.listIssues({ state: "all", labelEvents: false }) });
        expect(lifted).toEqual({ unblocked: [], errors: [] });
        expect(issue7Labels(w)).toEqual(labelsBefore);
        expect(w.comments).toEqual(commentsBefore);
        expect(readFileSync(blockedFile(w), "utf8")).toBe(recordBefore);
      }
      landed = w.moveMain({ "predecessor.txt": "the prerequisite type\n" });
      waiting = false;
      w.closePredecessor(5);
      await w.tick();
      expect(resumedHead).toBe(landed);
      expect(inputsOf(w, "plan").filter((i) => i.issue.number === 7)).toHaveLength(2);
      expect(w.adapter.runs.some((r) => r.stage === "implement" && r.input.issue.number === 7)).toBe(true);
      expect(w.onMain("a.txt")).toBe("issue 7\n");
      expect(existsSync(blockedFile(w))).toBe(false);
      expect(waitComments(w)).toHaveLength(1);
      expect(events(w, "block.started")).toHaveLength(1);
      expect(events(w, "block.ended")).toHaveLength(1);
      await expectSettled(w);
      healthy(w);
    }, 120_000);
  }

  it("ends an abandoned wait and hands the resumed plan's spec gap to spec in answer mode", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const gap = { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["#5 was abandoned; where should the missing type come from?"] };
    w = await chainWorld({ files: repoFiles(), predecessors: [predecessor], results: {
      plan: [WAIT, gap, PLAN],
      spec: [a.spec(12, { "specs/010-thing/spec.md": specOf().replace("Do a thing.", "Do a thing, supplying the type locally.") })],
      implement: [a.implement(9)], review: [APPROVE, APPROVE],
    } });
    await w.tick();
    expect(waitComments(w)).toHaveLength(1);
    w.closePredecessor(5, true);
    await w.tick();
    expect(events(w, "block.ended")).toMatchObject([{ by: "abandoned" }]);
    const plans = inputsOf(w, "plan");
    expect(plans).toHaveLength(3);
    expect(plans[1]!.history).toContain("abandoned");
    expect(plans[1]!.history).toContain("#5");
    expect(inputsOf(w, "spec")).toMatchObject([{ mode: "answer", spec_problem: expect.stringContaining("#5 was abandoned") }]);
    expect(waitComments(w)).toHaveLength(1);
    expect(await listBlocked(w.paths)).toEqual([]);
    await expectSettled(w);
    healthy(w);
  }, 120_000);

  it("rejects an already abandoned-only request, then retries once with the exact reason in history", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles(), predecessors: [{ ...predecessor, state: "closed", labels: ["abandoned"] }], results: {
      plan: [WAIT, PLAN], implement: [a.implement(9)], review: [APPROVE],
    } });
    await w.tick();
    const plans = inputsOf(w, "plan");
    expect(plans).toHaveLength(2);
    expect(plans[1]!.history).toContain("plan attempt 1 failed: waiting: #5 was closed as abandoned and will not be done. Plan on main as it is; wait only for an open issue that carries the missing work, and return spec_gap when none does.");
    expect(waitComments(w)).toEqual([]);
    expect(events(w, "block.started")).toEqual([]);
    expect(await listBlocked(w.paths)).toEqual([]);
    expect(inputsOf(w, "spec")).toEqual([]);
    await expectSettled(w);
    healthy(w);
  }, 120_000);
});
