import { fakeRigReader } from "./rig.ts";
import type { Config } from "../../src/config.ts";
import {loadMetricDefinitions} from '../../src/metrics/definitions.ts';
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Octokit } from "octokit";
import { claudeAdapter, claudeHostRefusal } from "../../src/adapters/claude.ts";
import { piAdapter } from "../../src/adapters/pi.ts";
import type { FreeSpace } from "../../src/runner/host-space.ts";
import type { Adapter, StageRun } from "../../src/adapters/types.ts";
import { agentsDir, defaultConfigPath, loadConfig } from "../../src/config.ts";
import { GitHubClient } from "../../src/github/client.ts";
import type { ClearSelector, Notification } from "../../src/notify/types.ts";
import { Scheduler, type SchedulerDeps } from "../../src/service/loop.ts";
import { ServiceLog } from "../../src/service/log.ts";
import { SleepInhibitor } from "../../src/service/inhibit.ts";
import { loadStageDefinitions } from "../../src/stages/definition.ts";
import type { StageInput } from "../../src/stages/prompt.ts";
import { ensureStateDirs, statePaths, type StatePaths } from "../../src/state/paths.ts";
import { mockGitHub, pageLink, type Route } from "./mock-github.ts";
import { git, repoPair } from "./repo-pair.ts";

import {loadRegistry} from '../../src/standing/registry.ts';
import {EVENT_NAMES} from '../../src/standing/events.ts';
import {initializeAgents,readAgentState,writeAgentState} from '../../src/standing/state.ts';
import {ParameterStore} from '../../src/parameters/store.ts';
import {loadParameterDefinitions} from '../../src/parameters/definitions.ts';
import {registryActionsCheck} from '../../src/actions/index.ts';

import {QUESTION_GATES} from '../../src/notify/telegram.ts';
import {recordedNotifier} from '../../src/notify/recorded.ts';

/** Every world's state paths, so a final test can union the event kinds the recorded runs produced (spec 026 AC-2). */
export const worldPaths:StatePaths[]=[];

const script = join(import.meta.dirname, "..", "fixtures", "stage-script.ts");
const events = join(import.meta.dirname, "..", "fixtures", "streams", "claude-success.jsonl");
export const BOT = "panelator-pipeline[bot]";

/** A scripted result: a value, `undefined` for a failed run, `RATE_LIMITED` for a 429, `NETWORK_DOWN` for an unreachable API, or a function of the run that does the agent's git work first. */
export type Scripted = unknown | ((run: StageRun) => unknown);

/** Spec 060 AC-10: a fix result that returns the head unchanged and says the failure's cause lies outside the PR's scope. */
export const OUT_OF_SCOPE = (paths: string[] = [".github/workflows/ci.yml"], cause = "CI's runner has no Chromium, so tools/design-stage/test/render.test.ts fails on every PR") => (run: StageRun) => ({
  head_sha: git(run.worktree, "rev-parse", "HEAD").trim(), addressed: [], out_of_scope: { cause, paths }, findings: [],
});
/** Spec 101 AC-7: a fix result that returns the head unchanged with a finding and no verdict, as the fix runs of issue #116 did. */
export const UNCHANGED_WITH_FINDING = (run: StageRun) => ({
  head_sha: git(run.worktree, "rev-parse", "HEAD").trim(), addressed: [],
  findings: [{ what: "no file in this PR can affect the failing test", where: "tools/scheduler/test/loop.test.ts", evidence: "the PR changes only docs and specs", noticed_how: "reading the failed check" }],
});
/** Spec 101 AC-7: the conflict fix of a resumed spec PR: merge origin/main, resolve `file` by keeping both sides' lines, push, return the head. */
export const MERGE_MAIN_FIX = (file: string) => (run: StageRun) => {
  git(run.worktree, "fetch", "-q", "origin");
  try { git(run.worktree, "merge", "-q", "--no-edit", "origin/main"); } catch { /* the expected conflict */ }
  const ours = git(run.worktree, "show", `HEAD:${file}`).split("\n");
  const theirs = git(run.worktree, "show", `origin/main:${file}`).split("\n");
  writeFileSync(join(run.worktree, file), [...theirs, ...ours.filter((l) => !theirs.includes(l))].join("\n").replace(/\n+$/, "\n"));
  git(run.worktree, "add", "-A");
  git(run.worktree, "commit", "-q", "--no-edit");
  const branch = git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(run.worktree, "push", "-q", "-f", "origin", `HEAD:refs/heads/${branch}`);
  return { head_sha: git(run.worktree, "rev-parse", "HEAD").trim(), addressed: [] };
};
/** A scripted run the vendor rate-limited: the fake harness exits 2 and `judge` reports a 429. */
export const RATE_LIMITED = Symbol("rate-limited");
/** A scripted run whose process cannot be spawned (spec 344 AC-6). */
export const NEVER_STARTS = Symbol("never-starts");
/** A scripted run that meets ChatGPT's usage limit: the fake harness replays the recorded stream and exits 5, and the pi adapter judges it. */
export const CHATGPT_LIMITED = Symbol("chatgpt-limited");
const chatgptEvents = join(import.meta.dirname, "..", "fixtures", "streams", "pi-subscription-limit.jsonl");
/** A scripted run whose harness could not reach the API (spec 045): the fake harness exits 3 and `judge` reports the live reason with no status. */
export const NETWORK_DOWN = Symbol("network-down");
/** Spec 118: a run whose harness login has ended: the fake harness replays the recorded stream and exits 4, and the Claude adapter judges it. */
export const AUTH_FAILED = Symbol("auth-failed");
const authEvents = join(import.meta.dirname, "..", "fixtures", "streams", "claude-auth-failed.jsonl");
/** A scripted run whose every shell command the host refused for a full disk (spec 059): the recorded refusal events and a capability escalation. */
export const HOST_REFUSED = Symbol("host-refused");
const refusedEvents = join(import.meta.dirname, "..", "fixtures", "enospc-events.jsonl");
const refusedResult = { escalation: { kind: "capability", question: "The disk is full; please free the volume.", options: [{ label: "freed", cost: "none" }], recommendation: "freed" }, findings: [] };
/** Free space of every path: ample, so no recorded world depends on the host's disk. */
export const AMPLE_SPACE = async (): Promise<FreeSpace> => ({ bytes: 20 * 2 ** 30, inodes: 1_000_000 });
export const UNREACHABLE_REASON = "API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)";

