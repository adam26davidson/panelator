import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { CHARTER_REVERT_LINE } from "../src/chain/driver.ts";
import { initialChainState, ledgerOf, MAX_REPLANS, MAX_RESCUES, MAX_SPEC_RESCUES, MAX_SPEC_REVISIONS } from "../src/chain/machine.ts";
import { writeLedger } from "../src/state/ledger.ts";
import { listClaims } from "../src/state/claims.ts";
import { listPaused } from "../src/state/paused.ts";
import type { Question } from "../src/types.ts";
import { readAgentState } from '../src/standing/state.ts';
import { chainWorld, HOST_REFUSED, RATE_LIMITED, type ChainWorld } from "./helpers/e2e-routes.ts";
import { checkedPaths } from "../src/runner/host-space.ts";
import { git } from "./helpers/repo-pair.ts";
import { fileDesignChildren } from "../src/children/scan.ts";
import { loadDesignTree } from "../src/gates/design-tree.ts";
import { BOT, PARENT, CHARTER, specOf, repoFiles, FAIL, PLAN, APPROVE, CHANGES, ask, SEND, agents, expectSettled, inputsOf, runsOf, pausedRecord, rev, asksAfterPushing, kinds, serviceRecords, recordWorlds, connectTelegram, ESCALATE } from "./helpers/e2e-chain.ts";
import { FAKE_RIG_TEXT } from "./helpers/rig.ts";
import { RIG_RESUME_LEAD } from "../src/stages/rig-evidence.ts";
const escapeRe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Leaves this file's worlds for e2e-event-kinds.test.ts (spec 026 AC-2).
recordWorlds("e2e-3");

