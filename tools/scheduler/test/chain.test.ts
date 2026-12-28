import { describe, expect, it } from "vitest";
import {
  addDroppedWork, branchOf, checkFailureEntry, FAILURE_MARKER, HISTORY_ENTRY_MAX, HISTORY_MAX_ENTRIES, initialChainState, ledgerOf, MAX_CHAIN_ERRORS, MAX_DECIDE_RETURNS, MAX_REPLANS, MAX_RESCUES,
  MAX_BLOCKS, MAX_WAITS, blockOnIssues, MAX_SPEC_ANSWERS, MAX_SPEC_RESCUES, MAX_TIMEOUT_RETRIES, MAX_SPEC_REVISIONS, normalizeChainState, prFixBound, transition, VERIFY_PENDING_MAX_H, MAX_UNMOVED_REFUSALS, PENDING_WAIT_S, isDraftRefusal, type LedgerCounts,
} from "../src/chain/machine.ts";
import type { Action, ChainEvent, ChainStage, ChainState } from "../src/chain/types.ts";
import { MAX_BOARD_WAITS, MAX_CONFLICT_ROUNDS, MAX_FIXES, REPLAN_FIXES, RESCUE_FIXES, SPEC_REVISION_FIXES } from "../src/gates/index.ts";
import { realShapeLog } from "./fixtures/real-shape-log.ts";
import { cleanJobLog } from "../src/github/job-log.ts";
import { validate } from "../src/schema/validate.ts";
import { formatQuestion, questionBody, questionMarker } from "../src/chain/question.ts";
import type { AgentStageName, DesignResult, ImplementResult, NonWaitingPlanResult as PlanResult, Question, ReviewResult, SpecResult } from "../src/types.ts";

const plan: PlanResult = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.ts"] }] };
const impl: ImplementResult = { pr_number: 3, head_sha: "b".repeat(40), tasks_done: ["T1"] };
const approve: ReviewResult = { verdict: "approve", findings_on_pr: [], declined_to_judge: [] };
const changes: ReviewResult = { verdict: "changes_requested", findings_on_pr: [{ criterion: "AC-1", file: "a.ts", line: 1, scenario: "s" }], declined_to_judge: [] };
const pr3 = { number: 3, head_sha: "b".repeat(40) };
const AT = "2026-10-27T00:00:00Z";
const fixOk = (sha: string) => ({ type: "stage_ok" as const, stage: "fix" as const, result: { head_sha: sha, addressed: [0] }, scope: { ok: true as const } });
const q: Question = { kind: "technical", question: "Which cache?", options: [{ label: "lru", cost: "memory" }, { label: "none", cost: "latency" }], recommendation: "lru" };
const qProduct: Question = { ...q, kind: "product", question: "Ship widget X?" };
const qCapability: Question = { ...q, kind: "capability", question: "No GPU on this runner" };
const qOther: Question = { ...q, kind: "other", question: "The suite cannot run here" };
const revised: SpecResult = { verdict: "revised", spec_path: "specs/010-x/spec.md", pr_number: 8, head_sha: "f".repeat(40) };
const pr8 = { number: 8, head_sha: "f".repeat(40) };
const pr9 = { number: 9, head_sha: "d".repeat(40) };
const plusH = (h: number) => new Date(Date.parse(AT) + h * 3_600_000).toISOString();

function at(stage: ChainState["stage"], over: Partial<ChainState> = {}): ChainState {
  return { ...initialChainState(1), stage, ...over };
}
const types = (actions: Action[]) => actions.map((a) => a.type);

/** Spec 334 AC-1's guidance, written out here so the test does not follow the code. */
// Spec 523 AC-6: the push is named `git push origin HEAD`, without force.
const CONFLICT_GUIDANCE_334 = "The scheduler's attempt to bring origin/main in stopped on this conflict and pushed nothing. Resolving it means pushing a new head that contains origin/main: merge origin/main into this branch, resolve the conflicts in the merge commit, and push with `git push origin HEAD`, without force. Do not rebase, whether or not the branch already holds a merge of main: a rebased head does not build on the pull request's head, so a plain push of it is rejected, and a force-push is forbidden. Returning the head you started from does not end the conflict: the conflict fix runs again.";

describe('asking session conversation',()=>{
 it('resumes plan before recording a product answer and records only after settled',()=>{
  const s=at('paused',{question:qProduct,askingStage:'plan',resumeSession:{harness:'claude',model:'m',session_id:'session',worktree:'/tmp/w'}});
  const reply=transition(s,{type:'answered',answer:'why not the second one?',questionId:42});
  expect(reply.state.stage).toBe('plan');expect(reply.actions).toEqual([{type:'run_stage',stage:'plan',attempt:1,conversation:true}]);
  const settled=transition(reply.state,{type:'stage_ok',stage:'plan',result:{conversation:'settled',decision:'Use second for simplicity'} as never});
  expect(settled.state.stage).toBe('spec');expect(settled.state.specMode).toBe('record');expect(settled.state.decision).toBe('Use second for simplicity');expect(settled.state.answer).toContain('why not the second one?');
 });
 it('retries an invalid turn once without counting any bound',()=>{
  const s=transition(at('paused',{question:qProduct,askingStage:'review',resumeSession:{harness:'pi',model:'m',session_id:'s',worktree:'/w'}}),{type:'answered',answer:'second',questionId:4}).state;
  const retry=transition(s,{type:'stage_failed',stage:'review',reason:'invalid'});expect(retry.state.conversation?.retried).toBe(true);expect(retry.state.history).toEqual(s.history);
  const end=transition(retry.state,{type:'stage_failed',stage:'review',reason:'invalid'});expect(end.state.stage).toBe('spec');expect(end.state.decision).toBeNull();
 });
 it('carries held work through a conversation turn, its failed retry and the settled route (spec 011 AC-3, AC-7)',()=>{
  const held=[{branch:'issue-1',head:'a'.repeat(40)}];
  const session={harness:'claude' as const,model:'m',session_id:'s',worktree:'/w'};
  const s=at('paused',{question:q,askingStage:'implement',heldWork:held,resumeSession:session});
  const turn=transition(s,{type:'answered',answer:'why not the second?',questionId:9});
  expect(turn.state).toMatchObject({stage:'implement',heldWork:held});expect(turn.state.conversation?.next.heldWork).toEqual(held);
  const failed=transition(turn.state,{type:'stage_failed',stage:'implement',reason:'invalid'});
  expect(failed.state).toMatchObject({heldWork:held});expect(failed.state.conversation?.retried).toBe(true);
  const settled=transition(failed.state,{type:'stage_ok',stage:'implement',result:{conversation:'settled',decision:'second'} as never});
  expect(settled.state).toMatchObject({stage:'spec',specMode:'record',heldWork:held});
 });
 describe('a postponed turn waits and spends nothing (spec 313 AC-2, AC-3)',()=>{
  const session={harness:'claude' as const,model:'m',session_id:'s',worktree:'/w'};
  const until='2026-10-29T07:10:00.000Z';
  const turnAt=(retried:boolean)=>{
   const paused=at('paused',{question:q,askingStage:'review',pr:pr3,attempt:2,rescues:1,fixes:1,history:['earlier'],resumeSession:session});
   const turn=transition(paused,{type:'answered',answer:'why not the second?',questionId:9}).state;
   return retried?transition(turn,{type:'stage_failed',stage:'review',reason:'invalid'}).state:turn;
  };
  const limited={type:'stage_failed' as const,stage:'review' as const,reason:'429',postpone:true,until,quota:true as const};
  const unread={type:'stage_failed' as const,stage:'review' as const,reason:'pr description: boom',postpone:true};
  /** Two postponements in a row, each followed by its `start`; returns the turn that runs next. */
  const postponedTwice=(before:ChainState)=>{
   let s=before;
   for(const event of [limited,unread]){
    const w=transition(s,event);
    expect(w.actions).toEqual([expect.objectContaining(event===limited?{type:'wait',until}:{type:'wait'})]);
    if(event===unread)expect(w.actions[0]).not.toHaveProperty('until');
    expect(w.state).toEqual({...s,stage:'waiting',resumeStage:'review',postponedUntil:null});
    const back=transition(w.state,{type:'start'});
    expect(back.actions).toEqual([{type:'run_stage',stage:'review',attempt:before.attempt,conversation:true}]);
    expect(back.state).toMatchObject({stage:'review',conversation:before.conversation,resumeSession:session,attempt:before.attempt,track:before.track,pr:before.pr,history:before.history});
    s=back.state;
   }
   return s;
  };
  for(const retried of [false,true]){
   it(`keeps the conversation through two postponements (retried ${retried})`,()=>{
    const before=turnAt(retried);
    expect(before.conversation?.retried).toBe(retried);
    expect(before.attempt).toBe(2);
    const s=postponedTwice(before);
    const settled=transition(s,{type:'stage_ok',stage:'review',security:false,result:{conversation:'settled',decision:'second'} as never});
    expect(settled.state).toMatchObject({stage:before.conversation!.next.stage,decision:'second',conversation:null,resumeSession:null});
    expect(settled.actions).toEqual([{type:'thread_reply',text:'Settled: second; recording it next'},...before.conversation!.actions]);
    const followUp=transition(s,{type:'stage_ok',stage:'review',security:false,result:{conversation:'follow_up',escalation:{...q,follow_up:true,reply_quote:'why not the second?'}} as never});
    expect(followUp.state).toMatchObject({stage:'paused',conversation:null});
    const failed=transition(s,{type:'stage_failed',stage:'review',reason:'invalid'});
    if(retried){
     expect(failed.state).toMatchObject({decision:null,conversation:null});
     expect(failed.actions[0]).toEqual({type:'thread_reply',text:'Settled: continuing with your answer'});
    }else{
     expect(failed.state.conversation?.retried).toBe(true);
     expect(failed.actions.map(a=>a.type)).toEqual(['thread_reply','run_stage']);
     expect(failed.state.attempt).toBe(2);
     expect(failed.actions[1]).toEqual({type:'run_stage',stage:'review',attempt:2,conversation:true});
    }
   });
  }
  it('runs a postponed fix turn again as the first try, with a rescue in effect on the branch (AC-3)',()=>{
   const paused=at('paused',{question:qProduct,askingStage:'fix',pr:pr3,rescues:1,rescueOn:'issue-1',resumeSession:session});
   const first=transition(paused,{type:'answered',answer:'why not the second?',questionId:9});
   expect(first.state).toMatchObject({stage:'fix',rescueRun:false,rescueOn:'issue-1'});
   const waiting=transition(first.state,{type:'stage_failed',stage:'fix',reason:'429',postpone:true,until,quota:true});
   const back=transition(waiting.state,{type:'start'});
   expect(back.actions).toEqual(first.actions);
   expect(back.state).toEqual({...first.state,postponedUntil:null});
   const followUp=transition(back.state,{type:'stage_ok',stage:'fix',result:{conversation:'follow_up',escalation:{...qProduct,follow_up:true,reply_quote:'why not the second?'}} as never});
   expect(followUp.state).toMatchObject({stage:'paused',rescueRun:false,rescueOn:'issue-1'});
  });
 });
 it('carries held work into a session resume; the resumed stage failing clears it (spec 011 AC-3, AC-7)',()=>{
  const held=[{branch:'issue-1',head:'a'.repeat(40)}];
  const s=at('paused',{question:qCapability,askingStage:'implement',heldWork:held,plan,resumeSession:{harness:'claude',model:'m',session_id:'s',worktree:'/w'}});
  const r=transition(s,{type:'answered',answer:'done, the token is set',questionId:9});
  expect(r.state).toMatchObject({stage:'implement',heldWork:held});expect(r.state.conversation??null).toBeNull();expect(r.state.resumeSession).not.toBeNull();
  expect(transition(r.state,{type:'stage_failed',stage:'implement',reason:'boom'}).state.heldWork).toEqual([]);
 });
});

describe("chain: happy path", () => {
  it("claimed -> plan -> implement -> verify -> review -> merge -> done", () => {
    let s = initialChainState(1);
    let r = transition(s, { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    r = transition(r.state, { type: "stage_ok", stage: "plan", result: plan });
    expect(r.state.stage).toBe("implement");
    expect(r.state.plan).toEqual(plan);
    r = transition(r.state, { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } });
    expect(r.state.stage).toBe("verify");
    expect(r.state.pr).toEqual(pr3);
    expect(r.actions).toEqual([{ type: "verify" }]);
    r = transition(r.state, { type: "checks", status: "green", sensitive: false, at: AT });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    r = transition(r.state, { type: "stage_ok", stage: "review", result: approve, security: false });
    expect(r.actions).toEqual([{ type: "merge" }]);
    r = transition(r.state, { type: "merge_result", status: "merged" });
    expect(r.state.stage).toBe("done");
    // Spec 341 AC-1: the issue is checked first, so it is never open and without in-progress while the chain ends.
    expect(r.actions).toEqual([{ type: "ensure_closed" }, { type: "label", add: [], remove: ["in-progress"] }, { type: "done" }]);
    expect(r.state.pr).toEqual(pr3);
    expect(r.state.history).toEqual([]);
  });
});

describe("chain: plan outcomes", () => {
  it("spec_gap goes to the spec stage in answer mode once; the second escalates (AC-1, AC-19)", () => {
    const gap = { type: "stage_ok" as const, stage: "plan" as const, result: { verdict: "spec_gap" as const, domain: "backend", tasks: [], questions: ["Q1", "Q2"] } };
    const r1 = transition(at("plan"), gap);
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r1.state).toMatchObject({ stage: "spec", specMode: "answer", track: "spec", specAnswers: 1, rescues: 0 });
    expect(r1.state.specProblem).toMatch(/gaps in the spec:\n1\. Q1\n2\. Q2/);
    expect(r1.actions.some((a) => a.type === "label")).toBe(false);
    const r2 = transition(at("plan", { specAnswers: 1 }), gap);
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r2.state).toMatchObject({ stage: "plan", track: "issue", rescues: 1, rescueRun: true, specAnswers: 1 });
    expect(r2.state.history.at(-1)).toMatch(/^plan: spec gap after an answered gap: [\s\S]*Q2/);
  });
  it("retries a failed plan once at attempt 2", () => {
    const r = transition(at("plan"), { type: "stage_failed", stage: "plan", reason: "timeout" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 2 }]);
    expect(r.state.history).toEqual(["plan attempt 1 failed: timeout"]);
    expect(r.state.rescues).toBe(0);
  });
  it("plan failing twice runs a rescue plan with the history (AC-1, AC-7)", () => {
    const r = transition(at("plan", { planFailures: 1 }), { type: "stage_failed", stage: "plan", reason: "boom" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true });
    expect(r.state.history.at(-1)).toMatch(/plan.*boom/);
  });
  it("a stage_ok of the rescued stage clears rescueRun", () => {
    const r = transition(at("plan", { rescueRun: true, rescues: 1 }), { type: "stage_ok", stage: "plan", result: plan });
    expect(r.state).toMatchObject({ stage: "implement", rescueRun: false, rescues: 1 });
  });
  it("a stage_failed naming another stage than the current one is invalid", () => {
    expect(() => transition(at("plan"), { type: "stage_failed", stage: "review", reason: "x" })).toThrow(/^invalid event /);
  });
});

describe("chain: history (AC-7)", () => {
  it("every failure is noted, capped and trimmed (AC-7)", () => {
    const long = transition(at("plan"), { type: "stage_failed", stage: "plan", reason: "x".repeat(10_000) });
    expect(long.state.history).toHaveLength(1);
    expect(long.state.history[0]).toHaveLength(HISTORY_ENTRY_MAX);
    expect(long.state.history[0].startsWith("plan attempt 1 failed: xxx")).toBe(true);

    let s = at("verify");
    for (let i = 0; i < 25; i++) s = { ...transition(s, { type: "checks", status: "failed", log: `L${i}`, sensitive: false, at: AT }).state, stage: "verify" };
    expect(s.history).toHaveLength(HISTORY_MAX_ENTRIES);
    expect(s.history[0]).toMatch(/L5$/);
    expect(s.history.at(-1)).toMatch(/L24$/);
  });
  it("notes a scope violation and a changes_requested review", () => {
    const v = transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: false, violations: ["web/x.ts: outside plan file scope"] } });
    expect(v.state.history.at(-1)).toContain("web/x.ts: outside plan file scope");
    const c = transition(at("review"), { type: "stage_ok", stage: "review", result: changes, security: false });
    expect(c.state.history.at(-1)).toContain("[AC-1] a.ts:1 s");
  });
});

describe("chain: scope (AC-10, AC-1)", () => {
  it("first violation goes to fix with the violations as input; the second runs a rescue fix", () => {
    const r1 = transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: false, violations: ["web/x.ts: outside plan file scope"] } });
    expect(r1.state.stage).toBe("fix");
    expect(r1.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: expect.stringContaining("web/x.ts") });
    const r2 = transition(r1.state, { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [0] }, scope: { ok: false, violations: ["web/y.ts: outside plan file scope"] } });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("web/y.ts") }]);
    expect(r2.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, pendingFixInput: expect.stringContaining("web/y.ts") });
  });
});

describe("chain: check failure history entry (spec 056)", () => {
  const excerpt = cleanJobLog(realShapeLog(), 200);
  const log = `test\n${excerpt}`;
  const fail = (l: string) => transition(at("verify"), { type: "checks", status: "failed", log: l, sensitive: false, at: AT });
  it("starts at the first marker, holds the cause and no passing line, and fits uncut", () => {
    expect(excerpt.length).toBeGreaterThan(HISTORY_ENTRY_MAX);
    const entry = fail(log).state.history.at(-1) as string;
    expect(entry.startsWith("A required check failed:\ntest\n⎯⎯⎯")).toBe(true);
    for (const part of ["test/a.test.ts > Scheduler > does the thing", "AssertionError: expected 1", "Test Files  1 failed", "ELIFECYCLE", "##[error]Process completed"]) expect(entry).toContain(part);
    expect(entry).not.toContain("✓");
    expect(entry).not.toContain("omitted");
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
  });
  it("the fix input and pendingFixInput are the whole log", () => {
    const r = fail(log);
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${log}` });
    expect(r.state.pendingFixInput).toBe(`A required check failed:\n${log}`);
  });
  it("an over-long excerpt with a marker keeps its head and ends in the omission line", () => {
    const ex = `✓ ok\nFAIL a.test.ts\n${"stack line\n".repeat(1000)}`;
    const entry = checkFailureEntry(`test\n${ex}`);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    expect(entry.startsWith("A required check failed:\ntest\nFAIL a.test.ts\nstack line")).toBe(true);
    const m = /\n\[… (\d+) characters of the excerpt omitted\]$/.exec(entry) as RegExpExecArray;
    const kept = entry.slice("A required check failed:\ntest\n".length, m.index);
    expect(Number(m[1])).toBe(ex.length - kept.length);
  });
  it("an over-long excerpt without a marker has the omission line first and keeps the tail", () => {
    const ex = Array.from({ length: 1000 }, (_, i) => `plain ${i}`).join("\n");
    const entry = checkFailureEntry(`test\n${ex}`);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    const lines = entry.split("\n");
    expect(lines[2]).toMatch(/^\[… \d+ characters of the excerpt omitted\]$/);
    expect(lines.at(-1)).toBe("plain 999");
    const kept = lines.slice(3).join("\n");
    expect(Number(/\d+/.exec(lines[2])?.[0])).toBe(ex.length - kept.length);
  });
  it("recognises the listed markers", () => {
    for (const l of ["FAIL x", "  × y", "✗ y", "✖ y", "⎯⎯⎯ z", "##[error]x", "ELIFECYCLE x", "ERR_PNPM x", "npm ERR! x", "Error: x", "TypeError: x", "src/a.ts(1,2): error TS2322: x"]) expect(FAILURE_MARKER.test(l), l).toBe(true);
    expect(FAILURE_MARKER.test(" ✓ passing")).toBe(false);
  });
  it("the abandonment comment and finding carry the FAIL line, and a ledger keeps the entry as written", () => {
    const entry = fail(log).state.history.at(-1) as string;
    const r = transition(at("fix", { rescues: 1, replans: 1, specRevisions: 1, history: [entry] }), { type: "stage_failed", stage: "fix", reason: "boom" });
    expect((r.actions.find((a) => a.type === "comment") as { text: string }).text).toContain("test/a.test.ts > Scheduler > does the thing");
    expect((r.actions.find((a) => a.type === "finding") as { finding: { evidence: string } }).finding.evidence).toContain("test/a.test.ts > Scheduler > does the thing");
    expect(initialChainState(1, null, { ...ledgerOf(initialChainState(1, null)), history: [entry] }).history).toEqual([entry]);
  });
});

describe("chain: the history entry begins with the lead (spec 453 AC-3 to AC-5, AC-7)", () => {
  const lead = "push-screen: no frame seen\nreason: board timed out";
  const HEAD = "A required check failed:\nhil";
  const consoleOf = (n: number, last = "last console line") => `${Array.from({ length: n }, (_, i) => `console line ${i}`).join("\n")}\n${last}`;
  const failWith = (l: string, ld?: string) => transition(at("verify"), { type: "checks", status: "failed", log: l, sensitive: false, at: AT, ...(ld === undefined ? {} : { lead: ld }) });
  const omission = /\n\[… (\d+) characters of the excerpt omitted\]/;
  it("an excerpt with a lead that fits is the header and the whole excerpt", () => {
    const ex = `${lead}\nshort console`;
    const e = checkFailureEntry(`hil\n${ex}`, lead);
    expect(e).toBe(`${HEAD}\n${ex}`);
    expect(e).not.toContain("omitted");
  });
  it("a console longer than the cap gives lead, omission line, console's end", () => {
    const con = consoleOf(600);
    const ex = `${lead}\n${con}`;
    const e = checkFailureEntry(`hil\n${ex}`, lead);
    expect(e.startsWith(`${HEAD}\n${lead}\n[… `)).toBe(true);
    expect(e.endsWith(ex.slice(-20))).toBe(true);
    expect(e.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    expect(e.length).toBeGreaterThanOrEqual(HISTORY_ENTRY_MAX - 16);
    const m = omission.exec(e) as RegExpExecArray;
    const kept = e.slice(m.index + m[0].length + 1);
    expect(ex.endsWith(kept)).toBe(true);
    expect(Number(m[1])).toBe(ex.length - lead.length - kept.length);
  });
  it("a console line Error: x does not move the start", () => {
    const ex = `${lead}\nError: x\n${consoleOf(600)}`;
    const e = checkFailureEntry(`hil\n${ex}`, lead);
    expect(e.startsWith(`${HEAD}\n${lead}\n[… `)).toBe(true);
    const e2 = checkFailureEntry(`hil\n${lead}\nError: x`, lead);
    expect(e2.startsWith(`${HEAD}\n${lead}\nError: x`)).toBe(true);
  });
  it("a lead longer than the cap is cut from its end and the entry ends in the omission line", () => {
    const big = Array.from({ length: 400 }, (_, i) => `t${i}: message ${i}`).join("\n");
    const ex = `${big}\n${consoleOf(50)}`;
    const e = checkFailureEntry(`hil\n${ex}`, big);
    expect(e.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    expect(e.startsWith(`${HEAD}\nt0: message 0\n`)).toBe(true);
    expect(e).not.toContain("console line");
    const m = /\n\[… (\d+) characters of the excerpt omitted\]$/.exec(e) as RegExpExecArray;
    expect(m).not.toBeNull();
    const keptLead = e.slice(HEAD.length + 1, m.index);
    expect(big.startsWith(keptLead)).toBe(true);
    expect(Number(m[1])).toBe(ex.length - keptLead.length);
  });
  it("a lead the excerpt does not begin with, or an empty lead, gives the entry of no lead", () => {
    const l = `hil\nsomething else\n${consoleOf(600)}`;
    expect(failWith(l, lead).state.history.at(-1)).toBe(checkFailureEntry(l));
    expect(failWith(l, "").state.history.at(-1)).toBe(checkFailureEntry(l));
    expect(failWith(l).state.history.at(-1)).toBe(checkFailureEntry(l, undefined));
    const l2 = `hil\n${lead}x\n${consoleOf(600)}`;
    expect(checkFailureEntry(l2, lead)).toBe(checkFailureEntry(l2));
  });
  it("the fix input and pendingFixInput are the whole log", () => {
    const l = `hil\n${lead}\n${consoleOf(600)}`;
    const r = failWith(l, lead);
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${l}` });
    expect(r.state.pendingFixInput).toBe(`A required check failed:\n${l}`);
  });
  it("the abandonment comment and finding carry the lead's line", () => {
    const entry = failWith(`hil\n${lead}\n${consoleOf(600)}`, lead).state.history.at(-1) as string;
    const r = transition(at("fix", { rescues: 1, replans: 1, specRevisions: 1, history: [entry] }), { type: "stage_failed", stage: "fix", reason: "boom" });
    expect((r.actions.find((a) => a.type === "comment") as { text: string }).text).toContain("push-screen: no frame seen");
    expect((r.actions.find((a) => a.type === "finding") as { finding: { evidence: string } }).finding.evidence).toContain("push-screen: no frame seen");
  });
});