/** Sanitised vendor records replayed through the real Claude judgement and per-run accounting. */
class ClaudeReplay {
  readonly events: unknown[];
  constructor(events: unknown[]) { this.events = events; }
}
export const replayClaude = (events: unknown[]): unknown => new ClaudeReplay(events);
const isClaudeReplay = (events: unknown[]) => events.some((e) => (e as { type?: string })?.type === "test_claude_replay");

export interface RunSeen {
  prompt: string;
  runId: string;
  resultPath: string;
  resume?:{sessionId:string};
  sessionId:string;
  conversation?:boolean;
  stage: string;
  model: string;
  /** The branch the worktree was on when the run started. */
  branch: string;
  profile: string | null;
  input: StageInput;
}

/** A fake adapter that answers each stage from its script, in order; a missing or `undefined` entry is a failed run. */
export function scripted(results: Record<string, Scripted[]>): Adapter & { ran: string[]; runs: RunSeen[] } {
  const ran: string[] = [];
  const runs: RunSeen[] = [];
  return {
    harness: "fake", quotaHarness: "claude", ran, runs,
    buildCommand(run) {
      ran.push(run.stage);
      runs.push({
        prompt: run.prompt, runId: run.runId, resultPath: run.resultPath,
        resume:run.resume,sessionId:run.sessionId,conversation:run.conversation,
        stage: run.stage, model: run.model, branch: git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim(), profile: run.profile?.name ?? null,
        input: JSON.parse(readFileSync(join(dirname(run.resultPath), "input.json"), "utf8")) as StageInput,
      });
      const next = results[run.stage]?.shift();
      const r = typeof next === "function" ? (next as (run: StageRun) => unknown)(run) : next;
      if (r instanceof ClaudeReplay) {
        const stream = join(dirname(run.resultPath), "replay.jsonl");
        writeFileSync(stream, [...r.events, { type: "test_claude_replay" }].map((e) => JSON.stringify(e)).join("\n") + "\n");
        return { argv: [process.execPath, script, stream, run.resultPath, "1", "0"], env: {} };
      }
      const refused = r === HOST_REFUSED;
      if (r === NEVER_STARTS) return { argv: ["/nonexistent-panelator-bin"], env: {} };
      const argv = [process.execPath, script, r === CHATGPT_LIMITED ? chatgptEvents : refused ? refusedEvents : r === AUTH_FAILED ? authEvents : events, run.resultPath, r === CHATGPT_LIMITED ? "5" : r === AUTH_FAILED ? "4" : r === RATE_LIMITED ? "2" : r === NETWORK_DOWN ? "3" : r === undefined ? "1" : "0", "0"];
      if (r !== undefined && r !== RATE_LIMITED && r !== NETWORK_DOWN && r !== AUTH_FAILED && r !== CHATGPT_LIMITED) argv.push(JSON.stringify(refused ? refusedResult : r));
      return { argv, env: {} };
    },
    judge: (e, exit, t) => isClaudeReplay(e) ? claudeAdapter.judge(e, exit, t) : exit === 5 ? piAdapter.judge(e, 0, false) : exit === 4 ? claudeAdapter.judge(e, exit, t) : t ? { outcome: "timeout", reason: "t", apiErrorStatus: null, finalText: null } : exit === 0 ? { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" } : exit === 2 ? { outcome: "failed", reason: "429", apiErrorStatus: 429, finalText: null } : exit === 3 ? { outcome: "failed", reason: UNREACHABLE_REASON, apiErrorStatus: null, finalText: null } : { outcome: "failed", reason: "exit", apiErrorStatus: null, finalText: null },
    hostRefusal: claudeHostRefusal,
    usage: (e) => isClaudeReplay(e) ? claudeAdapter.usage(e) : ({ cost_usd: 0.1, input_tokens: 10, output_tokens: 5, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
  };
}

export async function standingWorld(results:Record<string,Scripted[]>,freeSpace:(path:string)=>Promise<FreeSpace>=AMPLE_SPACE) {
  const pair=repoPair({'README.md':'standing fixture','agents/running-today.yaml':readFileSync(join(agentsDir,'running-today.yaml'),'utf8')}),paths=statePaths(join(pair.root,'state'));await ensureStateDirs(paths);worldPaths.push(paths);
  const registry=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')));
  registry.operator={...registry['action-audit'],name:'operator',trigger:{schedule:'1h'},actions:['set_parameter','rerun_workflow'],input:'audit-input'};
  const cfg={...loadConfig(defaultConfigPath),firmware:undefined as Config["firmware"],repo:'o/r',required_checks:['test'],slots:1};
  const parameters=new ParameterStore(paths,loadParameterDefinitions(join(agentsDir,'parameters.yaml'),cfg,registry));
  let now=new Date('2026-10-01T00:00:00Z');await initializeAgents(paths,registry,parameters,now);
  // The infra health agent (spec 064) is due every six hours and would take the one slot these worlds script; tests that run it unpause it.
  await writeAgentState(paths,'infra-health',{...(await readAgentState(paths,'infra-health'))!,paused:true,paused_by:'maintainer'});
  // Likewise the disclosure check (spec 552), due every six hours; its tests unpause it.
  await writeAgentState(paths,'disclosure-check',{...(await readAgentState(paths,'disclosure-check'))!,paused:true,paused_by:'maintainer'});
  // Likewise the credential check (spec 099), due daily.
  await writeAgentState(paths,'credential-check',{...(await readAgentState(paths,'credential-check'))!,paused:true,paused_by:'maintainer'});
  const issues:{number:number;title:string;body:string;user:{login:string};labels:{name:string}[];created_at:string}[]=[];
  const comments=new Map<number,unknown[]>();
  const closed=new Map<number,(typeof issues)[number]>();
  /** `failCreateAt`: the Nth issue creation after it is set answers 500 (spec 028's crash tests). */
  const hooks={failCreateAt:0,creates:0};
  let nextNumber=100,nextAdvisory=1;
  /** Spec 552: the draft advisories the listing serves, and the ids the check closed. */
  const advisories:{ghsa_id:string;summary:string;severity:string|null;description:string|null;created_at:string}[]=[],closedAdvisories:string[]=[];
  const routes:Route[]=[
    {method:'GET',path:/^\/repos\/o\/r\/issues$/,reply:()=>({body:issues})},
    {method:'GET',path:/^\/repos\/o\/r\/issues\/comments\/(\d+)$/,reply:m=>({body:{id:Number(m[1]),node_id:'C_'+m[1],user:{login:'adam26davidson'},body:'',created_at:'2026-10-20T00:00:00Z'}})},
    {method:'POST',path:/^\/graphql$/,reply:(_m,b)=>/node\(id/.test(String((b as {query?:string}).query))?{body:{data:{node:{author:{login:'adam26davidson'},body:'',lastEditedAt:null,userContentEdits:{totalCount:0,nodes:[]}}}}}:({body:{data:{repository:{issues:{totalCount:issues.length}}}}})},
    {method:'GET',path:/^\/repos\/o\/r\/issues\/(\d+)\/timeline$/,reply:()=>({body:[]})},
    {method:'GET',path:/^\/repos\/o\/r\/issues\/(\d+)\/comments$/,reply:m=>({body:comments.get(Number(m[1]))??[]})},
    {method:'POST',path:/^\/repos\/o\/r\/issues\/(\d+)\/comments$/,reply:(m,b)=>{const cs=comments.get(Number(m[1]))??[];const c={id:cs.length+1,body:(b as {body:string}).body,user:{login:BOT},created_at:now.toISOString()};cs.push(c);comments.set(Number(m[1]),cs);return {body:c};}},
    {method:'POST',path:/^\/repos\/o\/r\/issues$/,reply:(_m,b)=>{if(hooks.failCreateAt&&++hooks.creates===hooks.failCreateAt)return {status:422,body:{message:'mock: create failed'}};const i=b as {title:string;body:string;labels:string[]};const number=nextNumber++;issues.push({number,title:i.title,body:i.body,user:{login:BOT},labels:i.labels.map(name=>({name})),created_at:now.toISOString()});return {status:201,body:{number}};}},
    // Spec 223, 240: the reflection's apply labels its ranked items (addLabels). Only the ranking labels are served: these worlds
    // script their slots on every other label call (the claim's in-progress) answering 404, as an unrouted call does.
    {method:'POST',path:/^\/repos\/o\/r\/issues\/(\d+)\/labels$/,reply:(m,b)=>{if(!['["bottleneck"]','["ranked:meta"]','["ranked:charter"]'].includes(JSON.stringify((b as {labels:string[]}).labels)))return {status:404,body:{message:'mock: no route for a label other than a ranking label'}};const i=issues.find(i=>i.number===Number(m[1]))??closed.get(Number(m[1]));if(!i)return {status:404,body:{message:'Not Found'}};for(const name of (b as {labels:string[]}).labels)if(!i.labels.some(l=>l.name===name))i.labels.push({name});return {body:i.labels};}},
    {method:'DELETE',path:/^\/repos\/o\/r\/issues\/(\d+)\/labels\/abandoned$/,reply:m=>{const i=issues.find(i=>i.number===Number(m[1]));if(i)i.labels=i.labels.filter(l=>l.name!=='abandoned');return {status:204,body:null};}},
    // Spec 028: a PATCH with a body sets it (setIssueBody); any other PATCH closes, which takes the issue out of the open list and keeps it for a read by number.
    {method:'PATCH',path:/^\/repos\/o\/r\/issues\/(\d+)$/,reply:(m,b)=>{const i=issues.findIndex(i=>i.number===Number(m[1]));if(i<0)return {body:{}};if(typeof (b as {body?:string}).body==='string'){issues[i]!.body=(b as {body:string}).body;return {body:{}};}closed.set(issues[i]!.number,issues[i]!);issues.splice(i,1);return {body:{}};}},
    {method:'GET',path:/^\/repos\/o\/r\/issues\/(\d+)$/,reply:m=>{const n=Number(m[1]);const i=issues.find(i=>i.number===n)??closed.get(n);if(!i)return {status:404,body:{message:'Not Found'}};return {body:{...i,number:n,state:closed.has(n)?'closed':'open',closed_at:closed.has(n)?now.toISOString():null}};}},
    {method:'POST',path:/^\/repos\/o\/r\/actions\/runs\/\d+\/(rerun|cancel)$/,reply:()=>({status:202,body:{}})},
    {method:'GET',path:/^\/repos\/o\/r\/security-advisories$/,reply:()=>({body:advisories})},
    {method:'PATCH',path:/^\/repos\/o\/r\/security-advisories\/([^/]+)$/,reply:m=>{closedAdvisories.push(m[1]!);const i=advisories.findIndex(a=>a.ghsa_id===m[1]);if(i>=0)advisories.splice(i,1);return {body:{}};}},
    {method:'POST',path:/^\/repos\/o\/r\/security-advisories$/,reply:()=>({status:201,body:{ghsa_id:`GHSA-fixture-${nextAdvisory++}`}})},
    {method:'GET',path:/^\/repos\/o\/r\/commits\/[^/]+\/check-runs$/,reply:()=>({body:{total_count:1,check_runs:[{id:1,name:'test',status:'completed',conclusion:'success'}]}})},
  ];
  const mock=mockGitHub(routes),gh=new GitHubClient(new Octokit({auth:'x',throttle:{enabled:false},request:{fetch:mock.fetch}}),'o/r'),adapter=scripted(results),notifications:Notification[]=[],clears:ClearSelector[]=[],clearFails={v:false};
  const deps:SchedulerDeps={openaiReader:async()=>({ok:false,reason:'spawn'}),cfg,paths,registry,parameters,gh,botLogin:BOT,notifier:recordedNotifier({notify:async n=>{notifications.push(n);return {channel:QUESTION_GATES.includes(n.gate)?"log" as const:"telegram" as const};},clear:async sel=>{if(clearFails.v)throw new Error('clear boom');clears.push(sel);}},paths),stages:loadStageDefinitions(join(agentsDir,'stages')),agentsDir,metrics:loadMetricDefinitions(join(agentsDir,'metrics')),repoDir:pair.repo,binDir:join(pair.root,'bin'),adapterFor:()=>adapter,systemdScope:false,now:()=>now,log:()=>{},freeSpace:(path)=>freeSpace(path),rigEvidence:fakeRigReader(),fetchOrigin:async()=>{},unitActive:async()=>false,stopUnit:async()=>{},serviceLog:new ServiceLog(paths.serviceLog),inhibitor:new SleepInhibitor({enabled:false}),fastForward:async()=>({moved:false,changedPaths:[]}),sleep:async()=>{},monotonic:()=>0,requestRestart:()=>{}};
  let probeCause:string|null=null;deps.probeHost=async()=>probeCause;
  let harnessCause:string|null=null;const harnessProbes={count:0};deps.probeHarness=async()=>{harnessProbes.count++;return harnessCause;};
  const scheduler=new Scheduler(deps);
  return {advisories,closedAdvisories,pair,paths,registry,parameters,deps,scheduler,adapter,mock,gh,issues,closed,hooks,comments,notifications,clears,clearFails,setNow:(value:Date)=>{now=value;},/** Spec 100: what the host probe reports from now on (null: the host can work). */setProbe:(cause:string|null)=>{probeCause=cause;},/** Spec 118: what the harness probe reports from now on (null: a run can authenticate). */setHarness:(cause:string|null)=>{harnessCause=cause;},harnessProbes};
}

export interface MockPr { number: number; head: string; sha: string; body: string; state: "open" | "closed"; merged: boolean; /** Spec 297: who opened it (a hand-made PR is the maintainer's unless said) and whether its head is in another repository. */ author?: string; fork?: boolean; /** Spec 393: the title a pull request summary reports. */ title?: string; /** Spec 486 AC-8: the squash commit on main. */ mergeCommit?: string }
export interface MockComment { id: number; author: string; body: string; at: string }

/**
 * One issue (#7) on a mocked GitHub backed by a real bare origin: stages commit and push in their worktree and open
 * PRs here; a merge squashes the PR's branch into origin's main, a branch DELETE removes it from origin.
 */
export async function chainWorld(opts: {
  files: Record<string, string>;
  issueBody?: string;
  labels?: string[];
  results: Record<string, Scripted[]>;
  /** Spec 031: issue #7 does not exist until the children scan files it (the first created issue becomes #7). */
  issueFromScan?: boolean;
  /** Spec 059: the free-space reader of the pre-flight check; ample when unset. */
  freeSpace?: (path: string) => Promise<FreeSpace>;
  /** Spec 065 AC-7: a second open issue (#8) with this body, and how many chains the loop may run at once. */
  second?: { body: string };
  /** Spec 391: independently controlled prerequisite issues, assigned so intake leaves them alone. */
  predecessors?: { number: number; title: string; body?: string; state?: "open" | "closed"; labels?: string[] }[];
  slots?: number;
  /** Spec 100: the host probe's answer as a function of the tick count (1 for the first): its cause, or null when the host can work. Passing when unset. */
  host?: (tick: number) => string | null | Promise<string | null>;
  /** Spec 118: the harness probe's answer as a function of the tick count; passing when unset. */
  harnessProbe?: (tick: number) => string | null;
}) {
  const pair = repoPair(opts.files);
  const paths: StatePaths = statePaths(join(pair.root, "state"));
  worldPaths.push(paths);
  await ensureStateDirs(paths);
  // GitHub's side of a merge: a clone that squashes a PR branch into main and pushes it.
  const side = join(pair.root, "github-side");
  execFileSync("git", ["clone", "-q", pair.origin, side], { stdio: "ignore" });

  const cfg = { ...loadConfig(defaultConfigPath), firmware: undefined as Config["firmware"], repo: "o/r", required_checks: ["test"], state_dir: paths.root, slots: opts.slots ?? 1, rescue_model: "claude-rescue-test" };
  // A rescue model distinct from every stage model, so a run shows whether it was the rescue (AC-1).
  const labels = new Set(opts.labels ?? ["validated", "class:product"]);
  // Spec 126 AC-6: #8 has its own labels, so what a claim or a block puts on #7 does not make #8 ineligible.
  const predecessors = new Map((opts.predecessors ?? []).map((p) => [p.number, { ...p, state: p.state ?? "open", labels: new Set(p.labels ?? []) }]));
  const predecessorIssue = (p: (typeof predecessors extends Map<number, infer P> ? P : never)) => ({
    number: p.number, title: p.title, body: p.body ?? "", state: p.state, labels: [...p.labels].map((name) => ({ name })),
    user: { login: BOT, type: "Bot" }, assignees: [{ login: cfg.maintainer }], created_at: "2026-10-01T00:00:00Z",
  });
  const secondLabels = new Set(labels);
  const labelsOf = (n: string) => (n === "7" ? labels : n === "8" ? secondLabels : null);
  const labelLog: string[] = [];
  const comments: MockComment[] = [];
  const secondComments: MockComment[] = [];
  /** Spec 060: what a commit's required `test` check reports; green unless a test sets it. */
  type CheckReport = { status: string; conclusion: string | null; completed_at?: string | null };
  let checkFor: (sha: string) => CheckReport = () => ({ status: "completed", conclusion: "success" });
  const rerequested: number[] = [];
  /** Spec 404: the shas whose check runs were requested, in order. */
  const checkRequests: string[] = [];
  const rerunFailedJobs: number[] = [];
  /** Spec 398: the workflow runs asked to re-run whole, and the status the mock answers (202 unless a test sets another). */
  const reruns: number[] = [];
  let rerunStatus = 202;
  /** Spec 398: the check-run id and workflow run the one check run on origin main's head names; default as for every sha. */
  let mainRun: { id: number; run: number } | null = null;
  const prComments: { pr: number; body: string }[] = [];
  const prs = new Map<number, MockPr>();
  const addedByPr = new Map<number, string[]>();
  const mergeRequests: number[] = [];
  /** Spec 352: the `mergeable_state` GitHub reports, and how many merge PUTs it still refuses. */
  let mergeableState = "clean";
  let refusals = 0;
  let issueTitle = "Thing";
  let issueBody = opts.issueBody ?? "Spec: specs/010-thing/spec.md";
  let issueOpen = true;
  let secondBody = opts.second?.body ?? "";
  let secondOpen = true;
  let nextId = 100;
  // Spec 031: issues the children scan created, in order; the first becomes #7 when `issueFromScan`, the rest are #8 and up.
  let issue7Exists = !opts.issueFromScan;
  let nextCreated = opts.issueFromScan ? 7 : 8;
  const filed: { number: number; title: string; body: string; labels: string[]; author: string }[] = [];
  const otherIssues = () => filed.filter((f) => f.number !== 7);
  const listing = (state: string) => {
    const seven = issue7Exists && (state === "all" || (state === "open") === issueOpen) ? [issue()] : [];
    const others = state === "closed" ? [] : otherIssues().map((f) => ({ number: f.number, title: f.title, body: f.body, user: { login: f.author, type: "Bot" }, labels: f.labels.map((name) => ({ name })), created_at: "2026-10-01T00:00:00Z", state: "open" }));
    const second = opts.second && (state === "all" || (state === "open") === secondOpen) ? [secondIssue()] : [];
    const before = [...predecessors.values()].filter((p) => state === "all" || p.state === state).map(predecessorIssue);
    return [...seven, ...second, ...others, ...before];
  };

  const originRef = (branch: string): string | null => {
    try {
      return git(pair.origin, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`).trim();
    } catch {
      return null;
    }
  };
  /** An open PR's head follows its branch on origin, as on GitHub. */
  const headOf = (pr: MockPr) => (pr.state === "open" ? originRef(pr.head) ?? pr.sha : pr.sha);
  const issue = () => ({
    number: 7, title: issueTitle, body: issueBody, user: { login: BOT, type: "Bot" }, labels: [...labels].map((name) => ({ name })), state: issueOpen ? "open" : "closed",
    created_at: "2026-10-01T00:00:00Z", updated_at: new Date().toISOString(),
  });
  const secondIssue = () => ({
    number: 8, title: "Other thing", body: secondBody, user: { login: BOT, type: "Bot" }, labels: [...secondLabels].map((name) => ({ name })), state: secondOpen ? "open" : "closed",
    created_at: "2026-10-01T00:00:00Z", updated_at: new Date().toISOString(),
  });
  const logLabel = (n: number, entry: string) => labelLog.push(n === 7 ? entry : `#${n} ${entry}`);
  const commentJson = (c: MockComment) => ({ id: c.id, user: { login: c.author }, body: c.body, created_at: c.at });

  const routes: Route[] = [
    { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (_m, _b, url) => ({ body: listing(url.searchParams.get("state") ?? "open"), headers: pageLink(url, 1, 1) }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/(\d+)$/, reply: (m) => ({ body: { id: Number(m[1]), node_id: "C_" + m[1], user: { login: "adam26davidson" }, body: "", created_at: "2026-10-20T00:00:00Z" } }) },
    { method: "POST", path: /^\/graphql$/, reply: (_m, b) => /node\(id/.test(String((b as { query?: string }).query)) ? { body: { data: { node: { author: { login: "adam26davidson" }, body: "", lastEditedAt: null, userContentEdits: { totalCount: 0, nodes: [] } } } } } : ({ body: { data: { repository: { issues: { totalCount: listing(/CLOSED/.test(String((b as { query?: string }).query)) ? "all" : "open").length } } } } }) },
    {
      method: "POST", path: /^\/repos\/o\/r\/issues$/, reply: (_m, b) => {
        const i = b as { title: string; body: string; labels: string[] };
        const number = nextCreated++;
        filed.push({ number, title: i.title, body: i.body, labels: i.labels, author: BOT });
        if (number === 7) { issue7Exists = true; issueTitle = i.title; issueBody = i.body; labels.clear(); for (const l of i.labels) labels.add(l); }
        return { status: 201, body: { number } };
      },
    },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/\d+\/timeline$/, reply: () => ({ body: [] }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/8$/, reply: () => ({ body: secondIssue() }) },
    { method: "PATCH", path: /^\/repos\/o\/r\/issues\/8$/, reply: (_m, b) => { const u = b as { body?: string }; if (u.body !== undefined) secondBody = u.body; return { body: secondIssue() }; } },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ body: issue() }) },
    { method: "PATCH", path: /^\/repos\/o\/r\/issues\/7$/, reply: (_m, b) => { const u = b as { body?: string; state?: string }; if (u.body !== undefined) issueBody = u.body; if (u.state === "closed") issueOpen = false; return { body: issue() }; } },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/(\d+)$/, reply: (m) => {
      const p = predecessors.get(Number(m[1]));
      return p ? { body: predecessorIssue(p) } : { status: 404, body: { message: "Not Found" } };
    } },
    {
      method: "POST", path: /^\/repos\/o\/r\/issues\/(\d+)\/labels$/, reply: (m, b) => {
        for (const l of (b as { labels: string[] }).labels) {
          labelsOf(m[1])?.add(l);
          logLabel(Number(m[1]), `+${l}`);
        }
        return { body: [] };
      },
    },
    {
      method: "DELETE", path: /^\/repos\/o\/r\/issues\/(\d+)\/labels\/([^/]+)$/, reply: (m) => {
        const name = decodeURIComponent(m[2]);
        labelsOf(m[1])?.delete(name);
        logLabel(Number(m[1]), `-${name}`);
        return { body: {} };
      },
    },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/7\/comments$/, reply: (_m, _b, url) => ({ body: comments.map(commentJson), headers: pageLink(url, 1, 1) }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/8\/comments$/, reply: (_m, _b, url) => ({ body: secondComments.map(commentJson), headers: pageLink(url, 1, 1) }) },
    {
      method: "POST", path: /^\/repos\/o\/r\/issues\/(\d+)\/comments$/, reply: (m, b) => {
        const body = (b as { body: string }).body;
        const c: MockComment = { id: nextId++, author: BOT, body, at: new Date().toISOString() };
        if (m[1] === "7") comments.push(c);
        else prComments.push({ pr: Number(m[1]), body });
        if (m[1] === "8") secondComments.push(c);
        return { status: 201, body: commentJson(c) };
      },
    },
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: (_m, _b, url) => {
        const head = url.searchParams.get("head")?.replace(/^o:/, "");
        return { body: [...prs.values()].filter((pr) => pr.state === "open" && (head === undefined || pr.head === head)).map((pr) => ({ number: pr.number, user: { login: pr.author ?? cfg.maintainer }, head: { ref: pr.head, repo: { id: pr.fork ? 2 : 1 } }, base: { repo: { id: 1 } } })) };
      },
    },
    // Spec 065: the files an open PR adds; a hand-made PR's are set with `addedByPr`, the scheduler's own are the diff of its branch's commits on origin.
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)\/files$/, reply: (m) => ({ body: (addedByPr.get(Number(m[1])) ?? []).map((filename) => ({ filename, status: "added" })) }),
    },
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m) => {
        const pr = prs.get(Number(m[1]));
        if (!pr) return { status: 404, body: { message: "Not Found" } };
        return { body: { number: pr.number, title: pr.title ?? `pr ${pr.number}`, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: pr.head, sha: headOf(pr) }, html_url: "u", body: pr.body, mergeable: true, mergeable_state: mergeableState, merged: pr.merged, state: pr.state, // GitHub reports the test merge commit of an open pull request here; only a merged one holds the landed commit.
 merge_commit_sha: pr.merged ? (pr.mergeCommit ?? null) : "e".repeat(40) } };
      },
    },
    {
      method: "PATCH", path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m, b) => {
        const pr = prs.get(Number(m[1]))!;
        if ((b as { state?: string }).state === "closed") {
          Object.assign(pr, { sha: headOf(pr), state: "closed" });
          // GitHub keeps a closed PR's head at refs/pull/<n>/head (spec 113).
          git(pair.origin, "update-ref", `refs/pull/${pr.number}/head`, pr.sha);
        }
        return { body: {} };
      },
    },
    {
      method: "PUT", path: /^\/repos\/o\/r\/pulls\/(\d+)\/merge$/, reply: (m, b) => {
        const pr = prs.get(Number(m[1]))!;
        mergeRequests.push(pr.number);
        if (refusals > 0) { refusals--; return { status: 405, body: { message: "Required status check is expected." } }; }
        const sha = headOf(pr);
        if (pr.state !== "open" || (b as { sha?: string }).sha !== sha) return { status: 409, body: { message: "head moved or PR closed" } };
        git(side, "fetch", "-q", "origin");
        git(side, "checkout", "-q", "-B", "main", "origin/main");
        git(side, "merge", "-q", "--squash", `origin/${pr.head}`);
        git(side, "commit", "-q", "-m", `PR #${pr.number}`);
        git(side, "push", "-q", "origin", "main");
        Object.assign(pr, { sha, state: "closed", merged: true, mergeCommit: git(side, "rev-parse", "HEAD").trim() });
        // The issue PR's "Closes #7" closes the issue; a spec PR closes nothing (AC-21).
        if (pr.head === "issue-7") issueOpen = false;
        if (pr.head === "issue-8") secondOpen = false;
        return { body: { merged: true, message: "ok" } };
      },
    },
    {
      method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => {
        const branch = decodeURIComponent(m[1]);
        if (originRef(branch) === null) return { status: 422, body: { message: "Reference does not exist" } };
        git(pair.origin, "update-ref", "-d", `refs/heads/${branch}`);
        return { status: 204, body: null };
      },
    },
    {
      method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
      reply: (m) => {
        checkRequests.push(m[1]);
        const onMain = mainRun !== null && git(pair.origin, "rev-parse", "main").trim() === m[1];
        const ids = onMain ? mainRun! : { id: 41, run: 500 };
        return { body: { total_count: 1, check_runs: [{ id: ids.id, name: "test", details_url: `https://github.com/o/r/actions/runs/${ids.run}/job/600`, ...checkFor(m[1]) }] } };
      },
    },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/(\d+)\/rerun$/, reply: (m) => { reruns.push(Number(m[1])); return rerunStatus === 202 ? { status: 201, body: {} } : { status: rerunStatus, body: { message: "mock: refused" } }; } },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/(\d+)\/rerun-failed-jobs$/, reply: (m) => { rerunFailedJobs.push(Number(m[1])); return { status: 201, body: {} }; } },
    { method: "POST", path: /^\/repos\/o\/r\/check-runs\/(\d+)\/rerequest$/, reply: (m) => { rerequested.push(Number(m[1])); return { status: 201, body: {} }; } },
    // Spec 229 AC-1: the job's steps; the failed one is named on the chain.transition of a failed check.
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/\d+$/, reply: () => ({ body: { steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run sdk/rust/check.sh", conclusion: "failure" }] } }) },
    { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/\d+\/logs$/, reply: () => ({ body: "FAIL tools/design-stage/test/render.test.ts\nError: browserType.launch: Executable doesn't exist\n" }) },
  ];
  const gh = mockGitHub(routes);
  const adapter = scripted(opts.results);
  const notifications: Notification[] = [];
  const clears: ClearSelector[] = [];
  const logs: Record<string, unknown>[] = [];
  const registry=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')));
  const parameters=new ParameterStore(paths,loadParameterDefinitions(join(agentsDir,'parameters.yaml'),cfg,registry));
  await initializeAgents(paths,registry,parameters,new Date());
  // AC-7: the recorded issue chains are unchanged when no standing agent can run.
  // Keep the filer paused here; separate recorded runs below exercise its event delivery.
  await writeAgentState(paths,'findings-filer',{...(await readAgentState(paths,'findings-filer'))!,paused:true,paused_by:'maintainer'});
  // The infra health agent (spec 064) wakes on the alarms these worlds raise; it keeps its events and does not run.
  await writeAgentState(paths,'infra-health',{...(await readAgentState(paths,'infra-health'))!,paused:true,paused_by:'maintainer'});
  // The disclosure check (spec 552), due every six hours, would take the one slot these worlds script.
  await writeAgentState(paths,'disclosure-check',{...(await readAgentState(paths,'disclosure-check'))!,paused:true,paused_by:'maintainer'});
  const deps: SchedulerDeps = {
    openaiReader: async () => ({ ok: false, reason: 'spawn' }),
    cfg, paths, registry, parameters, gh: new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch } }), "o/r"),
    notifier: recordedNotifier({ notify: async (n) => { notifications.push(n); return { channel: QUESTION_GATES.includes(n.gate) ? "log" as const : "telegram" as const }; }, clear: async (sel) => { clears.push(sel); } }, paths),
    stages: loadStageDefinitions(join(agentsDir, "stages")), agentsDir, repoDir: pair.repo, binDir: join(pair.root, "bin"),
    adapterFor: () => adapter, systemdScope: false, now: () => new Date(), log: (rec) => { logs.push(rec); },
    rigEvidence: fakeRigReader(),
    fetchOrigin: async () => { git(pair.repo, "fetch", "-q", "origin"); },
    unitActive: async () => false, stopUnit: async () => {}, freeSpace: (path) => (opts.freeSpace ?? AMPLE_SPACE)(path),
    botLogin: BOT, serviceLog: new ServiceLog(paths.serviceLog), inhibitor: new SleepInhibitor({ enabled: false }),
    fastForward: async () => ({ moved: false, changedPaths: [] }), sleep: async () => {}, monotonic: () => 0, requestRestart: () => {},
    probeHost: async () => (opts.host ?? (() => null))(ticks),
    probeHarness: async () => { harnessProbes.count++; return (opts.harnessProbe ?? (() => null))(ticks); },
  };
  const harnessProbes = { count: 0 };
  let ticks = 0;
  const scheduler = new Scheduler(deps);

  return {
    harnessProbes,deps,scheduler,pair, paths, cfg, gh, filed, adapter, notifications, clears, logs, labels, labelLog, comments, prComments, prs, addedByPr, mergeRequests,
    rerequested, rerunFailedJobs, reruns, checkRequests,
    /** Spec 352: refuse the next `n` merge PUTs, reporting `state` as the PR's `mergeable_state`. */
    refuseMerges(n: number, state: string) { refusals = n; mergeableState = state; },
    /** Spec 352: what `mergeable_state` is from now on. */
    setMergeableState(state: string) { mergeableState = state; },
    /** Spec 060: what each commit's `test` check reports from now on. */
    setChecks(fn: (sha: string) => CheckReport) { checkFor = fn; },
    /** Spec 398: the check run on origin main's head gets its own id and workflow run. */
    setMainRun(id: number, run: number) { mainRun = { id, run }; },
    /** Spec 398: the status the mock answers a whole-run re-run with. */
    setRerunStatus(status: number) { rerunStatus = status; },
    /** Spec 060: a commit on origin's main (as a merge of another PR would be) touching `files`; the new head. */
    moveMain(files: Record<string, string>): string {
      git(side, "fetch", "-q", "origin");
      git(side, "checkout", "-q", "-B", "main", "origin/main");
      for (const [p, c] of Object.entries(files)) {
        mkdirSync(join(side, p, ".."), { recursive: true });
        writeFileSync(join(side, p), c);
      }
      git(side, "add", "-A");
      git(side, "commit", "-q", "-m", "main moves");
      git(side, "push", "-q", "origin", "main");
      return git(side, "rev-parse", "HEAD").trim();
    },
    get issueOpen() { return issueOpen; },
    get issueBody() { return issueBody; },
    get secondBody() { return secondBody; },
    /** Spec 391: a predecessor closes independently of this world's own implementation PR. */
    closePredecessor(n: number, abandoned = false) {
      const p = predecessors.get(n);
      if (!p) throw new Error(`unknown predecessor ${n}`);
      p.state = "closed";
      if (abandoned) p.labels.add("abandoned");
    },
    /** One tick, then wait for the chains it started to stop (ended, paused or waiting). */
    async tick() {
      ticks++;
      const t = await scheduler.tick();
      for (let i = 0; i < 600 && scheduler.active > 0; i++) await new Promise((r) => setTimeout(r, 50));
      if (scheduler.active > 0) throw new Error("chain still running after 30s");
      await scheduler.sweepIdle();
      return t;
    },
    /** A maintainer comment on the issue, a minute after now so it follows the question by id and by time. */
    reply(body: string): MockComment {
      const c: MockComment = { id: nextId++, author: cfg.maintainer, body, at: new Date(Date.now() + 60_000).toISOString() };
      comments.push(c);
      return c;
    },
    /** The bot's question comments, oldest first. */
    questions(): MockComment[] {
      return comments.filter((c) => c.author === BOT && c.body.startsWith("### Question for the maintainer"));
    },
    /** A file on origin's main, or null. */
    onMain(path: string): string | null {
      try {
        return git(pair.origin, "show", `main:${path}`);
      } catch {
        return null;
      }
    },
    /** A stage's git work: write `files`, commit and push the worktree's branch; the new head. */
    push(run: StageRun, files: Record<string, string>, msg = "work"): string {
      for (const [p, c] of Object.entries(files)) {
        mkdirSync(join(run.worktree, p, ".."), { recursive: true });
        writeFileSync(join(run.worktree, p), c);
      }
      git(run.worktree, "add", "-A");
      git(run.worktree, "commit", "-q", "-m", msg);
      const branch = git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim();
      git(run.worktree, "push", "-q", "-f", "origin", `HEAD:refs/heads/${branch}`);
      return git(run.worktree, "rev-parse", "HEAD").trim();
    },
    /** A stage opening PR `n` from the worktree's branch at `sha`. */
    openPr(run: StageRun, n: number, sha: string, body = `Closes #${run.issue}`): void {
      const head = git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim();
      prs.set(n, { number: n, head, sha, body, state: "open", merged: false, author: BOT });
    },
    /** Every non-GET call, as `METHOD path`, in order. */
    writes(): string[] {
      return gh.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
    },
  };
}

export type ChainWorld = Awaited<ReturnType<typeof chainWorld>>;