describe("end to end: escalation outcomes (spec 006 AC-28)", () => {
  describe("an incomplete request is sent back for completion (spec 067 AC-5)", () => {
    const request = { type: "credential" as const, name: "FLASH_TOKEN", provider: "vendor", access: ["flash:write"], setup: ["1. Open the vendor console", "2. Create a token"] };
    const noSetup = { ...request, setup: [] as string[] };
    const withRequest = (r: Question["request"]): Question => ({ ...ask("capability", "The flashing tool needs a token this worktree lacks. Can you create one?"), request: r });
    const reason = "a credential request must give setup";
    const logOf = (w: ChainWorld) => readFileSync(w.paths.questionsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { event: string; verdict?: string; reasoning?: string; issue: number }).filter((e) => e.issue === 7);

    it("the code finds the missing field: the stage runs again holding its work, and the completed request is sent", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const held = { head: "" };
      const starts: string[] = [];
      w = await chainWorld({
        files: repoFiles(),
        results: {
          plan: [PLAN],
          implement: [
            asksAfterPushing(() => w, withRequest(noSetup), held),
            (run: StageRun) => { starts.push(rev(run)); return { escalation: withRequest(request) }; },
            a.implement(9),
          ],
          review: [APPROVE], "question-check": [SEND],
        },
      });
      await w.tick();
      expect(pausedRecord(w)).toMatchObject({ phase: "paused", asking_stage: "implement", question: withRequest(request) });
      expect(ledgerOf(pausedRecord(w).state)).toMatchObject({ incompleteRequests: 1, decideReturns: 0 });
      w.reply("Created it.");
      await w.tick();
      await expectSettled(w);

      expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "question-check", "implement", "review"]);
      expect(inputsOf(w, "implement")[1].history).toContain(`incomplete request: ${reason}`);
      expect(inputsOf(w, "implement")[1].held_work).toContain(held.head);
      expect(inputsOf(w, "implement")[1].decide_input).toBeUndefined();
      expect(starts).toEqual([held.head]);
      expect(kinds(w, "stale-branch-dropped")).toEqual([]);
      expect(logOf(w).map((e) => e.event)).toEqual(["asked", "checked", "sent", "answered"]);
      expect(w.mergeRequests).toEqual([9]);
    }, 120_000);

    it("the check finds the missing request: it returns incomplete and the stage asks again with one", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const held = { head: "" };
      w = await chainWorld({
        files: repoFiles(),
        results: {
          plan: [PLAN],
          implement: [asksAfterPushing(() => w, ask("capability", "The flashing tool needs a token. Can you create one?"), held), { escalation: withRequest(request) }, a.implement(9)],
          review: [APPROVE],
          "question-check": [{ verdict: "incomplete", reasoning: "a credential request must give name, provider, access, setup", findings: [] }, SEND],
        },
      });
      await w.tick();
      w.reply("Created it.");
      await w.tick();
      await expectSettled(w);

      expect(w.adapter.ran).toEqual(["plan", "implement", "question-check", "implement", "question-check", "implement", "review"]);
      expect(inputsOf(w, "implement")[1].history).toContain("incomplete request: a credential request must give name, provider, access, setup");
      expect(inputsOf(w, "implement")[1].decide_input).toBeUndefined();
      expect(logOf(w).map((e) => (e.event === "checked" ? `checked ${e.verdict}` : e.event))).toEqual(["asked", "checked incomplete", "asked", "checked send", "sent", "answered"]);
      expect(w.mergeRequests).toEqual([9]);
    }, 120_000);

    it("a second incomplete request is a failed implement attempt, retried under spec 006's rule", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      w = await chainWorld({
        files: repoFiles(),
        results: { plan: [PLAN], implement: [{ escalation: withRequest(noSetup) }, { escalation: withRequest(noSetup) }, a.implement(9)], review: [APPROVE] },
      });
      await w.tick();
      await expectSettled(w);

      expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "implement", "review"]);
      // The rerun of the first incomplete request restarts the stage's attempt count, so the failed attempt is 1 here.
      expect(inputsOf(w, "implement")[2].history).toContain(`implement attempt 1 failed: result: invalid: ${reason}`);
      expect(w.adapter.ran).not.toContain("question-check");
      expect(w.mergeRequests).toEqual([9]);
    }, 120_000);
  });

  it("abandonment (spec 006 AC-28)", async () => {
    const w = await chainWorld({
      files: repoFiles(),
      results: { plan: [PLAN, PLAN], implement: [FAIL, FAIL, FAIL, FAIL, FAIL], spec: [FAIL, FAIL, FAIL, FAIL] },
    });
    await w.tick();
    await expectSettled(w);

    // Rescue, re-plan, spec revision, the two spec-track rescues (2026-11-22): every bound used up (AC-1 to AC-5).
    expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "implement", "plan", "implement", "implement", "spec", "spec", "spec", "spec"]);
    expect(runsOf(w, "spec")[0].input.mode).toBe("revise");
    expect(runsOf(w, "spec").slice(-2).map((r) => r.model)).toEqual([w.cfg.rescue_model, w.cfg.rescue_model]);
    // AC-5: the label before the claim goes; one informational comment with no mention; the issue stays open.
    expect(w.labelLog).toEqual(["+in-progress", "+abandoned", "-in-progress"]);
    expect(w.comments).toHaveLength(1);
    expect(w.comments[0].body).toMatch(/^### Issue abandoned by the scheduler\n/);
    expect(w.comments[0].body).not.toContain("@");
    expect(w.comments[0].body).toContain("Run records, in the scheduler state directory:");
    expect(w.issueOpen).toBe(true);
    expect(w.writes().filter((c) => c.startsWith("PATCH /repos/o/r/issues/7"))).toEqual([]);
    const findings = readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ issue: 7, run_id: "escalation", finding: { what: "issue abandoned after the escalation path" } });
    expect(w.notifications.map((n) => n.gate)).toEqual(["abandoned"]);
    expect(w.mergeRequests).toEqual([]);
    expect(existsSync(join(w.paths.worktrees, "issue-7"))).toBe(false);
    // spec 094 AC-1: the constructor's default emitEvent delivers the abandonment to the filer (the queued finding's finding_queued entry is not tested here).
    const filer = (await readAgentState(w.paths, "findings-filer"))!;
    expect(filer.pending_events.filter((e) => e.event === "issue_abandoned")).toEqual([{ event: "issue_abandoned", payload: { issue: 7 }, at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) }]);
    expect((await readAgentState(w.paths, "infra-health"))!.pending_events).toEqual([]);
  }, 120_000);

  describe("a chain retried after abandonment starts from the closed PR's work (spec 113 AC-7)", () => {
    const ledgerOn = (w: ChainWorld) => JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8")) as { closedWork?: { pr: number; branch: string; head: string; patch: string | null; at: string | null }[]; history: string[]; specRescues: number };
    const amended = (n: number) => ({ "specs/010-thing/spec.md": specOf(), "docs/charter.md": `${CHARTER}\nAmended by ${n}.\n` });

    it("a spec-track chain: the abandonment records the closed spec PR and the retry continues from its head", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const keepsCharter = (n: number) => a.fix({ "docs/charter.md": `${CHARTER}\nAmended by fix ${n}.\n`, "specs/010-thing/notes.md": `fix ${n}\n` });
      const seen: { head?: string; branch?: string } = {};
      // The retried spec run: continues from the restored work, takes the charter amendment out and opens a new PR.
      const continues = (run: StageRun) => {
        seen.head = rev(run);
        seen.branch = git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim();
        return a.spec(14, { "specs/010-thing/spec.md": specOf(), "docs/charter.md": CHARTER })(run);
      };
      w = await chainWorld({
        files: repoFiles({ spec: null }),
        results: {
          spec: [a.spec(12, amended(1)), continues], fix: [keepsCharter(1), keepsCharter(2), keepsCharter(3)],
          review: [APPROVE, APPROVE], plan: [PLAN], implement: [a.implement(13, { "a.txt": "pr 13\n" })],
        },
      });
      await w.tick();
      expect(w.labelLog).toEqual(["+in-progress", "+abandoned", "-in-progress"]);
      const closedHead = git(w.pair.origin, "rev-parse", "refs/pull/12/head").trim();
      expect(w.comments[0].body).toContain(`PR #12 (spec-7 at ${closedHead}) is closed, not lost: its commits are saved as a patch in the scheduler state directory, and a chain retried after this abandonment starts from it.`);
      const ledger = ledgerOn(w);
      expect(ledger.specRescues).toBe(0);
      expect(ledger.history).toEqual([]);
      expect(ledger.closedWork).toEqual([{ pr: 12, branch: "spec-7", head: closedHead, patch: expect.stringMatching(/closed-pr\.patch$/), at: expect.stringMatching(/^\d{4}-/) }]);
      expect(existsSync(ledger.closedWork![0].patch!)).toBe(true);
      const logsBefore = w.logs.length;

      // The filer's retry removes the label; the loop claims the issue again.
      w.labels.delete("abandoned");
      await w.tick();
      await expectSettled(w);
      expect(seen.branch).toBe("spec-7");
      expect(seen.head).toBe(closedHead);
      const retried = runsOf(w, "spec")[1].input;
      expect(retried.held_work).toContain(`Branch spec-7 is at ${closedHead}`);
      expect(retried.held_work).toContain("PR #12, closed (not merged) when the issue was abandoned on");
      expect(retried.history ?? "(none)").toBe("(none)");
      const since = w.logs.slice(logsBefore);
      expect(since).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "spec-7", head: closedHead });
      expect(since.filter((r) => r.kind === "recovered-commits" || r.kind === "stale-branch-dropped")).toEqual([]);
      // The retried chain merges its PR and goes on; its bounds were fresh.
      expect(w.mergeRequests).toEqual([14, 13]);
      expect(w.onMain("docs/charter.md")).toBe(CHARTER);
      expect(w.onMain("specs/010-thing/spec.md")).toBe(specOf());
      expect(existsSync(join(w.paths.escalations, "7.json")) ? ledgerOn(w).closedWork : undefined).toBeUndefined();
    }, 180_000);

    it("an issue-track chain: the abandonment records the implementation PR, the retried plan gets a pointer and no hold", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const seen: { head?: string } = {};
      w = await chainWorld({
        files: repoFiles(),
        results: {
          plan: [PLAN, (run: StageRun) => { seen.head = rev(run); return PLAN; }],
          implement: [a.implement(9, { "a.txt": "pr 9\n" }), a.implement(10, { "a.txt": "pr 10\n" })],
          review: [CHANGES, CHANGES, CHANGES, CHANGES, CHANGES, CHANGES, APPROVE],
          fix: [FAIL, FAIL, FAIL, FAIL, FAIL, FAIL],
        },
      });
      // Every escalation but the abandonment is spent, so the failing fix loop on PR 9 ends in the abandonment.
      await writeLedger(w.paths, 7, { ...ledgerOf(initialChainState(7)), rescues: MAX_RESCUES, replans: MAX_REPLANS, specRevisions: MAX_SPEC_REVISIONS, specRescues: MAX_SPEC_RESCUES });
      await w.tick();
      if (w.labelLog.at(-2) !== "+abandoned") throw new Error(`not abandoned: ${w.labelLog.join(",")} ran ${w.adapter.ran.join(",")}`);
      const ledger = ledgerOn(w);
      expect(ledger.closedWork).toEqual([expect.objectContaining({ pr: 9, branch: "issue-7" })]);
      const entry = ledger.closedWork![0];
      expect(w.comments[0].body).toContain(`PR #9 (issue-7 at ${entry.head}) is closed, not lost: its commits are saved as a patch in the scheduler state directory; a retried chain plans again and is pointed to it.`);
      const planRuns = w.adapter.runs.filter((r) => r.stage === "plan").length;

      w.labels.delete("abandoned");
      await w.tick();
      const retried = runsOf(w, "plan")[planRuns];
      expect(retried.input.held_work).toContain(`The earlier chain's PR #9 (issue-7 at ${entry.head}`);
      expect(retried.input.held_work).toContain("This chain's plan is new; read the earlier work as reference where the plan covers the same ground.");
      expect(seen.head).toBe(git(w.pair.repo, "rev-parse", "origin/main").trim());
      expect(retried.branch).toBe("issue-7");
    }, 180_000);

    it("a retried spec stage that fails twice still starts from the closed head, in its retry and in the rescue", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const keepsCharter = (n: number) => a.fix({ "docs/charter.md": `${CHARTER}\nAmended by fix ${n}.\n`, "specs/010-thing/notes.md": `fix ${n}\n` });
      const heads: string[] = [];
      const failing = (run: StageRun) => { heads.push(rev(run)); return undefined; };
      const finishing = (run: StageRun) => { heads.push(rev(run)); return a.spec(14, { "specs/010-thing/spec.md": specOf(), "docs/charter.md": CHARTER })(run); };
      w = await chainWorld({
        files: repoFiles({ spec: null }),
        results: {
          spec: [a.spec(12, amended(1)), failing, failing, finishing], fix: [keepsCharter(1), keepsCharter(2), keepsCharter(3)],
          review: [APPROVE, APPROVE], plan: [PLAN], implement: [a.implement(13, { "a.txt": "pr 13\n" })],
        },
      });
      await w.tick();
      const closedHead = git(w.pair.origin, "rev-parse", "refs/pull/12/head").trim();
      w.labels.delete("abandoned");
      await w.tick();
      await expectSettled(w);
      expect(heads).toEqual([closedHead, closedHead, closedHead]);
      expect(runsOf(w, "spec")[3].model).toBe(w.cfg.rescue_model);
      expect(w.mergeRequests).toEqual([14, 13]);
    }, 180_000);
  });

  describe("spec 284: work the stale-branch cleanup dropped and the earlier answers reach the retried stage", () => {
    const ledgerOf7 = (w: ChainWorld) => JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8")) as { droppedWork?: { branch: string; head: string; prs: number[]; patch: string | null; at: string }[]; history: string[]; specRescues: number; rescues: number };
    const CLOSING = "This is work of this issue that no run was told to continue: a failed attempt's, or a chain that was abandoned. The history and the issue's comments say what failed. Read it, check it against the issue, its parent design and main as it is now, and reuse what holds instead of writing it again.";

    it("the drop in the retried claim: held_work names the closed PR and earlier_answers carries the capability answer (AC-6)", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      let retried = false;
      let prNumber = 20;
      const seen: { head?: string } = {};
      const asks = () => ({ verdict: "question", question: ask("capability", "Which branch holds the imported files?") });
      const attempt = (run: StageRun) => {
        if (retried) {
          seen.head = rev(run);
          return a.spec(40, { "specs/010-thing/spec.md": specOf() })(run);
        }
        const sha = w.push(run, { "specs/010-thing/spec.md": specOf(), "docs/notes.txt": `attempt ${prNumber}\n` }, "spec");
        w.openPr(run, prNumber++, sha, "Spec revision for the thing");
        return undefined;
      };
      w = await chainWorld({
        files: repoFiles({ spec: null }),
        results: { spec: [asks, ...Array.from({ length: 14 }, () => attempt)], "question-check": [SEND], plan: [PLAN], review: [APPROVE, APPROVE], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
      });
      await w.tick();
      const [question] = w.questions();
      w.reply("The imported files are on branch import-x; the predecessor is frozen on Friday.");
      await w.tick();
      if (w.labelLog.at(-2) !== "+abandoned") throw new Error(`not abandoned: ${w.labelLog.join(",")} ran ${w.adapter.ran.join(",")}`);
      const lastPr = prNumber - 1;
      // Spec 474 AC-1/AC-2: the abandonment's `done` drops spec-7 and closes the last attempt's PR with its own comment.
      const closing = () => w.writes().filter((c) => c === `PATCH /repos/o/r/pulls/${lastPr}`);
      const droppedRecords = () => kinds(w, "stale-branch-dropped").filter((r) => r.branch === "spec-7");
      expect(closing()).toHaveLength(1);
      expect(w.prComments.filter((c) => c.pr === lastPr).map((c) => c.body)).toEqual([
        "Closed by the scheduler: this PR is from a failed attempt at issue #7, and the issue was abandoned after its escalation path. Its commits are saved as a patch, and a retried chain is pointed to it.",
      ]);
      expect(git(w.pair.origin, "for-each-ref", "refs/heads/spec-7").trim()).toBe("");
      const lastHead = git(w.pair.origin, "rev-parse", `refs/pull/${lastPr}/head`).trim();
      const entry = { branch: "spec-7", head: lastHead, prs: [lastPr], patch: expect.stringMatching(/stale-branch\S*\.patch$/) };
      const fresh = ledgerOf7(w);
      expect(fresh.droppedWork!.at(-1)).toEqual(expect.objectContaining(entry));
      expect(existsSync((fresh.droppedWork!.at(-1) as { patch: string }).patch)).toBe(true);
      expect([fresh.rescues, fresh.specRescues, fresh.history]).toEqual([0, 0, []]);
      expect(droppedRecords().filter((r) => r.abandoned)).toEqual([expect.objectContaining({ abandoned: true, prs: [lastPr] })]);
      const droppedBefore = droppedRecords().length;

      retried = true;
      const mainBefore = git(w.pair.origin, "rev-parse", "refs/heads/main").trim();
      w.labels.delete("abandoned");
      await w.tick();
      await expectSettled(w);
      // The retried claim's preparation finds nothing to drop.
      expect(closing()).toHaveLength(1);
      expect(droppedRecords()).toHaveLength(droppedBefore);
      expect(seen.head).toBe(mainBefore);
      const input = runsOf(w, "spec").at(-1)!.input;
      expect(seen.head).toBe(mainBefore);
      expect(input.history ?? "(none)").toBe("(none)");
      expect(input.answer).toBeUndefined();
      expect(input.held_work).toContain(`An earlier run left spec-7 at ${lastHead} on origin`);
      expect(input.held_work).toContain(`It closed PR #${lastPr} from it; the commits stay on origin at refs/pull/${lastPr}/head.`);
      expect(input.held_work).toMatch(/Its commits are saved as a patch at \S+stale-branch\S*\.patch on this machine\./);
      expect(input.held_work!.endsWith(CLOSING)).toBe(true);
      expect(input.earlier_answers).toContain(`#${question.id} (capability, answered `);
      expect(input.earlier_answers).toContain("Answer: The imported files are on branch import-x; the predecessor is frozen on Friday.");
      expect(w.mergeRequests).toEqual([40, 13]);
      expect(existsSync(join(w.paths.escalations, "7.json")) ? ledgerOf7(w).droppedWork?.some((d) => d.branch === "spec-7") : false).toBeFalsy();
    }, 240_000);

    it("the drop inside the chain, as on #427: the fresh ledger carries it and the retried stage is told (AC-6)", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      let run = 0;
      let retried = false;
      const attempt = (r: StageRun) => {
        if (retried) return a.spec(40, { "specs/010-thing/spec.md": specOf() })(r);
        if (run++ === 0) {
          const sha = w.push(r, { "specs/010-thing/spec.md": specOf(), "docs/notes.txt": "attempt\n" }, "spec");
          w.openPr(r, 20, sha, "Spec revision for the thing");
        }
        return undefined;
      };
      w = await chainWorld({
        files: repoFiles({ spec: null }),
        results: { spec: Array.from({ length: 14 }, () => attempt), plan: [PLAN], review: [APPROVE, APPROVE], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
      });
      const firstHead = () => git(w.pair.origin, "rev-parse", "refs/pull/20/head").trim();
      await w.tick();
      if (w.labelLog.at(-2) !== "+abandoned") throw new Error(`not abandoned: ${w.labelLog.join(",")} ran ${w.adapter.ran.join(",")}`);
      const second = runsOf(w, "spec")[1].input;
      expect(second.held_work).toContain("It closed PR #20 from it; the commits stay on origin at refs/pull/20/head.");
      expect(second.held_work).toContain(firstHead());
      const fresh = ledgerOf7(w);
      expect(fresh.droppedWork).toEqual([expect.objectContaining({ branch: "spec-7", head: firstHead(), prs: [20] })]);
      expect(fresh.rescues).toBe(0);
      expect(fresh.specRescues).toBe(0);
      expect(fresh.history).toEqual([]);
      expect(existsSync(fresh.droppedWork![0].patch!)).toBe(true);

      retried = true;
      w.labels.delete("abandoned");
      await w.tick();
      await expectSettled(w);
      const input = runsOf(w, "spec").at(-1)!.input;
      expect(input.held_work).toContain(`An earlier run left spec-7 at ${firstHead()} on origin`);
      expect(input.held_work).toContain("refs/pull/20/head");
      expect(input.held_work!.endsWith(CLOSING)).toBe(true);
      expect(w.mergeRequests).toEqual([40, 13]);
    }, 240_000);
  });

  describe("spec 268: a failed attempt that rebased and pushed the restored work", () => {
    it("leaves no branch on origin for the retried spec stage, which starts from the closed head and pushes (AC-5)", async () => {
      let w!: ChainWorld;
      const a = agents(() => w);
      const keepsCharter = (n: number) => a.fix({ "docs/charter.md": `${CHARTER}\nAmended by fix ${n}.\n`, "specs/010-thing/notes.md": `fix ${n}\n` });
      const amended = (n: number) => ({ "specs/010-thing/spec.md": specOf(), "docs/charter.md": `${CHARTER}\nAmended by ${n}.\n` });
      const starts: { head: string; onOrigin: string; staleState: string; stale: number }[] = [];
      const seen = (run: StageRun) => starts.push({
        head: rev(run), onOrigin: git(w.pair.origin, "branch", "--list", "spec-7").trim(),
        staleState: w.writes().filter((c) => c === "PATCH /repos/o/r/pulls/15").join(","), stale: 15,
      });
      // The first attempt of the retry: main moves, the restored work is rebased onto it and pushed, a PR is opened, and the run fails.
      const rebasesAndFails = (run: StageRun) => {
        seen(run);
        writeFileSync(join(w.pair.repo, "main-moved.txt"), "main moved\n");
        git(w.pair.repo, "add", "main-moved.txt");
        git(w.pair.repo, "commit", "-q", "-m", "main moved");
        git(w.pair.repo, "push", "-q", "origin", "main");
        git(run.worktree, "fetch", "-q", "origin");
        git(run.worktree, "rebase", "-q", "origin/main");
        git(run.worktree, "push", "-q", "-u", "origin", "spec-7");
        w.openPr(run, 15, rev(run));
        return undefined;
      };
      const pushesOrdinarily = (run: StageRun) => {
        seen(run);
        writeFileSync(join(run.worktree, "specs/010-thing/spec.md"), specOf());
        writeFileSync(join(run.worktree, "docs/charter.md"), CHARTER);
        git(run.worktree, "add", "-A");
        git(run.worktree, "commit", "-q", "-m", "spec");
        git(run.worktree, "push", "-q", "-u", "origin", "HEAD");
        const sha = rev(run);
        w.openPr(run, 14, sha, "Spec revision for the thing");
        return { verdict: "revised", spec_path: "specs/010-thing/spec.md", pr_number: 14, head_sha: sha };
      };
      w = await chainWorld({
        files: repoFiles({ spec: null }),
        results: {
          spec: [a.spec(12, amended(1)), rebasesAndFails, pushesOrdinarily],
          fix: [keepsCharter(1), keepsCharter(2), keepsCharter(3)],
          review: [APPROVE, APPROVE, APPROVE], plan: [PLAN], implement: [a.implement(13, { "a.txt": "pr 13\n" })],
        },
      });
      await w.tick();
      const closedHead = git(w.pair.origin, "rev-parse", "refs/pull/12/head").trim();
      w.labels.delete("abandoned");
      await w.tick();
      await expectSettled(w);
      expect(starts).toHaveLength(2);
      expect(starts[1].head).toBe(closedHead);
      expect(starts[1].onOrigin).toBe("");
      expect(starts[1].staleState).toBe("PATCH /repos/o/r/pulls/15");
      expect(kinds(w, "stale-branch-dropped")).toContainEqual(expect.objectContaining({ branch: "spec-7", prs: [15], held: closedHead }));
      expect(w.mergeRequests).toEqual([14, 13]);
    }, 180_000);
  });

  it("security finding fixed then merged (spec 006 AC-28)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const plan = { ...PLAN, tasks: [{ id: "T1", description: "d", files: ["a.txt", "agents/x.md"] }] };
    const finding = { criterion: "rule:no-secrets", file: "agents/x.md", line: 1, scenario: "the prompt prints the token" };
    w = await chainWorld({
      files: repoFiles({ spec: specOf(["agents/x.md"]) }),
      results: {
        plan: [plan],
        implement: [a.implement(9, { "a.txt": "pr 9\n", "agents/x.md": "print the token\n" })],
        // C5: each round runs the normal review, then the security review. AC-9: an approval that carries a
        // security finding still goes to the fix loop.
        review: [APPROVE, { verdict: "approve", findings_on_pr: [finding], declined_to_judge: [] }, APPROVE, APPROVE],
        fix: [a.fix({ "agents/x.md": "never print the token\n" })],
      },
    });
    await w.tick();
    await expectSettled(w);

    expect(w.adapter.ran).toEqual(["plan", "implement", "review", "review", "fix", "review", "review"]);
    expect(runsOf(w, "review").map((r) => r.profile)).toEqual(["backend", "security", "backend", "security"]);
    expect(inputsOf(w, "fix")[0].fix_input).toContain("agents/x.md:1 the prompt prints the token");
    expect(w.mergeRequests).toEqual([9]);
    expect(w.onMain("agents/x.md")).toBe("never print the token\n");
    // No security-review or needs-human label, on the issue or on the PR.
    expect(w.labelLog).toEqual(["+in-progress", "-in-progress"]);
    expect(w.comments).toEqual([]);
  }, 120_000);

  it("spec PR touching the charter (AC-22) (spec 006 AC-28)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const keepsCharter = (n: number) => a.fix({ "docs/charter.md": `${CHARTER}\nAmended by fix ${n}.\n`, "specs/010-thing/notes.md": `fix ${n}\n` });
    // AC-19: no spec on main, so the chain starts at the spec stage in write mode.
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: {
        spec: [a.spec(12, { "specs/010-thing/spec.md": specOf(), "docs/charter.md": `${CHARTER}\nAmended.\n` })],
        fix: [keepsCharter(1), keepsCharter(2), keepsCharter(3)],
      },
    });
    await w.tick();
    await expectSettled(w);

    expect(w.adapter.ran).toEqual(["spec", "fix", "fix", "fix"]);
    expect(runsOf(w, "spec")[0].input.mode).toBe("write");
    // One fix with the violation as input, the charter revert line first; then the two spec-track rescue fixes (2026-11-22).
    const [fix1, rescue, rescue2] = runsOf(w, "fix");
    expect(fix1.input.fix_input?.split("\n")[0]).toBe(CHARTER_REVERT_LINE);
    expect(fix1.input.fix_input).toContain("docs/charter.md: the charter is never changed by a spec PR");
    expect([fix1.branch, fix1.profile]).toEqual(["spec-7", "spec"]);
    expect(rescue.model).toBe(w.cfg.rescue_model);
    expect(rescue2.model).toBe(w.cfg.rescue_model);
    // Abandoned: PR 12 closed and spec-7 deleted, never a merge request, the charter on main unchanged.
    expect(w.labelLog).toEqual(["+in-progress", "+abandoned", "-in-progress"]);
    expect(w.writes()).toContain("PATCH /repos/o/r/pulls/12");
    expect(w.writes()).toContain("DELETE /repos/o/r/git/refs/heads/spec-7");
    expect(w.writes().filter((c) => /^PUT \/repos\/o\/r\/pulls\/\d+\/merge$/.test(c))).toEqual([]);
    expect(w.mergeRequests).toEqual([]);
    expect(w.onMain("docs/charter.md")).toBe(CHARTER);
    expect(w.comments.map((c) => c.body.split("\n")[0])).toEqual(["### Issue abandoned by the scheduler"]);
  }, 120_000);
});
// Spec 059 AC-6: a full volume postpones runs; it is not the work's failure.