describe("chain: gate-job history attribution (spec 584 AC-2, AC-4, AC-5)", () => {
  const HEAD = "A required check failed:\ntest";
  const console_ = `context before failure\nFAIL example.test.ts\n${"long console line\n".repeat(500)}last console line`;
  const fail = (lead: string) => {
    const log = `test\n${lead}\n${console_}`;
    const r = transition(at("verify", {
      pr: pr3,
      checkReruns: { head: pr3.head_sha, checks: ["test"] },
    }), { type: "checks", status: "failed", log, lead, failed: ["test"], failedId: 1, sensitive: false, at: AT });
    // The prerequisite re-run is already done: these assertions observe a real fix start.
    expect(r.state.stage).toBe("fix");
    expect(r.actions.find((a) => a.type === "run_stage")).toMatchObject({
      type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${log}`,
    });
    expect(r.state.pendingFixInput).toBe(`A required check failed:\n${log}`);
    expect(r.state.pendingFixInput).not.toContain("characters of the excerpt omitted");
    const entries = r.state.history.filter((entry) => entry.startsWith(`${HEAD}\n`));
    expect(entries).toHaveLength(1);
    return { entry: entries[0], excerpt: `${lead}\n${console_}` };
  };

  it("keeps the job lead and excerpt suffix, counts omitted characters, and leaves fix input whole", () => {
    const lead = "job node-rest failed";
    const { entry, excerpt } = fail(lead);
    expect(entry.startsWith(`${HEAD}\n${lead}\n[… `)).toBe(true);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    const omission = /\n\[… (\d+) characters of the excerpt omitted\]\n/.exec(entry)!;
    expect(omission).not.toBeNull();
    const kept = entry.slice(omission.index + omission[0].length);
    expect(kept.length).toBeGreaterThan(0);
    expect(excerpt.endsWith(kept)).toBe(true);
    expect(kept.endsWith("last console line")).toBe(true);
    expect(Number(omission[1])).toBe(excerpt.length - lead.length - kept.length);
  });

  it("cuts an unusually long job lead at its end and ends history with the counted omission", () => {
    const lead = `job ${"very-long-job-name-".repeat(400)} failed`;
    const { entry, excerpt } = fail(lead);
    expect(entry.length).toBeLessThanOrEqual(HISTORY_ENTRY_MAX);
    expect(entry.startsWith(`${HEAD}\njob very-long-job-name-`)).toBe(true);
    expect(entry).not.toContain("last console line");
    const omission = /\n\[… (\d+) characters of the excerpt omitted\]$/.exec(entry)!;
    expect(omission).not.toBeNull();
    const keptLead = entry.slice(HEAD.length + 1, omission.index);
    expect(keptLead.length).toBeGreaterThan(0);
    expect(lead.startsWith(keptLead)).toBe(true);
    expect(Number(omission[1])).toBe(excerpt.length - keptLead.length);
  });
});

describe("chain: verify (AC-14)", () => {
  it("pending waits, failed goes to fix with the log, green starts review", () => {
    expect(transition(at("verify"), { type: "checks", status: "pending", sensitive: false, at: AT }).actions).toEqual([{ type: "wait", seconds: 60 }]);
    const f = transition(at("verify"), { type: "checks", status: "failed", log: "FAIL x.test.ts", sensitive: false, at: AT });
    expect(f.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: expect.stringContaining("FAIL x.test.ts") });
    expect(f.state.history.at(-1)).toContain("FAIL x.test.ts");
    // C5: on a sensitive diff the normal review runs first; the security review follows its approval.
    const g = transition(at("verify"), { type: "checks", status: "green", sensitive: true, at: AT });
    expect(g.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    expect(g.state).toMatchObject({ sensitive: true, securityPass: false });
  });
  it("a failed check at the fix bound runs a rescue fix with the check as input (AC-1)", () => {
    const r = transition(at("verify", { fixes: 2 }), { type: "checks", status: "failed", log: "FAIL x.test.ts", sensitive: false, at: AT });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("FAIL x.test.ts") }]);
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, pendingFixInput: expect.stringContaining("FAIL x.test.ts") });
  });
});

describe("chain: hilJudged (spec 405 AC-1)", () => {
  const failed = (extra: object) => ({ type: "checks", status: "failed", log: "L", sensitive: false, at: AT, ...extra }) as const;
  it("a failed event with a HIL check run id writes it and a later one replaces it", () => {
    const a = transition(at("verify"), failed({ hilRun: 11 }));
    expect(a.state.hilJudged).toBe(11);
    const b = transition({ ...a.state, stage: "verify" }, failed({ hilRun: 12 }));
    expect(b.state.hilJudged).toBe(12);
  });
  it("a failed event without the id leaves the value", () => {
    const r = transition(at("verify", { hilJudged: 11 }), failed({}));
    expect(r.state.hilJudged).toBe(11);
  });
  it("the value is on the state when the same event abandons the chain", () => {
    const r = transition(at("verify", { fixes: 4, rescues: 1, replans: 1 } as object), failed({ hilRun: 13 }));
    expect(r.state.hilJudged).toBe(13);
  });
});

describe("chain: escalation path (AC-1 to AC-6)", () => {
  it("fix loop exhaustion rescues with a fix run (AC-1)", () => {
    let r = transition(at("review"), { type: "stage_ok", stage: "review", result: changes, security: false });
    r = transition(r.state, fixOk("c".repeat(40)));
    r = transition({ ...r.state, stage: "review" }, { type: "stage_ok", stage: "review", result: changes, security: false });
    r = transition(r.state, fixOk("d".repeat(40)));
    expect(r.state.fixes).toBe(2);
    r = transition({ ...r.state, stage: "review" }, { type: "stage_ok", stage: "review", result: changes, security: false });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("Review requested changes") }]);
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true });
    expect(r.state.pendingFixInput).toContain("Review requested changes");
  });
  it("a failed fix runs a rescue fix that keeps the fix input (AC-1)", () => {
    const r = transition(at("fix", { pendingFixInput: "Review requested changes:\n0. x" }), { type: "stage_failed", stage: "fix", reason: "timeout" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: "Review requested changes:\n0. x" }]);
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true, pendingFixInput: "Review requested changes:\n0. x" });
    expect(r.state.history).toEqual(["fix attempt 1 failed: timeout", "fix: failed: timeout"]);
  });
  it("review failing twice runs a rescue review, with the security profile on a sensitive chain (AC-1)", () => {
    const r1 = transition(at("review", { sensitive: true, securityPass: true }), { type: "stage_failed", stage: "review", reason: "timeout" });
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 2, profile: "security" }]);
    const r2 = transition(r1.state, { type: "stage_failed", stage: "review", reason: "timeout" });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
    expect(r2.state).toMatchObject({ rescues: 1, rescueRun: true });
  });
  it("implement failing twice runs a rescue implement (AC-1)", () => {
    const r = transition(at("implement", { implementFailures: 1, attempt: 2 }), { type: "stage_failed", stage: "implement", reason: "x" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true });
  });
  it("a failed rescue re-plans: close_pr carries the old PR, counters reset (AC-2, review focus 6)", () => {
    const s = at("implement", { rescueRun: true, rescues: 1, pr: pr3, fixes: 2, implementFailures: 1 });
    const r = transition(s, { type: "stage_failed", stage: "implement", reason: "x" });
    expect(r.actions[0]).toEqual({ type: "close_pr", pr: 3, branch: "issue-1", comment: expect.stringContaining("re-plan") });
    expect(r.actions.at(-1)).toEqual({ type: "run_stage", stage: "plan", attempt: 1 });
    expect(r.actions).toHaveLength(2);
    expect(r.state).toMatchObject({ pr: null, plan: null, fixes: 0, implementFailures: 0, planFailures: 0, scopeViolations: 0, replans: 1, rescueRun: false, stage: "plan" });
  });
  it("a re-plan without a PR closes nothing", () => {
    const r = transition(at("plan", { planFailures: 1, rescues: 1 }), { type: "stage_failed", stage: "plan", reason: "x" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r.state).toMatchObject({ replans: 1, planFailures: 0, rescueRun: false });
  });
  it("a quota failure in a rescue run postpones it without spending it (AC-27)", () => {
    const r = transition(at("plan", { rescueRun: true, rescues: 1 }), { type: "stage_failed", stage: "plan", reason: "429", postpone: true });
    expect(r.state).toMatchObject({ stage: "waiting", resumeStage: "plan", rescueRun: true, rescues: 1, replans: 0 });
    expect(r.state.history).toEqual([]);
    const resumed = transition(r.state, { type: "start" });
    expect(resumed.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(resumed.state).toMatchObject({ stage: "plan", rescueRun: true, rescues: 1 });
  });
  it("the spec stage and the question check can be postponed too (AC-27)", () => {
    const s = transition(at("spec", { track: "spec", specMode: "revise" }), { type: "stage_failed", stage: "spec", reason: "429", postpone: true });
    expect(s.state).toMatchObject({ stage: "waiting", resumeStage: "spec" });
    const resumed = transition(s.state, { type: "start" });
    expect(resumed.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(resumed.state).toMatchObject({ stage: "spec", track: "spec", specMode: "revise" });
    const q = transition(at("question-check"), { type: "stage_failed", stage: "question-check", reason: "429", postpone: true });
    expect(q.state).toMatchObject({ stage: "waiting", resumeStage: "question-check" });
  });
  it("after a re-plan the next bound revises the spec on the spec track (AC-3)", () => {
    const r = transition(at("implement", { rescues: 1, replans: 1, implementFailures: 1, pr: pr3 }), { type: "stage_failed", stage: "implement", reason: "x" });
    expect(r.actions).toEqual([
      { type: "close_pr", pr: 3, branch: "issue-1", comment: expect.stringContaining("x") },
      { type: "run_stage", stage: "spec", attempt: 1 },
    ]);
    expect(r.state).toMatchObject({ stage: "spec", specMode: "revise", specRevisions: 1, track: "spec", pr: null, rescueRun: false });
    expect(branchOf(r.state)).toBe("spec-1");
  });
  it("a failed spec stage retries once in the same mode, then runs the spec-track rescue, then abandons (AC-5)", () => {
    const s = at("spec", { track: "spec", specMode: "revise", rescues: 1, replans: 1, specRevisions: 1 });
    const r1 = transition(s, { type: "stage_failed", stage: "spec", reason: "t1" });
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 2 }]);
    expect(r1.state).toMatchObject({ specMode: "revise", track: "spec" });
    const r2 = transition(r1.state, { type: "stage_failed", stage: "spec", reason: "t2" });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r2.state).toMatchObject({ specRescues: 1, rescueRun: true, specMode: "revise", track: "spec" });
    const r3 = transition(r2.state, { type: "stage_failed", stage: "spec", reason: "t3" });
    expect(r3.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r3.state).toMatchObject({ specRescues: 2, rescueRun: true, rescueOn: "spec-1", specMode: "revise", track: "spec" });
    const r4 = transition(r3.state, { type: "stage_failed", stage: "spec", reason: "t4" });
    expect(r4.state.stage).toBe("abandoned");
    expect(types(r4.actions)).toEqual(["comment", "label", "finding", "notify", "done"]);
  });
  it("after a spec revision the next bound abandons, in order, issue left open, nobody mentioned (AC-5)", () => {
    const r = transition(at("fix", { rescues: 1, replans: 1, specRevisions: 1, pr: pr3 }), { type: "stage_failed", stage: "fix", reason: "x" });
    expect(r.actions.map((a) => a.type)).toEqual(["close_pr", "comment", "label", "finding", "notify", "done"]);
    expect(r.actions[0]).toEqual({ type: "close_pr", pr: 3, branch: "issue-1", comment: expect.stringContaining("abandoned") });
    expect((r.actions[1] as { text: string }).text).not.toMatch(/@/);
    expect(r.actions[2]).toEqual({ type: "label", add: ["abandoned"], remove: ["in-progress"] });
    expect(r.state.stage).toBe("abandoned");
    expect(r.actions.some((a) => a.type === "release")).toBe(false);
  });
  it("the abandonment comment names the bounds and the history without any @, and the finding carries the history (AC-5, C11)", () => {
    const s = at("fix", { rescues: 1, replans: 1, specRevisions: 1, history: ["review: ping @someone about @types/x", "user@host broke"] });
    const r = transition(s, { type: "stage_failed", stage: "fix", reason: "boom" });
    const text = (r.actions.find((a) => a.type === "comment") as { text: string }).text;
    expect(text).not.toContain("@");
    expect(text).toContain("(at)someone");
    expect(text).toContain("user(at)host broke");
    expect(text).toContain("fix: failed: boom");
    expect(text).toMatch(/rescue 1\/1/);
    expect(text).toMatch(/re-plan 1\/1/);
    expect(text).toMatch(/spec revision 1\/1/);
    expect(text.trimEnd().endsWith("Spec C's re-triage picks this issue up; nothing is needed from the maintainer.")).toBe(true);
    const finding = r.actions.find((a) => a.type === "finding");
    expect(finding).toEqual({
      type: "finding", stage: "fix",
      finding: { what: "issue abandoned after the escalation path", where: "issue #1", evidence: r.state.history.join("\n"), noticed_how: "scheduler escalation" },
    });
    expect(r.state.history[0]).toContain("@someone");
    expect(r.actions.find((a) => a.type === "notify")).toMatchObject({ gate: "abandoned", label: "abandoned" });
  });
  it("the abandonment comment stays within GitHub's comment size with a full history (AC-5)", () => {
    const s = at("fix", { rescues: 1, replans: 1, specRevisions: 1, history: Array.from({ length: 20 }, (_, i) => `${i}`.padEnd(HISTORY_ENTRY_MAX, "y")) });
    const r = transition(s, { type: "stage_failed", stage: "fix", reason: "boom" });
    const text = (r.actions.find((a) => a.type === "comment") as { text: string }).text;
    expect(text.length).toBeLessThan(60_000);
    expect(text).toContain("fix: failed: boom");
    expect(text).toMatch(/earlier entries omitted/);
  });
  it("the abandonment cap measures the rendered entries, with their prefix and indented lines (AC-5)", () => {
    // Each entry is 4000 characters of which 2000 are newlines; rendered, each newline gains a three-space indent.
    const history = Array.from({ length: 20 }, () => "a\n".repeat(HISTORY_ENTRY_MAX / 2));
    const r = transition(at("fix", { rescues: 1, replans: 1, specRevisions: 1, history }), { type: "stage_failed", stage: "fix", reason: "boom" });
    const text = (r.actions.find((a) => a.type === "comment") as { text: string }).text;
    expect(text.length).toBeLessThan(60_000);
    expect(text).toContain("fix: failed: boom");
    expect(text).toMatch(/\(\d+ earlier entries omitted\)/);
  });
  it("a close_pr comment carries at most HISTORY_ENTRY_MAX characters of the reason (AC-2)", () => {
    const s = at("implement", { rescueRun: true, rescues: 1, pr: pr3 });
    const r = transition(s, { type: "stage_failed", stage: "implement", reason: "x".repeat(10_000) });
    const close = r.actions[0] as Extract<Action, { type: "close_pr" }>;
    expect(close.type).toBe("close_pr");
    expect(close.comment.startsWith("Closed by the scheduler to re-plan: rescue run failed: xxx")).toBe(true);
    expect(close.comment.length).toBe("Closed by the scheduler to re-plan: ".length + HISTORY_ENTRY_MAX);
  });
  it("abandonment closes a parked issue PR too (AC-5)", () => {
    const s = at("fix", { track: "spec", specRescues: 2, pr: { number: 12, head_sha: "c".repeat(40) }, parkedPr: { number: 9, head_sha: "d".repeat(40) } });
    const r = transition(s, { type: "stage_failed", stage: "fix", reason: "x" });
    const closes = r.actions.filter((a) => a.type === "close_pr");
    expect(closes).toEqual([
      { type: "close_pr", pr: 12, branch: "spec-1", comment: expect.any(String) },
      { type: "close_pr", pr: 9, branch: "issue-1", comment: expect.any(String) },
    ]);
    expect(types(r.actions)).toEqual(["close_pr", "close_pr", "comment", "label", "finding", "notify", "done"]);
    expect(r.state).toMatchObject({ stage: "abandoned", pr: null, parkedPr: null });
  });
  it("on the spec track two bounds rescue, each with three fix rounds on the rescue model, and the third abandons (AC-5, 2026-11-22)", () => {
    const pr12 = { number: 12, head_sha: "c".repeat(40) };
    const review = (st: ChainState) => transition({ ...st, stage: "review" }, { type: "stage_ok", stage: "review", result: changes, security: false });
    /** Runs fix rounds answered by review changes until the chain leaves the fix loop; returns the fixes it ran. */
    const rounds = (st: ChainState): { state: ChainState; fixes: number } => {
      let state = st;
      let fixes = 0;
      for (let i = 0; i < 10 && state.stage === "fix"; i++) {
        expect(state.rescueRun, `fix round ${i + 1}`).toBe(true);
        fixes++;
        state = transition(state, fixOk(`${i}`.repeat(40))).state;
        expect(state.rescueRun).toBe(false);
        state = review(state).state;
        if (state.specRescues !== st.specRescues || state.stage === "abandoned") break;
      }
      return { state, fixes };
    };
    const s = at("review", { track: "spec", fixes: 2, pr: pr12 });
    const r1 = review(s);
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("Review requested changes") }]);
    expect(r1.state).toMatchObject({ specRescues: 1, rescues: 0, rescueRun: true, rescueOn: "spec-1", fixes: 0, track: "spec" });
    const first = rounds(r1.state);
    expect(first.fixes).toBe(RESCUE_FIXES);
    expect(first.state).toMatchObject({ stage: "fix", specRescues: 2, rescueRun: true, rescueOn: "spec-1", fixes: 0 });
    const second = rounds(first.state);
    expect(second.fixes).toBe(RESCUE_FIXES);
    expect(second.state.stage).toBe("abandoned");
    expect(second.state).toMatchObject({ replans: 0, specRevisions: 0, specRescues: 2, rescueOn: null });
  });
  it("the escalation bounds (AC-6)", () => {
    expect([MAX_RESCUES, MAX_REPLANS, MAX_SPEC_REVISIONS, MAX_SPEC_ANSWERS, MAX_DECIDE_RETURNS, VERIFY_PENDING_MAX_H, MAX_FIXES, MAX_BLOCKS, MAX_WAITS]).toEqual([1, 1, 1, 1, 1, 6, 2, 3, 3]);
    expect([MAX_SPEC_RESCUES, RESCUE_FIXES, REPLAN_FIXES, SPEC_REVISION_FIXES, MAX_CONFLICT_ROUNDS, MAX_BOARD_WAITS]).toEqual([2, 3, 3, 4, 20, 4]);
    expect([HISTORY_ENTRY_MAX, HISTORY_MAX_ENTRIES]).toEqual([4000, 20]);
    // Spec 169 AC-4: counted per stage run, not per issue.
    expect(MAX_TIMEOUT_RETRIES).toBe(1);
  });
});

describe("chain: ledger and claim state (AC-7)", () => {
  const ledger: LedgerCounts = {
    rescues: 1, specRescues: 0, replans: 0, specRevisions: 0, specAnswers: 1, decideReturns: 1, history: ["plan: failed twice: old"], pendingAnswer: null, chainFailures: null, chainErrors: 0,
  };
  it("a ledger's failure count seeds no count into a new claim (spec 514 AC-1)", () => {
    const s = initialChainState(1, null, { ...ledger, chainFailures: { count: 3, last: "boom" }, chainErrors: 1, rescues: 1 });
    expect(s).toMatchObject({ chainFailures: null, chainErrors: 1, rescues: 1 });
  });
  it("a seeded ledger carries counts into a new chain (AC-7)", () => {
    const s = initialChainState(1, null, ledger);
    expect(s).toMatchObject({ ...ledger, stage: "claimed", track: "issue", fixes: 0 });
    expect(ledgerOf(s)).toEqual(ledger);
    expect(s.history).not.toBe(ledger.history);
    const r = transition({ ...s, stage: "plan", planFailures: 1 }, { type: "stage_failed", stage: "plan", reason: "again" });
    expect(r.state).toMatchObject({ replans: 1, rescues: 1, rescueRun: false });
    expect(r.state.history[0]).toBe("plan: failed twice: old");
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
  });
  it("a seeded ledger's history is trimmed to the last HISTORY_MAX_ENTRIES entries, each capped (AC-7)", () => {
    const long: LedgerCounts = { ...ledger, history: Array.from({ length: 25 }, (_, i) => `e${i}`.padEnd(HISTORY_ENTRY_MAX + 10, "z")) };
    const s = initialChainState(1, null, long);
    expect(s.history).toHaveLength(HISTORY_MAX_ENTRIES);
    expect(s.history[0].startsWith("e5z")).toBe(true);
    expect(s.history.at(-1)!.startsWith("e24z")).toBe(true);
    expect(s.history.every((e) => e.length === HISTORY_ENTRY_MAX)).toBe(true);
  });
  it("initialChainState keeps a spec problem and defaults every new field", () => {
    expect(initialChainState(4, "spec missing")).toMatchObject({
      issue: 4, specProblem: "spec missing", track: "issue", rescues: 0, specRescues: 0, replans: 0, specRevisions: 0, specAnswers: 0, decideReturns: 0,
      rescueRun: false, history: [], specMode: null, question: null, askingStage: null, answer: null, answerQuestionId: null, answerKind: null,
      recordAnswer: false, decideInput: null, parkedPr: null, pendingSince: null, checksRerun: false, reserved: { spec: null, adr: null },
    });
  });
  it("normalizeChainState loads a pre-006 claim state (AC-7)", () => {
    const pre006 = {
      issue: 7, stage: "review", attempt: 1, fixes: 1, scopeViolations: 0, planFailures: 0, implementFailures: 0, securityFinding: true, sensitive: true,
      pr: { number: 9, head_sha: "a".repeat(40) }, plan, pendingFixInput: null, postponedUntil: null, resumeStage: null, conflictPending: false,
    };
    const claim = { issue: 7, worktree: "/w/7", started_at: AT, last_activity_at: AT, run_id: null };
    // C12: the raw pre-006 state does not match the schema; normalized, it does.
    expect(validate("claim", { ...claim, state: pre006 }).ok).toBe(false);
    const s = normalizeChainState(pre006);
    expect("securityFinding" in s).toBe(false);
    const { securityFinding: _dropped, ...kept } = pre006;
    expect(s).toStrictEqual({ ...initialChainState(7), ...kept });
    expect(s).toMatchObject({ stage: "review", fixes: 1, sensitive: true, pr: { number: 9 }, track: "issue", rescues: 0, history: [], parkedPr: null });
    expect(validate("claim", { ...claim, state: s })).toEqual({ ok: true });
    const r = transition(s, { type: "stage_ok", stage: "review", result: approve, security: true });
    expect(r.actions).toEqual([{ type: "merge" }]);
  });
  it("normalizeChainState keeps fields already present and refuses a state without an issue", () => {
    const full = at("fix", { rescues: 1, history: ["h"], track: "spec" });
    expect(normalizeChainState(JSON.parse(JSON.stringify(full)))).toEqual(full);
    expect(() => normalizeChainState({ stage: "plan" })).toThrow(/chain state/);
    expect(() => normalizeChainState(null)).toThrow(/chain state/);
  });
  it("branchOf names the branch by track", () => {
    expect(branchOf(at("plan"))).toBe("issue-1");
    expect(branchOf(at("fix", { track: "spec" }))).toBe("spec-1");
  });
});

describe("chain: review (AC-8, AC-9)", () => {
  it("security findings go to fix, approval merges, no labels (AC-9)", () => {
    const r1 = transition(at("review", { pr: pr3 }), { type: "stage_ok", stage: "review", result: changes, security: true });
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("[AC-1] a.ts:1 s") }]);
    expect(r1.state).toMatchObject({ stage: "fix", pendingFixInput: expect.stringContaining("a.ts:1") });
    const r2 = transition({ ...r1.state, stage: "review" }, { type: "stage_ok", stage: "review", result: approve, security: true });
    expect(r2.actions).toEqual([{ type: "merge" }]);
    expect(r2.state.stage).toBe("merge");
    expect([...r1.actions, ...r2.actions].some((a) => a.type === "label")).toBe(false);
  });
  it("an approval that carries findings on a sensitive chain goes to fix, even when the event says security: false (AC-9)", () => {
    const r = transition(at("review", { sensitive: true }), { type: "stage_ok", stage: "review", result: { ...approve, findings_on_pr: changes.findings_on_pr }, security: false });
    expect(r.state.stage).toBe("fix");
    expect(r.state.history.at(-1)).toContain("a.ts:1");
  });
  it("an approval with findings on a non-sensitive chain merges as before", () => {
    const r = transition(at("review"), { type: "stage_ok", stage: "review", result: { ...approve, findings_on_pr: changes.findings_on_pr }, security: false });
    expect(r.actions).toEqual([{ type: "merge" }]);
  });
  it("escalate of kind other is a bound hit with a rescue fix taking the escalation as input (AC-8)", () => {
    const escalation: Question = { kind: "other", question: "The suite cannot run here", options: [{ label: "skip", cost: "less coverage" }], recommendation: "skip" };
    const r = transition(at("review"), { type: "stage_ok", stage: "review", result: { ...approve, verdict: "escalate", escalation }, security: false });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("The suite cannot run here") }]);
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, pendingFixInput: expect.stringContaining("Recommendation: skip") });
  });
});

describe("chain: merge, rebase, liveness, postpone", () => {
  it("not mergeable is rebased before anything is spent (2026-11-22, spec 352 AC-2)", () => {
    const r = transition(at("merge", { pr: pr3 }), { type: "merge_result", status: "not_mergeable", detail: "conflict in a.ts" });
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state.refusal).toMatchObject({ phase: "recovering" });
    expect(r.state).toMatchObject({ stage: "verify", fixes: 0, conflictRounds: 0, rescues: 0 });
    expect(r.state.history.at(-1)).toContain("conflict in a.ts");
  });
  it("rebase conflict before any stage goes to fix (AC-16)", () => {
    const r = transition(at("review"), { type: "rebase_conflict", detail: "CONFLICT a.ts" });
    expect(r.state.stage).toBe("fix");
  });
  it("a rebase conflict marks the fix as conflict-pending, and a successful fix clears it (C1)", () => {
    const r1 = transition(at("review"), { type: "rebase_conflict", detail: "CONFLICT a.ts" });
    expect(r1.state.stage).toBe("fix");
    expect(r1.state.conflictPending).toBe(true);
    const r2 = transition(r1.state, { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [] }, scope: { ok: true } });
    expect(r2.state.stage).toBe("verify");
    expect(r2.state.conflictPending).toBe(false);
  });
  it("a rebase conflict at the fix bound is still resolved: the conflict fix runs with no escalation (2026-11-22)", () => {
    const r = transition(at("review", { fixes: 2, pr: pr3 }), { type: "rebase_conflict", detail: "CONFLICT a.ts" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("CONFLICT a.ts") }]);
    expect(r.state).toMatchObject({ stage: "fix", rescueRun: false, rescues: 0, conflictPending: true, fixes: 2, conflictRounds: 0 });
    const done = transition(r.state, fixOk("c".repeat(40)));
    expect(done.state).toMatchObject({ stage: "verify", fixes: 2, conflictRounds: 1, conflictPending: false });
  });
  it("head_moved in merge goes back to verify with the new head (C2)", () => {
    const r = transition(at("merge", { pr: pr3 }), { type: "head_moved", head_sha: "e".repeat(40) });
    expect(r.state.stage).toBe("verify");
    expect(r.state.pr).toEqual({ number: 3, head_sha: "e".repeat(40) });
    expect(r.actions).toEqual([{ type: "verify" }]);
  });
  it("head_moved outside verify, review and merge is invalid (C2, spec 352 AC-5)", () => {
    expect(() => transition(at("implement", { pr: pr3 }), { type: "head_moved", head_sha: "e".repeat(40) })).toThrow(/invalid/);
  });
  it("liveness expiry releases with a patch and a comment (AC-15)", () => {
    const r = transition(at("implement"), { type: "liveness_expired" });
    expect(r.state.stage).toBe("released");
    expect(r.actions[0].type).toBe("comment");
    expect(r.actions).toContainEqual({ type: "release", reason: "liveness expired", savePatch: true });
    expect(r.actions.filter((a) => a.type === "comment")).toHaveLength(1);
    // Spec 282 AC-3: a liveness release sends no notification; a chain_error release still does.
    expect(r.actions.some((a) => a.type === "notify")).toBe(false);
    const errored = transition(at("implement"), { type: "chain_error", error: "boom" });
    expect(errored.actions.filter((a) => a.type === "notify")).toHaveLength(1);
    expect(r.actions.some((a) => a.type === "close_pr" || a.type === "delete_branch")).toBe(false);
  });
  it("liveness on the spec track closes the spec PR, or deletes spec-<issue> without one (AC-21)", () => {
    const withPr = transition(at("verify", { track: "spec", pr: { number: 12, head_sha: "c".repeat(40) } }), { type: "liveness_expired" });
    expect(withPr.actions[0]).toEqual({ type: "close_pr", pr: 12, branch: "spec-1", comment: expect.any(String) });
    expect(types(withPr.actions)).toEqual(["close_pr", "comment", "label", "release"]);
    expect(withPr.state.stage).toBe("released");
    const without = transition(at("spec", { track: "spec" }), { type: "liveness_expired" });
    expect(without.actions[0]).toEqual({ type: "delete_branch", branch: "spec-1" });
    expect(types(without.actions)).toEqual(["delete_branch", "comment", "label", "release"]);
  });
  it("liveness on the spec track also closes a parked issue PR (AC-21, AC-18)", () => {
    const r = transition(at("review", { track: "spec", pr: { number: 12, head_sha: "c".repeat(40) }, parkedPr: pr3 }), { type: "liveness_expired" });
    expect(r.actions.slice(0, 2)).toEqual([
      { type: "close_pr", pr: 12, branch: "spec-1", comment: expect.any(String) },
      { type: "close_pr", pr: 3, branch: "issue-1", comment: expect.any(String) },
    ]);
    expect(types(r.actions)).toEqual(["close_pr", "close_pr", "comment", "label", "release"]);
    expect(r.state).toMatchObject({ stage: "released", pr: null, parkedPr: null });
    const noSpecPr = transition(at("spec", { track: "spec", parkedPr: pr3 }), { type: "liveness_expired" });
    expect(noSpecPr.actions.slice(0, 2)).toEqual([
      { type: "delete_branch", branch: "spec-1" },
      { type: "close_pr", pr: 3, branch: "issue-1", comment: expect.any(String) },
    ]);
  });
  it("liveness_expired is invalid in the ended stages (AC-27)", () => {
    for (const stage of ["done", "released", "abandoned", "paused"] as const) {
      expect(() => transition(at(stage, { question: q, askingStage: "plan" }), { type: "liveness_expired" })).toThrow(/^invalid event liveness_expired /);
    }
  });
  it("postponed strong-tier stage waits with the claim held and resumes the same stage (AC-25)", () => {
    const r1 = transition(at("review"), { type: "stage_failed", stage: "review", reason: "429", postpone: true });
    expect(r1.state.stage).toBe("waiting");
    expect(r1.actions).toEqual([{ type: "wait", seconds: 1800 }]);
    const r2 = transition(r1.state, { type: "start" });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
  });
  it("a postponed security review resumes with the security profile (AC-11, AC-25)", () => {
    const w = transition(at("review", { sensitive: true, securityPass: true, pr: pr3 }), { type: "stage_failed", stage: "review", reason: "429", postpone: true });
    expect(w.state.stage).toBe("waiting");
    const r = transition(w.state, { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
  });
  it("throws on an event that is invalid for the stage", () => {
    expect(() => transition(at("plan"), { type: "merge_result", status: "merged" })).toThrow(/invalid/);
  });
});

const HEAD = "d".repeat(40);
const specOk = (result: SpecResult, scope: { ok: true } | { ok: false; violations: string[] } = { ok: true }) => ({
  type: "stage_ok" as const, stage: "spec" as const, result, scope, ...(result.verdict === "question" ? { head: HEAD } : {}),
});
const checkSays = (verdict: "send" | "decide_yourself", reasoning = "r") => ({ type: "stage_ok" as const, stage: "question-check" as const, result: { verdict, reasoning } });
const answered = (answer = "use lru", questionId = 5) => ({ type: "answered" as const, answer, questionId });
const reviewEscalates = (escalation: Question) => ({ type: "stage_ok" as const, stage: "review" as const, result: { ...approve, verdict: "escalate" as const, escalation }, security: false });

describe("chain: spec stage and spec track (AC-4, AC-19, AC-21, AC-22)", () => {
  it("a claimed issue with a spec problem starts at the spec stage in write mode on the spec track (AC-19, AC-21)", () => {
    const r = transition(initialChainState(1, "specs/010-x/spec.md not found on main"), { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r.state).toMatchObject({ specMode: "write", track: "spec" });
    expect(branchOf(r.state)).toBe("spec-1");
  });
  it("a claimed issue without a spec problem starts at plan on the issue track", () => {
    const r = transition(initialChainState(1), { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r.state.track).toBe("issue");
  });
  it("every transition into the spec stage sets the spec track (AC-21, review focus 12)", () => {
    const cases: [string, ChainState, Parameters<typeof transition>[1], string][] = [
      ["claimed start", initialChainState(1, "spec missing"), { type: "start" }, "write"],
      ["plan spec_gap", at("plan"), { type: "stage_ok", stage: "plan", result: { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Q"] } }, "answer"],
      ["escalate revise", at("implement", { rescues: 1, replans: 1, implementFailures: 1 }), { type: "stage_failed", stage: "implement", reason: "x" }, "revise"],
      ["answered from plan", at("paused", { question: q, askingStage: "plan" }), answered(), "record"],
      ["answered from review (product)", at("paused", { question: qProduct, askingStage: "review", pr: pr3 }), answered(), "record"],
      ["decide_yourself for spec", at("question-check", { question: q, askingStage: "spec", specMode: "answer" }), checkSays("decide_yourself"), "decide"],
      ["spec-track rescue of spec", at("spec", { attempt: 2, specMode: "answer" }), { type: "stage_failed", stage: "spec", reason: "x" }, "answer"],
      ["waiting resume", at("waiting", { resumeStage: "spec", specMode: "record" }), { type: "start" }, "record"],
      ["spec-present failure after merge", at("merge", { track: "spec", pr: pr8 }), { type: "merge_result", status: "merged", specGate: { ok: false, gate: "spec-present", reason: "no Parent" } }, "write"],
    ];
    for (const [name, state, event, mode] of cases) {
      const r = transition(state, event);
      expect(r.state.stage, name).toBe("spec");
      expect(r.state.track, name).toBe("spec");
      expect(r.state.specMode, name).toBe(mode);
      expect(branchOf(r.state), name).toBe("spec-1");
      expect(r.actions.at(-1), name).toMatchObject({ type: "run_stage", stage: "spec" });
    }
  });
  it("a revised spec goes through verify on the spec track, then back to plan after merge (AC-4)", () => {
    let r = transition(at("spec", { specMode: "revise", track: "spec" }), specOk(revised));
    expect(r.state).toMatchObject({ track: "spec", stage: "verify", pr: { number: 8 }, specMode: null, fixes: 0, scopeViolations: 0 });
    expect(r.actions).toEqual([{ type: "verify" }]);
    r = transition({ ...r.state, stage: "merge" }, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(r.state).toMatchObject({ track: "issue", stage: "plan", pr: null, plan: null, specProblem: null, specMode: null });
    expect(r.actions).toEqual([{ type: "delete_branch", branch: "spec-1" }, { type: "run_stage", stage: "plan", attempt: 1 }]);
  });
  it("a spec-track merge resets the stage counters and is not the end of the chain (AC-4)", () => {
    const s = at("merge", { track: "spec", pr: pr8, fixes: 2, scopeViolations: 1, planFailures: 1, implementFailures: 1, specProblem: "gap", answerQuestionId: 5, answerKind: "technical" });
    const r = transition(s, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(r.state).toMatchObject({ fixes: 0, scopeViolations: 0, planFailures: 0, implementFailures: 0, specProblem: null, answer: null, answerQuestionId: null, answerKind: null });
    expect(r.actions.some((a) => a.type === "done" || a.type === "label")).toBe(false);
  });
  it("a split (README.md pointer and a merged design) closes the issue and ends done instead of escalating (spec 031 AC-9)", () => {
    const split = { type: "merge_result" as const, status: "merged" as const, specGate: { ok: false as const, gate: "spec-present" as const, reason: "specs/011-split/spec.md not found on main", specDirReadme: true, designTouched: true, design: "docs/designs/split.md" } };
    const r = transition(at("merge", { track: "spec", pr: pr8 }), split);
    expect(r.state).toMatchObject({ stage: "done", pr: null, heldWork: [], pendingAnswer: null });
    expect(types(r.actions)).toEqual(["delete_branch", "close_issue", "label", "done"]);
    expect(r.actions[1]).toMatchObject({ type: "close_issue", comment: expect.stringContaining("docs/designs/split.md") });
    expect(r.actions[2]).toEqual({ type: "label", add: [], remove: ["in-progress"] });
    for (const gate of [{ ...split.specGate, specDirReadme: false }, { ...split.specGate, designTouched: false }]) {
      const e = transition(at("merge", { track: "spec", pr: pr8 }), { ...split, specGate: gate });
      expect(e.state).toMatchObject({ stage: "spec", specMode: "write" });
    }
  });
  it("after a spec-track merge, a spec-present failure reruns the spec stage within bounds and a UI failure starts the design stage (AC-4, spec 029 AC-1)", () => {
    const failed = { type: "merge_result" as const, status: "merged" as const, specGate: { ok: false as const, gate: "spec-present" as const, reason: "spec lacks a Parent: line" } };
    const r1 = transition(at("merge", { track: "spec", pr: pr8 }), failed);
    expect(r1.actions).toEqual([{ type: "delete_branch", branch: "spec-1" }, { type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r1.state).toMatchObject({ stage: "spec", specMode: "write", specProblem: "spec lacks a Parent: line", rescueRun: true, specRescues: 1, pr: null, track: "spec" });
    expect(r1.state.history.at(-1)).toBe("spec: spec-present failed after merge: spec lacks a Parent: line");
    const r2 = transition(at("merge", { track: "spec", pr: pr8, specRescues: 1 }), failed);
    expect(r2.state).toMatchObject({ stage: "spec", specRescues: 2, rescueRun: true });
    const r3 = transition(at("merge", { track: "spec", pr: pr8, specRescues: 2 }), failed);
    expect(r3.state.stage).toBe("abandoned");
    expect(types(r3.actions)).toEqual(["delete_branch", "comment", "label", "finding", "notify", "done"]);

    const ui = transition(at("merge", { track: "spec", pr: pr8 }), { type: "merge_result", status: "merged", specGate: { ok: false, gate: "ui-design", reason: "the design is incomplete: no design/" } });
    expect(ui.actions).toEqual([{ type: "delete_branch", branch: "spec-1" }, { type: "run_stage", stage: "design", attempt: 1 }]);
    expect(ui.state).toMatchObject({ stage: "design", track: "design", pr: null, designProblem: "the design is incomplete: no design/", designRevisions: 0 });
    expect(branchOf(ui.state)).toBe("design-1");
    expect(JSON.stringify(ui.actions)).not.toContain("needs-design-stage");
  });
  it("a spec or design merge sets prMerged whatever the post-merge gate says (spec 493 AC-1)", () => {
    const merged = (specGate: object) => ({ type: "merge_result" as const, status: "merged" as const, specGate } as ChainEvent);
    const pass = transition(at("merge", { track: "spec", pr: pr8 }), merged({ ok: true }));
    expect(pass.state).toMatchObject({ stage: "plan", prMerged: true });
    const specFail = transition(at("merge", { track: "spec", pr: pr8 }), merged({ ok: false, gate: "spec-present", reason: "spec lacks a Parent: line" }));
    expect(specFail.state).toMatchObject({ stage: "spec", specMode: "write", pr: null, pendingAnswer: null, prMerged: true });
    const ui = transition(at("merge", { track: "spec", pr: pr8 }), merged({ ok: false, gate: "ui-design", reason: "no design/" }));
    expect(ui.state).toMatchObject({ stage: "design", prMerged: true });
    const split = transition(at("merge", { track: "spec", pr: pr8 }), merged({ ok: false, gate: "spec-present", reason: "specs/011-split/spec.md not found on main", specDirReadme: true, designTouched: true, design: "docs/designs/split.md" }));
    expect(split.state).toMatchObject({ stage: "done", prMerged: true });
    const design = transition(at("merge", { track: "design", pr: pr9 }), merged({ ok: true }));
    expect(design.state).toMatchObject({ prMerged: true });
  });
  it("an issue-track merge and a merge_result that is not merged leave prMerged as it was (spec 493 AC-1)", () => {
    const done = transition(at("merge", { track: "issue", pr: pr3 }), { type: "merge_result", status: "merged", specGate: { ok: true } } as ChainEvent);
    expect(done.state).toMatchObject({ stage: "done", prMerged: false });
    const notMerged = transition(at("merge", { track: "spec", pr: pr8 }), { type: "merge_result", status: "conflict" } as unknown as ChainEvent);
    expect(notMerged.state.prMerged).toBeFalsy();
  });
  it("a plan spec gap after a merged spec runs the spec stage in answer mode with prMerged (spec 493 AC-1)", () => {
    const planned = transition(at("merge", { track: "spec", pr: pr8 }), { type: "merge_result", status: "merged", specGate: { ok: true } } as ChainEvent).state;
    const r = transition(planned, { type: "stage_ok", stage: "plan", result: { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Q"] } });
    expect(r.state).toMatchObject({ stage: "spec", specMode: "answer", pr: null, parkedPr: null, pendingAnswer: null, prMerged: true });
  });
  it("no transition clears prMerged: a failed implement stage still hands the spec back with it (spec 493 AC-1)", () => {
    const r = transition(at("implement", { rescues: 1, replans: 1, implementFailures: 1, prMerged: true }), { type: "stage_failed", stage: "implement", reason: "x" });
    expect(r.state).toMatchObject({ stage: "spec", specMode: "revise", pr: null, prMerged: true });
  });
  it("the ledger carries prMerged only once true and a seeded chain reads it back (spec 493 AC-3)", () => {
    expect("prMerged" in ledgerOf(initialChainState(1))).toBe(false);
    expect("prMerged" in ledgerOf({ ...initialChainState(1), prMerged: false })).toBe(false);
    const l = ledgerOf({ ...initialChainState(1), prMerged: true });
    expect(l.prMerged).toBe(true);
    expect(initialChainState(1, null, l).prMerged).toBe(true);
    expect(initialChainState(7).prMerged).toBe(false);
    const { prMerged: _p, ...old } = initialChainState(7);
    expect(normalizeChainState(old as ChainState).prMerged).toBe(false);
  });
  it("a merged record PR restores the parked issue PR and runs a fix (AC-18)", () => {
    const s = at("merge", { track: "spec", pr: pr8, parkedPr: pr3, fixes: 1, answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", specProblem: null });
    const r = transition(s, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(r.actions).toEqual([
      { type: "delete_branch", branch: "spec-1" },
      { type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("question #5") },
    ]);
    expect(r.state).toMatchObject({ stage: "fix", track: "issue", pr: pr3, parkedPr: null, fixes: 0, answerQuestionId: null, answerKind: null });
    expect(r.state.pendingFixInput).toBe(
      "Apply the maintainer's decision to question #5, now recorded on main. Read it in the spec and the top designs, then change this PR to follow it.",
    );
    expect(branchOf(r.state)).toBe("issue-1");
  });
  it("a spec PR scope violation goes to one fix, the second escalates (AC-22)", () => {
    const r1 = transition(at("spec", { track: "spec", specMode: "write" }), specOk(revised, { ok: false, violations: ["web/x.ts: outside the spec PR's scope"] }));
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("web/x.ts") }]);
    expect(r1.state).toMatchObject({ stage: "fix", track: "spec", pr: pr8, scopeViolations: 1 });
    expect(r1.state.history.at(-1)).toContain("web/x.ts");
    const r2 = transition(r1.state, { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [0] }, scope: { ok: false, violations: ["docs/charter.md: charter"] } });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("docs/charter.md") }]);
    expect(r2.state).toMatchObject({ specRescues: 1, rescues: 0, rescueRun: true, track: "spec" });
  });
  it("a postponed spec stage resumes in the same mode on the spec track", () => {
    const w = transition(at("spec", { track: "spec", specMode: "answer", attempt: 2, rescueRun: true, specRescues: 1 }), { type: "stage_failed", stage: "spec", reason: "429", postpone: true });
    expect(w.state).toMatchObject({ stage: "waiting", resumeStage: "spec", specMode: "answer" });
    const r = transition(w.state, { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 2 }]);
    expect(r.state).toMatchObject({ stage: "spec", track: "spec", specMode: "answer", rescueRun: true, specRescues: 1 });
  });
});

describe("chain: questions (AC-8, AC-12 to AC-15, AC-17)", () => {
  it("a review escalation of kind technical goes to the question check (AC-8, AC-12)", () => {
    const r = transition(at("review", { pr: pr3 }), reviewEscalates(q));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "question-check", question: q, askingStage: "review", rescues: 0, history: [] });
  });
  it("an implement result with a capability escalation goes to the question check (AC-17)", () => {
    const r = transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: { escalation: qCapability }, head: HEAD });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "question-check", question: qCapability, askingStage: "implement", pr: null, implementFailures: 0, scopeViolations: 0 });
    const p = transition(at("plan"), { type: "stage_ok", stage: "plan", result: { escalation: qProduct }, head: HEAD });
    expect(p.state).toMatchObject({ stage: "question-check", askingStage: "plan", plan: null });
    const f = transition(at("fix", { pr: pr3, fixes: 1, pendingFixInput: "fix it" }), { type: "stage_ok", stage: "fix", result: { escalation: q }, head: HEAD });
    expect(f.state).toMatchObject({ stage: "question-check", askingStage: "fix", fixes: 1, pr: pr3, pendingFixInput: "fix it" });
  });
  it("a spec question of kind technical goes to the question check, keeping the spec track and mode", () => {
    const r = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: q }));
    expect(r.state).toMatchObject({ stage: "question-check", askingStage: "spec", question: q, track: "spec", specMode: "write" });
  });
  it("downtime inside the pending window does not count toward the six hours (spec 100 AC-7)", () => {
    const pending = (at: string, downtime_ms?: number) => ({ type: "checks" as const, status: "pending" as const, sensitive: false, at, pending: ["ci/test"], ...(downtime_ms === undefined ? {} : { downtime_ms }) });
    let r = transition(at("verify", { pr: pr3 }), pending(AT));
    r = transition(r.state, pending(plusH(7), 6 * 3_600_000));
    expect(r.actions).toEqual([{ type: "wait", seconds: 60 }]);
    expect(r.state).toMatchObject({ stage: "verify", pendingSince: AT });
    r = transition(r.state, pending(plusH(7), 0));
    expect(r.actions[0]).toEqual({ type: "rerun_checks", sha: pr3.head_sha });
  });
  it("checks pending six hours re-run and investigate first, then ask (AC-17)", () => {
    const pending = (at: string) => ({ type: "checks" as const, status: "pending" as const, sensitive: false, at, pending: ["ci/test", "ci/lint"] });
    let r = transition(at("verify", { pr: pr3 }), pending(AT));
    expect(r.actions).toEqual([{ type: "wait", seconds: 60 }]);
    expect(r.state.pendingSince).toBe(AT);
    r = transition(r.state, pending(plusH(5.99)));
    expect(r.actions).toEqual([{ type: "wait", seconds: 60 }]);
    expect(r.state.pendingSince).toBe(AT);
    r = transition(r.state, pending(plusH(6)));
    expect(r.actions).toEqual([
      { type: "rerun_checks", sha: pr3.head_sha },
      { type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.any(String) },
    ]);
    expect(r.state.pendingFixInput).toBe(
      `Required checks ci/test, ci/lint have been pending for 6 hours on ${pr3.head_sha}; the scheduler has re-run those it could. Investigate why they never report: the workflow files and triggers that should produce them, and whether each check has a run. Fix the cause if it is in this repository; otherwise change nothing and say so. If a check is obsolete (nothing produces it any more and nothing it guards remains), record a finding that names its \`required_checks\` entry in agents/scheduler.yaml for removal, a change agents make in their own reviewed PR; do not edit that file here.`,
    );
    expect(r.state).toMatchObject({ stage: "fix", checksRerun: true, pendingSince: null });
    // The fix ran; verify starts a new window.
    const t1 = plusH(10);
    r = transition({ ...r.state, stage: "verify" }, pending(t1));
    expect(r.state.pendingSince).toBe(t1);
    r = transition(r.state, pending(plusH(16)));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "question-check", askingStage: "verify", pendingSince: null });
    expect(r.state.question?.kind).toBe("capability");
    expect(r.state.question?.question).toContain("A required check never reported on PR #3");
    // C9: the maintainer is offered only what agents cannot do; dropping the check is the fix input's agent action.
    expect(r.state.question?.options.map((o) => o.label)).toEqual(["fixed, re-check"]);
    expect(r.state.question?.options.every((o) => o.cost.length > 0)).toBe(true);
    expect(r.state.question?.recommendation.length).toBeGreaterThan(0);
  });
  it("pending checks on a PR that conflicts with main rebase and push at once, even past the bound (spec 097 AC-1)", () => {
    const conflicting = (at: string) => ({ type: "checks" as const, status: "pending" as const, sensitive: false, at, pending: ["ci/test"], conflicts: true });
    let r = transition(at("verify", { pr: pr3 }), conflicting(AT));
    expect(r.actions).toEqual([{ type: "rebase_push" }, { type: "wait", seconds: 60 }]);
    expect(r.state).toMatchObject({ stage: "verify", pendingSince: AT, fixes: 0, checksRerun: false });
    r = transition(r.state, conflicting(plusH(7)));
    expect(r.actions).toEqual([{ type: "rebase_push" }, { type: "wait", seconds: 60 }]);
    expect(r.state).toMatchObject({ stage: "verify", pendingSince: AT, checksRerun: false });
    // The rebase conflicted: spec 024's route, the fix told the conflict and its paths.
    const f = transition(r.state, { type: "rebase_conflict", detail: "CONFLICT (content): Merge conflict in docs/x.md" });
    expect(f.state).toMatchObject({ stage: "fix", conflictPending: true, pendingSince: null });
    expect(f.state.pendingFixInput).toMatch(/^origin\/main conflicts with this branch:\nCONFLICT \(content\): Merge conflict in docs\/x\.md\n\n/);
    expect(f.state.history.at(-1)).toBe(`origin/main conflicted before verify, on head ${pr3.head_sha}:\nCONFLICT (content): Merge conflict in docs/x.md`);
  });
  it("pending checks without a conflict still wait out the bound (spec 097 AC-3)", () => {
    const r = transition(at("verify", { pr: pr3, pendingSince: AT }), { type: "checks", status: "pending", sensitive: false, at: plusH(6), pending: ["ci/test"], conflicts: false });
    expect(r.actions).toEqual([{ type: "rerun_checks", sha: pr3.head_sha }, { type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringMatching(/^Required checks ci\/test have been pending for 6 hours/) }]);
  });
  it("green and failed checks clear the pending window and the re-run flag", () => {
    const s = at("verify", { pr: pr3, pendingSince: AT, checksRerun: true });
    const g = transition(s, { type: "checks", status: "green", sensitive: false, at: plusH(1) });
    expect(g.state).toMatchObject({ stage: "review", pendingSince: null, checksRerun: false });
    const f = transition({ ...s, checkReruns: { head: pr3.head_sha, checks: ["FAIL"] } }, { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: plusH(1) });
    expect(f.state).toMatchObject({ stage: "fix", pendingSince: null, checksRerun: false });
    // Spec 424 AC-4: without the one re-run of this head, the first failure waits for it.
    expect(transition(s, { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: plusH(1) }).state).toMatchObject({ stage: "verify", pendingSince: null, checksRerun: false });
  });
  it("send pauses with a single pause action (AC-13)", () => {
    const r = transition(at("question-check", { question: q, askingStage: "spec", track: "spec" }), checkSays("send"));
    expect(r.actions).toEqual([{ type: "pause", question: q, asking: "spec" }]);
    expect(r.state.stage).toBe("paused");
    expect(r.state).toMatchObject({ question: q, askingStage: "spec", decideReturns: 0 });
  });
  it("a question from a stage resumed with a reply is a follow-up: paused at once, nothing counted (AC-15)", () => {
    const reply = "Question #5: Which GPU do you mean? Tell me more.";
    const followUp = (question: Question): Question => ({ ...question, follow_up: true, reply_quote: "which GPU  do you\nmean?" });
    const s = at("implement", { answer: reply, answerQuestionId: 5, answerQuestionIds: [5], answerKind: "capability", plan });
    const r = transition(s, { type: "stage_ok", stage: "implement", result: { escalation: followUp(qCapability) }, head: HEAD });
    expect(r.actions).toEqual([{ type: "pause", question: followUp(qCapability), asking: "implement" }]);
    expect(r.state).toMatchObject({ stage: "paused", askingStage: "implement", decideReturns: 0, implementFailures: 0, rescues: 0, fixes: 0 });
    expect(r.state.history).toEqual([]);
    const rv = transition(at("review", { pr: pr3, answer: reply }), reviewEscalates(followUp(q)));
    expect(rv.actions).toEqual([{ type: "pause", question: followUp(q), asking: "review" }]);
    const sp = transition(at("spec", { track: "spec", specMode: "answer", answer: reply }), specOk({ verdict: "question", question: followUp(qProduct) }));
    expect(sp.actions).toEqual([{ type: "pause", question: followUp(qProduct), asking: "spec" }]);
    expect(sp.state).toMatchObject({ track: "spec", specMode: "answer" });
  });
  it("with a reply present, a question that is not a marked follow-up quoting the reply goes to the question check (C2)", () => {
    const reply = "Question #5: Use lru.";
    for (const question of [q, { ...q, follow_up: true, reply_quote: "something the maintainer never wrote" }]) {
      const r = transition(at("implement", { answer: reply, answerQuestionIds: [5], answerKind: "technical", plan }), { type: "stage_ok", stage: "implement", result: { escalation: question }, head: HEAD });
      expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
      expect(r.state).toMatchObject({ stage: "question-check", askingStage: "implement", answer: reply });
    }
  });
  it("a review follow-up of kind other pauses: the follow-up row comes first (T-minor 2)", () => {
    const fu: Question = { ...qOther, follow_up: true, reply_quote: "What breaks if we skip it?" };
    const r = transition(at("review", { pr: pr3, answer: "Question #5: What breaks if we skip it?" }), reviewEscalates(fu));
    expect(r.actions).toEqual([{ type: "pause", question: fu, asking: "review" }]);
  });
  it("in decide mode any question marked new_blocker goes to the check; an unmarked one fails the run (C3, CM2)", () => {
    const decide = { decideInput: "pick lru", decidedQuestion: q, plan };
    const escalates = (question: Question) => ({ type: "stage_ok" as const, stage: "implement" as const, result: { escalation: question }, head: HEAD });
    for (const question of [{ ...qCapability, new_blocker: true }, { ...qProduct, new_blocker: true }, { ...q, question: "Which eviction policy?", new_blocker: true }]) {
      const r = transition(at("implement", decide), escalates(question));
      expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
      expect(r.state).toMatchObject({ question, askingStage: "implement", decideInput: "pick lru", decidedQuestion: q });
    }
    for (const question of [q, qProduct]) {
      const r = transition(at("implement", decide), escalates(question));
      expect(r.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 2 }]);
      expect(r.state.history).toEqual(["implement attempt 1 failed: escalated in decide mode"]);
    }
    // The check returning the same question again is the second decide_yourself: a bound hit.
    const again = transition(at("question-check", { ...decide, question: { ...q, new_blocker: true }, askingStage: "implement", decideReturns: 1 }), checkSays("decide_yourself", "same question"));
    expect(again.state).toMatchObject({ decideReturns: 2, rescues: 1, rescueRun: true });
    // decide_yourself keeps the question it sent back; a spec question of kind other is kept the same way.
    const d = transition(at("question-check", { question: qProduct, askingStage: "plan" }), checkSays("decide_yourself", "decide"));
    expect(d.state).toMatchObject({ stage: "plan", decidedQuestion: qProduct, decideInput: "decide" });
    const o = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: qOther }));
    expect(o.state.decidedQuestion).toEqual(qOther);
    const settled = transition(d.state, { type: "stage_ok", stage: "plan", result: plan });
    expect(settled.state).toMatchObject({ decideInput: null, decidedQuestion: null });
  });
  it("decide mode is checked before the follow-up rule (Tm1)", () => {
    const fu: Question = { ...q, follow_up: true, reply_quote: "Which cache do you mean?" };
    const r = transition(at("implement", { plan, decideInput: "d", decidedQuestion: q, answer: "Question #5: Which cache do you mean?" }), { type: "stage_ok", stage: "implement", result: { escalation: fu }, head: HEAD });
    expect(r.state.history).toEqual(["implement attempt 1 failed: escalated in decide mode"]);
  });
  it("a follow-up quote must be at least 15 characters of the latest reply as written, and a question or a request (Tm1)", () => {
    const state = at("implement", { plan, answer: "Question #5: Use lru.\n\nQuestion #6: Fine. Which size do you suggest?", answerQuestionIds: [5, 6], answerKind: "capability" });
    const toCheck = (quote: string) => {
      const r = transition(state, { type: "stage_ok", stage: "implement", result: { escalation: { ...qCapability, follow_up: true, reply_quote: quote } }, head: HEAD });
      return r.state.stage;
    };
    expect(toCheck("Which size do you suggest?")).toBe("paused");
    expect(toCheck("which size do  you\nsuggest")).toBe("paused"); // a request word, whitespace and case aside
    expect(toCheck("size?")).toBe("question-check"); // too short
    expect(toCheck("Fine. Which size do you")).toBe("question-check"); // neither a question mark nor a request word first
    expect(toCheck("Question #6: Fine. Which size")).toBe("question-check"); // the prefix is not the reply
    expect(toCheck("Use lru. What else?")).toBe("question-check"); // not in the latest reply
  });
  it("an answer ends decide mode (Tm2)", () => {
    const r = transition(at("paused", { question: qCapability, askingStage: "implement", plan, decideInput: "d", decidedQuestion: q }), answered());
    expect(r.state).toMatchObject({ stage: "implement", decideInput: null, decidedQuestion: null });
  });
  it("decide_yourself reruns the asker in decide mode; the second one escalates (AC-14)", () => {
    const r1 = transition(at("question-check", { question: q, askingStage: "implement", plan }), checkSays("decide_yourself", "pick lru"));
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(r1.state).toMatchObject({ stage: "implement", decideInput: "pick lru", decideReturns: 1, question: null });
    const ok = transition(r1.state, { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } });
    expect(ok.state).toMatchObject({ stage: "verify", decideInput: null });
    const r2 = transition(at("question-check", { question: q, askingStage: "implement", decideReturns: 1 }), checkSays("decide_yourself", "again"));
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(r2.state).toMatchObject({ decideReturns: 2, rescues: 1, rescueRun: true, decideInput: null });
    expect(r2.state.history.at(-1)).toBe("implement: decide_yourself: again");
    const rv = transition(at("question-check", { question: q, askingStage: "review", sensitive: true, securityPass: true, pr: pr3 }), checkSays("decide_yourself", "decide"));
    expect(rv.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
    const fx = transition(at("question-check", { question: q, askingStage: "fix", pr: pr3, pendingFixInput: "fix it" }), checkSays("decide_yourself", "decide"));
    expect(fx.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: "fix it" }]);
    expect(fx.state.decideInput).toBe("decide");
  });
  it("decide_yourself for the spec stage reruns it in decide mode on the spec track (AC-14)", () => {
    const r = transition(at("question-check", { question: q, askingStage: "spec", track: "spec", specMode: "write" }), checkSays("decide_yourself", "decide it"));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "spec", specMode: "decide", decideInput: "decide it", track: "spec", decideReturns: 1 });
    const ok = transition(r.state, specOk(revised));
    expect(ok.state).toMatchObject({ stage: "verify", decideInput: null, specMode: null });
  });
  it("decide_yourself for verify escalates with a rescue fix (AC-14)", () => {
    const r = transition(at("question-check", { question: qCapability, askingStage: "verify", pr: pr3 }), checkSays("decide_yourself", "drop the check yourself"));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("drop the check yourself") }]);
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, decideReturns: 1, decideInput: null });
    expect(r.state.history.at(-1)).toBe("fix: decide_yourself: drop the check yourself");
  });
  it("a question in decide mode counts as a failed run (AC-14)", () => {
    const rv = transition(at("review", { pr: pr3, decideInput: "decide" }), reviewEscalates(q));
    expect(rv.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 2 }]);
    expect(rv.state.history).toEqual(["review attempt 1 failed: escalated in decide mode"]);
    expect(rv.state.decideInput).toBe("decide");
    const im = transition(at("implement", { decideInput: "decide" }), { type: "stage_ok", stage: "implement", result: { escalation: q }, head: HEAD });
    expect(im.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 2 }]);
    expect(im.state).toMatchObject({ implementFailures: 1, decideInput: "decide" });
    const fx = transition(at("fix", { pr: pr3, decideInput: "decide", pendingFixInput: "fix it" }), { type: "stage_ok", stage: "fix", result: { escalation: q }, head: HEAD });
    expect(fx.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: "fix it" }]);
    expect(fx.state).toMatchObject({ rescues: 1, rescueRun: true });
    for (const kind of [qProduct, qOther]) {
      const sp = transition(at("spec", { track: "spec", specMode: "decide", decideInput: "decide" }), specOk({ verdict: "question", question: kind }));
      expect(sp.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 2 }]);
      expect(sp.state).toMatchObject({ specMode: "decide", decideReturns: 0 });
      expect(sp.state.history).toEqual(["spec attempt 1 failed: escalated in decide mode"]);
    }
    // A failed run inside a rescue escalates at once.
    const rescued = transition(at("plan", { decideInput: "decide", rescueRun: true, rescues: 1 }), { type: "stage_ok", stage: "plan", result: { escalation: q }, head: HEAD });
    expect(rescued.state).toMatchObject({ replans: 1, stage: "plan" });
  });
  it("a spec question of kind other counts as a decide_yourself (AC-14)", () => {
    const r1 = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: qOther }));
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r1.state).toMatchObject({ stage: "spec", specMode: "decide", decideInput: "kind other is not a question for the maintainer", decideReturns: 1, track: "spec" });
    const r2 = transition(at("spec", { track: "spec", specMode: "write", decideReturns: 1 }), specOk({ verdict: "question", question: qOther }));
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r2.state).toMatchObject({ decideReturns: 2, specRescues: 1, rescueRun: true, specMode: "write" });
    expect(r2.state.history.at(-1)).toBe("spec: decide_yourself: kind other is not a question for the maintainer");
  });
  it("a review escalation of kind other stays a bound hit even with a reply as input (AC-8)", () => {
    const r = transition(at("review", { pr: pr3, answer: "a", decideInput: "d" }), reviewEscalates(qOther));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("The suite cannot run here") }]);
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true, decideInput: null });
  });
  it("a failing question check retries once, then escalates the asking stage (AC-12)", () => {
    const s = at("question-check", { question: q, askingStage: "plan" });
    const r1 = transition(s, { type: "stage_failed", stage: "question-check", reason: "timeout" });
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 2 }]);
    expect(r1.state).toMatchObject({ question: q, askingStage: "plan", rescues: 0 });
    const r2 = transition(r1.state, { type: "stage_failed", stage: "question-check", reason: "timeout" });
    expect(r2.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r2.state).toMatchObject({ stage: "plan", rescues: 1, rescueRun: true });
    expect(r2.state.history.at(-1)).toBe("plan: question check failed twice: timeout");
    const v = transition(at("question-check", { question: qCapability, askingStage: "verify", attempt: 2, pr: pr3 }), { type: "stage_failed", stage: "question-check", reason: "timeout" });
    expect(v.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("timeout") }]);
    expect(v.state).toMatchObject({ rescues: 1, rescueRun: true });
    const sp = transition(at("question-check", { question: q, askingStage: "spec", attempt: 2, track: "spec", specMode: "answer" }), { type: "stage_failed", stage: "question-check", reason: "t" });
    expect(sp.state).toMatchObject({ stage: "spec", specRescues: 1, specMode: "answer", track: "spec" });
  });
});

