import { PROBE } from './helpers/probe-file.ts';
import { TelegramClient } from '../src/telegram/client.ts';
import { telegramChannel } from '../src/telegram/channel.ts';
import { fakeTelegram } from './helpers/fake-telegram.ts';
import { emptyTelegram, listPaused, type PausedRecord } from '../src/state/paused.ts';
import { completePause } from "../src/chain/driver.ts";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Adapter, StageRun } from "../src/adapters/types.ts";
import { descriptionFixText, initialChainState, ledgerOf, transition } from "../src/chain/machine.ts";
import { applyActions, CHARTER_REVERT_LINE, CLOSING_KEYWORD, KEEP_CR_APPLY, designTop, launchOutlook, step, type DriverDeps } from "../src/chain/driver.ts";
import { agentsDir } from "../src/config.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { statePaths } from "../src/state/paths.ts";
import { readLedger, writeLedger } from "../src/state/ledger.ts";
import { appendQuestionLog } from "../src/state/questions.ts";
import type { Question } from "../src/types.ts";
import type { Route } from "./helpers/mock-github.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { observeRun, readBook } from "../src/quota/book.ts";
import { piAdapter } from "../src/adapters/pi.ts";
import { validate } from "../src/schema/validate.ts";
import { git, repoPair, withTopDesign } from "./helpers/repo-pair.ts";
import { script, events, spec, addNote, type Scripted, type RouteOver, ghRoutes, setup, plan, settled, outside, approve, conflicting, steps, Q, at, writes, inputOf, commitIn, head, branchIn, ledgerFile, logEvents, onSpec7, prBehindMain, mergeMainResolved, strayBranch, deletingRoutes, strayComment, watchMerges } from "./helpers/driver-harness.ts";