describe("end to end: a full volume postpones runs (spec 059 AC-6)", () => {
  const ROOMY = async (_path: string) => ({ bytes: 20 * 2 ** 30, inodes: 1_000_000 });
  // Only the chain's worktree volume is full: a full temp or state volume would also raise the scheduler's own sweep alarm (spec 064 AC-2).
  const LOW = async (path: string) => (path.includes("/worktrees/") ? { bytes: 100 * 2 ** 20, inodes: 1_000_000 } : ROOMY(path));
  /** A clock the test moves past each retry_at. */
  const clock = (w: ChainWorld) => {
    const c = { offset: 0 };
    w.deps.now = () => new Date(Date.now() + c.offset);
    return c;
  };

  it("a spec-track chain waits three ticks on a full temp volume, then runs with its bounds untouched", async () => {
    let w!: ChainWorld;
    let reader = LOW;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles({ spec: null }), freeSpace: (path) => reader(path),
      results: { spec: [a.spec(12, { "specs/010-thing/spec.md": specOf() })], review: [APPROVE] },
    });
    const c = clock(w);
    for (let i = 0; i < 3; i++) {
      await w.tick();
      c.offset += 1000_000;
    }
    const during = (await listClaims(w.paths))[0];
    expect(during.outage).toMatchObject({ count: 3, alarmed: true });
    expect(during.outage?.retry_at).toBeTruthy();
    expect(w.adapter.ran).toEqual([]);
    const records = serviceRecords(w);
    expect(records.filter((r) => r.kind === "transient-outage")).toEqual([expect.objectContaining({ issue: 7, cause: "ENOSPC" })]);
    expect(records.filter((r) => r.kind === "transient-outage-alarm")).toHaveLength(1);
    expect(w.notifications.filter((n) => n.gate === "infra")).toHaveLength(1);
    expect(w.notifications.find((n) => n.gate === "infra")?.text).toContain(checkedPaths(w.paths, during.worktree)[2]);
    // spec 094 AC-3: the alarm reaches infra health through the constructor's default emitEvent.
    expect((await readAgentState(w.paths, "infra-health"))!.pending_events.filter((e) => e.event === "infra_alarm")).toEqual([expect.objectContaining({ event: "infra_alarm", payload: expect.objectContaining({ kind: "disk_full", issue: 7, cause: "ENOSPC" }) })]);
    expect(kinds(w, "stage")).toEqual([]);
    expect(records.filter((r) => r.kind === "chain-error")).toEqual([]);
    const before = ledgerOf(during.state);
    expect(before).toMatchObject({ specRescues: 0, history: [] });

    reader = ROOMY;
    await w.tick();
    expect(w.adapter.ran.slice(0, 2)).toEqual(["spec", "review"]);
    expect(kinds(w, "stage")[0]).toMatchObject({ stage: "spec", outcome: "ok" });
    expect(kinds(w, "stage-host-refused")).toEqual([]);
    expect(serviceRecords(w).filter((r) => r.kind === "transient-outage-over")).toHaveLength(1);
  }, 180_000);

  it("a rescue fix whose every shell command was refused is not the rescue: it runs again after the wait", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(),
      results: { plan: [PLAN], implement: [a.implement(9)], review: [CHANGES, APPROVE, APPROVE], fix: [FAIL, HOST_REFUSED, a.fix({ "a.txt": "fixed\n" })], "question-check": [SEND] },
    });
    const c = clock(w);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement", "review", "fix", "fix"]);
    const claim = (await listClaims(w.paths))[0];
    expect(claim.state).toMatchObject({ stage: "fix", rescueRun: true, rescues: 1 });
    expect(claim.state.history.filter((h) => /^fix attempt \d+ failed/.test(h))).toHaveLength(1);
    expect(w.adapter.ran).not.toContain("question-check");
    expect(await listPaused(w.paths)).toEqual([]);
    expect(kinds(w, "stage-host-refused")).toEqual([expect.objectContaining({ issue: 7, stage: "fix", cause: "ENOSPC" })]);
    expect(serviceRecords(w).filter((r) => r.kind === "transient-outage")).toEqual([expect.objectContaining({ cause: "ENOSPC" })]);

    c.offset += 1000_000;
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "implement", "review", "fix", "fix", "fix", "review"]);
    expect(runsOf(w, "fix").at(-1)!.model).toBe(w.cfg.rescue_model);
    expect(w.mergeRequests).toEqual([9]);
  }, 180_000);
});
// ---------------------------------------------------------------------------------------------------------------
// Spec 124 AC-6: a refused or postponed resumed run keeps the asking session for its retry.