describe("chain: answers (AC-18)", () => {
  it("answers route by asking stage and kind (AC-18)", () => {
    const sp = transition(at("paused", { question: qProduct, askingStage: "spec", track: "spec", specMode: "answer" }), answered());
    expect(sp.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(sp.state).toMatchObject({ specMode: "answer", answer: "Question #5: use lru", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", question: null });
    expect(sp.state.pendingAnswer).toEqual({ ids: [5], kind: "product", text: "Question #5: use lru" });

    for (const [question, asking] of [[q, "plan"], [qProduct, "plan"], [q, "implement"], [qProduct, "implement"]] as const) {
      const r = transition(at("paused", { question, askingStage: asking }), answered());
      expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
      expect(r.state).toMatchObject({ stage: "spec", specMode: "record", track: "spec", parkedPr: null, answerKind: question.kind });
    }

    const rp = transition(at("paused", { question: qProduct, askingStage: "review", pr: pr3 }), answered());
    expect(rp.state).toMatchObject({ stage: "spec", specMode: "record", track: "spec", parkedPr: pr3, pr: null, answerKind: "product" });
    const fp = transition(at("paused", { question: qProduct, askingStage: "fix", pr: pr3 }), answered());
    expect(fp.state).toMatchObject({ stage: "spec", specMode: "record", parkedPr: pr3, pr: null });

    const rt = transition(at("paused", { question: q, askingStage: "review", pr: pr3 }), answered());
    expect(rt.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.any(String) }]);
    expect(rt.state).toMatchObject({ stage: "fix", recordAnswer: true, pr: pr3, track: "issue" });
    expect(rt.state.pendingFixInput).toBe(
      "Record the maintainer's decision as an ADR under docs/decisions/, marked (maintainer answer, question #5), then apply it:\nWhich cache?\nAnswer: use lru",
    );

    const vc = transition(at("paused", { question: qCapability, askingStage: "verify", pr: pr3, pendingSince: AT, checksRerun: true }), answered("re-check now"));
    expect(vc.actions).toEqual([{ type: "verify" }]);
    expect(vc.state).toMatchObject({ stage: "verify", pendingSince: null, recordAnswer: false, answer: "Question #5: re-check now", answerKind: "capability", pendingAnswer: null });

    const ic = transition(at("paused", { question: qCapability, askingStage: "implement", plan }), answered());
    expect(ic.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(ic.state).toMatchObject({ recordAnswer: false, answer: "Question #5: use lru", track: "issue", pendingAnswer: null });
    const fc = transition(at("paused", { question: qCapability, askingStage: "fix", pr: pr3, pendingFixInput: "fix it" }), answered());
    expect(fc.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: "fix it" }]);
    const rc = transition(at("paused", { question: qCapability, askingStage: "review", pr: pr3, sensitive: true, securityPass: true }), answered());
    expect(rc.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
  });
  it("on the spec track a review or fix decision is recorded by a fix on the spec PR, never by parking it", () => {
    for (const question of [q, qProduct]) {
      const r = transition(at("paused", { question, askingStage: "review", track: "spec", pr: pr8 }), answered());
      expect(r.state).toMatchObject({ stage: "fix", track: "spec", pr: pr8, parkedPr: null, recordAnswer: false, answerQuestionId: 5, answerKind: question.kind });
      expect(r.state.pendingFixInput).toContain("(maintainer answer, question #5)");
    }
  });
  it("a product answer on a spec PR also asks for its design-tree entry (spec 397 AC-4)", () => {
    const run = (question: Question) => transition(at("paused", { question, askingStage: "review", track: "spec", pr: pr8 }), answered()).state.pendingFixInput;
    expect(run(qProduct)).toBe(`Record the maintainer's decision in this spec PR, marked (maintainer answer, question #5), and add its entry under "## Later decisions" in docs/design-tree.md (the question, the options offered, the decision with the same mark, and why), then apply it:\nShip widget X?\nAnswer: use lru`);
    expect(run(q)).toBe(`Record the maintainer's decision in this spec PR, marked (maintainer answer, question #5), then apply it:\nWhich cache?\nAnswer: use lru`);
  });
  it("an answer at the fix bound escalates; the re-plan records the unrecorded answer first (AC-18, T4)", () => {
    const r = transition(at("paused", { question: q, askingStage: "review", fixes: 2, rescues: 1, pr: pr3 }), answered());
    expect(r.actions).toEqual([
      { type: "close_pr", pr: 3, branch: "issue-1", comment: expect.any(String) },
      { type: "run_stage", stage: "spec", attempt: 1 },
    ]);
    expect(r.state).toMatchObject({
      stage: "spec", specMode: "record", track: "spec", replans: 1, pr: null, recordAnswer: false,
      answer: "Question #5: use lru", answerQuestionIds: [5], answerKind: "technical", pendingAnswer: { ids: [5], kind: "technical", text: "Question #5: use lru" },
    });
    // After that spec PR merges, plan runs with the answer recorded and gone from the ledger.
    const merged = transition({ ...r.state, stage: "merge", pr: pr8 }, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(merged.actions.at(-1)).toEqual({ type: "run_stage", stage: "plan", attempt: 1 });
    expect(merged.state).toMatchObject({ pendingAnswer: null, answer: null, answerQuestionIds: [], answerKind: null, track: "issue" });
  });
  it("answer fields clear on the resumed stage's success, and when verify moves on (AC-18)", () => {
    const answeredState = { answer: "a", answerQuestionId: 5, answerKind: "capability" as const };
    const im = transition(at("implement", { ...answeredState, plan }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } });
    expect(im.state).toMatchObject({ answer: null, answerQuestionId: null, answerKind: null });
    const fx = transition(at("fix", { answer: "a", answerQuestionId: 5, answerKind: "technical", recordAnswer: true, pr: pr3 }), fixOk("c".repeat(40)));
    expect(fx.state).toMatchObject({ answer: null, answerQuestionId: null, answerKind: null, recordAnswer: false });
    for (const status of ["green", "failed"] as const) {
      const v = transition(at("verify", { ...answeredState, pr: pr3 }), { type: "checks", status, sensitive: false, at: AT, log: "x" });
      expect(v.state).toMatchObject({ answer: null, answerQuestionId: null, answerKind: null });
    }
    const pend = transition(at("verify", { ...answeredState, pr: pr3 }), { type: "checks", status: "pending", sensitive: false, at: AT });
    expect(pend.state).toMatchObject({ answer: "a", answerQuestionId: 5 });
    // On the spec track the spec stage's success clears the reply, but the question id and kind stay for the spec PR until it merges.
    const sp = transition(at("spec", { track: "spec", specMode: "record", answer: "a", answerQuestionId: 5, answerKind: "product" }), specOk(revised));
    expect(sp.state).toMatchObject({ answer: null, answerQuestionId: 5, answerKind: "product", specMode: null });
    const spFix = transition({ ...sp.state, stage: "fix" }, fixOk("c".repeat(40)));
    expect(spFix.state).toMatchObject({ answerQuestionId: 5, answerKind: "product" });
  });
  it("a postponed run of an answered stage sends no failure line, keeps the answer, and the run after the wait still replies (issue #663)", () => {
    const resumeSession = { harness: "claude" as const, model: "claude-opus-5-5", session_id: "s", worktree: "/w" };
    const answeredSpec = at("spec", { track: "spec", specMode: "answer", answer: "Question #5: use lru", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", resumeSession });
    let s = answeredSpec;
    // Every postponement, however many, is silent.
    for (let i = 0; i < 3; i++) {
      const w = transition(s, { type: "stage_failed", stage: "spec", reason: "429", postpone: true, until: AT });
      expect(w.actions.filter((a) => a.type === "thread_reply")).toEqual([]);
      expect(w.state).toMatchObject({ stage: "waiting", resumeStage: "spec", answer: "Question #5: use lru", answerQuestionId: 5, resumeSession });
      s = transition(w.state, { type: "start" }).state;
      expect(s).toMatchObject({ stage: "spec", answer: "Question #5: use lru", resumeSession });
    }
    // The real outcome after the wait gets its line: a success ...
    const ok = transition(s, specOk(revised));
    expect(ok.actions[0]).toEqual({ type: "thread_reply", text: "Done: recorded in PR #8" });
    // ... or a genuine failure.
    const failed = transition(s, { type: "stage_failed", stage: "spec", reason: "boom" });
    expect(failed.actions[0]).toEqual({ type: "thread_reply", text: "The spec run failed; the chain retries" });
    // The same for an answered work stage on the issue track.
    const im = transition(at("implement", { plan, answer: "a", answerQuestionId: 5, answerKind: "capability" }), { type: "stage_failed", stage: "implement", reason: "429", postpone: true });
    expect(im.actions.filter((a) => a.type === "thread_reply")).toEqual([]);
    expect(im.state).toMatchObject({ stage: "waiting", answer: "a" });
  });
});

describe("chain: answer chains and unrecorded answers (final review T3, T4, T-minor 3)", () => {
  it("a follow-up's reply adds to the first: every id, both texts, the strongest kind routes (T3)", () => {
    // A product question from review, a follow-up of kind capability, then the second reply.
    const first = transition(at("paused", { question: qProduct, askingStage: "review", pr: pr3 }), answered("Which widget do you mean?", 5));
    expect(first.state).toMatchObject({ stage: "spec", specMode: "record", answerQuestionIds: [5], answerKind: "product", recordIds: [5], recordKind: "product" });
    const asked = { ...first.state, stage: "paused" as const, question: { ...qCapability, follow_up: true, reply_quote: "Which widget do you mean?" }, askingStage: "spec" as const };
    const second = transition(asked, answered("The clock widget.", 6));
    expect(second.state).toMatchObject({
      stage: "spec", specMode: "record", answerQuestionId: 6, answerQuestionIds: [5, 6], answerKind: "product", recordIds: [5, 6], recordKind: "product",
      answer: "Question #5: Which widget do you mean?\n\nQuestion #6: The clock widget.",
      pendingAnswer: { ids: [5, 6], kind: "product", text: "Question #5: Which widget do you mean?\n\nQuestion #6: The clock widget." },
    });
    // A capability follow-up's reply after an unrecorded technical one keeps the technical route: the fix records an ADR with both marks.
    const tech = {
      ...at("paused", { question: { ...qCapability, follow_up: true, reply_quote: "lru, but which size?" }, askingStage: "review", pr: pr3 }),
      answer: "Question #5: lru, but which size?", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "technical" as const, recordIds: [5], recordKind: "technical" as const,
    };
    const r = transition(tech, answered("1000 entries", 6));
    expect(r.state).toMatchObject({ stage: "fix", recordAnswer: true, answerQuestionIds: [5, 6], recordIds: [5, 6], answerKind: "technical" });
    expect(r.state.pendingFixInput).toContain("marked (maintainer answer, question #5), (maintainer answer, question #6)");
    expect(r.state.pendingFixInput).toContain("No GPU on this runner\nAnswer: 1000 entries");
  });
  it("on a spec PR that recorded a product answer, a later capability answer is not a decision to record (Task 6 minor, TI1)", () => {
    const pending = { ids: [5], kind: "product" as const, text: "Question #5: yes" };
    const s = at("paused", { track: "spec", pr: pr8, question: qCapability, askingStage: "review", answer: null, answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", recordIds: [], pendingAnswer: pending });
    const r = transition(s, answered("the runner is back", 6));
    expect(r.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    expect(r.state).toMatchObject({ answerQuestionIds: [5, 6], answerKind: "product", recordIds: [], recordKind: null, answer: "Question #6: the runner is back" });
    expect(r.state.pendingAnswer).toEqual(pending);
  });
  it("two answers on one spec PR: the second must be recorded on its own, whatever marks the PR already carries (TI1)", () => {
    const pending = { ids: [5], kind: "product" as const, text: "Question #5: yes" };
    const s = at("paused", { track: "spec", pr: pr8, question: q, askingStage: "review", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", recordIds: [], pendingAnswer: pending });
    const r = transition(s, answered("use lru", 6));
    expect(r.state).toMatchObject({ stage: "fix", recordIds: [6], recordKind: "technical", answerQuestionIds: [5, 6] });
    expect(r.state.pendingFixInput).toContain("marked (maintainer answer, question #6), then apply it");
    expect(r.state.pendingFixInput).not.toContain("question #5)");
    expect(r.state.pendingAnswer).toEqual({ ids: [5, 6], kind: "product", text: "Question #5: yes\n\nQuestion #6: use lru" });
    // The fix that records it clears what was to record; the spec PR keeps the product kind for its scope.
    const done = transition(r.state, fixOk("c".repeat(40)));
    expect(done.state).toMatchObject({ recordIds: [], recordKind: null, answerKind: "product" });
  });
  it("two questions in a row from the spec stage: both answers are to record, and its revised result clears them (TI1, Tm5)", () => {
    const pending = { ids: [5], kind: "product" as const, text: "Question #5: yes" };
    const s = at("paused", { track: "spec", specMode: "write", question: q, askingStage: "spec", answer: "Question #5: yes", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product", recordIds: [5], recordKind: "product", pendingAnswer: pending });
    const r = transition(s, answered("use lru", 6));
    expect(r.state).toMatchObject({ stage: "spec", specMode: "write", recordIds: [5, 6], recordKind: "product" });
    expect(r.state.pendingAnswer?.ids).toEqual([5, 6]);
    const ok = transition(r.state, specOk(revised));
    expect(ok.state).toMatchObject({ recordIds: [], recordKind: null, answerQuestionIds: [5, 6] });
  });
  it("a claim seeded with an unrecorded answer starts at the spec stage in record mode with the answer (T4)", () => {
    const ledger = { ...ledgerOf(initialChainState(1)), replans: 1, pendingAnswer: { ids: [5], kind: "product" as const, text: "Question #5: yes" } };
    const s = initialChainState(1, null, ledger);
    const r = transition(s, { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "spec", specMode: "record", track: "spec", answer: "Question #5: yes", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "product" });
    // With a spec problem the spec stage writes the spec and records the answer in the same PR.
    const w = transition(initialChainState(1, "spec missing", ledger), { type: "start" });
    expect(w.state).toMatchObject({ specMode: "write", answerQuestionIds: [5], answerKind: "product" });
    // A ledger written before T4 and C7 loads with the new fields defaulted.
    const old = { rescues: 1, specRescues: 0, replans: 0, specRevisions: 0, specAnswers: 0, decideReturns: 0, history: [] };
    expect(initialChainState(1, null, old)).toMatchObject({ pendingAnswer: null, chainFailures: null, chainErrors: 0 });
    expect(ledgerOf(initialChainState(1, null, old))).toEqual({ ...old, pendingAnswer: null, chainFailures: null, chainErrors: 0 });
  });
  it("a liveness release keeps the unrecorded answer in the ledger (T4)", () => {
    const pending = { ids: [5], kind: "technical" as const, text: "Question #5: lru" };
    const r = transition(at("fix", { pr: pr3, recordAnswer: true, answer: "Question #5: lru", answerQuestionIds: [5], answerKind: "technical", pendingAnswer: pending }), { type: "liveness_expired" });
    expect(r.state.stage).toBe("released");
    expect(ledgerOf(r.state).pendingAnswer).toEqual(pending);
  });
  it("the issue PR's merge and a merged spec PR clear the unrecorded answer; capability answers never set it (T4)", () => {
    const pending = { ids: [5], kind: "technical" as const, text: "Question #5: lru" };
    expect(transition(at("merge", { pr: pr3, pendingAnswer: pending }), { type: "merge_result", status: "merged" }).state.pendingAnswer).toBeNull();
    const ui = transition(at("merge", { track: "spec", pr: pr8, pendingAnswer: pending }), { type: "merge_result", status: "merged", specGate: { ok: false, gate: "ui-design", reason: "x" } });
    expect(ui.state.pendingAnswer).toBeNull();
    expect(transition(at("paused", { question: qCapability, askingStage: "implement", plan }), answered()).state.pendingAnswer).toBeNull();
  });
  it("a re-plan or a spec revision drops the answer fields the closed PR was applying (T-minor 3)", () => {
    const applying = { answer: "Question #5: retry", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "capability" as const, decideInput: "d", decidedQuestion: q };
    const replan = transition(at("fix", { pr: pr3, rescues: 1, rescueRun: true, pendingFixInput: "x", ...applying }), { type: "stage_failed", stage: "fix", reason: "boom" });
    expect(replan.state).toMatchObject({ stage: "plan", replans: 1, answer: null, answerQuestionId: null, answerQuestionIds: [], answerKind: null, decideInput: null, decidedQuestion: null });
    const revise = transition(at("fix", { pr: pr3, rescues: 1, replans: 1, rescueRun: true, pendingFixInput: "x", ...applying }), { type: "stage_failed", stage: "fix", reason: "boom" });
    expect(revise.state).toMatchObject({ stage: "spec", specMode: "revise", answer: null, answerQuestionIds: [], answerKind: null });
  });
});

describe("chain: two reviews on a sensitive diff (final review C5)", () => {
  it("the normal review's approval runs the security review; its approval merges", () => {
    const s = at("review", { pr: pr3, sensitive: true });
    const n = transition(s, { type: "stage_ok", stage: "review", result: approve, security: false, sensitive: true });
    expect(n.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
    expect(n.state).toMatchObject({ stage: "review", securityPass: true });
    const sec = transition(n.state, { type: "stage_ok", stage: "review", result: approve, security: true, sensitive: true });
    expect(sec.actions).toEqual([{ type: "merge" }]);
    expect(sec.state.securityPass).toBe(false);
  });
  it("findings from either review go to the fix loop, and the next round starts with the normal review again", () => {
    for (const [pass, result] of [[false, changes], [true, changes], [false, { ...approve, findings_on_pr: changes.findings_on_pr }]] as const) {
      const r = transition(at("review", { pr: pr3, sensitive: true, securityPass: pass }), { type: "stage_ok", stage: "review", result, security: pass, sensitive: true });
      expect(r.state).toMatchObject({ stage: "fix", securityPass: false });
      const back = transition({ ...r.state, stage: "verify" }, { type: "checks", status: "green", sensitive: true, at: AT });
      expect(back.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    }
  });
  it("a diff the driver found sensitive gets the security review even when verify did not mark it", () => {
    const r = transition(at("review", { pr: pr3 }), { type: "stage_ok", stage: "review", result: approve, security: false, sensitive: true });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
  });
});

describe("chain: the question check words the question (final review C10)", () => {
  it("on send, the check's question, options and recommendation are what pauses; the asking stage's kind stays", () => {
    const worded: Question = { kind: "technical", question: "Keep the cache in memory or on disk?", options: [{ label: "memory", cost: "lost on restart" }], recommendation: "memory" };
    const r = transition(at("question-check", { question: qProduct, askingStage: "plan" }), { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r", question: worded } });
    const sent = { ...worded, kind: "product" as const };
    expect(r.actions).toEqual([{ type: "pause", question: sent, asking: "plan" }]);
    expect(r.state.question).toEqual(sent);
  });
});

describe("chain: a worded question keeps the asking stage's request (spec 138)", () => {
  const credential = { type: "credential", name: "NPM_TOKEN", provider: "npm", access: "publish", setup: "1. Open npm. 2. Create a token." };
  const wording = { kind: "technical", question: "Please create the npm token?", options: [{ label: "yes", cost: "none" }], recommendation: "yes" };
  const checkEvent = (q: object, extra: object = {}): ChainEvent =>
    ({ type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r", question: q, ...extra } }) as unknown as ChainEvent;

  it("AC-1: a worded send keeps the request", () => {
    const own = { kind: "capability", question: "Need an npm token", options: [{ label: "provide", cost: "a step" }], recommendation: "provide", request: credential } as unknown as Question;
    const r = transition(at("question-check", { question: own, askingStage: "plan" }), checkEvent(wording));
    const sent = { ...own, question: wording.question, options: wording.options, recommendation: wording.recommendation };
    expect(r.actions).toEqual([{ type: "pause", question: sent, asking: "plan" }]);
    expect(r.state.stage).toBe("paused");
    expect(r.state.question).toEqual(sent);
    const body = questionBody(sent as Question, "m");
    expect(body).toContain("Request (credential):");
    for (const f of ["name", "provider", "access", "setup"]) expect(body).toContain(`- ${f}: ${(credential as Record<string, string>)[f]}`);
    expect(body.split("\n").filter((l) => l.startsWith("- name:"))).toEqual(questionBody(own, "m").split("\n").filter((l) => l.startsWith("- name:")));
  });

  it("AC-2: the other unworded fields are kept and the wording's are not", () => {
    const own = { kind: "capability", question: "Need an npm token", options: [{ label: "provide", cost: "a step" }], recommendation: "provide", request: credential, follow_up: true, reply_quote: "can you say more?", new_blocker: true } as unknown as Question;
    const w = { ...wording, request: { type: "funds" }, follow_up: false, protected_change: true };
    const r = transition(at("question-check", { question: own, askingStage: "plan" }), checkEvent(w));
    const sent = { ...own, question: w.question, options: w.options, recommendation: w.recommendation };
    expect(r.state.question).toEqual(sent);
    expect(r.state.question).not.toHaveProperty("protected_change");
    const p = transition(at("question-check", { question: own, askingStage: "plan" }), checkEvent(w, { protected_change: true }));
    expect(p.state.question).toEqual({ ...sent, protected_change: true });
  });
});

describe("chain: repeated chain errors (final review C7)", () => {
  it("the first chain_error releases with the error, a finding and a history entry; the next abandons", () => {
    const s = at("implement", { plan, chainFailures: { count: 3, last: "boom (at)x" } });
    const r = transition(s, { type: "chain_error", error: "GitHub said @someone 500" });
    expect(r.state).toMatchObject({ stage: "released", chainErrors: 1, chainFailures: null });
    expect(r.state.history.at(-1)).toBe("chain error in implement (counted): GitHub said @someone 500");
    expect(types(r.actions)).toEqual(["comment", "label", "finding", "notify", "release"]);
    const comment = r.actions[0] as Extract<Action, { type: "comment" }>;
    expect(comment.text).toContain("GitHub said (at)someone 500");
    expect(comment.text).not.toContain("@");
    expect(r.actions[2]).toMatchObject({ type: "finding", stage: "implement", finding: { evidence: "GitHub said @someone 500" } });
    expect(r.actions[3]).toMatchObject({ type: "notify", gate: "chain_error" });
    expect(ledgerOf(r.state)).toMatchObject({ chainErrors: 1, chainFailures: null });
    const again = transition({ ...initialChainState(1, null, ledgerOf(r.state)), stage: "verify", pr: pr3 }, { type: "chain_error", error: "boom" });
    expect(again.state.stage).toBe("abandoned");
    expect(again.actions.find((a) => a.type === "comment")).toMatchObject({ text: expect.stringContaining("chain-error release 1/1") });
    expect(again.actions.find((a) => a.type === "finding")).toMatchObject({ stage: "fix" });
  });
  it("a chain_error on the spec track closes the spec PR like a liveness release", () => {
    const r = transition(at("fix", { track: "spec", pr: pr8, parkedPr: pr3 }), { type: "chain_error", error: "boom" });
    expect(types(r.actions).slice(0, 2)).toEqual(["close_pr", "close_pr"]);
    expect(r.state).toMatchObject({ pr: null, parkedPr: null });
  });
  it("MAX_CHAIN_ERRORS is one (AC-6)", () => {
    expect(MAX_CHAIN_ERRORS).toBe(1);
  });
});

describe("chain: formatQuestion (AC-13)", () => {
  it("formatQuestion: heading, mention, nonce last", () => {
    const text = formatQuestion(q, "m", "n1");
    const lines = text.split("\n");
    expect(lines.slice(0, 2)).toEqual(["### Question for the maintainer", "@m"]);
    expect(lines.at(-1)).toBe("<!-- panelator-question:n1 -->");
    expect(lines).toContain("Which cache?");
    expect(lines).toContain("1. lru — memory");
    expect(lines).toContain("2. none — latency");
    expect(lines).toContain("Recommendation: lru");
    expect(lines).toContain("Reply in a comment on this issue; the scheduler resumes on your reply.");
    expect(text.indexOf("Which cache?")).toBeLessThan(text.indexOf("1. lru"));
    expect(text.indexOf("2. none")).toBeLessThan(text.indexOf("Recommendation:"));
    expect(text.indexOf("Recommendation:")).toBeLessThan(text.indexOf("Reply in a comment"));
    expect(text.match(/@/g)).toHaveLength(1);
  });
  it("formatQuestion is the question body followed by the marker (C9)", () => {
    expect(formatQuestion(q, "m", "n1")).toBe(`${questionBody(q, "m")}\n\n${questionMarker("n1")}`);
    expect(questionMarker("abc")).toBe("<!-- panelator-question:abc -->");
  });
});

const headOf = (e: ChainEvent) => (e as { head?: string }).head;

describe("chain: every event in every stage (AC-27)", () => {
  const STAGES: ChainStage[] = [
    "claimed", "plan", "implement", "verify", "review", "fix", "merge", "spec", "design", "question-check", "done", "released", "waiting", "paused", "blocked", "abandoned",
  ];
  const AGENT: AgentStageName[] = ["plan", "implement", "review", "fix", "spec", "design", "question-check"];
  const ENDED: ChainStage[] = ["done", "released", "abandoned", "paused", "blocked"];
  const EVENTS_FAILED: ChainEvent[] = AGENT.flatMap((stage): ChainEvent[] => [
    { type: "stage_failed", stage, reason: "boom" },
    { type: "stage_failed", stage, reason: "429", postpone: true },
    { type: "stage_failed", stage, reason: "stage timeout", timeout: true },
  ]);
  const scopeBad = { ok: false as const, violations: ["web/x.ts: outside scope"] };
  const EVENTS: ChainEvent[] = [
    { type: "start" },
    { type: "stack_undone", reason: "left", firstParent: true },
    { type: "stage_ok", stage: "plan", result: plan },
    { type: "stage_ok", stage: "plan", result: { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Q"] } },
    { type: "stage_ok", stage: "plan", result: { escalation: q }, head: HEAD },
    { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } },
    { type: "stage_ok", stage: "implement", result: impl, scope: scopeBad },
    { type: "stage_ok", stage: "implement", result: { escalation: qCapability }, head: HEAD },
    { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [0] }, scope: { ok: true } },
    { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [0] }, scope: scopeBad },
    { type: "stage_ok", stage: "fix", result: { escalation: qProduct }, head: HEAD },
    { type: "stage_ok", stage: "review", result: approve, security: false },
    { type: "stage_ok", stage: "review", result: changes, security: true },
    { type: "stage_ok", stage: "review", result: { ...approve, verdict: "escalate", escalation: q }, security: false },
    { type: "stage_ok", stage: "review", result: { ...approve, verdict: "escalate", escalation: qOther }, security: false },
    { type: "stage_ok", stage: "review", result: { ...approve, verdict: "escalate", escalation: qOther, spec_change: ["AC-1"] }, security: false, ownSpec: true },
    { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } },
    { type: "stage_ok", stage: "spec", result: revised, scope: scopeBad },
    { type: "stage_ok", stage: "spec", result: { verdict: "question", question: qProduct }, head: HEAD },
    { type: "stage_ok", stage: "spec", result: { verdict: "question", question: qOther }, head: HEAD },
    { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } },
    { type: "stage_ok", stage: "question-check", result: { verdict: "decide_yourself", reasoning: "r" } },
    ...EVENTS_FAILED,
    { type: "stage_failed", stage: "implement", reason: "stopped", head: "d".repeat(40) },
    { type: "stage_failed", stage: "implement", reason: "stopped", head: "d".repeat(40), timeout: true },
    { type: "checks", status: "green", sensitive: false, at: AT },
    { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: AT },
    { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"] },
    { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"], conflicts: true },
    { type: "main_update", before: pr3.head_sha, after: "c".repeat(40), base: "a".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, at: AT },
    { type: "stacked", before: pr3.head_sha, after: "c".repeat(40), base: "e".repeat(40), base_pr: 2, base_issue: 1, main_sha: "d".repeat(40), patch_unchanged: true, at: AT, review_record: null, security_review_record: null },
    { type: "verify_scope_failed", scope: { ok: false, violations: ["outside.ts"] } },
    { type: "merge_result", status: "merged" },
    { type: "merge_result", status: "merged", specGate: { ok: true } },
    { type: "merge_result", status: "merged", specGate: { ok: false, gate: "spec-present", reason: "no Parent" } },
    { type: "merge_result", status: "merged", specGate: { ok: false, gate: "ui-design", reason: "no design" } },
    { type: "merge_result", status: "not_mergeable", detail: "conflict" },
    { type: "head_moved", head_sha: "e".repeat(40) },
    { type: "refusal_rebased", before: "b".repeat(40), after: "b".repeat(40), main_sha: "m", at: AT },
    { type: "refusal_poll", head_sha: "b".repeat(40), main_sha: "m", mergeable_state: "dirty", merged: false, at: AT },
    { type: "readiness_failed", repository: "o/r", pr: 3, operation: "markPullRequestReadyForReview", failure: "denied" },
    { type: "draft_cleared" },
    { type: "rebase_conflict", detail: "CONFLICT a.ts" },
    { type: "conflict_gone" },
    answered(),
    { type: "unblocked", main_sha: "9".repeat(40) },
    { type: "liveness_expired" },
    { type: "chain_error", error: "boom" },
  ];

  // Spec section 4, "Valid events", written out.
  function VALID(stage: ChainStage, e: ChainEvent, state: ChainState): boolean {
    switch (e.type) {
      case "refusal_rebased": return stage === "verify" && state.refusal?.phase === "recovering";
      case "refusal_poll": return stage === "verify" && state.refusal?.phase === "waiting";
      case "readiness_failed": return stage === "verify" || stage === "merge";
      case "draft_cleared": return stage === "verify";
      case "start": return stage === "claimed" || stage === "waiting";
      // Spec 482 AC-10: valid only for a stacked state; no state of this table is stacked.
      case "stack_undone": return false;
      case "stage_ok":
      case "stage_failed": return e.stage === stage;
      case "verify_scope_failed": return stage === "verify";
      case "main_update": return stage === "merge" && state.pr?.head_sha === e.before;
      case "stacked": return stage === "merge" && state.pr?.head_sha === e.before;
      case "checks": return stage === "verify";
      case "board": return stage === "verify";
      case "merge_result": return stage === "merge";
      // Spec 352 AC-5: a sync in verify or before a review can see it too.
      case "head_moved": return ["verify", "review", "merge"].includes(stage);
      case "rebase_conflict": return ["plan", "implement", "review", "fix", "verify", "merge"].includes(stage);
      // Needs `conflictPending`, which no fixture here sets; spec 024's tests cover the valid case.
      case "conflict_gone": return false;
      case "answered": return stage === "paused";
      case "unblocked": return stage === "blocked";
      case "liveness_expired":
      case "chain_error": return !ENDED.includes(stage);
    }
  }

  // A state that makes each stage's transitions meaningful: a PR, a plan, a pending question, a saved spec mode, a stage to resume.
  function fixture(stage: ChainStage, track: "issue" | "spec" | "design", variant: Partial<ChainState>): ChainState {
    return at(stage, {
      track, pr: track === "spec" ? pr8 : track === "design" ? pr9 : pr3, plan, specMode: "write", question: q, askingStage: "implement", resumeStage: "plan", pendingFixInput: "fix it",
      ...variant,
    });
  }
  // Ledger and history variants: a fresh issue, and one with every bound but abandonment used.
  const VARIANTS: Partial<ChainState>[] = [
    {},
    { rescues: 1, specRescues: 2, replans: 1, specRevisions: 1, specAnswers: 1, decideReturns: 1, fixes: 4, attempt: 2, planFailures: 1, implementFailures: 1, scopeViolations: 1, rescueRun: true },
    { answer: "a", answerQuestionId: 5, answerQuestionIds: [5], answerKind: "technical", decideInput: "d", parkedPr: pr3, pendingSince: AT, checksRerun: true, specProblem: "spec missing" },
    { pendingAnswer: { ids: [5], kind: "product", text: "Question #5: yes" }, securityPass: true, sensitive: true, decidedQuestion: q, recordIds: [5], recordKind: "product", chainErrors: 1, chainFailures: { count: 3, last: "x" } },
    // Spec 169: the current run is already a timeout rerun.
    { timeoutRetries: 1 },
    // Spec 352: a refused merge being rebased, and one being waited on.
    ...(["recovering", "waiting"] as const).map((phase) => ({ refusal: { phase, pr: 3, head_sha: "b".repeat(40), main_sha: "m", mergeable_state: "dirty", detail: "d", count: 1, since: AT, next_poll_at: null } })),
    // Spec 353: a spec change owed, before and after its plan.
    { specChange: { pr: 3, head_sha: "b".repeat(40), units: ["AC-1"], objection: "o", planned: false }, specRevisions: 1 },
    { specChange: { pr: 3, head_sha: "b".repeat(40), units: ["AC-1"], objection: "o", planned: true }, specRevisions: 1, parkedPr: pr3 },
  ];

  it("every event in every stage: valid pairs never throw, invalid pairs throw the invalid-event error, nothing waits on a human but paused (AC-27)", () => {
    let valid = 0;
    let invalidPairs = 0;
    for (const stage of STAGES) {
      for (const track of stage === "spec" ? (["spec"] as const) : (["issue", "spec"] as const)) {
        for (const variant of VARIANTS) {
          const state = fixture(stage, track, variant);
          for (const event of EVENTS) {
            const label = `${stage}/${track}/${JSON.stringify(variant)}: ${JSON.stringify(event)}`;
            if (VALID(stage, event, state)) {
              valid++;
              let r: ReturnType<typeof transition> | undefined;
              expect(() => { r = transition(state, event); }, label).not.toThrow();
              expect(r!.state.stage as string, label).not.toBe("needs-human");
              expect(STAGES, label).toContain(r!.state.stage);
              const labels = r!.actions.filter((a): a is Extract<Action, { type: "label" }> => a.type === "label");
              expect(labels.some((a) => a.add.includes("needs-human")), label).toBe(false);
              if (r!.state.stage === "spec") expect(r!.state.track, label).toBe("spec");
              // Spec 169 AC-3: only the uncounted rerun starts with the retry spent.
              if (r!.actions.some((a) => a.type === "run_stage")) {
                const rerun = event.type === "stage_failed" && event.timeout === true && !state.timeoutRetries;
                expect(r!.state.timeoutRetries, label).toBe(rerun ? 1 : 0);
              }
              // Nothing waits on a human but paused: only a pause action stops for the maintainer.
              if (r!.state.stage === "paused") expect(r!.actions.map((a) => a.type), label).toEqual(["pause"]);
            } else {
              invalidPairs++;
              let err: unknown = null;
              try {
                transition(state, event);
              } catch (e) {
                err = e;
              }
              expect(err, label).toBeInstanceOf(Error);
              expect((err as Error).message, label).toMatch(/^invalid event /);
            }
          }
        }
      }
    }
    expect(valid).toBeGreaterThan(200);
    expect(invalidPairs).toBeGreaterThan(valid);
  });
  it("a postponed stage_failed in a rescue run leaves rescueRun true and every counter unchanged (AC-27)", () => {
    const counters = (s: ChainState) => ({
      rescues: s.rescues, specRescues: s.specRescues, replans: s.replans, specRevisions: s.specRevisions, specAnswers: s.specAnswers, decideReturns: s.decideReturns,
      fixes: s.fixes, planFailures: s.planFailures, implementFailures: s.implementFailures, scopeViolations: s.scopeViolations, attempt: s.attempt, history: s.history,
    });
    for (const stage of AGENT) {
      const s = fixture(stage, stage === "spec" ? "spec" : "issue", { rescueRun: true, rescues: 1, specRescues: 1, fixes: 1, attempt: 2, history: ["h"] });
      const r = transition(s, { type: "stage_failed", stage, reason: "429", postpone: true });
      expect(r.state, stage).toMatchObject({ stage: "waiting", resumeStage: stage, rescueRun: true });
      expect(counters(r.state), stage).toEqual(counters(s));
      expect(r.actions, stage).toEqual([{ type: "wait", seconds: 1800 }]);
    }
  });
  it("held work is carried, set, replaced or removed per entry by every valid pair, and cleared whole only when something is discarded (spec 040 AC-4)", () => {
    const h = (branch: string) => ({ branch, head: "a".repeat(40) });
    const carriedEntry = { ...h("issue-1"), carried: "max budget reached" };
    const heldVariants: ChainState["heldWork"][] = [[], [h("issue-1")], [h("spec-1")], [h("issue-1"), h("spec-1")], [carriedEntry], [h("spec-1"), carriedEntry],
      // Spec 113 AC-5: closed-PR holds (with `pr`) on the spec, issue and design branches.
      [{ ...h("spec-1"), pr: 5 }], [{ ...h("issue-1"), pr: 6 }], [{ ...h("design-1"), pr: 7 }], [{ ...h("spec-1"), pr: 5 }, { ...h("design-1"), pr: 7 }, h("issue-1")],
      // Spec 155 AC-4: an issue-1 hold beside a design-1 hold.
      [h("issue-1"), h("design-1")], [carriedEntry, h("design-1")]];
    const ledger = (s: ChainState) => s.rescues + s.specRescues + s.replans + s.specRevisions;
    let carried = 0;
    let cleared = 0;
    let removed = 0;
    let set = 0;
    for (const stage of STAGES) {
      for (const track of stage === "spec" ? (["spec"] as const) : (["issue", "spec", "design"] as const)) {
        const own = track === "spec" ? "spec-1" : track === "design" ? "design-1" : "issue-1";
        for (const variant of VARIANTS) {
          for (const heldWork of heldVariants) {
            const state = fixture(stage, track, { ...variant, heldWork });
            for (const event of EVENTS) {
              if (!VALID(stage, event, state)) continue;
              const label = `${stage}/${track}/${JSON.stringify(variant)}/${JSON.stringify(heldWork)}: ${JSON.stringify(event)}`;
              const r = transition(state, event);
              const after = r.state.heldWork;
              const without = heldWork.filter((x) => x.branch !== own);
              // Spec 053 AC-2, AC-3: an implement failure that stays in implement (the retry or the rescue) sets the carried entry
              // (with a head) or removes it (without one); the rescue keeps nothing but that entry; any other end clears below.
              if (event.type === "stage_failed" && event.stage === "implement" && !event.postpone && r.state.stage === "implement") {
                const rescue = ledger(r.state) > ledger(state);
                const kept = heldWork.filter((x) => !(x.branch === own && state.askingStage === "implement") && !(x.branch === "issue-1" && (x.carried !== undefined || event.head !== undefined)));
                const entry = event.head !== undefined ? [{ branch: "issue-1", head: event.head, carried: "stopped" }] : [];
                expect(after, label).toEqual(rescue ? entry : [...kept, ...entry]);
                if (entry.length) set++; else removed++;
                continue;
              }
              // Spec 353: a plan question with the PR bound and a spec change owed holds nothing, and the route to the spec
              // agent spends the revision without discarding anything.
              const owedPlanQuestion = event.type === "stage_ok" && event.stage === "plan" && headOf(event) !== undefined && state.specChange !== null && state.pr !== null;
              const specRoute = event.type === "stage_ok" && event.stage === "review" && event.result.spec_change !== undefined && r.state.stage === "spec";
              if (owedPlanQuestion || specRoute) {
                expect(after, label).toEqual(heldWork);
                if (heldWork.length) carried++;
                continue;
              }
              if (event.type === "stage_ok" && headOf(event) !== undefined && r.state.stage !== "abandoned" && r.state.stage !== "released") {
                // A question routed from a plan, implement, fix or spec result sets or replaces the chain's branch entry only.
                if (r.state.stage === "question-check" || r.state.stage === "paused" || (r.state.stage === "spec" && r.state.specMode === "decide")) {
                  const entry = { branch: own, head: headOf(event) };
                  expect(after, label).toEqual(heldWork.some((x) => x.branch === own) ? heldWork.map((x) => (x.branch === own ? entry : x)) : [...heldWork, entry]);
                  set++;
                  continue;
                }
              }
              if (["released", "abandoned", "done"].includes(r.state.stage) || event.type === "liveness_expired" || event.type === "chain_error") {
                expect(after, label).toEqual([]);
                if (heldWork.length) cleared++;
                continue;
              }
              // An escalation is checked against the oracle whether or not the list changed.
              if (ledger(r.state) > ledger(state)) {
                // Spec 085 AC-1: the escalate to a spec-track rescue removes only the spec-1 hold; AC-2: every other one clears.
                if (r.state.specRescues > state.specRescues) {
                  expect(after, label).toEqual([...heldWork.filter((x) => x.branch !== "spec-1"), ...heldWork.filter((x) => x.branch === "spec-1" && x.pr !== undefined)]);
                  if (heldWork.length) { if (after.length) carried++; else cleared++; }
                  continue;
                }
                // Spec 155 AC-1: the design-track rescue removes the design-1 hold only (a closed-PR hold there stays, last).
                if (r.state.rescues > state.rescues && r.state.track === "design") {
                  expect(after, label).toEqual([...heldWork.filter((x) => x.branch !== "design-1"), ...heldWork.filter((x) => x.branch === "design-1" && x.pr !== undefined)]);
                  if (heldWork.length) { if (after.length) carried++; else cleared++; }
                  continue;
                }
                // Spec 155 AC-2: the design track's spec revision keeps the issue-1 holds only.
                if (r.state.specRevisions > state.specRevisions && (state.track === "design" || state.stage === "design") && state.track !== "spec") {
                  expect(after, label).toEqual(heldWork.filter((x) => x.branch === "issue-1"));
                  if (heldWork.length) { if (after.length) carried++; else cleared++; }
                  continue;
                }
                expect(after, label).toEqual([]);
                if (heldWork.length) cleared++;
                continue;
              }
              if (JSON.stringify(after) === JSON.stringify(heldWork)) { if (heldWork.length) carried++; continue; }
              // Changed: a bound PR and the asking stage's failure remove the chain's branch's entry.
              const bound = event.type === "stage_ok" && (event.stage === "implement" || event.stage === "fix" || event.stage === "spec") && r.state.pr !== null;
              const askerFailed = (event.type === "stage_failed" && !event.postpone && event.stage === state.askingStage)
                // An unmarked question in decide mode counts as a failed run.
                || (event.type === "stage_ok" && headOf(event) !== undefined && state.decideInput !== null && event.stage === state.askingStage);
              expect(bound || askerFailed, label).toBe(true);
              // An implement run counted as failed (an unmarked question in decide mode) also drops a carried entry (spec 053 AC-3).
              expect(after, label).toEqual(askerFailed && state.askingStage === "implement" && state.stage === "implement" ? without.filter((x) => x.carried === undefined) : without);
              removed++;
            }
          }
        }
      }
    }
    expect(carried).toBeGreaterThan(50);
    expect(cleared).toBeGreaterThan(50);
    expect(removed).toBeGreaterThan(10);
    expect(set).toBeGreaterThan(5);
  });
  describe("held work (spec 011)", () => {
    const held = [{ branch: "issue-1", head: "a".repeat(40) }];
    const specHeld = { branch: "spec-1", head: "b".repeat(40) };
    it("a stage_ok that raises a question without a head throws; review's does not", () => {
      expect(() => transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: { escalation: qCapability } })).toThrow(/without a head/);
      expect(() => transition(at("plan"), { type: "stage_ok", stage: "plan", result: { escalation: qProduct } })).toThrow(/without a head/);
      expect(() => transition(at("spec", { track: "spec", specMode: "write" }), { type: "stage_ok", stage: "spec", result: { verdict: "question", question: qOther } })).toThrow(/without a head/);
      expect(() => transition(at("review", { pr: pr3 }), reviewEscalates(qProduct))).not.toThrow();
    });
    it("a question records the branch and head; a second question replaces the held head", () => {
      const r = transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: { escalation: qCapability }, head: HEAD });
      expect(r.state.heldWork).toEqual([{ branch: "issue-1", head: HEAD }]);
      const again = transition(at("implement", { plan, heldWork: held }), { type: "stage_ok", stage: "implement", result: { escalation: qCapability }, head: "9".repeat(40) });
      expect(again.state.heldWork).toEqual([{ branch: "issue-1", head: "9".repeat(40) }]);
      const sp = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: qProduct }));
      expect(sp.state.heldWork).toEqual([{ branch: "spec-1", head: HEAD }]);
    });
    it("a kind-other spec question sent straight back to decide records the work", () => {
      const r = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: qOther }));
      expect(r.state).toMatchObject({ stage: "spec", specMode: "decide", heldWork: [{ branch: "spec-1", head: HEAD }] });
    });
    it("a PR bound on the held branch clears it; a spec PR on spec-1 with work on issue-1 carries it", () => {
      const bound = transition(at("implement", { plan, heldWork: held }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } });
      expect(bound.state.heldWork).toEqual([]);
      const record = transition(at("spec", { track: "spec", specMode: "record", heldWork: held }), specOk(revised));
      expect(record.state.heldWork).toEqual(held);
    });
    it("the asking stage's failure clears it; the question check's first failure and a postponement carry it", () => {
      const failed = transition(at("implement", { plan, heldWork: held, askingStage: "implement" }), { type: "stage_failed", stage: "implement", reason: "boom" });
      expect(failed.state.heldWork).toEqual([]);
      const qc = at("question-check", { question: qCapability, askingStage: "implement", heldWork: held });
      expect(transition(qc, { type: "stage_failed", stage: "question-check", reason: "boom" }).state).toMatchObject({ stage: "question-check", attempt: 2, heldWork: held });
      expect(transition(qc, { type: "stage_failed", stage: "question-check", reason: "429", postpone: true }).state.heldWork).toEqual(held);
      expect(transition(qc, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } }).state).toMatchObject({ stage: "paused", heldWork: held });
    });
    it("a spec PR merging on the spec track carries held work back to the issue track", () => {
      const r = transition(at("merge", { track: "spec", pr: pr8, heldWork: held }), { type: "merge_result", status: "merged", specGate: { ok: true } });
      expect(r.state).toMatchObject({ stage: "plan", track: "issue", heldWork: held });
    });
    it("a spec-track rescue keeps the issue-1 hold and drops spec-1's; abandonment clears every hold (spec 085 AC-1, AC-2)", () => {
      const record = at("spec", { track: "spec", specMode: "record", heldWork: held });
      const first = transition(record, { type: "stage_failed", stage: "spec", reason: "t1" });
      const second = transition(first.state, { type: "stage_failed", stage: "spec", reason: "t2" });
      expect(second.state).toMatchObject({ stage: "spec", specRescues: 1, rescueRun: true, heldWork: held });
      const check = at("question-check", { track: "spec", specMode: "record", question: qCapability, askingStage: "spec", attempt: 2, heldWork: [held[0], specHeld] });
      const qc = transition(check, { type: "stage_failed", stage: "question-check", reason: "boom" });
      expect(qc.state).toMatchObject({ stage: "spec", specRescues: 1, heldWork: held });
      const used = at("spec", { track: "spec", specMode: "record", specRescues: 2, rescueRun: true, attempt: 2, heldWork: [held[0], specHeld] });
      expect(transition(used, { type: "stage_failed", stage: "spec", reason: "t2" }).state).toMatchObject({ stage: "abandoned", heldWork: [] });
    });
    it("a spec question in record mode holds spec-1 beside issue-1; a second question replaces in place (spec 040 AC-1)", () => {
      const record = at("spec", { track: "spec", specMode: "record", heldWork: held });
      for (const [question, stage] of [[qCapability, "question-check"], [qOther, "spec"]] as const) {
        const r = transition(record, specOk({ verdict: "question", question }));
        expect(r.state.stage).toBe(stage);
        expect(r.state.heldWork).toEqual([held[0], { branch: "spec-1", head: HEAD }]);
      }
      const both = at("spec", { track: "spec", specMode: "record", heldWork: [held[0], specHeld] });
      expect(transition(both, specOk({ verdict: "question", question: qCapability })).state.heldWork).toEqual([held[0], { branch: "spec-1", head: HEAD }]);
      const reversed = at("spec", { track: "spec", specMode: "record", heldWork: [specHeld, held[0]] });
      expect(transition(reversed, specOk({ verdict: "question", question: qCapability })).state.heldWork).toEqual([{ branch: "spec-1", head: HEAD }, held[0]]);
      const design = transition(at("design", { track: "design", heldWork: held }), { type: "stage_ok", stage: "design", result: { verdict: "question", question: qProduct }, head: HEAD } as never);
      expect(design.state.heldWork).toEqual([held[0], { branch: "design-1", head: HEAD }]);
    });
    it("a bound PR releases its branch's hold only (spec 040 AC-2)", () => {
      const both = [held[0], specHeld];
      expect(transition(at("spec", { track: "spec", specMode: "record", heldWork: both }), specOk(revised)).state.heldWork).toEqual([held[0]]);
      expect(transition(at("implement", { plan, heldWork: both }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } }).state.heldWork).toEqual([specHeld]);
    });
    it("the spec stage's failure drops its hold only; other failures carry both (spec 040 AC-3)", () => {
      const both = [held[0], specHeld];
      const asking = at("spec", { track: "spec", specMode: "record", heldWork: both, askingStage: "spec" });
      expect(transition(asking, { type: "stage_failed", stage: "spec", reason: "boom" }).state.heldWork).toEqual([held[0]]);
      expect(transition(asking, { type: "stage_failed", stage: "spec", reason: "429", postpone: true }).state.heldWork).toEqual(both);
      const decide = at("spec", { track: "spec", specMode: "decide", decideInput: "x", heldWork: both, askingStage: "spec" });
      expect(transition(decide, specOk({ verdict: "question", question: qCapability })).state.heldWork).toEqual([held[0]]);
      const qc = at("question-check", { track: "spec", question: qCapability, askingStage: "spec", heldWork: both });
      expect(transition(qc, { type: "stage_failed", stage: "question-check", reason: "boom" }).state.heldWork).toEqual(both);
      expect(transition(qc, { type: "stage_failed", stage: "question-check", reason: "429", postpone: true }).state.heldWork).toEqual(both);
      const other = at("review", { pr: pr3, heldWork: both, askingStage: "implement" });
      expect(transition(other, { type: "stage_failed", stage: "review", reason: "boom" }).state.heldWork).toEqual(both);
    });
    it("a stopped implement run's head becomes a carried entry, kept by the retry and the rescue, dropped by the re-plan (spec 053 AC-2, AC-3)", () => {
      const stopped = (head: string) => ({ type: "stage_failed", stage: "implement", reason: "max budget reached", head } as const);
      const h1 = "1".repeat(40);
      const h2 = "2".repeat(40);
      const one = transition(at("implement", { plan }), stopped(h1));
      expect(one.state).toMatchObject({ stage: "implement", attempt: 2, implementFailures: 1, heldWork: [{ branch: "issue-1", head: h1, carried: "max budget reached" }] });
      const two = transition(one.state, stopped(h2));
      expect(two.state).toMatchObject({ stage: "implement", rescueRun: true, rescues: 1, heldWork: [{ branch: "issue-1", head: h2, carried: "max budget reached" }] });
      expect(two.state.history.at(-1)).toMatch(/max budget reached/);
      const three = transition(two.state, stopped("3".repeat(40)));
      expect(three.state).toMatchObject({ stage: "plan", replans: 1, heldWork: [] });
    });
    it("a carried entry replaces a question's hold, leaves other entries on retry, and a rescue keeps only the carried one (spec 053 AC-2)", () => {
      const q1 = { branch: "issue-1", head: "a".repeat(40) };
      const r = transition(at("implement", { plan, heldWork: [specHeld, q1], askingStage: "implement" }), { type: "stage_failed", stage: "implement", reason: "x", head: "4".repeat(40) });
      expect(r.state.heldWork).toEqual([specHeld, { branch: "issue-1", head: "4".repeat(40), carried: "x" }]);
      const rescue = transition(at("implement", { plan, implementFailures: 1, attempt: 2, heldWork: [specHeld] }), { type: "stage_failed", stage: "implement", reason: "x", head: "4".repeat(40) });
      expect(rescue.state).toMatchObject({ rescueRun: true, heldWork: [{ branch: "issue-1", head: "4".repeat(40), carried: "x" }] });
    });
    it("an implement failure without a head clears the carried entry; a postponement keeps it (spec 053 AC-3)", () => {
      const c = { branch: "issue-1", head: "a".repeat(40), carried: "timeout" };
      expect(transition(at("implement", { plan, heldWork: [c, specHeld] }), { type: "stage_failed", stage: "implement", reason: "result: invalid" }).state.heldWork).toEqual([specHeld]);
      expect(transition(at("implement", { plan, heldWork: [c] }), { type: "stage_failed", stage: "implement", reason: "429", postpone: true }).state.heldWork).toEqual([c]);
      const rescue = at("implement", { plan, rescueRun: true, rescues: 1, heldWork: [c] });
      expect(transition(rescue, { type: "stage_failed", stage: "implement", reason: "429", postpone: true }).state).toMatchObject({ stage: "waiting", rescueRun: true, heldWork: [c] });
      expect(transition(rescue, { type: "stage_failed", stage: "implement", reason: "stopped", head: "5".repeat(40) }).state).toMatchObject({ stage: "plan", heldWork: [] });
      const bound = transition(at("implement", { plan, heldWork: [c] }), { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } });
      expect(bound.state.heldWork).toEqual([]);
    });
    it("a head on a stage_failed of any other stage is an invalid event (spec 053 AC-1)", () => {
      for (const stage of ["plan", "fix", "review", "spec", "design", "question-check"] as const) {
        expect(() => transition(at(stage, { plan, pr: pr3, track: stage === "spec" ? "spec" : stage === "design" ? "design" : "issue", question: q, askingStage: "plan" }), { type: "stage_failed", stage, reason: "x", head: HEAD } as never), stage).toThrow(/^invalid event /);
      }
    });
    it("liveness expiry and a chain error clear every hold (spec 040 AC-4; escalations are covered by the table above)", () => {
      const both = [held[0], specHeld];
      for (const event of [{ type: "liveness_expired" }, { type: "chain_error", error: "x" }] as never[]) {
        expect(transition(at("spec", { track: "spec", specMode: "record", heldWork: both }), event).state.heldWork).toEqual([]);
      }
    });
    it("old records normalize (spec 040 AC-7)", () => {
      const base = { ...initialChainState(1) } as Record<string, unknown>;
      expect(normalizeChainState({ ...base, heldWork: undefined }).heldWork).toEqual([]);
      expect(normalizeChainState({ ...base, heldWork: null }).heldWork).toEqual([]);
      expect(normalizeChainState({ ...base, heldWork: held[0] }).heldWork).toEqual(held);
      expect(normalizeChainState({ ...base, heldWork: held }).heldWork).toEqual(held);
    });
    it("a claim's nested conversation state without closedWork normalizes to [] (spec 113 AC-6)", () => {
      const { closedWork: _c, ...next } = initialChainState(1) as unknown as Record<string, unknown>;
      const conversation = { next, decision: null };
      const n = normalizeChainState({ ...initialChainState(1), closedWork: undefined, conversation });
      expect(n.closedWork).toEqual([]);
      expect(n.conversation!.next.closedWork).toEqual([]);
    });
  });
  it("rebase_conflict is invalid in the spec stage and the question check", () => {
    expect(() => transition(at("spec", { track: "spec" }), { type: "rebase_conflict", detail: "x" })).toThrow(/^invalid event rebase_conflict /);
    expect(() => transition(at("question-check", { question: q, askingStage: "plan" }), { type: "rebase_conflict", detail: "x" })).toThrow(/^invalid event rebase_conflict /);
  });
});