describe('Telegram pause and conversation protection',()=>{
 const q:Question={kind:'product',question:'Which layout?',options:[{label:'second',cost:'none'}],recommendation:'second'};
 function pausing():PausedRecord{return {issue:7,phase:'pausing',nonce:'nonce',state:initialChainState(7),question:q,asking_stage:'plan',question_comment_id:null,asked_at:null,reminded:false,answer:null,reply_comment_id:null,telegram:emptyTelegram()};}
 it('posts the record then sends once, and a pausing record with a message id is not resent',async()=>{
  const {deps,paths,gh}=await setup(()=>({}));const server=await fakeTelegram();deps.telegram=telegramChannel(new TelegramClient('SECRET',42,server.url));try{
   await completePause(deps,pausing());const [r]=await listPaused(paths);expect(r.telegram?.message_id).toBe(1);expect(r.telegram?.sent).toBe(true);expect(gh.calls.find(c=>c.method==='POST'&&c.url.endsWith('/comments'))?.body).toEqual({body:expect.stringContaining('asked on Telegram')});await completePause(deps,{...r,phase:'pausing'});expect(server.sent).toHaveLength(1);
  }finally{await server.close();}
 },30000);
 it('completes a pause even when Telegram fails, retaining the retry state',async()=>{
  const {deps,paths}=await setup(()=>({}));const server=await fakeTelegram();deps.telegram=telegramChannel(new TelegramClient('SECRET',42,server.url));try{server.fail('sendMessage',500);await completePause(deps,pausing());const [r]=await listPaused(paths);expect(r.phase).toBe('paused');expect(r.telegram?.send_failures).toBe(1);expect(r.telegram?.sent).toBe(false);}finally{await server.close();}
 },30000);
 it('reverts a conversation write while preserving the work already present when it asked',async()=>{
  const {deps,claim}=await setup(()=>({plan:[(run:StageRun)=>{writeFileSync(join(run.worktree,'a.txt'),'forbidden\n');return {conversation:'settled',decision:'second'};}]}));
  writeFileSync(join(claim.worktree,'a.txt'),'kept\n');writeFileSync(join(claim.worktree,'untracked.txt'),'kept untracked\n');
  const paused={...claim.state,stage:'paused' as const,question:q,askingStage:'plan' as const,resumeSession:{harness:'fake' as const,model:'m',session_id:'s',worktree:claim.worktree}};
  claim.state=transition(paused,{type:'answered',answer:'second',questionId:1}).state;
  const r=await step(deps,claim);expect(r.claim.state.conversation?.retried).toBe(true);expect(r.claim.state.rescues).toBe(0);expect(readFileSync(join(claim.worktree,'a.txt'),'utf8')).toBe('kept\n');expect(readFileSync(join(claim.worktree,'untracked.txt'),'utf8')).toBe('kept untracked\n');
 },30000);
  it('restores an untracked file of non-UTF-8 bytes that a conversation turn found there (spec 415 AC-6)',async()=>{
  const {deps,claim}=await setup(()=>({plan:[(run:StageRun)=>{writeFileSync(join(run.worktree,'a.txt'),'forbidden\n');return {conversation:'settled',decision:'second'};}]}));
  writeFileSync(join(claim.worktree,'a.txt'),'kept\n');writeFileSync(join(claim.worktree,'probe.dat'),PROBE);
  const paused={...claim.state,stage:'paused' as const,question:q,askingStage:'plan' as const,resumeSession:{harness:'fake' as const,model:'m',session_id:'s',worktree:claim.worktree}};
  claim.state=transition(paused,{type:'answered',answer:'second',questionId:1}).state;
  const r=await step(deps,claim);expect(r.claim.state.conversation?.retried).toBe(true);expect(readFileSync(join(claim.worktree,'a.txt'),'utf8')).toBe('kept\n');expect(readFileSync(join(claim.worktree,'probe.dat')).equals(PROBE)).toBe(true);
 },30000);
});
describe("driver: final review cycle 2", () => {
  it("a spec-PR fix recording answer #556 fails when only #555's mark, from an earlier commit, is on the PR; its own #556 mark passes (TI1)", async () => {
    for (const [mark, ok] of [[555, false], [556, true]] as const) {
      let wt = "";
      const t = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: commitIn(run.worktree, { "specs/010-thing/spec.md": addNote(spec, `Use lru (maintainer answer, question #${mark}).`) }, "fix"), addressed: [] })] }),
        (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: () => head(wt) } } }), (_p, w) => {
          wt = w;
          git(w, "checkout", "-q", "-b", "spec-7");
          commitIn(w, { "docs/product-spec.md": "# Product\n\nLocal only (maintainer answer, question #555).\n" }, "record 555");
          git(w, "push", "-q", "-u", "origin", "spec-7");
        });
      const c = at(t.claim, {
        stage: "fix", track: "spec", pr: { number: 12, head_sha: t.sha }, answerQuestionId: 556, answerQuestionIds: [555, 556], answerKind: "product", recordIds: [556], recordKind: "technical",
        pendingFixInput: "Record the decision.",
      });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      // Past the mark check (the fixture's parent design then fails the spec-PR scope, which is not under test here).
      if (ok) {
        expect(r.claim.state.history.some((h) => h.includes("answer not marked"))).toBe(false);
        expect(r.claim.state).toMatchObject({ recordIds: [], answerKind: "product" });
      }
      else expect(r.claim.state.history).toContain("fix attempt 1 failed: result: answer not marked");
    }
  }, 60_000);

  it("a spec stage with two answers to record must mark both (TI1)", async () => {
    for (const [text, ok] of [["Use a (maintainer answer, question #555).", false], ["Use a (maintainer answer, question #555); local (maintainer answer, question #556).", true]] as const) {
      let wt = "";
      const t = await setup(() => ({ spec: [(run: StageRun) => ({ verdict: "revised", spec_path: "specs/010-thing/spec.md", pr_number: 12, head_sha: commitIn(run.worktree, { "specs/010-thing/spec.md": addNote(spec, text) }) })] }),
        (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; });
      const c = at(t.claim, { stage: "spec", track: "spec", specMode: "write", answer: "Question #555: a\n\nQuestion #556: local", answerQuestionId: 556, answerQuestionIds: [555, 556], answerKind: "product", recordIds: [555, 556], recordKind: "product" });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      if (ok) expect(r.claim.state.recordIds).toEqual([]);
      else expect(r.claim.state.history).toContain("spec attempt 1 failed: result: answer not marked");
    }
  }, 60_000);

  it("the question check of a decide-mode new blocker gets the question sent back and its reasoning (CM2)", async () => {
    const { deps, claim, paths } = await setup(() => ({ "question-check": [{ verdict: "decide_yourself", reasoning: "same question" }] }));
    const c = at(claim, { stage: "question-check", question: { ...Q, question: "Which index?", new_blocker: true }, askingStage: "plan", decideInput: "pick a", decidedQuestion: Q, decideReturns: 1 });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(inputOf(paths, "7-question-check-").decide_input).toBe("Sent back earlier for the asking stage to decide: Which store?\nIt decides the schema.\nThe reasoning given: pick a");
  }, 60_000);

  it("a transition that goes through resets the chain-failure count (Tm3)", async () => {
    const { deps, claim, paths } = await setup(() => ({ plan: [plan] }));
    const c = at(claim, { stage: "plan", chainFailures: { count: 2, last: "boom" } });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state).toMatchObject({ stage: "implement", chainFailures: null });
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8")).chainFailures).toBeNull();
  }, 60_000);

  it("an abandonment carries an unrecorded answer into the fresh ledger (Tm4)", async () => {
    const pending = { ids: [555], kind: "product" as const, text: "Question #555: yes" };
    const { deps, claim, paths } = await setup(() => ({ fix: [] }));
    const c = at(claim, { stage: "fix", track: "spec", pr: null, rescues: 1, replans: 1, specRevisions: 1, specRescues: 2, pendingFixInput: "x", pendingAnswer: pending });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(readdirSync(paths.escalations).some((f) => f.startsWith("7.abandoned-"))).toBe(true);
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8"))).toMatchObject({ rescues: 0, replans: 0, history: [], pendingAnswer: pending });
  }, 60_000);
  it("an abandonment carries prMerged into the fresh ledger with no answer to record (spec 493 AC-3)", async () => {
    const { deps, claim, paths } = await setup(() => ({ fix: [] }));
    const c = at(claim, { stage: "fix", track: "spec", pr: null, rescues: 1, replans: 1, specRevisions: 1, specRescues: 2, pendingFixInput: "x", pendingAnswer: null, prMerged: true });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(readdirSync(paths.escalations).some((f) => f.startsWith("7.abandoned-"))).toBe(true);
    expect(JSON.parse(readFileSync(ledgerFile(paths), "utf8"))).toMatchObject({ rescues: 0, replans: 0, history: [], prMerged: true });
  }, 60_000);
});
describe("driver: a branch left on origin by a failed attempt (final review T2)", () => {
  /** Pushes a commit to issue-7 on origin from a scratch clone, as an implement that failed after its push would. */
  function leaveStaleBranch(pair: ReturnType<typeof repoPair>): void {
    const scratch = join(pair.root, "stale-clone");
    git(pair.root, "clone", "-q", pair.origin, scratch);
    git(scratch, "checkout", "-q", "-b", "issue-7");
    writeFileSync(join(scratch, "stale.txt"), "stale attempt\n");
    git(scratch, "add", "stale.txt");
    git(scratch, "commit", "-q", "-m", "stale attempt");
    git(scratch, "push", "-q", "origin", "issue-7");
  }
  const originHas = (pair: ReturnType<typeof repoPair>, branch: string) => git(pair.origin, "branch", "--list", branch).trim() !== "";

  it("saves the stale branch as a patch, closes its open PR with a comment and deletes it before a stage with no PR runs", async () => {
    let pair!: ReturnType<typeof repoPair>;
    const routes = (sha: string): Route[] => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.get("head") === "o:issue-7" && url.searchParams.get("state") === "open" ? [{ number: 9 }] : [] }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(pair.origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
      ...ghRoutes(sha),
    ];
    const t = await setup(() => ({ implement: [] }), routes, (p) => { pair = p; leaveStaleBranch(p); });
    const { deps, claim, gh, paths, adapter } = t;
    const c = at(claim, { stage: "implement", plan: plan as never });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(adapter.heads).toEqual(["issue-7"]);
    expect(git(claim.worktree, "rev-parse", "HEAD").trim()).toBe(git(pair.repo, "rev-parse", "origin/main").trim());
    expect(originHas(pair, "issue-7")).toBe(false);
    const writes = gh.calls.filter((call) => call.method !== "GET").map((call) => `${call.method} ${call.url}`);
    const close = writes.indexOf("PATCH /repos/o/r/pulls/9");
    expect(writes.indexOf("POST /repos/o/r/issues/9/comments")).toBeLessThan(close);
    expect(close).toBeLessThan(writes.indexOf("DELETE /repos/o/r/git/refs/heads/issue-7"));
    expect(gh.calls.find((call) => call.method === "PATCH" && call.url === "/repos/o/r/pulls/9")?.body).toEqual({ state: "closed" });
    const saved = readdirSync(paths.patches).filter((f) => f.includes("stale-branch"));
    expect(saved).toHaveLength(1);
    expect(readFileSync(join(paths.patches, saved[0]), "utf8")).toContain("stale attempt");
  }, 60_000);

  it("asks GitHub nothing when origin has no such branch", async () => {
    const { deps, claim, gh, paths } = await setup(() => ({ implement: [] }));
    const c = at(claim, { stage: "implement", plan: plan as never });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(gh.calls.some((call) => (call.url.startsWith("/repos/o/r/pulls?") && call.url.includes("head=")) || call.url.includes("/git/refs/heads/"))).toBe(false);
  }, 60_000);

  it("drops a stale spec-7 the same way before the spec stage runs (re-claim after a release)", async () => {
    let pair!: ReturnType<typeof repoPair>;
    const routes = (sha: string): Route[] => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [] }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(pair.origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
      ...ghRoutes(sha),
    ];
    const t = await setup(() => ({ spec: [] }), routes, (p) => {
      pair = p;
      const scratch = join(p.root, "stale-spec");
      git(p.root, "clone", "-q", p.origin, scratch);
      git(scratch, "push", "-q", "origin", "HEAD:refs/heads/spec-7");
    });
    const c = at(t.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(t.adapter.heads).toEqual(["spec-7"]);
    expect(originHas(pair, "spec-7")).toBe(false);
    // Spec 284 AC-1: a branch with nothing origin/main lacks and no open PR records nothing.
    expect((await readClaim(t.paths, 7))!.state.droppedWork).toEqual([]);
    expect((await readLedger(t.paths, 7))?.droppedWork).toBeUndefined();
  }, 60_000);

  describe("spec 284: earlier_answers (AC-4)", () => {
    const log = (paths: Parameters<typeof appendQuestionLog>[0], id: number, over: Record<string, unknown> = {}) => appendQuestionLog(paths, { issue: 7, at: `2026-12-0${(id % 9) + 1}T00:00:00Z`, event: "answered", asking_stage: "plan", question_comment_id: id, reply_comment_id: id + 1, answer: `answer ${id}`, question: { ...Q, question: `Question\n${id}?` }, ...over } as never);
    it("lists the issue's answered questions that the chain does not hold, with kinds, cuts and the ten newest", async () => {
      const t = await setup(() => ({ plan: [] }));
      await log(t.paths, 100, { question: { ...Q, kind: "capability", question: "Which branch?" }, answer: "line one\nline two" });
      await log(t.paths, 102, { question: { ...Q, kind: "technical" } });
      await log(t.paths, 104, { question: undefined });
      await log(t.paths, 106, { question: { ...Q, kind: "product", protected_change: true } });
      await log(t.paths, 108, { answer: "x".repeat(4100) });
      await log(t.paths, 110, { answer: "y".repeat(4100), reply_comment_id: undefined });
      await log(t.paths, 112);
      await appendQuestionLog(t.paths, { issue: 8, at: "2026-12-01T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 900, answer: "other issue" } as never);
      const c = at(t.claim, { stage: "plan", answerQuestionIds: [112] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const text = inputOf(t.paths, "7-plan-").earlier_answers!;
      expect(text).toContain("#100 (capability, answered 2026-12-02T00:00:00Z): Question: Which branch? Answer: line one\nline two");
      expect(text).toContain("#102 (technical, answered ");
      expect(text).toContain("#104 (unknown, answered ");
      expect(text).toContain("Question: (not logged)");
      expect(text).toContain("#106 (product, protected change, answered ");
      expect(text).toContain("Question: Question 108? Answer: " + "x".repeat(4000) + " [cut; the rest is in reply comment #109 on the issue]");
      expect(text).toContain("y".repeat(4000) + " [cut]");
      expect(text).not.toContain("#112");
      expect(text).not.toContain("#900");
      expect(text.indexOf("#100")).toBeLessThan(text.indexOf("#102"));
      expect(text).not.toContain("older answers");
    }, 60_000);
    it("gives the newest ten with a first line naming the older ones, and nothing to a fix", async () => {
      const t = await setup(() => ({ plan: [], fix: [] }));
      for (let i = 0; i < 11; i++) await log(t.paths, 200 + i * 2);
      const c = at(t.claim, { stage: "plan" });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const text = inputOf(t.paths, "7-plan-").earlier_answers!;
      expect(text.split("\n")[0]).toBe("(1 older answers are not shown; the issue's comments hold them.)");
      expect(text).not.toContain("#200 ");
      expect(text).toContain("#202 ");
      expect(text).toContain("#220 ");
    }, 60_000);
    it("is absent with no entry", async () => {
      const t = await setup(() => ({ plan: [] }));
      const c = at(t.claim, { stage: "plan" });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-plan-").earlier_answers).toBeUndefined();
    }, 60_000);
  });

  describe("spec 284: the cleanup records what it drops (AC-1, AC-3)", () => {
    const routesWith = (state: { pair?: ReturnType<typeof repoPair> }, prs: number[], over: Route[] = []) => (sha: string): Route[] => [
      ...over,
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.get("head") === "o:issue-7" && url.searchParams.get("state") === "open" ? prs.map((number) => ({ number })) : [] }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(state.pair!.origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
      ...ghRoutes(sha),
    ];
    const stale = (state: { pair?: ReturnType<typeof repoPair> }) => (p: ReturnType<typeof repoPair>) => { state.pair = p; leaveStaleBranch(p); };

    it("records an entry with the PR, the head and the patch, and tells the stage in held_work", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ implement: [] }), routesWith(state, [9]), stale(state));
      const staleHead = git(state.pair!.origin, "rev-parse", "refs/heads/issue-7").trim();
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const saved = readdirSync(t.paths.patches).filter((f) => f.includes("stale-branch"));
      const entry = (await readClaim(t.paths, 7))!.state.droppedWork;
      expect(entry).toHaveLength(1);
      expect(entry[0]).toMatchObject({ branch: "issue-7", head: staleHead, prs: [9] });
      expect(entry[0].patch).toContain(saved[0]);
      expect((await readLedger(t.paths, 7))!.droppedWork).toEqual(entry);
      const text = inputOf(t.paths, "7-implement-").held_work!;
      expect(text).toContain(`An earlier run left issue-7 at ${staleHead} on origin, and the scheduler's cleanup dropped it on ${entry[0].at}. It closed PR #9 from it; the commits stay on origin at refs/pull/9/head. Its commits are saved as a patch at ${entry[0].patch} on this machine.`);
      expect(text).toContain("This is work of this issue from an attempt that failed or a chain that was abandoned. Read it as reference where your plan or task covers the same ground; the history says what failed.");
    }, 60_000);

    it("records an entry with a patch and no PR, and says so when no patch was saved", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ implement: [] }), routesWith(state, []), stale(state));
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const [entry] = (await readClaim(t.paths, 7))!.state.droppedWork;
      expect(entry).toMatchObject({ branch: "issue-7", prs: [] });
      expect(entry.patch).toEqual(expect.stringContaining("stale-branch"));
      expect(inputOf(t.paths, "7-implement-").held_work).not.toContain("It closed PR");
    }, 60_000);

    it("a failed lookup of the open PRs records prs: [] and a refused closing leaves the entry in the claim file and the ledger", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ implement: [] }), routesWith(state, [9], [{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => url.searchParams.get("head") === "o:issue-7" ? { status: 500, body: { message: "boom" } } : { body: [] } }]), stale(state));
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect((await readClaim(t.paths, 7))!.state.droppedWork).toMatchObject([{ branch: "issue-7", prs: [] }]);

      const state2: { pair?: ReturnType<typeof repoPair> } = {};
      const refuse: Route = { method: "PATCH", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ status: 500, body: { message: "no" } }) };
      const t2 = await setup(() => ({ implement: [] }), routesWith(state2, [9], [refuse]), stale(state2));
      const c2 = at(t2.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t2.paths, c2);
      await step(t2.deps, c2).catch(() => undefined);
      expect((await readClaim(t2.paths, 7))!.state.droppedWork).toMatchObject([{ branch: "issue-7", prs: [9] }]);
      expect((await readLedger(t2.paths, 7))!.droppedWork).toMatchObject([{ branch: "issue-7", prs: [9] }]);
    }, 120_000);

    it("names no dropped work of another branch, beside a PR bound, or beside a kept hold on the chain's branch", async () => {
      const entry = (branch: string) => ({ branch, head: "a".repeat(40), prs: [9], patch: "/p", at: "2026-12-01T00:00:00.000Z" });
      const t = await setup(() => ({ implement: [] }));
      const c = at(t.claim, { stage: "implement", plan: plan as never, droppedWork: [entry("spec-7")] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-implement-").held_work).toBeUndefined();

      // A PR bound: the entry is on the chain's branch and is still not named.
      const t2 = await setup(() => ({ implement: [] }));
      const c2 = at(t2.claim, { stage: "implement", plan: plan as never, pr: { number: 12, head_sha: t2.sha }, droppedWork: [entry("issue-7")] });
      await writeClaim(t2.paths, c2);
      await step(t2.deps, c2);
      expect(inputOf(t2.paths, "7-implement-").held_work).toBeUndefined();

      // A hold kept at the worktree's HEAD: today's text, no dropped work.
      const t3 = await setup(() => ({ implement: [] }));
      const heldHead = head(t3.claim.worktree);
      const c3 = at(t3.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: heldHead }], droppedWork: [entry("issue-7")] });
      await writeClaim(t3.paths, c3);
      await step(t3.deps, c3);
      const kept = inputOf(t3.paths, "7-implement-").held_work!;
      expect(kept).toContain(`Branch issue-7 is at ${heldHead}`);
      expect(kept).not.toContain("An earlier run left");
    }, 120_000);

    it("tells a plan stage the issue-<n> closing line", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ plan: [] }), routesWith(state, [9]), stale(state));
      const c = at(t.claim, { stage: "plan" });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const text = inputOf(t.paths, "7-plan-").held_work!;
      expect(text).toContain("An earlier run left issue-7 at ");
      expect(text).toContain("This is work of this issue from an attempt that failed or a chain that was abandoned.");
    }, 60_000);

    it("one entry after the same head is dropped twice, three entries after four drops of different heads (AC-1)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ implement: [] }), routesWith(state, []), stale(state));
      const scratch = join(state.pair!.root, "stale-clone");
      let prior = [] as never[];
      const heads: string[] = [];
      const drop = async () => {
        const c = at(t.claim, { stage: "implement", plan: plan as never, droppedWork: prior });
        await writeClaim(t.paths, c);
        await step(t.deps, c);
        prior = (await readClaim(t.paths, 7))!.state.droppedWork as never[];
      };
      await drop();
      heads.push(git(scratch, "rev-parse", "HEAD").trim());
      expect(prior).toHaveLength(1);
      git(scratch, "push", "-q", "origin", "issue-7");
      await drop();
      expect(prior).toHaveLength(1);
      for (let i = 0; i < 3; i++) {
        writeFileSync(join(scratch, `more-${i}.txt`), `${i}\n`);
        git(scratch, "add", ".");
        git(scratch, "commit", "-q", "-m", `more ${i}`);
        heads.push(git(scratch, "rev-parse", "HEAD").trim());
        git(scratch, "push", "-q", "origin", "issue-7");
        await drop();
      }
      expect((prior as { head: string }[]).map((d) => d.head)).toEqual(heads.slice(1));
      expect((await readLedger(t.paths, 7))!.droppedWork).toHaveLength(3);
    }, 240_000);
  });
});
describe("driver: quota (spec 013)", () => {
  const SESSION = "You've hit your session limit · resets 8:10am (Europe/Berlin)";
  const FABLE = "You've reached your Fable limit. Switch to another model, or manage usage credits at https://claude.ai/settings/usage, to continue.";
  /** Each model answers from its own list: a string is a 429 with that message, `{ crash: r }` writes r and exits 1, any other object a result. */
  function quotaAdapter(answers: Record<string, unknown[]>): Adapter & { ran: string[]; resumes: (string | undefined)[] } {
    const ran: string[] = [];
    const resumes: (string | undefined)[] = [];
    let last: unknown;
    return {
      harness: "fake", quotaHarness: "claude", ran, resumes,
      buildCommand: (run) => {
        ran.push(`${run.stage}:${run.model}`);
        resumes.push(run.resume?.sessionId);
        last = answers[run.model]?.shift();
        const crash = typeof last === "object" && last !== null && "crash" in last;
        const argv = [process.execPath, script, events, run.resultPath, typeof last === "string" ? "2" : crash ? "1" : "0", "0"];
        if (typeof last !== "string" && last !== undefined) argv.push(JSON.stringify(crash ? (last as { crash: unknown }).crash : last));
        return { argv, env: {} };
      },
      judge: (_e, exit) => exit === 2 ? { outcome: "failed", reason: String(last), apiErrorStatus: 429, finalText: null }
        : exit === 1 ? { outcome: "failed", reason: "harness crashed", apiErrorStatus: null, finalText: null } : { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" },
      usage: () => ({ cost_usd: 0.5, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    };
  }
  async function world(answers: Record<string, unknown[]>, now: string) {
    const t = await setup(() => ({}));
    const adapter = quotaAdapter(answers);
    let clock = new Date(now);
    const logs: Record<string, unknown>[] = [];
    t.deps.adapterFor = (harness) => harness === "pi" ? { ...adapter, quotaHarness: "pi" } : adapter;
    t.deps.now = () => clock;
    t.deps.log = (r) => { logs.push(r); };
    t.deps.parameters = new ParameterStore(t.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), t.deps.cfg, {}));
    return { ...t, adapter, logs, setNow: (v: string) => { clock = new Date(v); } };
  }

  function fullFigures(now:Date){return {ok:true as const,reading:{at:now.toISOString(),five_hour:{usedPercent:100,windowDurationMins:300 as const,resetsAt:Math.floor(now.getTime()/1000)+3600},seven_day:{usedPercent:10,windowDurationMins:10080 as const,resetsAt:Math.floor(now.getTime()/1000)+86400}}};}
  it('381: full OpenAI primary waits without a run or counters spent',async()=>{
    const w=await world({},'2026-10-29T02:58:53Z');let reads=0;
    w.deps.stages.plan={...w.deps.stages.plan,harness:'pi',model:'openai/gpt-6.3-astra',fallback:undefined};
    w.deps.openaiReader=async()=>{reads++;return fullFigures(w.deps.now());};
    const c=at(w.claim,{stage:'plan',attempt:2,rescues:1});const r=await step(w.deps,c);
    expect(reads).toBe(1);expect(w.adapter.ran).toEqual([]);expect(readdirSync(w.paths.usage)).toEqual([]);
    expect(r.claim.state).toMatchObject({stage:'waiting',attempt:2,rescues:1,postponedUntil:'2026-10-29T03:58:53.000Z'});
  },30000);
  it('381: an OpenAI forecast wait uses existing deferral diagnostics without a run or actual limit',async()=>{
    const w=await world({},'2026-10-29T02:58:53Z'),model='openai/gpt-6.3-astra',now=w.deps.now();
    w.deps.stages.plan={...w.deps.stages.plan,harness:'pi',model,fallback:undefined};
    const f=fullFigures(now);f.reading.five_hour.usedPercent=98;
    const samples=Array.from({length:5},(_,i)=>({duration:300,model:null,earlier:new Date(now.getTime()-(6-i)*60000).toISOString(),later:new Date(now.getTime()-(5-i)*60000).toISOString(),resetsAt:f.reading.five_hour.resetsAt,points:2,usd:1,runs:1,rate:2}));
    writeFileSync(w.paths.quota,JSON.stringify({seeded:true,limits:{},backoff:{},costs:{[`plan|${model}`]:[2]},openai_usage:{reading:f.reading,samples,source:'usable'}}));
    const r=await step(w.deps,at(w.claim,{stage:'plan',attempt:2}));expect(w.adapter.ran).toEqual([]);expect(r.claim.state).toMatchObject({stage:'waiting',attempt:2});
    expect(w.logs.filter(l=>l.kind==='quota-defer')).toMatchObject([{key:'pi:openai',estimate:2,windows:[{projection:102}]}]);expect(JSON.parse(readFileSync(w.paths.quota,'utf8')).limits).toEqual({});
  },30000);
  it('381: an owed OpenAI fallback is checked again after a hold and waits without consuming its continuation',async()=>{
    const w=await world({'openai/gpt-6.3-astra':[plan]},'2026-10-29T02:58:53Z');
    const c=at(w.claim,{stage:'plan',attempt:2});c.pending_invocation={kind:'fallback',stage:'plan',attempt:2,head:'',run_id:'owed',model:'openai/gpt-6.3-astra',harness:'pi',reason:'limited primary'};
    w.deps.openaiReader=async()=>fullFigures(w.deps.now());await writeClaim(w.paths,c);
    const r=await step(w.deps,c);expect(w.adapter.ran).toEqual([]);expect(r.claim.pending_invocation).toEqual(c.pending_invocation);expect(r.claim.state).toMatchObject({stage:'waiting',attempt:2});
    w.setNow('2026-10-29T04:00:00Z');w.deps.openaiReader=async()=>{const f=fullFigures(w.deps.now());f.reading.five_hour.usedPercent=10;return f;};
    const ready=await step(w.deps,r.claim);expect(ready.claim.pending_invocation).toEqual(c.pending_invocation);
    const next=await step(w.deps,ready.claim);expect(w.adapter.ran).toEqual(['plan:openai/gpt-6.3-astra']);expect(next.claim.pending_invocation).toBeUndefined();
  },30000);
  it('381: a fresh in-step Astra route is checked before retry selection and full figures choose Opus instead',async()=>{
    const w=await world({'claude-fable-5-2':[FABLE],'claude-opus-5-6':[plan]},'2026-10-29T02:58:53Z');let reads=0;
    w.deps.openaiReader=async()=>{reads++;return fullFigures(w.deps.now());};
    const r=await step(w.deps,at(w.claim,{stage:'plan'}));
    expect(reads).toBe(1);expect(w.adapter.ran).toEqual(['plan:claude-fable-5-2','plan:claude-opus-5-6']);expect(r.claim.state.stage).toBe('implement');
  },30000);
  it('381: a standard in-step fallback waits on full figures, without spending a failed attempt',async()=>{
    const w=await world({'claude-sonnet-5-6':[SESSION]},'2026-10-29T02:58:53Z');let reads=0;
    w.deps.openaiReader=async()=>{reads++;return fullFigures(w.deps.now());};
    const r=await step(w.deps,at(w.claim,{stage:'implement',attempt:2}));
    expect(reads).toBe(1);expect(w.adapter.ran).toEqual(['implement:claude-sonnet-5-6']);expect(r.claim.state).toMatchObject({stage:'waiting',attempt:2,postponedUntil:'2026-10-29T03:58:53.000Z'});
  },30000);
  async function withoutPlanFallback(answers: Record<string, unknown[]>, now: string) {
    const w = await world(answers, now);
    delete w.deps.stages.plan.fallback;
    return w;
  }

  it("postpones a strong stage to the stated reset and starts no run before it (AC-4, AC-5, AC-6)", async () => {
    const w = await withoutPlanFallback({ "claude-fable-5-2": [SESSION, plan] }, "2026-10-29T02:58:53Z");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    let r = await step(w.deps, c);
    expect(r.status).toBe("waiting");
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-29T07:10:00.000Z" });
    // Spec 386 AC-3: a run a limit cut leaves the mark, on disk too.
    expect(r.claim.limit_wait).toBe(true);
    expect((await readClaim(w.paths, 7))?.limit_wait).toBe(true);
    expect(w.logs.find((l) => l.kind === "quota-limit")).toMatchObject({ key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", source: "stated" });
    // Before the reset nothing runs; at the reset a fresh plan run would be blocked no more.
    w.setNow("2026-10-29T05:00:00Z");
    r = await step(w.deps, r.claim);
    expect(r.status).toBe("waiting");
    // Even when the wait is bypassed (a restart, a manual start), the launch decision runs no blocked stage.
    const again = at(r.claim, { stage: "plan", postponedUntil: null });
    r = await step(w.deps, again);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T07:10:00.000Z" });
    // A launch decision that found every model blocked leaves the mark too.
    expect(r.claim.limit_wait).toBe(true);
    expect(w.logs.find((l) => l.kind === "quota-wait")).toMatchObject({ issue: 7, stage: "plan", key: "claude" });
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(readdirSync(w.paths.usage)).toHaveLength(1);
    w.setNow("2026-10-29T07:11:00Z");
    r = await step(w.deps, r.claim);
    r = await step(w.deps, r.claim);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2"]);
    // Spec 386 AC-3: the start out of waiting drops the mark.
    expect(r.claim.state.stage).not.toBe("waiting");
    expect(r.claim.limit_wait).toBeUndefined();
    expect(r.claim.state.stage).toBe("implement");
  }, 60_000);

  describe("a run cut by the session limit (spec 260)", () => {
    const quotaEvents = (paths: ReturnType<typeof statePaths>) =>
      readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown>; issue?: number }));
    const inFlight = (paths: ReturnType<typeof statePaths>) => JSON.parse(readFileSync(paths.quota, "utf8")).in_flight as Record<string, unknown>;
    const cutSession = (worktree: string) => ({ harness: "fake" as const, model: "claude-fable-5-2", session_id: "cut-session", worktree, cut_run_id: "7-plan-1-20261029T025853" });

    it("keeps the cut run's session, marks the quota transition, and resumes the session with the cut prompt after the reset (AC-1, AC-5, AC-6, AC-10)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [SESSION, plan] }, "2026-10-29T02:58:53Z");
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", resumeSession: { harness: "fake", model: "claude-fable-5-2", worktree: w.claim.worktree, cut_run_id: "7-plan-1-20261029T025853" } });
      const sessionId = r.claim.state.resumeSession!.session_id;
      expect(w.logs.find((l) => l.kind === "quota-cut-kept")).toMatchObject({ issue: 7, stage: "plan", run_id: "7-plan-1-20261029T025853", session_id: sessionId });
      // The run ended, so nothing stays in flight; the limit and the wait are events, and the transition carries quota.
      expect(inFlight(w.paths)).toEqual({});
      const ev = quotaEvents(w.paths);
      expect(ev.find((e) => e.kind === "quota.limit")).toMatchObject({ issue: 7, payload: { key: "claude", scope: "session", stage: "plan", model: "claude-fable-5-2" } });
      expect(ev.find((e) => e.kind === "chain.transition" && e.payload.to === "waiting")?.payload).toMatchObject({ quota: true });
      expect(ev.filter((e) => e.kind === "chain.transition" && e.payload.to !== "waiting").every((e) => !("quota" in e.payload))).toBe(true);
      w.setNow("2026-10-29T07:11:00Z");
      for (let i = 0; i < 3 && w.adapter.ran.length < 2; i++) r = await step(w.deps, r.claim);
      expect(w.adapter.resumes).toEqual([undefined, sessionId]);
      const last = readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-")).sort().at(-1)!;
      expect(readFileSync(join(w.paths.runs, last, "prompt.md"), "utf8")).toMatch(/^The earlier run of this stage was stopped by a usage limit that has now reset[^]*\n\nContinue plan in work mode\./);
      expect(r.claim.state.resumeSession ?? null).toBeNull();
      expect(inFlight(w.paths)).toEqual({});
    }, 60_000);

    it("keeps nothing when a standard-tier stage moves to its fallback (AC-5)", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [{ conversation: "settled" }] }, "2026-10-29T02:58:53Z");
      const c = at(w.claim, { stage: "implement" });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran[0]).toBe("implement:claude-sonnet-5-6");
      expect(r.claim.state.resumeSession ?? null).toBeNull();
      expect(w.logs.filter((l) => l.kind === "quota-cut-kept")).toEqual([]);
    }, 60_000);

    it("waits with the cut session kept when the book blocks under key claude, and records the wait (AC-6, AC-9)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      await observeRun(w.paths, { run_id: "x", issue: 9, stage: "plan", attempt: 1, outcome: "failed", harness: "claude", model: "claude-opus-5-6", cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: "2026-10-29T02:59:00Z", ended_at: "2026-10-29T02:59:30Z", events_path: "" },
        { outcome: "failed", reason: SESSION, apiErrorStatus: 429, finalText: null }, new Date("2026-10-29T03:00:00Z"));
      const c = at(w.claim, { stage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual([]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T07:10:00.000Z", resumeSession: cutSession(w.claim.worktree) });
      expect(r.claim.limit_wait).toBe(true);
      // Spec 386 AC-2: the outlook of the cut session's wait is a wait on the limit while it stands, a run after the reset.
      const book = await readBook(w.paths);
      expect(await launchOutlook(w.deps, r.claim, book, new Date("2026-10-29T04:00:00Z"))).toEqual({ kind: "wait", until: "2026-10-29T07:10:00.000Z", plan: false });
      expect(await launchOutlook(w.deps, r.claim, book, new Date("2026-10-29T07:11:00Z"))).toEqual({ kind: "run" });
      const ev = quotaEvents(w.paths);
      expect(ev.find((e) => e.kind === "quota.deferred")).toMatchObject({ issue: 7, payload: { key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", stage: "plan", cause: "limit" } });
      expect(ev.find((e) => e.kind === "chain.transition" && e.payload.to === "waiting")?.payload).toMatchObject({ quota: true });
    }, 60_000);

    const openaiLimit = (resets: string) => ({ key: "pi:openai", scope: "unknown", resets_at: resets, source: "stated", reason: "stated", hit_at: "2026-10-29T02:59:00.000Z", run_id: "y" });
    async function freeFallbackWorld() {
      const w = await world({ "openai/gpt-6.3-astra": [plan] }, "2026-10-29T03:00:00Z");
      await observeRun(w.paths, { run_id: "x", issue: 9, stage: "plan", attempt: 1, outcome: "failed", harness: "claude", model: "claude-opus-5-6", cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: "2026-10-29T02:59:00Z", ended_at: "2026-10-29T02:59:30Z", events_path: "" },
        { outcome: "failed", reason: SESSION, apiErrorStatus: 429, finalText: null }, new Date("2026-10-29T03:00:00Z"));
      return w;
    }

    it("a Claude-blocked cut session gives way to a free fallback, and the outlook follows (spec 544 AC-1, AC-2)", async () => {
      const w = await freeFallbackWorld();
      const c = at(w.claim, { stage: "waiting", resumeStage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const bookBytes = readFileSync(w.paths.quota, "utf8");
      const evBefore = quotaEvents(w.paths).length;
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), w.deps.now())).toEqual({ kind: "run" });
      expect(readFileSync(w.paths.quota, "utf8")).toBe(bookBytes);
      expect(quotaEvents(w.paths)).toHaveLength(evBefore);
      const r = await step(w.deps, at(c, { stage: "plan", resumeStage: null }));
      expect(w.logs.filter((l) => l.kind === "resume-fresh")).toEqual([{ kind: "resume-fresh", issue: 7, reason: "fallback free" }]);
      expect(w.logs.find((l) => l.kind === "quota-fallback")).toMatchObject({ issue: 7 });
      expect(w.logs.filter((l) => l.kind === "quota-wait")).toEqual([]);
      expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
      expect(w.adapter.resumes).toEqual([undefined]);
      expect(quotaEvents(w.paths).filter((e) => e.kind === "quota.deferred")).toEqual([]);
      expect(r.claim.state.resumeSession ?? null).toBeNull();
    }, 60_000);

    it("the incident: a cut session waits while the fallback is limited and runs on it once it lapses (spec 544 AC-3)", async () => {
      const w = await world({ "claude-fable-5-2": [SESSION], "openai/gpt-6.3-astra": [plan] }, "2026-10-29T02:58:53Z");
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { "pi:openai": openaiLimit("2026-10-29T03:01:53.000Z") } }));
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-29T07:10:00.000Z" });
      expect(r.claim.state.resumeSession).toBeTruthy();
      expect(r.claim.limit_wait).toBe(true);
      expect(await launchOutlook(w.deps, r.claim, await readBook(w.paths), new Date("2026-10-29T03:00:53Z"))).toEqual({ kind: "wait", until: "2026-10-29T07:10:00.000Z", plan: false });
      w.setNow("2026-10-29T03:02:53Z");
      expect(await launchOutlook(w.deps, r.claim, await readBook(w.paths), w.deps.now())).toEqual({ kind: "run" });
      r = await step(w.deps, at(r.claim, { postponedUntil: "2026-10-29T03:02:53.000Z" }));
      for (let i = 0; i < 3 && w.adapter.ran.length < 2; i++) r = await step(w.deps, r.claim);
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra"]);
      expect(w.logs).toContainEqual({ kind: "resume-fresh", issue: 7, reason: "fallback free" });
      expect(r.claim.state.resumeSession ?? null).toBeNull();
    }, 60_000);

    it("drops the cut session under a model-scope limit and launches fresh on the fallback model (AC-6)", async () => {
      const w = await withoutPlanFallback({ "claude-opus-5-6": [plan] }, "2026-10-29T03:00:00Z");
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { "claude:fable": { key: "claude:fable", scope: "model", resets_at: "2026-10-29T12:00:00.000Z", source: "stated", reason: FABLE, hit_at: "2026-10-29T02:59:00.000Z", run_id: "x" } } }));
      const c = at(w.claim, { stage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.logs.filter((l) => l.kind === "resume-fresh")).toContainEqual({ kind: "resume-fresh", issue: 7, reason: "model limited" });
      expect(w.adapter.ran).toEqual(["plan:claude-opus-5-6"]);
      expect(w.adapter.resumes).toEqual([undefined]);
      expect(r.claim.state.resumeSession ?? null).toBeNull();
    }, 60_000);

    it("runs the stage fresh when the cut session cannot be resumed, and clears the session (AC-7)", async () => {
      const w = await world({ "claude-fable-5-2": [plan, plan] }, "2026-10-29T07:11:00Z");
      const empty = join(w.paths.root, "empty.jsonl");
      writeFileSync(empty, "");
      const build = w.adapter.buildCommand.bind(w.adapter);
      w.adapter.buildCommand = (run) => {
        const cmd = build(run);
        if (run.resume) { cmd.argv[2] = empty; cmd.argv[4] = "1"; }
        return cmd;
      };
      const c = at(w.claim, { stage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.resumes).toEqual(["cut-session", undefined]);
      const dirs = readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-")).sort();
      expect(dirs.some((d) => d.endsWith("-fresh"))).toBe(true);
      const fresh = dirs.find((d) => d.endsWith("-fresh"))!;
      const prompt = readFileSync(join(w.paths.runs, fresh, "prompt.md"), "utf8");
      expect(prompt).not.toContain("stopped by a usage limit");
      expect(prompt).toContain("Issue #7 Thing");
      expect(r.claim.state.resumeSession ?? null).toBeNull();
      expect(r.claim.state.stage).toBe("implement");
    }, 60_000);

    it("holds the runner's fresh run after a failed resume before its directory, and starts it exactly once after a restart, never the resume again (spec 370 AC-6, AC-8)", async () => {
      const w = await world({ "claude-fable-5-2": [plan, plan] }, "2026-10-29T07:11:00Z");
      const empty = join(w.paths.root, "empty.jsonl");
      writeFileSync(empty, "");
      const build = w.adapter.buildCommand.bind(w.adapter);
      w.adapter.buildCommand = (run) => {
        const cmd = build(run);
        if (run.resume) { cmd.argv[2] = empty; cmd.argv[4] = "1"; }
        return cmd;
      };
      let holding = true;
      w.deps.priority = {
        mustHold: () => (w.adapter.ran.length >= 1 && holding ? "launch-order" : null), beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [],
        markReady() {}, markNotReady() {}, settleNotStarted() {},
      };
      const c = at(w.claim, { stage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const r1 = await step(w.deps, c);
      expect(r1.status).toBe("waiting");
      expect(w.adapter.resumes).toEqual(["cut-session"]);
      const planDirs = () => readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-")).sort();
      expect(planDirs().some((d) => d.endsWith("-fresh"))).toBe(false);
      expect(r1.claim.state.stage).toBe("plan");
      expect(r1.claim.pending_invocation).toMatchObject({ kind: "fresh-after-resume", stage: "plan" });
      // a restart: the claim on disk carries the owed fresh invocation
      const disk = (await readClaim(w.paths, 7))!;
      expect(disk.pending_invocation?.kind).toBe("fresh-after-resume");
      holding = false;
      const r2 = await step(w.deps, disk);
      expect(w.adapter.resumes).toEqual(["cut-session", undefined]);
      expect(planDirs().filter((d) => d.endsWith("-fresh"))).toHaveLength(1);
      expect(r2.claim.state.stage).toBe("implement");
      expect(r2.claim.pending_invocation).toBeUndefined();
      expect(r2.claim.priority_hold).toBeUndefined();
    }, 60_000);

    // Spec 370 AC-8 I-3: the same scenario wired to the production coordinator. The stopper's opportunity is served (its child
    // spawned), then its drive reaches its next launch boundary; the held fresh run is acknowledged exactly once after a restart.
    it("I-3 with the real coordinator: the fresh run after a failed resume is held while a stopper's launch is unserved, persisted, and acknowledged once after a restart (spec 370 AC-6, AC-8)", async () => {
      const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
      const w = await world({ "claude-fable-5-2": [plan, plan] }, "2026-10-29T07:11:00Z");
      const empty = join(w.paths.root, "empty.jsonl");
      writeFileSync(empty, "");
      const p = new PipelinePriority();
      const stopper = { issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage: "implement" } } as never;
      p.observe({ ok: true, labelled: new Set([884]) }, [stopper]);
      p.beginLaunch(884).started(); // the stopper's current child is running: served
      const acks: string[] = [];
      const priority = {
        mustHold: (i: number | null) => p.mustHold(i), stoppersFor: (i: number | null) => p.stoppersFor(i), markReady: (i: number) => p.markReady(i),
        markNotReady: (i: number) => p.markNotReady(i), settleNotStarted: (i: number) => p.settleNotStarted(i), childExited: (i: number) => p.childExited(i),
        beginLaunch: (i: number | null) => { const g = p.beginLaunch(i); return { started: () => { acks.push(`${i}:${w.adapter.ran.length}`); g.started(); }, notStarted: () => g.notStarted() }; },
      };
      w.deps.priority = priority as never;
      const build = w.adapter.buildCommand.bind(w.adapter);
      w.adapter.buildCommand = (run) => {
        const cmd = build(run);
        if (run.resume) { cmd.argv[2] = empty; cmd.argv[4] = "1"; p.childExited(884); } // the stopper's drive reaches its next boundary meanwhile
        return cmd;
      };
      const c = at(w.claim, { stage: "plan", resumeSession: cutSession(w.claim.worktree) });
      await writeClaim(w.paths, c);
      const r1 = await step(w.deps, c);
      expect(r1.status).toBe("waiting");
      expect(w.adapter.resumes).toEqual(["cut-session"]);
      const planDirs = () => readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-")).sort();
      expect(planDirs().some((d) => d.endsWith("-fresh"))).toBe(false);
      expect(r1.claim.pending_invocation).toMatchObject({ kind: "fresh-after-resume", stage: "plan" });
      expect(acks).toEqual(["7:1"]); // only the resume acknowledged (the failed resume child did spawn)
      // the stopper's launch is served: the restart (a fresh coordinator over the same claims and labels) lets the fresh run go
      const restarted = new PipelinePriority();
      restarted.observe({ ok: true, labelled: new Set([884]) }, [stopper]);
      w.deps.priority = { ...priority, mustHold: (i: number | null) => restarted.mustHold(i), stoppersFor: (i: number | null) => restarted.stoppersFor(i), markReady: (i: number) => restarted.markReady(i), markNotReady: (i: number) => restarted.markNotReady(i), settleNotStarted: (i: number) => restarted.settleNotStarted(i), childExited: (i: number) => restarted.childExited(i), beginLaunch: (i: number | null) => restarted.beginLaunch(i) } as never;
      const disk = (await readClaim(w.paths, 7))!;
      expect((await step(w.deps, disk)).status).toBe("waiting"); // the stopper is unserved after the restart: still held, nothing spawned
      expect(w.adapter.resumes).toEqual(["cut-session"]);
      restarted.beginLaunch(884).started();
      const r2 = await step(w.deps, (await readClaim(w.paths, 7))!);
      expect(w.adapter.resumes).toEqual(["cut-session", undefined]);
      expect(planDirs().filter((d) => d.endsWith("-fresh"))).toHaveLength(1);
      expect(planDirs().filter((d) => !d.endsWith("-fresh"))).toHaveLength(1);
      expect(r2.claim.state.stage).toBe("implement");
      expect(r2.claim.pending_invocation).toBeUndefined();
    }, 60_000);

    it("a hold on the stopper's reserved headroom ends before the reset when the stopper's stage completes, with no deferral and no quota event (spec 370 AC-5, AC-6, AC-8)", async () => {
      const FM = "claude-fable-5-2";
      const w = await world({ [FM]: [plan] }, "2026-10-29T06:14:39Z");
      const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
      writeFileSync(w.paths.quota, JSON.stringify({
        capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
        costs: { [`plan|${FM}`]: [8], [`implement|claude-sonnet-5-6`]: [12], [`review|claude-opus-5-6`]: [4] },
        window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: 14, model_spend_usd: { [FM]: 14 } },
      }));
      const stopperAt = (stage: string) => writeClaim(w.paths, { issue: 884, state: { ...initialChainState(884), stage: stage as never, track: "issue", sensitive: true }, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
      await stopperAt("implement");
      w.deps.priority = { mustHold: () => null, beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [884], markReady() {}, markNotReady() {}, settleNotStarted() {} };
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      // 14 spent + 8 candidate + 20 for the stopper's implement and two reviews: 42 > 40
      const r1 = await step(w.deps, c);
      expect(r1.status).toBe("waiting");
      expect(w.adapter.ran).toEqual([]);
      expect(r1.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
      expect(r1.claim.state.stage).toBe("plan");
      expect(w.logs.find((l) => l.kind === "priority-reserved-headroom")).toMatchObject({ capacity: 40, reserved: 20, estimate: 8, spent: 14 });
      expect(w.logs.some((l) => l.kind === "quota-defer" || l.kind === "quota-wait")).toBe(false);
      expect(quotaEvents(w.paths).filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
      // the stopper's stage completes (its chain is at verify: no agent cost remains): the same candidate runs, before the window's reset
      await stopperAt("verify");
      const r2 = await step(w.deps, r1.claim);
      expect(w.adapter.ran).toEqual([`plan:${FM}`]);
      expect(r2.claim.state.stage).toBe("implement");
      expect(r2.claim.priority_hold).toBeUndefined();
    }, 60_000);

    // Spec 370 AC-8 I-4: the same hold, with the production coordinator supplying the stopper set and the opportunity state.
    it("I-4 with the real coordinator: a hold on reserved headroom ends before the reset when the stopper's stage completes, and the candidate then spawns (spec 370 AC-5, AC-6, AC-8)", async () => {
      const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
      const FM = "claude-fable-5-2";
      const w = await world({ [FM]: [plan] }, "2026-10-29T06:14:39Z");
      const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
      writeFileSync(w.paths.quota, JSON.stringify({
        capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
        costs: { [`plan|${FM}`]: [8], [`implement|claude-sonnet-5-6`]: [12], [`review|claude-opus-5-6`]: [4] },
        window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: 14, model_spend_usd: { [FM]: 14 } },
      }));
      const stopperAt = (stage: string) => writeClaim(w.paths, { issue: 884, state: { ...initialChainState(884), stage: stage as never, track: "issue", sensitive: true }, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
      await stopperAt("implement");
      const p = new PipelinePriority();
      p.observe({ ok: true, labelled: new Set([884]) }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage: "implement" } }]);
      p.beginLaunch(884).started(); // the stopper's implement child is running: its launch is served, only its headroom is left to protect
      w.deps.priority = p as never;
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      const r1 = await step(w.deps, c);
      expect(r1.status).toBe("waiting");
      expect(w.adapter.ran).toEqual([]);
      expect(r1.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
      expect(quotaEvents(w.paths).filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
      // the stopper's stage completes: the chain is at verify, no agent cost remains; the candidate spawns before the reset
      await stopperAt("verify");
      p.observe({ ok: true, labelled: new Set([884]) }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage: "verify" } }]);
      const r2 = await step(w.deps, r1.claim);
      expect(w.adapter.ran).toEqual([`plan:${FM}`]);
      expect(r2.claim.state.stage).toBe("implement");
      expect(r2.claim.priority_hold).toBeUndefined();
      expect(quotaEvents(w.paths).filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
    }, 60_000);

    // Issue #1599, spec 370 AC-5, AC-6: the gate at the driver's two fallback launch paths, with the real quota book and
    // the production coordinator. Window 02:00-07:00, capacity 40; a sensitive stopper at implement owes 20 (implement 12 and
    // two reviews of 4); the fixture's other costs are set per case.
    describe("reserved headroom holds a fallback (issue #1599)", () => {
      const FM = "claude-fable-5-2";
      const OPUS = "claude-opus-5-6";
      async function headroom(answers: Record<string, unknown[]>, now: string, costs: Record<string, number[]>, spent: number) {
        const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
        const w = await withoutPlanFallback(answers, now);
        const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
        writeFileSync(w.paths.quota, JSON.stringify({
          capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
          costs: { [`implement|claude-sonnet-5-6`]: [12], [`review|${OPUS}`]: [4], ...costs },
          window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: spent, model_spend_usd: { [FM]: spent } },
        }));
        const stopperAt = (stage: string) => writeClaim(w.paths, { issue: 884, state: { ...initialChainState(884), stage: stage as never, track: "issue", sensitive: true }, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
        const p = new PipelinePriority();
        const observe = (stage: string) => p.observe({ ok: true, labelled: new Set([884]) }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage } } as never]);
        const acks: string[] = [];
        // Forwards the production grant and records the acknowledgement of a successful start.
        w.deps.priority = { ...p, mustHold: (i: number | null) => p.mustHold(i), stoppersFor: (i: number | null) => p.stoppersFor(i), markReady: (i: number) => p.markReady(i), markNotReady: (i: number) => p.markNotReady(i), settleNotStarted: (i: number) => p.settleNotStarted(i), childExited: (i: number) => p.childExited(i), beginLaunch: (i: number | null) => { const g = p.beginLaunch(i); return { started: () => { acks.push(`${i}:${w.adapter.ran.length}`); g.started(); }, notStarted: () => g.notStarted() }; } } as never;
        const withStopper = async () => { await stopperAt("implement"); observe("implement"); p.beginLaunch(884).started(); };
        // The control: the same claim on disk, without the stops-pipeline label, so no stopper is active.
        const unlabelled = async () => { await stopperAt("implement"); p.observe({ ok: true, labelled: new Set() }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage: "implement" } } as never]); };
        return { w, p, acks, stopperAt, observe, withStopper, unlabelled };
      }
      const noQuotaEvents = (paths: ReturnType<typeof statePaths>) => expect(quotaEvents(paths).filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
      const flights = (paths: ReturnType<typeof statePaths>) => JSON.parse(readFileSync(paths.quota, "utf8")).in_flight ?? {};

      it("an owed fallback read back from the claim is held on the stopper's headroom, then starts once when it is released (AC-5, AC-6)", async () => {
        const { w, acks, stopperAt, observe, withStopper } = await headroom({ [OPUS]: [plan] }, "2026-10-29T06:14:39Z", { [`plan|${OPUS}`]: [8] }, 14);
        await withStopper();
        const pending = { kind: "fallback" as const, stage: "plan" as const, attempt: 1, head: "", run_id: "owed-fb", model: OPUS, harness: "claude" as const, reason: "limited primary" };
        const c = at(w.claim, { stage: "plan" });
        c.pending_invocation = pending;
        await writeClaim(w.paths, c);
        const ledgerBefore = await readLedger(w.paths, 7);
        // 14 spent + 8 for the fallback + 20 for the stopper: 42 > 40
        const r1 = await step(w.deps, (await readClaim(w.paths, 7))!);
        expect(r1.status).toBe("waiting");
        expect(w.adapter.ran).toEqual([]);
        expect(acks).toEqual([]);
        expect(r1.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
        expect(r1.claim.pending_invocation).toEqual(pending);
        expect(r1.claim.state).toEqual(c.state);
        expect(await readLedger(w.paths, 7)).toEqual(ledgerBefore);
        expect(w.logs.find((l) => l.kind === "priority-reserved-headroom")).toMatchObject({ capacity: 40, reserved: 20, estimate: 8, spent: 14 });
        expect(readdirSync(w.paths.runs)).toEqual([]);
        expect(readdirSync(w.paths.usage)).toEqual([]);
        expect(flights(w.paths)).toEqual({});
        expect(w.logs.some((l) => l.kind === "quota-defer" || l.kind === "quota-wait")).toBe(false);
        noQuotaEvents(w.paths);
        // the hold and the continuation are on disk; the stopper reaches verify (no agent cost left): the fallback starts, once, before the reset
        const disk = (await readClaim(w.paths, 7))!;
        expect(disk.pending_invocation).toEqual(pending);
        await stopperAt("verify");
        observe("verify");
        const r2 = await step(w.deps, disk);
        expect(w.adapter.ran).toEqual([`plan:${OPUS}`]);
        expect(acks).toEqual(["7:1"]);
        expect(r2.claim.state.stage).toBe("implement");
        expect(r2.claim.pending_invocation).toBeUndefined();
        expect(r2.claim.priority_hold).toBeUndefined();
        expect(readdirSync(w.paths.usage)).toHaveLength(1);
        noQuotaEvents(w.paths);
      }, 60_000);

      it("control: the same owed fallback with no stopper starts at once", async () => {
        const { w, acks, unlabelled } = await headroom({ [OPUS]: [plan] }, "2026-10-29T06:14:39Z", { [`plan|${OPUS}`]: [8] }, 14);
        await unlabelled();
        const c = at(w.claim, { stage: "plan" });
        c.pending_invocation = { kind: "fallback", stage: "plan", attempt: 1, head: "", run_id: "owed-fb", model: OPUS, harness: "claude", reason: "limited primary" };
        await writeClaim(w.paths, c);
        const r = await step(w.deps, c);
        expect(w.adapter.ran).toEqual([`plan:${OPUS}`]);
        expect(acks).toEqual(["7:1"]);
        expect(r.claim.state.stage).toBe("implement");
        expect(r.claim.pending_invocation).toBeUndefined();
        expect(w.logs.some((l) => l.kind === "priority-reserved-headroom")).toBe(false);
      }, 60_000);

      // A rescue's primary and fallback are the strong Claude models of the book; the Fable model limit selects Opus.
      const rescueFixture = () => headroom({ [FM]: [FABLE], [OPUS]: [plan] }, "2026-10-29T06:14:39Z", { [`plan|${FM}`]: [2], [`plan|${OPUS}`]: [6] }, 14);

      it("a rescue fallback decided inside a running stage is held on the stopper's headroom, persisted, and starts once without rerunning the primary (AC-5, AC-6)", async () => {
        const { w, acks, stopperAt, observe, withStopper } = await rescueFixture();
        await withStopper();
        const c = at(w.claim, { stage: "plan", rescueRun: true, rescues: 1 });
        await writeClaim(w.paths, c);
        const ledgerBefore = await readLedger(w.paths, 7);
        // the primary fits (14 + 2 + 20 = 36); after its 0.5 the fallback does not (14.5 + 6 + 20 = 40.5 > 40)
        const r1 = await step(w.deps, c);
        expect(r1.status).toBe("waiting");
        expect(w.adapter.ran).toEqual([`plan:${FM}`]);
        expect(acks).toEqual(["7:1"]);
        expect(r1.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
        expect(r1.claim.pending_invocation).toMatchObject({ kind: "rescue-fallback", model: OPUS, harness: "claude", stage: "plan", attempt: c.state.attempt, head: "" });
        expect(r1.claim.pending_invocation?.reason).toBeTruthy();
        expect(r1.claim.state).toMatchObject({ stage: "plan", rescueRun: true, rescues: 1, attempt: c.state.attempt });
        expect(r1.claim.state.history).toEqual(c.state.history);
        expect(await readLedger(w.paths, 7)).toEqual(ledgerBefore);
        expect(w.logs.find((l) => l.kind === "priority-reserved-headroom")).toMatchObject({ capacity: 40, reserved: 20, estimate: 6 });
        // the primary's usage stays; the held fallback has no directory and no usage
        expect(readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-"))).toHaveLength(1);
        expect(readdirSync(w.paths.usage)).toHaveLength(1);
        expect(flights(w.paths)).toEqual({});
        expect(w.logs.filter((l) => l.kind === "quota-limit")).toHaveLength(1);
        expect(quotaEvents(w.paths).filter((e) => e.kind === "quota.deferred")).toEqual([]);
        const disk = (await readClaim(w.paths, 7))!;
        expect(disk.pending_invocation?.kind).toBe("rescue-fallback");
        expect(disk.priority_hold?.reason).toBe("reserved-headroom");
        await stopperAt("verify");
        observe("verify");
        const r2 = await step(w.deps, disk);
        expect(w.adapter.ran).toEqual([`plan:${FM}`, `plan:${OPUS}`]);
        expect(acks).toEqual(["7:1", "7:2"]);
        expect(r2.claim.state).toMatchObject({ stage: "implement", rescueRun: false, rescues: 1 });
        expect(r2.claim.pending_invocation).toBeUndefined();
        expect(r2.claim.priority_hold).toBeUndefined();
        expect(readdirSync(w.paths.usage)).toHaveLength(2);
        expect(w.logs.filter((l) => l.kind === "quota-limit")).toHaveLength(1);
      }, 60_000);

      it("control: the same rescue with no stopper runs its fallback in the same step and ends at the same state", async () => {
        const { w, acks, unlabelled } = await rescueFixture();
        await unlabelled();
        const c = at(w.claim, { stage: "plan", rescueRun: true, rescues: 1 });
        await writeClaim(w.paths, c);
        const r = await step(w.deps, c);
        expect(w.adapter.ran).toEqual([`plan:${FM}`, `plan:${OPUS}`]);
        expect(acks).toEqual(["7:1", "7:2"]);
        expect(r.claim.state).toMatchObject({ stage: "implement", rescueRun: false, rescues: 1 });
        expect(r.claim.pending_invocation).toBeUndefined();
        expect(w.logs.some((l) => l.kind === "priority-reserved-headroom")).toBe(false);
      }, 60_000);
    });

    it("leaves no in-flight entry when the step throws after the launch decision (AC-1)", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      w.deps.freeSpace = async () => ({ bytes: 1, inodes: null });
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      await expect(step(w.deps, c)).rejects.toThrow(/host space low/);
      expect(w.adapter.ran).toEqual([]);
      expect(inFlight(w.paths)).toEqual({});
    }, 60_000);

    it("leaves no in-flight entry after a rebase_conflict return (AC-1)", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      const wt = w.claim.worktree;
      const base = git(wt, "rev-parse", "HEAD").trim();
      writeFileSync(join(wt, "a.txt"), "pr\n");
      git(wt, "add", "-A");
      git(wt, "commit", "-q", "-m", "pr change");
      git(wt, "push", "-q", "origin", "HEAD:refs/heads/spec-7");
      const prHead = git(wt, "rev-parse", "HEAD").trim();
      git(w.pair.repo, "checkout", "-q", base);
      writeFileSync(join(w.pair.repo, "a.txt"), "main\n");
      git(w.pair.repo, "add", "-A");
      git(w.pair.repo, "commit", "-q", "-m", "main change");
      git(w.pair.repo, "push", "-q", "origin", "HEAD:refs/heads/main");
      const c = at(w.claim, { stage: "review", pr: { number: 9, head_sha: prHead } });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.logs).toContainEqual(expect.objectContaining({ kind: "transition", event: "rebase_conflict", stage: "fix" }));
      expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: true });
      expect(w.adapter.ran).toEqual([]);
      expect(inFlight(w.paths)).toEqual({});
    }, 60_000);

    it("leaves no in-flight entry when a GitHub read throws after the rebase (AC-1)", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      const request = w.deps.gh.octokit.request.bind(w.deps.gh.octokit);
      let seen: Record<string, unknown> | null = null;
      (w.deps.gh.octokit as unknown as { request: unknown }).request = async (route: string, ...rest: unknown[]) => {
        if (route.startsWith("GET /repos/{owner}/{repo}/issues/{issue_number}") && !route.endsWith("comments")) { seen = inFlight(w.paths); throw new Error("GitHub 502"); }
        return (request as (r: string, ...a: unknown[]) => unknown)(route, ...rest);
      };
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      await expect(step(w.deps, c)).rejects.toThrow(/502/);
      expect(seen).toHaveProperty(["issue:7|plan"]);
      expect(w.adapter.ran).toEqual([]);
      expect(inFlight(w.paths)).toEqual({});
    }, 60_000);

    it("marks a launch wait with quota: true on the stage_failed and its transition (AC-10)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { claude: { key: "claude", scope: "session", resets_at: "2026-10-29T07:10:00.000Z", source: "stated", reason: SESSION, hit_at: "2026-10-29T02:59:00.000Z", run_id: "x" } } }));
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      await step(w.deps, c);
      const ev = quotaEvents(w.paths);
      expect(ev.find((e) => e.kind === "quota.deferred")).toMatchObject({ payload: { cause: "limit", stage: "plan" } });
      expect(ev.find((e) => e.kind === "chain.transition" && e.payload.to === "waiting")?.payload).toMatchObject({ quota: true });
    }, 60_000);
  });

  describe("a conversation turn that meets a limit (spec 313 AC-1, AC-3)", () => {
    const UNTIL = "2026-10-29T07:10:00.000Z";
    const DECIDED = { conversation: "settled", decision: "Use the second.", findings: [] };
    const question = (kind: Question["kind"]): Question => ({ kind, question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" });
    const STAGES = [
      { stage: "plan" as const, model: "claude-fable-5-2", kind: "product" as const },
      { stage: "implement" as const, model: "claude-sonnet-5-6", kind: "technical" as const },
    ];
    type Harnessed = "fake" | "pi";

    /** A claim in the turn that follows the answer of `stage`'s question, with the question in the log. */
    async function turn(stage: "plan" | "implement", model: string, kind: Question["kind"], answers: unknown[], session: { harness: Harnessed } | null = { harness: "fake" }, retried = false) {
      const w = await world({ [model]: answers }, "2026-10-29T02:58:53Z");
      await appendQuestionLog(w.paths, { issue: 7, at: "2026-10-29T02:00:00Z", event: "answered", asking_stage: stage, question_comment_id: 1, question: question(kind), answer: "why not the second?" });
      const resumeSession = { harness: "fake" as const, model, session_id: "asking-session", worktree: w.claim.worktree };
      const paused = { ...w.claim.state, stage: "paused" as const, plan: plan as never, question: question(kind), askingStage: stage, resumeSession };
      const state = transition(paused, { type: "answered", answer: "why not the second?", questionId: 1 }).state;
      const S = session === null ? null : { ...resumeSession, harness: session.harness };
      const c: Claim = { ...w.claim, state: { ...state, resumeSession: S, conversation: { ...state.conversation!, retried } } };
      await writeClaim(w.paths, c);
      return { ...w, c, S };
    }
    const prompts = (w: Awaited<ReturnType<typeof turn>>, stage: string) =>
      readdirSync(w.paths.runs).filter((d) => d.startsWith(`7-${stage}-`)).sort().map((d) => readFileSync(join(w.paths.runs, d, "prompt.md"), "utf8"));
    const toWaiting = (paths: ReturnType<typeof statePaths>) =>
      readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }))
        .find((e) => e.kind === "chain.transition" && e.payload.to === "waiting")?.payload;

    for (const { stage, model, kind } of STAGES) {
      it(`postpones the ${stage} turn to the reset and runs it again in the asking session`, async () => {
        const w = await turn(stage, model, kind, [SESSION, DECIDED]);
        expect(w.c.state.conversation).toBeTruthy();
        let r = await step(w.deps, w.c);
        expect(w.adapter.ran).toEqual([`${stage}:${model}`]);
        expect(r.status).toBe("waiting");
        expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: stage, postponedUntil: UNTIL, conversation: { retried: false } });
        expect(r.claim.state.resumeSession).toEqual(w.S);
        expect((await readClaim(w.paths, 7))!.state.resumeSession).toEqual(w.S);
        expect(toWaiting(w.paths)).toMatchObject({ quota: true });

        w.setNow("2026-10-29T05:00:00Z");
        r = await step(w.deps, r.claim);
        expect(w.adapter.ran).toHaveLength(1);

        w.setNow("2026-10-29T07:11:00Z");
        for (let i = 0; i < 3 && w.adapter.ran.length < 2; i++) r = await step(w.deps, r.claim);
        expect(w.adapter.ran).toEqual([`${stage}:${model}`, `${stage}:${model}`]);
        expect(w.adapter.resumes).toEqual(["asking-session", "asking-session"]);
        const last = prompts(w, stage).at(-1)!;
        expect(last).toContain("why not the second?");
        expect(last).toContain("This is a conversation turn");
        expect(last).not.toContain("stopped by a usage limit");
        expect(r.claim.state).toMatchObject({ decision: "Use the second.", resumeSession: null });
        expect(r.claim.state.conversation ?? null).toBeNull();
      }, 60_000);
    }

    for (const [name, session] of [["without a session", null], ["with another harness's session", { harness: "pi" as const }]] as const) {
      it(`postpones a fresh retried turn ${name} instead of settling it`, async () => {
        const w = await turn("plan", "claude-fable-5-2", "product", [SESSION, DECIDED], session, true);
        let r = await step(w.deps, w.c);
        expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: UNTIL, conversation: { retried: true } });
        expect(r.claim.state.resumeSession).toEqual(w.S);
        w.setNow("2026-10-29T07:11:00Z");
        for (let i = 0; i < 3 && w.adapter.ran.length < 2; i++) r = await step(w.deps, r.claim);
        expect(w.adapter.resumes).toEqual([undefined, undefined]);
        const last = prompts(w, "plan").at(-1)!;
        expect(last).toContain("Which layout?");
        expect(last).toContain("why not the second?");
        expect(r.claim.state).toMatchObject({ decision: "Use the second." });
      }, 60_000);
    }
  });

  describe("an answered resume that meets a limit (issue #467)", () => {
    const SETTLED = { conversation: "settled", decision: "The maintainer replied done.", findings: [] };
    const CAP: Question = { kind: "capability", question: "Can you renew the SSO login?", options: [{ label: "done", cost: "a login" }], recommendation: "done" };
    const asking = (worktree: string) => ({ harness: "fake" as const, model: "claude-sonnet-5-6", session_id: "asking-session", worktree });
    /** The #130 state: implement asked a capability question in its own session, and the maintainer answered it. */
    function answered(claim: Claim): Claim {
      const paused = { ...claim.state, stage: "paused" as const, plan: plan as never, question: CAP, askingStage: "implement" as const, resumeSession: asking(claim.worktree) };
      return { ...claim, state: transition(paused, { type: "answered", answer: "done", questionId: 1 }).state };
    }

    it("waits for the reset instead of failing implement when the fallback returns the conversation shape, and resumes the asking session after it", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [SETTLED, SETTLED] }, "2026-10-29T02:58:53Z");
      const c = answered(w.claim);
      expect(c.state).toMatchObject({ stage: "implement", attempt: 1, answer: "Question #1: done" });
      expect(c.state.conversation ?? null).toBeNull();
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      // The resume met the session limit, and its fallback returned a conversation turn it was never asked for.
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol"]);
      expect(w.logs.find((l) => l.kind === "fallback-wrong-kind")).toMatchObject({ issue: 7, stage: "implement", attempt: 1, resume_session: "asking-session" });
      // No attempt is spent and nothing is failed: the claim waits for the primary's reset with the asking session kept.
      expect(r.status).toBe("waiting");
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "implement", attempt: 1, rescues: 0, postponedUntil: "2026-10-29T07:10:00.000Z", resumeSession: asking(w.claim.worktree), answer: "Question #1: done", fallbackWrongKind: true });
      expect(r.claim.state.history.filter((h) => /failed/.test(h))).toEqual([]);
      expect(w.logs.filter((l) => l.kind === "stale-branch-dropped")).toEqual([]);
      // After the reset the asking session is resumed on its own model, with the reply prompt.
      w.setNow("2026-10-29T07:11:00Z");
      for (let i = 0; i < 3 && w.adapter.ran.length < 3; i++) r = await step(w.deps, r.claim);
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol", "implement:claude-sonnet-5-6"]);
      const last = readdirSync(w.paths.runs).filter((d) => d.startsWith("7-implement-")).sort().at(-1)!;
      expect(readFileSync(join(w.paths.runs, last, "prompt.md"), "utf8")).toMatch(/^Question #1: done\n\nContinue implement in work mode\./);
      // That run met no limit, so the next limit may take the fallback again.
      expect(r.claim.state.fallbackWrongKind).toBeUndefined();
    }, 60_000);

    it("after one wrong-kind fallback, a later limit waits for the reset without running the fallback again", async () => {
      const LATER = "You've hit your session limit · resets 2pm (Europe/Berlin)";
      const w = await world({ "claude-sonnet-5-6": [SESSION, LATER], "openai/gpt-6.1-sol": [SETTLED, SETTLED] }, "2026-10-29T02:58:53Z");
      const c = answered(w.claim);
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "waiting", fallbackWrongKind: true });
      // After the reset the resume meets a new limit: no second fallback run, the claim waits again with the session kept.
      w.setNow("2026-10-29T07:11:00Z");
      for (let i = 0; i < 3 && w.adapter.ran.length < 3; i++) r = await step(w.deps, r.claim);
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol", "implement:claude-sonnet-5-6"]);
      const reset = JSON.parse(readFileSync(w.paths.quota, "utf8")).limits.claude.resets_at as string;
      expect(Date.parse(reset)).toBeGreaterThan(Date.parse("2026-10-29T07:11:00Z"));
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "implement", attempt: 1, resumeSession: asking(w.claim.worktree), fallbackWrongKind: true, postponedUntil: reset });
      expect(r.claim.state.history.filter((h) => /failed/.test(h))).toEqual([]);
      expect(w.logs.filter((l) => l.kind === "fallback-wrong-kind")).toHaveLength(1);
      // A launch the book would move to the fallback waits too.
      const planned = at(r.claim, { stage: "implement", postponedUntil: null, resumeSession: null });
      r = await step(w.deps, planned);
      expect(w.adapter.ran).toHaveLength(3);
      expect(r.claim.state).toMatchObject({ stage: "waiting", fallbackWrongKind: true, postponedUntil: reset });
      expect(w.logs.filter((l) => l.kind === "quota-wait").at(-1)).toMatchObject({ stage: "implement", model: "claude-sonnet-5-6", reason: "fallback returned a conversation turn before; waiting for the primary" });
      // Spec 492 AC-1: that wait is one quota.deferred event on the primary's limit.
      const deferred = quotaDeferred(w.paths);
      expect(deferred).toHaveLength(1);
      expect(deferred[0]!.issue).toBe(7);
      expect(deferred[0]!.payload).toEqual({ key: "claude", scope: "session", resets_at: reset, stage: "implement", model: "claude-sonnet-5-6", cause: "limit" });
      expect(deferred[0]!.payload.resets_at).toBe(r.claim.state.postponedUntil);
    }, 60_000);

    it("spec 492: a model limit moves a plan stage with the wrong-kind flag to a wait that is a quota.deferred event, and without the flag to its fallback", async () => {
      const book = JSON.stringify({ limits: { "claude:fable": { key: "claude:fable", scope: "model", resets_at: "2026-10-29T12:00:00.000Z", source: "stated", reason: FABLE, hit_at: "2026-10-29T02:59:00.000Z", run_id: "x" } } });
      const w = await world({}, "2026-10-29T03:00:00Z");
      writeFileSync(w.paths.quota, book);
      const c = at(w.claim, { stage: "plan", fallbackWrongKind: true });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual([]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T12:00:00.000Z", fallbackWrongKind: true });
      const deferred = quotaDeferred(w.paths);
      expect(deferred).toHaveLength(1);
      expect(deferred[0]!.issue).toBe(7);
      expect(deferred[0]!.payload).toEqual({ key: "claude:fable", scope: "model", resets_at: "2026-10-29T12:00:00.000Z", stage: "plan", model: "claude-fable-5-2", cause: "limit" });
      const events = readdirSync(w.paths.events).flatMap((f) => readFileSync(join(w.paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown> }));
      expect(events.find((e) => e.kind === "chain.transition" && e.payload.to === "waiting")?.payload).toMatchObject({ quota: true });

      const f = await world({ "openai/gpt-6.3-astra": [plan], "claude-opus-5-6": [plan] }, "2026-10-29T03:00:00Z");
      writeFileSync(f.paths.quota, book);
      const c2 = at(f.claim, { stage: "plan" });
      await writeClaim(f.paths, c2);
      await step(f.deps, c2);
      expect(f.adapter.ran).toHaveLength(1);
      expect(f.adapter.ran[0]).not.toBe("plan:claude-fable-5-2");
      expect(f.logs.filter((l) => l.kind === "quota-fallback")).toHaveLength(1);
      expect(quotaDeferred(f.paths)).toEqual([]);
    }, 60_000);

    it("a fallback run that wrote the conversation shape but failed for another reason still fails the stage", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [{ crash: SETTLED }] }, "2026-10-29T02:58:53Z");
      const c = answered(w.claim);
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol"]);
      expect(r.claim.state.history.at(-1)).toBe("implement attempt 1 failed: harness crashed");
      expect(r.claim.state.fallbackWrongKind).toBeUndefined();
      expect(w.logs.filter((l) => l.kind === "fallback-wrong-kind")).toEqual([]);
    }, 60_000);

    it("a planned fallback run of an answered stage that returns the conversation shape waits too, and spends no attempt", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [SETTLED] }, "2026-10-29T02:58:53Z");
      // The limit is already in the book: the book launches implement on its fallback directly.
      await observeRun(w.paths, {
        run_id: "u", issue: 7, stage: "implement", attempt: 1, outcome: "failed", harness: "claude", model: "claude-sonnet-5-6", cost_usd: 0, input_tokens: 0, output_tokens: 0,
        cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: "2026-10-29T02:58:00Z", ended_at: "2026-10-29T02:58:01Z", events_path: "",
      }, { outcome: "failed", reason: SESSION, apiErrorStatus: 429, finalText: null }, new Date("2026-10-29T02:58:53Z"));
      const c = at(w.claim, { stage: "implement", attempt: 1, plan: plan as never, answer: "Question #1: done", answerQuestionId: 1, answerQuestionIds: [1], answerKind: "capability", resumeSession: null });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["implement:openai/gpt-6.1-sol"]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "implement", attempt: 1, resumeSession: null });
      expect(r.claim.state.history.filter((h) => /failed/.test(h))).toEqual([]);
    }, 60_000);

    it("a fallback run with no answer that returns the conversation shape still fails the stage (spec 044 AC-3)", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [SETTLED] }, "2026-10-29T02:58:53Z");
      const c = at(w.claim, { stage: "implement", attempt: 1, plan: plan as never });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol"]);
      expect(r.claim.state.history.at(-1)).toBe("implement attempt 1 failed: result: invalid: conversation turn outside a conversation");
      expect(w.logs.filter((l) => l.kind === "fallback-wrong-kind")).toEqual([]);
    }, 60_000);
  });

  describe("a postponed run keeps the asking session (spec 124 AC-2, AC-5)", () => {
    const CAP: Question = { kind: "capability", question: "Can you renew the SSO login?", options: [{ label: "done", cost: "a login" }], recommendation: "done" };
    const asking = (worktree: string, harness: "fake" | "pi" = "fake") => ({ harness, model: "claude-fable-5-2", session_id: "asking-session", worktree });
    /** A plan (strong tier) that asked a capability question in its own session, answered. */
    function answeredPlan(claim: Claim, harness: "fake" | "pi" = "fake"): Claim {
      const paused = { ...claim.state, stage: "paused" as const, question: CAP, askingStage: "plan" as const, resumeSession: asking(claim.worktree, harness) };
      return { ...claim, state: transition(paused, { type: "answered", answer: "done", questionId: 1 }).state };
    }
    const lastPrompt = (paths: ReturnType<typeof statePaths>) =>
      readFileSync(join(paths.runs, readdirSync(paths.runs).filter((d) => d.startsWith("7-plan-")).sort().at(-1)!, "prompt.md"), "utf8");

    const cases: { name: string; answers: Record<string, unknown[]>; before: (string | undefined)[]; cut?: true }[] = [
      { name: "a strong-tier resume that meets the session limit", answers: { "claude-fable-5-2": [SESSION, plan] }, before: ["asking-session"], cut: true },
      // The model-only limit takes the next-best model, and that run meets a limit too: afterFallback postpones.
      { name: "a quota fallback run that is postponed", answers: { "claude-fable-5-2": [FABLE, plan], "claude-opus-5-6": [SESSION] }, before: ["asking-session", undefined] },
    ];
    for (const c of cases) {
      it(`waits with the session after ${c.name}, and resumes it after the wait`, async () => {
        const w = await withoutPlanFallback(c.answers, "2026-10-29T02:58:53Z");
        const claim = answeredPlan(w.claim);
        await writeClaim(w.paths, claim);
        let r = await step(w.deps, claim);
        expect(w.adapter.resumes).toEqual(c.before);
        // Spec 260 AC-5: a session cut by the session limit is marked with the run that was cut.
        const kept = c.cut ? { ...asking(w.claim.worktree), cut_run_id: expect.any(String) } : asking(w.claim.worktree);
        expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", resumeSession: kept, attempt: 1, rescues: 0 });
        expect(r.claim.state.history).toEqual(claim.state.history);
        expect((await readClaim(w.paths, 7))?.state.resumeSession).toEqual(kept);
        // A commit on origin's main that a fresh preparation would sync the worktree to.
        git(w.pair.repo, "commit", "--allow-empty", "-q", "-m", "marker");
        git(w.pair.repo, "push", "-q", "origin", "HEAD:main");
        const before = head(w.claim.worktree);
        w.setNow(new Date(Date.parse(r.claim.state.postponedUntil!) + 60_000).toISOString());
        for (let i = 0; i < 3 && w.adapter.resumes.length === c.before.length; i++) r = await step(w.deps, r.claim);
        expect(w.adapter.resumes).toEqual([...c.before, "asking-session"]);
        // Spec 205 AC-1, AC-3: the resumed preparation fast-forwards the plan's clean branch, and the reply prompt says so.
        const main = git(w.pair.repo, "rev-parse", "origin/main").trim();
        expect(lastPrompt(w.paths)).toMatch(new RegExp(`^${c.cut ? "The earlier run of this stage was stopped by a usage limit" : "Question #1: done"}[^]*?\\n\\n\`origin/main\` moved since this stage asked, and the scheduler fast-forwarded the worktree's branch \`issue-7\` from ${before.slice(0, 7)} to ${main.slice(0, 7)}[^]*\\n\\nContinue plan in work mode\\.`));
        expect(head(w.claim.worktree)).toBe(main);
        expect(r.claim.state.resumeSession).toBeNull();
      }, 60_000);
    }

    it("a resumed run after a postponed one still carries the fast-forward note, origin/main unmoved since (spec 205 AC-3)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [SESSION, plan] }, "2026-10-29T02:58:53Z");
      const claim = answeredPlan(w.claim);
      const asked = head(w.claim.worktree);
      claim.state.heldWork = [{ branch: "issue-7", head: asked }];
      await writeClaim(w.paths, claim);
      git(w.pair.repo, "commit", "--allow-empty", "-q", "-m", "marker");
      git(w.pair.repo, "push", "-q", "origin", "HEAD:main");
      const main = git(w.pair.repo, "rev-parse", "origin/main").trim();
      let r = await step(w.deps, claim);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeSession: asking(w.claim.worktree) });
      expect(head(w.claim.worktree)).toBe(main);
      w.setNow(new Date(Date.parse(r.claim.state.postponedUntil!) + 60_000).toISOString());
      w.logs.length = 0;
      for (let i = 0; i < 3 && w.adapter.resumes.length === 1; i++) r = await step(w.deps, r.claim);
      expect(w.adapter.resumes).toEqual(["asking-session", "asking-session"]);
      expect(w.logs.some((l) => l.kind === "resume-tree-advanced")).toBe(false);
      expect(lastPrompt(w.paths)).toContain(`fast-forwarded the worktree's branch \`issue-7\` from ${asked.slice(0, 7)} to ${main.slice(0, 7)}`);
    }, 60_000);

    it("a run that is fresh because the harness changed keeps the session when it is postponed or host-refused (AC-5)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [SESSION, plan] }, "2026-10-29T02:58:53Z");
      const claim = answeredPlan(w.claim, "pi");
      await writeClaim(w.paths, claim);
      const r = await step(w.deps, claim);
      expect(w.logs.some((l) => l.kind === "resume-fresh")).toBe(true);
      expect(w.adapter.resumes).toEqual([undefined]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeSession: asking(w.claim.worktree, "pi") });

      const refused = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T02:58:53Z");
      const claim2 = answeredPlan(refused.claim, "pi");
      await writeClaim(refused.paths, claim2);
      refused.deps.adapterFor = () => ({ ...refused.adapter, hostRefusal: () => "ENOSPC" });
      await expect(step(refused.deps, claim2)).rejects.toMatchObject({ code: "ENOSPC" });
      expect(refused.adapter.resumes).toEqual([undefined]);
      expect((await readClaim(refused.paths, 7))?.state.resumeSession).toEqual(asking(refused.claim.worktree, "pi"));
    }, 60_000);
  });

  describe("an unresumable session gets the launch decision (spec 535)", () => {
    const lim = (key: string, scope: string) => ({ key, scope, resets_at: "2026-10-31T10:00:00.000Z", source: "stated", reason: "x", hit_at: "2026-10-29T02:59:00.000Z", run_id: "x" });
    const limits = (w: { paths: ReturnType<typeof statePaths> }) => writeFileSync(w.paths.quota, JSON.stringify({ limits: { claude: lim("claude", "weekly"), "claude:fable": lim("claude:fable", "model") } }));
    const ask = (worktree: string, harness: string, extra: Record<string, unknown> = {}) => ({ harness, model: "claude-fable-5-2", session_id: "asking-session", worktree, ...extra });
    const answered = (c: Claim, harness: string, extra: Record<string, unknown> = {}): Claim => ({ ...c, state: { ...c.state, stage: "plan" as const, resumeStage: "plan" as const, resumeSession: ask(c.worktree, harness, extra) as never } });

    it("AC-1, AC-3: a fallback run replaces the limited model and is not resumed; one resume-fresh line", async () => {
      const w = await world({ "openai/gpt-6.3-astra": [plan] }, "2026-10-29T03:00:00Z");
      limits(w);
      const claim = answered(w.claim, "pi");
      await writeClaim(w.paths, claim);
      await step(w.deps, claim);
      expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
      expect(w.adapter.resumes).toEqual([undefined]);
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toMatchObject([{ from: "claude-fable-5-2", to: "openai/gpt-6.3-astra" }]);
      expect(w.logs.filter((l) => l.kind === "resume-fresh" && l.reason === "harness changed")).toHaveLength(1);
    }, 60_000);
    it("AC-1: without the stage's fallback it waits, marks a limit wait and keeps the session", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      delete w.deps.stages.plan.fallback;
      limits(w);
      const claim = answered(w.claim, "pi");
      await writeClaim(w.paths, claim);
      const r = await step(w.deps, claim);
      expect(w.adapter.ran).toEqual([]);
      expect(w.logs.some((l) => l.kind === "quota-wait" && l.model === "claude-fable-5-2")).toBe(true);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeSession: ask(w.claim.worktree, "pi") });
      expect((await readClaim(w.paths, 7))?.limit_wait).toBe(true);
    }, 60_000);
    it("AC-3: a decision on the session's own harness is still not resumed", async () => {
      const w = await world({ "claude-opus-5-6": [plan] }, "2026-10-29T03:00:00Z");
      delete w.deps.stages.plan.fallback;
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { "claude:fable": lim("claude:fable", "model") } }));
      const claim = answered(w.claim, "pi");
      await writeClaim(w.paths, claim);
      await step(w.deps, claim);
      expect(w.adapter.ran).toEqual(["plan:claude-opus-5-6"]);
      expect(w.adapter.resumes).toEqual([undefined]);
    }, 60_000);
    it("AC-2: an unresumable cut session under a limit on its own model is not waited on", async () => {
      const w = await world({ "openai/gpt-6.3-astra": [plan] }, "2026-10-29T03:00:00Z");
      w.deps.stages.plan = { ...w.deps.stages.plan, harness: "pi", model: "openai/gpt-6.3-astra", fallback: undefined };
      limits(w);
      const claim = answered(w.claim, "claude", { cut_run_id: "cut-1" });
      await writeClaim(w.paths, claim);
      await step(w.deps, claim);
      expect(w.logs.some((l) => l.kind === "resume-fresh" && l.reason === "model limited")).toBe(false);
      expect(w.logs.some((l) => l.kind === "quota-wait" && String(l.reason).startsWith("cut session"))).toBe(false);
      expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
      expect(w.adapter.resumes).toEqual([undefined]);
    }, 60_000);
    it("AC-1: with a stopper ahead and the headroom reserved, the run is held by the decision", async () => {
      const FM = "claude-fable-5-2";
      const w = await world({ [FM]: [plan] }, "2026-10-29T06:14:39Z");
      const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
      writeFileSync(w.paths.quota, JSON.stringify({
        capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
        costs: { [`plan|${FM}`]: [8], [`implement|claude-sonnet-5-6`]: [12], [`review|claude-opus-5-6`]: [4] },
        window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: 14, model_spend_usd: { [FM]: 14 } },
      }));
      await writeClaim(w.paths, { issue: 884, state: { ...initialChainState(884), stage: "implement" as never, track: "issue", sensitive: true }, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
      w.deps.priority = { mustHold: () => null, beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [884], markReady() {}, markNotReady() {}, settleNotStarted() {} };
      // The session's model is an OpenAI one, as in the case on record: the pinned-run gate would admit it,
      // so only the decision on the stage's own request (claude-fable-5-2) holds it.
      const claim = answered(w.claim, "pi", { model: "openai/gpt-6.3-astra" });
      await writeClaim(w.paths, claim);
      const r = await step(w.deps, claim);
      expect(w.adapter.ran).toEqual([]);
      expect(r.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
      expect(r.claim.state.resumeSession).toEqual(ask(w.claim.worktree, "pi", { model: "openai/gpt-6.3-astra" }));
    }, 60_000);
    it("AC-4: a resumable fake session logs no resume-fresh line", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      const claim = answered(w.claim, "fake");
      await writeClaim(w.paths, claim);
      await step(w.deps, claim);
      expect(w.logs.some((l) => l.kind === "resume-fresh")).toBe(false);
      expect(w.adapter.resumes).toEqual(["asking-session"]);
    }, 60_000);
    it("AC-5: the outlook is the launch decision for an unresumable session and has no effect", async () => {
      const w = await world({}, "2026-10-29T03:00:00Z");
      limits(w);
      const bytes = readFileSync(w.paths.quota, "utf8");
      const logsBefore = w.logs.length;
      const eventsBefore = (existsSync(w.paths.events) ? readdirSync(w.paths.events).map((f) => readFileSync(join(w.paths.events, f), "utf8")).join("\n") : "");
      const now = new Date("2026-10-29T03:00:00Z");
      const c = answered(w.claim, "pi");
      c.state = { ...c.state, stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-31T12:00:00.000Z" };
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toEqual({ kind: "run" });
      // AC-2 in the outlook: a `pi` stage with a cut session of harness `claude` under the `claude` limit is
      // not waited on for the session's model; it gets the launch decision for the stage's request.
      const piDeps = { ...w.deps, stages: { ...w.deps.stages, plan: { ...w.deps.stages.plan, harness: "pi", model: "openai/gpt-6.3-astra", fallback: undefined } } } as typeof w.deps;
      const cut = answered(w.claim, "claude", { cut_run_id: "cut-1" });
      cut.state = { ...cut.state, stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-31T12:00:00.000Z" };
      expect(await launchOutlook(piDeps, cut, await readBook(w.paths), now)).toEqual({ kind: "run" });
      expect(readFileSync(w.paths.quota, "utf8")).toBe(bytes);
      expect(w.logs.length).toBe(logsBefore);
      expect((existsSync(w.paths.events) ? readdirSync(w.paths.events).map((f) => readFileSync(join(w.paths.events, f), "utf8")).join("\n") : "")).toBe(eventsBefore);
    }, 60_000);
  });

  describe("a limit never fails a stage (spec 344 AC-3 to AC-5)", () => {
    const CHATGPT = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
    const spent = { attempt: 2, rescues: 1, specRescues: 1, replans: 1, specRevisions: 1, chainFailures: { count: 2, last: "boom" } };
    const NOW = "2026-10-29T02:58:53Z";
    const RESET = "2026-10-29T07:10:00.000Z";

    it.each([
      ["no fallback", "claude-sonnet-5-6", { rescueRun: false }, true, RESET],
      ["over the cost cap", "claude-sonnet-5-6", { rescueRun: false }, false, new Date(NOW).toISOString()],
      ["a rescue", "claude-fable-5-2", { rescueRun: true }, false, RESET],
    ])("postpones a limited primary run and spends nothing: %s", async (_name, model, patch, noFallback, until) => {
      const w = await world({ [model]: [SESSION] }, NOW);
      if (noFallback) delete w.deps.stages.implement.fallback;
      w.deps.cfg = { ...w.deps.cfg, retry_cost_limit_usd: 0.1, rescue_model: "claude-fable-5-2" };
      const c = at(w.claim, { stage: "implement", ...spent, ...patch });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual([`implement:${model}`]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "implement", postponedUntil: until, history: c.state.history, ...spent, ...patch });
    }, 60_000);

    it("waits 15 minutes over the cost cap when the book holds no covering limit", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION] }, NOW);
      w.deps.cfg = { ...w.deps.cfg, retry_cost_limit_usd: 0.1 };
      w.deps.adapterFor = () => ({ ...w.adapter, quotaHarness: "fake" as const });
      const c = at(w.claim, { stage: "implement" });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T03:13:53.000Z" });
    }, 60_000);

    it("postpones when the in-run fallback meets ChatGPT's limit, records pi:openai once and keeps the commits", async () => {
      const w = await world({ "claude-sonnet-5-6": [SESSION], "openai/gpt-6.1-sol": [CHATGPT] }, NOW);
      const build = w.adapter.buildCommand;
      let commits = 0;
      w.adapter.buildCommand = (run) => { if (commits++ === 0) commitIn(run.worktree, { "a.txt": "partial\n" }, "partial"); return build(run); };
      const pi = { ...w.adapter, quotaHarness: "pi" as const, judge: (...args: Parameters<Adapter["judge"]>) => ({ ...w.adapter.judge(...args), ...piAdapter.judge([{ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: CHATGPT } }, { type: "agent_end" }], 0, false) }) };
      w.deps.adapterFor = (harness) => harness === "pi" ? pi : w.adapter;
      const c = at(w.claim, { stage: "implement", ...spent });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["implement:claude-sonnet-5-6", "implement:openai/gpt-6.1-sol"]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: RESET, ...spent });
      const kept = head(w.claim.worktree);
      expect((await readClaim(w.paths, 7))!.state.heldWork).toEqual([{ branch: "issue-7", head: kept, carried: CHATGPT }]);
      expect(w.logs.filter((l) => l.kind === "held-work")).toHaveLength(1);
      expect(w.logs.filter((l) => l.kind === "quota-limit" && l.key === "pi:openai")).toHaveLength(1);
      const events = readdirSync(w.paths.events).flatMap((f) => readFileSync(join(w.paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: { key?: string } }));
      expect(events.filter((e) => e.kind === "quota.limit" && e.payload.key === "pi:openai")).toHaveLength(1);
      // After the reset the next run starts from the held head.
      w.setNow("2026-10-29T07:11:00Z");
      let next = r;
      for (let i = 0; i < 2; i++) next = await step(w.deps, next.claim);
      expect(w.adapter.ran).toHaveLength(3);
      expect(w.logs.filter((l) => l.kind === "recovered-commits")).toEqual([]);
    }, 60_000);

    it("postpones a fallback the launch decision chose, and keeps no hold without commits", async () => {
      const w = await world({ "openai/gpt-6.1-sol": [CHATGPT] }, NOW);
      await observeRun(w.paths, { run_id: "x", issue: 9, stage: "implement", attempt: 1, outcome: "failed", harness: "claude", model: "claude-sonnet-5-6", cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: NOW, ended_at: NOW, events_path: "" },
        { outcome: "failed", reason: SESSION, apiErrorStatus: 429, finalText: null }, new Date(NOW));
      const c = at(w.claim, { stage: "implement", ...spent });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["implement:openai/gpt-6.1-sol"]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: RESET, heldWork: [], ...spent });
    }, 60_000);

    it("launches an Astra stage under a Fable limit on Opus, not Sol, once ChatGPT is limited", async () => {
      const w = await world({ "claude-fable-5-2": [FABLE], "openai/gpt-6.3-astra": [CHATGPT], "claude-opus-5-6": [plan] }, "2026-10-29T07:15:00Z");
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      const waiting = await step(w.deps, c);
      expect(waiting.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T07:15:00.000Z" });
      const done = await step(w.deps, at(waiting.claim, { stage: "plan", postponedUntil: null }));
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra", "plan:claude-opus-5-6"]);
      expect(done.claim.state.stage).toBe("implement");
    }, 60_000);
  });

  it.each([
    [FABLE, "claude-opus-5-6"],
    [SESSION, "openai/gpt-6.1-sol"],
  ])("advances past limited Astra after %s", async (limit, next) => {
    const now = "2026-10-29T07:15:00Z";
    const w = await world({ "claude-fable-5-2": [limit], "openai/gpt-6.3-astra": ["429"], [next]: [plan] }, now);
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const waiting = await step(w.deps, c);
    expect(waiting.claim.state).toMatchObject({ stage: "waiting", postponedUntil: new Date(now).toISOString() });
    const done = await step(w.deps, at(waiting.claim, { stage: "plan", postponedUntil: null }));
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra", `plan:${next}`]);
    expect(done.claim.state.stage).toBe("implement");
  }, 60_000);

  it("moves a strong stage to the preferred Astra model on a model-only limit, then launches there directly (AC-9)", async () => {
    const w = await world({ "claude-fable-5-2": [FABLE], "openai/gpt-6.3-astra": [plan, plan] }, "2026-10-29T07:15:00Z");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([{ kind: "quota-fallback", issue: 7, stage: "plan", from: "claude-fable-5-2", to: "openai/gpt-6.3-astra", key: "claude:fable" }]);
    const again = at(r.claim, { stage: "plan" });
    await step(w.deps, again);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra", "plan:openai/gpt-6.3-astra"]);
    const usage = readdirSync(w.paths.usage).map((f) => JSON.parse(readFileSync(join(w.paths.usage, f), "utf8")).model).sort();
    expect(usage).toEqual(["claude-fable-5-2", "openai/gpt-6.3-astra", "openai/gpt-6.3-astra"]);
  }, 60_000);

  it("moves a rescue to the next-best Claude model under a Fable limit, then launches there directly (AC-9; ADR 0003 amendment 2026-11-17)", async () => {
    const w = await world({ "claude-fable-5-2": [FABLE], "claude-opus-5-6": [plan, plan] }, "2026-10-29T07:15:00Z");
    const c = at(w.claim, { stage: "plan", rescueRun: true, rescues: 1 });
    await writeClaim(w.paths, c);
    let r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
    expect(r.claim.state).toMatchObject({ stage: "implement", rescueRun: false, rescues: 1 });
    expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([{ kind: "quota-fallback", issue: 7, stage: "plan", from: "claude-fable-5-2", to: "claude-opus-5-6", key: "claude:fable" }]);
    expect(w.logs.filter((l) => l.kind === "stage").at(-1)).toMatchObject({ outcome: "ok", rescue: true, fallback: "claude-opus-5-6", run_id: expect.stringMatching(/-rescue-fallback$/) });
    // Started again while the Fable limit holds, the rescue launches on Opus without a 429 first.
    w.setNow("2026-10-29T07:20:00Z");
    r = await step(w.deps, at(r.claim, { stage: "plan", rescueRun: true }));
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6", "plan:claude-opus-5-6"]);
    expect(r.claim.state).toMatchObject({ stage: "implement", rescueRun: false, rescues: 1 });
    expect(w.logs.filter((l) => l.kind === "stage").at(-1)).toMatchObject({ outcome: "ok", rescue: true, fallback: "claude-opus-5-6", run_id: expect.stringMatching(/-rescue-fallback$/) });
  }, 60_000);

  it("postpones a rescue when the fallback model is limited too (AC-9, spec 006 AC-27)", async () => {
    const w = await world({ "claude-fable-5-2": [FABLE], "claude-opus-5-6": ["You've hit your Opus limit · resets 9pm (UTC)"] }, "2026-10-29T07:15:00Z");
    const c = at(w.claim, { stage: "plan", rescueRun: true, rescues: 1 });
    await writeClaim(w.paths, c);
    let r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", rescueRun: true, rescues: 1, postponedUntil: "2026-10-29T07:30:00.000Z" });
    // Started again while both limits hold, the rescue waits and runs nothing.
    r = await step(w.deps, at(r.claim, { stage: "plan", postponedUntil: null }));
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", rescueRun: true, rescues: 1 });
    expect(w.logs.filter((l) => l.kind === "quota-wait").at(-1)).toMatchObject({ stage: "plan", key: "claude:fable" });
  }, 60_000);

  describe("a run over retry_cost_limit_usd cut off by a model-only limit (spec 190)", () => {
    const NOW = "2026-10-29T07:15:00Z";
    const OPUS = "You've hit your Opus limit · resets 9pm (UTC)";
    const over = async (answers: Record<string, unknown[]>) => {
      const w = await withoutPlanFallback(answers, NOW);
      // the fake run costs 0.5, so a cap of 0.1 puts it over
      w.deps.cfg = { ...w.deps.cfg, retry_cost_limit_usd: 0.1 };
      return w;
    };
    const waitLines = (w: { logs: Record<string, unknown>[] }) => w.logs.filter((l) => l.kind === "quota-wait");

    it("relaunches a plan stage on the fallback model at the next tick (AC-1, AC-2)", async () => {
      const now = "2026-11-21T09:31:39.000Z";
      const reset = "2026-11-26T10:00:00.000Z";
      const w = await withoutPlanFallback({
        "claude-fable-5-2": ["You've hit your Fable limit · resets Nov 26, 11am (Europe/Berlin)"],
        "claude-opus-5-6": [plan],
      }, now);
      w.deps.cfg = { ...w.deps.cfg, retry_cost_limit_usd: 1 };
      const baseUsage = w.adapter.usage;
      w.adapter.usage = (e) => ({ ...baseUsage(e), cost_usd: 2.57 });
      const c = at(w.claim, { stage: "plan" });
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
      expect(JSON.parse(readFileSync(w.paths.quota, "utf8")).limits["claude:fable"]).toMatchObject({ scope: "model", resets_at: reset });
      const waiting = (await readClaim(w.paths, 7))!;
      expect(waiting.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: now, attempt: c.state.attempt, rescues: c.state.rescues });
      expect(waiting.state.history).toEqual(c.state.history);
      expect(waitLines(w)).toEqual([expect.objectContaining({
        issue: 7, stage: "plan", model: "claude-fable-5-2", key: "claude:fable", until: now,
        reason: "run cost 2.57 is over retry_cost_limit_usd 1; relaunching on claude-opus-5-6 at the next tick",
      })]);
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([]);
      // Let the persisted wait expire normally, without clearing postponedUntil or rewriting the stage.
      w.setNow("2026-11-21T09:32:39.000Z");
      r = await step(w.deps, waiting);
      expect(r.claim.state).toMatchObject({ stage: "plan", attempt: c.state.attempt });
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
      r = await step(w.deps, (await readClaim(w.paths, 7))!);
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
      expect(r.claim.state.stage).toBe("implement");
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([{ kind: "quota-fallback", issue: 7, stage: "plan", from: "claude-fable-5-2", to: "claude-opus-5-6", key: "claude:fable" }]);
      const usage = readdirSync(w.paths.usage).map((f) => JSON.parse(readFileSync(join(w.paths.usage, f), "utf8")).model).sort();
      expect(usage).toEqual(["claude-fable-5-2", "claude-opus-5-6"]);
    }, 60_000);

    it("relaunches a rescue on the fallback model (AC-1, AC-2)", async () => {
      const w = await over({ "claude-fable-5-2": [FABLE], "claude-opus-5-6": [plan] });
      const c = at(w.claim, { stage: "plan", rescueRun: true, rescues: 1 });
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
      expect(r.claim.state).toMatchObject({ stage: "waiting", rescueRun: true, rescues: 1, postponedUntil: new Date(NOW).toISOString() });
      r = await step(w.deps, at(r.claim, { stage: "plan", postponedUntil: null }));
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toHaveLength(1);
      expect(w.logs.filter((l) => l.kind === "stage").at(-1)).toMatchObject({ outcome: "ok", fallback: "claude-opus-5-6", run_id: expect.stringMatching(/-rescue-fallback$/) });
    }, 60_000);

    it.each([false, true])("relaunches the costly fix rescue on Opus before the multi-day reset (fallback limited: %s; AC-1, AC-2, spec 006 AC-26/27)", async (fallbackLimited) => {
      const now = "2026-12-06T01:04:00.000Z";
      const reset = "2026-12-10T10:00:00.000Z";
      const answers: Record<string, unknown[]> = {
        "claude-fable-5-2": ["You've hit your Fable limit · resets Dec 10, 11am (Europe/Berlin)"],
        "claude-opus-5-6": [],
      };
      const w = await world(answers, now);
      answers["claude-opus-5-6"].push(fallbackLimited
        ? "You've hit your Opus limit · resets Dec 10, 11am (Europe/Berlin)"
        : { head_sha: w.sha, addressed: [] });
      w.deps.cfg = { ...w.deps.cfg, retry_cost_limit_usd: 1 };
      const costs = [2.98, 0.5];
      const baseUsage = w.adapter.usage;
      w.adapter.usage = (e) => ({ ...baseUsage(e), cost_usd: costs.shift()! });
      git(w.claim.worktree, "push", "-q", "-u", "origin", "HEAD:issue-7");
      // The fix stage is normally standard tier, with its own cross-provider fallback.
      // An active rescue must instead use the strongest available Claude model.
      expect(w.deps.stages.fix).toMatchObject({ model: "claude-sonnet-5-6", fallback: "openai/gpt-6.1-sol", tier: "standard" });
      const rescue = { rescueRun: true, rescueOn: "issue-7", rescueFirstRun: true, rescues: 1, attempt: 1, fixes: 0 };
      const c = at(w.claim, {
        stage: "fix", pr: { number: 9, head_sha: w.sha }, plan: plan as never,
        pendingFixInput: "Repair the firmware WASM runtime after the failed check.", ...rescue,
      });
      await writeClaim(w.paths, c);
      let r = await step(w.deps, c);
      expect(r.status).toBe("waiting");
      expect(w.adapter.ran).toEqual(["fix:claude-fable-5-2"]);
      expect(JSON.parse(readFileSync(w.paths.quota, "utf8")).limits["claude:fable"]).toMatchObject({ scope: "model", resets_at: reset });
      const waiting = (await readClaim(w.paths, 7))!;
      expect(waiting.state).toMatchObject({ stage: "waiting", resumeStage: "fix", postponedUntil: now, pendingFixInput: c.state.pendingFixInput, ...rescue });
      expect(waiting.state.history).toEqual(c.state.history);
      expect(waitLines(w)).toEqual([expect.objectContaining({
        issue: 7, stage: "fix", model: "claude-fable-5-2", key: "claude:fable", until: now,
        reason: "run cost 2.98 is over retry_cost_limit_usd 1; relaunching on claude-opus-5-6 at the next tick",
      })]);
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([]);

      w.setNow("2026-12-06T01:05:00.000Z");
      r = await step(w.deps, waiting);
      expect(r.claim.state).toMatchObject({ stage: "fix", pendingFixInput: c.state.pendingFixInput, ...rescue });
      expect(w.adapter.ran).toEqual(["fix:claude-fable-5-2"]);
      r = await step(w.deps, (await readClaim(w.paths, 7))!);
      expect(w.adapter.ran).toEqual(["fix:claude-fable-5-2", "fix:claude-opus-5-6"]);
      expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([
        { kind: "quota-fallback", issue: 7, stage: "fix", from: "claude-fable-5-2", to: "claude-opus-5-6", key: "claude:fable" },
      ]);
      expect(w.logs.filter((l) => l.kind === "stage").at(-1)).toMatchObject({
        outcome: fallbackLimited ? "failed" : "ok", rescue: true, fallback: "claude-opus-5-6",
        run_id: expect.stringMatching(/-rescue-fallback$/),
      });
      const usage = readdirSync(w.paths.usage).map((f) => JSON.parse(readFileSync(join(w.paths.usage, f), "utf8")));
      expect(usage).toEqual(expect.arrayContaining([
        expect.objectContaining({ model: "claude-fable-5-2", cost_usd: 2.98 }),
        expect.objectContaining({ model: "claude-opus-5-6", run_id: expect.stringMatching(/-rescue-fallback$/) }),
      ]));
      expect(usage).toHaveLength(2);
      if (fallbackLimited) {
        expect((await readClaim(w.paths, 7))?.state).toMatchObject({
          stage: "waiting", resumeStage: "fix", postponedUntil: reset, pendingFixInput: c.state.pendingFixInput, ...rescue,
        });
        w.setNow("2026-12-06T01:06:00.000Z");
        r = await step(w.deps, (await readClaim(w.paths, 7))!);
        expect(r.status).toBe("waiting");
        expect(w.adapter.ran).toEqual(["fix:claude-fable-5-2", "fix:claude-opus-5-6"]);
      } else {
        // Only the completed fix spends a round; neither quota postponement spent one.
        expect(r.claim.state).toMatchObject({ stage: "verify", rescueRun: false, rescueOn: "issue-7", rescues: 1, attempt: 1, fixes: 1 });
      }
    }, 60_000);

    it("waits for the reset when the fallback is off, limited too, the limit is weekly, or the claim holds fallbackWrongKind (AC-4)", async () => {
      const off = await over({ "claude-fable-5-2": [FABLE] });
      await off.deps.parameters!.setParameter("quota.model_limit_fallback", false, "maintainer");
      const weekly = await over({ "claude-fable-5-2": ["You've hit your weekly limit · resets Nov 3, 9am (Europe/Berlin)"] });
      delete weekly.deps.stages.plan.fallback;
      const both = await over({ "claude-fable-5-2": [FABLE] });
      delete both.deps.stages.plan.fallback;
      await observeRun(both.paths, {
        run_id: "u", issue: 7, stage: "plan", attempt: 1, outcome: "failed", harness: "claude", model: "claude-opus-5-6", cost_usd: 0, input_tokens: 0, output_tokens: 0,
        cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: NOW, ended_at: NOW, events_path: "",
      }, { outcome: "failed", reason: OPUS, apiErrorStatus: 429, finalText: null }, new Date(NOW));
      const wrong = await over({ "claude-fable-5-2": [FABLE] });
      for (const [w, extra, until] of [[off, {}, null], [weekly, {}, "2026-11-03T08:00:00.000Z"], [both, {}, null], [wrong, { fallbackWrongKind: true }, null]] as const) {
        const c = at(w.claim, { stage: "plan", ...extra });
        await writeClaim(w.paths, c);
        const r = await step(w.deps, c);
        expect(r.claim.state.stage).toBe("waiting");
        expect(r.claim.state.postponedUntil).not.toBe(new Date(NOW).toISOString());
        if (until) expect(r.claim.state.postponedUntil).toBe(until);
        expect(w.adapter.ran.filter((x) => x === "plan:claude-opus-5-6")).toEqual([]);
        expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([]);
      }
    }, 120_000);

    it("still retries in the run at or below the cap (AC-4)", async () => {
      const w = await withoutPlanFallback({ "claude-fable-5-2": [FABLE], "claude-opus-5-6": [plan] }, NOW);
      const r = await step(w.deps, at(w.claim, { stage: "plan" }));
      expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
      expect(r.claim.state.stage).toBe("implement");
    }, 60_000);

    describe("a resumed asking session under the stage model's limit (issue #1033)", () => {
      const CAP: Question = { kind: "capability", question: "Can you renew the SSO login?", options: [{ label: "done", cost: "a login" }], recommendation: "done" };
      const asking = (worktree: string, model: string) => ({ harness: "fake" as const, model, session_id: "asking-session", worktree });
      function answeredPlan(claim: Claim, model: string): Claim {
        const paused = { ...claim.state, stage: "paused" as const, question: CAP, askingStage: "plan" as const, resumeSession: asking(claim.worktree, model) };
        return { ...claim, state: transition(paused, { type: "answered", answer: "done", questionId: 1 }).state };
      }
      const fableLimited = (paths: ReturnType<typeof statePaths>) => observeRun(paths, {
        run_id: "u", issue: 7, stage: "plan", attempt: 1, outcome: "failed", harness: "claude", model: "claude-fable-5-2", cost_usd: 0, input_tokens: 0, output_tokens: 0,
        cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: NOW, ended_at: NOW, events_path: "",
      }, { outcome: "failed", reason: FABLE, apiErrorStatus: 429, finalText: null }, new Date(NOW));

      it("a session asked on the fallback model resumes there, not on the limited stage model (the #970 loop)", async () => {
        // #970: the session was asked on Opus, Fable is limited for days, and every run reported the session's cumulative
        // cost (over the cap): each tick resumed on Fable, met the 429 and was relaunched at the next tick, for ever.
        const w = await over({ "claude-fable-5-2": [FABLE, FABLE, FABLE], "claude-opus-5-6": [plan] });
        await fableLimited(w.paths);
        const c = answeredPlan(w.claim, "claude-opus-5-6");
        await writeClaim(w.paths, c);
        let r = await step(w.deps, c);
        for (let i = 0; i < 2 && r.claim.state.stage === "waiting"; i++) r = await step(w.deps, at(r.claim, { stage: "plan", postponedUntil: null }));
        expect(w.adapter.ran).toEqual(["plan:claude-opus-5-6"]);
        expect(w.adapter.resumes).toEqual(["asking-session"]);
        expect(r.claim.state).toMatchObject({ stage: "implement", resumeSession: null, attempt: 1 });
        const usage = readdirSync(w.paths.usage).filter((f) => f.startsWith("7-")).map((f) => JSON.parse(readFileSync(join(w.paths.usage, f), "utf8")));
        expect(usage).toEqual([expect.objectContaining({ model: "claude-opus-5-6", resumed_session_id: "asking-session" })]);
      }, 60_000);

      it("a session on the limited stage model that is relaunched over the cap takes the in-run fallback at its next resume, which costs nothing", async () => {
        const w = await over({ "claude-fable-5-2": [FABLE, FABLE], "claude-opus-5-6": [plan] });
        // The first resume did work before the limit cut it off; the next is refused before any turn (the claude adapter's cost, issue #1033).
        const costs = [0.5, 0];
        const base = w.adapter.usage;
        w.adapter.usage = (e) => ({ ...base(e), cost_usd: costs.shift() ?? 0 });
        const c = answeredPlan(w.claim, "claude-fable-5-2");
        await writeClaim(w.paths, c);
        let r = await step(w.deps, c);
        expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
        expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: new Date(NOW).toISOString(), resumeSession: asking(w.claim.worktree, "claude-fable-5-2") });
        r = await step(w.deps, at(r.claim, { stage: "plan", postponedUntil: null }));
        // Spec 190 AC-2: the resume meets the limit at no cost and takes the in-run retry, a fresh run (spec 124 AC-3).
        expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:claude-fable-5-2", "plan:claude-opus-5-6"]);
        expect(w.adapter.resumes).toEqual(["asking-session", "asking-session", undefined]);
        expect(r.claim.state).toMatchObject({ stage: "implement", resumeSession: null, attempt: 1 });
        expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([{ kind: "quota-fallback", issue: 7, stage: "plan", from: "claude-fable-5-2", to: "claude-opus-5-6", key: "claude:fable" }]);
      }, 60_000);

      it("a session whose own model is limited waits for that model's reset, and resumes there after it", async () => {
        const w = await over({ "claude-opus-5-6": [OPUS, plan] });
        delete w.deps.stages.plan.fallback; // Exercise the wait path without a cross-provider fallback.
        const c = answeredPlan(w.claim, "claude-opus-5-6");
        await writeClaim(w.paths, c);
        let r = await step(w.deps, c);
        expect(w.adapter.ran).toEqual(["plan:claude-opus-5-6"]);
        expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T21:00:00.000Z", resumeSession: asking(w.claim.worktree, "claude-opus-5-6") });
        w.setNow("2026-10-29T21:01:00Z");
        r = await step(w.deps, r.claim);
        for (let i = 0; i < 2 && w.adapter.ran.length < 2; i++) r = await step(w.deps, r.claim);
        expect(w.adapter.ran).toEqual(["plan:claude-opus-5-6", "plan:claude-opus-5-6"]);
        expect(w.adapter.resumes).toEqual(["asking-session", "asking-session"]);
        expect(r.claim.state.stage).toBe("implement");
      }, 60_000);
    });
  });

  it("caps a session wait at quota.session_window as set in the parameter store (AC-1, AC-8)", async () => {
    // 8:10 Berlin read an hour after it passed would be tomorrow; with a 2h window the wait is 2h.
    const w = await withoutPlanFallback({ "claude-fable-5-2": ["You've hit your session limit · resets 8:10am (Europe/Berlin)"] }, "2026-10-29T08:10:00Z");
    await w.deps.parameters!.setParameter("quota.session_window", "2h", "maintainer");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T10:10:00.000Z" });
    const book = JSON.parse(readFileSync(w.paths.quota, "utf8"));
    expect(book.window).toMatchObject({ start: "2026-10-29T08:10:00.000Z" });
    expect(book.limits.claude.resets_at).toBe("2026-10-29T10:10:00.000Z");
  }, 60_000);

  it("never moves a strong stage to another Claude model on a weekly limit (AC-9)", async () => {
    const w = await world({ "claude-fable-5-2": ["You've hit your weekly limit · resets Nov 3, 9am (Europe/Berlin)"], "openai/gpt-6.3-astra": [plan] }, "2026-10-29T07:15:00Z");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2", "plan:openai/gpt-6.3-astra"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(w.logs.find((l) => l.kind === "quota-fallback")).toMatchObject({ from: "claude-fable-5-2", to: "openai/gpt-6.3-astra" });
  }, 60_000);

  // Spec 289: one capacity sample ($22) and unequal plan costs (highest $6, median $4); $17.50 spent in the live window.
  // The old rule (two samples, median estimate) would have launched: 17.50 + 4 <= 22.
  async function lowSampleWorld(answers: Record<string, unknown[]> = { "claude-fable-5-2": [plan], "openai/gpt-6.3-astra": [plan] }) {
    const w = await world(answers, "2026-10-29T03:00:00Z");
    const u = (over: Record<string, unknown>) => ({
      run_id: `u${Math.random()}`, issue: 1, stage: "plan", attempt: 1, outcome: "ok" as const, harness: "claude" as const, model: "claude-fable-5-2", cost_usd: 4, input_tokens: 0, output_tokens: 0,
      cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: "", ended_at: "", events_path: "", ...over,
    });
    const okJ = { outcome: "ok" as const, reason: null, apiErrorStatus: null, finalText: null };
    const start = "2026-10-28T18:00:00Z";
    for (const cost of [4, 4, 4, 4, 6]) await observeRun(w.paths, u({ cost_usd: cost, started_at: start }), okJ, new Date(start));
    await observeRun(w.paths, u({ outcome: "failed", cost_usd: 0, started_at: start }), { outcome: "failed", reason: "You've hit your session limit · resets 12am (UTC)", apiErrorStatus: 429, finalText: null }, new Date(start));
    const live = "2026-10-29T00:01:00Z";
    for (const cost of [4, 4, 4, 4, 1.5]) await observeRun(w.paths, u({ cost_usd: cost, started_at: live }), okJ, new Date(live));
    return w;
  }
  const quotaDeferred = (paths: ReturnType<typeof statePaths>) =>
    readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string; payload: Record<string, unknown>; issue?: number })).filter((e) => e.kind === "quota.deferred");

  const readQuota = (paths: ReturnType<typeof statePaths>) => JSON.parse(readFileSync(paths.quota, "utf8"));

  async function raisedGuardWorld(spent = 17.5) {
    const w = await lowSampleWorld();
    const b = readQuota(w.paths);
    b.capacity = [
      { kind: "hit", spent_usd: 22, window_start: "2026-10-26T00:00:00Z", window_end: "2026-10-26T05:00:00Z", observed_at: "2026-10-26T04:00:00Z", model_spend_usd: { "claude-fable-5-2": 22 }, run_id: "old-hit" },
      ...[30, 26].map((spent_usd, i) => ({ kind: "closed", spent_usd, window_start: `2026-10-${27 + i}T00:00:00Z`, window_end: `2026-10-${27 + i}T05:00:00Z`, observed_at: `2026-10-${27 + i}T05:00:00Z`, model_spend_usd: { "claude-fable-5-2": spent_usd } })),
    ];
    b.window.spent_usd = spent;
    b.window.model_spend_usd = { "claude-fable-5-2": spent };
    writeFileSync(w.paths.quota, JSON.stringify(b));
    return w;
  }

  it("launches on Claude when two later compatible windows raise the guard (spec 363 AC-5)", async () => {
    const w = await raisedGuardWorld();
    const c = at(w.claim, { stage: "plan" }); await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(w.logs.filter((l) => ["quota-defer", "quota-fallback"].includes(String(l.kind)))).toEqual([]);
    expect(quotaDeferred(w.paths)).toEqual([]);
  }, 60_000);

  it("keeps a raised guard in logs/events and waits for the nearer peer reset without consuming the exception (spec 363 AC-5)", async () => {
    const w = await raisedGuardWorld(25);
    const b = readQuota(w.paths);
    for (const [model, reset] of [["openai/gpt-6.3-astra", "2026-10-29T04:00:00.000Z"], ["openai/gpt-6.1-sol", "2026-10-29T03:15:00.000Z"]]) {
      const key = `pi:${model}`;
      b.limits[key] = { key, scope: "unknown", resets_at: reset, source: "backoff", hit_at: "2026-10-29T03:00:00Z", reason: "429", run_id: key };
    }
    writeFileSync(w.paths.quota, JSON.stringify(b));
    const c = at(w.claim, { stage: "plan" }); await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T03:15:00.000Z" });
    expect(w.logs.find((l) => l.kind === "quota-defer")).toMatchObject({ capacity: 30, spent: 25, in_flight: 0, estimate: 6 });
    expect(quotaDeferred(w.paths)).toMatchObject([{ payload: { cause: "window", capacity: 30, spent: 25, estimate: 6, resets_at: "2026-10-29T03:15:00.000Z" } }]);
    expect(readQuota(w.paths).window.deferred).toBeUndefined();
  }, 60_000);

  it("runs a strong stage the plan would defer on its fallback, without waiting (spec 306 AC-1, AC-5)", async () => {
    const w = await lowSampleWorld();
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(w.logs.filter((l) => l.kind === "quota-fallback")).toEqual([{ kind: "quota-fallback", issue: 7, stage: "plan", from: "claude-fable-5-2", to: "openai/gpt-6.3-astra", key: "claude", cause: "window", estimate: 6, in_flight: 0, spent: 17.5, capacity: 22 }]);
    expect(w.logs.find((l) => l.kind === "stage")).toMatchObject({ fallback: "openai/gpt-6.3-astra", run_id: expect.stringMatching(/-fallback$/) });
    expect(w.logs.find((l) => l.kind === "quota-defer")).toBeUndefined();
    expect(quotaDeferred(w.paths)).toHaveLength(0);
    const book = readQuota(w.paths);
    expect(book.window.deferred).toBeUndefined();
    expect(book.window.spent_usd).toBe(17.5);
    expect(book.in_flight).toEqual({});
  }, 60_000);

  describe("launchOutlook (spec 386 AC-2)", () => {
    const limit = (key: string, scope: string, resets_at: string) => ({ key, scope, resets_at, source: "stated", reason: "x", hit_at: "2026-10-29T02:59:00.000Z", run_id: "x" });
    const waitingAt = (c: Claim, over: Record<string, unknown> = {}): Claim => at(c, { stage: "waiting", resumeStage: "plan", postponedUntil: "2026-10-29T12:00:00.000Z", ...over });
    const eventsText = (w: { paths: ReturnType<typeof statePaths> }): string => (existsSync(w.paths.events) ? readdirSync(w.paths.events).map((f) => readFileSync(join(w.paths.events, f), "utf8")).join("\n") : "");
    it("judges a rescue by the Claude limits alone, whatever the state of pi:openai", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      const c = waitingAt(w.claim, { rescueRun: true, rescues: 1 });
      const now = new Date("2026-10-29T03:00:00Z");
      const claudeLimit = limit("claude", "weekly", "2026-10-31T10:00:00.000Z");
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { claude: claudeLimit } }));
      const logsBefore = w.logs.length;
      const bytes = readFileSync(w.paths.quota, "utf8");
      const events = eventsText(w);
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toEqual({ kind: "wait", until: "2026-10-31T10:00:00.000Z", plan: false });
      // A lapsed pi:openai limit does not wake it.
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { claude: claudeLimit, "pi:openai": limit("pi:openai", "unknown", "2026-10-29T02:00:00.000Z") } }));
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toMatchObject({ kind: "wait", until: "2026-10-31T10:00:00.000Z" });
      writeFileSync(w.paths.quota, bytes);
      // Nothing was written, recorded or logged by the calls above.
      expect(readFileSync(w.paths.quota, "utf8")).toBe(bytes);
      expect(eventsText(w)).toBe(events);
      expect(w.logs.length).toBe(logsBefore);
      writeFileSync(w.paths.quota, JSON.stringify({ limits: {} }));
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toEqual({ kind: "run" });
    }, 60_000);
    it("is a wait carrying the plan flag for a window deferral, and leaves the book as it was", async () => {
      const w = await lowSampleWorld();
      const c = waitingAt(w.claim, { fallbackWrongKind: true });
      const bytes = readFileSync(w.paths.quota, "utf8");
      const out = await launchOutlook(w.deps, c, await readBook(w.paths), w.deps.now());
      expect(out).toMatchObject({ kind: "wait", plan: true, until: "2026-10-29T05:01:00.000Z" });
      expect(readFileSync(w.paths.quota, "utf8")).toBe(bytes);
      expect(readQuota(w.paths).window.deferred ?? []).toEqual([]);
      expect(quotaDeferred(w.paths)).toHaveLength(0);
    }, 60_000);
    it("waits on the limit that blocks the stage's own model after a wrong-kind fallback", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { "claude:fable": limit("claude:fable", "model", "2026-10-29T12:00:00.000Z") } }));
      const book = await readBook(w.paths);
      const now = new Date("2026-10-29T03:00:00Z");
      const out = await launchOutlook(w.deps, waitingAt(w.claim, { fallbackWrongKind: true }), book, now);
      // A route exists for the model limit, so the outlook is the wait for the stage's own model; without the flag it is a run.
      expect(out).toEqual({ kind: "wait", until: "2026-10-29T12:00:00.000Z", plan: false });
      expect(await launchOutlook(w.deps, waitingAt(w.claim), book, now)).toEqual({ kind: "run" });
    }, 60_000);
    it("is a run for a resumed session when no limit blocks its model, else a wait on that limit", async () => {
      const w = await world({ "claude-fable-5-2": [plan] }, "2026-10-29T03:00:00Z");
      const session = { harness: "claude", model: "claude-fable-5-2", session_id: "s1", worktree: w.claim.worktree };
      const c = waitingAt(w.claim, { resumeSession: session });
      const now = new Date("2026-10-29T03:00:00Z");
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toEqual({ kind: "run" });
      writeFileSync(w.paths.quota, JSON.stringify({ limits: { "claude:fable": limit("claude:fable", "model", "2026-10-29T12:00:00.000Z") } }));
      expect(await launchOutlook(w.deps, c, await readBook(w.paths), now)).toEqual({ kind: "wait", until: "2026-10-29T12:00:00.000Z", plan: false });
    }, 60_000);
  });

  it("waits for the window's end, not the backoff, after a wrong-kind fallback (spec 306 AC-4)", async () => {
    const w = await lowSampleWorld();
    const c = at(w.claim, { stage: "plan", fallbackWrongKind: true });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T05:01:00.000Z" });
    // Spec 386 AC-3: a plan deferral leaves no mark.
    expect(r.claim.limit_wait).toBeUndefined();
    expect(w.logs.find((l) => l.kind === "quota-defer")).toMatchObject({ issue: 7, stage: "plan", until: "2026-10-29T05:01:00.000Z" });
    expect(quotaDeferred(w.paths)).toHaveLength(1);
    expect(readQuota(w.paths).window.deferred).toEqual(["issue:7|plan"]);
  }, 60_000);

  // Spec 380: a book whose report is current and whose rate is known judges the launch by the utilisation of the week.
  async function weekWorld() {
    const w = await lowSampleWorld();
    const b = readQuota(w.paths);
    const sample = (usd: number, points: number, i: number) => ({ resets_at: "2026-10-29T05:00:00Z", points, usd, model_usd: { mixed: usd }, closed_at: `2026-10-2${i}T00:00:00Z`, bucket: "mixed" });
    b.claude_usage = {
      report: { at: "2026-10-29T02:55:00.000Z", run_id: "rep", five_hour: { utilization: 0.1, resets_at: "2026-10-29T05:00:00Z" }, seven_day: { utilization: 0.97, resets_at: "2026-10-30T10:00:00Z" } },
      unreported_at: null, since: [], open: { five_hour: null, seven_day: null },
      samples: { five_hour: [0, 1, 2, 3].map((i) => sample(10, 0.2, i)), seven_day: [0, 1, 2, 3].map((i) => sample(40, 0.4, i)) },
      deferred: { five_hour: {}, seven_day: {} }, measure: "utilisation",
    };
    writeFileSync(w.paths.quota, JSON.stringify(b));
    return w;
  }
  const weekFields = { measure: "utilisation", window: "seven_day", estimate: 6, in_flight: 0, since_usd: 0, utilization: 0.97, report_at: "2026-10-29T02:55:00.000Z" };

  it("waits to the reported weekly reset for a week forecast full, with the figures in its log line and event (spec 380 AC-6, AC-8)", async () => {
    const w = await weekWorld();
    const c = at(w.claim, { stage: "plan", fallbackWrongKind: true });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-30T10:00:00Z" });
    const line = w.logs.find((l) => l.kind === "quota-defer")!;
    expect(line).toMatchObject({ issue: 7, stage: "plan", ...weekFields });
    expect(line).toHaveProperty("projection", expect.closeTo(1.03, 8));
    expect(line).not.toHaveProperty("spent");
    expect(line).not.toHaveProperty("capacity");
    const ev = quotaDeferred(w.paths);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload).toMatchObject({ key: "claude", scope: "weekly", cause: "window", resets_at: "2026-10-30T10:00:00Z", ...weekFields });
    expect(ev[0]!.payload).not.toHaveProperty("spent");
    const book = readQuota(w.paths);
    expect(book.claude_usage.deferred.seven_day).toEqual({ "issue:7|plan": "2026-10-30T10:00:00Z" });
    expect(book.window.deferred).toBeUndefined();
  }, 60_000);

  it("runs a stage the week forecast full on its peer, without waiting, event or in-flight entry (spec 380 AC-6, AC-8)", async () => {
    const w = await weekWorld();
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
    expect(r.claim.state.stage).toBe("implement");
    const lines = w.logs.filter((l) => l.kind === "quota-fallback");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ from: "claude-fable-5-2", to: "openai/gpt-6.3-astra", key: "claude", cause: "window", ...weekFields });
    expect(lines[0]).not.toHaveProperty("spent");
    expect(w.logs.find((l) => l.kind === "quota-defer")).toBeUndefined();
    expect(quotaDeferred(w.paths)).toHaveLength(0);
    const book = readQuota(w.paths);
    expect(book.claude_usage.deferred.seven_day).toEqual({});
    expect(book.in_flight).toEqual({});
  }, 60_000);

  it.each([
    ["runs Sol at the next tick", [plan], "implement"],
    ["waits when Sol is limited too", ["429"], "waiting"],
  ])("postpones a routed Astra run cut on Astra to now, then %s (spec 306 AC-5)", async (_n, sol, stage) => {
    const now = "2026-10-29T03:00:00.000Z";
    const w = await lowSampleWorld({ "openai/gpt-6.3-astra": ["429"], "openai/gpt-6.1-sol": sol });
    if (stage === "waiting") {
      // Sol is limited before the next launch: by a limit of its own, as a run of another chain would leave it.
      await observeRun(w.paths, {
        run_id: "s", issue: 9, stage: "review", attempt: 1, outcome: "failed", harness: "pi", model: "openai/gpt-6.1-sol", cost_usd: 0, input_tokens: 0, output_tokens: 0,
        cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0, wall_seconds: 1, started_at: now, ended_at: now, events_path: "",
      }, { outcome: "failed", reason: "429", apiErrorStatus: 429, finalText: null }, new Date(now));
    }
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const cut = await step(w.deps, c);
    expect(cut.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: now, attempt: 1, rescues: 0 });
    const next = await step(w.deps, at(cut.claim, { stage: "plan", postponedUntil: null }));
    expect(next.claim.state.stage).toBe(stage);
    if (stage === "implement") expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra", "plan:openai/gpt-6.1-sol"]);
    else {
      // Sol's backoff (03:15Z) lifts before Astra's and the window's end.
      expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.3-astra"]);
      expect(next.claim.state.postponedUntil).toBe("2026-10-29T03:15:00.000Z");
    }
  }, 60_000);

  it("postpones a routed run cut under a Fable limit to now, not to Fable's reset (spec 306 AC-5)", async () => {
    const now = "2026-10-29T03:00:00.000Z";
    const w = await lowSampleWorld({ "openai/gpt-6.1-sol": ["429"] });
    w.deps.stages.plan.fallback = "openai/gpt-6.1-sol";
    const book = readQuota(w.paths);
    book.limits["claude:fable"] = { key: "claude:fable", scope: "model", resets_at: "2026-11-03T00:00:00.000Z", source: "stated", reason: "r", hit_at: now, run_id: "f" };
    book.costs["plan|claude-opus-5-6"] = [6];
    writeFileSync(w.paths.quota, JSON.stringify(book));
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:openai/gpt-6.1-sol"]);
    expect(w.logs.find((l) => l.kind === "quota-fallback")).toMatchObject({ cause: "window", key: "claude" });
    expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan", postponedUntil: now });
  }, 60_000);

  it("defers a strong stage without a fallback to the window's end once, against one sample and the highest recent cost, then runs it (AC-8, spec 289; spec 306 AC-3)", async () => {
    const w = await lowSampleWorld();
    delete w.deps.stages.plan.fallback;
    expect(JSON.parse(readFileSync(w.paths.quota, "utf8")).capacity).toEqual([{
      kind: "hit", window_start: "2026-10-28T18:00:00.000Z", window_end: "2026-10-28T23:00:00.000Z",
      observed_at: "2026-10-28T18:00:00.000Z", spent_usd: 22, model_spend_usd: { "claude-fable-5-2": 22 }, run_id: expect.any(String),
    }]);
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    let r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T05:01:00.000Z" });
    expect(w.logs.find((l) => l.kind === "quota-defer")).toMatchObject({ issue: 7, stage: "plan", estimate: 6, spent: 17.5, in_flight: 0, capacity: 22, until: "2026-10-29T05:01:00.000Z" });
    const q = quotaDeferred(w.paths);
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({ issue: 7, payload: { cause: "window", stage: "plan", model: "claude-fable-5-2", key: "claude", scope: "session", estimate: 6, spent: 17.5, in_flight: 0, capacity: 22 } });
    expect(Object.keys(q[0].payload).sort()).toEqual(["capacity", "cause", "estimate", "in_flight", "key", "model", "resets_at", "scope", "spent", "stage"]);
    // Started again before the end (a restart), it is not deferred a second time in the same window.
    r = await step(w.deps, at(r.claim, { stage: "plan", postponedUntil: null }));
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(quotaDeferred(w.paths)).toHaveLength(1);
  }, 60_000);

  it("launches the same defer-worthy stage when quota.plan_windows is off (spec 289 AC-4)", async () => {
    const w = await lowSampleWorld();
    await w.deps.parameters!.setParameter("quota.plan_windows", false, "maintainer");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(r.claim.state.stage).toBe("implement");
    expect(w.logs.find((l) => l.kind === "quota-defer")).toBeUndefined();
    expect(quotaDeferred(w.paths)).toHaveLength(0);
  }, 60_000);

  it("waits instead when the model-limit fallback parameter is off (AC-9)", async () => {
    const w = await world({ "claude-fable-5-2": [FABLE] }, "2026-10-29T07:15:00Z");
    await w.deps.parameters!.setParameter("quota.model_limit_fallback", false, "maintainer");
    const c = at(w.claim, { stage: "plan" });
    await writeClaim(w.paths, c);
    const r = await step(w.deps, c);
    expect(w.adapter.ran).toEqual(["plan:claude-fable-5-2"]);
    expect(r.claim.state).toMatchObject({ stage: "waiting", postponedUntil: "2026-10-29T07:30:00.000Z" });
  }, 60_000);
});
describe("driver: questions (spec 006 AC-12, AC-13, AC-17)", () => {
  it("sends a plan escalation to the question check even when its domain has no profile (review focus 9)", async () => {
    const { deps, claim, paths } = await setup(() => ({ plan: [{ ...plan, domain: "infra", escalation: Q }] }));
    const c = await steps(deps, claim, 2);
    expect(c.state).toMatchObject({ stage: "question-check", askingStage: "plan", question: Q });
    expect(logEvents(paths)).toEqual(["asked"]);
  }, 60_000);

  it("pauses on send: the paused record, the question comment with its nonce, labels, one notification, no claim, worktree kept, log asked/checked/sent (AC-13, AC-18)", async () => {
    const { deps, claim, gh, paths, notifications } = await setup(() => ({ plan: [plan], implement: [{ escalation: Q }], "question-check": [{ verdict: "send", reasoning: "a real choice" }] }));
    const r = await (async () => { let c = claim; let res; for (let i = 0; i < 4; i++) { res = await step(deps, c); c = res.claim; if (res.status !== "continue") break; } return res!; })();
    expect(r.status).toBe("ended");
    const rec = JSON.parse(readFileSync(join(paths.paused, "7.json"), "utf8"));
    expect(rec).toMatchObject({ phase: "paused", question_comment_id: 5001, asked_at: "2026-10-20T10:00:00Z", asking_stage: "implement", question: Q, reminded: false });
    const body = String((gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments")?.body as { body: string }).body);
    expect(body.split("\n").at(-1)).toBe(`<!-- panelator-question:${rec.nonce} -->`);
    expect(body.startsWith("### Question for the maintainer\n@adam26davidson")).toBe(true);
    expect(writes(gh).filter((w) => w.includes("/labels"))).toEqual(["POST /repos/o/r/issues/7/labels", "DELETE /repos/o/r/issues/7/labels/in-progress"]);
    expect(gh.calls.find((x) => x.url === "/repos/o/r/issues/7/labels")?.body).toEqual({ labels: ["needs-decision"] });
    expect(notifications.map((n) => n.gate)).toEqual(["question"]);
    expect(existsSync(join(paths.claims, "7.json"))).toBe(false);
    expect(existsSync(claim.worktree)).toBe(true);
    expect(logEvents(paths)).toEqual(["asked", "checked", "sent"]);
  }, 60_000);

  it("gives the question check the issue's answered questions and posts the check's wording (C8, C10)", async () => {
    const worded = { kind: "technical", question: "Store a or b? The schema follows.", options: [{ label: "a", cost: "cheap" }], recommendation: "a" };
    const { deps, claim, gh, paths } = await setup(() => ({ "question-check": [{ verdict: "send", reasoning: "real choice", question: worded }] }));
    await appendQuestionLog(paths, { issue: 7, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 501, reply_comment_id: 502, answer: "keep it\nlocal", question: { ...Q, question: "Where does data live?" } });
    await appendQuestionLog(paths, { issue: 8, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 601, reply_comment_id: 602, answer: "other issue" });
    const c = at(claim, { stage: "question-check", question: Q, askingStage: "plan" });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(inputOf(paths, "7-question-check-").answered_questions).toBe("#501 (technical): Question: Where does data live? Answer: keep it local");
    expect(inputOf(paths, "7-question-check-").reported_actions).toBe("(none)");
    expect(readFileSync(join(paths.runs, readdirSync(paths.runs).find((d) => d.startsWith("7-question-check-"))!, "prompt.md"), "utf8")).toContain("#501 (technical): Question: Where does data live?");
    const body = String((gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments")?.body as { body: string }).body);
    expect(body).toContain("Store a or b? The schema follows.");
    expect(body).not.toContain("Which store?");
    expect(JSON.parse(readFileSync(join(paths.paused, "7.json"), "utf8")).question).toEqual(worded);
  }, 60_000);

  it("lists decisions and reported actions apart for the question check (spec 062 AC-1)", async () => {
    const { deps, claim, paths } = await setup(() => ({ "question-check": [{ verdict: "send", reasoning: "x", question: { kind: "technical", question: "q", options: [{ label: "a", cost: "c" }], recommendation: "a" } }] }));
    const log = (issue: number, id: number, at: string, answer: string, kind?: string) =>
      appendQuestionLog(paths, { issue, at, event: "answered", asking_stage: "plan", question_comment_id: id, reply_comment_id: id + 1, answer, ...(kind ? { question: { ...Q, kind: kind as never, question: `Q${id}?` } } : {}) });
    await log(7, 701, "2026-10-20T01:00:00Z", "p", "product");
    await log(7, 703, "2026-10-20T02:00:00Z", "t", "technical");
    await log(7, 705, "2026-10-20T03:00:00Z", "reclaim space", "capability");
    await log(7, 707, "2026-10-20T04:00:00Z", "n");
    await log(8, 801, "2026-10-20T05:00:00Z", "other", "capability");
    const c = at(claim, { stage: "question-check", question: Q, askingStage: "plan" });
    await writeClaim(paths, c);
    await step(deps, c);
    const input = inputOf(paths, "7-question-check-");
    expect(input.answered_questions).toBe(["#701 (product): Question: Q701? Answer: p", "#703 (technical): Question: Q703? Answer: t", "#707 (unknown): Question: (not logged) Answer: n"].join("\n"));
    expect(input.reported_actions).toBe("#705 (capability, answered 2026-10-20T03:00:00Z): Question: Q705? Answer: reclaim space");
    const prompt = readFileSync(join(paths.runs, readdirSync(paths.runs).find((d) => d.startsWith("7-question-check-"))!, "prompt.md"), "utf8");
    expect(prompt).toContain(input.answered_questions);
    expect(prompt).toContain(input.reported_actions);
    expect(prompt).not.toContain("#801");
  }, 60_000);

  it("lists an answered protected-change question as a decision whatever its kind (spec 121 AC-5)", async () => {
    const { deps, claim, paths } = await setup(() => ({ "question-check": [{ verdict: "send", reasoning: "x" }] }));
    const log = (id: number, at: string, answer: string, kind: Question["kind"], extra: Partial<Question> = {}) =>
      appendQuestionLog(paths, { issue: 7, at, event: "answered", asking_stage: "spec", question_comment_id: id, reply_comment_id: id + 1, answer, question: { ...Q, kind, question: `Q${id}?`, ...extra } });
    await log(701, "2026-10-20T01:00:00Z", "correct\nit", "capability", { protected_change: true });
    await log(703, "2026-10-20T02:00:00Z", "reclaim space", "capability");
    await log(705, "2026-10-20T03:00:00Z", "p", "product");
    const c = at(claim, { stage: "question-check", question: Q, askingStage: "plan" });
    await writeClaim(paths, c);
    await step(deps, c);
    const input = inputOf(paths, "7-question-check-");
    expect(input.answered_questions).toBe(["#701 (capability, protected change): Question: Q701? Answer: correct it", "#705 (product): Question: Q705? Answer: p"].join("\n"));
    expect(input.reported_actions).toBe("#703 (capability, answered 2026-10-20T02:00:00Z): Question: Q703? Answer: reclaim space");
  }, 60_000);

  describe("answers inherited through the filer's rewrites (spec 331)", () => {
    const T1 = "2026-11-01T00:00:00Z";
    const T2 = "2026-11-02T00:00:00Z";
    const rw = (from: number, to: number, at = T1, extra: Record<string, unknown> = {}) => ({ ref: `issue:${from}`, outcome: "rewrite", issue: to, at, ...extra });
    const chain = [rw(103, 200), rw(200, 7, T2)];
    /** Raw lines: some cases need values `appendQuestionLog` would refuse. */
    const entry = (issue: number, id: number, over: Record<string, unknown> = {}) => ({
      issue, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: id, reply_comment_id: id + 1,
      answer: `A${id}`, question: { ...Q, kind: "technical", question: `Q${id}?` }, ...over,
    });
    const writeLines = (path: string, rows: unknown[]) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r)) + "\n").join(""));
    };
    const triageRows = (rows: Record<string, unknown>[]) => rows.map((r) => ({ reason: "r", run_id: "x", ...r }));
    const checked = async (log: unknown[] | null, triage: unknown[] | null, prepare: (paths: ReturnType<typeof statePaths>) => void = () => {}) => {
      const t = await setup(() => ({ "question-check": [{ verdict: "send", reasoning: "x" }] }));
      if (log) writeLines(t.paths.questionsLog, log);
      if (triage) writeLines(t.paths.findingsTriage, triage);
      prepare(t.paths);
      const c = at(t.claim, { stage: "question-check", question: Q, askingStage: "plan" });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      const input = inputOf(t.paths, "7-question-check-");
      const prompt = readFileSync(join(t.paths.runs, readdirSync(t.paths.runs).find((d) => d.startsWith("7-question-check-"))!, "prompt.md"), "utf8");
      return { ...t, input, prompt, state: r.claim.state };
    };

    it("lists direct and transitive predecessors' answers in log order, split, with provenance, and copies nothing (AC-1, AC-3, AC-5)", async () => {
      const via103 = "(asked on #103; rewritten as #200, then as #7)";
      const via200 = "(asked on #200; rewritten as #7)";
      const log = [
        entry(103, 101, { at: T1, answer: "Lo\ncal", question: { ...Q, kind: "technical", question: "Where\n?" } }),
        entry(7, 301),
        entry(200, 201, { at: T2, question: { ...Q, kind: "product", question: "Q201?" } }),
        entry(200, 202, { question: { ...Q, kind: "capability", question: "Access?" }, answer: "Done" }),
        entry(103, 102, { question: undefined }),
        entry(103, 104, { question: { ...Q, kind: "capability", question: "Q104?", protected_change: true } }),
        entry(103, 105, { question: { ...Q, kind: "capability", question: "Q105?" } }),
        entry(7, 302, { at: "2026-12-01T00:00:00Z", question: { ...Q, kind: "capability", question: "Q302?" } }),
        entry(7, 303, { at: "not a time" }),
      ];
      const triage = triageRows(chain);
      const t = await checked(log, triage);
      const answered = [
        `#101 (technical) ${via103}: Question: Where ? Answer: Lo cal`,
        "#301 (technical): Question: Q301? Answer: A301",
        `#201 (product) ${via200}: Question: Q201? Answer: A201`,
        `#102 (unknown) ${via103}: Question: (not logged) Answer: A102`,
        `#104 (capability, protected change) ${via103}: Question: Q104? Answer: A104`,
        "#303 (technical): Question: Q303? Answer: A303",
      ].join("\n");
      const reported = [
        `#202 (capability, answered 2026-10-20T00:00:00Z) ${via200}: Question: Access? Answer: Done`,
        `#105 (capability, answered 2026-10-20T00:00:00Z) ${via103}: Question: Q105? Answer: A105`,
        "#302 (capability, answered 2026-12-01T00:00:00Z): Question: Q302? Answer: A302",
      ].join("\n");
      expect(t.input.answered_questions).toBe(answered);
      expect(t.input.reported_actions).toBe(reported);
      expect(t.prompt).toContain(answered);
      expect(t.prompt).toContain(reported);
      const after = readFileSync(t.paths.questionsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(after.filter((e) => e.event === "answered")).toEqual(JSON.parse(JSON.stringify(log)));
      expect(after.slice(log.length).every((e) => e.issue === 7)).toBe(true);
      expect(readFileSync(t.paths.findingsTriage, "utf8")).toBe(triage.map((r) => JSON.stringify(r) + "\n").join(""));
      expect(t.state).toMatchObject({ answer: null, answerQuestionId: null, answerQuestionIds: [], recordIds: [] });
    }, 60_000);

    it("excludes late, untimed, unrelated, successor and unanswered entries (AC-1, AC-2)", async () => {
      const late = "2026-11-01T00:00:01Z";
      const log = [
        entry(103, 101, { at: late }),
        entry(103, 102, { at: "not a time" }),
        entry(200, 201, { at: "2026-11-02T00:00:01Z" }),
        entry(8, 801),
        entry(9, 901),
        entry(103, 103, { event: "sent" }),
        entry(300, 3001),
        entry(400, 4001),
        entry(200, 202, { at: late }),
      ];
      // #9 is a successor of #7; #300 was rewritten at a time that does not parse.
      const t = await checked(log, triageRows([...chain, rw(7, 9), rw(300, 7, "nope")]));
      expect(t.input.answered_questions).toBe("#202 (technical) (asked on #200; rewritten as #7): Question: Q202? Answer: A202");
      expect(t.input.reported_actions).toBe("(none)");
    }, 60_000);

    it.each<[string, unknown[]]>([
      ["non-rewrite outcomes", ["retry", "close", "escalate", "file", "defer"].map((outcome) => ({ ...rw(103, 7), outcome }))],
      ["a failed row", [rw(103, 7, T1, { failed: true })]],
      ["a malformed ref", [{ ...rw(103, 7), ref: "finding:103" }, { ...rw(103, 7), ref: "issue:x" }]],
      ["a malformed issue number", [{ ...rw(103, 7), issue: "7" }]],
      ["a self-rewrite", [rw(7, 7)]],
      ["ambiguous successors", [rw(103, 7), rw(103, 8)]],
      ["a cycle", [rw(103, 7), rw(7, 103)]],
      ["torn and non-object lines", ['{"ref":"issue:103","outcome":"rewr', "null", "[1]"]],
    ])("inherits nothing through %s (AC-2)", async (_name, rows) => {
      const t = await checked([entry(103, 101), entry(7, 301)], rows);
      expect(t.input.answered_questions).toBe("#301 (technical): Question: Q301? Answer: A301");
      expect(t.input.reported_actions).toBe("(none)");
    }, 60_000);

    it("keeps the issue's own answers when the triage file is missing or unreadable (AC-2)", async () => {
      const log = [entry(103, 101), entry(7, 301)];
      for (const prepare of [() => {}, (p: ReturnType<typeof statePaths>) => { mkdirSync(p.findingsTriage, { recursive: true }); }]) {
        const t = await checked(log, null, prepare);
        expect(t.input.answered_questions).toBe("#301 (technical): Question: Q301? Answer: A301");
        expect(t.input.reported_actions).toBe("(none)");
      }
    }, 120_000);

    it("gives two empty lists with no questions log, and fails on one it cannot read (AC-2)", async () => {
      const t = await checked(null, triageRows(chain));
      expect(t.input.answered_questions).toBe("(none)");
      expect(t.input.reported_actions).toBe("(none)");
      await expect(checked(null, triageRows(chain), (p) => { mkdirSync(p.questionsLog, { recursive: true }); })).rejects.toThrow(/EISDIR/);
    }, 120_000);

    it("leaves a predecessor's answer out of a plan's earlier_answers (AC-5)", async () => {
      const t = await setup(() => ({ plan: [] }));
      writeLines(t.paths.questionsLog, [entry(103, 101)]);
      writeLines(t.paths.findingsTriage, triageRows(chain));
      const c = at(t.claim, { stage: "plan" });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-plan-").earlier_answers).toBeUndefined();
    }, 60_000);
  });

  it("logs a follow-up as asked when it pauses without the check (T-minor 5)", async () => {
    const fu = { ...Q, follow_up: true, reply_quote: "Which store do you mean?" };
    const { deps, claim, paths } = await setup(() => ({ plan: [{ escalation: fu }] }));
    const c = at(claim, { stage: "plan", answer: "Question #555: Which store do you mean?", answerQuestionId: 555, answerQuestionIds: [555], answerKind: "capability" });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.status).toBe("ended");
    expect(logEvents(paths)).toEqual(["asked", "sent"]);
  }, 60_000);

  it("re-runs a check pending six hours by cancelling then re-running its workflow run, then runs a fix whose input names it (AC-17)", async () => {
    const run = (sha: string): Route[] => [
      { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/500\/cancel$/, reply: () => ({ status: 202, body: {} }) },
      { method: "GET", path: /^\/repos\/o\/r\/actions\/runs\/500$/, reply: () => ({ body: { id: 500, status: "completed", conclusion: "cancelled" } }) },
      { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/500\/rerun$/, reply: () => ({ status: 201, body: {} }) },
      ...ghRoutes(sha, { checks: [{ id: 42, name: "test", status: "queued", conclusion: null, details_url: "https://github.com/o/r/actions/runs/500/job/600" }] }),
    ];
    const { deps, claim, gh, paths, sha } = await setup(() => ({ fix: [] }), run);
    deps.sleep = async () => {};
    const c = at(claim, { stage: "verify", plan: plan as never, pr: { number: 9, head_sha: sha }, pendingSince: new Date(Date.now() - 7 * 3_600_000).toISOString() });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    const w = writes(gh);
    expect(w.filter((x) => x.includes("/actions/runs/"))).toEqual(["POST /repos/o/r/actions/runs/500/cancel", "POST /repos/o/r/actions/runs/500/rerun"]);
    expect(w.some((x) => x.includes("rerequest"))).toBe(false);
    expect(r.claim.state).toMatchObject({ stage: "fix", checksRerun: true });
    await step(deps, r.claim);
    expect(inputOf(paths, "7-fix-").fix_input).toMatch(/Required checks test have been pending for 6 hours/);
  }, 60_000);

  it("lists the review's cited answers, verified only from the questions log (AC-10, C7)", async () => {
    const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), undefined, (_pair, wt) => {
      commitIn(wt, { "notes.md": "per (maintainer answer, question #101)\nsee question #102\nand question #103\nand question #104\n" });
    });
    await appendQuestionLog(paths, { issue: 7, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "use a\nplease", question: Q });
    await appendQuestionLog(paths, { issue: 7, at: "2026-10-20T00:00:00Z", event: "sent", asking_stage: "plan", question_comment_id: 102 });
    // An answer to another issue's question verifies nothing here.
    await appendQuestionLog(paths, { issue: 8, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 104, reply_comment_id: 114, answer: "other", question: Q });
    const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    await step(deps, c);
    expect(inputOf(paths, "7-review-").reported_actions).toBeUndefined();
    expect(inputOf(paths, "7-review-").answered_questions).toBe([
      "#101: verified. Question: Which store?. Answer: use a please",
      "#102: NOT verified; treat as no citation",
      "#103: NOT verified; treat as no citation",
      "#104: NOT verified; treat as no citation",
    ].join("\n"));
  }, 60_000);

  describe("the reply as it stands (spec 254 AC-1, AC-3)", () => {
    const run = async (over: NonNullable<Parameters<typeof ghRoutes>[1]>["replyComments"]) => {
      const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), (sha) => ghRoutes(sha, { replyComments: over }), (_pair, wt) => {
        commitIn(wt, { "notes.md": "per (maintainer answer, question #101)\n" });
      });
      await appendQuestionLog(paths, { issue: 7, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "done", question: Q, channel: "issue" });
      const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
      await writeClaim(paths, c);
      await step(deps, c);
      return inputOf(paths, "7-review-").answered_questions;
    };
    it("appends an edited maintainer reply", async () => {
      expect(await run({ 111: { body: "done\nI renewed the login.", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"] } })).toBe(
        "#101: verified. Question: Which store?. Answer: done | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): done I renewed the login.",
      );
    }, 60_000);
    it("notes an edit by someone else without its text", async () => {
      expect(await run({ 111: { body: "x", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["bot"] } })).toContain("was edited by someone other than the maintainer");
    }, 60_000);
    it("writes a note when the read fails and the review still runs", async () => {
      expect(await run({ 111: { body: "x", fail: true } })).toMatch(/Answer: done \| Reply #111 could not be read \(/);
    }, 60_000);
  });

  describe("a maintainer answer the issue's body names (spec 395 AC-1, AC-2, AC-4, AC-8)", () => {
    const BODY = "Record the order.\nrecorded under question #101 on issue #447";
    type Over = NonNullable<Parameters<typeof ghRoutes>[1]>["replyComments"];
    const run = async (opts: { over?: Over; body?: string; entry?: Record<string, unknown>; extra?: number } = {}) => {
      const { deps, claim, paths, sha, gh } = await setup(() => ({ review: [approve] }), (sha) => ghRoutes(sha, { replyComments: opts.over, issueBody: opts.body ?? BODY }), (_pair, wt) => {
        commitIn(wt, { "notes.md": "per (maintainer answer, question #101)\n" });
      });
      for (let i = 0; i < (opts.extra ?? 0); i++) await appendQuestionLog(paths, { issue: 447, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 200 + i, reply_comment_id: 300 + i, answer: "x", question: Q, channel: "issue" });
      await appendQuestionLog(paths, { issue: 447, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "Local", question: { ...Q, question: "Where?" }, channel: "issue", ...opts.entry });
      const before = { log: readFileSync(paths.questionsLog, "utf8"), triage: existsSync(paths.findingsTriage) ? readFileSync(paths.findingsTriage, "utf8") : null };
      const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      const after = { log: readFileSync(paths.questionsLog, "utf8"), triage: existsSync(paths.findingsTriage) ? readFileSync(paths.findingsTriage, "utf8") : null };
      expect(after).toEqual(before);
      const reads = gh.calls.filter((x) => x.method === "GET" && /\/issues\/comments\/\d+$/.test(x.url)).map((x) => x.url);
      return { line: inputOf(paths, "7-review-").answered_questions, reads, state: r.claim.state };
    };
    const base = "#101: verified (asked on #447; named in this issue's body). Question: Where?. Answer: Local";
    const REC = "Answer from the maintainer (Telegram)\n> Local\n<!-- panelator-telegram-answer:5 -->";
    const no = (why: string) => `#101: NOT verified; treat as no citation (asked on #447 and named in this issue's body, but ${why})`;
    it("reads nothing for an own-issue Telegram answer and leaves its line as before (spec 542 AC-3)", async () => {
      const r = await run({ entry: { issue: 7, channel: "telegram" }, body: "question #101 on #7" });
      expect(r.line).toBe("#101: verified. Question: Where?. Answer: Local");
    }, 60_000);
    it("verifies a named answer whose reply stands", async () => {
      const r = await run();
      expect(r.line).toBe(base);
      expect(r.reads).toEqual(["/repos/o/r/issues/comments/111"]);
    }, 60_000);
    it("verifies a named Telegram answer whose scheduler record stands (spec 542 AC-1)", async () => {
      for (const author of ["panelator-pipeline", "panelator-pipeline[bot]"]) {
        const r = await run({ entry: { channel: "telegram" }, over: { 111: { author, body: REC } } });
        expect(r.line).toBe(base);
        expect(r.reads).toEqual(["/repos/o/r/issues/comments/111"]);
      }
    }, 120_000);
    it("shows the reply as it stands after the maintainer's edit", async () => {
      expect((await run({ over: { 111: { body: "Local, on the host", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"] } } })).line).toBe(
        `${base} | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): Local, on the host`,
      );
    }, 60_000);
    it("leaves the id unverified, with the reason, for each case that is not the maintainer's standing reply", async () => {
      const notRec = no("reply #111 is not the scheduler's unedited record of the maintainer's Telegram answer");
      const tg = { channel: "telegram" };
      const app = { author: "panelator-pipeline[bot]", body: REC };
      expect((await run({ entry: { channel: "telegram", reply_comment_id: undefined } })).line).toBe(no("it has no reply comment of the maintainer's to read"));
      expect((await run({ entry: tg, over: { 111: { body: "x", missing: true } } })).line).toBe(no("reply #111 no longer exists"));
      expect((await run({ entry: tg, over: { 111: { body: "x", fail: true } } })).line).toBe(no("reply #111 could not be read (boom)"));
      expect((await run({ entry: tg })).line).toBe(notRec);
      expect((await run({ entry: tg, over: { 111: { ...app, author: "adam26davidson" } } })).line).toBe(notRec);
      expect((await run({ entry: tg, over: { 111: { ...app, lastEditedAt: "2026-11-22T10:31:00Z", editors: ["panelator-pipeline[bot]"] } } })).line).toBe(notRec);
      expect((await run({ entry: tg, over: { 111: { ...app, body: "Local" } } })).line).toBe(notRec);
      expect((await run({ entry: { channel: "issue" }, over: { 111: app } })).line).toBe(no("reply #111 is not the maintainer's own, or its edit history cannot be checked"));
      expect((await run({ entry: { channel: undefined }, over: { 111: app } })).line).toBe(no("reply #111 is not the maintainer's own, or its edit history cannot be checked"));
      expect((await run({ entry: { reply_comment_id: undefined } })).line).toBe(no("it has no reply comment of the maintainer's to read"));
      expect((await run({ over: { 111: { body: "x", missing: true } } })).line).toBe(no("reply #111 no longer exists"));
      const failed = await run({ over: { 111: { body: "x", fail: true } } });
      expect(failed.line).toBe(no("reply #111 could not be read (boom)"));
      expect(failed.state.stage).not.toBe("fix");
      const notOwn = no("reply #111 is not the maintainer's own, or its edit history cannot be checked");
      expect((await run({ over: { 111: { body: "x", author: "other" } } })).line).toBe(notOwn);
      expect((await run({ over: { 111: { body: "x", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["bot"] } } })).line).toBe(notOwn);
      expect((await run({ over: { 111: { body: "x", lastEditedAt: "2026-11-22T10:31:00Z", editors: [null] } } })).line).toBe(notOwn);
      expect((await run({ over: { 111: { body: "x", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"], deletedBy: "other" } } })).line).toBe(notOwn);
      expect((await run({ over: { 111: { body: "x", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"], editCount: 101 } } })).line).toBe(notOwn);
    }, 240_000);
    it("reads an own-issue answer once and an unreadable triage file does not stop a named answer", async () => {
      const own = await run({ entry: { issue: 7 }, body: "question #101 on #7" });
      expect(own.line).toBe("#101: verified. Question: Where?. Answer: Local");
      expect(own.reads).toEqual(["/repos/o/r/issues/comments/111"]);
      const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), (sha) => ghRoutes(sha, { issueBody: BODY }), (_pair, wt) => {
        commitIn(wt, { "notes.md": "per (maintainer answer, question #101)\n" });
      });
      await appendQuestionLog(paths, { issue: 447, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "Local", question: { ...Q, question: "Where?" }, channel: "issue" });
      mkdirSync(paths.findingsTriage, { recursive: true });
      const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
      await writeClaim(paths, c);
      await step(deps, c);
      expect(inputOf(paths, "7-review-").answered_questions).toBe(base);
    }, 60_000);
    it("reads only ten named entries", async () => {
      const ids = Array.from({ length: 10 }, (_, i) => `question #${200 + i}`).join(" ");
      const r = await run({ extra: 10, body: `${BODY} ${ids}` });
      // the ten entries before #101 in the log are read; #101 is the eleventh
      expect(r.line).toBe(no("more than ten answers are named"));
      expect(r.reads).not.toContain("/repos/o/r/issues/comments/111");
    }, 60_000);
    it("does not name an entry the body only half cites, and reads nothing for it", async () => {
      for (const body of ["question #101", "on #447", "question #1012 on #447", "question #101 on #4470", "question #447 beside question #101"]) {
        const r = await run({ body });
        expect(r.line).toBe("#101: NOT verified; treat as no citation");
        expect(r.reads).toEqual([]);
      }
    }, 120_000);
  });

  describe("named answers reach the question check and the asking stages (spec 395 AC-5, AC-7)", () => {
    const BODY = "recorded under question #101 on issue #447, and question #102 and question #103 on #447";
    type Over = NonNullable<Parameters<typeof ghRoutes>[1]>["replyComments"];
    const ent = (id: number, over: Record<string, unknown> = {}) => ({
      issue: 447, at: "2026-10-20T00:00:00Z", event: "answered" as const, asking_stage: "plan" as const, question_comment_id: id, reply_comment_id: id + 10,
      answer: `A${id}`, question: { ...Q, kind: "technical" as const, question: `Q${id}?` }, channel: "issue" as const, ...over,
    });
    const go = async (stage: "question-check" | "plan" | "spec" | "design" | "implement" | "fix", log: ReturnType<typeof ent>[], over: Over = {}, body = BODY) => {
      const t = await setup(() => ({ "question-check": [{ verdict: "send", reasoning: "x" }], plan: [], spec: [], design: [], implement: [], fix: [] }), (sha) => ghRoutes(sha, { issueBody: body, replyComments: over }));
      for (const e of log) await appendQuestionLog(t.paths, e);
      const answeredLines = () => readFileSync(t.paths.questionsLog, "utf8").split("\n").filter((l) => l.includes('"event":"answered"'));
      const before = answeredLines();
      const c = at(t.claim, stage === "question-check" ? { stage, question: Q, askingStage: "plan" } : { stage, plan: plan as never, pr: { number: 9, head_sha: t.sha } });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(answeredLines()).toEqual(before);
      const dir = readdirSync(t.paths.runs).find((d) => d.startsWith(`7-${stage}-`))!;
      return { ...t, input: inputOf(t.paths, `7-${stage}-`), prompt: readFileSync(join(t.paths.runs, dir, "prompt.md"), "utf8") };
    };
    const tag = (n: number) => ` (asked on #${n}; named in this issue's body)`;

    it("lists named answers in the question check's lists, in log order, with edited replies and without unverified ones", async () => {
      const log = [
        ent(101, { answer: "Local", question: { ...Q, kind: "technical", question: "Where?" } }),
        ent(7001, { issue: 7 }),
        ent(102, { question: { ...Q, kind: "capability", question: "Access?" }, answer: "Done" }),
        ent(103, { question: { ...Q, kind: "capability", question: "Q103?", protected_change: true } }),
        ent(104),
      ];
      const t = await go("question-check", log, { 111: { body: "Local, on the host", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"] }, 113: { body: "x", missing: true } },
        `${BODY} question #104`);
      expect(t.input.answered_questions).toBe([
        `#101 (technical)${tag(447)}: Question: Where? Answer: Local | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): Local, on the host`,
        "#7001 (technical): Question: Q7001? Answer: A7001",
        `#104 (technical)${tag(447)}: Question: Q104? Answer: A104`,
      ].join("\n"));
      expect(t.input.answered_questions).not.toContain("#103");
      expect(t.input.reported_actions).toBe(`#102 (capability, answered 2026-10-20T00:00:00Z)${tag(447)}: Question: Access? Answer: Done`);
      expect(t.prompt).toContain(t.input.answered_questions!);
    }, 60_000);

    it("takes a named Telegram answer whose record stands through the same rule (spec 542 AC-1)", async () => {
      const rec = { author: "panelator-pipeline[bot]", body: "A101\n<!-- panelator-telegram-answer:5 -->" };
      const log = [ent(101, { channel: "telegram", answer: "Local", question: { ...Q, kind: "technical", question: "Where?" } })];
      const qc = await go("question-check", log, { 111: rec });
      expect(qc.input.answered_questions).toBe(`#101 (technical)${tag(447)}: Question: Where? Answer: Local`);
      const plan = await go("plan", log, { 111: rec });
      expect(plan.input.named_answers).toBe("#101 (technical, answered 2026-10-20T00:00:00Z, asked on #447): Question: Where? Answer: Local");
    }, 60_000);

    it("gives named answers to a plan stage, and to no other stage", async () => {
      const long = "x".repeat(4100);
      const log = [
        ent(101, { answer: "Local", question: { ...Q, kind: "technical", question: "Where?" } }),
        ent(102, { question: { ...Q, kind: "product", protected_change: true, question: "Q102?" }, answer: long }),
        ent(103, { question: undefined }),
      ];
      const t = await go("plan", log, { 113: { body: "x", missing: true } });
      expect(t.input.named_answers).toBe([
        "#101 (technical, answered 2026-10-20T00:00:00Z, asked on #447): Question: Where? Answer: Local",
        `#102 (product, protected change, answered 2026-10-20T00:00:00Z, asked on #447): Question: Q102? Answer: ${"x".repeat(4000)} [cut; the rest is in reply comment #112 on the issue]`,
        "#103 (asked on #447): NOT verified (reply #113 no longer exists)",
      ].join("\n"));
      expect(t.prompt).toContain(`Answers the maintainer gave on another issue that this issue's body names, if any: ${t.input.named_answers}`);
      expect(t.input.earlier_answers).toBeUndefined();
      for (const stage of ["spec", "design", "implement"] as const) expect((await go(stage, log)).input.named_answers, stage).toBeDefined();
      expect((await go("fix", log)).input.named_answers).toBeUndefined();
    }, 120_000);

    it("shows an unknown kind and the edited reply, and is absent when the body names nothing", async () => {
      const t = await go("plan", [ent(101, { question: undefined })], { 111: { body: "A101, edited", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["adam26davidson"] } });
      expect(t.input.named_answers).toBe("#101 (unknown, answered 2026-10-20T00:00:00Z, asked on #447): Question: (not logged) Answer: A101 | Reply #111 as it stands, edited by the maintainer (last edit 2026-11-22T10:31:00Z): A101, edited");
      const none = await go("plan", [ent(101)], {}, "Spec: specs/010-thing/spec.md");
      expect(none.input.named_answers).toBeUndefined();
      expect(none.prompt).toContain("names, if any: (none)");
    }, 60_000);
  });

  describe("across the rewrite lineage (spec 145 AC-3, AC-4)", () => {
    const run = async (rows: Record<string, unknown>[], answerAt = "2026-10-20T00:00:00Z") => {
      const { deps, claim, paths, sha } = await setup(() => ({ review: [approve] }), undefined, (_pair, wt) => {
        commitIn(wt, { "notes.md": "per (maintainer answer, question #101)\n" });
      });
      await appendQuestionLog(paths, { issue: 103, at: answerAt, event: "answered", asking_stage: "plan", question_comment_id: 101, reply_comment_id: 111, answer: "use a", question: Q });
      mkdirSync(dirname(paths.findingsTriage), { recursive: true });
      writeFileSync(paths.findingsTriage, rows.map((r) => JSON.stringify({ reason: "r", run_id: "x", ...r }) + "\n").join(""));
      const c = at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } });
      await writeClaim(paths, c);
      await step(deps, c);
      return inputOf(paths, "7-review-").answered_questions;
    };
    const rw = (from: number, to: number, at = "2026-11-01T00:00:00Z", extra = {}) => ({ ref: `issue:${from}`, outcome: "rewrite", issue: to, at, ...extra });
    const no = "#101: NOT verified; treat as no citation";

    it("verifies an answer on a directly rewritten issue", async () => {
      expect(await run([rw(103, 7)])).toBe("#101: verified (asked on #103; rewritten as #7). Question: Which store?. Answer: use a");
    }, 60_000);
    it("verifies an answer through a transitive rewrite", async () => {
      expect(await run([rw(103, 200), rw(200, 7, "2026-11-02T00:00:00Z")])).toBe("#101: verified (asked on #103; rewritten as #200, then as #7). Question: Which store?. Answer: use a");
    }, 60_000);
    it("refuses an answer given after the rewrite", async () => {
      expect(await run([rw(103, 7)], "2026-11-02T00:00:00Z")).toBe(no);
    }, 60_000);
    it("refuses a predecessor reached only through a failed or retry row", async () => {
      expect(await run([rw(103, 7, "2026-11-01T00:00:00Z", { failed: true })])).toBe(no);
      expect(await run([{ ...rw(103, 7), outcome: "retry" }])).toBe(no);
    }, 120_000);
  });
});
describe("driver: spec track (spec 006 AC-4, AC-19, AC-21, AC-22)", () => {
  describe("spec 389: a fix result's description is checked", () => {
    const bad = "Refs #7\n\nResolves #490's review finding";
    const reason = "it holds a closing keyword before an issue reference: `Resolves #490`";
    it("sends a spec PR whose description closes an issue back to the fix stage", async () => {
      // The parent is a real top design, so the spec's scope gate passes and the fix input is the description's text alone.
      const files = { "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("Parent: docs/top.md", "Parent: docs/product-spec.md"), "docs/product-spec.md": "# Product\n\n## Children\n\n- `specs/010-thing/spec.md`\n" };
      const env = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => ghRoutes(sha, { issueBody: "Spec: specs/010-thing/spec.md", prs: { 12: { headRef: "spec-7", head: sha, body: bad } } }), onSpec7, files);
      const c = at(env.claim, { stage: "fix", track: "spec", pr: { number: 12, head_sha: "0".repeat(40) }, fixes: 0, pendingFixInput: "Review requested changes" });
      await writeClaim(env.paths, c);
      const s = (await step(env.deps, c)).claim.state;
      expect(s).toMatchObject({ stage: "fix", fixes: 1, pr: { number: 12, head_sha: env.sha } });
      expect(s.pendingFixInput).toBe(descriptionFixText(12, reason));
      expect(s.history).toContain(`fix: the description of PR #12 fails its check: ${reason}`);
      expect(s.history.some((h) => h.includes("failed:"))).toBe(false);
    }, 60_000);

    it("leaves an issue-track fix's description alone when it closes only its own issue (spec 537)", async () => {
      const env = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "issue-7", head: sha, body: "Closes #7" } } }));
      const c = at(env.claim, { stage: "fix", track: "issue", plan: plan as never, pr: { number: 12, head_sha: "0".repeat(40) }, fixes: 0, pendingFixInput: "Review requested changes" });
      await writeClaim(env.paths, c);
      const s = (await step(env.deps, c)).claim.state;
      expect(s.stage).toBe("verify");
      expect(s.history.some((h) => h.includes("the description of PR"))).toBe(false);
    }, 60_000);
  });

  it("fails a spec-PR fix that records a product answer without its mark (AC-18)", async () => {
    const { deps, claim, paths, sha } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: sha } } }), onSpec7);
    const c = at(claim, { stage: "fix", track: "spec", pr: { number: 12, head_sha: sha }, answer: "keep it local", answerQuestionId: 555, answerQuestionIds: [555], answerKind: "product", recordIds: [555], recordKind: "product", pendingFixInput: "Record the decision." });
    await writeClaim(paths, c);
    expect((await step(deps, c)).claim.state.history).toContain("fix attempt 1 failed: result: answer not marked");
  }, 60_000);

  it("runs the spec stage on spec-7 for a claim with a missing spec (review focus 12)", async () => {
    const { deps, claim, adapter, paths } = await setup(() => ({ spec: [] }));
    const c = { ...claim, state: initialChainState(7, "specs/010-thing/spec.md has no Parent: line") };
    await writeClaim(paths, c);
    const r = await steps(deps, c, 2);
    expect(adapter.heads).toEqual(["spec-7"]);
    expect(r.state).toMatchObject({ stage: "spec", track: "spec", specMode: "write", attempt: 2 });
    expect(inputOf(paths, "7-spec-")).toMatchObject({ mode: "write", spec_problem: "specs/010-thing/spec.md has no Parent: line" });
  }, 60_000);

  it("sends a spec_gap to the spec stage in answer mode on spec-7, with no needs-clarification label (AC-19, review focus 12)", async () => {
    const gap = { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Which store?"] };
    const { deps, claim, adapter, gh, paths } = await setup(() => ({ plan: [gap], spec: [] }));
    const c = await steps(deps, claim, 3);
    expect(adapter.heads).toEqual(["issue-7", "spec-7"]);
    expect(c.state).toMatchObject({ track: "spec", specMode: "answer", specAnswers: 1 });
    expect(inputOf(paths, "7-spec-").mode).toBe("answer");
    expect(gh.calls.some((x) => x.method === "POST" && x.url.endsWith("/labels"))).toBe(false);
  }, 60_000);

  it("after a spec-track merge deletes spec-7 locally and on GitHub, records no merge, and implements on issue-7 (AC-4, review focus 7)", async () => {
    let landNotes: () => void;
    const { deps, claim, adapter, gh, paths, sha } = await setup(() => ({ plan: [plan], implement: [] }), (sha) => ghRoutes(sha, { mergeHook: () => landNotes(), prs: { 12: { headRef: "spec-7", head: sha } } }), (pair, wt) => {
      onSpec7(pair, wt);
      landNotes = () => {
        commitIn(pair.repo, { "specs/010-thing/notes.md": "notes\n" }, "spec PR (squash)");
        git(pair.repo, "push", "-q", "origin", "main");
      };
    });
    const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
    await writeClaim(paths, c);
    const w0 = watchMerges(deps, paths);
    const r = await step(deps, c);
    // Spec 253 AC-4: one standing event, one store event with its PR and `pr_type`, no merges.jsonl line.
    expect(w0.emitted).toEqual([{ issue: 7, pr: 12, sha }]);
    expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, pr: 12, pr_type: "spec", cls: expect.any(String), work: expect.any(String) })]);
    expect(w0.stored()[0]).not.toHaveProperty("split_into");
    expect(w0.jsonl()).toBe(0);
    expect(writes(gh)).toContain("PUT /repos/o/r/pulls/12/merge");
    expect(writes(gh)).toContain("DELETE /repos/o/r/git/refs/heads/spec-7");
    expect(r.claim.state).toMatchObject({ stage: "plan", track: "issue", pr: null });
    expect(branchIn(claim.worktree)).toBe("issue-7");
    expect(git(claim.worktree, "branch", "--list", "spec-7").trim()).toBe("");
    expect(existsSync(join(paths.root, "merges.jsonl"))).toBe(false);
    expect(readdirSync(paths.patches).filter((f) => f.includes("deleted-branch"))).toEqual([]);
    await steps(deps, r.claim, 2);
    expect(adapter.ran).toEqual(["plan:claude-fable-5-2", "implement:claude-sonnet-5-6"]);
    expect(adapter.heads).toEqual(["issue-7", "issue-7"]);
  }, 60_000);

  it("runs the spec stage again on the rescue model in write mode when spec-present fails on main after the merge (AC-4)", async () => {
    const { deps, claim, adapter, paths, sha } = await setup(() => ({ spec: [] }), (sha) => ghRoutes(sha, { issueBody: "Spec: specs/011-gone/spec.md", prs: { 12: { headRef: "spec-7", head: sha } } }), onSpec7);
    deps.cfg = { ...deps.cfg, rescue_model: "claude-rescue-test" };
    const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state).toMatchObject({ stage: "spec", track: "spec", specMode: "write", rescueRun: true, specRescues: 1 });
    await step(deps, r.claim);
    expect(adapter.ran).toEqual(["spec:claude-rescue-test"]);
    expect(adapter.heads).toEqual(["spec-7"]);
    expect(inputOf(paths, "7-spec-")).toMatchObject({ mode: "write", spec_problem: "specs/011-gone/spec.md not found on main" });
  }, 60_000);

  describe("a split spec merged (spec 031 AC-9)", () => {
    const design = "Parent: docs/delivery-system-design.md\n\n## Children\n\n- planned: a\n  title: A\n  brief: Part a.\n- planned: b\n  title: B\n  brief: Part b.\n  after: a\n";
    const baseSplitFiles = { "docs/designs/split.md": design, "specs/011-split/README.md": "This spec was split: see docs/designs/split.md.\n" };
    let splitFiles: Record<string, string> = baseSplitFiles;
    let landSplit: () => void;
    const onSplit7 = (pair: ReturnType<typeof repoPair>, wt: string) => {
      git(wt, "checkout", "-q", "-b", "spec-7");
      commitIn(wt, splitFiles, "spec work: a split");
      git(wt, "push", "-q", "-u", "origin", "spec-7");
      landSplit = () => {
        commitIn(pair.repo, splitFiles, "spec PR (squash)");
        git(pair.repo, "push", "-q", "origin", "main");
      };
    };
    beforeEach(() => { splitFiles = baseSplitFiles; });
    const route = (sha: string) => ghRoutes(sha, { mergeHook: () => landSplit(), issueBody: "Spec: specs/011-split/spec.md", prs: { 12: { headRef: "spec-7", head: sha } } });

    it("comments, closes the issue, removes the claim label, records a debt system merge and ends done", async () => {
      const { deps, claim, gh, paths, sha } = await setup(() => ({}), route, onSplit7);
      const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
      await writeClaim(paths, c);
      const w0 = watchMerges(deps, paths);
      const r = await step(deps, c);
      // Spec 253 AC-4: the split's one store event has no `pr_type`, and one merges.jsonl line.
      expect(w0.emitted).toHaveLength(1);
      expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, pr: 12, cls: "debt", work: "system" })]);
      expect(w0.stored()[0]).not.toHaveProperty("pr_type");
      expect(w0.stored()[0]).toMatchObject({ split_into: [] });
      expect(w0.jsonl()).toBe(1);
      expect(r.status).toBe("ended");
      expect(await readClaim(paths, 7)).toBeNull();
      const w = writes(gh);
      expect(w).toContain("PUT /repos/o/r/pulls/12/merge");
      expect(w).toContain("DELETE /repos/o/r/git/refs/heads/spec-7");
      expect(w.indexOf("POST /repos/o/r/issues/7/comments")).toBeLessThan(w.indexOf("PATCH /repos/o/r/issues/7"));
      expect(w).toContain("DELETE /repos/o/r/issues/7/labels/in-progress");
      const comment = gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments");
      expect(JSON.stringify(comment?.body)).toContain("docs/designs/split.md");
      const merges = readFileSync(join(paths.root, "merges.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(merges).toEqual([expect.objectContaining({ issue: 7, pr: 12, cls: "debt", work: "system", split_into: [] })]);
    }, 60_000);

    it("names the sub-design a design on main records with the issue (spec 454 AC-5)", async () => {
      splitFiles = { ...baseSplitFiles, "docs/designs/parent.md": "Parent: docs/delivery-system-design.md\n\n## Children\n\n- `docs/designs/split.md` (issue #7)\n" };
      const { deps, claim, paths, sha } = await setup(() => ({}), route, onSplit7);
      const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
      await writeClaim(paths, c);
      const w0 = watchMerges(deps, paths);
      await step(deps, c);
      expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, split_into: ["docs/designs/split.md"] })]);
      const merges = readFileSync(join(paths.root, "merges.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(merges).toEqual([expect.objectContaining({ issue: 7, split_into: ["docs/designs/split.md"] })]);
    }, 60_000);

    it("accepts a flat split, sibling planned bullets in the parent design and no sub-design (spec 388 AC-7)", async () => {
      const bullet = (slug: string, extra = "", issue = "") => `- planned: ${slug}\n  title: ${slug.toUpperCase()}\n  brief: Part ${slug}.\n${issue}${extra}`;
      const before = `Parent: docs/delivery-system-design.md\n\n## Children\n\n${bullet("a", "", "  issue: #7\n")}${bullet("b", "  after: a\n")}`;
      const after = `Parent: docs/delivery-system-design.md\n\n## Children\n\n${bullet("a1")}${bullet("a2")}${bullet("b", "  after: a1, a2\n")}`;
      const flatFiles = { "docs/designs/build.md": after, "specs/011-split/README.md": "This spec was split: see docs/designs/build.md (a1, a2).\n" };
      const base = { ...withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"), "docs/designs/build.md": before };

      // (a) the spec-track scope accepts the PR.
      let wt = "";
      const edit = (run: StageRun) => ({ verdict: "revised", spec_path: "specs/011-split/spec.md", pr_number: 12, head_sha: commitIn(run.worktree, flatFiles, "spec work: a flat split") });
      const scope = await setup(() => ({ spec: [edit], fix: [] }), (sha) => ghRoutes(sha, { issueBody: "Spec: specs/011-split/spec.md", prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; }, base);
      const sc = at(scope.claim, { stage: "spec", track: "spec", specMode: "write" });
      await writeClaim(scope.paths, sc);
      const sr = await step(scope.deps, sc);
      expect(sr.claim.state.stage).not.toBe("fix");
      expect(sr.claim.state.scopeViolations ?? 0).toBe(0);
      expect(`${sr.claim.state.pendingFixInput ?? ""}\n${sr.claim.state.history.join("\n")}`).not.toMatch(/outside|no Parent line|not a design/);

      // (b) the merge closes the issue and ends done.
      const prepare = (pair: ReturnType<typeof repoPair>, w: string) => {
        git(w, "checkout", "-q", "-b", "spec-7");
        commitIn(w, flatFiles, "spec work: a flat split");
        git(w, "push", "-q", "-u", "origin", "spec-7");
        landSplit = () => {
          commitIn(pair.repo, flatFiles, "spec PR (squash)");
          git(pair.repo, "push", "-q", "origin", "main");
        };
      };
      const { deps, claim, gh, paths, sha } = await setup(() => ({}), route, prepare, base);
      const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
      await writeClaim(paths, c);
      const w0 = watchMerges(deps, paths);
      const r = await step(deps, c);
      expect(r.status).toBe("ended");
      expect(await readClaim(paths, 7)).toBeNull();
      const w = writes(gh);
      expect(w).toContain("PUT /repos/o/r/pulls/12/merge");
      expect(w).toContain("DELETE /repos/o/r/git/refs/heads/spec-7");
      expect(w.indexOf("POST /repos/o/r/issues/7/comments")).toBeLessThan(w.indexOf("PATCH /repos/o/r/issues/7"));
      expect(w).toContain("DELETE /repos/o/r/issues/7/labels/in-progress");
      expect(JSON.stringify(gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments")?.body)).toContain("docs/designs/build.md");
      expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, pr: 12, cls: "debt", work: "system" })]);
      expect(w0.stored()[0]).not.toHaveProperty("pr_type");
      expect(w0.jsonl()).toBe(1);
    }, 60_000);

    it("still reruns the spec stage without the README.md pointer, and without a design in the diff", async () => {
      for (const files of [{ "docs/designs/split.md": design }, { "specs/011-split/README.md": "pointer\n" }] as Record<string, string>[]) {
        const prepare = (pair: ReturnType<typeof repoPair>, wt: string) => {
          git(wt, "checkout", "-q", "-b", "spec-7");
          commitIn(wt, files, "spec work");
          git(wt, "push", "-q", "-u", "origin", "spec-7");
          landSplit = () => {
            commitIn(pair.repo, files, "spec PR (squash)");
            git(pair.repo, "push", "-q", "origin", "main");
          };
        };
        const { deps, claim, paths, sha } = await setup(() => ({ spec: [] }), route, prepare);
        const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha } });
        await writeClaim(paths, c);
        const r = await step(deps, c);
        expect(r.claim.state).toMatchObject({ stage: "spec", specMode: "write" });
        expect(existsSync(join(paths.root, "merges.jsonl"))).toBe(false);
      }
    }, 60_000);

    describe("which design the split is read from (spec 463 AC-6)", () => {
      const bullet = (slug: string, extra = "", issue = "") => `- planned: ${slug}\n  title: ${slug.toUpperCase()}\n  brief: Part ${slug}.\n${issue}${extra}`;
      const first = (after = "") => `Parent: docs/product-spec.md\n\n## Children\n\n${bullet("f1", after)}${bullet("f2")}${bullet("f3")}`;
      const buildBefore = `Parent: docs/delivery-system-design.md\n\n## Children\n\n${bullet("a", "", "  issue: #7\n")}${bullet("b", "  after: a\n")}`;
      const buildAfter = `Parent: docs/delivery-system-design.md\n\n## Children\n\n${bullet("a1")}${bullet("a2")}${bullet("b", "  after: a1, a2\n")}`;
      const top = (line: string) => `# Top\n\n## Children\n\n- ${line}\n`;
      const readme = "This spec was split: see docs/designs/build.md (a1, a2).\n";
      const base = {
        ...withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
        "docs/designs/a-first.md": first(), "docs/designs/build.md": buildBefore,
        "docs/product-spec.md": top("product one"), "docs/delivery-system-design.md": top("delivery one"),
      };
      const shapeOf446 = (topFile: string): Record<string, string> => ({
        "docs/designs/a-first.md": first("  after: f2\n"), "docs/designs/build.md": buildAfter, "specs/011-split/README.md": readme,
        [topFile]: top("changed line"),
      });
      const scopeOf = async (files: Record<string, string>) => {
        let wt = "";
        const edit = (run: StageRun) => ({ verdict: "revised", spec_path: "specs/011-split/spec.md", pr_number: 12, head_sha: commitIn(run.worktree, files, "spec work: a flat split") });
        const env = await setup(() => ({ spec: [edit], fix: [] }), (sha) => ghRoutes(sha, { issueBody: "Spec: specs/011-split/spec.md", prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; }, base);
        const sc = at(env.claim, { stage: "spec", track: "spec", specMode: "write" });
        await writeClaim(env.paths, sc);
        const r = await step(env.deps, sc);
        // A refused scope leaves its violations in the input the fix stage will get.
        const refused = r.claim.state.pendingFixInput ?? "";
        return { ...r, refused };
      };
      const mergeOf = async (files: Record<string, string>) => {
        const prepare = (pair: ReturnType<typeof repoPair>, w: string) => {
          git(w, "checkout", "-q", "-b", "spec-7");
          commitIn(w, files, "spec work");
          git(w, "push", "-q", "-u", "origin", "spec-7");
          landSplit = () => {
            commitIn(pair.repo, files, "spec PR (squash)");
            git(pair.repo, "push", "-q", "origin", "main");
          };
        };
        const env = await setup(() => ({ spec: [] }), route, prepare, base);
        const c = at(env.claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: env.sha } });
        await writeClaim(env.paths, c);
        return { ...env, r: await step(env.deps, c) };
      };

      it("reads the design that gained the children, not the first design in the diff (spec 463, the shape of issue #446)", async () => {
        const files = shapeOf446("docs/delivery-system-design.md");
        const sr = await scopeOf(files);
        expect(sr.claim.state.stage).not.toBe("fix");
        expect(sr.claim.state.scopeViolations ?? 0).toBe(0);
        expect(`${sr.refused}\n${sr.claim.state.history.join("\n")}`).not.toMatch(/outside|no Parent line|not a design/);
        const { r, gh, paths } = await mergeOf(files);
        expect(r.status).toBe("ended");
        expect(await readClaim(paths, 7)).toBeNull();
        const w = writes(gh);
        expect(w.indexOf("POST /repos/o/r/issues/7/comments")).toBeLessThan(w.indexOf("PATCH /repos/o/r/issues/7"));
        const comment = JSON.stringify(gh.calls.find((x) => x.url === "/repos/o/r/issues/7/comments")?.body);
        expect(comment).toContain("docs/designs/build.md");
        expect(comment).not.toContain("docs/designs/a-first.md");
      }, 60_000);

      it("refuses a change to the Children section of the other top design (spec 463)", async () => {
        const sr = await scopeOf(shapeOf446("docs/product-spec.md"));
        expect(sr.refused).toContain("docs/product-spec.md: outside spec PR scope");
      }, 60_000);

      it("is no split when no design gained two children: the scope says so and the merge reruns the spec stage (spec 463 AC-3)", async () => {
        const files = { "docs/designs/a-first.md": first("  after: f2\n"), "specs/011-split/README.md": "pointer\n" };
        const sr = await scopeOf(files);
        const input = sr.refused;
        expect(input).toContain("specs/011-split/README.md: a split whose diff has no design under docs/designs/ that gains two children");
        expect(input).not.toMatch(/no Parent line/);
        const { r, paths } = await mergeOf(files);
        expect(r.claim.state).toMatchObject({ stage: "spec", specMode: "write" });
        expect(existsSync(join(paths.root, "merges.jsonl"))).toBe(false);
      }, 60_000);
    });
  });

  it("starts the design stage, not a park, when the UI-design gate fails after the spec merge (spec 029 AC-1)", async () => {
    const ui = "specs/011-ui/spec.md";
    const files = {
      "a.txt": "a\n", "specs/010-thing/spec.md": spec, [ui]: readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-webui.md"), "utf8"),
      "docs/top.md": `# Top design\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n- \`${ui}\`\n`,
    };
    const { deps, claim, gh, paths, sha } = await setup(() => ({}), (sha) => ghRoutes(sha, { issueBody: `Spec: ${ui}`, prs: { 12: { headRef: "spec-7", head: sha } } }), onSpec7, files);
    const c = at(claim, { stage: "merge", track: "spec", pr: { number: 12, head_sha: sha }, specRescues: 1 });
    await writeClaim(paths, c);
    await writeLedger(paths, 7, ledgerOf(c.state));
    const r = await step(deps, c);
    expect(r.status).toBe("continue");
    expect(r.claim.state).toMatchObject({ stage: "design", track: "design", pr: null, specRescues: 1 });
    expect(r.claim.state.designProblem).toMatch(/editor-empty\.mobile\.png/);
    expect(gh.calls.some((x) => x.url === "/repos/o/r/issues/7/labels" && x.method === "POST")).toBe(false);
    expect(writes(gh)).not.toContain("DELETE /repos/o/r/issues/7/labels/in-progress");
    expect(await readClaim(paths, 7)).not.toBeNull();
  }, 60_000);

  describe("design track (spec 029)", () => {
    const uiSpec = readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-webui.md"), "utf8");
    const uiFiles = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": uiSpec }, "specs/010-thing/spec.md");
    const onDesign7 = (_pair: ReturnType<typeof repoPair>, wt: string) => {
      git(wt, "checkout", "-q", "-b", "design-7");
      commitIn(wt, { "specs/010-thing/design/editor.stories.tsx": "export default {};\n" }, "design work");
      git(wt, "push", "-q", "-u", "origin", "design-7");
    };
    const screens = [
      { name: "editor-empty", stories: ["editor-empty--default"], renders: ["a.png", "a.mobile.png", "a.tablet.png"] },
      { name: "editor-populated", stories: ["editor-populated--default"], renders: ["b.png", "b.mobile.png", "b.tablet.png"] },
    ];
    const designed = (sha: string, extra: Record<string, unknown> = {}) => ({ verdict: "designed", spec_path: "specs/010-thing/spec.md", pr_number: 12, head_sha: sha, screens, ...extra });
    async function designRun(result: Scripted, over: RouteOver = {}, prepare?: (pair: ReturnType<typeof repoPair>, wt: string) => void) {
      const env = await setup(() => ({ design: [result], fix: [] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "design-7", head: sha, body: "Refs #7\n\n![a](a.png)" } }, ...over }), prepare, uiFiles);
      const c = at(env.claim, { stage: "design", track: "design", designProblem: "the design is incomplete: missing editor-empty.png" });
      await writeClaim(env.paths, c);
      return { ...env, r: await step(env.deps, c) };
    }

    it("gives the design stage the spec path, the problem and the viewports, valid against stage-input (AC-1)", async () => {
      const { paths, adapter } = await designRun((run: StageRun) => designed(head(run.worktree)));
      const input = inputOf(paths, "7-design-");
      expect(input).toMatchObject({ spec_path: "specs/010-thing/spec.md", design_problem: "the design is incomplete: missing editor-empty.png", viewports: expect.stringContaining("tablet 820x1180") });
      expect(validate("stage-input", input).ok).toBe(true);
      expect(adapter.heads).toEqual(["design-7"]);
      expect(adapter.ran).toEqual(["design:claude-fable-5-2"]);
    }, 60_000);

    it("fails a result with a screen of two renders, or without stories, as an invalid result (AC-2)", async () => {
      const two = await designRun((run: StageRun) => designed(head(run.worktree), { screens: [{ ...screens[0], renders: ["a.png", "a.mobile.png"] }, screens[1]] }));
      expect(two.r.claim.state.history).toContain("design attempt 1 failed: result: invalid");
      const none = await designRun((run: StageRun) => designed(head(run.worktree), { screens: [{ ...screens[0], stories: [] }, screens[1]] }));
      expect(none.r.claim.state.history).toContain("design attempt 1 failed: result: invalid");
    }, 60_000);

    it("fails a result that leaves a named screen out (AC-2)", async () => {
      const { r } = await designRun((run: StageRun) => designed(head(run.worktree), { screens: [screens[0]] }));
      expect(r.claim.state.history).toContain("design attempt 1 failed: result: invalid: screen editor-populated has no story");
    }, 60_000);

    it("fails a design PR body that closes an issue or does not start with Refs (AC-2)", async () => {
      let wt = "";
      const prepare = (_p: ReturnType<typeof repoPair>, w: string) => { wt = w; };
      const closes = await designRun((run: StageRun) => designed(head(run.worktree)), { prs: { 12: { headRef: "design-7", head: () => head(wt), body: "Refs #7\nCloses #7" } } }, prepare);
      expect(closes.r.claim.state.history).toContain("design attempt 1 failed: result: design PR body closes an issue");
      const bare = await designRun((run: StageRun) => designed(head(run.worktree)), { prs: { 12: { headRef: "design-7", head: () => head(wt), body: "The design" } } }, prepare);
      expect(bare.r.claim.state.history.join("\n")).toContain("does not start with Refs #7");
    }, 60_000);

    it("reports a design PR diff outside design/ as a scope violation, handled as a spec PR's (AC-2)", async () => {
      let wt = "";
      const edit = (run: StageRun) => designed(commitIn(run.worktree, { "docs/x.md": "x\n", "specs/010-thing/design/editor.stories.tsx": "export default {};\n" }));
      const { r } = await designRun(edit, { prs: { 12: { headRef: "design-7", head: () => head(wt), body: "Refs #7" } } }, (_p, w) => { wt = w; });
      expect(r.claim.state).toMatchObject({ stage: "fix", track: "design", scopeViolations: 1 });
      expect(r.claim.state.pendingFixInput).toContain("docs/x.md: outside design PR scope");
    }, 60_000);

    it("sends a design PR whose description lacks Refs back to the fix stage; one that has it goes to verify (spec 389)", async () => {
      for (const body of ["The design", "Refs #7"]) {
        let returned = "";
        const env = await setup(() => ({ fix: [(run: StageRun) => { returned = head(run.worktree); return { head_sha: returned, addressed: [0] }; }] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "design-7", head: sha, body } } }), onDesign7, uiFiles);
        const c = at(env.claim, { stage: "fix", track: "design", pr: { number: 12, head_sha: env.sha }, fixes: 0, pendingFixInput: "Review requested changes" });
        await writeClaim(env.paths, c);
        const s = (await step(env.deps, c)).claim.state;
        if (body === "Refs #7") { expect(s.stage).toBe("verify"); continue; }
        const reason = "it does not start with `Refs #7`";
        expect(returned).toMatch(/^[0-9a-f]{40}$/);
        expect(s).toMatchObject({ stage: "fix", fixes: 1, pr: { number: 12, head_sha: returned } });
        expect(s.pendingFixInput).toBe(descriptionFixText(12, reason));
        expect(s.history).toContain(`fix: the description of PR #12 fails its check: ${reason}`);
        expect(s.history.some((h) => h.includes("failed:"))).toBe(false);
      }
    }, 120_000);

    it("runs the fix on the design PR under the design profile and the design stage's model (AC-3)", async () => {
      const env = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: head(run.worktree), addressed: [0] })] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "design-7", head: sha, body: "Refs #7" } } }), onDesign7, uiFiles);
      const c = at(env.claim, { stage: "fix", track: "design", pr: { number: 12, head_sha: env.sha }, pendingFixInput: "Review requested changes" });
      await writeClaim(env.paths, c);
      await step(env.deps, c);
      expect(env.adapter.ran).toEqual(["fix:claude-fable-5-2"]);
      expect(env.adapter.heads).toEqual(["design-7"]);
      expect(inputOf(env.paths, "7-fix-").profile_instructions).toContain("Design profile");
    }, 60_000);

    it("reports the gate on main after a design merge: a still-missing render is another design run (AC-4)", async () => {
      const env = await setup(() => ({}), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "design-7", head: sha } } }), onDesign7, uiFiles);
      const c = at(env.claim, { stage: "merge", track: "design", pr: { number: 12, head_sha: env.sha } });
      await writeClaim(env.paths, c);
      const w0 = watchMerges(env.deps, env.paths);
      const r = await step(env.deps, c);
      expect(w0.emitted).toEqual([{ issue: 7, pr: 12, sha: env.sha }]);
      expect(w0.stored()).toEqual([expect.objectContaining({ issue: 7, pr: 12, pr_type: "design" })]);
      expect(w0.stored()[0]).not.toHaveProperty("split_into");
      expect(writes(env.gh)).toContain("PUT /repos/o/r/pulls/12/merge");
      expect(writes(env.gh)).toContain("DELETE /repos/o/r/git/refs/heads/design-7");
      expect(existsSync(join(env.paths.root, "merges.jsonl"))).toBe(false);
      expect(r.claim.state).toMatchObject({ stage: "design", track: "design", designRevisions: 1, pr: null });
      expect(r.claim.state.designProblem).toMatch(/missing editor-empty\.png/);
    }, 60_000);
  });

  async function specRun(result: Scripted, over: RouteOver = {}, prepare?: (pair: ReturnType<typeof repoPair>, wt: string) => void) {
    const env = await setup(() => ({ spec: [result], fix: [] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: sha } }, ...over }), prepare);
    const c = at(env.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(env.paths, c);
    return { ...env, r: await step(env.deps, c) };
  }
  const revised = (sha: string, extra: Record<string, unknown> = {}) => ({ verdict: "revised", spec_path: "specs/010-thing/spec.md", pr_number: 12, head_sha: sha, ...extra });

  it("fails a revised result whose spec_path leaves specs/ on the schema, without touching the issue body (review focus 4, D5)", async () => {
    const { r, gh, paths } = await specRun(revised("a".repeat(40), { spec_path: "specs/../docs/charter.md" }));
    expect(r.claim.state).toMatchObject({ stage: "spec", attempt: 2 });
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: invalid");
    const run = readdirSync(paths.runs).find((d) => d.startsWith("7-spec-1-"))!;
    expect(JSON.parse(readFileSync(join(paths.runs, run, "outcome.json"), "utf8")).resultErrors.join(" ")).toMatch(/spec_path.*pattern/);
    expect(gh.calls.some((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")).toBe(false);
  }, 60_000);

  it("fails a revised result whose spec_path slug starts with '-' on the schema, without touching the issue (spec 148 AC-5)", async () => {
    const { r, gh, paths } = await specRun(revised("a".repeat(40), { spec_path: "specs/010--thing/spec.md" }));
    expect(r.claim.state).toMatchObject({ stage: "spec", attempt: 2 });
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: invalid");
    const run = readdirSync(paths.runs).find((d) => d.startsWith("7-spec-1-"))!;
    expect(JSON.parse(readFileSync(join(paths.runs, run, "outcome.json"), "utf8")).resultErrors.join(" ")).toMatch(/spec_path.*pattern/);
    expect(gh.calls.some((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")).toBe(false);
  }, 60_000);

  it("fails a spec run returning the conversation shape with the same reason, not pr mismatch (spec 044 AC-3)", async () => {
    const { r, gh } = await specRun(settled);
    expect(r.claim.state).toMatchObject({ stage: "spec", attempt: 2 });
    expect(r.claim.state.history).toContain(`spec attempt 1 failed: result: invalid: ${outside}`);
    expect(r.claim.state.history).not.toContain("spec attempt 1 failed: result: pr mismatch");
    expect(gh.calls.some((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")).toBe(false);
  }, 60_000);

  it("fails a revised result whose spec_path differs from the Spec: line of a spec on main (AC-21, amended by spec 071 AC-2 item 2)", async () => {
    const { r } = await specRun((run: StageRun) => revised(head(run.worktree), { spec_path: "specs/011-other/spec.md" }));
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: the spec at specs/010-thing/spec.md is on main and cannot move");
  }, 60_000);

  it("fails a spec PR whose body closes an issue, by number, owner/repo#N or URL (AC-21, D8)", async () => {
    // A PR from issue-7 is not the spec PR (the spec stage binds to spec-7).
    const { r } = await specRun((run: StageRun) => revised(head(run.worktree)), { prs: { 12: { headRef: "issue-7" } } });
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: pr mismatch");
    let wt = "";
    const closes = await specRun((run: StageRun) => revised(head(run.worktree)), { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Closes #7" } } }, (_p, w) => { wt = w; });
    expect(closes.r.claim.state.history).toContain("spec attempt 1 failed: result: spec PR body closes an issue");
    for (const body of ["Fixes o/r#7", "resolves https://github.com/o/r/issues/7", "Closed: #3"]) expect(CLOSING_KEYWORD.test(body)).toBe(true);
    for (const body of ["Refs #7", "Fixed the parser for #7's spec? no: refs only"]) expect(CLOSING_KEYWORD.test(body)).toBe(false);
  }, 60_000);

  it("hands a spec PR that touches the charter to the machine as a scope violation, and the fix is told to revert it (AC-22, AC-10)", async () => {
    let wt = "";
    const edit = (run: StageRun) => revised(commitIn(run.worktree, { "docs/charter.md": "changed\n", "specs/010-thing/notes.md": "n\n" }));
    const { r, deps, paths } = await specRun(edit, { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }, (_p, w) => { wt = w; });
    expect(r.claim.state).toMatchObject({ stage: "fix", scopeViolations: 1 });
    expect(r.claim.state.pendingFixInput).toContain("docs/charter.md: the charter is never changed by a spec PR");
    await step(deps, r.claim);
    expect(inputOf(paths, "7-fix-").fix_input?.startsWith(`${CHARTER_REVERT_LINE}\n`)).toBe(true);
  }, 60_000);

  it("accepts a spec PR that lists its new sub-design in the top design's Children (spec 052 AC-4)", async () => {
    let wt = "";
    const top = "docs/delivery-system-design.md";
    const files = {
      ...withTopDesign({ "a.txt": "a\n" }, "specs/010-thing/spec.md"),
      [top]: "Parent: docs/charter.md\n\n## Children\n\n- `docs/designs/old.md`\n",
    };
    const edit = (run: StageRun) => revised(commitIn(run.worktree, {
      "specs/010-thing/spec.md": spec.replace(/^Parent:.*$/m, "Parent: docs/designs/new.md"),
      "docs/designs/new.md": "Parent: docs/delivery-system-design.md\n\n## Children\n\n- `specs/010-thing/spec.md`\n- planned: other\n",
      [top]: "Parent: docs/charter.md\n\n## Children\n\n- `docs/designs/old.md`\n- `docs/designs/new.md`\n",
    }));
    const env = await setup(() => ({ spec: [edit], fix: [] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; }, files);
    const c = at(env.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(env.paths, c);
    const r = await step(env.deps, c);
    expect(r.claim.state.stage).not.toBe("fix");
    expect(r.claim.state.pendingFixInput ?? "").not.toContain(top);
  }, 60_000);

  it.each([true, false])("opens a top design to the spec PR that records a capability answer only when it changes a protected statement (spec 121 AC-4): %s", async (protectedChange) => {
    let wt = "";
    const top = "docs/delivery-system-design.md";
    const topText = (sentence: string) => `Parent: docs/charter.md\n\n## Decisions\n\n${sentence}\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n`;
    const parented = spec.replace(/^Parent:.*$/m, `Parent: ${top}`);
    const files = { "a.txt": "a\n", "specs/010-thing/spec.md": parented, [top]: topText("E is expected to become a sub-design.") };
    const edit = (run: StageRun) => revised(commitIn(run.worktree, {
      "specs/010-thing/spec.md": addNote(parented, "Recorded."),
      [top]: topText("Agents break E down (maintainer answer, question #5)."),
    }));
    const env = await setup(() => ({ spec: [edit], fix: [] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; }, files);
    const question: Question = { ...Q, kind: "capability", ...(protectedChange ? { protected_change: true } : {}) };
    const paused = at(env.claim, { stage: "paused", track: "spec", specMode: "write", question, askingStage: "spec" });
    const c = at(env.claim, transition(paused.state, { type: "answered", answer: "correct it", questionId: 5 }).state);
    await writeClaim(env.paths, c);
    const r = await step(env.deps, c);
    const violation = `${top}: changes outside its Children section`;
    if (protectedChange) {
      expect(r.claim.state.history.join("\n")).not.toContain("outside the spec PR's scope");
      expect(r.claim.state.stage).toBe("verify");
    } else {
      expect(r.claim.state.history.join("\n")).toContain(violation);
      expect(r.claim.state.stage).toBe("fix");
    }
  }, 60_000);

  it("finds the top design by following Parent: lines, and none on a loop (spec 052 AC-4)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "top-"));
    mkdirSync(join(dir, "docs", "designs"), { recursive: true });
    const put = (f: string, t: string) => writeFileSync(join(dir, f), t);
    put("docs/designs/inner.md", "Parent: docs/designs/outer.md\n");
    put("docs/designs/outer.md", "Parent: docs/delivery-system-design.md\n");
    put("docs/designs/a.md", "Parent: docs/designs/b.md\n");
    put("docs/designs/b.md", "Parent: docs/designs/a.md\n");
    expect(await designTop(dir, "docs/designs/inner.md")).toBe("docs/delivery-system-design.md");
    expect(await designTop(dir, "docs/designs/a.md")).toBeNull();
    expect(await designTop(dir, "docs/designs/missing.md")).toBeNull();
    expect(await designTop(dir, "docs/product-spec.md")).toBeNull();
  });

  it("appends the Spec: line to an issue body that has none (AC-21)", async () => {
    let wt = "";
    // Main holds specs/010, so the scheduler reserves 011 and the result takes it (spec 065 AC-3).
    const { gh, r } = await specRun((run: StageRun) => revised(commitIn(run.worktree, { "specs/011-thing/spec.md": spec }), { spec_path: "specs/011-thing/spec.md" }), { issueBody: "Do the thing.", prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }, (_p, w) => { wt = w; });
    expect(gh.calls.find((x) => x.method === "PATCH" && x.url === "/repos/o/r/issues/7")?.body).toEqual({ body: "Do the thing.\n\nSpec: specs/011-thing/spec.md" });
    expect(r.claim.state.reserved).toEqual({ spec: null, adr: null });
  }, 60_000);

  it("fails a spec PR recording a technical answer without its mark, and accepts it with the mark (AC-18)", async () => {
    let wt = "";
    const routes = { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } };
    const unmarked = await setup(() => ({ spec: [(run: StageRun) => revised(commitIn(run.worktree, { "specs/010-thing/spec.md": addNote(spec, "Use a.") })), (run: StageRun) => revised(commitIn(run.worktree, { "specs/010-thing/spec.md": addNote(spec, "Use a. (maintainer answer, question #555)") }))] }), (sha) => ghRoutes(sha, routes), (_p, w) => { wt = w; });
    const c = at(unmarked.claim, { stage: "spec", track: "spec", specMode: "write", answer: "use a", answerQuestionId: 555, answerQuestionIds: [555], answerKind: "technical", recordIds: [555], recordKind: "technical" });
    await writeClaim(unmarked.paths, c);
    const r = await step(unmarked.deps, c);
    expect(r.claim.state.history).toContain("spec attempt 1 failed: result: answer not marked");
    const r2 = await step(unmarked.deps, r.claim);
    expect(r2.claim.state.history.some((h) => h.includes("answer not marked") && h.startsWith("spec attempt 2"))).toBe(false);
    expect(r2.claim.state.stage).not.toBe("spec");
  }, 60_000);

  it("reviews a spec PR that touches a top design under the spec profile, then under the security profile; else under the spec profile only (AC-4, AC-21, C5)", async () => {
    const sensitive = await setup(() => ({ review: [approve, approve] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: sha } } }), (_p, wt) => {
      git(wt, "checkout", "-q", "-b", "spec-7");
      commitIn(wt, { "docs/delivery-system-design.md": "# Design\n" });
      git(wt, "push", "-q", "-u", "origin", "spec-7");
    });
    const c = at(sensitive.claim, { stage: "review", track: "spec", pr: { number: 12, head_sha: sensitive.sha } });
    await writeClaim(sensitive.paths, c);
    const first = await step(sensitive.deps, c);
    expect(inputOf(sensitive.paths, "7-review-").profile_instructions).toMatch(/^Spec profile\./);
    expect(inputOf(sensitive.paths, "7-review-").profile_instructions).toContain("rule:agents/profiles/spec/review-criteria.md criterion N");
    expect(first.claim.state).toMatchObject({ stage: "review", securityPass: true });
    const second = await step(sensitive.deps, first.claim);
    const reviews = readdirSync(sensitive.paths.runs).filter((d) => d.startsWith("7-review-")).sort();
    expect(reviews).toHaveLength(2);
    const profiles = reviews.map((d) => JSON.parse(readFileSync(join(sensitive.paths.runs, d, "input.json"), "utf8")).profile_instructions as string);
    expect(profiles.some((p) => p.startsWith("Security review profile."))).toBe(true);
    expect(profiles.some((p) => p.startsWith("Spec profile."))).toBe(true);
    expect(profiles.find((p) => p.startsWith("Security review profile."))).toContain("rule:agents/profiles/security/review-criteria.md criterion N");
    expect(second.claim.state.stage).toBe("merge");

    const plain = await setup(() => ({ review: [approve] }), (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: sha } } }), onSpec7);
    const c2 = at(plain.claim, { stage: "review", track: "spec", pr: { number: 12, head_sha: plain.sha } });
    await writeClaim(plain.paths, c2);
    await step(plain.deps, c2);
    expect(inputOf(plain.paths, "7-review-").profile_instructions).toMatch(/^Spec profile\./);
  }, 60_000);

  it("saves spec-7's unpushed commits before a release without a spec PR deletes the branch (spec 005, AC-21)", async () => {
    const { deps, claim, gh, paths } = await setup(() => ({}), undefined, (_p, wt) => {
      git(wt, "checkout", "-q", "-b", "spec-7");
      commitIn(wt, { "specs/010-thing/draft.md": "draft\n" });
    });
    const c = at(claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(paths, c);
    const { state, actions } = transition(c.state, { type: "liveness_expired" });
    await applyActions(deps, { ...c, state }, actions);
    expect(writes(gh)).toContain("DELETE /repos/o/r/git/refs/heads/spec-7");
    expect(git(claim.worktree, "branch", "--list", "spec-7").trim()).toBe("");
    const saved = readdirSync(paths.patches).filter((f) => f.includes("deleted-branch"));
    expect(saved).toHaveLength(1);
    expect(readFileSync(join(paths.patches, saved[0]), "utf8")).toContain("draft.md");
  }, 60_000);

  it("a liveness release on the spec track closes spec PR 12 and deletes spec-7, and closes the parked issue PR too (AC-21)", async () => {
    const { deps, claim, gh, paths, sha } = await setup(() => ({}));
    const c = at(claim, { stage: "verify", track: "spec", pr: { number: 12, head_sha: sha }, parkedPr: { number: 9, head_sha: sha } });
    await writeClaim(paths, c);
    const { state, actions } = transition(c.state, { type: "liveness_expired" });
    expect(await applyActions(deps, { ...c, state }, actions)).toBe("ended");
    expect(writes(gh)).toEqual(expect.arrayContaining(["PATCH /repos/o/r/pulls/12", "DELETE /repos/o/r/git/refs/heads/spec-7", "PATCH /repos/o/r/pulls/9", "DELETE /repos/o/r/git/refs/heads/issue-7"]));
    expect(await readClaim(paths, 7)).toBeNull();
  }, 60_000);
});
describe("driver: a stage that asks a question keeps its work (spec 011)", () => {
  const prRoutes = (state: { pair?: ReturnType<typeof repoPair> }) => (sha: string): Route[] => [
    { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.get("head") === "o:issue-7" && url.searchParams.get("state") === "open" ? [{ number: 9 }] : [] }) },
    { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(state.pair!.origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
    ...ghRoutes(sha),
  ];
  const originHas = (pair: ReturnType<typeof repoPair>, branch: string) => git(pair.origin, "branch", "--list", branch).trim() !== "";
  const capability: Question = { ...Q, kind: "capability" };
  const logsOf = (deps: DriverDeps) => {
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    return logs;
  };

  it("saves a held patch, logs held-work and puts the head on the question-check state when implement asks after pushing (AC-1)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let pushed = "";
    const t = await setup(() => ({
      implement: [(run: StageRun) => { pushed = commitIn(run.worktree, { "work.txt": "w\n" }); git(run.worktree, "push", "-q", "origin", "issue-7"); return { escalation: capability }; }],
    }), prRoutes(state), (p) => { state.pair = p; });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(r.claim.state).toMatchObject({ stage: "question-check", askingStage: "implement", heldWork: [{ branch: "issue-7", head: pushed }] });
    const saved = readdirSync(t.paths.patches).filter((f) => f.includes("held"));
    expect(saved).toHaveLength(1);
    expect(readFileSync(join(t.paths.patches, saved[0]), "utf8")).toContain("work.txt");
    expect(logs).toContainEqual({ kind: "held-work", issue: 7, stage: "implement", branch: "issue-7", head: pushed, pushed: true, prs: [9], patch: join(t.paths.patches, saved[0]) });
  }, 60_000);

  it("writes no held patch when the asking stage committed nothing (AC-1)", async () => {
    const t = await setup(() => ({ plan: [{ escalation: capability }] }));
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "plan" });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(r.claim.state.heldWork).toEqual([{ branch: "issue-7", head: head(t.claim.worktree) }]);
    expect(readdirSync(t.paths.patches)).toEqual([]);
    expect(logs).toContainEqual(expect.objectContaining({ kind: "held-work", stage: "plan", pushed: false, patch: null }));
  }, 60_000);

  it("leaves the pushed branch, its open PR and HEAD alone when the question check is prepared (AC-2)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    const t = await setup(() => ({ "question-check": [{ verdict: "decide_yourself", reasoning: "r" }] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "question-check", question: capability, askingStage: "implement", heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(held);
    expect(originHas(state.pair!, "issue-7")).toBe(true);
    expect(writes(t.gh).filter((w) => w.startsWith("PATCH") || w.startsWith("DELETE"))).toEqual([]);
    expect(logs.find((r) => r.kind === "recovered-commits" || r.kind === "stale-branch-dropped")).toBeUndefined();
    expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "issue-7", head: held });
    expect(readdirSync(t.paths.patches)).toEqual([]);
  }, 60_000);

  it("tells the resumed implement about the work, and not the question check (AC-4)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    const t = await setup(() => ({ "question-check": [{ verdict: "decide_yourself", reasoning: "r" }], implement: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const heldWork = () => [{ branch: "issue-7", head: held }];
    const qc = at(t.claim, { stage: "question-check", question: capability, askingStage: "implement", heldWork: heldWork(), plan: plan as never });
    await writeClaim(t.paths, qc);
    await step(t.deps, qc);
    expect(inputOf(t.paths, "7-question-check-").held_work).toBeUndefined();
    const im = at(t.claim, { stage: "implement", plan: plan as never, heldWork: heldWork() });
    await writeClaim(t.paths, im);
    await step(t.deps, im);
    const text = inputOf(t.paths, "7-implement-").held_work!;
    expect(text).toContain("issue-7");
    expect(text).toContain(held);
    expect(text).toContain("on origin");
    expect(text).toContain("#9");
    expect(t.adapter.heads).toEqual(["issue-7", "issue-7"]);
    expect(head(t.claim.worktree)).toBe(held);
  }, 60_000);

  it("puts a lost worktree back at the held head from the object store, or from origin (AC-5)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    const t = await setup(() => ({ implement: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "reset", "-q", "--hard", "origin/main");
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(held);
    expect(logs).toContainEqual({ kind: "held-work-restored", issue: 7, branch: "issue-7", head: held, source: "local", patch: null });

    // The commit exists nowhere in this repository, but the branch is on origin.
    const lost = "1".repeat(40);
    const scratch = join(state.pair!.root, "scratch");
    git(state.pair!.root, "clone", "-q", state.pair!.origin, scratch);
    git(scratch, "checkout", "-q", "-b", "issue-7");
    const remoteHead = commitIn(scratch, { "other.txt": "o\n" });
    git(scratch, "push", "-q", "origin", "issue-7");
    git(t.claim.worktree, "checkout", "-q", "--detach", "origin/main");
    git(t.claim.worktree, "branch", "-D", "issue-7");
    const again = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: lost }] });
    await writeClaim(t.paths, again);
    const r = await step(t.deps, again);
    expect(head(t.claim.worktree)).toBe(remoteHead);
    expect(logs).toContainEqual({ kind: "held-work-restored", issue: 7, branch: "issue-7", head: remoteHead, source: "origin" });
    expect(r.claim.state.heldWork).toEqual([{ branch: "issue-7", head: remoteHead, carried: "exit 1" }]);
  }, 60_000);

  it("logs held-work-lost, clears the held work and prepares as without it when the commit is nowhere (AC-5)", async () => {
    const t = await setup(() => ({ implement: [] }));
    const logs = logsOf(t.deps);
    const lost = "1".repeat(40);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: lost }] });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(logs).toContainEqual({ kind: "held-work-lost", issue: 7, branch: "issue-7", head: lost });
    expect(r.claim.state.heldWork).toEqual([]);
    expect(head(t.claim.worktree)).toBe(git(t.pair.repo, "rev-parse", "origin/main").trim());
  }, 60_000);

  describe("spec 113: a closed PR's work for a retried chain", () => {
    const closedEntry = (headSha: string, patch: string | null = "/state/patches/7-x-closed-pr.patch", at: string | null = "2026-11-20T10:00:00.000Z") =>
      ({ pr: 9, branch: "spec-7", head: headSha, patch, at });
    const specState = (t: { claim: Claim }, over: Record<string, unknown>) => at(t.claim, { stage: "spec", track: "spec", specMode: "write", ...over } as never);
    /** The commit exists only in a scratch clone; `pull` publishes it as refs/pull/9/head on origin, `branch` as spec-7. */
    function remoteCommit(pair: ReturnType<typeof repoPair>, where: "pull" | "branch" | "none"): string {
      const scratch = join(pair.root, `scratch-${where}`);
      git(pair.root, "clone", "-q", pair.origin, scratch);
      git(scratch, "checkout", "-q", "-b", "spec-7");
      const sha = commitIn(scratch, { "specs/010-thing/spec.md": "# spec\n" });
      if (where === "pull") git(scratch, "push", "-q", "origin", `${sha}:refs/pull/9/head`);
      if (where === "branch") git(scratch, "push", "-q", "origin", "spec-7");
      return sha;
    }

    it("keeps a head that is still in the repository and tells the stage whose work it is (AC-3, AC-4)", async () => {
      const t = await setup(() => ({ spec: [] }), undefined, (_p, wt) => {
        git(wt, "checkout", "-q", "-b", "spec-7", "origin/main");
        commitIn(wt, { "specs/010-thing/spec.md": "# spec\n" });
        git(wt, "checkout", "-q", "--detach", "origin/main");
      });
      const logs = logsOf(t.deps);
      const held = git(t.claim.worktree, "rev-parse", "spec-7").trim();
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: held, pr: 9 }], closedWork: [closedEntry(held)] });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(head(t.claim.worktree)).toBe(held);
      expect(logs).toContainEqual({ kind: "held-work-restored", issue: 7, branch: "spec-7", head: held, source: "local", patch: null });
      expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "spec-7", head: held });
      expect(logs.find((l) => l.kind === "recovered-commits" || l.kind === "stale-branch-dropped")).toBeUndefined();
      expect(r.claim.state.heldWork[0]).toMatchObject({ branch: "spec-7", head: held, pr: 9 });
      const text = inputOf(t.paths, "7-spec-").held_work!;
      expect(text).toContain(`Branch spec-7 is at ${held}`);
      expect(text).toContain("PR #9, closed (not merged) when the issue was abandoned on 2026-11-20T10:00:00.000Z");
      expect(text).toContain("builds on an older `origin/main`");
      expect(text).toContain("continue from it instead of writing it again");
    }, 60_000);

    it("fetches refs/pull/<pr>/head when the commit is neither local nor on origin's branch (AC-3)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      let sha = "";
      const t = await setup(() => ({ spec: [] }), undefined, (p) => {
        state.pair = p;
        sha = remoteCommit(p, "pull");
      });
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: sha, pr: 9 }], closedWork: [closedEntry(sha, null)] });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(head(t.claim.worktree)).toBe(sha);
      expect(logs).toContainEqual({ kind: "held-work-restored", issue: 7, branch: "spec-7", head: sha, source: "pull" });
      expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "spec-7", head: sha });
      expect(logs.find((l) => l.kind === "recovered-commits" || l.kind === "held-work-lost")).toBeUndefined();
      expect(r.claim.state.heldWork[0]).toMatchObject({ branch: "spec-7", head: sha, pr: 9 });
      expect(originHas(state.pair!, "spec-7")).toBe(false);
      expect(inputOf(t.paths, "7-spec-").held_work).toContain("PR #9, closed (not merged) when the issue was abandoned");
    }, 60_000);

    it("takes origin's branch before the pull ref, keeping pr (AC-3)", async () => {
      let sha = "";
      const t = await setup(() => ({ spec: [] }), undefined, (p) => { sha = remoteCommit(p, "branch"); });
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: "1".repeat(40), pr: 9 }], closedWork: [closedEntry("1".repeat(40))] });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(logs).toContainEqual({ kind: "held-work-restored", issue: 7, branch: "spec-7", head: sha, source: "origin" });
      expect(r.claim.state.heldWork[0]).toMatchObject({ head: sha, pr: 9 });
    }, 60_000);

    it("loses the hold when the pull ref is missing or at another commit, and points to the patch (AC-3, AC-4)", async () => {
      const t = await setup(() => ({ spec: [] }), undefined, (p) => { remoteCommit(p, "pull"); });
      const logs = logsOf(t.deps);
      const wanted = "1".repeat(40);
      const patch = join(t.paths.patches, "7-x-closed-pr.patch");
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: wanted, pr: 9 }], closedWork: [closedEntry(wanted, patch)] });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(logs).toContainEqual({ kind: "held-work-lost", issue: 7, branch: "spec-7", head: wanted });
      expect(logs.find((l) => l.kind === "held-work-restored")).toBeUndefined();
      expect(r.claim.state.heldWork).toEqual([]);
      expect(head(t.claim.worktree)).toBe(git(t.pair.repo, "rev-parse", "origin/main").trim());
      const text = inputOf(t.paths, "7-spec-").held_work!;
      expect(text).toBe(`The earlier chain's PR #9 (spec-7 at ${wanted}, closed when the issue was abandoned on 2026-11-20T10:00:00.000Z) is not restored on this branch. Its commits are saved as a patch at ${patch} on this machine and stay on origin at refs/pull/9/head. ${KEEP_CR_APPLY} Read the work and continue from it instead of writing it again.`);
    }, 60_000);

    it("a pull ref that is missing loses the hold; with no patch and no date the pointer says so (AC-3, AC-4)", async () => {
      const t = await setup(() => ({ spec: [] }));
      const logs = logsOf(t.deps);
      const wanted = "1".repeat(40);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: wanted, pr: 9 }], closedWork: [closedEntry(wanted, null, null)] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(logs).toContainEqual({ kind: "held-work-lost", issue: 7, branch: "spec-7", head: wanted });
      const text = inputOf(t.paths, "7-spec-").held_work!;
      expect(text).toContain(`(spec-7 at ${wanted}, closed when the issue was abandoned) is not restored`);
      expect(text).toContain("No patch of it was saved and stay on origin at refs/pull/9/head.");
      expect(text).not.toContain("--keep-cr");
    }, 60_000);

    it("an issue-<n> entry is a pointer for the plan, with no hold and the worktree at origin/main (AC-4)", async () => {
      const t = await setup(() => ({ plan: [] }));
      const wanted = "2".repeat(40);
      const c = at(t.claim, { stage: "plan", closedWork: [{ pr: 9, branch: "issue-7", head: wanted, patch: "/p/7.patch", at: "2026-11-20T10:00:00.000Z" }] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(head(t.claim.worktree)).toBe(git(t.pair.repo, "rev-parse", "origin/main").trim());
      const text = inputOf(t.paths, "7-plan-").held_work!;
      expect(text).toContain("PR #9 (issue-7 at " + wanted);
      expect(text).toContain("saved as a patch at /p/7.patch on this machine");
      expect(text).toContain("This chain's plan is new; read the earlier work as reference where the plan covers the same ground.");
    }, 60_000);

    it("spec 284 AC-3: the pointer is followed by the dropped entries newest first and the closing line; a kept hold names none", async () => {
      const t = await setup(() => ({ spec: [] }));
      const d = (head: string, prs: number[], patch: string | null, at: string) => ({ branch: "spec-7", head, prs, patch, at });
      const c = at(t.claim, { stage: "spec", track: "spec", specMode: "write", closedWork: [{ pr: 4, branch: "spec-7", head: "3".repeat(40), patch: null, at: "2026-11-20T10:00:00.000Z" }],
        droppedWork: [d("1".repeat(40), [5, 6], "/p/a.patch", "2026-12-01T00:00:00.000Z"), d("2".repeat(40), [], null, "2026-12-02T00:00:00.000Z"), { ...d("9".repeat(40), [8], "/p/z", "2026-12-03T00:00:00.000Z"), branch: "design-7" }] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      const text = inputOf(t.paths, "7-spec-").held_work!;
      const parts = text.split("\n\n");
      expect(parts[0]).toContain("The earlier chain's PR #4 (spec-7 at ");
      expect(parts[1].split("\n")).toEqual([
        `An earlier run left spec-7 at ${"2".repeat(40)} on origin, and the scheduler's cleanup dropped it on 2026-12-02T00:00:00.000Z. No patch of it was saved.`,
        `An earlier run left spec-7 at ${"1".repeat(40)} on origin, and the scheduler's cleanup dropped it on 2026-12-01T00:00:00.000Z. It closed PR #5, #6 from it; the commits stay on origin at refs/pull/5/head, refs/pull/6/head. Its commits are saved as a patch at /p/a.patch on this machine. ${KEEP_CR_APPLY}`,
      ]);
      expect(parts[1].split("\n")[0]).not.toContain("--keep-cr");
      expect(parts[2]).toBe("This is work of this issue that no run was told to continue: a failed attempt's, or a chain that was abandoned. The history and the issue's comments say what failed. Read it, check it against the issue, its parent design and main as it is now, and reuse what holds instead of writing it again.");
      expect(text).not.toContain("design-7");
    }, 60_000);

    it("a stage with a PR bound gets no pointer (AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const t = await setup(() => ({ fix: [] }), prRoutes(state), (p, wt) => {
        state.pair = p;
        commitIn(wt, { "work.txt": "w\n" });
        git(wt, "push", "-q", "origin", "issue-7");
      });
      const sha = head(t.claim.worktree);
      const c = at(t.claim, { stage: "fix", pr: { number: 9, head_sha: sha }, pendingFixInput: "fix", plan: plan as never, closedWork: [{ pr: 4, branch: "issue-7", head: "2".repeat(40), patch: null, at: null }] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(inputOf(t.paths, "7-fix-").held_work).toBeUndefined();
    }, 60_000);
  });

  it("keeps commits the resumed stage added on top of the held head, and advances the held head to them (AC-2)", async () => {
    let held = "";
    let added = "";
    const t = await setup(() => ({ implement: [] }), (sha) => ghRoutes(sha), (_p, wt) => {
      held = commitIn(wt, { "work.txt": "w\n" });
      added = commitIn(wt, { "more.txt": "m\n" });
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(added);
    expect(logs).toContainEqual({ kind: "held-work-advanced", issue: 7, branch: "issue-7", from: held, to: added });
    expect(inputOf(t.paths, "7-implement-").held_work).toContain(added);
    // The scripted run then fails: the stopped run saves its work as one held patch (spec 053 AC-1), and nothing else is patched.
    expect(readdirSync(t.paths.patches).filter((f) => !f.includes("held"))).toEqual([]);
  }, 60_000);

  it("leaves main's commits out of the held-diverged patch when the diverged branch sits on a moved main (AC-5)", async () => {
    let held = "";
    const t = await setup(() => ({ implement: [] }), (sha) => ghRoutes(sha), (p, wt) => {
      held = commitIn(wt, { "work.txt": "w\n" });
      writeFileSync(join(p.repo, "main.txt"), "main moved\n");
      git(p.repo, "add", "main.txt");
      git(p.repo, "commit", "-q", "-m", "main moved");
      git(p.repo, "push", "-q", "origin", "main");
      git(wt, "fetch", "-q", "origin");
      git(wt, "reset", "-q", "--hard", "origin/main");
      commitIn(wt, { "other.txt": "o\n" }, "own");
    });
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(held);
    const saved = readdirSync(t.paths.patches).filter((f) => f.includes("held-diverged"));
    expect(saved).toHaveLength(1);
    const text = readFileSync(join(t.paths.patches, saved[0]), "utf8");
    expect(text).toContain("other.txt");
    expect(text).not.toContain("main.txt");
  }, 60_000);

  describe("spec 268: a kept hold drops the branch on origin that its head cannot push to", () => {
    const DROP = (k: string) => `Closed by the scheduler: this PR is from a failed attempt at issue #7, which continues from its held work at ${k}, not from this branch. Its commits are saved as a patch.`;
    const routesFor = (state: { pair?: ReturnType<typeof repoPair> }, branch: string) => (sha: string): Route[] => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => ({ body: url.searchParams.get("head") === `o:${branch}` && url.searchParams.get("state") === "open" && git(state.pair!.origin, "branch", "--list", branch).trim() !== "" ? [{ number: 12 }] : [] }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(state.pair!.origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
      ...ghRoutes(sha),
    ];
    const originHas = (pair: ReturnType<typeof repoPair>, branch: string) => git(pair.origin, "branch", "--list", branch).trim() !== "";
    const originHead = (pair: ReturnType<typeof repoPair>, branch: string) => git(pair.origin, "rev-parse", `refs/heads/${branch}`).trim();
    const logsOf = (deps: DriverDeps) => {
      const logs: Record<string, unknown>[] = [];
      deps.log = (r) => { logs.push(r); };
      return logs;
    };
    /** Local `branch` holds K (the held head); main on origin then gains a commit. */
    const holdAt = (branch: string, store: { k: string }) => (p: ReturnType<typeof repoPair>, wt: string) => {
      git(wt, "checkout", "-q", "-B", branch, "origin/main");
      store.k = commitIn(wt, { "specs/010-thing/spec.md": "# spec\n" });
      writeFileSync(join(p.repo, "main.txt"), "main moved\n");
      git(p.repo, "add", "main.txt");
      git(p.repo, "commit", "-q", "-m", "main moved");
      git(p.repo, "push", "-q", "origin", "main");
      git(wt, "fetch", "-q", "origin");
    };
    const rebasedAndPushed = (wt: string, branch: string) => {
      git(wt, "rebase", "-q", "origin/main");
      git(wt, "push", "-q", "-u", "origin", branch);
    };
    const specState = (t: { claim: Claim }, over: Record<string, unknown>) => at(t.claim, { stage: "spec", track: "spec", specMode: "write", ...over } as never);
    const closed = (k: string) => ({ pr: 9, branch: "spec-7", head: k, patch: null, at: "2026-11-20T10:00:00.000Z" });

    it("drops a rebased branch a failed attempt pushed, keeping the closed-PR hold at its head (AC-1, AC-3, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ spec: [] }), routesFor(state, "spec-7"), (p, wt) => { state.pair = p; holdAt("spec-7", store)(p, wt); rebasedAndPushed(wt, "spec-7"); });
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: store.k, pr: 9 }], closedWork: [closed(store.k)] });
      await writeClaim(t.paths, c);
      const pushedHead = originHead(state.pair!, "spec-7");
      const r = await step(t.deps, c);
      // Spec 284 AC-1: the drop beside a kept hold is recorded in the claim and the ledger, and the stage is not told of it.
      const recorded = [{ branch: "spec-7", head: pushedHead, prs: [12], patch: expect.stringContaining("stale-branch") }];
      expect((await readClaim(t.paths, 7))!.state.droppedWork).toMatchObject(recorded);
      expect((await readLedger(t.paths, 7))!.droppedWork).toMatchObject(recorded);
      expect(inputOf(t.paths, "7-spec-").held_work).not.toContain("An earlier run left");
      expect(head(t.claim.worktree)).toBe(store.k);
      expect(branchIn(t.claim.worktree)).toBe("spec-7");
      expect(originHas(state.pair!, "spec-7")).toBe(false);
      expect(t.gh.calls).toContainEqual(expect.objectContaining({ method: "POST", url: "/repos/o/r/issues/12/comments", body: { body: DROP(store.k) } }));
      expect(t.gh.calls).toContainEqual(expect.objectContaining({ method: "PATCH", url: "/repos/o/r/pulls/12" }));
      const patches = readdirSync(t.paths.patches);
      expect(patches.filter((f) => f.includes("held-diverged"))).toHaveLength(1);
      expect(patches.filter((f) => f.includes("stale-branch"))).toHaveLength(1);
      expect(logs.map((l) => l.kind)).toEqual(expect.arrayContaining(["held-work-restored", "held-work-kept", "stale-branch-dropped"]));
      expect(logs).toContainEqual(expect.objectContaining({ kind: "stale-branch-dropped", branch: "spec-7", prs: [12], held: store.k }));
      expect(logs.find((l) => l.kind === "recovered-commits")).toBeUndefined();
      expect(r.claim.state.heldWork[0]).toMatchObject({ branch: "spec-7", head: store.k, pr: 9 });
      const text = inputOf(t.paths, "7-spec-").held_work!;
      expect(text).toContain(`Branch spec-7 is at ${store.k}`);
      expect(text).toContain("it is not on origin");
      expect(text).toContain("Open pull requests from it: (none)");
      expect(text).toContain("builds on an older `origin/main`");
      // The stage's ordinary push from K is accepted.
      git(t.claim.worktree, "push", "-q", "-u", "origin", "HEAD");
      expect(originHead(state.pair!, "spec-7")).toBe(store.k);
    }, 60_000);

    it("drops a branch on origin the kept head does not build on, with no held-diverged patch (AC-1, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ spec: [] }), routesFor(state, "spec-7"), (p, wt) => {
        state.pair = p;
        holdAt("spec-7", store)(p, wt);
        git(wt, "checkout", "-q", "-b", "other", "origin/main");
        commitIn(wt, { "other.txt": "o\n" });
        git(wt, "push", "-q", "origin", "other:spec-7");
        git(wt, "checkout", "-q", "spec-7");
        git(wt, "branch", "-q", "-D", "other");
      });
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: store.k, pr: 9 }], closedWork: [closed(store.k)] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(originHas(state.pair!, "spec-7")).toBe(false);
      expect(head(t.claim.worktree)).toBe(store.k);
      expect(readdirSync(t.paths.patches).filter((f) => f.includes("held-diverged"))).toEqual([]);
      expect(readdirSync(t.paths.patches).filter((f) => f.includes("stale-branch"))).toHaveLength(1);
      expect(logs).toContainEqual(expect.objectContaining({ kind: "stale-branch-dropped", held: store.k }));
    }, 60_000);

    it("leaves a branch on origin that the advanced held head builds on (AC-2, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ spec: [] }), routesFor(state, "spec-7"), (p, wt) => {
        state.pair = p;
        holdAt("spec-7", store)(p, wt);
        git(wt, "push", "-q", "-u", "origin", "spec-7");
        commitIn(wt, { "more.txt": "m\n" });
        git(wt, "push", "-q", "origin", "spec-7");
      });
      const before = () => originHead(state.pair!, "spec-7");
      const pushed = before();
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: store.k, pr: 9 }], closedWork: [closed(store.k)] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(logs.map((l) => l.kind)).toContain("held-work-advanced");
      expect(logs.find((l) => l.kind === "stale-branch-dropped")).toBeUndefined();
      expect(before()).toBe(pushed);
      expect(t.gh.calls.filter((x) => x.method !== "GET")).not.toContainEqual(expect.objectContaining({ url: "/repos/o/r/pulls/12" }));
    }, 60_000);

    it("leaves a branch on origin that is at the held head (AC-2, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ spec: [] }), routesFor(state, "spec-7"), (p, wt) => {
        state.pair = p;
        holdAt("spec-7", store)(p, wt);
        git(wt, "push", "-q", "-u", "origin", "spec-7");
      });
      const logs = logsOf(t.deps);
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: store.k, pr: 9 }], closedWork: [closed(store.k)] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(logs.find((l) => l.kind === "stale-branch-dropped")).toBeUndefined();
      expect(originHead(state.pair!, "spec-7")).toBe(store.k);
    }, 60_000);

    it("drops a rewritten issue branch under a hold without pr (AC-1, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ implement: [] }), routesFor(state, "issue-7"), (p, wt) => { state.pair = p; holdAt("issue-7", store)(p, wt); rebasedAndPushed(wt, "issue-7"); });
      const logs = logsOf(t.deps);
      const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: store.k }] });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(originHas(state.pair!, "issue-7")).toBe(false);
      expect(head(t.claim.worktree)).toBe(store.k);
      expect(logs).toContainEqual(expect.objectContaining({ kind: "stale-branch-dropped", branch: "issue-7", prs: [12], held: store.k }));
      expect(r.claim.state.heldWork[0]).toMatchObject({ branch: "issue-7", head: store.k });
    }, 60_000);

    it("fails the step when ls-remote fails, changing nothing and keeping the hold (AC-1, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      const store = { k: "" };
      const t = await setup(() => ({ spec: [] }), routesFor(state, "spec-7"), (p, wt) => { state.pair = p; holdAt("spec-7", store)(p, wt); rebasedAndPushed(wt, "spec-7"); });
      const remoteHead = originHead(state.pair!, "spec-7");
      t.deps.fetchOrigin = async () => {};
      git(t.claim.worktree, "remote", "set-url", "origin", join(state.pair!.root, "missing.git"));
      const c = specState(t, { heldWork: [{ branch: "spec-7", head: store.k, pr: 9 }], closedWork: [closed(store.k)] });
      await writeClaim(t.paths, c);
      await expect(step(t.deps, c)).rejects.toThrow();
      expect(originHead(state.pair!, "spec-7")).toBe(remoteHead);
      expect(t.gh.calls.filter((x) => x.method !== "GET")).toEqual([]);
      expect(head(t.claim.worktree)).toBe(store.k);
      expect((await readClaim(t.paths, 7))!.state.heldWork[0]).toMatchObject({ head: store.k, pr: 9 });
    }, 60_000);
  });

  it("saves a held-diverged patch of the local branch's own commits before putting it back at the held head (AC-5)", async () => {
    let held = "";
    const t = await setup(() => ({ implement: [] }), (sha) => ghRoutes(sha), (_p, wt) => {
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "reset", "-q", "--hard", "origin/main");
      commitIn(wt, { "other.txt": "o\n" });
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(held);
    const saved = readdirSync(t.paths.patches).filter((f) => f.includes("held-diverged"));
    expect(saved).toHaveLength(1);
    expect(readFileSync(join(t.paths.patches, saved[0]), "utf8")).toContain("other.txt");
    expect(logs).toContainEqual(expect.objectContaining({ kind: "held-work-restored", source: "local", head: held, patch: join(t.paths.patches, saved[0]) }));
  }, 60_000);

  it("saves the held-diverged patch with the bytes git wrote (spec 415 AC-5)", async () => {
    let held = "";
    let origin = "";
    let root = "";
    const t = await setup(() => ({ implement: [] }), (sha) => ghRoutes(sha), (p, wt) => {
      origin = p.origin;
      root = p.root;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "reset", "-q", "--hard", "origin/main");
      writeFileSync(join(wt, "probe.dat"), PROBE);
      git(wt, "add", "probe.dat");
      git(wt, "commit", "-q", "-m", "probe");
    });
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    const saved = readdirSync(t.paths.patches).filter((f) => f.includes("held-diverged"));
    expect(saved).toHaveLength(1);
    const clone = join(root, "diverged-clone");
    git(root, "clone", "-q", origin, clone);
    git(clone, "am", join(t.paths.patches, saved[0]));
    expect(readFileSync(join(clone, "probe.dat")).equals(PROBE)).toBe(true);
  }, 60_000);

  it("with a PR bound, keeps an unpushed held commit on the remote head and does not rebase it away (AC-2)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let remote = "";
    let held = "";
    const t = await setup(() => ({ fix: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      remote = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
      held = commitIn(wt, { "fix.txt": "f\n" });
    });
    // main moves on, so a rebase would rewrite the held commit.
    const scratch = join(t.pair.root, "scratch");
    git(t.pair.root, "clone", "-q", t.pair.origin, scratch);
    commitIn(scratch, { "main.txt": "m\n" });
    git(scratch, "push", "-q", "origin", "HEAD:main");
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: remote }, pendingFixInput: "x", heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(head(t.claim.worktree)).toBe(held);
    expect(logs.find((r) => r.kind === "worktree-synced")).toBeUndefined();
    expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "issue-7", head: held });
    expect(inputOf(t.paths, "7-fix-").held_work).toContain(held);
  }, 60_000);

  it("with a PR bound, a held head the remote diverged from is dropped as today, and the stage is not told it is there (AC-5)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    let remote = "";
    const t = await setup(() => ({ fix: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
      held = commitIn(wt, { "fix.txt": "f\n" });
    });
    const scratch = join(t.pair.root, "scratch");
    git(t.pair.root, "clone", "-q", "-b", "issue-7", t.pair.origin, scratch);
    remote = commitIn(scratch, { "elsewhere.txt": "e\n" });
    git(scratch, "push", "-q", "origin", "issue-7");
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: remote }, pendingFixInput: "x", heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(logs).toContainEqual(expect.objectContaining({ kind: "worktree-synced", dropped: held }));
    expect(logs).toContainEqual({ kind: "held-work-lost", issue: 7, branch: "issue-7", head: held });
    expect(inputOf(t.paths, "7-fix-").held_work).toBeUndefined();
  }, 60_000);

  it("says unknown, not 'not on origin' or '(none)', when the branch and PR lookups fail (AC-4)", async () => {
    let held = "";
    const failing = (sha: string): Route[] => [{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => url.searchParams.has("head") ? { status: 422, body: { message: "lookup failed" } } : { body: [] } }, ...ghRoutes(sha)];
    const t = await setup(() => ({ implement: [] }), failing, (_p, wt) => { held = commitIn(wt, { "work.txt": "w\n" }); });
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: held }] });
    await writeClaim(t.paths, c);
    t.deps.fetchOrigin = async () => {};
    // Spec 268: the preparation's own ls-remote (the kept hold's check) must succeed, so only the second ls-remote, the stage input's, fails.
    const shim = join(t.pair.root, "shim");
    mkdirSync(shim);
    const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
    writeFileSync(join(shim, "git"), `#!/bin/sh\nfor a in "$@"; do if [ "$a" = ls-remote ]; then n=$(cat ${shim}/n 2>/dev/null || echo 0); echo $((n+1)) > ${shim}/n; if [ "$n" -ge 1 ]; then echo "fatal: unreachable" >&2; exit 128; fi; fi; done\nexec ${realGit} "$@"\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${shim}:${path}`;
    try {
      await step(t.deps, c);
    } finally {
      process.env.PATH = path;
    }
    const text = inputOf(t.paths, "7-implement-").held_work!;
    expect(text).toContain(held);
    expect(text).toMatch(/on origin: unknown/);
    expect(text).toMatch(/pull requests from it: unknown/i);
    expect(text).not.toContain("not on origin");
    expect(text).not.toContain("(none)");
  }, 60_000);

  it("a recorded escalation checked again after the step threw saves one held patch and logs held-work once (AC-1, spec 015 AC-10)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    const t = await setup(() => ({
      implement: [(run: StageRun) => { commitIn(run.worktree, { "work.txt": "w\n" }); return { escalation: capability }; }],
    }), prRoutes(state), (p) => { state.pair = p; });
    const logs: Record<string, unknown>[] = [];
    let failures = 1;
    t.deps.log = (r) => {
      logs.push(r);
      if (r.kind === "transition" && failures-- > 0) throw new Error("getaddrinfo EAI_AGAIN api.github.com");
    };
    const c = at(t.claim, { stage: "implement", plan: plan as never });
    await writeClaim(t.paths, c);
    await expect(step(t.deps, c)).rejects.toThrow(/EAI_AGAIN/);
    const kept = (await readClaim(t.paths, 7))!;
    expect(kept.stageRun?.stage).toBe("implement");
    const r = await step(t.deps, kept);
    expect(logs).toContainEqual(expect.objectContaining({ kind: "stage-result-kept", stage: "implement" }));
    expect(r.claim.state).toMatchObject({ stage: "question-check", heldWork: [{ branch: "issue-7" }] });
    expect(readdirSync(t.paths.patches).filter((f) => f.includes("held"))).toHaveLength(1);
    expect(logs.filter((l) => l.kind === "held-work")).toHaveLength(1);
  }, 60_000);

  it("a network failure fetching the held branch fails the step and keeps the held work untouched (AC-5)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    const t = await setup(() => ({ implement: [] }), prRoutes(state), (p) => { state.pair = p; });
    const logs = logsOf(t.deps);
    const scratch = join(t.pair.root, "scratch");
    git(t.pair.root, "clone", "-q", t.pair.origin, scratch);
    git(scratch, "checkout", "-q", "-b", "issue-7");
    const remoteHead = commitIn(scratch, { "other.txt": "o\n" });
    git(scratch, "push", "-q", "origin", "issue-7");
    const lost = "1".repeat(40);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: lost }] });
    await writeClaim(t.paths, c);
    // The service's own fetch got through; the branch fetch then hits the outage.
    t.deps.fetchOrigin = async () => {};
    git(t.claim.worktree, "remote", "set-url", "origin", join(t.pair.root, "nonexistent.git"));
    try {
      await expect(step(t.deps, c)).rejects.toThrow();
    } finally {
      git(t.claim.worktree, "remote", "set-url", "origin", t.pair.origin);
    }
    expect(logs.find((r) => r.kind === "held-work-lost")).toBeUndefined();
    expect(logs.find((r) => r.kind === "stale-branch-dropped")).toBeUndefined();
    expect((await readClaim(t.paths, 7))?.state.heldWork).toEqual([{ branch: "issue-7", head: lost }]);
    expect(git(t.pair.origin, "rev-parse", "refs/heads/issue-7").trim()).toBe(remoteHead);
  }, 60_000);

  it("runs as without held work when the held head is already on main (AC-5)", async () => {
    const t = await setup(() => ({ implement: [] }));
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [{ branch: "issue-7", head: head(t.claim.worktree) }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(logs.find((r) => r.kind === "held-work-kept")).toBeUndefined();
  }, 60_000);

  it("keeps issue-7 locally and on origin while the spec track records an answer, and delete_branch puts the worktree back on it (AC-6)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    const t = await setup(() => ({ spec: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const logs = logsOf(t.deps);
    const heldWork = [{ branch: "issue-7", head: held }];
    const c = at(t.claim, { stage: "spec", track: "spec", specMode: "record", heldWork });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(t.adapter.heads).toEqual(["spec-7"]);
    expect(logs.find((r) => r.kind === "recovered-commits" || r.kind === "stale-branch-dropped")).toBeUndefined();
    expect(originHas(state.pair!, "issue-7")).toBe(true);
    expect(git(t.claim.worktree, "rev-parse", "issue-7").trim()).toBe(held);
    expect(head(t.claim.worktree)).toBe(git(state.pair!.repo, "rev-parse", "origin/main").trim());

    await applyActions(t.deps, at(t.claim, { track: "issue", heldWork }), [{ type: "delete_branch", branch: "spec-7" }]);
    expect(branchIn(t.claim.worktree)).toBe("issue-7");
    expect(head(t.claim.worktree)).toBe(held);
  }, 60_000);

  it("with holds on issue-7 and spec-7, the spec track keeps spec-7 and leaves issue-7 alone (spec 040 AC-5)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let issueHead = "";
    let specHead = "";
    const t = await setup(() => ({ spec: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      issueHead = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
      git(wt, "checkout", "-q", "-b", "spec-7", "origin/main");
      specHead = commitIn(wt, { "spec.txt": "s\n" });
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "spec", track: "spec", specMode: "record", heldWork: [{ branch: "issue-7", head: issueHead }, { branch: "spec-7", head: specHead }] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "spec-7", head: specHead });
    expect(logs.find((r) => r.kind === "recovered-commits" || r.kind === "stale-branch-dropped")).toBeUndefined();
    expect(inputOf(t.paths, "7-spec-").held_work).toContain("spec-7");
    expect(inputOf(t.paths, "7-spec-").held_work).toContain(specHead);
    expect(inputOf(t.paths, "7-spec-").held_work).not.toContain("issue-7");
    expect(t.adapter.heads).toEqual(["spec-7"]);
    expect(head(t.claim.worktree)).toBe(specHead);
    expect(originHas(state.pair!, "issue-7")).toBe(true);
    expect(git(t.claim.worktree, "rev-parse", "issue-7").trim()).toBe(issueHead);
    expect(readdirSync(t.paths.patches)).toEqual([]);
  }, 60_000);

  it("a spec-7 hold the preparation cannot keep is removed alone (spec 040 AC-5)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let issueHead = "";
    const t = await setup(() => ({ spec: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      issueHead = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const logs = logsOf(t.deps);
    const lost = "1".repeat(40);
    const c = at(t.claim, { stage: "spec", track: "spec", specMode: "record", heldWork: [{ branch: "issue-7", head: issueHead }, { branch: "spec-7", head: lost }] });
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(logs).toContainEqual({ kind: "held-work-lost", issue: 7, branch: "spec-7", head: lost });
    expect(r.claim.state.heldWork).toEqual([{ branch: "issue-7", head: issueHead }]);
    expect(logs.find((l) => l.kind === "recovered-commits" || l.kind === "stale-branch-dropped")).toBeUndefined();
    expect(originHas(state.pair!, "issue-7")).toBe(true);
  }, 60_000);

  it("delete_branch reads the issue-7 hold wherever it sits in the list, and resets without one (spec 040 AC-6)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    let held = "";
    const t = await setup(() => ({ spec: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      held = commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const logs = logsOf(t.deps);
    const main = git(state.pair!.repo, "rev-parse", "origin/main").trim();
    const issueHold = { branch: "issue-7", head: held };
    const cases: [string, { branch: string; head: string }[], string][] = [
      ["second", [{ branch: "spec-7", head: "2".repeat(40) }, issueHold], held],
      ["only", [issueHold], held],
      ["none", [{ branch: "spec-7", head: "2".repeat(40) }], main],
    ];
    for (const [name, heldWork, expected] of cases) {
      await applyActions(t.deps, at(t.claim, { track: "issue", heldWork }), [{ type: "delete_branch", branch: "spec-7" }]);
      expect(branchIn(t.claim.worktree), name).toBe("issue-7");
      expect(head(t.claim.worktree), name).toBe(expected);
      if (expected === held) expect(logs, name).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "issue-7", head: held });
      git(t.claim.worktree, "checkout", "-q", "-B", "issue-7", held);
    }
  }, 60_000);

  it("still drops the stale branch and resets when there is no held work (AC-8)", async () => {
    const state: { pair?: ReturnType<typeof repoPair> } = {};
    const t = await setup(() => ({ implement: [] }), prRoutes(state), (p, wt) => {
      state.pair = p;
      commitIn(wt, { "work.txt": "w\n" });
      git(wt, "push", "-q", "origin", "issue-7");
    });
    const logs = logsOf(t.deps);
    const c = at(t.claim, { stage: "implement", plan: plan as never, heldWork: [] });
    await writeClaim(t.paths, c);
    await step(t.deps, c);
    expect(logs.map((r) => r.kind)).toEqual(expect.arrayContaining(["recovered-commits", "stale-branch-dropped"]));
    expect(originHas(state.pair!, "issue-7")).toBe(false);
    expect(head(t.claim.worktree)).toBe(git(state.pair!.repo, "rev-parse", "origin/main").trim());
  }, 60_000);

  describe("an implement run stopped before it finished keeps its work (spec 053)", () => {
    it("saves a held patch, logs held-work with carried and puts the head on the event (AC-1)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      let pushed = "";
      const t = await setup(() => ({
        implement: [(run: StageRun) => { pushed = commitIn(run.worktree, { "work.txt": "w\n" }); git(run.worktree, "push", "-q", "origin", "issue-7"); return undefined; }],
      }), prRoutes(state), (p) => { state.pair = p; });
      const logs = logsOf(t.deps);
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "implement", attempt: 2, heldWork: [{ branch: "issue-7", head: pushed, carried: "exit 1" }] });
      const saved = readdirSync(t.paths.patches).filter((f) => f.includes("held"));
      expect(saved).toHaveLength(1);
      expect(readFileSync(join(t.paths.patches, saved[0]), "utf8")).toContain("work.txt");
      expect(logs).toContainEqual({ kind: "held-work", issue: 7, stage: "implement", branch: "issue-7", head: pushed, pushed: true, prs: [9], patch: join(t.paths.patches, saved[0]), carried: "exit 1" });
    }, 60_000);

    it("a stopped run that committed nothing carries nothing and logs nothing (AC-1)", async () => {
      const t = await setup(() => ({ implement: [undefined] }));
      const logs = logsOf(t.deps);
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "implement", attempt: 2, heldWork: [] });
      expect(logs.find((l) => l.kind === "held-work")).toBeUndefined();
      expect(readdirSync(t.paths.patches).filter((f) => f.includes("held"))).toEqual([]);
    }, 60_000);

    it("a run that finished with an invalid result is a wrong attempt: nothing is carried (AC-1)", async () => {
      const t = await setup(() => ({ implement: [(run: StageRun) => { commitIn(run.worktree, { "work.txt": "w\n" }); return {}; }] }));
      const logs = logsOf(t.deps);
      const c = at(t.claim, { stage: "implement", plan: plan as never });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      expect(r.claim.state).toMatchObject({ stage: "implement", attempt: 2, heldWork: [] });
      expect(logs.find((l) => l.kind === "held-work")).toBeUndefined();
    }, 60_000);

    it("the retry continues from the carried head, leaves the branch and its PR, and is told (AC-2, AC-4)", async () => {
      const state: { pair?: ReturnType<typeof repoPair> } = {};
      let held = "";
      const t = await setup(() => ({ implement: [] }), prRoutes(state), (p, wt) => {
        state.pair = p;
        held = commitIn(wt, { "work.txt": "w\n" });
        git(wt, "push", "-q", "origin", "issue-7");
      });
      const logs = logsOf(t.deps);
      const c = at(t.claim, { stage: "implement", attempt: 2, implementFailures: 1, plan: plan as never, heldWork: [{ branch: "issue-7", head: held, carried: "max budget reached" }] });
      await writeClaim(t.paths, c);
      await step(t.deps, c);
      expect(t.adapter.heads).toEqual(["issue-7"]);
      expect(head(t.claim.worktree)).toBe(held);
      expect(originHas(state.pair!, "issue-7")).toBe(true);
      expect(writes(t.gh).filter((w) => w.startsWith("PATCH") || w.startsWith("DELETE"))).toEqual([]);
      expect(logs.find((r) => r.kind === "recovered-commits" || r.kind === "stale-branch-dropped")).toBeUndefined();
      expect(logs).toContainEqual({ kind: "held-work-kept", issue: 7, branch: "issue-7", head: held });
      const text = inputOf(t.paths, "7-implement-").held_work!;
      expect(text).toContain(held);
      expect(text).toContain("on origin");
      expect(text).toContain("#9");
      expect(text).toContain("max budget reached");
      expect(text).toMatch(/earlier attempt/);
      expect(text).toMatch(/stopped before it finished/);
      expect(text).not.toMatch(/before your question/);
    }, 60_000);
  });
});
describe("driver: a rebase respects merged main (spec 024)", () => {
  const fixInputs = (paths: ReturnType<typeof statePaths>) => readdirSync(paths.runs).filter((d) => d.startsWith("7-fix-")).sort()
    .map((d) => JSON.parse(readFileSync(join(paths.runs, d, "input.json"), "utf8")).fix_input as string);

  it("a branch that merged main runs its review on the same head, with no conflict raised (AC-1; PR #77)", async () => {
    const { deps, claim, adapter, sha } = await setup(() => ({ review: [approve] }), undefined, (pair, wt) => { conflicting(pair, wt); mergeMainResolved(wt); });
    const atReview: Claim = { ...claim, state: { ...claim.state, stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } } };
    const r = await step(deps, atReview);
    expect(adapter.ran).toEqual(["review:claude-opus-5-6"]);
    expect(r.claim.state).toMatchObject({ stage: "merge", fixes: 0, conflictPending: false, history: [] });
    expect(head(claim.worktree)).toBe(sha);
  }, 60_000);

  it("a fix that returns the unchanged head spends a conflict round, and the conflict fix runs again told the real state, with no escalation (AC-3, AC-5; PR #77; amended 2026-11-22)", async () => {
    const unchanged = (sha: string) => ({ head_sha: sha, addressed: [0, 1] });
    const { deps, claim, adapter, paths, sha } = await setup((sha) => ({ fix: [unchanged(sha), unchanged(sha)] }), undefined, conflicting);
    const atReview: Claim = { ...claim, state: { ...claim.state, stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } } };
    let r = await step(deps, atReview);
    expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: true });
    expect(r.claim.state.history.at(-1)).toMatch(/origin\/main conflicted before review[\s\S]*CONFLICT/);
    r = await step(deps, r.claim);
    expect(r.claim.state).toMatchObject({ stage: "fix", fixes: 0, conflictRounds: 1, conflictPending: true, rescues: 0, rescueRun: false });
    r = await step(deps, r.claim);
    expect(adapter.ran).toHaveLength(2);
    expect(fixInputs(paths)[1]).toMatch(/unchanged/);
    expect(fixInputs(paths)[1]).toContain(sha);
    expect(r.claim.state).toMatchObject({ stage: "fix", fixes: 0, conflictRounds: 2, conflictPending: true, rescues: 0, replans: 0, pr: { number: 9 } });
  }, 60_000);

  it("a branch holding a merge with a real conflict is told to merge, not rebase, and its merge survives (AC-2, AC-3)", async () => {
    let wtPath = "";
    const resolve = (run: StageRun) => { mergeMainResolved(run.worktree); return { head_sha: head(run.worktree), addressed: [] }; };
    const { deps, claim, adapter, paths, sha } = await setup(() => ({ fix: [resolve], review: [approve] }), (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wtPath) } } }), (pair, wt) => {
      wtPath = wt;
      conflicting(pair, wt);
      mergeMainResolved(wt);
      writeFileSync(join(pair.repo, "a.txt"), "main again\n");
      git(pair.repo, "commit", "-q", "-am", "main again");
      git(pair.repo, "push", "-q", "origin", "main");
    });
    const atReview: Claim = { ...claim, state: { ...claim.state, stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } } };
    let r = await step(deps, atReview);
    expect(r.claim.state).toMatchObject({ stage: "fix", conflictPending: true });
    expect(head(claim.worktree)).toBe(sha);
    r = await step(deps, r.claim);
    const [input] = fixInputs(paths);
    expect(input).toMatch(/^Bring this branch up to date with origin\/main/);
    expect(input).not.toMatch(/rebase this branch|rebase onto/i);
    expect(input).toContain("merge origin/main into this branch, resolve the conflicts in the merge commit, and push with `git push origin HEAD`, without force.");
    expect(input).toContain("Do not rebase, whether or not the branch already holds a merge of main");
    expect(r.claim.state).toMatchObject({ stage: "verify", fixes: 0, conflictRounds: 1, conflictPending: false });
    expect((await steps(deps, r.claim, 2)).state.stage).toBe("merge");
    expect(adapter.ran).toEqual(["fix:claude-sonnet-5-6", "review:claude-opus-5-6"]);
    expect(git(claim.worktree, "rev-list", "--merges", "--count", "origin/main..HEAD").trim()).toBe("2");
  }, 60_000);

  it("a conflict pending on a head that already holds main runs no agent and goes to verify (AC-4)", async () => {
    const { deps, claim, adapter, sha } = await setup(() => ({}), undefined, (pair, wt) => { conflicting(pair, wt); mergeMainResolved(wt); });
    const atFix: Claim = { ...claim, state: { ...claim.state, stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, conflictPending: true, pendingFixInput: "Rebase onto main conflicted:\nCONFLICT a.txt" } };
    const r = await step(deps, atFix);
    expect(adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "verify", conflictPending: false, fixes: 0, conflictRounds: 1 });
    expect(head(claim.worktree)).toBe(sha);
  }, 60_000);

  it("a conflict pending that no longer conflicts leaves no unpushed rebase behind (AC-4)", async () => {
    const { deps, claim, adapter, sha } = await setup(() => ({}), undefined, prBehindMain);
    const atFix: Claim = { ...claim, state: { ...claim.state, stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, conflictPending: true, pendingFixInput: "stale" } };
    const r = await step(deps, atFix);
    expect(adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "verify", conflictPending: false });
    expect(head(claim.worktree)).toBe(sha);
  }, 60_000);

  it("a conflict still real is left to the fix agent, with the worktree where the sync put it (AC-4, C1)", async () => {
    const { deps, claim, adapter, sha } = await setup((sha) => ({ fix: [{ head_sha: sha, addressed: [] }] }), undefined, conflicting);
    const atFix: Claim = { ...claim, state: { ...claim.state, stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, conflictPending: true, pendingFixInput: "Rebase onto main conflicted:\nCONFLICT a.txt" } };
    await step(deps, atFix);
    expect(adapter.ran).toEqual(["fix:claude-sonnet-5-6"]);
    expect(git(claim.worktree, "status", "--porcelain").trim()).toBe("");
    expect(head(claim.worktree)).toBe(sha);
  }, 60_000);
});