describe("end to end: the retry of a refused or postponed resume keeps the asking session (spec 124 AC-6)", () => {
  /** A clock the test moves past a retry_at or a reset. */
  const clock = (w: ChainWorld) => {
    const c = { offset: 0 };
    w.deps.now = () => new Date(Date.now() + c.offset);
    return c;
  };
  async function reply(w: ChainWorld, text: string): Promise<void> {
    const u = { update_id: 1, message: { message_id: 1000, date: Math.floor(Date.now() / 1000) + 1, chat: { id: 42 }, text } };
    await w.scheduler.handleTelegramUpdate(u);
    await w.scheduler.confirmTelegramUpdate(u);
  }
  const promptOf = (w: ChainWorld, stage: string) => {
    const dir = readdirSync(w.paths.runs).filter((d) => d.startsWith(`7-${stage}-`)).sort((a, b) => statSync(join(w.paths.runs, a)).mtimeMs - statSync(join(w.paths.runs, b)).mtimeMs).at(-1)!;
    return readFileSync(join(w.paths.runs, dir, "prompt.md"), "utf8");
  };

  it("a resumed fix run with every shell command refused is followed, after the outage, by a resume of the asking session (run 39-fix-1-20261101T090136)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(),
      results: {
        plan: [PLAN], implement: [a.implement(9)], review: [CHANGES, APPROVE, APPROVE], "question-check": [SEND],
        fix: [{ escalation: ask("technical", "Which cache?") }, HOST_REFUSED, a.adr()],
      },
    });
    const server = await connectTelegram(w);
    try {
      const c = clock(w);
      await w.tick();
      const paused = pausedRecord(w);
      expect(paused).toMatchObject({ phase: "paused", asking_stage: "fix" });
      const asking = paused.session!.session_id;
      const before = paused.state;
      await reply(w, "Use option one for the rig");
      await w.tick();
      expect(kinds(w, "stage-host-refused")).toEqual([expect.objectContaining({ issue: 7, stage: "fix", cause: "ENOSPC" })]);
      const claim = (await listClaims(w.paths))[0];
      expect(claim.state.resumeSession?.session_id).toBe(asking);
      expect(claim.state).toMatchObject({ stage: "fix", fixes: before.fixes, attempt: before.attempt, rescues: before.rescues });
      expect(claim.state.history.filter((h) => /^fix attempt \d+ failed/.test(h))).toEqual([]);

      c.offset += 1000_000;
      await w.tick();
      await expectSettled(w);
      const fixes = runsOf(w, "fix");
      expect(fixes).toHaveLength(3);
      expect(fixes[2].resume?.sessionId).toBe(asking);
      expect(promptOf(w, "fix")).toMatch(new RegExp(`^Question #\\d+: Use option one for the rig\n\n${escapeRe(RIG_RESUME_LEAD)} ${escapeRe(FAKE_RIG_TEXT)}\n\nContinue fix in work mode\\.`));
      expect(kinds(w, "stage-host-refused")).toHaveLength(1);
      expect(w.onMain("docs/decisions/0001-x.md")).toContain("maintainer answer");
      expect(w.mergeRequests).toEqual([9]);
    } finally {
      await server.close();
    }
  }, 180_000);

  it("a resumed plan run postponed on a rate limit resumes the asking session after the wait", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(),
      results: { plan: [{ escalation: ask("capability", "Enable it?") }, RATE_LIMITED, PLAN], implement: [a.implement(9)], review: [APPROVE], "question-check": [SEND] },
    });
    // Force a wait so the retry must resume the original asking session.
    delete w.deps.stages.plan.fallback;
    const server = await connectTelegram(w);
    try {
      const c = clock(w);
      await w.tick();
      const asking = pausedRecord(w).session!.session_id;
      await reply(w, "done with the rig");
      await w.tick();
      const claim = (await listClaims(w.paths))[0];
      expect(claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", attempt: 1 });
      expect(claim.state.resumeSession?.session_id).toBe(asking);

      c.offset += 1000_000;
      await w.tick();
      await expectSettled(w);
      const plans = runsOf(w, "plan");
      expect(plans).toHaveLength(3);
      expect(plans[2].resume?.sessionId).toBe(asking);
      expect(promptOf(w, "plan")).toMatch(new RegExp(`^Question #\\d+: done with the rig\n\n${escapeRe(RIG_RESUME_LEAD)} ${escapeRe(FAKE_RIG_TEXT)}\n\nContinue plan in work mode\\.`));
      expect(kinds(w, "stage").filter((l) => l.stage === "plan").map((l) => [l.attempt, l.outcome])).toEqual([[1, "ok"], [1, "failed"], [1, "ok"]]);
      expect(w.mergeRequests).toEqual([9]);
    } finally {
      await server.close();
    }
  }, 180_000);

  it("a conversation turn that meets a rate limit waits for the reset and settles in the asking session (spec 313 AC-4)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const decision = "Use option one: it is the smaller change.";
    w = await chainWorld({
      files: repoFiles(),
      results: {
        plan: [PLAN], implement: [a.implement(9)], "question-check": [SEND], fix: [a.adr()],
        review: [ESCALATE(ask("technical", "Which cache?")), RATE_LIMITED, { conversation: "settled", decision, findings: [] }, APPROVE, APPROVE],
      },
    });
    const server = await connectTelegram(w);
    try {
      const c = clock(w);
      await w.tick();
      const paused = pausedRecord(w);
      expect(paused).toMatchObject({ phase: "paused", asking_stage: "review" });
      const asking = paused.session!.session_id;
      const sent = () => server.sent.map((m) => String(m.text)).join("\n");
      await reply(w, "why not option two?");
      await w.tick();
      expect(runsOf(w, "review")).toHaveLength(2);
      const claim = (await listClaims(w.paths))[0];
      expect(claim.state).toMatchObject({ stage: "waiting", resumeStage: "review", conversation: { retried: false } });
      expect(claim.state.resumeSession?.session_id).toBe(asking);
      expect(sent()).not.toContain("run failed; the chain retries");
      expect(sent()).not.toContain("Settled:");

      await w.tick();
      expect(runsOf(w, "review")).toHaveLength(2);
      expect(runsOf(w, "fix")).toHaveLength(0);

      c.offset += 1000_000;
      await w.tick();
      await expectSettled(w);
      expect(runsOf(w, "review")[2].resume?.sessionId).toBe(asking);
      expect(inputsOf(w, "fix")[0].decision).toBe(decision);
      expect(sent()).toContain("Settled: Use option one");
      expect(w.mergeRequests).toEqual([9]);
    } finally {
      await server.close();
    }
  }, 180_000);
});
// ---------------------------------------------------------------------------------------------------------------
// Spec 031: a merged design files issues for its children.