describe("chain: a fix must resolve a pending rebase conflict (spec 024)", () => {
  const conflict = { type: "rebase_conflict" as const, detail: "CONFLICT (content): Merge conflict in a.ts" };
  const pending = () => transition(at("review", { plan, pr: pr3 }), conflict).state;

  it("a rebase conflict leaves a history entry carrying its detail (AC-5)", () => {
    expect(pending().history.at(-1)).toMatch(/^origin\/main conflicted before review[^\n]*:\n.*Merge conflict in a\.ts/s);
  });
  it("the abandonment comment explains itself: it quotes the conflict (AC-5)", () => {
    const s = at("review", { plan, pr: pr3, fixes: 2, conflictRounds: MAX_CONFLICT_ROUNDS, rescues: 1, replans: 1, specRevisions: 1 });
    const end = transition(s, conflict);
    expect(end.state.stage).toBe("abandoned");
    expect(end.actions.find((a) => a.type === "comment")).toMatchObject({ text: expect.stringContaining("Merge conflict in a.ts") });
  });
  it("the fix input asks for a merge of origin/main on every branch and forbids a rebase (spec 334 AC-1)", () => {
    const r = transition(at("review", { plan, pr: pr3 }), conflict);
    const fixInput = `origin/main conflicts with this branch:\n${conflict.detail}\n\n${CONFLICT_GUIDANCE_334}`;
    expect(r.state.pendingFixInput).toBe(fixInput);
    expect(r.actions).toContainEqual({ type: "run_stage", stage: "fix", attempt: 1, fixInput });
  });
  it("an unchanged head with a conflict pending spends a conflict round, not a fix, and the conflict fix runs again, told the real state (AC-3, 2026-11-22)", () => {
    const r = transition(pending(), fixOk(pr3.head_sha));
    expect(r.state).toMatchObject({ stage: "fix", fixes: 0, conflictRounds: 1, conflictPending: true, rescues: 0, rescueRun: false, pr: pr3 });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining(pr3.head_sha) }]);
    expect(r.state.pendingFixInput).toMatch(/unchanged/);
    expect(r.state.pendingFixInput).toMatch(/does not end/);
    expect(r.state.pendingFixInput).not.toMatch(/scheduler checks/);
    expect(r.state.pendingFixInput).toContain("Merge conflict in a.ts");
    expect(r.actions).toContainEqual(expect.objectContaining({ fixInput: expect.stringContaining(CONFLICT_GUIDANCE_334) }));
    expect(r.state.history.join("\n")).toMatch(/fix attempt 1: conflict still pending: .*unchanged/);
  });
  it("unchanged heads never touch the fix bound; at MAX_CONFLICT_ROUNDS the chain escalates as the fix loop does (AC-3, 2026-11-22)", () => {
    let s = { ...pending(), fixes: 2 };
    for (let i = 1; i < MAX_CONFLICT_ROUNDS; i++) {
      s = transition(s, fixOk(pr3.head_sha)).state;
      expect(s).toMatchObject({ stage: "fix", fixes: 2, conflictRounds: i, conflictPending: true, rescues: 0 });
    }
    const rescue = transition(s, fixOk(pr3.head_sha));
    expect(rescue.state).toMatchObject({ stage: "fix", conflictRounds: MAX_CONFLICT_ROUNDS, rescues: 1, rescueRun: true, rescueOn: "issue-1", fixes: 0, conflictPending: true });
    expect(rescue.state.history.join("\n")).toMatch(/conflict round limit reached \(20 conflict rounds\)/);
    const r = transition(rescue.state, fixOk(pr3.head_sha));
    expect(r.state).toMatchObject({ stage: "plan", replans: 1, pr: null, conflictPending: false, conflictRounds: 0, rescueRun: false, rescueOn: null });
    expect(types(r.actions)).toEqual(["close_pr", "run_stage"]);
  });
  it("a conflict at the cap escalates instead of running the conflict fix (2026-11-22)", () => {
    const r = transition(at("review", { plan, pr: pr3, conflictRounds: MAX_CONFLICT_ROUNDS }), conflict);
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, conflictPending: true });
    expect(r.state.history.at(-1)).toMatch(/conflict round limit reached/);
    const under = transition(at("review", { plan, pr: pr3, conflictRounds: MAX_CONFLICT_ROUNDS - 1 }), conflict);
    expect(under.state).toMatchObject({ stage: "fix", rescues: 0, rescueRun: false, conflictPending: true });
  });
  it("an unchanged head with no conflict pending is an ordinary fix (a fix told to change nothing and say so)", () => {
    const r = transition(at("fix", { plan, pr: pr3, pendingFixInput: "look" }), fixOk(pr3.head_sha));
    expect(r.state).toMatchObject({ stage: "verify", fixes: 1 });
  });
  it("a new head with a conflict pending is an ordinary fix", () => {
    const r = transition(pending(), fixOk("c".repeat(40)));
    expect(r.state).toMatchObject({ stage: "verify", fixes: 0, conflictRounds: 1, conflictPending: false, pendingFixInput: null, pr: { head_sha: "c".repeat(40) } });
  });
  it("an escalation from a fix with a conflict pending is still a question, not an unchanged head", () => {
    const r = transition(pending(), { type: "stage_ok", stage: "fix", result: { escalation: q } as never, head: pr3.head_sha });
    expect(r.state.stage).toBe("question-check");
  });
  it("conflict_gone ends the conflict with no agent run: a conflict round, not a fix, is spent and verify runs (AC-4)", () => {
    const r = transition(pending(), { type: "conflict_gone" });
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({ stage: "verify", fixes: 0, conflictRounds: 1, conflictPending: false, pendingFixInput: null, rescueRun: false });
    expect(r.state.history.at(-1)).toMatch(/conflict is gone/);
  });
  it("conflict_gone clears a rescue flag without giving the rescue back (AC-4)", () => {
    const s = transition(at("review", { plan, pr: pr3, fixes: 2, rescues: 1, rescueOn: "issue-1" }), conflict).state;
    expect(s.rescueRun).toBe(true);
    expect(transition(s, { type: "conflict_gone" }).state).toMatchObject({ stage: "verify", rescueRun: false, rescues: 1, rescueOn: "issue-1" });
  });
  it("conflict_gone with an answer still to record runs the fix for it, without the conflict (AC-4)", () => {
    const s = { ...pending(), recordAnswer: true, recordIds: [5], recordKind: "technical" as const, answer: "Question #5: yes" };
    const r = transition(s, { type: "conflict_gone" });
    expect(r.state).toMatchObject({ stage: "fix", conflictPending: false, fixes: 0, conflictRounds: 1, recordAnswer: true });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringMatching(/conflict is gone/) }]);
  });
  it("conflict_gone is invalid outside a fix with a conflict pending", () => {
    expect(() => transition(at("fix", { pr: pr3 }), { type: "conflict_gone" })).toThrow(/^invalid event conflict_gone/);
    expect(() => transition(at("review", { pr: pr3, conflictPending: true }), { type: "conflict_gone" })).toThrow(/^invalid event conflict_gone/);
  });

  /** Drives the chain with every review blocked by a conflict; `atFix` is what each conflict-pending fix ends in. */
  function driveToEnd(atFix: (s: ChainState) => ChainEvent, over: Partial<ChainState> = {}): { state: ChainState; steps: number } {
    let state = at("review", { plan, pr: pr3, ...over });
    let steps = 0;
    while (!["done", "released", "abandoned", "paused"].includes(state.stage)) {
      if (++steps > 2000) throw new Error(`no end: stage ${state.stage}, history ${state.history.join("|")}`);
      const event: ChainEvent = state.stage === "review" ? conflict
        : state.stage === "fix" ? atFix(state)
          : state.stage === "verify" ? { type: "checks", status: "green", sensitive: false, at: AT }
            : state.stage === "plan" ? { type: "stage_ok", stage: "plan", result: plan }
              : state.stage === "implement" ? { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } }
                : state.stage === "spec" ? { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }
                  : (() => { throw new Error(`unscripted stage ${state.stage}`); })();
      state = transition(state, event).state;
    }
    return { state, steps };
  }

  it("terminates within the bounds when every fix returns the unchanged head", () => {
    const { state } = driveToEnd((s) => fixOk(s.pr!.head_sha));
    expect(state).toMatchObject({ stage: "abandoned", rescues: 1, replans: 1, specRevisions: 1, specRescues: 2 });
    expect(state.history.join("\n")).toMatch(/conflict round limit reached \(\d+ conflict rounds\): conflict still pending/);
  });
  it("terminates within the bounds when a fix owing work finds the conflict gone and main moves into a new one before it runs (AC-4)", () => {
    const { state } = driveToEnd((s) => (s.conflictPending ? { type: "conflict_gone" } : conflict), { recordAnswer: true, recordIds: [5], recordKind: "technical", answer: "Question #5: yes" });
    expect(state).toMatchObject({ stage: "abandoned", rescues: 1, replans: 1, specRevisions: 1, specRescues: 2 });
  });
  it("terminates within the bounds when every fix finds the conflict gone and the next review finds it back", () => {
    const { state } = driveToEnd(() => ({ type: "conflict_gone" }));
    expect(state).toMatchObject({ stage: "abandoned", rescues: 1, replans: 1, specRevisions: 1, specRescues: 2, fixes: 0 });
  });
});

