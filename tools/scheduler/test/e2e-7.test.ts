import { TelegramClient } from '../src/telegram/client.ts';
import { telegramChannel } from '../src/telegram/channel.ts';
import { fakeTelegram } from './helpers/fake-telegram.ts';
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_CHAIN_FAILURES } from "../src/service/loop.ts";
import type { StageRun } from "../src/adapters/types.ts";
import { initialChainState, ledgerOf, MAX_BLOCKS } from "../src/chain/machine.ts";
import type { BlockedRecord } from "../src/state/blocked.ts";
import { writeLedger } from "../src/state/ledger.ts";
import { listClaims, removeClaim, writeClaim } from "../src/state/claims.ts";
import { openIndex } from "../src/events/index.ts";
import { OUT_OF_SCOPE, UNCHANGED_WITH_FINDING, MERGE_MAIN_FIX, chainWorld, NETWORK_DOWN, NEVER_STARTS, CHATGPT_LIMITED, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { recordDowntime } from "../src/service/host.ts";
import { AGED_PATHS_PARAGRAPH } from "../src/chain/driver.ts";
import { PARENT, specOf, addNote, repoFiles, FAIL, PLAN, APPROVE, CHANGES, ask, ESCALATE, SEND, agents, expectSettled, runsOf, patchesOf, kinds, serviceRecords, recordWorlds } from "./helpers/e2e-chain.ts";

// Leaves this file's worlds for e2e-event-kinds.test.ts (spec 026 AC-2).
recordWorlds("e2e-7");

// ---------------------------------------------------------------------------------------------------------------
// Spec 092 AC-6: a stage run that cannot reach the API waits out the outage; it is not the stage's failure.

describe("end to end: a stage run that cannot reach the API waits out the outage (spec 092 AC-6)", () => {
  const clock = (w: ChainWorld) => {
    const c = { offset: 0 };
    w.deps.now = () => new Date(Date.now() + c.offset);
    return c;
  };

  it("implement unreachable twice then succeeding: no attempt is spent, the backoff doubles, the chain goes on", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles(), results: { plan: [PLAN], implement: [NETWORK_DOWN, NETWORK_DOWN, a.implement(9)], review: [APPROVE] } });
    const c = clock(w);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement"]);
    let claim = (await listClaims(w.paths))[0];
    expect(claim.state.history.filter((h) => /^implement attempt/.test(h))).toEqual([]);
    expect(claim.outage?.count).toBe(1);
    const first = Date.parse(claim.outage!.retry_at!) - Date.now();
    expect(first).toBeGreaterThan(50_000);
    expect(first).toBeLessThanOrEqual(60_000);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement"]);

    c.offset += 61_000;
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement", "implement"]);
    claim = (await listClaims(w.paths))[0];
    expect(claim.outage?.count).toBe(2);
    const second = Date.parse(claim.outage!.retry_at!) - (Date.now() + c.offset);
    expect(second).toBeGreaterThan(110_000);
    expect(second).toBeLessThanOrEqual(120_000);

    c.offset += 121_000;
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "implement", "review"]);
    expect(kinds(w, "stage-transient")).toHaveLength(2);
    const records = serviceRecords(w);
    expect(records.filter((r) => r.kind === "transient-outage")).toHaveLength(1);
    expect(records.filter((r) => r.kind === "transient-outage-over")).toHaveLength(1);
    expect(records.filter((r) => r.kind === "chain-error")).toEqual([]);
    expect(w.mergeRequests).toEqual([9]);
  }, 180_000);

  it("a rescue run that cannot reach the API is still the rescue after the wait, with no re-plan", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(),
      results: { plan: [PLAN], implement: [a.implement(9)], review: [CHANGES, APPROVE, APPROVE], fix: [FAIL, NETWORK_DOWN, a.fix({ "a.txt": "fixed\n" })], "question-check": [SEND] },
    });
    const c = clock(w);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement", "review", "fix", "fix"]);
    expect((await listClaims(w.paths))[0].state).toMatchObject({ stage: "fix", rescueRun: true, rescues: 1 });
    c.offset += 1000_000;
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran.filter((r) => r === "plan")).toHaveLength(1);
    expect(runsOf(w, "fix").at(-1)!.model).toBe(w.cfg.rescue_model);
    expect(runsOf(w, "fix").at(-2)!.model).toBe(w.cfg.rescue_model);
    expect(kinds(w, "stage-transient")).toEqual([expect.objectContaining({ stage: "fix" })]);
  }, 180_000);

  it("implement that commits then loses the API keeps its commits as held work for the retry", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let held = "";
    const starts: string[] = [];
    const rev = (run: StageRun) => git(run.worktree, "rev-parse", "HEAD").trim();
    w = await chainWorld({
      files: repoFiles(),
      results: {
        plan: [PLAN],
        implement: [(run: StageRun) => { held = w.push(run, { "a.txt": "held\n" }, "held"); return NETWORK_DOWN; }, a.implement(9, undefined, (run) => starts.push(rev(run)))],
        review: [APPROVE],
      },
    });
    const c = clock(w);
    await w.tick();
    const claim = (await listClaims(w.paths))[0];
    expect(claim.state.heldWork).toEqual([{ branch: "issue-7", head: held, carried: expect.stringContaining("reach the API") }]);
    expect(kinds(w, "held-work")).toMatchObject([{ stage: "implement", branch: "issue-7", head: held }]);
    expect(w.adapter.ran).toEqual(["plan", "implement"]);
    c.offset += 61_000;
    await w.tick();
    await expectSettled(w);
    // AC-3: the retry is prepared from the hold, not from origin/main.
    expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "review"]);
    expect(starts).toEqual([held]);
    expect(kinds(w, "held-work-kept")).toMatchObject([{ issue: 7, branch: "issue-7", head: held }]);
    expect(kinds(w, "held-work-restored")).toEqual([]);
    expect(kinds(w, "stale-branch-dropped")).toEqual([]);
    expect(patchesOf(w, "recovered")).toEqual([]);
    expect(kinds(w, "recovered-commits")).toEqual([]);
  }, 180_000);

  it("a review with an independent fallback that cannot reach the API starts no fallback run and retries on its own model", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles(), results: { plan: [PLAN], implement: [a.implement(9)], review: [NETWORK_DOWN, APPROVE] } });
    const own = w.deps.stages.review.model;
    w.deps.stages.review = { ...w.deps.stages.review, independent: true, fallback: "claude-fable-5-2", tier: "standard" };
    const c = clock(w);
    await w.tick();
    expect(w.adapter.ran).toEqual(["plan", "implement", "review"]);
    expect(kinds(w, "stage-transient")).toHaveLength(1);
    c.offset += 61_000;
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "implement", "review", "review"]);
    expect(runsOf(w, "review").map((r) => r.model)).toEqual([own, own]);
  }, 180_000);

  it("a conversation turn that cannot reach the API does not spend the conversation's retry, then settles", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(),
      results: { plan: [PLAN], implement: [a.implement(9)], review: [ESCALATE(ask("technical", "Which cache?")), NETWORK_DOWN, { conversation: "settled", decision: "Use option one for bounded memory" }, APPROVE], fix: [a.adr()], "question-check": [SEND] },
    });
    const server = await fakeTelegram();
    w.deps.telegram = telegramChannel(new TelegramClient("SECRET", 42, server.url));
    const c = clock(w);
    try {
      await w.tick();
      const date = () => Math.floor((Date.now() + c.offset) / 1000) + 1;
      const u = { update_id: 1, message: { message_id: 1000, date: date(), chat: { id: 42 }, text: "Use option one" } };
      await w.scheduler.handleTelegramUpdate(u);
      await w.scheduler.confirmTelegramUpdate(u);
      await w.tick();
      expect(w.adapter.runs.filter((r) => r.conversation)).toHaveLength(1);
      expect(kinds(w, "stage-transient")).toEqual([expect.objectContaining({ stage: "review" })]);
      const claim = (await listClaims(w.paths))[0];
      expect(claim.state.conversation).toMatchObject({ retried: false });
      expect(claim.outage?.count).toBe(1);
      c.offset += 61_000;
      await w.tick();
      await expectSettled(w);
      expect(w.adapter.runs.filter((r) => r.conversation)).toHaveLength(2);
      expect(runsOf(w, "fix").at(-1)!.input.decision).toBe("Use option one for bounded memory");
      expect(w.mergeRequests).toEqual([9]);
    } finally {
      await server.close();
    }
  }, 180_000);

  it("an outage past its 24-hour ceiling counts a stage run's rejections as chain failures, alarms once, and releases with chain_error (AC-5)", async () => {
    let w!: ChainWorld;
    w = await chainWorld({ files: repoFiles(), results: { plan: [PLAN], implement: Array.from({ length: 12 }, () => NETWORK_DOWN) } });
    const c = clock(w);
    await w.tick();
    const c0 = (await listClaims(w.paths))[0];
    const outageSince = (hours: number) => new Date(Date.now() + c.offset - hours * 3600_000).toISOString();
    // Three hours in: the next rejection raises the alarm, once.
    const young = outageSince(3);
    await writeClaim(w.paths, { ...c0, outage: { since: young, count: 5, last: c0.outage!.last, retry_at: young, alarmed: false } });
    await w.tick();
    expect(serviceRecords(w).filter((r) => r.kind === "transient-outage-alarm")).toHaveLength(1);
    // A day on: past the ceiling the rejections count, and the alarm is not raised again.
    const old = outageSince(25);
    const c1 = (await listClaims(w.paths))[0];
    await writeClaim(w.paths, { ...c1, outage: { ...c1.outage!, since: old, retry_at: old } });
    for (let i = 0; i < 12 && !serviceRecords(w).some((r) => r.kind === "chain-error"); i++) {
      c.offset += 1801_000;
      await w.tick();
      const cl = (await listClaims(w.paths))[0];
      if (cl?.state.chainFailures) expect(cl.state.chainFailures.last.startsWith("outage past ceiling: ")).toBe(true);
    }
    const records = serviceRecords(w);
    expect(records.filter((r) => r.kind === "chain-error")).toHaveLength(1);
    expect(records.filter((r) => r.kind === "transient-outage-ceiling")).toHaveLength(1);
    expect(records.filter((r) => r.kind === "transient-outage-alarm")).toHaveLength(1);
    expect(w.notifications.filter((n) => n.gate === "infra")).toHaveLength(1);
    expect(w.adapter.ran.filter((r) => r === "implement").length).toBeGreaterThan(MAX_CHAIN_FAILURES);
  }, 180_000);
});
describe("end to end: a check failing outside the PR's scope waits for main (spec 060 AC-10)", () => {
  const FAILED = { status: "completed", conclusion: "failure" };
  const GREEN = { status: "completed", conclusion: "success" };
  const blockedRecord = (w: ChainWorld): BlockedRecord | null => (existsSync(join(w.paths.blocked, "7.json")) ? JSON.parse(readFileSync(join(w.paths.blocked, "7.json"), "utf8")) : null);
  const queued = (w: ChainWorld) => (existsSync(w.paths.findingsQueue) ? readFileSync(w.paths.findingsQueue, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const specFiles = { "specs/010-thing/spec.md": specOf() };
  const rest = () => ({ plan: [PLAN], review: [APPROVE, APPROVE] });

  it("main red on the same check: no fix, one finding, one comment, a record and no claim; after main is green the chain rebases, pushes and reaches review with nothing counted", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    // Spec 126 AC-6: issue #8's run records the claims as they stand while it holds the one slot, then asks, so it pauses
    // and gives the slot back without moving main.
    let during: Record<string, boolean> = {};
    const secondSpec = () => {
      during = { record7: blockedRecord(w) !== null, claim7: existsSync(join(w.paths.claims, "7.json")), claim8: existsSync(join(w.paths.claims, "8.json")) };
      return { verdict: "question", question: ask("technical", "Which cache?") };
    };
    w = await chainWorld({
      files: repoFiles({ spec: null }), second: { body: "Do the other thing." }, slots: 1,
      results: { ...rest(), spec: [a.spec(12, specFiles), secondSpec], "question-check": [SEND], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
    });
    /** The stages that ran for issue #7, whose branches are spec-7 and issue-7. */
    const ran7 = () => w.adapter.runs.filter((r) => /-7$/.test(r.branch)).map((r) => r.stage);
    w.setChecks(() => FAILED);
    await w.tick();

    expect(w.adapter.ran).toEqual(["spec"]);
    expect(await listClaims(w.paths)).toEqual([]);
    const rec = blockedRecord(w)!;
    expect(rec).toMatchObject({ issue: 7, pr: { number: 12 }, condition: { kind: "main_green", check: "test" }, state: { stage: "blocked", fixes: 0, specRescues: 0 } });
    expect(queued(w)).toHaveLength(1);
    expect(queued(w)[0].finding).toMatchObject({ what: "required check test fails on a spec PR for a cause outside its scope", where: expect.stringContaining("origin/main"), stops_pipeline: true });
    expect(w.comments.filter((c) => c.body.includes("outside its scope"))).toHaveLength(1);
    expect(w.comments[0].body).not.toContain("@");
    expect(w.notifications).toEqual([]);
    expect(w.labels.has("in-progress")).toBe(true);
    expect(w.prs.get(12)!.state).toBe("open");
    expect(w.rerequested).toEqual([]);

    // Main is still red: the slot #7 gave up goes to issue #8.
    const second = await w.tick();
    expect(second.claimed).toEqual([8]);
    expect(runsOf(w, "spec").map((r) => r.branch)).toEqual(["spec-7", "spec-8"]);
    expect(during).toEqual({ record7: true, claim7: false, claim8: true });
    expect(blockedRecord(w)).not.toBeNull();
    expect((await listClaims(w.paths)).map((c) => c.issue)).not.toContain(7);
    expect(ran7()).toEqual(["spec"]);

    // Main moves and the check is green there; the PR's old head is still red until it is rebased and pushed.
    const oldHead = rec.pr!.head_sha;
    const main = w.moveMain({ "fix.txt": "main is fixed\n" });
    w.setChecks((sha) => (sha === oldHead ? FAILED : GREEN));
    await w.tick();

    expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    expect(ran7()).toEqual(["spec", "review", "plan", "implement", "review"]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.mergeRequests).toEqual([12, 13]);
    expect(w.onMain("fix.txt")).toBe("main is fixed\n");
    // The review saw a head other than the one that failed: the PR was rebased onto main and pushed.
    expect(runsOf(w, "review")[0].input.pr?.head_sha).not.toBe(oldHead);
    expect(main).toHaveLength(40);
    const ledger = JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8"));
    expect(ledger).toMatchObject({ blocks: 1, specRescues: 0, rescues: 0 });
  }, 120_000);

  it("main green: one re-run, then the fix says the cause is outside the PR and the chain blocks on the named path until main changes it", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const spec = a.spec(12, specFiles);
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: { ...rest(), spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }], fix: [OUT_OF_SCOPE()], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
    });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    // The re-requested check reports as pending first; the chain waits for the next poll and reads it again.
    expect(w.adapter.ran).toEqual(["spec"]);
    expect(w.rerunFailedJobs).toEqual([500]);
    expect(w.rerequested).toEqual([]);
    await w.tick();

    expect(w.adapter.ran).toEqual(["spec", "fix"]);
    expect(w.rerunFailedJobs).toEqual([500]);
    expect(w.rerequested).toEqual([]);
    expect(runsOf(w, "fix")[0].input.fix_input).toContain("out_of_scope");
    expect(runsOf(w, "fix")[0].input.fix_input).toContain("A required check failed:\ntest\nFAIL tools/design-stage/test/render.test.ts");
    expect(blockedRecord(w)).toMatchObject({ condition: { kind: "paths", paths: [".github/workflows/ci.yml"] }, state: { fixes: 0, specRescues: 0, rescues: 0 } });
    expect(queued(w)).toHaveLength(1);
    expect(queued(w)[0].finding).toMatchObject({ where: ".github/workflows/ci.yml", evidence: expect.stringContaining("no Chromium") });
    expect(await listClaims(w.paths)).toEqual([]);

    // A main move that touches README.md does not resume it; one that touches the named file does.
    w.moveMain({ "README.md": "x\n" });
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec", "fix"]);
    expect(blockedRecord(w)).not.toBeNull();
    w.moveMain({ ".github/workflows/ci.yml": "name: ci\n" });
    await w.tick();
    expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    expect(w.adapter.ran).toEqual(["spec", "fix", "review", "plan", "implement", "review"]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.mergeRequests).toEqual([12, 13]);
    expect(w.onMain(".github/workflows/ci.yml")).toBe("name: ci\n");
    expect(JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8"))).toMatchObject({ blocks: 1, specRescues: 0 });
  }, 120_000);

  it("spec 101 AC-7: issue #116's record replayed: a flaky-looking failure is re-run, two verdict-less fixes and the rescue are returned by the block, and the resume past a conflict reaches review", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const withLine = (children: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n${children}`;
    const spec = a.spec(12, { ...specFiles, [PARENT]: withLine("- `specs/011-pr-line/spec.md`\n") });
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: {
        ...rest(), review: [APPROVE, APPROVE, APPROVE], spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }],
        fix: [UNCHANGED_WITH_FINDING, UNCHANGED_WITH_FINDING, OUT_OF_SCOPE(["tools/scheduler/test/loop.test.ts"], "tools/scheduler/test/loop.test.ts is a flaky test no file of this PR can change"), MERGE_MAIN_FIX(PARENT)],
        implement: [a.implement(13, { "a.txt": "pr 13\n" })],
      },
    });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec"]);
    expect(w.rerunFailedJobs).toEqual([500]);
    expect(w.rerequested).toEqual([]);
    for (let i = 0; i < 8 && !blockedRecord(w); i++) await w.tick();

    expect(w.adapter.ran).toEqual(["spec", "fix", "fix", "fix"]);
    expect(runsOf(w, "fix")[2].model).toBe(w.cfg.rescue_model);
    expect(runsOf(w, "fix")[0].input.fix_input).not.toContain("The previous fix run returned the head unchanged");
    expect(runsOf(w, "fix")[1].input.fix_input).toMatch(/^The previous fix run returned the head unchanged and no `out_of_scope` verdict\./);
    // Spec 566 AC-2: the first verdict-less fix returned the failed head unchanged, so that head's check was re-run once more.
    expect(w.rerunFailedJobs).toEqual([500, 500]);
    const rec = blockedRecord(w)!;
    expect(rec.state).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 0, blocked: { blocks: 1 } });
    expect(rec.state.history.filter((h) => h.endsWith("re-run requested once"))).toHaveLength(1);
    expect(rec.state.history.filter((h) => h === "fix returned the head unchanged without a verdict")).toHaveLength(2);
    expect(queued(w)[0].finding).toMatchObject({ where: "tools/scheduler/test/loop.test.ts" });

    // Main moves the parent's Children section and the named file: the block resumes, the rebase conflicts, the conflict fix runs.
    // Main also edits the bullet both sides share: a pure append next to the PR's would merge during the rebase (spec 201).
    w.moveMain({ [PARENT]: withLine("- `specs/012-main-line/spec.md`\n").replace("- `specs/010-thing/spec.md`", "- `specs/010-thing/spec.md` (amended)"), "tools/scheduler/test/loop.test.ts": "// fixed\n" });
    await w.tick();

    expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    expect(w.logs.some((r) => r.kind === "rebase-conflict-on-resume")).toBe(true);
    expect(w.adapter.ran).toEqual(["spec", "fix", "fix", "fix", "fix", "review", "review", "plan", "implement", "review"]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.mergeRequests).toEqual([12, 13]);
    expect(JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8"))).toMatchObject({ specRescues: 0, blocks: 1 });
  }, 180_000);

  it("with the block bound spent in the ledger, the verdict is counted as a fix and the fix loop runs with its bounds (2, then 3 for each of the two spec-track rescues)", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const spec = a.spec(12, specFiles);
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: { spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }], fix: Array.from({ length: 8 }, () => OUT_OF_SCOPE()) },
    });
    await writeLedger(w.paths, 7, { ...ledgerOf(initialChainState(7)), blocks: MAX_BLOCKS });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    await w.tick();
    // Each failed read of an unchanged head now goes to the fix.
    for (let i = 0; i < 24 && !w.labelLog.includes("+abandoned"); i++) await w.tick();

    expect(w.adapter.ran).toEqual(["spec", ...Array(8).fill("fix")]);
    expect(runsOf(w, "fix").map((r) => r.model === w.cfg.rescue_model)).toEqual([false, false, true, true, true, true, true, true]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.labelLog).toContain("+abandoned");
    expect(w.comments.at(-1)!.body).toContain("block bound reached");
  }, 120_000);

  it("spec 126 AC-7: with the block bound spent, a check also red on main is re-run once and then fixed, not blocked", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles({ spec: null }), results: { spec: [a.spec(12, specFiles)], fix: [a.fix({ "specs/010-thing/spec.md": addNote(specOf(), "Fixed.") })] } });
    await writeLedger(w.paths, 7, { ...ledgerOf(initialChainState(7)), blocks: MAX_BLOCKS });
    w.setChecks(() => FAILED);
    const noBlock = async () => {
      expect(blockedRecord(w)).toBeNull();
      expect(queued(w)).toEqual([]);
      expect(w.comments.filter((c) => c.body.includes("outside its scope"))).toEqual([]);
      expect(w.notifications.filter((n) => n.gate === "infra")).toEqual([]);
      expect((await listClaims(w.paths)).map((c) => c.issue)).toEqual([7]);
    };
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec"]);
    expect(w.rerunFailedJobs).toEqual([500]);
    await noBlock();

    // The re-run fails again: the fix runs, and the history says why the chain did not block.
    await w.tick();
    expect(w.adapter.ran.slice(0, 2)).toEqual(["spec", "fix"]);
    expect(runsOf(w, "fix")[0].input.fix_input).toContain("A required check failed:\ntest");
    await noBlock();
    const main = git(w.pair.repo, "rev-parse", "origin/main").trim();
    expect((await listClaims(w.paths))[0].state.history).toContain(`check test also fails on origin/main ${main}; block bound reached (${MAX_BLOCKS} blocks), so the fix runs`);
  }, 120_000);

  it("an issue-track fix that returns out_of_scope is ignored: counted as a fix, verify runs", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const implement = a.implement(9);
    w = await chainWorld({
      files: repoFiles(),
      results: { plan: [PLAN], implement: [(run: StageRun) => { const r = implement(run); bad = r.head_sha; return r; }], review: [APPROVE], fix: [OUT_OF_SCOPE(), a.fix({ "a.txt": "fixed\n" })] },
    });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    // Spec 424 AC-4: the first failure of the head is re-run and waited for; the second starts the fixes.
    expect(w.rerunFailedJobs).toHaveLength(1);
    await w.tick();
    // Spec 566 AC-2: the ignored out_of_scope fix returned the failed head unchanged, so the check is re-run once more before the next fix.
    expect(w.rerunFailedJobs).toHaveLength(2);
    await w.tick();

    expect(w.adapter.ran).toEqual(["plan", "implement", "fix", "fix", "review"]);
    expect(w.rerequested).toEqual([]);
    expect(blockedRecord(w)).toBeNull();
    expect(w.mergeRequests).toEqual([9]);
    expect(JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8")).history.some((h: string) => h.startsWith("out_of_scope ignored: "))).toBe(true);
  }, 120_000);
});

describe("end to end: a block on paths a fix named ends by age (spec 125 AC-7, AC-8)", () => {
  const FAILED = { status: "completed", conclusion: "failure" };
  const GREEN = { status: "completed", conclusion: "success" };
  const HOUR = 3_600_000;
  const record = (w: ChainWorld) => join(w.paths.blocked, "7.json");
  const blockedRecord = (w: ChainWorld): BlockedRecord | null => (existsSync(record(w)) ? JSON.parse(readFileSync(record(w), "utf8")) : null);
  const ledger = (w: ChainWorld) => JSON.parse(readFileSync(join(w.paths.escalations, "7.json"), "utf8"));
  const unblocked = (w: ChainWorld) => serviceRecords(w).filter((r) => r.kind === "unblocked");

  /** A spec-track chain driven to its first block: `test` fails on the PR's head, main is green, the re-run fails. */
  async function blockedWorld(fix: unknown[] = [OUT_OF_SCOPE()], before?: (w: ChainWorld) => Promise<void>) {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const spec = a.spec(12, { "specs/010-thing/spec.md": specOf() });
    /** The claim's chain state when each review run starts. */
    const atReview: Record<string, unknown>[] = [];
    const review = () => { atReview.push(JSON.parse(readFileSync(join(w.paths.claims, "7.json"), "utf8")).state); return APPROVE; };
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: { plan: [PLAN], review: [review, review], spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }], fix, implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
    });
    const clock = { offset: 0 };
    w.deps.now = () => new Date(Date.now() + clock.offset);
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await before?.(w);
    await w.tick();
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec", "fix"]);
    const rec = blockedRecord(w)!;
    expect(rec.condition).toMatchObject({ kind: "paths", paths: [".github/workflows/ci.yml"], source: "fix" });
    /** A tick `hours` after the block. */
    const tickAt = async (hours: number) => {
      clock.offset = Date.parse(rec.since) + hours * HOUR - Date.now();
      await w.tick();
    };
    return { w, rec, bad, tickAt, atReview };
  }
  const expectStillBlocked = async (w: ChainWorld) => {
    expect(blockedRecord(w)).not.toBeNull();
    expect(await listClaims(w.paths)).toEqual([]);
    expect(unblocked(w)).toEqual([]);
  };
  const expectReviewed = ({ w, bad, atReview }: { w: ChainWorld; bad: string; atReview: Record<string, unknown>[] }) => {
    expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    expect(w.adapter.ran).toEqual(["spec", "fix", "review", "plan", "implement", "review"]);
    expect(blockedRecord(w)).toBeNull();
    expect(runsOf(w, "review")[0].input.pr?.head_sha).not.toBe(bad);
    expect(atReview[0]).toMatchObject({ stage: "review", fixes: 0, specRescues: 0, blocked: { blocks: 1 } });
    expect(ledger(w)).toMatchObject({ specRescues: 0, blocks: 1 });
  };

  it("the issue's case: main is repaired in a file the fix did not name; nothing at 23 h, resumed by age at 24 h", async () => {
    const world = await blockedWorld();
    const { w, tickAt } = world;
    const main = w.moveMain({ "package.json": "{}\n" });
    await tickAt(23);
    await expectStillBlocked(w);
    await tickAt(24);
    expect(unblocked(w)).toEqual([expect.objectContaining({ issue: 7, main_sha: main, by: "age" })]);
    expectReviewed(world);
  }, 120_000);

  it("a change to the named file one hour after the block resumes on the next tick, with no by", async () => {
    const world = await blockedWorld();
    const { w, tickAt } = world;
    w.moveMain({ ".github/workflows/ci.yml": "name: ci\n" });
    await tickAt(1);
    expect(unblocked(w)).toHaveLength(1);
    expect(unblocked(w)[0]).not.toHaveProperty("by");
    expectReviewed(world);
  }, 120_000);

  it("20 h of downtime inside the wait: nothing at 24 h, resumed by age at 44 h", async () => {
    const from = Date.now() + HOUR;
    const world = await blockedWorld(undefined, (w) => recordDowntime(w.paths, { from: new Date(from).toISOString(), to: new Date(from + 20 * HOUR).toISOString(), reason: "sleep" }));
    const { w, tickAt } = world;
    w.moveMain({ "package.json": "{}\n" });
    await tickAt(24);
    await expectStillBlocked(w);
    await tickAt(44);
    expect(unblocked(w)).toEqual([expect.objectContaining({ by: "age" })]);
    expectReviewed(world);
  }, 120_000);

  it("the check still fails after the age resume: the next fix run is told the paths did not change, and blocks again on others", async () => {
    const { w, tickAt } = await blockedWorld([OUT_OF_SCOPE(), OUT_OF_SCOPE(["package.json"])]);
    // Only main's head is green: every head of the PR keeps failing.
    w.setChecks((sha) => (sha === git(w.pair.origin, "rev-parse", "main").trim() ? GREEN : FAILED));
    w.moveMain({ "README.md": "x\n" });
    await tickAt(24);
    for (let i = 0; i < 6 && !blockedRecord(w); i++) await w.tick();
    expect(w.adapter.ran).toEqual(["spec", "fix", "fix"]);
    const paragraph = AGED_PATHS_PARAGRAPH([".github/workflows/ci.yml"]);
    expect(runsOf(w, "fix")[0].input.fix_input).not.toContain("An earlier fix run on this PR");
    expect(runsOf(w, "fix")[1].input.fix_input).toContain(paragraph);
    const rec = blockedRecord(w)!;
    expect(rec.condition).toMatchObject({ paths: ["package.json"], source: "fix" });
    expect(rec.state).toMatchObject({ fixes: 0, blocked: { blocks: 2 } });
    expect(rec.state.blocked).not.toHaveProperty("agedPaths");
  }, 120_000);

  it("a record written without source, as the earlier code wrote it, resumes by age", async () => {
    const world = await blockedWorld();
    const { w, rec, tickAt } = world;
    const { source: _source, ...condition } = rec.condition as Extract<BlockedRecord["condition"], { kind: "paths" }>;
    writeFileSync(record(w), JSON.stringify({ ...rec, condition, state: { ...rec.state, blocked: { ...rec.state.blocked!, on: condition } } }));
    w.moveMain({ "package.json": "{}\n" });
    await tickAt(24);
    expect(unblocked(w)).toEqual([expect.objectContaining({ by: "age" })]);
    expectReviewed(world);
  }, 120_000);

  it("a main_green block 48 h old with main still red on its check is not resumed", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles({ spec: null }), results: { spec: [a.spec(12, { "specs/010-thing/spec.md": specOf() })] } });
    let offset = 0;
    w.deps.now = () => new Date(Date.now() + offset);
    w.setChecks(() => FAILED);
    await w.tick();
    expect(blockedRecord(w)!.condition.kind).toBe("main_green");
    offset = 48 * HOUR;
    await w.tick();
    await expectStillBlocked(w);
    expect(w.adapter.ran).toEqual(["spec"]);
  }, 120_000);

  it("a cause that is never cleared: three age resumes, then the fix loop, the rescue and abandonment (AC-7)", async () => {
    // Three verdicts that block, then the eight counted fixes of the bounds (2, then 3 for each of the two rescues).
    const { w, rec: first, tickAt } = await blockedWorld(Array.from({ length: 3 + 8 }, () => OUT_OF_SCOPE()));
    w.setChecks((sha) => (sha === git(w.pair.origin, "rev-parse", "main").trim() ? GREEN : FAILED));
    for (let n = 1; n <= MAX_BLOCKS; n++) {
      for (let i = 0; i < 6 && !blockedRecord(w); i++) await w.tick();
      expect(blockedRecord(w)!.state).toMatchObject({ fixes: 0, blocked: { blocks: n } });
      // 24 h after this block, whenever it was made.
      const since = Date.parse(blockedRecord(w)!.since);
      await tickAt((since - Date.parse(first.since)) / HOUR + 24);
      expect(unblocked(w)).toHaveLength(n);
    }
    for (let i = 0; i < 24 && !w.labelLog.includes("+abandoned"); i++) await w.tick();
    expect(unblocked(w).map((r) => r.by)).toEqual(["age", "age", "age"]);
    expect(w.adapter.ran).toEqual(["spec", ...Array(MAX_BLOCKS + 8).fill("fix")]);
    expect(w.labelLog).toContain("+abandoned");
    expect(w.comments.at(-1)!.body).toContain("block bound reached");
    expect(blockedRecord(w)).toBeNull();
    expect(await listClaims(w.paths)).toEqual([]);
  }, 180_000);
});

// ---------------------------------------------------------------------------------------------------------------
// Spec 229 AC-6: the failed check, the block's cause and its end are events; the end comes before the re-claim.

describe("end to end: a block ends while both slots are held, and the claim follows (spec 229 AC-6)", () => {
  const FAILED = { status: "completed", conclusion: "failure" };
  const GREEN = { status: "completed", conclusion: "success" };
  const CAUSE = "wasmi is yanked from crates.io; Cargo.lock pins it and the PR changes no lockfile";
  const eventsOf = (w: ChainWorld, kinds: string[]) => {
    const db = openIndex(w.paths);
    const rows = db.prepare(`SELECT kind, payload FROM events WHERE issue = 7 AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY at, rowid`).all(...kinds) as { kind: string; payload: string }[];
    db.close();
    return rows.map((r) => ({ ...JSON.parse(r.payload), ev: r.kind }));
  };
  const holder = (issue: number) => {
    const now = new Date().toISOString();
    return { ...{ issue, state: { ...initialChainState(issue), stage: "waiting" as const, postponedUntil: "2099-01-01T00:00:00Z" }, worktree: `/nonexistent/${issue}`, started_at: now, last_activity_at: now, run_id: null } };
  };

  it("records the failed check and step, the block's cause, the end on the tick main moves, and the claim when a slot frees", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const spec = a.spec(12, { "specs/010-thing/spec.md": specOf() });
    w = await chainWorld({
      files: repoFiles({ spec: null }), slots: 2,
      results: { plan: [PLAN], review: [APPROVE, APPROVE], spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }], fix: [OUT_OF_SCOPE(["Cargo.lock"], CAUSE)], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
    });
    w.setChecks((sha) => (sha === bad ? FAILED : GREEN));
    await w.tick();
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec", "fix"]);
    const rec = JSON.parse(readFileSync(join(w.paths.blocked, "7.json"), "utf8")) as BlockedRecord;
    expect(rec.condition).toMatchObject({ kind: "paths", paths: ["Cargo.lock"] });

    const started = eventsOf(w, ["chain.transition", "block.started"]);
    expect(started.find((e) => e.ev === "chain.transition" && e.from === "verify" && e.to === "fix")).toMatchObject({ event: "checks", failed_checks: ["test"], failed_step: "Run sdk/rust/check.sh" });
    expect(started.find((e) => e.ev === "block.started")).toMatchObject({
      reason: "paths", kind: "paths", paths: ["Cargo.lock"], source: "fix", check: "test", cause: CAUSE,
      ends_when: "main changes a file equal to or under one of the paths, or 24 hours of scheduler running time pass",
    });

    // Both slots are held by other chains; main's head moves with a change to Cargo.lock.
    await writeClaim(w.paths, holder(98));
    await writeClaim(w.paths, holder(99));
    w.moveMain({ "Cargo.lock": "fixed\n" });
    await w.tick();
    const ended = eventsOf(w, ["block.ended", "issue.claimed"]).filter((e) => e.ev === "block.ended");
    expect(ended).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(w.paths.blocked, "7.json"), "utf8")).ended).toBeTruthy();
    expect((await listClaims(w.paths)).map((c) => c.issue)).not.toContain(7);
    expect(w.adapter.ran).toEqual(["spec", "fix"]);
    await w.tick();
    expect(existsSync(join(w.paths.blocked, "7.json"))).toBe(true);

    // One slot frees: the claim follows, with no second block.ended, and the chain verifies again.
    await removeClaim(w.paths, 99);
    await w.tick();
    const after = eventsOf(w, ["block.ended", "issue.claimed"]);
    expect(after.filter((e) => e.ev === "block.ended")).toHaveLength(1);
    expect(after.at(-1)!.ev).toBe("issue.claimed");
    expect(serviceRecords(w).filter((r) => r.kind === "unblocked")).toHaveLength(1);
    expect(existsSync(join(w.paths.blocked, "7.json"))).toBe(false);
    expect(w.adapter.ran.slice(0, 3)).toEqual(["spec", "fix", "review"]);
  }, 120_000);
});

// ---------------------------------------------------------------------------------------------------------------
// Spec 344 section 5: a run that met a limit or never started costs the chain nothing.

describe("end to end: a limited or unstarted run costs the chain nothing (spec 344)", () => {
  it("a security review limited twice with rescue, re-plan and spec revision spent keeps its PR and merges once approved", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    const plan = { ...PLAN, tasks: [{ id: "T1", description: "d", files: ["a.txt", "agents/x.md"] }] };
    w = await chainWorld({
      files: repoFiles({ spec: specOf(["agents/x.md"]) }),
      results: { plan: [plan], implement: [a.implement(9, { "a.txt": "pr 9\n", "agents/x.md": "x\n" })], review: [APPROVE, CHATGPT_LIMITED, CHATGPT_LIMITED, APPROVE] },
    });
    const fake = w.deps.adapterFor("claude");
    w.deps.adapterFor = (harness) => (harness === "pi" ? { ...fake, quotaHarness: "pi" } : fake);
    w.deps.stages.review = { ...w.deps.stages.review, model: "openai/gpt-6.1-sol", harness: "pi", fallback: undefined };
    let offset = 0;
    w.deps.now = () => new Date(Date.now() + offset);
    await w.tick();
    const spent = { rescues: 1, specRescues: 1, replans: 1, specRevisions: 1 };
    const waiting = (await listClaims(w.paths))[0];
    expect(waiting.state).toMatchObject({ stage: "waiting", resumeStage: "review" });
    await writeClaim(w.paths, { ...waiting, state: { ...waiting.state, ...spent } });
    offset += 16 * 60_000;
    await w.tick();
    const again = (await listClaims(w.paths))[0];
    expect(again.state).toMatchObject({ stage: "waiting", resumeStage: "review", attempt: waiting.state.attempt, history: waiting.state.history, ...spent });
    expect(w.mergeRequests).toEqual([]);
    expect(w.prs.get(9)?.state).toBe("open");
    offset += 31 * 60_000;
    await w.tick();
    await expectSettled(w);
    expect(runsOf(w, "review").map((r) => r.profile)).toEqual(["backend", "security", "security", "security"]);
    expect(w.mergeRequests).toEqual([9]);
  }, 180_000);

  it("an implement run that never starts twice then succeeds spends no attempt or rescue and is one outage", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files: repoFiles(), results: { plan: [PLAN], implement: [NEVER_STARTS, NEVER_STARTS, a.implement(9)], review: [APPROVE] } });
    let offset = 0;
    w.deps.now = () => new Date(Date.now() + offset);
    await w.tick();
    offset += 61_000;
    await w.tick();
    const claim = (await listClaims(w.paths))[0];
    expect(claim.state).toMatchObject({ stage: "implement", attempt: 1, rescues: 0 });
    offset += 121_000;
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "implement", "implement", "implement", "review"]);
    expect(kinds(w, "stage-not-started")).toHaveLength(2);
    expect(kinds(w, "stage").filter((r) => r.stage === "implement").map((r) => r.attempt)).toEqual([1, 1, 1]);
    expect(serviceRecords(w).filter((r) => r.kind === "transient-outage")).toHaveLength(1);
    expect(serviceRecords(w).filter((r) => r.kind === "transient-outage-over")).toHaveLength(1);
    expect(w.mergeRequests).toEqual([9]);
  }, 180_000);
});

describe("end to end: a stale result on main is re-tested before the PR's failed jobs are re-run (spec 398 AC-7)", () => {
  const FAILED = { status: "completed", conclusion: "failure" };
  const GREEN = { status: "completed", conclusion: "success" };
  const blockedRecord = (w: ChainWorld): BlockedRecord | null => (existsSync(join(w.paths.blocked, "7.json")) ? JSON.parse(readFileSync(join(w.paths.blocked, "7.json"), "utf8")) : null);
  const specFiles = { "specs/010-thing/spec.md": specOf() };
  const MAIN_RUN = 600;
  /** A spec-track chain whose PR's `test` failed while the one `test` run on main's head is green and 48 hours old. */
  const staleWorld = async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    let bad = "";
    const spec = a.spec(12, specFiles);
    w = await chainWorld({
      files: repoFiles({ spec: null }),
      results: { plan: [PLAN], review: [APPROVE, APPROVE], spec: [(run: StageRun) => { const r = spec(run); bad = r.head_sha; return r; }], fix: [OUT_OF_SCOPE()], implement: [a.implement(13, { "a.txt": "pr 13\n" })] },
    });
    const mainSha = git(w.pair.origin, "rev-parse", "main").trim();
    const old = () => new Date(Date.now() - 48 * 3_600_000).toISOString();
    const mainReports = (r: { status: string; conclusion: string | null; completed_at?: string | null }) =>
      w.setChecks((sha) => (sha === bad ? FAILED : sha === mainSha ? r : GREEN));
    w.setMainRun(77, MAIN_RUN);
    mainReports({ ...GREEN, completed_at: old() });
    return { w, mainSha, mainReports, old };
  };

  it("one re-run of main's run, a wait while it runs, and a block on main_green with no fix when it fails", async () => {
    const { w, mainSha, mainReports } = await staleWorld();
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec"]);
    expect(w.reruns).toEqual([MAIN_RUN]);
    expect(w.rerunFailedJobs).toEqual([]);
    expect(w.writes().filter((x) => x.includes("rerun-failed-jobs"))).toEqual([]);
    expect((await listClaims(w.paths))[0].state).toMatchObject({ stage: "verify", mainRetest: { asked: mainSha } });

    mainReports({ status: "in_progress", conclusion: null });
    await w.tick();
    expect(w.reruns).toEqual([MAIN_RUN]);
    expect(w.rerunFailedJobs).toEqual([]);
    expect(w.adapter.ran).toEqual(["spec"]);

    mainReports({ ...FAILED, completed_at: new Date().toISOString() });
    await w.tick();
    expect(w.adapter.ran).toEqual(["spec"]);
    expect(w.rerunFailedJobs).toEqual([]);
    expect(w.reruns).toEqual([MAIN_RUN]);
    expect(blockedRecord(w)).toMatchObject({ condition: { kind: "main_green", check: "test" }, state: { fixes: 0 } });
  }, 120_000);

  it("main's re-run green: the PR's failed jobs are re-run once, and main's run is not", async () => {
    const { w, mainReports } = await staleWorld();
    await w.tick();
    expect(w.reruns).toEqual([MAIN_RUN]);
    mainReports({ ...GREEN, completed_at: new Date().toISOString() });
    await w.tick();
    expect(w.rerunFailedJobs).toEqual([500]);
    expect(w.reruns).toEqual([MAIN_RUN]);
    expect(w.adapter.ran).toEqual(["spec"]);
  }, 120_000);

  it("main's run refused with 403: logged, the PR's failed jobs are re-run next, and main's rerun URL is requested once in all", async () => {
    const { w } = await staleWorld();
    w.setRerunStatus(403);
    await w.tick();
    expect(w.logs.filter((r) => r.kind === "main-retest-refused")).toEqual([expect.objectContaining({ reason: "not re-runnable", check: "test", run_id: MAIN_RUN })]);
    await w.tick();
    expect(w.rerunFailedJobs).toEqual([500]);
    expect(w.reruns).toEqual([MAIN_RUN]);
    expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
  }, 120_000);
});