describe("driver: a PR a mismatched spec or design result names on another branch (spec 171)", () => {
  const uiSpec = readFileSync(join(import.meta.dirname, "fixtures", "specs", "good-webui.md"), "utf8");
  const screen = (name: string) => ({ name, stories: [`${name}--default`], renders: ["a.png", "a.mobile.png", "a.tablet.png"] });
  const cases = [
    { stage: "spec", own: "spec-7", other: "issue-7", files: undefined, state: { stage: "spec", track: "spec", specMode: "write" }, result: { verdict: "revised" } },
    { stage: "design", own: "design-7", other: "fix-7", files: withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": uiSpec }, "specs/010-thing/spec.md"), state: { stage: "design", track: "design", designProblem: "incomplete" }, result: { verdict: "designed", screens: [screen("editor-empty"), screen("editor-populated")] } },
  ] as const;

  async function run(k: (typeof cases)[number], named: Record<string, unknown>) {
    let pair!: ReturnType<typeof repoPair>;
    const env = await setup(
      () => ({ [k.stage]: [(r: StageRun) => ({ ...k.result, spec_path: "specs/010-thing/spec.md", head_sha: head(r.worktree), ...named })] }),
      (sha) => deletingRoutes(() => pair, sha, { prs: { 20: { headRef: k.other, head: sha } } }),
      (p) => { pair = p; strayBranch(p, k.other, 20); },
      k.files,
    );
    const logs: Record<string, unknown>[] = [];
    env.deps.log = (r) => { logs.push(r); };
    const c = at(env.claim, k.state);
    await writeClaim(env.paths, c);
    return { ...env, pair, logs, r: await step(env.deps, c) };
  }

  it.each(cases)("closes the stray PR a $stage result names (AC-1)", async (k) => {
    const { r, gh, pair, logs, paths } = await run(k, { pr_number: 20 });
    expect(r.claim.state.history).toContain(`${k.stage} attempt 1 failed: result: pr mismatch`);
    const saved = readdirSync(paths.patches).filter((f) => f.includes("stray-pr"));
    expect(saved).toHaveLength(1);
    expect(writes(gh)).toEqual(["POST /repos/o/r/issues/20/comments", "PATCH /repos/o/r/pulls/20", `DELETE /repos/o/r/git/refs/heads/${k.other}`]);
    expect(gh.calls.find((x) => x.url === "/repos/o/r/issues/20/comments")?.body).toEqual({ body: strayComment(k.other, k.own) });
    expect(git(pair.origin, "branch", "--list", k.other).trim()).toBe("");
    expect(logs).toContainEqual({ kind: "stray-pr-closed", issue: 7, pr: 20, branch: k.other, patch: join(paths.patches, saved[0]) });
  }, 60_000);

  // The result schemas require `pr_number`, so a result without one fails before it is bound.
  it.each(cases)("reads and writes no PR for a $stage result that names none (AC-5)", async (k) => {
    const { r, gh, logs } = await run(k, {});
    expect(r.claim.state.history).toContain(`${k.stage} attempt 1 failed: result: invalid`);
    expect(gh.calls.filter((x) => x.url.startsWith("/repos/o/r/pulls/"))).toEqual([]);
    expect(writes(gh)).toEqual([]);
    expect(logs.filter((l) => String(l.kind).startsWith("stray-pr"))).toEqual([]);
  }, 60_000);
});

describe("driver: pipeline priority holds (spec 370 AC-2, AC-5, AC-6)", () => {
  const stopper = (issue: number) => ({ issue, started_at: "2026-10-01T00:00:00Z", state: { stage: "implement" } }) as never;
  async function held(labelled: number[], claims: number[]) {
    const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
    const p = new PipelinePriority();
    p.observe({ ok: true, labelled: new Set(labelled) }, claims.map(stopper));
    return p;
  }

  it("holds a stage behind an unserved stopper: no run, no directory, no usage, no flight, no attempt spent, stage unchanged", async () => {
    const t = await setup(() => ({ plan: [plan] }));
    t.deps.priority = await held([3], [3]);
    t.claim.state = { ...t.claim.state, stage: "plan" };
    const before = t.claim.last_activity_at;
    const r = await step(t.deps, t.claim);
    expect(r.status).toBe("waiting");
    expect(t.adapter.ran).toEqual([]);
    expect(readdirSync(t.paths.runs)).toEqual([]);
    expect(readdirSync(t.paths.usage)).toEqual([]);
    expect(r.claim.state.stage).toBe("plan");
    expect(r.claim.state.attempt).toBe(t.claim.state.attempt);
    expect(r.claim.last_activity_at).toBe(before);
    expect(r.claim.priority_hold).toMatchObject({ reason: "launch-order" });
    expect(existsSync(t.paths.quota) ? Object.keys(JSON.parse(readFileSync(t.paths.quota, "utf8")).in_flight ?? {}) : []).toEqual([]);
    const saved = await readClaim(t.paths, 7);
    expect(saved?.priority_hold?.held_since).not.toBeNull();
  });

  it("runs the same stage when the stopper is the claim itself or no stopper exists (ordinary control), and clears the hold on activity", async () => {
    const t = await setup(() => ({ plan: [plan] }));
    t.claim.state = { ...t.claim.state, stage: "plan" };
    t.deps.priority = await held([7], [7]);
    const r = await step(t.deps, t.claim);
    expect(t.adapter.ran).toHaveLength(1);
    expect(r.claim.priority_hold).toBeUndefined();
    const u = await setup(() => ({ plan: [plan] }));
    u.claim.state = { ...u.claim.state, stage: "plan" };
    await step(u.deps, u.claim);
    expect(u.adapter.ran).toHaveLength(1);
  });

  it("starts the held stage once the stopper is served, with its attempt and transition budget unchanged", async () => {
    const t = await setup(() => ({ plan: [plan] }));
    const p = await held([3], [3]);
    t.deps.priority = p;
    t.claim.state = { ...t.claim.state, stage: "plan" };
    const r1 = await step(t.deps, t.claim);
    expect(r1.status).toBe("waiting");
    p.beginLaunch(3).started();
    const r2 = await step(t.deps, r1.claim);
    expect(t.adapter.ran).toHaveLength(1);
    expect(r2.claim.priority_hold).toBeUndefined();
    expect(r2.claim.state.stage).toBe("implement");
  });

  it("is a stale continuation: a pending invocation whose attempt no longer matches is cleared", async () => {
    const t = await setup(() => ({ plan: [plan] }));
    t.claim.state = { ...t.claim.state, stage: "plan" };
    t.claim.pending_invocation = { stage: "plan", attempt: 9, head: "", run_id: "r", model: "m", harness: "fake", kind: "fallback", reason: "x" };
    const r = await step(t.deps, t.claim);
    expect(t.adapter.ran).toHaveLength(1);
    expect(r.claim.pending_invocation).toBeUndefined();
  });
});

describe("driver: a held in-stage fallback starts once (spec 370 AC-6)", () => {
  const SESSION = "You've hit your session limit · resets 8:10am (Europe/Berlin)";
  it("keeps the owed fallback in the claim and starts it, not the primary, after the hold ends", async () => {
    const t = await setup(() => ({}));
    const fallback = t.deps.stages.plan.fallback!;
    const ran: string[] = [];
    const answers: Record<string, unknown[]> = { "claude-fable-5-2": [SESSION], [fallback]: [plan] };
    let last: unknown;
    t.deps.adapterFor = () => ({
      harness: "fake", quotaHarness: "claude",
      buildCommand: (run) => {
        ran.push(run.model);
        last = answers[run.model]?.shift();
        const argv = [process.execPath, script, events, run.resultPath, typeof last === "string" ? "2" : "0", "0"];
        if (typeof last !== "string" && last !== undefined) argv.push(JSON.stringify(last));
        return { argv, env: {} };
      },
      judge: (_e, exit) => exit === 2 ? { outcome: "failed", reason: String(last), apiErrorStatus: 429, finalText: null } : { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" },
      usage: () => ({ cost_usd: 0.5, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    });
    t.deps.now = () => new Date("2026-10-29T02:58:53Z");
    t.claim.state = { ...t.claim.state, stage: "plan" };
    let calls = 0;
    // The first launch decision passes; the next invocation of the stage (the fallback) is held.
    let holding = true;
    t.deps.priority = {
      mustHold: () => (++calls >= 4 && holding ? "launch-order" : null), beginLaunch: () => ({ started() {}, notStarted() {} }), childExited() {}, stoppersFor: () => [],
      markReady() {}, markNotReady() {}, settleNotStarted() {},
    };
    const r1 = await step(t.deps, t.claim);
    expect(r1.status).toBe("waiting");
    expect(ran).toEqual(["claude-fable-5-2"]);
    expect(r1.claim.state.stage).toBe("plan");
    expect(r1.claim.pending_invocation).toMatchObject({ kind: "fallback", model: fallback, stage: "plan" });
    expect(r1.claim.priority_hold).toBeDefined();
    // Across a restart: the claim on disk carries the continuation.
    const disk = (await readClaim(t.paths, 7))!;
    expect(disk.pending_invocation?.kind).toBe("fallback");
    holding = false;
    const r2 = await step(t.deps, disk);
    expect(ran).toEqual(["claude-fable-5-2", fallback]);
    expect(r2.claim.state.stage).toBe("implement");
    expect(r2.claim.pending_invocation).toBeUndefined();
    expect(r2.claim.priority_hold).toBeUndefined();
  }, 60_000);

  // Spec 370 AC-8 I-2 with the production coordinator: while the primary runs, the stopper's drive reaches its next launch.
  it("I-2 with the real coordinator: the fallback is held at its invocation gate, releases its resources, and starts once when the stopper's launch is served", async () => {
    const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
    const t = await setup(() => ({}));
    const fallback = t.deps.stages.plan.fallback!;
    const ran: string[] = [];
    const answers: Record<string, unknown[]> = { "claude-fable-5-2": [SESSION], [fallback]: [plan] };
    let last: unknown;
    const p = new PipelinePriority();
    p.observe({ ok: true, labelled: new Set([884]) }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage: "review" } } as never]);
    p.beginLaunch(884).started();
    t.deps.adapterFor = () => ({
      harness: "fake", quotaHarness: "claude",
      buildCommand: (run) => {
        ran.push(run.model);
        if (ran.length === 1) p.childExited(884); // the stopper's review child ended and its next launch is being prepared
        last = answers[run.model]?.shift();
        const argv = [process.execPath, script, events, run.resultPath, typeof last === "string" ? "2" : "0", "0"];
        if (typeof last !== "string" && last !== undefined) argv.push(JSON.stringify(last));
        return { argv, env: {} };
      },
      judge: (_e, exit) => exit === 2 ? { outcome: "failed", reason: String(last), apiErrorStatus: 429, finalText: null } : { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" },
      usage: () => ({ cost_usd: 0.5, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    });
    t.deps.now = () => new Date("2026-10-29T02:58:53Z");
    t.deps.priority = p as never;
    t.claim.state = { ...t.claim.state, stage: "plan" };
    const r1 = await step(t.deps, t.claim);
    expect(r1.status).toBe("waiting");
    expect(ran).toEqual(["claude-fable-5-2"]);
    expect(r1.claim.pending_invocation).toMatchObject({ kind: "fallback", model: fallback });
    expect(readdirSync(t.paths.runs).filter((d) => d.startsWith("7-plan-"))).toHaveLength(1);
    expect(JSON.parse(readFileSync(t.paths.quota, "utf8")).in_flight ?? {}).toEqual({});
    p.beginLaunch(884).started();
    const r2 = await step(t.deps, (await readClaim(t.paths, 7))!);
    expect(ran).toEqual(["claude-fable-5-2", fallback]);
    expect(r2.claim.state.stage).toBe("implement");
    expect(r2.claim.pending_invocation).toBeUndefined();
  }, 60_000);
});