describe("chain: the design track (spec 029)", () => {
  const designed: DesignResult = {
    verdict: "designed", spec_path: "specs/010-x/spec.md", pr_number: 9, head_sha: "d".repeat(40),
    screens: [{ name: "home", stories: ["home--default"], renders: ["a.png", "a.mobile.png", "a.tablet.png"] }],
  };
  const designOk = (scope: { ok: true } | { ok: false; violations: string[] }, result: DesignResult = designed): ChainEvent => ({ type: "stage_ok", stage: "design", result, scope, head: "d".repeat(40) });
  const gateFails = { type: "merge_result" as const, status: "merged" as const, specGate: { ok: false as const, gate: "ui-design" as const, reason: "missing home.tablet.png" } };

  it("a claim with a design problem runs the design stage on the design track, not plan", () => {
    const s = initialChainState(1, null, null, "missing home.png");
    expect(s.designProblem).toBe("missing home.png");
    const r = transition(s, { type: "start" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "design", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "design", track: "design" });
    expect(branchOf(r.state)).toBe("design-1");
    expect(transition(initialChainState(1), { type: "start" }).state.stage).toBe("plan");
    expect(transition(initialChainState(1, "no spec", null, "x"), { type: "start" }).state.stage).toBe("spec");
  });
  it("a designed result with a clean scope goes to verify with the PR bound", () => {
    const r = transition(at("design", { track: "design" }), designOk({ ok: true }));
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({ stage: "verify", track: "design", pr: pr9, fixes: 0, scopeViolations: 0 });
  });
  it("a scope violation goes to one fix and the second escalates (AC-2)", () => {
    const r1 = transition(at("design", { track: "design" }), designOk({ ok: false, violations: ["docs/x.md: outside design PR scope"] }));
    expect(r1.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("design PR's scope") }]);
    expect(r1.state).toMatchObject({ stage: "fix", track: "design", scopeViolations: 1 });
    const r2 = transition(r1.state, { type: "stage_ok", stage: "fix", result: { head_sha: "c".repeat(40), addressed: [0] }, scope: { ok: false, violations: ["tools/a.ts: outside design PR scope"] } });
    expect(r2.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, track: "design" });
  });
  it("request_changes on the design PR runs fix; approve and green checks merge it", () => {
    const review = transition(at("review", { track: "design", pr: pr9 }), { type: "stage_ok", stage: "review", result: changes, security: false });
    expect(review.actions[0]).toMatchObject({ type: "run_stage", stage: "fix" });
    expect(review.state.track).toBe("design");
    const ok = transition(at("review", { track: "design", pr: pr9 }), { type: "stage_ok", stage: "review", result: approve, security: false });
    expect(ok.actions).toEqual([{ type: "merge" }]);
  });
  it("a merge with a passing gate deletes design-<n> and runs plan with fresh counters and held work", () => {
    const held = [{ branch: "issue-1", head: "a".repeat(40) }];
    const r = transition(at("merge", { track: "design", pr: pr9, fixes: 2, scopeViolations: 1, designProblem: "x", designRevisions: 1, heldWork: held }), { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(r.actions).toEqual([{ type: "delete_branch", branch: "design-1" }, { type: "run_stage", stage: "plan", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "plan", track: "issue", pr: null, plan: null, fixes: 0, scopeViolations: 0, designProblem: null, heldWork: held });
  });
  it("a gate that still fails reruns the design once, then the spec agent revises with the design history (AC-4)", () => {
    const first = transition(at("merge", { track: "design", pr: pr9 }), gateFails);
    expect(first.actions).toEqual([{ type: "delete_branch", branch: "design-1" }, { type: "run_stage", stage: "design", attempt: 1 }]);
    expect(first.state).toMatchObject({ stage: "design", track: "design", designProblem: "missing home.tablet.png", designRevisions: 1, pr: null });
    const second = transition({ ...first.state, stage: "merge", pr: pr9 }, gateFails);
    expect(second.actions[0]).toEqual({ type: "delete_branch", branch: "design-1" });
    expect(second.actions[1]).toEqual({ type: "run_stage", stage: "spec", attempt: 1 });
    expect(second.state).toMatchObject({ stage: "spec", track: "spec", specMode: "revise", specRevisions: 1, pr: null });
    expect(second.state.specProblem).toContain("the design stage could not satisfy the UI design section: missing home.tablet.png");
    expect(second.state.specProblem).toContain("UI-design gate still fails");
  });
  describe("held work on the design track (spec 155 AC-4)", () => {
    const both = [{ branch: "issue-1", head: "a".repeat(40) }, { branch: "design-1", head: "b".repeat(40) }];
    const failed = { type: "stage_failed", stage: "design", reason: "boom" } as const;
    it("the design stage's second failure (the rescue) leaves the issue-1 hold", () => {
      const r = transition(at("design", { track: "design", heldWork: both, implementFailures: 0, planFailures: 0, attempt: 2 }), failed);
      expect(r.state.rescues).toBe(1);
      expect(r.state.heldWork).toEqual([both[0]]);
    });
    it("the rescued design run's one failure (the spec revision: a rescue run is not retried) leaves the issue-1 hold", () => {
      const r = transition(at("design", { track: "design", rescues: 1, rescueRun: true, heldWork: both, attempt: 1 }), failed);
      expect(r.state).toMatchObject({ stage: "spec", specMode: "revise", specRevisions: 1 });
      expect(r.state.heldWork).toEqual([both[0]]);
    });
    it("a design PR merge with the gate failing at the design-revision bound leaves the issue-1 hold", () => {
      const r = transition(at("merge", { track: "design", pr: pr9, heldWork: both }), gateFails, { designRevisions: 1 });
      expect(r.state).toMatchObject({ stage: "spec", specMode: "revise" });
      expect(r.state.heldWork).toEqual([both[0]]);
    });
    it("with the spec revisions used, the abandonment leaves nothing", () => {
      const r = transition(at("merge", { track: "design", pr: pr9, heldWork: both, specRevisions: 2 }), gateFails, { designRevisions: 1 });
      expect(r.state.stage).toBe("abandoned");
      expect(r.state.heldWork).toEqual([]);
    });
  });
  it("the bound honours transition's bounds parameter", () => {
    const r = transition(at("merge", { track: "design", pr: pr9 }), gateFails, { designRevisions: 4 });
    expect(r.state).toMatchObject({ stage: "design", designRevisions: 1 });
    const r1 = transition(at("merge", { track: "design", pr: pr9 }), gateFails, { designRevisions: 1 });
    expect(r1.state).toMatchObject({ stage: "spec", specMode: "revise" });
  });
  it("revise exhausted abandons the issue", () => {
    const r = transition(at("merge", { track: "design", pr: pr9, designRevisions: 1, specRevisions: 1 }), gateFails);
    expect(r.state.stage).toBe("abandoned");
  });
  it("a design question pauses via the question check with askingStage design", () => {
    const r = transition(at("design", { track: "design" }), { type: "stage_ok", stage: "design", result: { verdict: "question", question: qProduct }, head: "d".repeat(40) });
    expect(r.state).toMatchObject({ stage: "question-check", askingStage: "design", heldWork: [{ branch: "design-1", head: "d".repeat(40) }] });
    const paused = transition(r.state, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } });
    expect(paused.actions[0]).toMatchObject({ type: "pause", asking: "design" });
  });
  it("a design stage failure retries once, then escalates with one rescue", () => {
    const f1 = transition(at("design", { track: "design" }), { type: "stage_failed", stage: "design", reason: "boom" });
    expect(f1.state).toMatchObject({ stage: "design", attempt: 2 });
    const f2 = transition(f1.state, { type: "stage_failed", stage: "design", reason: "boom" });
    expect(f2.state).toMatchObject({ stage: "design", rescueRun: true, rescues: 1 });
  });
  it("defaults the new fields on a state written before spec 029", () => {
    const { designProblem: _a, designRevisions: _b, ...old } = initialChainState(3);
    expect(normalizeChainState(old)).toMatchObject({ designProblem: null, designRevisions: 0 });
    expect(ledgerOf({ ...old, designRevisions: undefined } as never)).not.toHaveProperty("designRevisions");
    expect(ledgerOf({ ...old, designRevisions: 2 } as never).designRevisions).toBe(2);
    expect(initialChainState(3, null, ledgerOf({ ...old, designRevisions: 2 } as never)).designRevisions).toBe(2);
  });
});