describe("end to end: a design's planned children (spec 031)", () => {
  const KIDS = "docs/designs/kids.md";
  const plannedA = "- planned: a\n  title: Build part a\n  brief: Part a of the design, and nothing of part b.\n";
  const plannedB = "- planned: b\n  title: Build part b\n  brief: Part b of the design.\n  after: a\n";
  const kids = (children: string) => `# Kids\n\nParent: ${PARENT}\n\n## Children\n\n${children}`;
  const productSpec = (children: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n${children}`;

  it("files two children when main has the design; the unblocked one runs the spec stage and the implementation, with no second issue (AC-3, AC-4, AC-8)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const childSpec = specOf().replace(`Parent: ${PARENT}`, `Parent: ${KIDS}`);
    w = await chainWorld({
      // Main ends at spec 010, so the scheduler reserves 011 for the child's spec (spec 065).
      files: { "a.txt": "a\n", "docs/charter.md": CHARTER, [PARENT]: productSpec(`- \`${KIDS}\`\n`), [KIDS]: kids(plannedA + plannedB), "specs/010-earlier/README.md": "An earlier spec.\n" },
      issueFromScan: true,
      results: {
        spec: [(run: StageRun) => {
          const sha = w.push(run, { "specs/011-a/spec.md": childSpec, [KIDS]: kids("- `specs/011-a/spec.md` (issue #7)\n" + plannedB) }, "spec");
          w.openPr(run, 12, sha, "Refs #7");
          return { verdict: "revised", spec_path: "specs/011-a/spec.md", pr_number: 12, head_sha: sha };
        }],
        plan: [PLAN],
        implement: [a.implement(13)],
        review: [APPROVE, APPROVE],
      },
    });
    await w.tick();
    await expectSettled(w);

    // AC-4, AC-5: two App-authored validated issues, the second blocked by after:.
    expect(w.filed.map((f) => [f.number, f.title, f.author])).toEqual([[7, "Build part a", BOT.login], [8, "Build part b", BOT.login]]);
    expect(w.filed[0].labels).toEqual(["class:product", "validated"]);
    expect(w.filed[1].labels).toEqual(["class:product", "validated", "blocked"]);
    expect(w.filed[0].body).toContain(`<!-- panelator-child:${KIDS}:a -->`);
    expect(w.filed[1].body).toContain("After: #7");
    expect(w.prComments.map((c) => c.body)).toEqual([expect.stringContaining("Blocked until #7 are done")]);
    // AC-8: no Spec: line, so the spec stage runs in write mode and appends it; then the one chain carries the implementation.
    expect(w.adapter.ran).toEqual(["spec", "review", "plan", "implement", "review"]);
    expect(runsOf(w, "spec")[0].input.mode).toBe("write");
    expect(w.issueBody).toContain("Spec: specs/011-a/spec.md");
    expect(w.mergeRequests).toEqual([12, 13]);
    expect(w.issueOpen).toBe(false);
    expect(w.filed).toHaveLength(2); // no issue was filed for the implementation
    expect(w.writes().filter((c) => c === "POST /repos/o/r/issues")).toHaveLength(2);
  }, 120_000);

  it("a spec stage that authors a sub-design with a README.md pointer: merged, the issue closed done, then the scan files the children (AC-3, AC-9)", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: { "a.txt": "a\n", "docs/charter.md": CHARTER, [PARENT]: productSpec("") },
      issueBody: "Spec: specs/011-split/spec.md",
      results: {
        spec: [(run: StageRun) => {
          const sha = w.push(run, {
            [KIDS]: kids(plannedA + plannedB),
            "specs/011-split/README.md": "# 011. Split\n\nThis spec was split and has no `spec.md`; see docs/designs/kids.md.\n",
            [PARENT]: productSpec(`- \`${KIDS}\`\n`),
          }, "spec");
          w.openPr(run, 12, sha, "Refs #7");
          return { verdict: "revised", spec_path: "specs/011-split/spec.md", pr_number: 12, head_sha: sha };
        }],
        // the PR edits a top design, a sensitive path: the spec review, then the security review
        review: [APPROVE, APPROVE],
      },
    });
    await w.tick();
    await expectSettled(w);

    expect(w.adapter.ran).toEqual(["spec", "review", "review"]);
    expect(w.mergeRequests).toEqual([12]);
    expect(w.issueOpen).toBe(false);
    expect(w.comments.map((c) => c.body).join("\n")).toMatch(/docs\/designs\/kids.md.*filed as issues by the scheduler/s);
    expect(w.labelLog).toEqual(["+in-progress", "-in-progress"]);
    expect(w.writes().indexOf("POST /repos/o/r/issues/7/comments")).toBeLessThan(w.writes().indexOf("PATCH /repos/o/r/issues/7"));
    expect(readFileSync(join(w.paths.root, "merges.jsonl"), "utf8")).toMatch(/"issue":7.*"cls":"debt","work":"system"/);
    expect(w.filed).toEqual([]);

    // The scan that runs when main moves (the loop's call, over the fast-forwarded checkout) files both children.
    git(w.pair.repo, "fetch", "-q", "origin");
    git(w.pair.repo, "merge", "-q", "--ff-only", "origin/main");
    const result = await fileDesignChildren({
      gh: w.deps.gh, paths: w.paths, botLogin: BOT.login, now: () => new Date(), log: (r) => w.logs.push(r), designs: loadDesignTree(w.pair.repo),
    });
    expect(result.filed).toEqual([8, 9]);
    expect(w.filed.map((f) => f.labels)).toEqual([["class:product", "validated"], ["class:product", "validated", "blocked"]]);
    // And a second scan files nothing.
    const again = await fileDesignChildren({
      gh: w.deps.gh, paths: w.paths, botLogin: BOT.login, now: () => new Date(), log: (r) => w.logs.push(r), designs: loadDesignTree(w.pair.repo),
    });
    expect(again.filed).toEqual([]);
  }, 120_000);
});