describe("spec 060: a failed check outside the PR's scope waits for main", () => {
  const sha = "9".repeat(40);
  const failedLog = "test\nFAIL tools/design-stage/test/render.test.ts\nError: no chromium";
  const verifying = (track: "issue" | "spec" | "design", over: Partial<ChainState> = {}) => at("verify", { track, pr: pr8, ...over });
  const failedEvent = (over: Partial<Extract<ChainEvent, { type: "checks" }>> = {}): ChainEvent => ({ type: "checks", status: "failed", log: failedLog, sensitive: false, at: AT, failedId: 41, ...over });

  /** Spec 424 AC-4: the issue track re-runs a failed check once per head first; these cases start after that re-run. */
  const reran = (pr: { head_sha: string }, check = "test") => ({ checkReruns: { head: pr.head_sha, checks: [check] } });

  it("AC-2: main red on the same check blocks a spec or design PR without a fix, with finding, comment and block in order, and no notification (spec 282 AC-1)", () => {
    for (const track of ["spec", "design"] as const) {
      const r = transition(verifying(track), failedEvent({ main: { sha, failed: ["test"] } }));
      expect(r.state).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 0, rescues: 0, blocked: { on: { kind: "main_green", check: "test", main_sha: sha }, check: "test", blocks: 1 } });
      expect(types(r.actions)).toEqual(["finding", "comment", "block"]);
      expect(r.actions[0]).toMatchObject({ type: "finding", finding: { what: `required check test fails on a ${track} PR for a cause outside its scope`, where: `origin/main ${sha}`, noticed_how: `verify of PR #8 on the ${track} track`, stops_pipeline: true } });
      expect(r.actions[1]).toMatchObject({ text: expect.not.stringContaining("@") });
      expect(r.actions[2]).toEqual({ type: "block", condition: { kind: "main_green", check: "test", main_sha: sha } });
      expect(r.state.history.slice(-2)).toEqual([expect.stringContaining("A required check failed:\ntest\nFAIL"), `check test also fails on origin/main ${sha}; blocked until main is green on it`]);
    }
  });

  it("spec 404 AC-2, AC-5: main red on the same check blocks an implementation PR, changing only blocks, with the issue track's texts", () => {
    const before = verifying("issue", { pr: pr3, ...reran(pr3) });
    const r = transition(before, failedEvent({ main: { sha, failed: ["test"] } }));
    expect(r.state).toMatchObject({ stage: "blocked", fixes: before.fixes, rescues: before.rescues, replans: before.replans, specRevisions: before.specRevisions, attempt: before.attempt, blocked: { on: { kind: "main_green", check: "test", main_sha: sha }, blocks: 1 } });
    expect(types(r.actions)).toEqual(["finding", "comment", "block"]);
    expect(r.actions[0]).toMatchObject({ finding: { what: "required check test fails on origin/main and on an implementation PR", where: `origin/main ${sha}`, noticed_how: "verify of PR #3 on the issue track", stops_pipeline: true } });
    const text = (r.actions[1] as { text: string }).text;
    expect(text).toBe(`The required check \`test\` fails on this implementation PR and on origin/main ${sha} too, so the chain spends no fix on it. The PR stays open on its branch; the chain waits for check test to be green on origin/main, then rebases the PR and verifies again. The failure on main has been filed as a finding.`);
    expect(text).not.toContain("@");
    expect(r.state.history.at(-1)).toBe(`check test also fails on origin/main ${sha}; blocked until main is green on it`);
  });

  it("spec 404 AC-4: the issue track with no main, or main green, fixes at once with no re-run", () => {
    for (const main of [undefined, { sha, failed: [] }, { sha, failed: ["lint"] }]) {
      const before = verifying("issue", { pr: pr3, ...reran(pr3) });
      const r = transition(before, failedEvent({ ...(main ? { main } : {}), failedId: 41 }));
      expect(r.state.stage).toBe("fix");
      expect(r.state.checkRerun).toBe(before.checkRerun);
      expect(types(r.actions)).not.toContain("rerun_check");
      expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${failedLog}` });
      expect(r.state.history.slice(before.history.length)).toEqual([expect.stringContaining("A required check failed:\ntest\nFAIL")]);
    }
  });

  it("spec 404 AC-7: unblocked by stops_pipeline resumes with rebase_push and verify, keeping blocks, with its history line", () => {
    const last = transition(verifying("issue", { pr: pr3, ...reran(pr3) }), failedEvent({ main: { sha, failed: ["test"] } })).state;
    const r = transition(last, { type: "unblocked", main_sha: "8".repeat(40), by: "stops_pipeline" });
    expect(r.state).toMatchObject({ stage: "verify", blocked: { blocks: 1 } });
    expect(types(r.actions)).toEqual(["rebase_push", "verify"]);
    expect(r.state.history.at(-1)).toBe(`block ended: this issue carries the stops-pipeline label, so its own fix is to clear the check; verifying again on origin/main ${"8".repeat(40)}`);
  });

  it("spec 404 AC-6: on the issue track a stale or pending main result is retested or waited for, then the fix runs without a re-run", () => {
    const stale = transition(verifying("issue", { pr: pr3, ...reran(pr3) }), failedEvent({ main: { sha, failed: [], stale: ["test"] } }));
    expect(types(stale.actions)).toEqual(["retest_main", "wait"]);
    expect(stale.state.mainRetest).toEqual({ asked: sha, since: AT });
    const again = transition(stale.state, failedEvent({ main: { sha, failed: [], stale: ["test"] } }));
    expect(again.state.stage).toBe("fix");
    expect(types(again.actions)).not.toContain("rerun_check");
    const pend = transition(verifying("issue", { pr: pr3, ...reran(pr3) }), failedEvent({ main: { sha, failed: [], pending: ["test"] } }));
    expect(types(pend.actions)).toEqual(["wait"]);
    expect(pend.state.mainRetest).toEqual({ asked: null, since: AT });
    const red = transition(pend.state, failedEvent({ main: { sha, failed: ["test"] } }));
    expect(red.state.stage).toBe("blocked");
    const bound = { blocked: { on: null, since: null, check: null, main_sha: null, blocks: MAX_BLOCKS } };
    const atBound = transition(verifying("issue", { pr: pr3, ...bound, ...reran(pr3) }), failedEvent({ main: { sha, failed: [], pending: ["test"] } }));
    expect(atBound.state.stage).toBe("fix");
  });

  it("spec 404 AC-6: mainRetest is cleared by an implement stage_ok and by a fix with a new head on the issue track", () => {
    const s = verifying("issue", { pr: pr3, stage: "fix", pendingFixInput: "x", mainRetest: { asked: sha, since: AT } });
    const fixed = transition(s, { type: "stage_ok", stage: "fix", result: { verdict: "fixed", head_sha: "a".repeat(40), summary: "s" }, scope: { ok: true }, mainSha: sha } as unknown as ChainEvent);
    expect(fixed.state.mainRetest).toBeNull();
    const same = transition(s, { type: "stage_ok", stage: "fix", result: { verdict: "fixed", head_sha: pr3.head_sha, summary: "s" }, scope: { ok: true }, mainSha: sha } as unknown as ChainEvent);
    expect(same.state.mainRetest).toEqual({ asked: sha, since: AT });
    const implemented = transition(verifying("issue", { pr: pr3, stage: "implement", mainRetest: { asked: sha, since: AT } }), { type: "stage_ok", stage: "implement", result: { ...impl, head_sha: "b".repeat(40) }, scope: { ok: true }, mainSha: sha } as unknown as ChainEvent);
    expect(implemented.state.mainRetest).toBeNull();
  });

  const spent = (blocks: number) => ({ blocked: { on: null, since: null, check: null, main_sha: null, blocks } });
  const red = { main: { sha, failed: ["test"] } };
  const boundLine = `check test also fails on origin/main ${sha}; block bound reached (${MAX_BLOCKS} blocks), so the fix runs`;
  const noBlock = (actions: { type: string }[]) => {
    for (const t of ["finding", "comment", "notify", "block"]) expect(actions.map((a) => a.type)).not.toContain(t);
  };

  it("spec 126 AC-1: at MAX_BLOCKS a check also red on main takes the one re-run, not a block", () => {
    for (const track of ["spec", "design"] as const) {
      const r = transition(verifying(track, spent(MAX_BLOCKS)), failedEvent(red));
      expect(r.state).toMatchObject({ stage: "verify", checkRerun: pr8.head_sha, fixes: 0, blocked: { blocks: MAX_BLOCKS } });
      expect(r.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: 60 }]);
      expect(r.state.history.at(-1)).toBe("check test failed; re-run requested once");
    }
  });

  it("spec 126 AC-1: at or past MAX_BLOCKS, with the re-run spent or impossible, the fix runs and the history says why", () => {
    for (const track of ["spec", "design"] as const) {
      for (const [blocks, over, event] of [
        [MAX_BLOCKS, { checkRerun: pr8.head_sha }, failedEvent(red)],
        [MAX_BLOCKS, {}, failedEvent({ ...red, failedId: undefined })],
        [MAX_BLOCKS + 1, { checkRerun: pr8.head_sha }, failedEvent(red)],
      ] as const) {
        const r = transition(verifying(track, { ...spent(blocks), ...over }), event);
        expect(r.state).toMatchObject({ stage: "fix", blocked: { blocks } });
        expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${failedLog}` });
        noBlock(r.actions);
        expect(r.state.history.slice(-2)).toEqual([expect.stringContaining("A required check failed:\ntest\nFAIL"), boundLine]);
        // Counted as any fix: the same as a failure that is not red on main.
        expect(r.state.fixes).toBe(transition(verifying(track, { ...spent(blocks), ...over }), failedEvent({ failedId: undefined })).state.fixes);
      }
    }
  });

  it("spec 126 AC-2: the block at MAX_BLOCKS - 1 is the last; after the resume the same failure takes the re-run", () => {
    for (const track of ["spec", "design"] as const) {
      const last = transition(verifying(track, spent(MAX_BLOCKS - 1)), failedEvent(red));
      expect(last.state).toMatchObject({ stage: "blocked", blocked: { blocks: MAX_BLOCKS } });
      expect(types(last.actions)).toEqual(["finding", "comment", "block"]);
      expect(last.state.history.at(-1)).toBe(`check test also fails on origin/main ${sha}; blocked until main is green on it`);
      const resumed = transition(last.state, { type: "unblocked", main_sha: "8".repeat(40) }).state;
      const next = transition(resumed, failedEvent(red));
      expect(next.state).toMatchObject({ stage: "verify", blocked: { blocks: MAX_BLOCKS } });
      expect(types(next.actions)).toEqual(["rerun_check", "wait"]);
    }
  });

  it("spec 404 AC-3: the issue track at MAX_BLOCKS fixes, with the bound line and no block", () => {
    const r = transition(verifying("issue", { pr: pr3, ...spent(MAX_BLOCKS), ...reran(pr3) }), failedEvent(red));
    expect(r.state).toMatchObject({ stage: "fix", blocked: { blocks: MAX_BLOCKS } });
    expect(r.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${failedLog}` });
    noBlock(r.actions);
    expect(r.state.history.at(-1)).toBe(boundLine);
  });

  it("AC-3: the first failure on a head re-requests the check once, the second goes to the fix with the whole excerpt, a new head clears it", () => {
    const first = transition(verifying("spec"), failedEvent({ main: { sha, failed: [] } }));
    expect(first.state).toMatchObject({ stage: "verify", checkRerun: pr8.head_sha, fixes: 0 });
    expect(first.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: 60 }]);
    expect(first.state.history.at(-1)).toBe("check test failed; re-run requested once");
    const second = transition(first.state, failedEvent({ main: { sha, failed: [] } }));
    expect(second.state.stage).toBe("fix");
    expect(second.actions[0]).toMatchObject({ type: "run_stage", stage: "fix", fixInput: `A required check failed:\n${failedLog}` });
    const pushed = transition(second.state, fixOk("c".repeat(40)));
    expect(pushed.state.checkRerun).toBeNull();
    // Spec 101 AC-3 as amended by spec 566 AC-2: a fix that changes nothing keeps the once-per-head record and asks for one
    // more re-run before it is judged; the next failure after that goes straight to a fix.
    const unchanged = transition(second.state, fixOk(pr8.head_sha));
    expect(unchanged.actions).toEqual([{ type: "rerun_check", id: 41 }, { type: "wait", seconds: 60 }]);
    expect(unchanged.state.checkRerun).toBe(pr8.head_sha);
    const again = transition(unchanged.state, failedEvent({ main: { sha, failed: [] } }));
    expect(again.state.stage).toBe("fix");
    expect(again.actions.map((a) => a.type)).not.toContain("rerun_check");
    expect(again.state.history.filter((h) => h.endsWith("re-run requested once"))).toHaveLength(1);
  });

  it("AC-3: without a failed run id (or on the issue track) there is no re-run", () => {
    expect(transition(verifying("spec"), failedEvent({ failedId: undefined })).state.stage).toBe("fix");
    expect(transition(verifying("issue", { pr: pr3, ...reran(pr3) }), failedEvent()).state.stage).toBe("fix");
    // Spec 424 AC-4: the issue track has one, before any fix.
    expect(types(transition(verifying("issue", { pr: pr3 }), failedEvent()).actions)).toEqual(["rerun_check", "wait"]);
  });

  const verdict = (over: Partial<{ head_sha: string; paths: string[] }> = {}, extra: Partial<Extract<ChainEvent, { type: "stage_ok" }>> = {}): ChainEvent => ({
    type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: sha, outOfScope: { ok: true },
    result: { head_sha: over.head_sha ?? pr8.head_sha, addressed: [], out_of_scope: { cause: "chromium is missing on the runner", paths: over.paths ?? [".github/workflows/ci.yml"] } },
    ...extra,
  } as ChainEvent);
  const fixing = (track: "issue" | "spec" | "design", over: Partial<ChainState> = {}) => at("fix", { track, pr: track === "issue" ? pr3 : pr8, fixes: 1, rescueRun: true, rescueFirstRun: true, pendingFixInput: "A required check failed:\ntest\nFAIL x", ...over });

  it("AC-6 (amended by spec 101 AC-5): a valid verdict blocks, returning the fixes and the rescue it spent", () => {
    const r = transition(fixing("spec", { specRescues: 1 }), verdict());
    expect(r.state).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 0, rescueRun: false, blocked: { on: { kind: "paths", paths: [".github/workflows/ci.yml"], main_sha: sha }, blocks: 1 } });
    expect(r.state.history.slice(-2)).toEqual(["fix: cause outside the PR's scope: chromium is missing on the runner (paths: .github/workflows/ci.yml)", "block: returned 1 fixes and the rescue spent on main's failure"]);
    expect(types(r.actions)).toEqual(["finding", "comment", "block"]);
    expect(r.actions[0]).toMatchObject({ finding: { where: ".github/workflows/ci.yml", evidence: expect.stringContaining("chromium is missing") } });
  });

  it("spec 229 AC-2: the block action carries the fix verdict's cause", () => {
    const r = transition(fixing("spec"), verdict());
    expect(r.actions.find((x) => x.type === "block")).toEqual({ type: "block", condition: { kind: "paths", paths: [".github/workflows/ci.yml"], main_sha: sha, source: "fix" }, cause: "chromium is missing on the runner" });
  });

  it("AC-6: the verdict is ignored on the issue track, on a changed head and for an in-scope path, and applied as a fix", () => {
    const issue = transition(fixing("issue"), verdict({ head_sha: "a".repeat(40) }, { outOfScope: { ok: false, reason: "the issue track's fix may change any file in the plan's scope" } }));
    expect(issue.state).toMatchObject({ stage: "verify", fixes: 2 });
    expect(issue.state.history.some((h) => h.startsWith("out_of_scope ignored: "))).toBe(true);
    const changed = transition(fixing("spec"), verdict({ head_sha: "a".repeat(40) }));
    expect(changed.state).toMatchObject({ stage: "verify", fixes: 2, pr: { head_sha: "a".repeat(40) } });
    expect(changed.state.history.at(-1)).toBe("out_of_scope ignored: the fix changed the head");
    const inside = transition(fixing("spec"), verdict({}, { outOfScope: { ok: false, reason: "specs/010-x/spec.md is inside the PR's scope" } }));
    expect(inside.state).toMatchObject({ stage: "verify", fixes: 2 });
    expect(inside.state.history.at(-1)).toBe("out_of_scope ignored: specs/010-x/spec.md is inside the PR's scope");
  });

  it("AC-6: the verdict is ignored when the unchanged head violates the scope or the fix is not for a failed check", () => {
    const bad = transition(fixing("spec"), verdict({}, { scope: { ok: false, violations: ["docs/charter.md"] } }));
    expect(bad.state.stage).not.toBe("blocked");
    expect(bad.state.history).toContain("out_of_scope ignored: the unchanged head's diff violates the scope");
    const other = transition(fixing("spec", { pendingFixInput: "Diff touches files outside the plan's file scope:\n- x" }), verdict());
    expect(other.state.stage).not.toBe("blocked");
    expect(other.state.history).toContain("out_of_scope ignored: the fix is not for a failed required check");
  });

  it("AC-6: at MAX_BLOCKS the verdict is a fix that changed nothing", () => {
    const r = transition(fixing("spec", { blocked: { on: null, since: null, check: null, main_sha: null, blocks: MAX_BLOCKS } }), verdict());
    expect(r.state).toMatchObject({ stage: "verify", fixes: 2 });
    expect(r.state.history.at(-1)).toBe("block bound reached");
  });

  it("AC-8, AC-9 (amended by spec 101 AC-5): unblocked verifies again after a rebase push with the returned counters and the block count", () => {
    const blocked = transition(fixing("spec", { specRescues: 1 }), verdict()).state;
    const r = transition(blocked, { type: "unblocked", main_sha: "8".repeat(40) });
    expect(r.state).toMatchObject({ stage: "verify", checkRerun: null, approvals: null, refusal: null, fixes: 0, specRescues: 0, rescues: 0, replans: 0, specRevisions: 0, attempt: 1, pr: pr8, blocked: { on: null, blocks: 1 } });
    expect(r.actions).toEqual([{ type: "rebase_push" }, { type: "verify" }]);
    // The next failure takes the same steps again: a re-run first.
    expect(transition(r.state, failedEvent()).actions[0]).toEqual({ type: "rerun_check", id: 41 });
  });

  it("a blocked chain leaves only by unblocked, and its block count is in the ledger", () => {
    const blocked = transition(verifying("spec"), failedEvent({ main: { sha, failed: ["test"] } })).state;
    expect(() => transition(blocked, { type: "liveness_expired" })).toThrow(/invalid event/);
    expect(() => transition(blocked, { type: "checks", status: "green", sensitive: false, at: AT })).toThrow(/invalid event/);
    expect(ledgerOf(blocked)).toMatchObject({ blocks: 1 });
    expect(ledgerOf(verifying("spec"))).not.toHaveProperty("blocks");
    const seeded = initialChainState(1, null, ledgerOf(blocked));
    expect(seeded.blocked).toEqual({ on: null, since: null, check: null, main_sha: null, blocks: 1 });
    expect(initialChainState(1).blocked).toBeNull();
    expect(normalizeChainState({ issue: 1 })).toMatchObject({ checkRerun: null, blocked: null });
  });

  it("the state with a block validates against the claim and ledger schemas", () => {
    const blocked = transition(fixing("spec"), verdict()).state;
    const claim = { issue: 1, state: blocked, worktree: "/w", started_at: AT, last_activity_at: AT, run_id: null };
    expect(validate("claim", claim)).toEqual({ ok: true });
    expect(validate("claim", { ...claim, pendingEvent: { type: "unblocked", main_sha: sha } })).toEqual({ ok: true });
    expect(validate("claim", { ...claim, pendingEvent: { type: "rebase_conflict", detail: "CONFLICT" } })).toEqual({ ok: true });
    expect(validate("escalation-ledger", ledgerOf(blocked))).toEqual({ ok: true });
  });
});

describe("spec 101: an out-of-scope failure costs the issue nothing", () => {
  const sha = "9".repeat(40);
  const failedLog = "test\nFAIL tools/scheduler/test/loop.test.ts";
  const FAILED = "A required check failed:\ntest\nFAIL x";
  const fixing = (track: "issue" | "spec" | "design", over: Partial<ChainState> = {}) => at("fix", { track, pr: track === "issue" ? pr3 : pr8, fixes: 1, rescueRun: false, pendingFixInput: FAILED, ...over });
  const verdictEvent = (): ChainEvent => ({ type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: sha, outOfScope: { ok: true }, result: { head_sha: pr8.head_sha, addressed: [], out_of_scope: { cause: "c", paths: ["tools/scheduler/test/loop.test.ts"] } } } as ChainEvent);
  const finding = (head = pr8.head_sha): ChainEvent => ({ type: "stage_ok", stage: "fix", scope: { ok: true }, result: { head_sha: head, addressed: [] } } as ChainEvent);

  it("AC-4: a fix for a failed check that returns the head unchanged without a verdict is noted and flagged; still counted", () => {
    for (const track of ["spec", "design"] as const) {
      const r = transition(fixing(track), finding());
      expect(r.state).toMatchObject({ stage: "verify", fixes: 2, unchangedWithoutVerdict: true });
      expect(r.state.history).toContain("fix returned the head unchanged without a verdict");
      // A new head clears it.
      expect(transition(fixing(track, { unchangedWithoutVerdict: true }), finding("b".repeat(40))).state.unchangedWithoutVerdict).toBe(false);
    }
  });

  it("AC-4: not on the issue track, not when out_of_scope is present, not for a fix that is not for a failed check", () => {
    expect(transition(fixing("issue"), finding()).state.unchangedWithoutVerdict).toBe(false);
    const ignored = transition(fixing("spec"), { ...verdictEvent(), outOfScope: { ok: false, reason: "inside" } } as ChainEvent);
    expect(ignored.state.unchangedWithoutVerdict).toBe(false);
    expect(ignored.state.history).not.toContain("fix returned the head unchanged without a verdict");
    expect(transition(fixing("spec", { pendingFixInput: "Diff touches files outside the plan's file scope:\n- x" }), finding()).state.unchangedWithoutVerdict).toBe(false);
  });

  it("AC-5: the design track returns its rescue; a verdict from a plain fix returns only the fixes", () => {
    const d = transition(fixing("design", { rescues: 1, rescueRun: true, rescueFirstRun: true }), verdictEvent());
    expect(d.state).toMatchObject({ stage: "blocked", fixes: 0, rescues: 0, specRescues: 0 });
    expect(d.state.history.at(-1)).toBe("block: returned 1 fixes and the rescue spent on main's failure");
    const plain = transition(fixing("spec", { specRescues: 1, fixes: 2 }), verdictEvent());
    expect(plain.state).toMatchObject({ stage: "blocked", fixes: 0, specRescues: 1 });
    expect(plain.state.history.at(-1)).toBe("block: returned 2 fixes");
    const zero = transition(fixing("spec", { specRescues: 0, rescueRun: true, rescueFirstRun: true }), verdictEvent());
    expect(zero.state.specRescues).toBe(0);
  });

  it("AC-5: the main_green block returns nothing; at MAX_BLOCKS nothing is returned", () => {
    const r = transition(at("verify", { track: "spec", pr: pr8, fixes: 1, specRescues: 1 }), { type: "checks", status: "failed", log: failedLog, sensitive: false, at: AT, failedId: 41, main: { sha, failed: ["test"] } });
    expect(r.state).toMatchObject({ stage: "blocked", fixes: 1, specRescues: 1 });
    const max = transition(fixing("spec", { specRescues: 1, rescueRun: true, rescueFirstRun: true, blocked: { on: null, since: null, check: null, main_sha: null, blocks: MAX_BLOCKS } }), verdictEvent());
    expect(max.state).toMatchObject({ stage: "verify", fixes: 2, specRescues: 1 });
  });

  it("AC-5: the abandonment comment's bounds line reads the returned counts", () => {
    const blocked = transition(fixing("spec", { specRescues: 1, rescueRun: true, rescueFirstRun: true }), verdictEvent()).state;
    const r = transition(transition(blocked, { type: "unblocked", main_sha: sha }).state, { type: "rebase_conflict", detail: "CONFLICT" });
    expect(r.state).toMatchObject({ stage: "fix", fixes: 0, specRescues: 0 });
    expect(ledgerOf(blocked)).toMatchObject({ specRescues: 0, blocks: 1 });

    // Spec 193: from the block, the chain reaches abandonment and the comment's bounds line reads the returned counts.
    let s = transition(blocked, { type: "unblocked", main_sha: sha }).state;
    s = transition(s, { type: "checks", status: "failed", log: "FAIL x.test.ts", sensitive: false, at: AT }).state;
    expect(s.stage).toBe("fix");
    const fail = (st: typeof s) => transition(st, { type: "stage_failed", stage: "fix", reason: "boom" });
    const first = fail(s);
    expect(first.state).toMatchObject({ stage: "fix", specRescues: 1 });
    const second = fail(first.state);
    expect(second.state).toMatchObject({ stage: "fix", specRescues: MAX_SPEC_RESCUES });
    const last = fail(second.state);
    expect(last.state.stage).toBe("abandoned");
    const comment = last.actions.find((a) => a.type === "comment");
    if (comment?.type !== "comment") throw new Error("no comment action");
    const lines = comment.text.split("\n").filter((l) => l.startsWith("Bounds hit: "));
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(line.startsWith("Bounds hit: fix 0/")).toBe(true);
    expect(line).toContain(`spec-track rescue ${MAX_SPEC_RESCUES}/${MAX_SPEC_RESCUES}`);
    expect(line).toContain(`, rescue 0/${MAX_RESCUES}`);
    expect(line).toContain(`block 1/${MAX_BLOCKS}`);
    expect(line.endsWith(".")).toBe(true);
    const notify = last.actions.find((a) => a.type === "notify" && a.gate === "abandoned");
    if (notify?.type !== "notify") throw new Error("no notify action");
    expect(notify.text).toContain(`(${line.slice("Bounds hit: ".length, -1)})`);
  });

  it("AC-6: after the resume the fix loop counts from 0 and a second verdict blocks again with blocks 2", () => {
    const blocked = transition(fixing("spec", { specRescues: 1, rescueRun: true, rescueFirstRun: true }), verdictEvent()).state;
    const resumed = transition(blocked, { type: "unblocked", main_sha: sha }).state;
    const conflict = transition(resumed, { type: "rebase_conflict", detail: "CONFLICT" });
    expect(conflict.state).toMatchObject({ stage: "fix", fixes: 0, specRescues: 0, blocked: { blocks: 1 } });
    const again = transition({ ...conflict.state, pendingFixInput: FAILED, conflictPending: false, fixes: 1 }, verdictEvent());
    expect(again.state).toMatchObject({ stage: "blocked", fixes: 0, blocked: { blocks: 2 } });
  });

  it("the claim schema validates a state carrying the flag", () => {
    const s = transition(fixing("spec"), finding()).state;
    expect(s.unchangedWithoutVerdict).toBe(true);
    expect(validate("claim", { issue: 1, state: s, worktree: "/w", started_at: AT, last_activity_at: AT, run_id: null })).toEqual({ ok: true });
    expect(normalizeChainState({ issue: 1 })).toMatchObject({ unchangedWithoutVerdict: false });
  });
});

describe("an incomplete request is sent back for completion (spec 067)", () => {
  const H = "c".repeat(40);
  const noSetup = { type: "credential" as const, name: "n", provider: "p", access: ["repo"], setup: [] };
  const credQ: Question = { ...qCapability, request: noSetup };
  const fundsQ: Question = { ...qCapability, request: { type: "funds", amount_usd: 0, purpose: "p", charter_goal: "g" } };
  const asks = (stage: "plan" | "implement" | "fix", question: Question) => ({ type: "stage_ok" as const, stage, result: { escalation: question }, head: H }) as ChainEvent;
  const reason = "a credential request must give setup";

  it("reruns plan from plain state, holding its work, with no check and no decide mode (AC-2)", () => {
    const r = transition(at("plan"), asks("plan", credQ));
    expect(r.state).toMatchObject({ stage: "plan", incompleteRequests: 1, decideInput: null, decideReturns: 0, question: null });
    expect(r.state.history).toEqual([`plan attempt 1: incomplete request: ${reason}`]);
    expect(r.state.heldWork).toEqual([{ branch: branchOf(r.state), head: H }]);
    expect(types(r.actions)).toEqual(["run_stage"]);
    expect(r.actions[0]).toMatchObject({ stage: "plan" });
  });

  it("keeps decide mode, the sent-back question and the decide count (AC-2)", () => {
    const r = transition(at("plan", { decideInput: "d", decidedQuestion: q, decideReturns: 1 }), asks("plan", { ...credQ, new_blocker: true }));
    expect(r.state).toMatchObject({ stage: "plan", incompleteRequests: 1, decideInput: "d", decidedQuestion: q, decideReturns: 1 });
    expect(types(r.actions)).toEqual(["run_stage"]);
  });

  it("still fails a decide-mode question without new_blocker", () => {
    const r = transition(at("plan", { decideInput: "d", decidedQuestion: q }), asks("plan", credQ));
    expect(r.state.history.join("\n")).toContain("escalated in decide mode");
    expect(r.state.incompleteRequests).toBe(0);
  });

  it("reruns implement for a funds request with amount 0, its head held (AC-2)", () => {
    const r = transition(at("implement", { plan }), asks("implement", fundsQ));
    expect(r.state).toMatchObject({ stage: "implement", incompleteRequests: 1, heldWork: [{ branch: "issue-1", head: H }] });
    expect(r.state.history).toEqual(["implement attempt 1: incomplete request: a funds request must give amount_usd"]);
  });

  it("a second incomplete request is a failed run under the stage's own rule (AC-2)", () => {
    const r = transition(at("implement", { plan, incompleteRequests: 1, heldWork: [{ branch: "issue-1", head: "a".repeat(40) }] }), asks("implement", fundsQ));
    expect(r.state).toMatchObject({ stage: "implement", implementFailures: 1, incompleteRequests: 2, heldWork: [] });
    expect(r.state.history).toEqual(["implement attempt 1 failed: result: invalid: a funds request must give amount_usd"]);
    const f = transition(at("fix", { pr: pr3, fixes: 1, pendingFixInput: "fix it", incompleteRequests: 1 }), asks("fix", credQ));
    expect(f.state.history.join("\n")).toContain(`fix attempt 1 failed: result: invalid: ${reason}`);
    expect(f.state.rescueRun).toBe(true);
  });

  it("a second incomplete request on a spec question keeps spec's one retry (spec 137 AC-4)", () => {
    const r = transition(at("spec", { track: "spec", specMode: "write", attempt: 1, incompleteRequests: 1 }), specOk({ verdict: "question", question: credQ }));
    expect(r.state.history).toContain(`spec attempt 1 failed: result: invalid: ${reason}`);
    expect(r.state.incompleteRequests).toBe(2);
    expect(r.state).toMatchObject({ stage: "spec", specMode: "write" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 2 }]);
  });

  it("routes a complete request and a question without one to the check as before", () => {
    const complete: Question = { ...qCapability, request: { type: "first_contact", party: "p", channel: "c", why: "w", message: "m" } };
    for (const question of [complete, qCapability]) {
      const r = transition(at("implement", { plan }), asks("implement", question));
      expect(r.state).toMatchObject({ stage: "question-check", incompleteRequests: 0 });
    }
  });

  it("routes a spec question with a complete first_contact request to the check (AC-2)", () => {
    const complete: Question = { ...qCapability, request: { type: "first_contact", party: "p", channel: "c", why: "w", message: "m" } };
    const r = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: complete }));
    expect(r.state).toMatchObject({ stage: "question-check", askingStage: "spec", question: complete, incompleteRequests: 0 });
  });

  it("the check's incomplete reruns the asker from plain state and from decide mode (AC-3)", () => {
    const verdict = (reasoning: string) => ({ type: "stage_ok" as const, stage: "question-check" as const, result: { verdict: "incomplete" as const, reasoning } });
    const heldWork = [{ branch: "issue-1", head: H }];
    const plain = transition(at("question-check", { question: qCapability, askingStage: "implement", plan, heldWork }), verdict(reason));
    expect(plain.state).toMatchObject({ stage: "implement", decideInput: null, decideReturns: 0, incompleteRequests: 1, heldWork });
    expect(plain.state.history).toEqual([`implement attempt 1: incomplete request: ${reason}`]);
    const decide = transition(at("question-check", { question: qCapability, askingStage: "implement", plan, heldWork, decideInput: "d", decidedQuestion: q, decideReturns: 1 }), verdict(reason));
    expect(decide.state).toMatchObject({ stage: "implement", decideInput: "d", decidedQuestion: q, decideReturns: 1 });
    const again = transition(at("question-check", { question: qCapability, askingStage: "implement", plan, heldWork, incompleteRequests: 1 }), verdict(reason));
    expect(again.state.history).toEqual([`implement attempt 1 failed: result: invalid: ${reason}`]);
    expect(again.state.incompleteRequests).toBe(2);
  });

  it("the check's incomplete on verify's question is a fix rescue", () => {
    const r = transition(at("question-check", { question: qCapability, askingStage: "verify", pr: pr3 }), { type: "stage_ok", stage: "question-check", result: { verdict: "incomplete", reasoning: reason } });
    expect(r.state.stage).toBe("fix");
    expect(r.state.rescueRun).toBe(true);
    expect(r.state.history.at(-1)).toBe(`fix: incomplete: ${reason}`);
    expect(r.state.incompleteRequests).toBe(0);
    expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining(`incomplete: ${reason}`) }]);
    expect(r.actions[0]).toMatchObject({ fixInput: expect.stringContaining(qCapability.question) });
  });

  it("the ledger writes the count only once non-zero and the bounds text prints it", () => {
    expect(ledgerOf(initialChainState(1))).not.toHaveProperty("incompleteRequests");
    const ledger = ledgerOf({ ...initialChainState(1), incompleteRequests: 1 });
    expect(ledger.incompleteRequests).toBe(1);
    expect(initialChainState(1, null, ledger).incompleteRequests).toBe(1);
  });
});

describe("chain: fix bounds grow with the escalation ladder, conflicts have their own budget (maintainer direction 2026-11-22)", () => {
  const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
  const reviewed = (result: ReviewResult): ChainEvent => ({ type: "stage_ok", stage: "review", result, security: false });
  const ladder = (s: ChainState) => `${s.rescues}/${s.specRescues}/${s.replans}/${s.specRevisions}`;
  /**
   * From a fix run, answers every fix with a new head, every verify with green checks and every review with changes until
   * the chain takes an escalation step; returns the fix runs it saw and whether each was a rescue run (the rescue model).
   */
  function exhaust(start: ChainState): { state: ChainState; fixes: number; rescueRuns: boolean[] } {
    let state = start;
    const rescueRuns: boolean[] = [];
    while (state.stage === "fix" && ladder(state) === ladder(start)) {
      if (rescueRuns.length > 10) throw new Error("the fix loop did not end");
      rescueRuns.push(state.rescueRun);
      state = transition(state, fixOk(`${rescueRuns.length}`.padStart(40, "e"))).state;
      expect(state).toMatchObject({ stage: "verify", rescueRun: false });
      state = transition(state, green).state;
      // The review between rounds runs on its own model, never the rescue model.
      expect(state).toMatchObject({ stage: "review", rescueRun: false });
      state = transition(state, reviewed(changes)).state;
    }
    return { state, fixes: rescueRuns.length, rescueRuns };
  }
  /** plan, implement and a green verify, up to the review's changes on the new PR. */
  function newIssuePr(s: ChainState): ChainState {
    expect(s.stage).toBe("plan");
    let state = transition(s, { type: "stage_ok", stage: "plan", result: plan }).state;
    state = transition(state, { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } }).state;
    state = transition(state, green).state;
    return transition(state, reviewed(changes)).state;
  }

  it("issue track: 2 fix rounds, then a rescue with 3 on the rescue model, 3 after the re-plan, 4 after the spec revision, then abandonment", () => {
    const first = exhaust(transition(at("review", { plan, pr: pr3 }), reviewed(changes)).state);
    expect(first.fixes).toBe(MAX_FIXES);
    expect(first.rescueRuns).toEqual([false, false]);
    expect(first.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, rescueOn: "issue-1", fixes: 0 });

    const rescue = exhaust(first.state);
    expect(rescue.fixes).toBe(RESCUE_FIXES);
    expect(rescue.rescueRuns).toEqual([true, true, true]);
    expect(rescue.state).toMatchObject({ stage: "plan", replans: 1, fixes: 0, rescueOn: null, rescueRun: false, pr: null });

    const replanned = exhaust(newIssuePr(rescue.state));
    expect(replanned.fixes).toBe(REPLAN_FIXES);
    expect(replanned.rescueRuns).toEqual([false, false, false]);
    expect(replanned.state).toMatchObject({ stage: "spec", track: "spec", specMode: "revise", specRevisions: 1, rescueOn: null });

    // The revised spec merges; the issue's next PR has 4 fix rounds, and the bound after them abandons.
    let state = transition(replanned.state, { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }).state;
    state = transition(state, green).state;
    state = transition(state, reviewed(approve)).state;
    state = transition(state, { type: "merge_result", status: "merged", specGate: { ok: true } }).state;
    const revisedRun = exhaust(newIssuePr(state));
    expect(revisedRun.fixes).toBe(SPEC_REVISION_FIXES);
    expect(revisedRun.state.stage).toBe("abandoned");
    expect(revisedRun.state).toMatchObject({ rescues: 1, replans: 1, specRevisions: 1, fixes: 4 });
  });
  it("the abandonment comment names the fix bound and the conflict rounds", () => {
    const r = transition(at("review", { plan, pr: pr3, fixes: 4, conflictRounds: 3, rescues: 1, replans: 1, specRevisions: 1 }), reviewed(changes));
    expect(r.state.stage).toBe("abandoned");
    const text = (r.actions.find((a) => a.type === "comment") as { text: string }).text;
    expect(text).toContain("fix 4/4, conflict round 3/20,");
    expect(text).toContain("spec-track rescue 0/2");
  });
  it("a rescue of a stage other than fix reruns that stage; the PR it opens gets the rescue's 3 fix rounds on the rescue model", () => {
    const r = transition(at("implement", { plan, implementFailures: 1, attempt: 2 }), { type: "stage_failed", stage: "implement", reason: "x" });
    expect(r.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true, rescueOn: "issue-1", fixes: 0 });
    let state = transition(r.state, { type: "stage_ok", stage: "implement", result: impl, scope: { ok: true } }).state;
    expect(state).toMatchObject({ stage: "verify", rescueRun: false, rescueOn: "issue-1" });
    state = transition(transition(state, green).state, reviewed(changes)).state;
    const rescue = exhaust(state);
    expect(rescue.fixes).toBe(RESCUE_FIXES);
    expect(rescue.rescueRuns).toEqual([true, true, true]);
    expect(rescue.state).toMatchObject({ stage: "plan", replans: 1, rescueOn: null });
  });
  it("a rescue stays in effect across a question and its answer; the resumed fix is a rescue run", () => {
    const s = at("fix", { plan, pr: pr3, rescues: 1, rescueOn: "issue-1", rescueRun: true, fixes: 1, pendingFixInput: "Review requested changes:\n0. x" });
    const asked = transition(s, { type: "stage_ok", stage: "fix", result: { escalation: qCapability } as never, head: pr3.head_sha });
    expect(asked.state).toMatchObject({ stage: "question-check", rescueRun: false, rescueOn: "issue-1" });
    const paused = transition(asked.state, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } as never });
    expect(paused.state.stage).toBe("paused");
    const resumed = transition(paused.state, { type: "answered", answer: "the GPU is back", questionId: 9 });
    expect(resumed.state).toMatchObject({ stage: "fix", rescueRun: true, rescueOn: "issue-1", fixes: 1 });
  });
  it("a merged PR ends the rescue: the next PR's fix rounds run on the stage's own model", () => {
    const r = transition(at("merge", { track: "spec", pr: pr8, rescueOn: "spec-1", specRescues: 1 }), { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(r.state).toMatchObject({ stage: "plan", rescueOn: null, rescueRun: false, fixes: 0, conflictRounds: 0, specRescues: 1 });
  });
  it("a block that returns a rescue ends it (spec 101 AC-5)", () => {
    const s = at("fix", {
      track: "spec", pr: pr8, specRescues: 1, rescueOn: "spec-1", rescueFirstRun: true, rescueRun: true, fixes: 1, pendingFixInput: "A required check failed:\ntest\nFAIL x",
    });
    const r = transition(s, { type: "stage_ok", stage: "fix", result: { head_sha: pr8.head_sha, out_of_scope: { cause: "main", paths: ["x.ts"] } } as never, scope: { ok: true }, outOfScope: { ok: true }, mainSha: "a".repeat(40) });
    expect(r.state).toMatchObject({ stage: "blocked", specRescues: 0, fixes: 0, rescueRun: false, rescueOn: null });
  });
  it("conflicts never spend fix rounds: a PR at its fix bound resolves conflict after conflict, and its next review fix still escalates", () => {
    const conflict: ChainEvent = { type: "rebase_conflict", detail: "CONFLICT (content): Merge conflict in a.ts" };
    let state = at("review", { plan, pr: pr3, fixes: MAX_FIXES });
    for (let i = 1; i <= 5; i++) {
      state = transition(state, conflict).state;
      expect(state).toMatchObject({ stage: "fix", conflictPending: true, rescues: 0, fixes: MAX_FIXES });
      state = i % 2 ? transition(state, fixOk(`${i}`.padStart(40, "c"))).state : transition(state, { type: "conflict_gone" }).state;
      expect(state).toMatchObject({ stage: "verify", fixes: MAX_FIXES, conflictRounds: i, conflictPending: false });
      state = transition(state, green).state;
    }
    const r = transition(state, reviewed(changes));
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, fixes: 0, conflictRounds: 5 });
  });
  it("a new PR starts its conflict rounds from 0, like its fixes", () => {
    const replan = transition(at("implement", { plan, pr: pr3, rescues: 1, implementFailures: 1, conflictRounds: 7 }), { type: "stage_failed", stage: "implement", reason: "x" });
    expect(replan.state).toMatchObject({ stage: "plan", conflictRounds: 0, fixes: 0 });
    const spec = transition(at("spec", { track: "spec", specMode: "revise", conflictRounds: 7 }), { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } });
    expect(spec.state).toMatchObject({ stage: "verify", conflictRounds: 0, fixes: 0 });
  });
  it("issue #130's live claim (spec track, waiting to review spec PR #468, the first spec rescue spent) gets more fix rounds, not abandonment", () => {
    // The claim's state as the scheduler wrote it before this change: no `rescueOn`, `rescueFirstRun`, `conflictRound` or `conflictRounds`.
    const raw = {
      issue: 130, stage: "waiting", attempt: 1, fixes: 2, scopeViolations: 0, planFailures: 0, implementFailures: 1, sensitive: false,
      pr: { number: 468, head_sha: "bf08b3930f03992c8c842cc47ebce52c414ce4ad" }, plan, pendingFixInput: null, postponedUntil: "2026-11-22T22:27:05.866Z",
      resumeStage: "review", conflictPending: false, track: "spec", rescues: 1, specRescues: 1, replans: 1, specRevisions: 1, designRevisions: 0,
      specAnswers: 1, decideReturns: 0, incompleteRequests: 0, history: ["fix: fix loop limit reached (2 fixes)"], rescueRun: false, specMode: null,
      specProblem: null, designProblem: null, question: null, askingStage: "implement", answer: null, answerQuestionId: null, answerQuestionIds: [],
      answerKind: null, pendingAnswer: null, recordIds: [], recordKind: null, recordAnswer: false, decideInput: null, decidedQuestion: null, parkedPr: null,
      pendingSince: null, checksRerun: false, securityPass: false, chainFailures: null, chainErrors: 0, heldWork: [], checkRerun: null,
      unchangedWithoutVerdict: false, blocked: null, reserved: { spec: null, adr: null }, resumeSession: null,
    };
    const claim = { issue: 130, worktree: "/w/130", started_at: AT, last_activity_at: AT, run_id: null };
    expect(validate("claim", { ...claim, state: raw })).toEqual({ ok: true });
    const s = normalizeChainState(raw);
    expect(s).toMatchObject({ rescueOn: null, conflictRounds: 0, fixes: 2, specRescues: 1 });
    expect(validate("claim", { ...claim, state: s })).toEqual({ ok: true });

    const resumed = transition(s, { type: "start" });
    expect(resumed.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    const next = transition(resumed.state, reviewed(changes));
    expect(next.state.stage).not.toBe("abandoned");
    expect(next.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("Review requested changes") }]);
    expect(next.state).toMatchObject({ stage: "fix", fixes: 2, specRescues: 1, track: "spec", pr: { number: 468 } });

    // After its spec revision the spec PR has 4 rounds; the bound then runs the second spec rescue, which keeps that bound.
    const revisionRounds = exhaust(next.state);
    expect(revisionRounds.fixes).toBe(SPEC_REVISION_FIXES - 2);
    expect(revisionRounds.state).toMatchObject({ stage: "fix", specRescues: 2, rescueRun: true, rescueOn: "spec-130", fixes: 0 });
    const secondRescue = exhaust(revisionRounds.state);
    expect(secondRescue.fixes).toBe(SPEC_REVISION_FIXES);
    expect(secondRescue.rescueRuns.every(Boolean)).toBe(true);
    expect(secondRescue.state.stage).toBe("abandoned");
  });
});

describe("chain: review round 1 on the escalation bounds (2026-11-22)", () => {
  const green: ChainEvent = { type: "checks", status: "green", sensitive: false, at: AT };
  const reviewed = (result: ReviewResult): ChainEvent => ({ type: "stage_ok", stage: "review", result, security: false });
  const notMergeable: ChainEvent = { type: "merge_result", status: "not_mergeable", detail: "dirty: conflict in a.ts" };
  const conflict: ChainEvent = { type: "rebase_conflict", detail: "CONFLICT (content): Merge conflict in a.ts" };

  it("not_mergeable at the exhausted fix bound neither escalates nor spends a fix; a real conflict comes back as rebase_conflict and the conflict fix runs", () => {
    const r = transition(at("merge", { plan, pr: pr3, fixes: MAX_FIXES }), notMergeable);
    expect(r.state).toMatchObject({ stage: "verify", fixes: MAX_FIXES, conflictRounds: 0, rescues: 0, pr: pr3 });
    expect(r.actions).toEqual([{ type: "verify" }]);
    // The driver's rebase found the conflict: it comes back in verify.
    const c = transition(r.state, conflict);
    expect(c.state).toMatchObject({ stage: "fix", conflictPending: true, fixes: MAX_FIXES, rescues: 0 });
    const fixed = transition(c.state, fixOk("c".repeat(40)));
    expect(fixed.state).toMatchObject({ stage: "verify", fixes: MAX_FIXES, conflictRounds: 2 });
  });
  it("not_mergeable in a rescue that spent its rounds keeps the approved PR open: no re-plan", () => {
    const r = transition(at("merge", { plan, pr: pr3, fixes: RESCUE_FIXES, rescues: 1, rescueOn: "issue-1" }), notMergeable);
    expect(r.state).toMatchObject({ stage: "verify", replans: 0, pr: pr3, fixes: RESCUE_FIXES });
    expect(types(r.actions)).toEqual(["verify"]);
  });
  it("a PR that stays not mergeable reaches the conflict cap and escalates; it cannot loop", () => {
    let state = at("merge", { plan, pr: pr3 });
    let n = 0;
    while (state.stage === "verify" || state.stage === "merge" || state.stage === "review") {
      if (++n > 200) throw new Error("no end");
      // Every rebase moves the head, the path that still spends conflict rounds (spec 352 AC-2).
      state = state.stage === "merge" ? transition(state, notMergeable).state
        : state.refusal ? transition(state, { type: "refusal_rebased", before: state.pr!.head_sha, after: n.toString(16).padStart(40, "0"), main_sha: "m", at: AT }).state
        : state.stage === "verify" ? transition(state, green).state : transition(state, reviewed(approve)).state;
    }
    expect(state).toMatchObject({ stage: "fix", rescues: 1, conflictRounds: MAX_CONFLICT_ROUNDS });
    expect(state.history.join("\n")).toMatch(/conflict round limit reached \(20 conflict rounds\): PR not mergeable/);
  });

  it("a failed conflict fix spends a conflict round and runs again, with no escalation step, until the cap", () => {
    let s = transition(at("review", { plan, pr: pr3, fixes: MAX_FIXES }), conflict).state;
    for (let i = 1; i < MAX_CONFLICT_ROUNDS; i++) {
      const r = transition(s, { type: "stage_failed", stage: "fix", reason: "timeout" });
      expect(r.actions).toEqual([{ type: "run_stage", stage: "fix", attempt: 1, fixInput: expect.stringContaining("Merge conflict in a.ts") }]);
      expect(r.state.pendingFixInput).toContain(CONFLICT_GUIDANCE_334);
      expect(r.state).toMatchObject({ stage: "fix", rescues: 0, conflictRounds: i, conflictPending: true, fixes: MAX_FIXES });
      s = r.state;
    }
    const capped = transition(s, { type: "stage_failed", stage: "fix", reason: "timeout" });
    expect(capped.state).toMatchObject({ stage: "fix", rescues: 1, conflictRounds: MAX_CONFLICT_ROUNDS });
  });
  it("a failed review fix still escalates as before", () => {
    const r = transition(at("fix", { plan, pr: pr3, pendingFixInput: "Review requested changes:\n0. x" }), { type: "stage_failed", stage: "fix", reason: "timeout" });
    expect(r.state).toMatchObject({ rescues: 1, rescueRun: true });
  });
  it("the owed work run after a conflict was found gone spends no fix: a PR at its bound stays at it", () => {
    const s = { ...transition(at("review", { plan, pr: pr3, fixes: MAX_FIXES }), conflict).state, recordAnswer: true, recordIds: [5], recordKind: "technical" as const, answer: "Question #5: yes" };
    const gone = transition(s, { type: "conflict_gone" });
    expect(gone.state).toMatchObject({ stage: "fix", conflictRounds: 1, conflictRound: true, conflictPending: false });
    const done = transition(gone.state, fixOk("c".repeat(40)));
    expect(done.state).toMatchObject({ stage: "verify", fixes: MAX_FIXES, conflictRounds: 1, conflictRound: false });
    // A review fix after it runs under the normal bound: the bound is hit, the rescue runs.
    expect(transition(transition(done.state, green).state, reviewed(changes)).state).toMatchObject({ rescues: 1 });
  });

  it("a rescued plan's spec gap does not carry the rescue onto the spec PR", () => {
    const rescued = transition(at("plan", { planFailures: 1, attempt: 2 }), { type: "stage_failed", stage: "plan", reason: "x" }).state;
    expect(rescued).toMatchObject({ stage: "plan", rescues: 1, rescueOn: "issue-1" });
    const gap = transition(rescued, { type: "stage_ok", stage: "plan", result: { verdict: "spec_gap", domain: "backend", tasks: [], questions: ["Q"] } });
    expect(gap.state).toMatchObject({ stage: "spec", track: "spec", rescueRun: false, rescueOn: "issue-1" });
    let state = transition(gap.state, { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }).state;
    state = transition(transition(state, green).state, reviewed(changes)).state;
    expect(state).toMatchObject({ stage: "fix", rescueRun: false, specRescues: 0 });
    expect(prFixBound(state)).toBe(MAX_FIXES);
    // The spec PR merges; the issue's plan runs with the issue branch's rescue still in effect.
    state = transition(transition(transition({ ...state, stage: "verify" }, green).state, reviewed(approve)).state, { type: "merge_result", status: "merged", specGate: { ok: true } }).state;
    expect(state).toMatchObject({ stage: "plan", track: "issue", rescueOn: "issue-1" });
    expect(prFixBound(state)).toBe(RESCUE_FIXES);
  });
  it("a product answer on a rescued issue PR parks it with its rescue: the record PR is not rescued, the unparked PR is", () => {
    const s = at("paused", { plan, pr: pr3, question: qProduct, askingStage: "review", rescues: 1, rescueOn: "issue-1", fixes: 2 });
    const parked = transition(s, { type: "answered", answer: "yes", questionId: 5 });
    expect(parked.state).toMatchObject({ stage: "spec", track: "spec", specMode: "record", parkedPr: pr3, rescueOn: "issue-1" });
    let state = transition(parked.state, { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }).state;
    state = transition(transition(state, green).state, reviewed(changes)).state;
    expect(state).toMatchObject({ stage: "fix", rescueRun: false });
    expect(prFixBound(state)).toBe(MAX_FIXES);
    state = transition(transition(transition({ ...state, stage: "verify" }, green).state, reviewed(approve)).state, { type: "merge_result", status: "merged", specGate: { ok: true } }).state;
    expect(state).toMatchObject({ stage: "fix", track: "issue", pr: pr3, parkedPr: null, rescueOn: "issue-1", rescueRun: true });
    expect(prFixBound(state)).toBe(RESCUE_FIXES);
  });
  it("a design PR's rescue ends with the design PR closed for a record; it does not reach the issue's plan", () => {
    const s = at("paused", { track: "design", pr: pr8, question: qProduct, askingStage: "review", rescues: 1, rescueOn: "design-1" });
    const record = transition(s, { type: "answered", answer: "yes", questionId: 5 }).state;
    const merged = transition({ ...record, stage: "merge", pr: pr8 }, { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(merged.state).toMatchObject({ stage: "plan", rescueOn: null });
  });
  it("the ledger keeps a rescue in effect, so a release and re-claim keeps it; it is written only while one is", () => {
    expect(ledgerOf(initialChainState(1))).not.toHaveProperty("rescueOn");
    const ledger = ledgerOf({ ...initialChainState(1), rescues: 1, rescueOn: "issue-1" });
    expect(ledger.rescueOn).toBe("issue-1");
    expect(validate("escalation-ledger", ledger)).toEqual({ ok: true });
    const again = initialChainState(1, null, ledger);
    expect(again).toMatchObject({ rescueOn: "issue-1", rescues: 1, rescueRun: false });
    expect(prFixBound(again)).toBe(RESCUE_FIXES);
  });

  it("a block on a later round of a rescue hands back the fixes only; the rescue stays in effect (spec 101 AC-5)", () => {
    const verdict = {
      type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: "a".repeat(40), outOfScope: { ok: true },
      result: { head_sha: pr8.head_sha, addressed: [], out_of_scope: { cause: "main", paths: ["x.ts"] } },
    } as ChainEvent;
    const later = at("fix", { track: "spec", pr: pr8, specRescues: 1, rescueOn: "spec-1", rescueRun: true, rescueFirstRun: false, fixes: 2, pendingFixInput: "A required check failed:\ntest\nFAIL x" });
    const r = transition(later, verdict);
    expect(r.state).toMatchObject({ stage: "blocked", specRescues: 1, fixes: 0, rescueOn: "spec-1" });
    expect(r.state.history.at(-1)).toBe("block: returned 2 fixes");
    // The rescue's own first run hands the rescue back.
    const first = transition({ ...later, rescueFirstRun: true, fixes: 0 }, verdict);
    expect(first.state).toMatchObject({ stage: "blocked", specRescues: 0, rescueOn: null });
  });
  it("the rescue's first run is marked; any success of it ends the mark", () => {
    const r = transition(at("review", { plan, pr: pr3, fixes: MAX_FIXES }), reviewed(changes));
    expect(r.state).toMatchObject({ rescueRun: true, rescueFirstRun: true });
    const fixed = transition(r.state, fixOk("c".repeat(40)));
    expect(fixed.state).toMatchObject({ rescueRun: false, rescueFirstRun: false, rescueOn: "issue-1" });
    const second = transition(transition(fixed.state, green).state, reviewed(changes));
    expect(second.state).toMatchObject({ stage: "fix", rescueRun: true, rescueFirstRun: false });
  });
});

describe("spec 113: a retried chain starts from the closed PR's work", () => {
  const H1 = "1".repeat(40);
  const H2 = "2".repeat(40);
  const entry = (pr: number, branch: string, head = H1) => ({ pr, branch, head, patch: null, at: null });
  const ledger = (over: Partial<LedgerCounts> = {}): LedgerCounts => ({ ...ledgerOf(initialChainState(1)), ...over });
  const abandonSpec = (s: ChainState) => {
    let r = transition({ ...s, specRescues: MAX_SPEC_RESCUES }, { type: "stage_failed", stage: "spec", reason: "x" });
    for (let i = 0; i < 4 && r.state.stage !== "abandoned"; i++) r = transition(r.state, { type: "stage_failed", stage: "spec", reason: "x" });
    return r;
  };

  it("AC-6: a state and a ledger without closedWork normalize to an empty list; ledgerOf writes it only when non-empty", () => {
    const { closedWork: _c, ...old } = initialChainState(1);
    expect(normalizeChainState(old).closedWork).toEqual([]);
    expect(ledgerOf(initialChainState(1))).not.toHaveProperty("closedWork");
    expect(ledgerOf({ ...initialChainState(1), closedWork: [entry(5, "spec-1")] }).closedWork).toEqual([entry(5, "spec-1")]);
  });

  it("AC-1: the abandonment records the PRs it closes, replaces an entry on the same branch and carries others", () => {
    const s = at("fix", { track: "spec", pr: pr8, parkedPr: pr3, closedWork: [entry(4, "spec-1", H2), entry(2, "design-1")] });
    const r = transition({ ...s, rescues: MAX_RESCUES, specRescues: MAX_SPEC_RESCUES, replans: MAX_REPLANS, specRevisions: MAX_SPEC_REVISIONS }, { type: "stage_failed", stage: "fix", reason: "boom" });
    // the fix failing is retried first; drive on to the abandonment
    let cur = r;
    for (let i = 0; i < 10 && cur.state.stage !== "abandoned"; i++) cur = transition(cur.state, { type: "stage_failed", stage: cur.state.stage as AgentStageName, reason: "boom" });
    expect(cur.state.stage).toBe("abandoned");
    expect(cur.state.closedWork).toEqual([entry(8, "spec-1", pr8.head_sha), entry(2, "design-1"), entry(3, "issue-1", pr3.head_sha)]);
    const comment = (cur.actions.find((a) => a.type === "comment") as { text: string }).text;
    expect(comment).toContain(`PR #8 (spec-1 at ${pr8.head_sha}) is closed, not lost: its commits are saved as a patch in the scheduler state directory, and a chain retried after this abandonment starts from it.`);
    expect(comment).toContain(`PR #3 (issue-1 at ${pr3.head_sha}) is closed, not lost: its commits are saved as a patch in the scheduler state directory; a retried chain plans again and is pointed to it.`);
    expect(comment).toContain("PR #2 (design-1 at");
    expect(comment).not.toContain("@");
  });

  it("AC-1: an abandonment that closes nothing leaves the incoming list unchanged", () => {
    const closed = [entry(4, "spec-1")];
    const r = abandonSpec(at("spec", { track: "spec", pr: null, specMode: "write", closedWork: closed }));
    expect(r.state.stage).toBe("abandoned");
    expect(r.state.closedWork).toEqual(closed);
  });

  it("AC-2: the ledger's closedWork seeds a hold on the first stage's branch only", () => {
    const l = ledger({ closedWork: [entry(5, "spec-1"), entry(6, "design-1", H2), entry(7, "issue-1")] });
    const spec = initialChainState(1, "no spec", l);
    expect(spec.closedWork).toEqual(l.closedWork);
    expect(spec.heldWork).toEqual([{ branch: "spec-1", head: H1, pr: 5 }]);
    const design = initialChainState(1, null, l, "no design");
    expect(design.heldWork).toEqual([{ branch: "design-1", head: H2, pr: 6 }]);
    const record = initialChainState(1, null, { ...l, pendingAnswer: { ids: [1], kind: "product", text: "t" } }, "no design");
    expect(record.heldWork).toEqual([]);
    expect(initialChainState(1, null, l).heldWork).toEqual([]);
    expect(initialChainState(1, "no spec", ledger({ closedWork: [entry(7, "issue-1")] })).heldWork).toEqual([]);
    // the claimed chain's start keeps the hold on its way into the stage
    expect(transition(spec, { type: "start" }).state.heldWork).toEqual(spec.heldWork);
    expect(transition(design, { type: "start" }).state.heldWork).toEqual(design.heldWork);
  });

  it("AC-2: a merge on a branch removes that branch's closed work", () => {
    const closed = [entry(5, "spec-1"), entry(7, "issue-1")];
    const spec = transition(at("merge", { track: "spec", pr: pr8, closedWork: closed }), { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(spec.state.closedWork).toEqual([entry(7, "issue-1")]);
    const issue = transition(at("merge", { track: "issue", pr: pr3, closedWork: closed }), { type: "merge_result", status: "merged" });
    expect(issue.state.closedWork).toEqual([entry(5, "spec-1")]);
  });

  it("AC-5: the spec-track rescue keeps a closed-PR hold on spec-<n> and drops a hold without pr; a design rescue likewise", () => {
    const withPr = { branch: "spec-1", head: H1, pr: 5 };
    const kept = transition(at("spec", { track: "spec", specMode: "write", heldWork: [withPr], specRescues: 0 }), { type: "stage_failed", stage: "spec", reason: "x" });
    let r = kept;
    for (let i = 0; i < 4 && r.state.specRescues === 0; i++) r = transition(r.state, { type: "stage_failed", stage: "spec", reason: "x" });
    expect(r.state.specRescues).toBe(1);
    expect(r.state.heldWork).toEqual([withPr]);
    let plain = transition(at("spec", { track: "spec", specMode: "write", heldWork: [{ branch: "spec-1", head: H1 }] }), { type: "stage_failed", stage: "spec", reason: "x" });
    for (let i = 0; i < 4 && plain.state.specRescues === 0; i++) plain = transition(plain.state, { type: "stage_failed", stage: "spec", reason: "x" });
    expect(plain.state.heldWork).toEqual([]);
    const design = { branch: "design-1", head: H2, pr: 6 };
    let d = transition(at("design", { track: "design", heldWork: [design] }), { type: "stage_failed", stage: "design", reason: "x" });
    for (let i = 0; i < 4 && d.state.rescues === 0; i++) d = transition(d.state, { type: "stage_failed", stage: "design", reason: "x" });
    expect(d.state.rescues).toBe(1);
    expect(d.state.heldWork).toEqual([design]);
  });

  it("AC-5: every valid event on a closed-PR hold records, carries, replaces or removes closedWork as AC-1 and AC-2 say", () => {
    const events: ChainEvent[] = [
      { type: "stage_failed", stage: "spec", reason: "x" }, { type: "stage_failed", stage: "design", reason: "x" }, { type: "stage_failed", stage: "plan", reason: "x" },
      { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } }, { type: "merge_result", status: "merged" },
      { type: "merge_result", status: "merged", specGate: { ok: true } }, { type: "liveness_expired" }, { type: "chain_error", error: "boom" },
      { type: "stage_ok", stage: "spec", result: { verdict: "question", question: qProduct }, head: HEAD },
    ];
    for (const [stage, track, branch] of [["spec", "spec", "spec-1"], ["design", "design", "design-1"], ["merge", "spec", "spec-1"], ["merge", "design", "design-1"], ["plan", "issue", "issue-1"]] as const) {
      for (const event of events) {
        const state = at(stage, { track, specMode: "write", pr: stage === "merge" ? pr8 : null, closedWork: [entry(5, branch), entry(9, "other-1")], heldWork: [{ branch, head: H1, pr: 5 }] });
        let r: ReturnType<typeof transition>;
        try { r = transition(state, event); } catch { continue; }
        const label = `${stage}/${track}: ${JSON.stringify(event)}`;
        const mine = r.state.closedWork.filter((c) => c.branch === branch);
        expect(r.state.closedWork.find((c) => c.branch === "other-1"), label).toBeDefined();
        if (event.type === "merge_result") expect(mine, label).toEqual([]);
        else expect(mine, label).toEqual([entry(5, branch)]);
        if (r.state.stage === "abandoned" || r.state.stage === "released") expect(r.state.heldWork, label).toEqual([]);
      }
    }
  });
});

describe("spec 284: dropped work in the state and the ledger", () => {
  const H1 = "1".repeat(40);
  const d = (branch: string, head = H1, prs: number[] = [], at = "2026-12-17T00:00:00.000Z") => ({ branch, head, prs, patch: null, at });
  const driveOn = (s: ChainState, stage: AgentStageName, until: (st: ChainState) => boolean) => {
    let r = transition(s, { type: "stage_failed", stage, reason: "x" });
    for (let i = 0; i < 12 && !until(r.state); i++) r = transition(r.state, { type: "stage_failed", stage: r.state.stage as AgentStageName, reason: "x" });
    return r;
  };

  it("AC-1: addDroppedWork replaces the same branch and head and keeps three per branch, oldest first", () => {
    const one = addDroppedWork([], d("spec-1", "a", [4]));
    expect(addDroppedWork(one, d("spec-1", "a", [5]))).toEqual([d("spec-1", "a", [5])]);
    let list = one;
    for (const h of ["b", "c", "e"]) list = addDroppedWork(list, d("spec-1", h));
    list = addDroppedWork(list, d("design-1", "z"));
    expect(list.filter((x) => x.branch === "spec-1").map((x) => x.head)).toEqual(["b", "c", "e"]);
    expect(list.some((x) => x.branch === "design-1")).toBe(true);
  });

  it("AC-2: the ledger writes droppedWork only when non-empty, and seeding takes it without making a hold", () => {
    expect(ledgerOf(initialChainState(1))).not.toHaveProperty("droppedWork");
    const l = ledgerOf({ ...initialChainState(1), droppedWork: [d("spec-1", H1, [3])] });
    expect(l.droppedWork).toEqual([d("spec-1", H1, [3])]);
    const seeded = initialChainState(1, "no spec", l);
    expect(seeded.droppedWork).toEqual(l.droppedWork);
    expect(seeded.heldWork).toEqual([]);
    expect(initialChainState(1, "no spec", ledgerOf(initialChainState(1))).droppedWork).toEqual([]);
    expect(initialChainState(1).droppedWork).toEqual([]);
  });

  it("AC-2: a merge removes the entries on its branch only", () => {
    const list = [d("spec-1"), d("issue-1", "b"), d("design-1", "c")];
    const spec = transition(at("merge", { track: "spec", pr: pr8, droppedWork: list }), { type: "merge_result", status: "merged", specGate: { ok: true } });
    expect(spec.state.droppedWork).toEqual([d("issue-1", "b"), d("design-1", "c")]);
    const issue = transition(at("merge", { track: "issue", pr: pr3, droppedWork: list }), { type: "merge_result", status: "merged" });
    expect(issue.state.droppedWork).toEqual([d("spec-1"), d("design-1", "c")]);
  });

  it("AC-2: the re-plan and the spec revision remove the entries on issue-<n>, a stop and abandonment keep the list", () => {
    const list = [d("spec-1"), d("issue-1", "b")];
    const stuck = { rescues: MAX_RESCUES, pr: pr3, droppedWork: list };
    const replan = driveOn(at("implement", stuck), "implement", (s) => s.replans > 0);
    expect(replan.state.replans).toBe(1);
    expect(replan.state.droppedWork).toEqual([d("spec-1")]);
    const revise = driveOn(at("implement", { ...stuck, replans: MAX_REPLANS }), "implement", (s) => s.specRevisions > 0);
    expect(revise.state.specRevisions).toBe(1);
    expect(revise.state.droppedWork).toEqual([d("spec-1")]);
    const gone = driveOn(at("implement", { ...stuck, replans: MAX_REPLANS, specRevisions: MAX_SPEC_REVISIONS }), "implement", (s) => s.stage === "abandoned");
    expect(gone.state.stage).toBe("abandoned");
    expect(gone.state.droppedWork).toEqual(list);
  });

  it("AC-2: designToSpecRevise keeps the list", () => {
    const list = [d("design-1"), d("issue-1", "b")];
    const r = driveOn(at("design", { track: "design", rescues: MAX_RESCUES, droppedWork: list }), "design", (s) => s.specRevisions > 0);
    expect(r.state.specRevisions).toBe(1);
    expect(r.state.droppedWork).toEqual(list);
  });

  it("AC-5: a state and a conversation's next without droppedWork normalize to []", () => {
    const { droppedWork: _d, ...old } = initialChainState(1);
    expect(normalizeChainState(old).droppedWork).toEqual([]);
    const { droppedWork: _e, ...next } = initialChainState(1) as unknown as Record<string, unknown>;
    const n = normalizeChainState({ ...old, conversation: { next } });
    expect(n.conversation!.next.droppedWork).toEqual([]);
  });
});

describe("chain: the answer to a protected-change question is a decision (spec 121)", () => {
  const kinds = ["capability", "technical", "product"] as const;
  const protectedQ = (kind: Question["kind"]): Question => ({ ...q, kind, question: "Replace the protected sentence?", protected_change: true });
  const ENTRY = "question #5 asked to change a protected statement: its answer is recorded in the document that holds the statement, and the spec PR that records it may edit a top design in full";
  const sends = (extra: { protected_change?: boolean; question?: Question } = {}) => ({ type: "stage_ok" as const, stage: "question-check" as const, result: { verdict: "send" as const, reasoning: "r", ...extra } });

  it("on send with protected_change the paused question carries it, with the asking stage's kind and the check's wording (AC-2)", () => {
    const worded: Question = { kind: "product", question: "Replace it?", options: [{ label: "yes", cost: "none" }], recommendation: "yes" };
    for (const question of [undefined, worded]) {
      const r = transition(at("question-check", { question: qCapability, askingStage: "spec", track: "spec" }), sends({ protected_change: true, question }));
      const sent = { ...(question ?? qCapability), kind: "capability", protected_change: true };
      expect(r.actions).toEqual([{ type: "pause", question: sent, asking: "spec" }]);
      expect(r.state.question).toEqual(sent);
    }
  });
  it("on send without protected_change, or with false, the paused question has none, whatever the wording carries (AC-2)", () => {
    for (const extra of [{}, { protected_change: false }, { question: protectedQ("product") }, { protected_change: false, question: protectedQ("product") }]) {
      const r = transition(at("question-check", { question: qCapability, askingStage: "plan" }), sends(extra));
      expect(r.state.stage).toBe("paused");
      expect(r.state.question).not.toHaveProperty("protected_change");
      expect((r.actions[0] as { question: Question }).question).not.toHaveProperty("protected_change");
    }
  });
  it("a verdict other than send ignores the field (AC-1)", () => {
    const r = transition(at("question-check", { question: qCapability, askingStage: "plan" }), { type: "stage_ok", stage: "question-check", result: { verdict: "decide_yourself", reasoning: "r", protected_change: true } });
    expect(r.state).toMatchObject({ stage: "plan", question: null });
    expect(r.state.decidedQuestion).not.toHaveProperty("protected_change");
  });
  it("a stage's own protected_change is dropped, and the run is not failed (AC-2)", () => {
    const own = protectedQ("capability");
    const results = [
      transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: own })),
      transition(at("design", { track: "design" }), { type: "stage_ok", stage: "design", result: { verdict: "question", question: own }, head: HEAD }),
      transition(at("plan"), { type: "stage_ok", stage: "plan", result: { escalation: own }, head: HEAD }),
      transition(at("implement", { plan }), { type: "stage_ok", stage: "implement", result: { escalation: own }, head: HEAD }),
      transition(at("fix", { pr: pr3 }), { type: "stage_ok", stage: "fix", result: { escalation: own }, head: HEAD }),
      transition(at("review", { pr: pr3 }), reviewEscalates(own)),
    ];
    for (const r of results) {
      expect(r.state.stage).toBe("question-check");
      expect(r.state.question).toEqual({ ...q, kind: "capability", question: own.question });
      expect(r.state.question).not.toHaveProperty("protected_change");
    }
    const other = transition(at("spec", { track: "spec", specMode: "write" }), specOk({ verdict: "question", question: protectedQ("other") }));
    expect(other.state.decidedQuestion).not.toHaveProperty("protected_change");
    const otherDesign = transition(at("design", { track: "design" }), { type: "stage_ok", stage: "design", result: { verdict: "question", question: protectedQ("other") }, head: HEAD });
    expect(otherDesign.state.decidedQuestion).not.toHaveProperty("protected_change");
  });
  it("a follow-up pauses without the field, from a stage result and from a conversation turn (AC-2)", () => {
    const follow: Question = { ...protectedQ("capability"), follow_up: true, reply_quote: "which sentence do you mean?" };
    const replied = { answer: "Question #5: which sentence do you mean?", answerQuestionId: 5, answerQuestionIds: [5] };
    const direct = transition(at("implement", { plan, ...replied }), { type: "stage_ok", stage: "implement", result: { escalation: follow }, head: HEAD });
    const turn = transition(
      at("implement", { plan, ...replied, conversation: { asking: "implement", retried: false, next: at("implement", { plan }), actions: [] } }),
      { type: "stage_ok", stage: "implement", result: { escalation: follow } as never },
    );
    for (const r of [direct, turn]) {
      expect(r.state.stage).toBe("paused");
      expect(r.state.question).not.toHaveProperty("protected_change");
      expect((r.actions.find((a) => a.type === "pause") as { question: Question }).question).not.toHaveProperty("protected_change");
    }
  });
  it.each(kinds)("a %s protected-change answer to the spec stage is to record as a product answer (AC-3)", (kind) => {
    const r = transition(at("paused", { question: protectedQ(kind), askingStage: "spec", track: "spec", specMode: "write" }), answered());
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r.state).toMatchObject({ specMode: "write", recordIds: [5], recordKind: "product", answerKind: "product", pendingAnswer: { ids: [5], kind: "product" } });
    expect(r.state.history).toEqual([ENTRY]);
  });
  it("asked by implement under capability it enters the spec stage in record mode (AC-3)", () => {
    const r = transition(at("paused", { question: protectedQ("capability"), askingStage: "implement", plan }), answered());
    expect(r.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "spec", specMode: "record", track: "spec", recordIds: [5], recordKind: "product", answerKind: "product" });
    expect(r.state.history).toContain(ENTRY);
  });
  it("asked by review on an issue PR under capability it parks the PR (AC-3)", () => {
    const r = transition(at("paused", { question: protectedQ("capability"), askingStage: "review", pr: pr3 }), answered());
    expect(r.state).toMatchObject({ stage: "spec", specMode: "record", parkedPr: pr3, pr: null, recordIds: [5], recordKind: "product" });
  });
  it("a follow-up answered while the first protected-change answer is to record records both as product (AC-3)", () => {
    const first = transition(at("paused", { question: protectedQ("capability"), askingStage: "implement", plan }), answered("which one?", 5));
    const asked = { ...first.state, stage: "paused" as const, question: { ...qCapability, follow_up: true, reply_quote: "which one?" }, askingStage: "spec" as const };
    const second = transition(asked, answered("the second", 6));
    expect(second.state).toMatchObject({ recordIds: [5, 6], recordKind: "product", answerKind: "product", pendingAnswer: { ids: [5, 6], kind: "product" } });
    expect(second.state.history.filter((h) => h.includes("protected statement"))).toEqual([ENTRY]);
  });
  it("without the field a capability answer records nothing and a technical one stays technical (AC-3)", () => {
    const cap = transition(at("paused", { question: qCapability, askingStage: "implement", plan }), answered());
    expect(cap.state).toMatchObject({ stage: "implement", recordIds: [], recordKind: null, pendingAnswer: null, history: [] });
    const tech = transition(at("paused", { question: q, askingStage: "implement", plan }), answered());
    expect(tech.state).toMatchObject({ recordKind: "technical", answerKind: "technical", history: [] });
  });
});

describe("spec 125: a block on paths the fix stage named ends by age", () => {
  const sha = "9".repeat(40);
  const FAILED = "A required check failed:\ntest\nFAIL x";
  const fixing = (over: Partial<ChainState> = {}) => at("fix", { track: "spec", pr: pr8, fixes: 1, pendingFixInput: FAILED, ...over });
  const verdictEvent = (paths = [".github/workflows/ci.yml"]): ChainEvent => ({ type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: sha, outOfScope: { ok: true }, result: { head_sha: pr8.head_sha, addressed: [], out_of_scope: { cause: "c", paths } } } as ChainEvent);
  const commentOf = (actions: Action[]) => (actions.find((a) => a.type === "comment") as Extract<Action, { type: "comment" }>).text;
  const firmwareStop = (): ChainEvent => ({ type: "checks", status: "pending", sensitive: false, at: AT, firmware: { block: "workflow", path: ".github/workflows/hil.yml", files: ["firmware/main/x.c"], main_sha: sha } } as ChainEvent);
  const aged = (main_sha = sha): ChainEvent => ({ type: "unblocked", main_sha, by: "age" });

  it("AC-1: a verdict's condition says fix and the board gate's missing workflow says gate", () => {
    expect(transition(fixing(), verdictEvent()).state.blocked?.on).toEqual({ kind: "paths", paths: [".github/workflows/ci.yml"], main_sha: sha, source: "fix" });
    const gate = transition(at("verify", { track: "issue", pr: pr3 }), firmwareStop());
    expect(gate.state.blocked?.on).toEqual({ kind: "paths", paths: [".github/workflows/hil.yml"], main_sha: sha, source: "gate" });
  });

  it("AC-4: a resume by age notes the paths in the history and keeps them as agedPaths", () => {
    const blocked = transition(fixing(), verdictEvent([".github/workflows/ci.yml", "docs/"])).state;
    const r = transition(blocked, aged("8".repeat(40)));
    expect(r.state).toMatchObject({ stage: "verify", checkRerun: null, attempt: 1, blocked: { on: null, since: null, blocks: 1, agedPaths: [".github/workflows/ci.yml", "docs/"] } });
    expect(r.state.history.at(-1)).toBe(`block ended by age: main did not change .github/workflows/ci.yml, docs/ in 24 h of running time; verifying again on origin/main ${"8".repeat(40)}`);
    expect(r.actions).toEqual([{ type: "rebase_push" }, { type: "verify" }]);
    expect(ledgerOf(r.state)).toMatchObject({ blocks: 1 });
    expect(JSON.stringify(ledgerOf(r.state))).not.toContain("agedPaths");
    expect(normalizeChainState(JSON.parse(JSON.stringify(r.state))).blocked?.agedPaths).toEqual([".github/workflows/ci.yml", "docs/"]);
    const claim = { issue: 1, state: r.state, worktree: "/w", started_at: AT, last_activity_at: AT, run_id: null, pendingEvent: aged() };
    expect(validate("claim", claim)).toEqual({ ok: true });
  });

  it("AC-4: a resume without by keeps no agedPaths, and a later block drops them", () => {
    const blocked = transition(fixing(), verdictEvent()).state;
    const plain = transition(blocked, { type: "unblocked", main_sha: sha });
    expect(plain.state.blocked?.agedPaths ?? null).toBeNull();
    expect(plain.state.history).toEqual(blocked.history);
    const resumed = transition(blocked, aged()).state;
    const again = transition({ ...resumed, stage: "fix", pendingFixInput: FAILED }, verdictEvent(["package.json"]));
    expect(again.state.blocked).toMatchObject({ on: { paths: ["package.json"] }, blocks: 2 });
    expect(again.state.blocked).not.toHaveProperty("agedPaths");
  });

  it("AC-6: a fix block's comment says when it ends at the latest; main_green and gate comments do not", () => {
    const one = commentOf(transition(fixing(), verdictEvent()).actions);
    expect(one.endsWith(` If main has not changed it after 24 hours of scheduler running time, the chain rebases and verifies again anyway (block 1 of ${MAX_BLOCKS}).`)).toBe(true);
    const two = commentOf(transition(fixing({ blocked: { on: null, since: null, check: null, main_sha: null, blocks: 1 } }), verdictEvent(["a", "b"])).actions);
    expect(two.endsWith(` If main has not changed any of them after 24 hours of scheduler running time, the chain rebases and verifies again anyway (block 2 of ${MAX_BLOCKS}).`)).toBe(true);
    const green = commentOf(transition(at("verify", { track: "spec", pr: pr8 }), { type: "checks", status: "failed", log: "test\nx", sensitive: false, at: AT, failedId: 41, main: { sha, failed: ["test"] } }).actions);
    expect(green.endsWith("The cause has been filed as a finding.")).toBe(true);
    const gate = commentOf(transition(at("verify", { track: "issue", pr: pr3 }), firmwareStop()).actions);
    expect(gate.endsWith("This has been filed as a finding.")).toBe(true);
  });

  it("AC-7: three blocks, each ended by age, then the verdict is a counted fix with the bound noted", () => {
    let state = fixing();
    for (let n = 1; n <= MAX_BLOCKS; n++) {
      const blocked = transition({ ...state, stage: "fix", pendingFixInput: FAILED }, verdictEvent()).state;
      expect(blocked).toMatchObject({ stage: "blocked", fixes: 0, blocked: { blocks: n } });
      state = transition(blocked, aged()).state;
    }
    const last = transition({ ...state, stage: "fix", pendingFixInput: FAILED }, verdictEvent());
    expect(last.state).toMatchObject({ stage: "verify", fixes: 1, blocked: { blocks: MAX_BLOCKS } });
    expect(last.state.history.at(-1)).toBe("block bound reached");
  });
});

describe("the question check hands the asking stage back its own attempt (spec 139)", () => {
  const r = "a credential request must give setup";
  const chk = (verdict: string, reasoning: string) => ({ type: "stage_ok", stage: "question-check", result: { verdict, reasoning } }) as unknown as ChainEvent;
  const failed = { type: "stage_failed", stage: "question-check", reason: "timeout" } as ChainEvent;
  const asked = (stage: "review" | "spec" | "design"): ChainEvent =>
    stage === "review" ? ({ type: "stage_ok", stage: "review", result: { ...approve, verdict: "escalate", escalation: qCapability }, security: false } as unknown as ChainEvent)
      : ({ type: "stage_ok", stage, result: { verdict: "question", question: qCapability }, scope: { ok: true }, head: "d".repeat(40) } as unknown as ChainEvent);
  const start = (stage: "review" | "spec" | "design") =>
    stage === "review" ? at("review", { pr: pr3, attempt: 1 }) : stage === "spec" ? at("spec", { track: "spec", specMode: "write", attempt: 1 }) : at("design", { track: "spec", attempt: 1 });
  for (const stage of ["review", "spec", "design"] as const) {
    it(`${stage} keeps its one retry when the check failed once before each incomplete verdict`, () => {
      let step = transition(start(stage), asked(stage));
      expect(step.state).toMatchObject({ stage: "question-check", askingAttempt: 1 });
      step = transition(step.state, failed);
      expect(step.state).toMatchObject({ stage: "question-check", attempt: 2 });
      step = transition(step.state, chk("incomplete", r));
      expect(step.state.history).toContain(`${stage} attempt 1: incomplete request: ${r}`);
      expect(step.state.stage).toBe(stage);
      step = transition(step.state, asked(stage));
      step = transition(step.state, failed);
      step = transition(step.state, chk("incomplete", r));
      expect(step.state.history).toContain(`${stage} attempt 1 failed: result: invalid: ${r}`);
      expect(step.state).toMatchObject({ stage, incompleteRequests: 2, rescueRun: false, rescues: 0, specRescues: 0 });
      if (stage === "spec") expect(step.state.specMode).toBe("write");
      expect(step.actions).toEqual([{ type: "run_stage", stage, attempt: 2 }]);
    });
  }
  it("a claim written before this spec reads the asking attempt as 1", () => {
    const s = at("question-check", { attempt: 2, askingStage: "review", askingAttempt: null, incompleteRequests: 1, question: qCapability, pr: pr3 });
    const out = transition(s, chk("incomplete", "why"));
    expect(out.state.history).toContain("review attempt 1 failed: result: invalid: why");
    expect(out.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 2 }]);
  });
  it("decide_yourself past its bound rescues review at attempt 1", () => {
    const s = at("question-check", { attempt: 2, askingStage: "review", askingAttempt: 1, decideReturns: MAX_DECIDE_RETURNS, question: qCapability, pr: pr3 });
    const out = transition(s, chk("decide_yourself", "reason x"));
    expect(out.state.history.join("\n")).toContain("review: decide_yourself: reason x");
    expect(out.state.rescueRun).toBe(true);
  });
  it("ask() records the asking attempt and verify's entry clears it", () => {
    const out = transition(at("review", { pr: pr3, attempt: 2 }), asked("review"));
    expect(out.state).toMatchObject({ stage: "question-check", attempt: 1, askingAttempt: 2 });
    const v = transition(at("verify", { pr: pr3, pendingSince: AT, askingAttempt: 1, checksRerun: true }), { type: "checks", status: "pending", sensitive: false, at: plusH(6), pending: ["ci/test"], conflicts: false });
    expect(v.state).toMatchObject({ stage: "question-check", askingStage: "verify", askingAttempt: null });
  });
});

describe("chain: a stage timeout runs the stage once more before it counts (spec 169)", () => {
  const timeout = (stage: AgentStageName): ChainEvent => ({ type: "stage_failed", stage, reason: "stage timeout", timeout: true });
  const plain = (stage: AgentStageName): ChainEvent => ({ type: "stage_failed", stage, reason: "boom" });
  const writing = () => at("spec", { track: "spec", specMode: "write" });
  const through = (state: ChainState, ...events: ChainEvent[]) => events.reduce((s, e) => transition(s, e).state, state);
  const counters = (s: ChainState) => ({
    attempt: s.attempt, planFailures: s.planFailures, implementFailures: s.implementFailures, fixes: s.fixes, conflictRounds: s.conflictRounds,
    rescues: s.rescues, specRescues: s.specRescues, replans: s.replans, specRevisions: s.specRevisions, rescueRun: s.rescueRun,
    rescueFirstRun: s.rescueFirstRun, rescueOn: s.rescueOn, conflictPending: s.conflictPending, conflictRound: s.conflictRound,
  });

  it.each(["plan", "implement", "review", "fix", "spec", "design", "question-check"] as const)("a first %s timeout reruns it and spends nothing (AC-1)", (stage) => {
    const track = stage === "spec" ? "spec" : stage === "design" ? "design" : "issue";
    const s = at(stage, { track, specMode: "revise", pr: pr3, plan, attempt: 2, planFailures: 1, implementFailures: 1, pendingFixInput: "fix it", askingStage: "implement", question: q });
    const r = transition(s, timeout(stage));
    expect(r.state).toMatchObject({ stage, timeoutRetries: 1 });
    expect(counters(r.state)).toEqual(counters(s));
    expect(r.actions).toEqual([{ type: "run_stage", stage, attempt: 2, ...(stage === "fix" ? { fixInput: "fix it" } : {}) }]);
    expect(r.state.history).toEqual([`${stage} attempt 2 failed: stage timeout`, `${stage} attempt 2: stage timeout, run again without counting it`]);
    if (stage === "spec") expect(r.state.specMode).toBe("revise");
  });

  it("keeps the security profile of a review and the commits of a stopped implement run (AC-1)", () => {
    expect(transition(at("review", { pr: pr3, plan, securityPass: true }), timeout("review")).actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1, profile: "security" }]);
    const stopped = transition(at("implement", { plan }), { type: "stage_failed", stage: "implement", reason: "stage timeout", timeout: true, head: HEAD });
    expect(stopped.state.heldWork).toEqual([{ branch: "issue-1", head: HEAD, carried: "stage timeout" }]);
  });

  it("a timeout then a revised spec binds the PR with nothing spent (AC-7 case 1)", () => {
    const s = through(writing(), timeout("spec"), { type: "stage_ok", stage: "spec", result: revised, scope: { ok: true } });
    expect(s).toMatchObject({ pr: pr8, fixes: 0, specRescues: 0, timeoutRetries: 1 });
    expect(s.history).toContain("spec attempt 1: stage timeout, run again without counting it");
  });

  it("four timeouts in a row reach the spec-track rescue (AC-7 case 2, AC-2, AC-3)", () => {
    const first = through(writing(), timeout("spec"));
    expect(first).toMatchObject({ stage: "spec", attempt: 1, timeoutRetries: 1, specRescues: 0 });
    const second = through(first, timeout("spec"));
    expect(second).toMatchObject({ stage: "spec", attempt: 2, timeoutRetries: 0, specRescues: 0 });
    const third = through(second, timeout("spec"));
    expect(third).toMatchObject({ stage: "spec", attempt: 2, timeoutRetries: 1, specRescues: 0 });
    const fourth = through(third, timeout("spec"));
    expect(fourth).toMatchObject({ stage: "spec", specRescues: 1, rescueRun: true, timeoutRetries: 0 });
    expect(fourth.history).toContain("spec: failed twice: stage timeout");
  });

  it("a failure that is not a timeout counts, and the next attempt gets its own rerun (AC-7 case 3)", () => {
    const counted = through(writing(), timeout("spec"), plain("spec"));
    expect(counted).toMatchObject({ stage: "spec", attempt: 2, timeoutRetries: 0 });
    expect(through(counted, timeout("spec"))).toMatchObject({ stage: "spec", attempt: 2, timeoutRetries: 1, specRescues: 0 });
  });

  it("a fix is rerun once, then escalates (AC-7, AC-2)", () => {
    const s = at("fix", { pr: pr3, plan, fixes: 1, pendingFixInput: "fix it" });
    const first = through(s, timeout("fix"));
    expect(first).toMatchObject({ stage: "fix", fixes: 1, pendingFixInput: "fix it", rescues: 0, rescueRun: false, timeoutRetries: 1 });
    expect(through(first, timeout("fix"))).toMatchObject({ stage: "fix", rescues: 1, rescueRun: true, timeoutRetries: 0 });
  });

  it("a conflict fix is rerun once, then spends a conflict round (AC-7, AC-2)", () => {
    const s = through(at("review", { pr: pr3, plan }), { type: "rebase_conflict", detail: "CONFLICT a.ts" });
    const first = through(s, timeout("fix"));
    expect(first).toMatchObject({ stage: "fix", conflictRounds: 0, conflictPending: true, conflictRound: true, pendingFixInput: s.pendingFixInput, timeoutRetries: 1 });
    expect(through(first, timeout("fix"))).toMatchObject({ stage: "fix", conflictRounds: 1, fixes: 0, rescues: 0, timeoutRetries: 0 });
  });

  it("a rescue run is rerun on the rescue model, then escalates (AC-7, AC-2)", () => {
    const s = at("plan", { rescues: 1, rescueRun: true, rescueFirstRun: true, rescueOn: "issue-1" });
    const first = through(s, timeout("plan"));
    expect(first).toMatchObject({ stage: "plan", rescueRun: true, rescueFirstRun: true, rescueOn: "issue-1", rescues: 1, replans: 0, timeoutRetries: 1 });
    const second = through(first, timeout("plan"));
    expect(second).toMatchObject({ replans: 1, rescueRun: false, timeoutRetries: 0 });
    expect(second.history).toContain("plan: rescue run failed: stage timeout");
  });

  it("a run stopped by its own bounds counts at once (AC-7)", () => {
    const r = through(writing(), { type: "stage_failed", stage: "spec", reason: "max budget reached" });
    expect(r).toMatchObject({ stage: "spec", attempt: 2, timeoutRetries: 0 });
    expect(r.history).toEqual(["spec attempt 1 failed: max budget reached"]);
  });

  it("is chain state, not ledger (AC-4)", () => {
    expect(initialChainState(1).timeoutRetries).toBe(0);
    expect("timeoutRetries" in ledgerOf(at("plan", { timeoutRetries: 1 }))).toBe(false);
    const { timeoutRetries: _absent, ...old } = at("plan");
    expect(normalizeChainState(old).timeoutRetries).toBe(0);
    const claim = { issue: 1, worktree: "/w/1", started_at: AT, last_activity_at: AT, run_id: null };
    expect(validate("claim", { ...claim, state: at("plan", { timeoutRetries: 1 }) })).toEqual({ ok: true });
  });
});

describe("spec 293: a firmware PR behind main's HIL workflow is rebased, not blocked", () => {
  const sha = "9".repeat(40);
  const behind = (extra: object = {}): ChainEvent => ({ type: "checks", status: "pending", sensitive: false, at: AT, firmwareBehind: { path: ".github/workflows/hil.yml", main_sha: sha }, ...extra } as ChainEvent);
  const line = `firmware gate: .github/workflows/hil.yml is on origin/main ${sha} and not on this branch, which was cut before main gained it; rebasing onto origin/main`;

  it("AC-3: stays at verify, rebases and verifies again, counting nothing", () => {
    const from = at("verify", { track: "issue", pr: pr3, checkRerun: "x".repeat(40), unchangedWithoutVerdict: true });
    const r = transition(from, behind());
    expect(r.state).toEqual({ ...from, stage: "verify", checkRerun: null, unchangedWithoutVerdict: false, history: [...from.history, line] });
    expect(r.state.history.at(-1)).toBe(line);
    expect(r.actions).toEqual([{ type: "rebase_push" }, { type: "verify" }]);
  });

  it("AC-3: the same when the event also carries conflicts", () => {
    const from = at("verify", { track: "issue", pr: pr3 });
    expect(transition(from, behind({ conflicts: true }))).toEqual(transition(from, behind()));
  });
});

describe("chain: the scheduler's own verify question never carries the mark (spec 303)", () => {
  const OWN_MARK = "the question check marked the scheduler's own question as a protected change; the mark is not taken, since the question asks for an action and its answer only starts verify's window again";
  const sends = (extra: { protected_change?: boolean; question?: Question } = {}) => ({ type: "stage_ok" as const, stage: "question-check" as const, result: { verdict: "send" as const, reasoning: "r", ...extra } });
  const asked = () => at("question-check", { question: qCapability, askingStage: "verify", pr: pr3 });
  const worded: Question = { kind: "product", question: "Fixed?", options: [{ label: "fixed, re-check", cost: "none" }], recommendation: "fixed, re-check" };

  it("pauses without protected_change and records that the mark was not taken (AC-2)", () => {
    for (const question of [undefined, worded]) {
      const r = transition(asked(), sends({ protected_change: true, question }));
      const sent = { ...(question ?? qCapability), kind: "capability" };
      expect(r.actions).toEqual([{ type: "pause", question: sent, asking: "verify" }]);
      expect((r.actions[0] as { question: Question }).question).not.toHaveProperty("protected_change");
      expect(r.state.question).toEqual(sent);
      expect(r.state.question).not.toHaveProperty("protected_change");
      expect(r.state.history.at(-1)).toBe(OWN_MARK);
    }
  });
  it("adds no history entry on send without the field or with false (AC-2)", () => {
    for (const extra of [{}, { protected_change: false }]) {
      const r = transition(asked(), sends(extra));
      expect(r.state.stage).toBe("paused");
      expect(r.state.history).toEqual([]);
    }
  });
  const paused = (over: Partial<ChainState> = {}) => at("paused", { question: { ...qCapability, protected_change: true }, askingStage: "verify", pr: pr3, pendingSince: AT, checksRerun: true, ...over });

  it("answers a marked verify question as a capability answer: verify again, nothing recorded (AC-3)", () => {
    const r = transition(paused(), answered("re-check now"));
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({ stage: "verify", track: "issue", pr: pr3, parkedPr: null, recordIds: [], recordKind: null, answerKind: "capability", pendingAnswer: null });
    expect(r.state.history.join("\n")).not.toContain("asked to change a protected statement");
  });
  it("keeps an earlier answer's product kind on a spec PR (AC-3)", () => {
    const pendingAnswer = { ids: [4], kind: "product" as const, text: "Question #4: yes" };
    const r = transition(paused({ track: "spec", answer: "Question #4: yes", answerKind: "product", answerQuestionIds: [4], pendingAnswer }), answered("re-check now"));
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({ track: "spec", answerKind: "product", recordIds: [] });
    expect(r.state.pendingAnswer).toEqual(pendingAnswer);
  });
});

const ASKERS = ["plan", "implement", "review", "fix", "spec", "design"] as const;
type Asker = (typeof ASKERS)[number];
const checkFailed: ChainEvent = { type: "stage_failed", stage: "question-check", reason: "timeout" };
const askSession = { harness: "claude" as const, model: "m", session_id: "s", worktree: "/w" };
const heldBefore = [{ branch: "issue-1", head: "a".repeat(40) }];

/** The asking stage's state and the result that carries its question. */
function asking(stage: Asker, attempt: number, question: Question): { state: ChainState; event: ChainEvent } {
  const state = at(stage, {
    attempt, plan: stage === "implement" ? plan : null, pr: stage === "review" || stage === "fix" ? pr3 : null,
    track: stage === "spec" || stage === "design" ? "spec" : "issue", specMode: stage === "spec" ? "write" : null,
    heldWork: heldBefore, history: ["earlier"], resumeSession: askSession,
  });
  const result = stage === "review" ? { ...approve, verdict: "escalate", escalation: question }
    : stage === "spec" || stage === "design" ? { verdict: "question", question } : { escalation: question };
  return { state, event: { type: "stage_ok", stage, result, scope: { ok: true }, security: false, head: HEAD } as unknown as ChainEvent };
}

/** The question, asked and judged by the check, which completes at `checkAttempt`. */
function checked(stage: Asker, attempt: number, checkAttempt: number, question: Question): ChainState {
  const { state, event } = asking(stage, attempt, question);
  const check = transition(state, event).state;
  return checkAttempt === 1 ? check : transition(check, checkFailed).state;
}

describe("a sent question is paused with the asking stage's attempt (spec 330)", () => {
  for (const stage of ASKERS) {
    for (const attempt of [1, 2]) {
      for (const checkAttempt of [1, 2]) {
        it(`${stage} at attempt ${attempt}, check at attempt ${checkAttempt} (AC-1)`, () => {
          const check = checked(stage, attempt, checkAttempt, q);
          expect(check).toMatchObject({ stage: "question-check", askingStage: stage, askingAttempt: attempt, attempt: checkAttempt });
          const sent = transition(check, checkSays("send"));
          expect(sent.actions).toEqual([{ type: "pause", question: q, asking: stage }]);
          expect(sent.state).toEqual({ ...check, stage: "paused", attempt });
          expect(sent.state.resumeSession).toEqual(askSession);
        });
      }
    }
  }
  it("keeps the check's attempt when the asking attempt is missing (AC-1)", () => {
    const check = at("question-check", { attempt: 2, askingStage: "review", askingAttempt: null, question: q, pr: pr3 });
    const older = normalizeChainState({ ...check, askingAttempt: undefined } as unknown as ChainState);
    for (const state of [check, older]) {
      expect(transition(state, checkSays("send")).state).toMatchObject({ stage: "paused", attempt: 2 });
    }
  });
  it("leaves verify's send and answer route as they were, whatever asking attempt is left over (AC-1)", () => {
    for (const protected_change of [false, true]) {
      const check = at("question-check", { attempt: 2, askingStage: "verify", askingAttempt: 1, question: qCapability, pr: pr3, resumeSession: askSession });
      const sent = transition(check, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r", protected_change } });
      expect(sent.state).toMatchObject({ stage: "paused", attempt: 2 });
      expect(sent.state.question).not.toHaveProperty("protected_change");
      const back = transition(sent.state, answered("re-check now"));
      expect(back.actions).toEqual([{ type: "verify" }]);
      expect(back.state).toMatchObject({ stage: "verify", attempt: 1 });
      expect(back.state.conversation ?? null).toBeNull();
    }
  });
});

describe("a conversation turn keeps the asking stage's attempt (spec 330)", () => {
  const settle = (stage: Asker) => ({ type: "stage_ok", stage, security: false, result: { conversation: "settled", decision: "second" } }) as unknown as ChainEvent;
  const invalidTurn = (stage: Asker): ChainEvent => ({ type: "stage_failed", stage, reason: "invalid" });
  const followUpTurn = (stage: Asker, question: Question) => ({ type: "stage_ok", stage, security: false, result: { conversation: "follow_up", escalation: { ...question, follow_up: true, reply_quote: "why not the second?" } } }) as unknown as ChainEvent;
  const routes = [
    { stage: "plan", question: qProduct, deferred: "spec", patch: { specMode: "record" } },
    { stage: "review", question: q, deferred: "fix", patch: { recordAnswer: true } },
  ] as const;

  for (const { stage, question, deferred, patch } of routes) {
    for (const [attempt, checkAttempt] of [[2, 1], [1, 2]]) {
      it(`${stage} at attempt ${attempt}, check at attempt ${checkAttempt} (AC-2, AC-3)`, () => {
        const paused = transition(checked(stage, attempt, checkAttempt, question), checkSays("send")).state;
        const turn = transition(paused, answered("why not the second?", 9));
        const run = { type: "run_stage", stage, attempt, conversation: true };
        expect(turn.actions).toEqual([run]);
        expect(turn.state).toMatchObject({ stage, attempt });
        const next = turn.state.conversation!.next;
        expect(next).toMatchObject({ stage: deferred, attempt: 1, ...patch });
        const deferredActions = turn.state.conversation!.actions;
        expect(deferredActions).toEqual([expect.objectContaining({ type: "run_stage", stage: deferred, attempt: 1 })]);

        const retry = transition(turn.state, invalidTurn(stage));
        expect(retry.actions).toEqual([expect.objectContaining({ type: "thread_reply" }), run]);
        expect(retry.state).toEqual({ ...turn.state, conversation: { ...turn.state.conversation, retried: true } });

        for (const end of [transition(turn.state, settle(stage)), transition(retry.state, settle(stage)), transition(retry.state, invalidTurn(stage))]) {
          expect(end.state).toMatchObject({ stage: deferred, attempt: 1, conversation: null, ...patch });
          expect(end.actions.slice(1)).toEqual(deferredActions);
        }
      });
    }

    it(`${stage} keeps attempt 2 through a follow-up and the next answer (AC-3)`, () => {
      const paused = transition(checked(stage, 2, 1, question), checkSays("send")).state;
      const turn = transition(paused, answered("why not the second?", 9)).state;
      const followUp = transition({ ...turn, askingAttempt: 1 }, followUpTurn(stage, question));
      expect(followUp.state).toMatchObject({ stage: "paused", attempt: 2, askingAttempt: 1, rescues: 0, fixes: 0 });
      const again = transition(followUp.state, answered("why not the second?", 10));
      expect(again.actions).toEqual([{ type: "run_stage", stage, attempt: 2, conversation: true }]);
      expect(again.state).toMatchObject({ stage, attempt: 2 });
    });
  }

  it("a direct work-mode resume still starts at attempt 1 (AC-3)", () => {
    const paused = transition(checked("implement", 2, 1, qCapability), checkSays("send")).state;
    const back = transition(paused, answered("done, the token is set", 9));
    expect(back.actions).toEqual([{ type: "run_stage", stage: "implement", attempt: 1 }]);
    expect(back.state).toMatchObject({ stage: "implement", attempt: 1 });
    expect(back.state.conversation ?? null).toBeNull();
  });
});

describe("spec 352: a refused merge keeps approvals of the unchanged head", () => {
  const H = "b".repeat(40);
  const green = (sensitive: boolean): ChainEvent => ({ type: "checks", status: "green", sensitive, at: AT });
  const reviewed = (security: boolean, result: ReviewResult = approve): ChainEvent => ({ type: "stage_ok", stage: "review", result, security, sensitive: security });
  const refused = (mergeable_state = "blocked"): ChainEvent => ({ type: "merge_result", status: "not_mergeable", detail: "Required status check", main_sha: "m1", mergeable_state });
  const rebased = (after = H, before = H, at_ = AT): ChainEvent => ({ type: "refusal_rebased", before, after, main_sha: "m1", at: at_ });
  const poll = (over: Partial<Extract<ChainEvent, { type: "refusal_poll" }>> = {}): ChainEvent => ({ type: "refusal_poll", head_sha: H, main_sha: "m1", mergeable_state: "blocked", merged: false, at: plusH(0.1), ...over });
  const run_ = (state: ChainState, ...events: ChainEvent[]) => events.reduce((s, e) => transition(s, e).state, state);
  const approved = (sensitive = false) => run_(at("verify", { plan, pr: pr3 }), green(sensitive), reviewed(false), ...(sensitive ? [reviewed(true)] : []));
  const waiting = (sensitive = false) => run_(approved(sensitive), refused(), rebased());

  it("pins the limit and reuses the pending interval and ceiling", () => {
    expect([MAX_UNMOVED_REFUSALS, PENDING_WAIT_S, VERIFY_PENDING_MAX_H]).toEqual([2, 60, 6]);
  });

  it.each([false, true])("sensitive %s: an unmoved rebase waits, and a changed mergeable_state retries without a review (AC-1 to AC-3)", (sensitive) => {
    const a = approved(sensitive);
    expect(a).toMatchObject({ stage: "merge", approvals: { pr: 3, head_sha: H, normal: true, security: sensitive } });
    const w = transition(run_(a, refused()), rebased());
    expect(w.actions).toEqual([{ type: "wait", seconds: 60 }]);
    expect(w.state).toMatchObject({ stage: "verify", conflictRounds: 0, approvals: a.approvals, refusal: { phase: "waiting", count: 1, since: AT } });
    const same = transition(w.state, poll());
    expect(same.actions).toEqual([{ type: "wait", seconds: 60 }]);
    expect(same.state).toMatchObject({ refusal: { phase: "waiting", count: 1, since: AT } });
    const retry = run_(same.state, poll({ mergeable_state: "clean" }));
    expect(retry).toMatchObject({ stage: "verify", refusal: { phase: "retry", mergeable_state: "clean" } });
    const merge = transition(retry, green(sensitive));
    expect(merge.actions).toEqual([{ type: "merge" }]);
    expect(merge.state.approvals).toEqual(a.approvals);
  });

  it("a changed main rebases again, and a second unmoved recovery goes to the stuck fix (AC-3, AC-4)", () => {
    const again = transition(waiting(), poll({ main_sha: "m2" }));
    expect(again.state).toMatchObject({ stage: "verify", refusal: { phase: "recovering", main_sha: "m2", count: 1 } });
    const r = transition(again.state, rebased());
    expect(r.state).toMatchObject({ stage: "fix", rescues: 1, approvals: null, refusal: null, conflictRounds: 0 });
    expect(r.state.pendingFixInput).toContain("Required status check");
    expect(types(r.actions)).toEqual(["run_stage"]);
  });

  it("a second refusal after a permitted retry keeps the count and escalates at 2 (AC-4)", () => {
    const retry = run_(waiting(), poll({ mergeable_state: "clean" }), green(false));
    const second = run_(retry, refused("clean"));
    expect(second.refusal).toMatchObject({ count: 1, since: AT });
    expect(run_(second, rebased())).toMatchObject({ stage: "fix", rescues: 1 });
  });

  it("ends after six hours of running time, not counting downtime (AC-4)", () => {
    const w = waiting();
    expect(run_(w, poll({ at: plusH(6) }))).toMatchObject({ stage: "fix", approvals: null });
    expect(run_(w, poll({ at: plusH(6), downtime_ms: 3_600_000 }))).toMatchObject({ stage: "verify" });
  });

  it("an already merged PR goes back to the merge step (AC-3)", () => {
    expect(run_(waiting(), poll({ merged: true }))).toMatchObject({ stage: "merge" });
  });

  it("a moved head drops the approvals and reviews again (AC-2, AC-5)", () => {
    const n = "c".repeat(40);
    const moved = run_(approved(), refused(), rebased(n));
    expect(moved).toMatchObject({ stage: "verify", conflictRounds: 1, approvals: null, refusal: null, pr: { number: 3, head_sha: n } });
    expect(transition(moved, green(false)).actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    for (const external of [run_(waiting(), poll({ head_sha: n })), run_(approved(), { type: "head_moved", head_sha: n })]) {
      expect(external).toMatchObject({ stage: "verify", approvals: null, refusal: null });
      // A return to the approved SHA does not bring the evidence back.
      expect(run_({ ...external, stage: "merge" }, { type: "head_moved", head_sha: H }).approvals).toBeNull();
    }
  });

  it("missing coverage runs the normal review sequence (AC-1, AC-8)", () => {
    const retry = run_(waiting(false), poll({ mergeable_state: "clean" }));
    expect(transition(retry, green(true)).actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    const legacy = run_(at("merge", { plan, pr: pr3 }), refused(), rebased(), poll({ mergeable_state: "clean" }));
    expect(transition(legacy, green(false)).actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    expect(run_(legacy, green(false), reviewed(false)).approvals).toMatchObject({ normal: true });
  });

  it("findings, a fix and another PR leave no evidence (AC-5)", () => {
    expect(run_(at("review", { plan, pr: pr3, approvals: approved().approvals }), reviewed(false, changes)).approvals).toBeNull();
    const fixed = run_(at("verify", { plan, pr: pr3, approvals: approved().approvals, checkReruns: { head: pr3.head_sha, checks: ["test"] } }), { type: "checks", status: "failed", log: "test\nboom", sensitive: false, at: AT }, fixOk(H));
    expect(fixed.approvals).toBeNull();
    expect(run_(at("fix", { plan, pr: pr3, pendingFixInput: "x", approvals: { pr: 8, head_sha: H, normal: true, security: true } }), fixOk(H)).approvals).toBeNull();
  });

  it("a conflict in the recovery spends the refusal's round and drops the evidence (AC-2)", () => {
    const c = run_(approved(), refused(), { type: "rebase_conflict", detail: "CONFLICT a.ts" });
    expect(c).toMatchObject({ stage: "fix", conflictRounds: 1, conflictPending: true, approvals: null, refusal: null });
  });

  it("records security evidence only from a security run, never from the routing flag (AC-1)", () => {
    const first = run_(at("verify", { plan, pr: pr3 }), green(false), { type: "stage_ok", stage: "review", result: approve, security: false, sensitive: true });
    expect(first).toMatchObject({ stage: "review", securityPass: true });
    // The diff no longer reads as sensitive, so the second pass runs as a normal review.
    expect(run_(first, reviewed(false))).toMatchObject({ stage: "merge", approvals: { normal: true, security: false } });
  });

  it("an approval with findings on a non-sensitive diff still merges, but is not reused (AC-5)", () => {
    const merging = run_(at("verify", { plan, pr: pr3 }), green(false), reviewed(false, { ...changes, verdict: "approve" }));
    expect(merging).toMatchObject({ stage: "merge", approvals: null });
    const retry = run_(merging, refused(), rebased(), poll({ mergeable_state: "clean" }));
    expect(transition(retry, green(false)).actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
  });

  it("an authorized retry keeps the episode's ceiling while its checks are pending (AC-4)", () => {
    const retry = run_(waiting(), poll({ mergeable_state: "clean", at: plusH(5) }));
    const pending = (h: number, refusal_downtime_ms = 0): ChainEvent => ({ type: "checks", status: "pending", sensitive: false, at: plusH(h), refusal_downtime_ms, conflicts: true });
    expect(run_(retry, pending(5.5))).toMatchObject({ stage: "verify", refusal: { phase: "retry", since: AT } });
    expect(run_(retry, pending(6, 3_600_000))).toMatchObject({ stage: "verify" });
    const stuck = transition(run_(retry, pending(5.5)), pending(6));
    expect(stuck.state).toMatchObject({ stage: "fix", rescues: 1, approvals: null, refusal: null, pendingSince: null });
    expect(types(stuck.actions)).toEqual(["run_stage"]);
  });

  it("at the ceiling a changed main or mergeable_state authorizes nothing more (AC-4)", () => {
    for (const change of [{ main_sha: "m2" }, { mergeable_state: "clean" }]) expect(run_(waiting(), poll({ ...change, at: plusH(6) }))).toMatchObject({ stage: "fix", rescues: 1 });
  });

  it.each(["verify", "review"] as const)("a head seen to move in %s is bound, verified, and loses the evidence (AC-5)", (stage) => {
    const n = "c".repeat(40);
    const moved = transition(at(stage, { plan, pr: pr3, securityPass: true, approvals: approved().approvals, resumeSession: { harness: "claude", model: "m", session_id: "s", worktree: "/w" } }), { type: "head_moved", head_sha: n });
    expect(moved.actions).toEqual([{ type: "verify" }]);
    expect(moved.state).toMatchObject({ stage: "verify", securityPass: false, approvals: null, refusal: null, resumeSession: null, pr: { number: 3, head_sha: n } });
  });
});

describe("spec 352 AC-5 with spec 353: a review that sends the spec back keeps no approvals", () => {
  it("clears the approvals and the refusal episode of the parked PR's head", () => {
    const head = "b".repeat(40);
    const before: ChainState = {
      ...initialChainState(1), stage: "review", pr: { number: 3, head_sha: head },
      approvals: { pr: 3, head_sha: head, normal: true, security: false },
      refusal: { phase: "retry", pr: 3, head_sha: head, main_sha: "m", mergeable_state: "dirty", detail: "d", count: 1, since: AT, next_poll_at: null },
    };
    const r = transition(before, { type: "stage_ok", stage: "review", security: false, ownSpec: true,
      result: { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], spec_change: ["AC-1"], escalation: { kind: "other", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "a" } } });
    expect(r.state.stage).toBe("spec");
    expect(r.state.approvals).toBeNull();
    expect(r.state.refusal).toBeNull();
  });
});

describe("spec 387: a draft PR is made ready, not polled or rescued", () => {
  const H = "b".repeat(40);
  const green = (sensitive: boolean): ChainEvent => ({ type: "checks", status: "green", sensitive, at: AT });
  const reviewed = (security: boolean): ChainEvent => ({ type: "stage_ok", stage: "review", result: approve, security, sensitive: security });
  const failed: ChainEvent = { type: "readiness_failed", repository: "o/r", pr: 3, operation: "markPullRequestReadyForReview", failure: "Resource not accessible by integration" };
  const draftEpisode = (phase: "recovering" | "waiting" | "retry", over: Partial<NonNullable<ChainState["refusal"]>> = {}) => ({ phase, pr: 3, head_sha: H, main_sha: "m", mergeable_state: "clean", detail: "Pull Request is still a draft", count: 1, since: AT, next_poll_at: plusH(1), ...over });
  const approvals = (sensitive: boolean) => ({ pr: 3, head_sha: H, normal: true, security: sensitive });

  it("recognizes GitHub's draft refusal only", () => {
    for (const m of ["Pull Request is still a draft", "pull request is still a draft.", "  Pull  Request is still a draft!  "]) expect(isDraftRefusal(m)).toBe(true);
    for (const m of ["Pull Request is not mergeable", "Required status check is expected. This is a draft", "draft", "", null, undefined]) expect(isDraftRefusal(m)).toBe(false);
  });

  it.each(["verify", "merge"] as const)("a readiness failure in %s goes to the question check as a verify question, spending nothing", (stage) => {
    const s = at(stage, { plan, pr: pr3, fixes: 1, conflictRounds: 1, decideReturns: 1, attempt: 2, approvals: approvals(false), refusal: draftEpisode("retry") });
    const r = transition(s, failed);
    expect(r.actions).toEqual([{ type: "run_stage", stage: "question-check", attempt: 1 }]);
    expect(r.state).toMatchObject({ stage: "question-check", askingStage: "verify", askingAttempt: null, pr: pr3, fixes: 1, conflictRounds: 1, decideReturns: 1, refusal: null, approvals: null, pendingSince: null });
    expect(r.state.question).toMatchObject({ kind: "capability" });
    expect(r.state.question?.question).toContain("o/r");
    expect(r.state.question?.question).toContain("#3");
    expect(r.state.question?.question).toContain("markPullRequestReadyForReview");
    expect(r.state.question?.question).toContain("Resource not accessible by integration");
    expect(r.state.question?.options.map((o) => o.label)).toEqual(["PR marked ready", "App can mark it ready again"]);
    expect(JSON.stringify(r.state.question)).not.toMatch(/personal token|disable protection/i);
    expect(r.state.history.at(-1)).toContain("markPullRequestReadyForReview");
  });

  it.each([false, true])("send, answered, then a green result runs the reviews again (sensitive %s)", (sensitive) => {
    const asked = transition(at("verify", { plan, pr: pr3, approvals: approvals(sensitive) }), failed).state;
    const paused = transition(asked, checkSays("send"));
    expect(paused.state.stage).toBe("paused");
    const back = transition(paused.state, answered("PR marked ready", 9));
    expect(back.state).toMatchObject({ stage: "verify", pr: pr3 });
    expect(back.actions.map((a) => a.type)).toContain("verify");
    const g = transition(back.state, green(sensitive));
    expect(g.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    const second = transition(g.state, reviewed(false));
    if (sensitive) expect(second.actions[0]).toMatchObject({ type: "run_stage", stage: "review", profile: "security" });
    else expect(second.state.stage).toBe("merge");
  });

  it("decide_yourself and incomplete verdicts go to the existing fix ladder", () => {
    const asked = transition(at("verify", { plan, pr: pr3 }), failed).state;
    const d = transition(asked, checkSays("decide_yourself", "look at it"));
    expect(d.actions.some((a) => a.type === "run_stage" && a.stage === "fix")).toBe(true);
    const i = transition(asked, { type: "stage_ok", stage: "question-check", result: { verdict: "incomplete", reasoning: "r" } });
    expect(i.state.stage).not.toBe("paused");
  });

  it.each(["recovering", "waiting", "retry"] as const)("a draft episode in phase %s is cleared with no poll, fix or budget, then the reviews run again", (phase) => {
    for (const sensitive of [false, true]) {
      const s = at("verify", { plan, pr: pr3, sensitive, approvals: approvals(sensitive), refusal: draftEpisode(phase), rescues: 0, conflictRounds: 0 });
      const r = transition(s, { type: "draft_cleared" });
      expect(r.actions).toEqual([{ type: "verify" }]);
      expect(r.state).toMatchObject({ stage: "verify", refusal: null, approvals: null, rescues: 0, conflictRounds: 0, fixes: 0, pendingSince: null });
      const g = transition(r.state, green(sensitive));
      expect(g.actions).toEqual([{ type: "run_stage", stage: "review", attempt: 1 }]);
    }
  });
});

describe("chain: a checked waiting plan (spec 391)", () => {
  const result = { verdict: "waiting" as const, waits_for: [5], reason: "needs #5's type", findings: [] };
  const wait = { issues: [5], dropped: [], main_sha: "c".repeat(40) };
  for (const waits of [0, MAX_WAITS - 1, MAX_WAITS]) {
    it(`settles then delegates to blockOnIssues at waits=${waits}`, () => {
      const state = at("plan", { waits, fixes: 2, specAnswers: 1, replans: 1, rescueRun: true, rescueFirstRun: true,
        answer: "use the type", answerQuestionId: 12, answerQuestionIds: [12], answerKind: "technical", recordIds: [12], recordKind: "technical",
        decidedQuestion: q, decideInput: "choose", blocked: { on: null, since: null, check: null, main_sha: null, blocks: 2 } });
      const settled = { ...state, rescueRun: false, rescueFirstRun: false, answer: null, answerQuestionId: null, answerQuestionIds: [], answerKind: null,
        recordIds: [], recordKind: null, decideInput: null, decidedQuestion: null };
      const expected = blockOnIssues(settled, "plan", { ...wait, reason: result.reason });
      // The existing successful-answer wrapper replies before the stage's own actions.
      expected.actions.unshift({ type: "thread_reply", text: "Done: continuing with your answer" });
      expect(transition(state, { type: "stage_ok", stage: "plan", result, wait })).toEqual(expected);
    });
  }
  it("preserves checked exclusions in the existing helper's reason", () => {
    const dropped = [{ issue: 1, class: "unknown" as const }, { issue: 2, class: "done" as const }, { issue: 3, class: "self" as const }];
    const reason = `${result.reason} Not waited for: #1 is not an issue; #2 is already done; #3 is this issue.`;
    const state = at("plan");
    const step = transition(state, { type: "stage_ok", stage: "plan", result, wait: { ...wait, dropped } });
    expect(step).toEqual(blockOnIssues(state, "plan", { ...wait, reason }));
    expect(step.state.plan).toBeNull();
    expect(types(step.actions)).toEqual(["comment", "block"]);
  });
  it("refuses an unchecked waiting result rather than running gates on it", () => {
    expect(() => transition(at("plan"), { type: "stage_ok", stage: "plan", result })).toThrow("checked wait");
  });
});

describe("chain: a wait on other issues (spec 390)", () => {
  const sha = "c".repeat(40);
  const wait = { issues: [9, 5, 9], main_sha: sha, reason: "needs #5 first" };
  it("AC-1: blockOnIssues blocks with a comment then a block, counts the wait and keeps blocks", () => {
    const step = blockOnIssues(at("plan"), "plan", wait);
    expect(step.state).toMatchObject({ stage: "blocked", waits: 1, blocked: { on: { kind: "issues", issues: [5, 9], main_sha: sha }, since: null, check: null, main_sha: sha, blocks: 0 } });
    expect(step.state.history.at(-1)).toBe("plan: waiting for #5, #9: needs #5 first");
    expect(types(step.actions)).toEqual(["comment", "block"]);
    const c = step.actions[0]!;
    if (c.type !== "comment") throw new Error("no comment");
    expect(c.text).toBe("This issue waits for other issues: #5, #9. needs #5 first The chain holds no slot while it waits and plans this issue again when they are closed (wait 1 of 3).");
    expect(step.actions[1]).toEqual({ type: "block", condition: { kind: "issues", issues: [5, 9], main_sha: sha } });
    const at2 = blockOnIssues(at("plan"), "plan", { ...wait, reason: "ask @someone" }).actions[0]!;
    expect(at2.type === "comment" && at2.text.includes("@")).toBe(false);
    const kept = blockOnIssues(at("plan", { blocked: { on: null, since: null, check: null, main_sha: null, blocks: 2 } }), "plan", wait);
    expect(kept.state.blocked?.blocks).toBe(2);
    expect(() => blockOnIssues(at("plan"), "plan", { ...wait, issues: [] })).toThrow();
  });
  it("AC-2: at MAX_WAITS the asking stage's bound is hit and no block is made; waits is kept as blocks is", () => {
    const state = at("plan", { waits: MAX_WAITS });
    const step = blockOnIssues(state, "plan", wait);
    expect(types(step.actions)).not.toContain("block");
    expect(step.state.waits).toBe(MAX_WAITS);
    const bound = transition(state, { type: "stage_failed", stage: "plan", reason: "x" });
    expect(step.state.stage).toBe(bound.state.stage);
    expect(step.state.rescueRun).toBe(true);
    expect(step.state.history.at(-1)).toBe("plan: waited 3 times and asks to wait again for #5, #9: needs #5 first");
    expect(initialChainState(1, null, { ...ledgerOf(initialChainState(1)), waits: 2 }).waits).toBe(2);
    expect(ledgerOf(at("plan", { waits: 0 }))).not.toHaveProperty("waits");
    expect(ledgerOf(at("plan", { waits: 2 })).waits).toBe(2);
    const { waits: _w, ...old } = initialChainState(1);
    expect(normalizeChainState(old).waits).toBe(0);
    const out = transition(at("fix", { waits: 2, track: "spec", pr: pr8, specRescues: MAX_SPEC_RESCUES }), { type: "stage_failed", stage: "fix", reason: "boom" });
    const c = out.actions.find((a) => a.type === "comment");
    expect(c?.type === "comment" && c.text.includes("wait 2/3")).toBe(true);
  });
  it("AC-5: unblocked plans again, keeping every counter, with no rebase or verify", () => {
    const blocked = blockOnIssues(at("plan", { waits: 1, fixes: 1, plan: { verdict: "ready" } as never }), "plan", wait).state;
    const step = transition(blocked, { type: "unblocked", main_sha: sha });
    expect(step.state).toMatchObject({ stage: "plan", attempt: 1, plan: null, waits: 2, fixes: 1, blocked: { on: null, since: null, blocks: 0 } });
    expect(types(step.actions)).toEqual(["comment", "run_stage"]);
    expect(step.actions[1]).toMatchObject({ type: "run_stage", stage: "plan" });
    expect(step.actions[0]).toMatchObject({ text: "The wait ended: #5, #9 are done. The chain plans this issue again." });
    expect(step.state.history.at(-1)).toBe(`wait ended: #5, #9 are done; planning again on origin/main ${sha}`);
    const ab = transition(blocked, { type: "unblocked", main_sha: sha, by: "abandoned", abandoned: [5] });
    expect(ab.actions[0]).toMatchObject({ text: "The wait ended: #5 closed as abandoned. The chain plans this issue again." });
    expect(ab.state.history.at(-1)).toBe("wait ended: #5 closed as abandoned and will not be done; wait only for an open issue that carries the work, and return spec_gap when none does");
    const pending = transition({ ...blocked, pendingAnswer: { text: "a", ids: [1], kind: "product" } as never }, { type: "unblocked", main_sha: sha });
    expect(pending.actions.at(-1)).toMatchObject({ type: "run_stage", stage: "spec" });
    const paths = transition(at("blocked", { pr: pr3, blocked: { on: { kind: "paths", paths: ["a"], main_sha: sha }, since: null, check: null, main_sha: sha, blocks: 1 } }), { type: "unblocked", main_sha: sha });
    expect(types(paths.actions)).toEqual(["rebase_push", "verify"]);
  });
});


describe("spec 403 main update evidence", () => {
  const event = { type: "main_update" as const, before: pr3.head_sha, after: "c".repeat(40), base: "a".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, at: AT };
  const approved = () => at("merge", { pr: pr3, sensitive: true, approvals: { pr: 3, head_sha: pr3.head_sha, normal: true, security: true }, pendingSince: AT, checkRerun: pr3.head_sha, hilJudged: 12 });
  it("binds the updated head, resets all gates and keeps only provenance, not approvals", () => {
    const next = transition(approved(), event);
    expect(next.state).toMatchObject({ stage: "verify", attempt: 1, pr: { number: 3, head_sha: event.after }, approvals: null, refusal: null, resumeSession: null, pendingSince: null, checkRerun: null, hilJudged: null, securityPass: false,
      mainUpdate: { pr: 3, approved_head: event.before, head: event.after, base: event.base, main_sha: event.main_sha, patch_unchanged: true, security: true } });
    expect(next.actions).toEqual([{ type: "verify" }]);
  });
  it("updates old claims and incomplete approvals without scoped provenance", () => {
    for (const approvals of [undefined, null, { pr: 3, head_sha: pr3.head_sha, normal: true, security: false }]) {
      expect(transition({ ...approved(), approvals }, event).state).toMatchObject({ stage: "verify", mainUpdate: null, approvals: null });
    }
  });
  it("loses provenance on external movement, fixes, findings, and track changes", () => {
    const updated = transition(approved(), event).state;
    expect(transition(updated, { type: "head_moved", head_sha: "e".repeat(40) }).state.mainUpdate).toBeNull();
    const review = { ...updated, stage: "review" as const };
    expect(transition(review, { type: "stage_ok", stage: "review", result: changes, security: false }).state.mainUpdate).toBeNull();
    expect(transition({ ...updated, stage: "fix" }, fixOk("e".repeat(40))).state.mainUpdate).toBeNull();
  });
  it("replaces provenance after a later fully approved update", () => {
    const first = transition(approved(), event).state;
    const next = transition({ ...first, stage: "merge", approvals: { pr: 3, head_sha: event.after, normal: true, security: true } }, { ...event, before: event.after, after: "e".repeat(40) });
    expect(next.state.mainUpdate?.approved_head).toBe(event.after);
  });
});

describe("spec 486 AC-3: the stacked event", () => {
  const A = "2026-12-26T01:00:00.000Z";
  const approvals = { pr: 3, head_sha: pr3.head_sha, normal: true, security: false };
  const rec = { head_sha: pr3.head_sha, session: "s" } as never;
  const ev = { type: "stacked" as const, before: pr3.head_sha, after: "c".repeat(40), base: "e".repeat(40), base_pr: 2, base_issue: 1, main_sha: "d".repeat(40), patch_unchanged: true, at: A, review_record: rec, security_review_record: null };
  const merge = (extra: Partial<ChainState> = {}) => at("merge", { pr: pr3, approvals, mergeQueued: { pr: 3, at: "2026-12-26T00:00:00.000Z" }, ...extra });
  it("binds the stacked head in verify with the stack, what was kept and the hold", () => {
    const r = transition(merge(), ev);
    expect(r.actions).toEqual([{ type: "verify" }]);
    expect(r.state).toMatchObject({
      stage: "verify", attempt: 1, pr: { number: 3, head_sha: ev.after }, approvals: null, refusal: null, mainUpdate: null,
      stack: { pr: 3, before: pr3.head_sha, head: ev.after, base: ev.base, base_pr: 2, base_issue: 1, main_sha: ev.main_sha, since: A, patch_unchanged: true, judged_paths: null },
      stackKept: { pr: 3, head: pr3.head_sha, approvals, mainUpdate: null, review_record: rec, security_review_record: null },
      mergeHold: { pr: 3, head: ev.after, since: A }, mergeQueued: { pr: 3, at: "2026-12-26T00:00:00.000Z" },
    });
  });
  it("is refused for a stacked state and when the bound head is not before", () => {
    const stacked = transition(merge(), ev).state;
    expect(() => transition({ ...stacked, stage: "merge" }, ev)).toThrow(/invalid event/);
    expect(() => transition(merge(), { ...ev, before: "f".repeat(40) })).toThrow(/invalid event/);
  });
  it("the merge of P is no undo in the spec and design tracks (spec 482 AC-4 excludes it)", () => {
    for (const track of ["spec", "design", "issue"] as const) {
      const stacked = { ...transition(merge({ track }), ev).state, stage: "merge" as const };
      const r = transition(stacked, { type: "merge_result", status: "merged", specGate: { ok: true } });
      expect(r.state.stack).toBeNull();
      expect(r.state.stackKept).toBeNull();
      expect(r.state.history.join("\n")).not.toContain("stack undone");
      expect(r.actions.some((a) => a.type === "rebase_push")).toBe(false);
    }
  });
});

describe("spec 439 merge hold in the machine", () => {
  const SINCE = "2026-10-27T01:00:00.000Z";
  const upd = { type: "main_update" as const, before: pr3.head_sha, after: "c".repeat(40), base: "a".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, at: SINCE };
  const merge = () => at("merge", { pr: pr3, approvals: { pr: 3, head_sha: pr3.head_sha, normal: true, security: false } });
  const held = (stage: ChainStage, extra: Partial<ChainState> = {}) => at(stage, { pr: pr3, mergeHold: { pr: 3, head: pr3.head_sha, since: SINCE }, ...extra });
  it("AC-1: an update takes the hold with since = at; the holder's own earlier since is kept", () => {
    const first = transition(merge(), upd).state;
    expect(first.mergeHold).toEqual({ pr: 3, head: upd.after, since: SINCE });
    const again = transition({ ...first, stage: "merge", approvals: { pr: 3, head_sha: upd.after, normal: true, security: false } }, { ...upd, before: upd.after, after: "e".repeat(40), at: "2026-10-27T01:30:00.000Z", holdSince: SINCE }).state;
    expect(again.mergeHold).toEqual({ pr: 3, head: "e".repeat(40), since: SINCE });
    const lapsed = transition({ ...first, stage: "merge" }, { ...upd, before: upd.after, after: "e".repeat(40), at: "2026-10-27T05:00:00.000Z" }).state;
    expect(lapsed.mergeHold?.since).toBe("2026-10-27T05:00:00.000Z");
  });
  it("AC-1: a merge result, a conflict and a fresh merge take no hold", () => {
    expect(transition(merge(), { type: "rebase_conflict", detail: "x" }).state.mergeHold ?? null).toBeNull();
    expect(transition(merge(), { type: "merge_result", status: "merged" }).state.mergeHold ?? null).toBeNull();
  });
  it("AC-5: the hold is removed by a head move, a scope failure, a failed check, a changes review, a finding, a question, a pause, a release, a conflict and the merge", () => {
    expect(transition(held("verify"), { type: "head_moved", head_sha: "e".repeat(40) }).state.mergeHold).toBeNull();
    expect(transition(held("verify"), { type: "verify_scope_failed", scope: { ok: false, violations: ["outside.ts"] } }).state).toMatchObject({ stage: "fix", mergeHold: null });
    expect(transition(held("review"), { type: "stage_ok", stage: "review", result: changes, security: false }).state.mergeHold).toBeNull();
    expect(transition(held("merge"), { type: "rebase_conflict", detail: "x" }).state.mergeHold).toBeNull();
    expect(transition(held("merge"), { type: "merge_result", status: "merged" }).state.mergeHold).toBeNull();
    // A failed check, a finding on a normal review, a pause and a release.
    expect(transition(held("verify", { checkReruns: { head: pr3.head_sha, checks: ["FAIL"] } }), { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: plusH(1) }).state).toMatchObject({ stage: "fix", mergeHold: null });
    expect(transition(held("review", { sensitive: true }), { type: "stage_ok", stage: "review", result: { ...approve, findings_on_pr: changes.findings_on_pr }, security: true, sensitive: true }).state).toMatchObject({ stage: "fix", mergeHold: null });
    expect(transition(held("review"), reviewEscalates(qCapability)).state.mergeHold).toBeNull();
    const qc = transition(held("review"), reviewEscalates(qCapability)).state;
    expect(transition(qc, { type: "stage_ok", stage: "question-check", result: { verdict: "send", reasoning: "r" } }).state).toMatchObject({ stage: "paused", mergeHold: null });
    expect(transition(held("review"), { type: "liveness_expired" }).state).toMatchObject({ stage: "released", mergeHold: null });
  });
  it("AC-5: the hold is kept by a pending verify and a wait that resumes review", () => {
    expect(transition(held("verify"), { type: "checks", status: "pending", sensitive: false, at: AT, pending: ["ci/test"] }).state.mergeHold).toEqual({ pr: 3, head: pr3.head_sha, since: SINCE });
    expect(transition(held("review"), { type: "stage_failed", stage: "review", reason: "limit", postpone: true, quota: true } as never).state).toMatchObject({ stage: "waiting", resumeStage: "review", mergeHold: { since: SINCE } });
  });
  it("AC-5: the hold is kept by a board wait, the security pass and the approval back to merge", () => {
    const keptHold = { pr: 3, head: pr3.head_sha, since: SINCE };
    const wait = { entries: [] } as never;
    expect(transition(held("verify"), { type: "board", action: "wait", wait, sensitive: false, at: AT }).state).toMatchObject({ stage: "verify", mergeHold: keptHold });
    const sec = transition(held("review", { sensitive: true, securityPass: false }), { type: "stage_ok", stage: "review", result: approve, security: false });
    expect(sec.state).toMatchObject({ stage: "review", securityPass: true, mergeHold: keptHold });
    const back = transition({ ...sec.state }, { type: "stage_ok", stage: "review", result: approve, security: true });
    expect(back.state).toMatchObject({ stage: "merge", mergeHold: keptHold });
  });
  it("AC-3: mergeQueued survives a fix, a new head and a new approval of the same pull request", () => {
    const q = { pr: 3, at: SINCE };
    const run = (s: ChainState, ...evs: ChainEvent[]) => evs.reduce((st, e) => transition(st, e).state, s);
    const failed = run(at("verify", { plan, pr: pr3, mergeQueued: q, checkReruns: { head: pr3.head_sha, checks: ["test"] } }), { type: "checks", status: "failed", log: "test\nboom", sensitive: false, at: AT });
    expect(failed).toMatchObject({ stage: "fix", mergeQueued: q });
    const fixed = run(failed, fixOk("c".repeat(40)));
    expect(fixed.mergeQueued).toEqual(q);
    const approved2 = run(fixed, { type: "checks", status: "green", sensitive: false, at: AT }, { type: "stage_ok", stage: "review", result: approve, security: false });
    expect(approved2).toMatchObject({ stage: "merge", mergeQueued: q });
  });
  it("AC-5: mergeQueued is carried by every transition", () => {
    const q = { pr: 3, at: SINCE };
    const s = transition(at("verify", { pr: pr3, mergeQueued: q }), { type: "checks", status: "failed", log: "FAIL", sensitive: false, at: AT }).state;
    expect(s.mergeQueued).toEqual(q);
  });
});

describe("spec 547: a block ends the merge-refusal episode", () => {
  const sha = "9".repeat(40);
  const head = pr8.head_sha;
  const refusal = (phase: "recovering" | "waiting" | "retry" = "retry") => ({ phase, pr: 8, head_sha: head, main_sha: "m", mergeable_state: "clean", detail: "d", count: 1, since: AT, next_poll_at: null });
  const approvals = { pr: 8, head_sha: head, normal: true, security: false };
  const line = `block: the merge-refusal episode of PR #8 on head ${head} ends; a refusal after the block starts a new one`;
  const failed = (over: Partial<Extract<ChainEvent, { type: "checks" }>> = {}): ChainEvent => ({ type: "checks", status: "failed", log: "test\nFAIL x.test.ts\nError: boom", sensitive: false, at: AT, failedId: 41, main: { sha, failed: ["test"] }, ...over } as ChainEvent);
  const cases: Array<[string, (over: Partial<ChainState>) => { state: ChainState; actions: Action[] }]> = [
    ["a spec-track main_green block", (o) => transition(at("verify", { track: "spec", pr: pr8, ...o }), failed())],
    ["an issue-track main_green block", (o) => transition(at("verify", { track: "issue", pr: pr8, checkReruns: { head, checks: ["test"] }, ...o }), failed())],
    ["a fix's out-of-scope verdict block", (o) => transition(at("fix", { track: "spec", pr: pr8, fixes: 1, rescueRun: false, pendingFixInput: "A required check failed:\ntest\nFAIL x", ...o }), { type: "stage_ok", stage: "fix", scope: { ok: true }, mainSha: sha, outOfScope: { ok: true }, result: { head_sha: head, addressed: [], out_of_scope: { cause: "c", paths: ["tools/scheduler/test/loop.test.ts"] } } } as ChainEvent)],
    ["the firmware workflow block", (o) => transition(at("verify", { pr: pr8, ...o }), { type: "checks", status: "pending", sensitive: false, at: AT, firmware: { block: "workflow", path: ".github/workflows/hil.yml", files: ["firmware/x.c"], main_sha: sha } } as ChainEvent)],
    ["the board block", (o) => transition(at("verify", { pr: pr8, ...o }), { type: "checks", status: "pending", sensitive: false, at: AT, firmware: { block: "board", status: "offline", bricked: false, main_sha: sha } } as ChainEvent)],
    ["blockOnIssues", (o) => blockOnIssues(at("plan", { pr: pr8, ...o }), "plan", { issues: [5], main_sha: sha, reason: "r" })],
  ];
  it.each(cases)("AC-1: %s clears the refusal, keeps approvals and its actions, and notes once", (_n, make) => {
    const base = make({ approvals });
    const held = make({ approvals, refusal: refusal() });
    expect(held.state.refusal).toBeNull();
    expect(held.state.approvals).toEqual(approvals);
    expect(held.state.stage).toBe("blocked");
    expect(held.actions).toEqual(base.actions);
    expect(held.state.history.filter((h) => h === line)).toHaveLength(1);
    expect(held.state.history.at(-1)).toBe(line);
    expect(base.state.history).not.toContain(line);
    expect({ ...held.state, history: [], refusal: null }).toEqual({ ...base.state, history: [], refusal: null });
  });

  const blockedHolding = (on: unknown, over: Partial<ChainState> = {}) => at("blocked", { pr: pr8, approvals, refusal: refusal("waiting"), blocked: { on, since: null, check: null, main_sha: sha, blocks: 1 } as never, ...over });
  it.each([[undefined], ["age"], ["stops_pipeline"]] as const)("AC-2: a legacy blocked claim resumes to verify without the episode (by %s)", (by) => {
    const on = { kind: "main_green", check: "test", main_sha: sha };
    const ev = { type: "unblocked", main_sha: sha, ...(by ? { by } : {}) } as ChainEvent;
    const held = transition(blockedHolding(on), ev);
    const none = transition(blockedHolding(on, { refusal: null }), ev);
    expect(held.state).toMatchObject({ stage: "verify", refusal: null, approvals });
    expect(held.state.history.indexOf(line)).toBeGreaterThanOrEqual(0);
    expect(held.state.history.filter((h) => h !== line)).toEqual(none.state.history);
    expect(held.state.history.length).toBe(none.state.history.length + 1);
    expect(held.actions).toEqual(none.actions);
  });
  it("AC-2: a legacy blocked claim waiting on issues resumes to plan without the episode", () => {
    const on = { kind: "issues", issues: [5], main_sha: sha };
    const held = transition(blockedHolding(on), { type: "unblocked", main_sha: sha });
    const none = transition(blockedHolding(on, { refusal: null }), { type: "unblocked", main_sha: sha });
    expect(held.state.refusal).toBeNull();
    expect(held.state.history).toContain(line);
    expect(held.state.history.filter((h) => h !== line)).toEqual(none.state.history);
    expect(held.actions).toEqual(none.actions);
    expect(none.state.history).not.toContain(line);
  });
});
