import { TelegramClient } from '../src/telegram/client.ts';
import { telegramChannel } from '../src/telegram/channel.ts';
import { fakeTelegram } from './helpers/fake-telegram.ts';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { agentsDir } from "../src/config.ts";
import { BLOCK_PATHS_MAX_S, BLOCK_PENDING_RECHECK_S, BLOCK_RECHECK_S, Scheduler, type SchedulerDeps } from "../src/service/loop.ts";
import { recordDowntime } from "../src/service/host.ts";
import { openIndex } from "../src/events/index.ts";
import { listClaims, readClaim, writeClaim } from "../src/state/claims.ts";
import { statePaths } from "../src/state/paths.ts";
import { initialChainState, transition } from "../src/chain/machine.ts";
import type { Claim } from "../src/state/claims.ts";
import { applyActions } from "../src/chain/driver.ts";
import { listBlocked, writeBlocked, type BlockedRecord } from "../src/state/blocked.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git } from "./helpers/repo-pair.ts";
import { awsWorld } from "./helpers/aws.ts";
import { hilRun } from "./helpers/hil.ts";
import { ME, BOT_LOGIN, comment, issue, routes, setup, claimedPayloads, pausedState, record, waiting, firstStep, waitFor, settled, logLines, labelCalls, serviceRecords, type Harness, rmClaim, holdingDrive, grantLog, readyClaim, withStanding, answeredRoutes, recordingInhibitor } from "./helpers/loop-harness.ts";

describe("Scheduler.tick: fair slot scheduling, failure and crash windows (spec 016)", () => {
  it("claims no second issue in the same grant when the first claim's label fails after its claim file (AC-7, AC-8)", async () => {
    const log = grantLog();
    const failLabel: Route = { method: "POST", path: /^\/repos\/o\/r\/issues\/1\/labels$/, reply: () => ({ status: 422, body: { message: "Validation Failed" } }) };
    const h = await setup([failLabel, ...routes([issue(1), issue(2)])], 1, log.drive);
    h.allowErrors(/^claim 1: /);
    const t = await h.s.tick();
    await settled(h.s);
    expect(t.claimed).toEqual([]);
    expect(t.errors).toEqual([expect.stringContaining("claim 1:")]);
    expect((await listClaims(h.paths)).map((c) => c.issue)).toEqual([1]);
    expect(log.grants).toEqual([]);
    expect(labelCalls(h.gh, 2)).toEqual([]);
  }, 30_000);

  it("starts a claim carrying an answered event, left by a crash after a resume, before a standing agent and other claims (AC-1)", async () => {
    const log = grantLog();
    const h = await setup(routes([]), 1, log.drive);
    await withStanding(h, log);
    await readyClaim(h, 4);
    await writeClaim(h.paths, {
      issue: 9, state: pausedState(), worktree: join(h.pair.worktrees, "issue-9"), started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null,
      pendingEvent: { type: "answered", answer: "Use the file store.", questionId: 500 },
    });
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.standing).toEqual([]);
    expect(log.grants).toEqual(["chain:9"]);
    await rmClaim(h, 9);
    await log.release("chain:9", h.s);
    // The answered start did not take a turn: the standing agent still goes first.
    await h.s.tick();
    await settled(h.s, 1);
    expect(log.grants).toEqual(["chain:9", "standing"]);
    await log.release("standing", h.s);
  }, 30_000);
});
describe("Scheduler.run", () => {
  it("ticks immediately, again after a detected sleep, and writes the stopped trailer on stop (AC-4, AC-31)", async () => {
    const { s, deps, paths, setNow, setMono } = await setup(routes([]));
    let ticks = 0;
    const origTick = s.tick.bind(s);
    s.tick = async () => { ticks++; return origTick(); };
    const sleeps: number[] = [];
    let refreshes = 0;
    deps.refreshToken = async () => { refreshes++; };
    deps.sleep = async (ms) => {
      sleeps.push(ms);
      if (sleeps.length === 1) { setNow(new Date("2026-10-12T13:00:00Z")); setMono(1000); } // wall jumped an hour, monotonic 1 s: slept
      if (sleeps.length === 2) s.stop("SIGTERM");
    };
    await s.run();
    expect(ticks).toBe(2);
    expect(refreshes).toBe(1);
    const log = readFileSync(paths.serviceLog, "utf8");
    expect(log).toContain('"kind":"resumed"');
    expect(log).toContain('"during":"sleep"');
    expect(log.trim().split("\n").pop()).toContain('"kind":"stopped"');
  }, 30_000);
});
describe('Scheduler.tick: main check watcher (spec 036)',()=>{
 const checkRoute:Route={method:'GET',path:/^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/,reply:()=>({body:{total_count:1,check_runs:[{id:9,name:'test',status:'completed',conclusion:'failure',details_url:'https://github.com/o/r/actions/runs/4242/job/9'}]}})};
 async function harness(){
  const h=await setup([...routes([]),checkRoute]);
  const {loadRegistry}=await import('../src/standing/registry.ts');
  const {EVENT_NAMES}=await import('../src/standing/events.ts');
  const {registryActionsCheck}=await import('../src/actions/index.ts');
  const {loadParameterDefinitions}=await import('../src/parameters/definitions.ts');
  const {ParameterStore}=await import('../src/parameters/store.ts');
  const {initializeAgents,readAgentState}=await import('../src/standing/state.ts');
  const loaded=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')));
  // The checked-in infra health agent subscribes to `ci_failure_main` (spec 064); these tests need a registry without a subscriber.
  const all:typeof loaded={...loaded,'infra-health':{...loaded['infra-health'],trigger:{...loaded['infra-health'].trigger,events:['infra_alarm']}}};
  const a=all['action-audit'];
  const subscribed={...all,'action-audit':{...a,trigger:{...a.trigger,events:[...(a.trigger.events??[]),'ci_failure_main']}}};
  h.deps.cfg.required_checks=['test'];
  const use=async(registry:typeof all)=>{h.deps.registry=registry;h.deps.parameters=new ParameterStore(h.paths,loadParameterDefinitions(join(agentsDir,'parameters.yaml'),h.deps.cfg,registry));await initializeAgents(h.paths,registry,h.deps.parameters,h.deps.now());};
  const checkCalls=()=>h.gh.calls.filter(c=>c.url.includes('/check-runs'));
  const sha=()=>git(h.pair.repo,'rev-parse','origin/main').trim();
  return {...h,all,subscribed,use,checkCalls,sha,readAgentState};
 }
 it('makes no check-run call when no agent subscribes (AC-1)',async()=>{
  const h=await harness();await h.use(h.all);const t=await h.s.tick();
  expect(h.checkCalls()).toHaveLength(0);expect(existsSync(h.paths.mainChecks)).toBe(false);expect(t.errors.filter(e=>e.startsWith('main checks:'))).toEqual([]);
 },30000);
 it('a subscriber turns the watcher on (AC-2)',async()=>{
  const h=await harness();await h.use(h.subscribed);await h.s.tick();
  const calls=h.checkCalls();expect(calls).toHaveLength(1);expect(calls[0].url).toContain(h.sha());
  const st=(await h.readAgentState(h.paths,'action-audit'))!;
  expect(st.pending_events.map(e=>({event:e.event,payload:e.payload}))).toEqual([{event:'ci_failure_main',payload:{check:'test',run_id:4242,sha:h.sha()}}]);
 },30000);
 it('subscribing later resumes from the stored state (AC-3)',async()=>{
  const h=await harness();const stored=JSON.stringify({$sha:h.sha(),test:'failed'});writeFileSync(h.paths.mainChecks,stored);
  await h.use(h.all);await h.s.tick();
  expect(readFileSync(h.paths.mainChecks,'utf8')).toBe(stored);expect(h.checkCalls()).toHaveLength(0);
  await h.use(h.subscribed);await h.s.tick();
  expect(h.checkCalls()).toHaveLength(1);expect((await h.readAgentState(h.paths,'action-audit'))!.pending_events).toEqual([]);
 },30000);
 it('an unparseable main-checks.json is read as no previous state, logged once and rewritten (spec 526 AC-4)',async()=>{
  const h=await harness();await h.use(h.subscribed);writeFileSync(h.paths.mainChecks,'');
  const t=await h.s.tick();
  expect(t.errors.filter(e=>e.startsWith('main checks:'))).toEqual([]);
  const recs=()=>serviceRecords(h.paths).filter(r=>r.kind==='state-file-unreadable'&&r.file===h.paths.mainChecks);
  expect(recs()).toHaveLength(1);
  expect(JSON.parse(readFileSync(h.paths.mainChecks,'utf8'))).toEqual({$sha:h.sha(),test:'failed'});
  await h.s.tick();expect(recs()).toHaveLength(1);
 },30000);
 it('a main-checks.json that cannot be read is still recorded as a main checks error (spec 526 AC-5)',async()=>{
  const h=await harness();await h.use(h.subscribed);mkdirSync(h.paths.mainChecks);h.allowErrors(/^main checks: /);
  const t=await h.s.tick();
  expect(t.errors.filter(e=>e.startsWith('main checks:'))).toHaveLength(1);
  expect(serviceRecords(h.paths).filter(r=>r.kind==='state-file-unreadable'&&r.file===h.paths.mainChecks)).toEqual([]);
 },30000);
 // Spec 220 AC-5: the watcher also reads the watched checks, which no PR requires.
 const yankedRoute=(runs:{id:number,name:string,conclusion:string}[]):Route=>({method:'GET',path:/^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/,reply:()=>({body:{total_count:runs.length,check_runs:runs.map(r=>({details_url:`https://github.com/o/r/actions/runs/${r.id+1000}/job/${r.id}`,...r,status:'completed'}))}})});
 async function watchedHarness(runs:{id:number,name:string,conclusion:string}[]){
  const h=await setup([yankedRoute(runs),...routes([])]);
  const {loadRegistry}=await import('../src/standing/registry.ts');
  const {EVENT_NAMES}=await import('../src/standing/events.ts');
  const {registryActionsCheck}=await import('../src/actions/index.ts');
  const {loadParameterDefinitions}=await import('../src/parameters/definitions.ts');
  const {ParameterStore}=await import('../src/parameters/store.ts');
  const {initializeAgents,readAgentState}=await import('../src/standing/state.ts');
  const loaded=loadRegistry(join(agentsDir,'standing'),EVENT_NAMES,registryActionsCheck(join(agentsDir,'actions.yaml')));
  const registry={...loaded,'infra-health':{...loaded['infra-health'],trigger:{...loaded['infra-health'].trigger,events:['ci_failure_main']}}};
  h.deps.cfg.required_checks=['test'];h.deps.cfg.watched_checks=['yanked'];h.deps.registry=registry;
  h.deps.parameters=new ParameterStore(h.paths,loadParameterDefinitions(join(agentsDir,'parameters.yaml'),h.deps.cfg,registry));await initializeAgents(h.paths,registry,h.deps.parameters,h.deps.now());
  const sha=git(h.pair.repo,'rev-parse','origin/main').trim();
  const events=async()=>(await readAgentState(h.paths,'infra-health'))!.pending_events.filter(e=>e.event==='ci_failure_main').map(e=>e.payload);
  return {...h,sha,events};
 }
 it('a failed watched check emits ci_failure_main once per sha and is recorded beside the required ones (spec 220 AC-5)',async()=>{
  const h=await watchedHarness([{id:9,name:'test',conclusion:'success'},{id:11,name:'yanked',conclusion:'failure'},{id:12,name:'other',conclusion:'failure'}]);
  await h.s.tick();await h.s.tick();
  expect(await h.events()).toEqual([{check:'yanked',run_id:1011,sha:h.sha}]);
  expect(JSON.parse(readFileSync(h.paths.mainChecks,'utf8'))).toEqual({$sha:h.sha,test:'passing',yanked:'failed'});
 },30000);
 it('the event carries the workflow run id from details_url, not the check run id, and null without one (spec 008 AC-4)',async()=>{
  const h=await watchedHarness([{id:149122008046,name:'test',conclusion:'failure',details_url:'https://github.com/o/r/actions/runs/48537898333/job/149122008046'} as never,{id:12,name:'yanked',conclusion:'failure',details_url:null} as never]);
  await h.s.tick();
  expect(await h.events()).toEqual([{check:'test',run_id:48537898333,sha:h.sha},{check:'yanked',run_id:null,sha:h.sha}]);
 },30000);
 it('a head with no watched run has no key for it and emits nothing (spec 220 AC-5)',async()=>{
  const h=await watchedHarness([{id:9,name:'test',conclusion:'success'}]);
  await h.s.tick();
  expect(await h.events()).toEqual([]);
  expect(JSON.parse(readFileSync(h.paths.mainChecks,'utf8'))).toEqual({$sha:h.sha,test:'passing'});
 },30000);
 it('an undefined or empty registry makes no check-run call (AC-4)',async()=>{
  const h=await harness();h.deps.registry=undefined;await h.s.tick();expect(h.checkCalls()).toHaveLength(0);
  h.deps.registry={};await h.s.tick();expect(h.checkCalls()).toHaveLength(0);
 },30000);
});
describe("Telegram attaches when connected (spec 043)", () => {
  const poller = async (s: Scheduler, server: Awaited<ReturnType<typeof fakeTelegram>>, logs: Record<string, unknown>[], hook: () => void = () => {}) => {
    const { TelegramPoller } = await import("../src/telegram/poller.ts");
    const client = new TelegramClient("secret", 42, server.url);
    return new TelegramPoller(client, join(tmpdir(), `tg-offset-${Math.random()}.json`), 1, async () => {}, (r) => logs.push(r), async () => { await new Promise((r) => setTimeout(r, 5)); }, undefined, () => { s.setTelegram(telegramChannel(client)); hook(); });
  };
  const until = async (f: () => boolean) => { await waitFor({ condition: f }); };
  const question = { kind: "product" as const, question: "Which layout?", options: [{ label: "second", cost: "none" }], recommendation: "second" };
  const claimFor = async (h: Awaited<ReturnType<typeof setup>>, n: number) => {
    const claim = { issue: n, state: { ...initialChainState(n), stage: "plan" as const }, worktree: join(h.pair.worktrees, `issue-${n}`), started_at: h.deps.now().toISOString(), last_activity_at: h.deps.now().toISOString(), run_id: null };
    await writeClaim(h.paths, claim);
    return claim;
  };
  const pause = (h: Awaited<ReturnType<typeof setup>>, claim: Awaited<ReturnType<typeof claimFor>>) =>
    applyActions(h.deps, claim, [{ type: "pause", question, asking: "plan" }]);
  it("spec 090 AC-3/AC-4: a pause before the connection is an issue question with telegram null; after it, a Telegram one", async () => {
    const h = await setup(routes([waiting(), issue(8)]), 1, firstStep);
    const { s, deps, paths, gh } = h;
    const driverLog: Record<string, unknown>[] = [];
    deps.log = (r) => { driverLog.push(r as Record<string, unknown>); };
    const server = await fakeTelegram(); const logs: Record<string, unknown>[] = []; let hooked = 0;
    // Keep the outage active until it is cleared below, regardless of retry count or how long the pause takes.
    server.fail("getMe", 500, Infinity);
    const p1 = await poller(s, server, logs, () => hooked++);
    p1.start();
    try {
      await until(() => logs.some((l) => l.status === "connecting"));
      expect(deps.telegram).toBeFalsy();
      await pause(h, await claimFor(h, 7));
      expect(hooked).toBe(0);
      const first = (await listPaused(paths)).find((x) => x.issue === 7);
      expect(first?.telegram).toBeNull();
      const posts = gh.calls.filter((c) => c.method === "POST" && c.url === "/repos/o/r/issues/7/comments").map((c) => (c.body as { body: string }).body);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toContain(`@${deps.cfg.maintainer}`);
      expect(posts[0]).toContain("Reply in a comment on this issue; the scheduler resumes on your reply.");
      const sent7 = logLines(paths).filter((e) => e.issue === 7 && e.event === "sent");
      expect(sent7).toHaveLength(1);
      expect(sent7[0].channel).toBe("issue");
      expect(sent7[0]).not.toHaveProperty("telegram_message_id");
      expect(driverLog.some((l) => l.kind === "telegram-send-failed")).toBe(false);
      expect(server.requests.some((q) => q.method === "sendMessage")).toBe(false);
      await p1.stop();
      server.fail("getMe", 200, 0);
      const p2 = await poller(s, server, logs, () => hooked++);
      p2.start();
      await until(() => hooked === 1);
      await p2.stop();
      await pause(h, await claimFor(h, 8));
      expect(server.sent).toHaveLength(1);
      const second = (await listPaused(paths)).find((x) => x.issue === 8);
      expect(second?.telegram?.sent).toBe(true);
      expect(second?.telegram?.message_id).toBeTruthy();
      const sent8 = logLines(paths).filter((e) => e.issue === 8 && e.event === "sent");
      expect(sent8).toHaveLength(1);
      expect(sent8[0].channel).toBe("telegram");
      expect((await listPaused(paths)).find((x) => x.issue === 7)?.telegram).toBeNull();
    } finally { await p1.stop(); await server.close(); }
  }, 30000);
  it("AC-4: a tick completes while getMe is failing", async () => {
    const { s } = await setup(routes([]));
    const server = await fakeTelegram(); const logs: Record<string, unknown>[] = []; let hooked = 0;
    // Keep the outage active until cleanup, regardless of retry count or tick duration.
    server.fail("getMe", 500, Infinity);
    const p = await poller(s, server, logs, () => hooked++);
    p.start();
    try {
      await until(() => logs.some((l) => l.status === "connecting"));
      await Promise.race([s.tick(), new Promise((_, rej) => setTimeout(() => rej(new Error("tick hung")), 10000))]);
      expect(logs.some((l) => l.status === "connected")).toBe(false);
      expect(hooked).toBe(0);
    } finally { await p.stop(); await server.close(); }
  }, 30000);
});
describe("Scheduler.tick: a chain blocked on main (spec 060)", () => {
  const blockedState = (over: Record<string, unknown> = {}) => ({
    ...initialChainState(7), stage: "blocked" as const, track: "spec" as const, pr: { number: 8, head_sha: "f".repeat(40) }, blocked: { on: null, since: null, check: "test", main_sha: null, blocks: 1 }, ...over,
  });
  const mainHead = (h: Harness) => git(h.pair.repo, "rev-parse", "origin/main").trim();
  const block = async (h: Harness, condition: BlockedRecord["condition"], over: Partial<BlockedRecord> = {}) =>
    writeBlocked(h.paths, { issue: 7, state: blockedState(), worktree: join(h.pair.worktrees, "issue-7"), since: "2026-10-12T11:00:00Z", condition, pr: { number: 8, head_sha: "f".repeat(40) }, last_check: null, ...over });
  /** A commit on origin's main touching `files`, through a scratch clone. */
  const moveMain = (h: Harness, files: Record<string, string>) => {
    const dir = join(h.pair.root, `mover-${Math.random().toString(36).slice(2)}`);
    git(h.pair.root, "clone", "-q", h.pair.origin, dir);
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), c);
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "move main");
    git(dir, "push", "-q", "origin", "main");
  };
  const checkRoute = (state: { calls: string[]; conclusion: string | null; status: string; noRun?: boolean }): Route => ({
    method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
    reply: (m) => {
      state.calls.push(m[1]);
      if (state.noRun) return { body: { total_count: 0, check_runs: [] } };
      return { body: { total_count: 1, check_runs: [{ id: 5, name: "test", status: state.status, conclusion: state.conclusion }] } };
    },
  });

  it("an unblocked stopper takes the one free slot before an ordinary answered paused issue (spec 370 AC-2)", async () => {
    const STOP = "stops-pipeline";
    const comments = { 8: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] };
    const run = async (label: string[]) => {
      const order: number[] = [];
      const h = await setup(routes([waiting(["validated", "class:product", "in-progress", ...label]), issue(8, ["validated", "class:product", "in-progress"])], {}, comments), 1, async (_d, claim) => { order.push(claim.issue); return claim; });
      const base = mainHead(h);
      await block(h, { kind: "paths", paths: ["README.md"], main_sha: base });
      await writePaused(h.paths, record({ issue: 8, state: { ...pausedState(), ...initialChainState(8), stage: "paused", askingStage: "plan", question: record().question } as never, nonce: "nonce-8" }));
      moveMain(h, { "README.md": "x\n" });
      await h.s.tick();
      await settled(h.s);
      return order[0];
    };
    expect(await run([STOP])).toBe(7);
    expect(await run([])).toBe(8); // control: without the label the ordinary answered resume keeps its place
  }, 60_000);

  it("a blocked issue holds no slot, is not on the shortlist, and a paths condition resumes only on a named file (AC-4, AC-7)", async () => {
    const log = grantLog();
    const h = await setup(routes([waiting(["validated", "class:product", "in-progress"]), issue(8, ["validated", "class:product", "priority"])]), 1, log.drive);
    const base = mainHead(h);
    await block(h, { kind: "paths", paths: [".github/workflows/ci.yml", "docs/"], main_sha: base });
    // The slot is free for other work, but issue 7 is not offered as a new claim.
    const first = await h.s.tick();
    await settled(h.s, 1);
    expect(first.held).toBe(0);
    expect(first.claimed).toEqual([8]);
    await log.release("chain:8", h.s);
    await rmClaim(h, 8);
    moveMain(h, { "README.md": "x\n" });
    expect((await h.s.tick()).claimed).not.toContain(7);
    await settled(h.s, 1);
    expect(await listBlocked(h.paths)).toHaveLength(1);
    await log.release("chain:8", h.s);
    await rmClaim(h, 8).catch(() => {});
    moveMain(h, { ".github/workflows/ci.yml": "x\n" });
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toContain(7);
    expect(log.grants).toContain("chain:7");
    expect(await listBlocked(h.paths)).toEqual([]);
    const claim = (await readClaim(h.paths, 7))!;
    expect(claim.pendingEvent).toEqual({ type: "unblocked", main_sha: mainHead(h) });
    expect(claimedPayloads(h.paths, 7)).toStrictEqual([{}]); // spec 095 AC-1
    expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).toMatchObject({ issue: 7, condition: { kind: "paths" } });
    await log.release("chain:7", h.s);
  }, 30_000);

  describe("a wait on issues (spec 390 AC-4)", () => {
    /** Issue 7 waits for `named`; `reads` is what GET /issues/n gives for a closed one (state and labels), absent ones are 404. */
    const waitWorld = async (open: number[], reads: Record<number, string[] | null>) => {
      const reqs: number[] = [];
      const readRoute: Route = {
        method: "GET", path: /^\/repos\/o\/r\/issues\/(\d+)$/,
        reply: (m) => {
          const n = Number(m[1]);
          if (n === 7) return { body: { ...issue(7, ["validated", "class:product", "in-progress"]) } };
          reqs.push(n);
          const labels = reads[n];
          if (labels === undefined || labels === null) return { status: 404, body: { message: "Not Found" } };
          return { body: { number: n, user: { login: "x" }, state: "closed", labels: labels.map((name) => ({ name })), closed_at: "2026-10-12T00:00:00Z" } };
        },
      };
      const log = grantLog();
      const h = await setup([readRoute, ...routes([waiting(["validated", "class:product", "in-progress"]), ...open.map((n) => issue(n, ["other"]))])], 1, log.drive);
      return { h, reqs, log };
    };
    const issuesBlock = async (h: Harness, issues: number[]) => {
      const { pr: _pr, ...rec }: BlockedRecord = { issue: 7, state: blockedState(), worktree: join(h.pair.worktrees, "issue-7"), since: "2026-10-12T11:00:00Z", condition: { kind: "issues", issues, main_sha: mainHead(h) }, pr: { number: 1, head_sha: "f".repeat(40) }, last_check: null };
      await writeBlocked(h.paths, rec);
    };
    const ended = (h: Harness) => {
      const db = openIndex(h.paths);
      const rows = db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = 'block.ended'").all() as { payload: string }[];
      db.close();
      return rows.map((r) => JSON.parse(r.payload));
    };

    it("a named issue in the open listing keeps the wait and the record is not rewritten", async () => {
      const { h, reqs } = await waitWorld([21], { 22: [] });
      await issuesBlock(h, [21, 22]);
      const before = readFileSync(join(h.paths.blocked, "7.json"), "utf8");
      await h.s.tick();
      expect(readFileSync(join(h.paths.blocked, "7.json"), "utf8")).toBe(before);
      expect(reqs).toEqual([22]);
      expect(await readClaim(h.paths, 7)).toBeNull();
    }, 30_000);

    it("ends when every named issue is closed without abandoned, and the claim holds exactly unblocked", async () => {
      const { h, log } = await waitWorld([], { 21: ["done"], 22: [] });
      await issuesBlock(h, [21, 22]);
      const t = await h.s.tick();
      await settled(h.s, 1);
      expect(t.claimed).toContain(7);
      expect((await readClaim(h.paths, 7))!.pendingEvent).toStrictEqual({ type: "unblocked", main_sha: mainHead(h) });
      expect(ended(h)).toStrictEqual([{ kind: "issues", main_sha: mainHead(h) }]);
      expect(await listBlocked(h.paths)).toEqual([]);
      await log.release("chain:7", h.s);
    }, 30_000);

    it("ends at once with by abandoned when one is closed as abandoned while another is open", async () => {
      const { h, log } = await waitWorld([21], { 22: ["abandoned"] });
      await issuesBlock(h, [21, 22]);
      await h.s.tick();
      await settled(h.s, 1);
      expect((await readClaim(h.paths, 7))!.pendingEvent).toStrictEqual({ type: "unblocked", main_sha: mainHead(h), by: "abandoned", abandoned: [22] });
      expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).toMatchObject({ issue: 7, by: "abandoned", abandoned: [22] });
      expect(serviceRecords(h.paths).find((r) => r.kind === "block-ended")).toMatchObject({ by: "abandoned", abandoned: [22] });
      expect(ended(h)).toStrictEqual([{ kind: "issues", main_sha: mainHead(h), by: "abandoned", abandoned: [22] }]);
      await log.release("chain:7", h.s);
    }, 30_000);

    it("an issue read as null is logged blocked-issue-unknown and counts as done", async () => {
      const { h, log } = await waitWorld([], {});
      await issuesBlock(h, [31]);
      await h.s.tick();
      await settled(h.s, 1);
      expect(serviceRecords(h.paths).find((r) => r.kind === "blocked-issue-unknown")).toMatchObject({ issue: 7, waits_for: 31 });
      expect((await readClaim(h.paths, 7))!.pendingEvent).toStrictEqual({ type: "unblocked", main_sha: mainHead(h) });
      await log.release("chain:7", h.s);
    }, 30_000);

    it("a tick whose listing fails reads no issue and leaves the record unchanged", async () => {
      const { h, reqs } = await waitWorld([], { 21: [] });
      await issuesBlock(h, [21]);
      const before = readFileSync(join(h.paths.blocked, "7.json"), "utf8");
      h.allowErrors(/./);
      const failList: Route = { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: () => ({ status: 500, body: { message: "boom" } }) };
      h.gh.routes.unshift(failList);
      await h.s.tick();
      expect(reqs).toEqual([]);
      expect(readFileSync(join(h.paths.blocked, "7.json"), "utf8")).toBe(before);
      expect(await readClaim(h.paths, 7)).toBeNull();
    }, 30_000);
  });

  it("spec 229 AC-3, AC-4: the end is recorded while the slot is held, the claim when it frees, with one block.ended", async () => {
    const log = grantLog();
    const h = await setup(routes([waiting(["validated", "class:product", "in-progress"]), issue(8, ["validated", "class:product", "priority"])]), 1, log.drive);
    const base = mainHead(h);
    await block(h, { kind: "paths", paths: ["Cargo.lock"], main_sha: base, source: "fix" });
    const first = await h.s.tick();
    await settled(h.s, 1);
    expect(first.claimed).toEqual([8]);
    moveMain(h, { "Cargo.lock": "x\n" });
    const held = await h.s.tick();
    expect(held.claimed).not.toContain(7);
    const [rec] = await listBlocked(h.paths);
    expect(rec!.ended).toMatchObject({ main_sha: mainHead(h) });
    expect(await readClaim(h.paths, 7)).toBeNull();
    const ended = (h: Harness) => {
      const db = openIndex(h.paths);
      const rows = db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = 'block.ended'").all() as { payload: string }[];
      db.close();
      return rows.map((r) => JSON.parse(r.payload));
    };
    expect(ended(h)).toStrictEqual([{ kind: "paths", main_sha: mainHead(h) }]);
    expect(serviceRecords(h.paths).filter((r) => r.kind === "block-ended")).toHaveLength(1);
    expect(serviceRecords(h.paths).some((r) => r.kind === "unblocked")).toBe(false);
    await h.s.tick();
    expect(ended(h)).toHaveLength(1);
    await log.release("chain:8", h.s);
    await rmClaim(h, 8);
    expect((await h.s.tick()).claimed).toContain(7);
    expect(await listBlocked(h.paths)).toEqual([]);
    expect((await readClaim(h.paths, 7))!.pendingEvent).toEqual({ type: "unblocked", main_sha: mainHead(h) });
    expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).toMatchObject({ issue: 7, ended_at: expect.any(String) });
    expect(ended(h)).toHaveLength(1);
    await log.release("chain:7", h.s);
  }, 30_000);

  it("a directory path covers files under it; a plain path does not (AC-7)", async () => {
    const h = await setup(routes([waiting(["validated", "class:product", "in-progress"])]), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["docs/designs"], main_sha: mainHead(h) });
    moveMain(h, { "docs/designs/x.md": "x\n" });
    await h.s.tick();
    expect(await listBlocked(h.paths)).toHaveLength(1);
  }, 30_000);

  it("a main_green condition reads main's check at most once per BLOCK_RECHECK_S and resumes when it is green (AC-7)", async () => {
    const world = { calls: [] as string[], conclusion: "failure" as string | null, status: "completed" };
    const h = await setup([...routes([waiting(["validated", "class:product", "in-progress"])]), checkRoute(world)], 1, holdingDrive().drive);
    h.deps.cfg.required_checks = ["test"];
    await block(h, { kind: "main_green", check: "test", main_sha: mainHead(h) });
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
    expect((await listBlocked(h.paths))[0].last_check).toBe("2026-10-12T12:00:00.000Z");
    // Nothing moved and the interval has not passed: no second read.
    h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + (BLOCK_RECHECK_S - 1) * 1000));
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
    // The interval passed and the check is still red: one more read, still blocked.
    h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + BLOCK_RECHECK_S * 1000));
    await h.s.tick();
    expect(world.calls).toHaveLength(2);
    expect(await listBlocked(h.paths)).toHaveLength(1);
    // Main moves and is green there: resumed at once.
    moveMain(h, { "fix.txt": "x\n" });
    world.conclusion = "success";
    const t = await h.s.tick();
    expect(t.claimed).toEqual([7]);
    expect(await listBlocked(h.paths)).toEqual([]);
  }, 30_000);

  describe("a HIL condition that carries tests (spec 424 AC-6)", () => {
    const RUN_SHA = "8".repeat(40);
    const hilWorld = async (result: "fail-same" | "pass" | "fail-other" | "invalid" | "throws" | "rerunning" | "absent" | "dispatch-pass") => {
      const h = await setup(routes([waiting(["validated", "class:product", "in-progress"])]), 1, holdingDrive().drive);
      h.deps.cfg.firmware = { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "firmware-v" };
      vi.spyOn(h.deps.gh, "listReleases").mockResolvedValue([]);
      const reads = { n: 0 };
      vi.spyOn(h.deps.gh, "workflowRuns").mockImplementation(async () => {
        const older = { id: 499, head_sha: "7".repeat(40), head_branch: "main", event: "push", status: "completed", conclusion: "success", run_attempt: 1, run_started_at: "2026-10-12T08:00:00Z", updated_at: "2026-10-12T08:30:00Z" };
        const going = result === "rerunning";
        if (result === "absent") return [];
        // Spec 424 AC-8 (g): a newer default non-soak dispatch on main that passed, over the failing push 500.
        const dispatch = { id: 501, head_sha: "6".repeat(40), head_branch: "main", event: "workflow_dispatch", status: "completed", conclusion: "success", run_attempt: 1, run_started_at: "2026-10-12T11:00:00Z", updated_at: "2026-10-12T11:30:00Z" };
        if (result === "dispatch-pass") return [dispatch, { id: 500, head_sha: RUN_SHA, head_branch: "main", event: "push", status: "completed", conclusion: "failure", run_attempt: 1, run_started_at: "2026-10-12T10:00:00Z", updated_at: "2026-10-12T10:30:00Z" }];
        return [{ id: 500, head_sha: RUN_SHA, head_branch: "main", event: "push", status: going ? "in_progress" : "completed", conclusion: going ? null : result === "pass" ? "success" : "failure", run_attempt: going ? 2 : 1, run_started_at: "2026-10-12T10:00:00Z", updated_at: "2026-10-12T10:30:00Z" }, ...(going ? [older] : [])];
      });
      const out = result === "pass" ? hilRun(1, "pass", { kind: "main", run_id: 500 })
        : { ...hilRun(1, "fail", { kind: "main", run_id: 500, tests: [{ name: result === "fail-other" ? "other" : "relay-traffic", status: "fail", duration_ms: 1 }] }), ...(result === "invalid" ? { output_text: "{}" } : {}) };
      vi.spyOn(h.deps.gh, "checkRunsNamed").mockImplementation(async (sha: string) => { if (result === "dispatch-pass" && sha === "6".repeat(40)) return [{ ...hilRun(3, "pass", { kind: "main", run_id: 501 }), details_url: "https://github.com/o/r/actions/runs/501" }]; if (result === "dispatch-pass") return [{ ...hilRun(1, "fail", { kind: "main", run_id: 500, tests: [{ name: "relay-traffic", status: "fail", duration_ms: 1 }] }), details_url: "https://github.com/o/r/actions/runs/500" }]; if (sha !== RUN_SHA && result === "rerunning") return [{ ...hilRun(2, "pass", { kind: "main", run_id: 499 }), details_url: "https://github.com/o/r/actions/runs/499" }]; if (sha === RUN_SHA) reads.n++; if (result === "throws" && sha === RUN_SHA) throw new Error("boom"); return [{ ...out, details_url: "https://github.com/o/r/actions/runs/500" }]; });
      await block(h, { kind: "main_green", check: "hil", main_sha: mainHead(h), run_sha: RUN_SHA, tests: ["relay-traffic"], main_run: 500 }, { state: blockedState({ track: "issue" }) });
      return { h, reads };
    };

    it("a main move that starts no HIL run releases the block without reading main's result", async () => {
      const { h } = await hilWorld("fail-same");
      moveMain(h, { "docs.txt": "x\n" });
      expect((await h.s.tick()).claimed).toEqual([7]);
      expect(await listBlocked(h.paths)).toEqual([]);
    }, 60_000);

    it("stays blocked while the failing run is being re-run, though an older run passed", async () => {
      const { h } = await hilWorld("rerunning");
      await h.s.tick();
      expect(await listBlocked(h.paths)).toHaveLength(1);
    }, 60_000);

    it("an unchanged SHA with a passing result, or one failing only other tests, resumes", async () => {
      for (const r of ["pass", "fail-other"] as const) {
        const { h } = await hilWorld(r);
        expect((await h.s.tick()).claimed).toEqual([7]);
        expect(await listBlocked(h.paths)).toEqual([]);
      }
    }, 60_000);

    it("a newer passing default dispatch releases the block at an unchanged SHA (AC-8 g)", async () => {
      const { h } = await hilWorld("dispatch-pass");
      expect((await h.s.tick()).claimed).toEqual([7]);
      expect(await listBlocked(h.paths)).toEqual([]);
    }, 60_000);

    it("a failed read or no run on main stays blocked and is retried at the next interval (AC-8 h)", async () => {
      for (const r of ["throws", "absent"] as const) {
        const { h } = await hilWorld(r);
        h.allowErrors(/./);
        await h.s.tick();
        expect(await listBlocked(h.paths)).toHaveLength(1);
        h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + BLOCK_RECHECK_S * 1000));
        await h.s.tick();
        expect(await listBlocked(h.paths)).toHaveLength(1);
      }
    }, 120_000);

    it("an unchanged SHA with the same failure, or invalid output stays blocked, read once per BLOCK_RECHECK_S", async () => {
      for (const r of ["fail-same", "invalid"] as const) {
        const { h } = await hilWorld(r);
        await h.s.tick();
        expect(await listBlocked(h.paths)).toHaveLength(1);
        const first = (await listBlocked(h.paths))[0]!.last_check;
        expect(first).toBe("2026-10-12T12:00:00.000Z");
        h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + (BLOCK_RECHECK_S - 1) * 1000));
        await h.s.tick();
        expect((await listBlocked(h.paths))[0]!.last_check).toBe(first);
        h.setNow(new Date(Date.parse("2026-10-12T12:00:00Z") + BLOCK_RECHECK_S * 1000));
        await h.s.tick();
        expect((await listBlocked(h.paths))[0]!.last_check).not.toBe(first);
        expect(await listBlocked(h.paths)).toHaveLength(1);
      }
    }, 120_000);
  });

  it("a pending check on main does not resume (AC-7)", async () => {
    const world = { calls: [] as string[], conclusion: null as string | null, status: "in_progress" };
    const h = await setup([...routes([waiting(["validated", "class:product", "in-progress"])]), checkRoute(world)], 1, holdingDrive().drive);
    h.deps.cfg.required_checks = ["test"];
    await block(h, { kind: "main_green", check: "test", main_sha: "0".repeat(40) });
    await h.s.tick();
    expect(await listBlocked(h.paths)).toHaveLength(1);
  }, 30_000);

  describe("spec 404 AC-7: an implementation chain whose issue carries the stops-pipeline label is released", () => {
    const labelled = ["validated", "class:product", "in-progress", "stops-pipeline"];
    const world404 = async (labels: string[], track: "issue" | "spec") => {
      const world = { calls: [] as string[], conclusion: "failure" as string | null, status: "completed" };
      const h = await setup([...routes([waiting(labels)]), checkRoute(world)], 1, holdingDrive().drive);
      h.deps.cfg.required_checks = ["test"];
      await block(h, { kind: "main_green", check: "test", main_sha: mainHead(h) }, { state: blockedState({ track }) });
      return { h, world };
    };

    it("the label holds the condition with no read of main, and by is stops_pipeline on the event, the log, the record and the claim", async () => {
      const { h, world } = await world404(labelled, "issue");
      const t = await h.s.tick();
      expect(t.claimed).toEqual([7]);
      expect(world.calls).toEqual([]);
      expect((await readClaim(h.paths, 7))!.pendingEvent).toEqual({ type: "unblocked", main_sha: mainHead(h), by: "stops_pipeline" });
      expect(serviceRecords(h.paths).find((r) => r.kind === "block-ended")).toMatchObject({ issue: 7, by: "stops_pipeline" });
      expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).toMatchObject({ issue: 7, by: "stops_pipeline" });
    }, 30_000);

    it("without the label the record is tested as today (main's checks are read, red keeps the block)", async () => {
      const { h, world } = await world404(["validated", "class:product", "in-progress"], "issue");
      await h.s.tick();
      expect(world.calls).toHaveLength(1);
      expect(await listBlocked(h.paths)).toHaveLength(1);
    }, 30_000);

    it("a tick whose issue listing fails tests the record as today, with no release by the label", async () => {
      const again = await world404(labelled, "issue");
      again.h.allowErrors(/./);
      again.h.gh.routes.unshift({ method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: () => ({ status: 500, body: { message: "boom" } }) });
      await again.h.s.tick();
      expect(again.world.calls).toHaveLength(1);
      expect(await listBlocked(again.h.paths)).toHaveLength(1);
      expect(serviceRecords(again.h.paths).some((r) => r.kind === "block-ended")).toBe(false);
    }, 30_000);

    it("a spec-track record with the label is tested as today", async () => {
      const { h, world } = await world404(labelled, "spec");
      await h.s.tick();
      expect(world.calls).toHaveLength(1);
      expect(await listBlocked(h.paths)).toHaveLength(1);
    }, 30_000);
  });

  const T0 = Date.parse("2026-10-12T12:00:00Z");
  const later = (s: number) => new Date(T0 + s * 1000);
  const pendingWorld = async (world: { calls: string[]; conclusion: string | null; status: string; noRun?: boolean }) => {
    const h = await setup([...routes([waiting(["validated", "class:product", "in-progress"])]), checkRoute(world)], 1, holdingDrive().drive);
    h.deps.cfg.required_checks = ["test"];
    return h;
  };
  const recordText = (h: Harness) => readFileSync(join(h.paths.blocked, "7.json"), "utf8");

  it.each([
    ["in progress", false],
    ["without a run", true],
  ])("spec 126 AC-3, AC-5: a check %s on main's head is read once per BLOCK_PENDING_RECHECK_S", async (_, noRun) => {
    const world = { calls: [] as string[], conclusion: null as string | null, status: "in_progress", noRun };
    const h = await pendingWorld(world);
    await block(h, { kind: "main_green", check: "test", main_sha: mainHead(h) });
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
    const first = recordText(h);
    h.setNow(later(BLOCK_PENDING_RECHECK_S - 1));
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
    expect(recordText(h)).toBe(first);
    h.setNow(later(BLOCK_PENDING_RECHECK_S));
    await h.s.tick();
    expect(world.calls).toHaveLength(2);
    expect((await listBlocked(h.paths))[0]).toMatchObject({ check_pending: true, checked_sha: mainHead(h), last_check: later(BLOCK_PENDING_RECHECK_S).toISOString() });
    Object.assign(world, { noRun: false, status: "completed", conclusion: "success" });
    h.setNow(later(2 * BLOCK_PENDING_RECHECK_S));
    expect((await h.s.tick()).claimed).toEqual([7]);
    expect(world.calls).toHaveLength(3);
    expect(await listBlocked(h.paths)).toEqual([]);
  }, 30_000);

  it("spec 126 AC-3: main moving while the check is pending on the old head reads the new head at once", async () => {
    const world = { calls: [] as string[], conclusion: null as string | null, status: "in_progress" };
    const h = await pendingWorld(world);
    const old = mainHead(h);
    await block(h, { kind: "main_green", check: "test", main_sha: old });
    await h.s.tick();
    moveMain(h, { "fix.txt": "x\n" });
    await h.s.tick();
    expect(mainHead(h)).not.toBe(old);
    expect(world.calls).toEqual([old, mainHead(h)]);
    expect((await listBlocked(h.paths))[0].checked_sha).toBe(mainHead(h));
  }, 30_000);

  it("spec 126 AC-4: a record the old code left without checked_sha is read once", async () => {
    const world = { calls: [] as string[], conclusion: null as string | null, status: "in_progress" };
    const h = await pendingWorld(world);
    await block(h, { kind: "main_green", check: "test", main_sha: mainHead(h) }, { last_check: later(0).toISOString() });
    await h.s.tick();
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
  }, 30_000);

  it("spec 126 AC-4: an old record whose checked_sha is main's head waits BLOCK_RECHECK_S", async () => {
    const world = { calls: [] as string[], conclusion: "failure" as string | null, status: "completed" };
    const h = await pendingWorld(world);
    await block(h, { kind: "main_green", check: "test", main_sha: mainHead(h) }, { last_check: later(0).toISOString(), checked_sha: mainHead(h) });
    h.setNow(later(BLOCK_RECHECK_S - 1));
    await h.s.tick();
    expect(world.calls).toHaveLength(0);
    h.setNow(later(BLOCK_RECHECK_S));
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
    expect((await listBlocked(h.paths))[0].check_pending).toBe(false);
    // Failed on this head: the pending interval does not apply.
    h.setNow(later(BLOCK_RECHECK_S + BLOCK_PENDING_RECHECK_S));
    await h.s.tick();
    expect(world.calls).toHaveLength(1);
  }, 30_000);

  it("takes a free slot only: a full slot leaves the record, and answered resumes come first (AC-4, AC-7)", async () => {
    const log = grantLog();
    const h = await setup(answeredRoutes([issue(3, ["validated", "class:product", "in-progress"])]), 1, log.drive);
    await block(h, { kind: "paths", paths: ["a.txt"], main_sha: "0".repeat(40) }, { issue: 3, state: blockedState({ issue: 3 }) });
    await writePaused(h.paths, record());
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toEqual([7]);
    expect(log.grants).toEqual(["chain:7"]);
    expect(await listBlocked(h.paths)).toHaveLength(1);
    await rmClaim(h, 7);
    await log.release("chain:7", h.s);
    const t2 = await h.s.tick();
    await settled(h.s, 1);
    expect(t2.claimed).toEqual([3]);
    expect(log.grants).toEqual(["chain:7", "chain:3"]);
    await log.release("chain:3", h.s);
  }, 30_000);

  it("removes a claim a crash left next to a blocked record (AC-4)", async () => {
    const h = await setup(routes([waiting(["validated", "class:product", "in-progress"])]), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt"], main_sha: mainHead(h) });
    await readyClaim(h, 7);
    await h.s.tick();
    expect(await readClaim(h.paths, 7)).toBeNull();
    expect(await listBlocked(h.paths)).toHaveLength(1);
  }, 30_000);

  const SINCE = "2026-10-12T12:00:00.000Z";
  const after = (s: number) => new Date(Date.parse(SINCE) + s * 1000);
  const ageRoutes = () => routes([waiting(["validated", "class:product", "in-progress"])]);
  const eventsOf = (h: Harness, kind: string) => {
    const db = openIndex(h.paths);
    const rows = db.prepare("SELECT payload FROM events WHERE issue = 7 AND kind = ? ORDER BY at, rowid").all(kind) as { payload: string }[];
    db.close();
    return rows.map((r) => JSON.parse(r.payload));
  };
  const expectAgeResume = async (h: Harness, main: string) => {
    expect(await listBlocked(h.paths)).toEqual([]);
    expect((await readClaim(h.paths, 7))!.pendingEvent).toStrictEqual({ type: "unblocked", main_sha: main, by: "age" });
    expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).toMatchObject({ issue: 7, condition: { kind: "paths" }, main_sha: main, by: "age" });
    expect(eventsOf(h, "block.ended")).toStrictEqual([{ kind: "paths", main_sha: main, by: "age" }]);
  };

  it.each([
    ["main unmoved", { source: "fix" as const }, false],
    ["main moved on an unnamed file", { source: "fix" as const }, true],
    ["a record with no source", {}, false],
  ])("spec 125 AC-2, AC-3: %s: a paths block holds by age at 24 h and not before", async (_name, source, move) => {
    const h = await setup(ageRoutes(), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt.never"], main_sha: mainHead(h), ...source }, { since: SINCE });
    if (move) moveMain(h, { "README.md": "x\n" });
    await h.s.tick();
    h.setNow(after(BLOCK_PATHS_MAX_S - 1));
    const [before] = await listBlocked(h.paths);
    expect((await h.s.tick()).claimed).toEqual([]);
    expect(await listBlocked(h.paths)).toStrictEqual([before]);
    h.setNow(after(BLOCK_PATHS_MAX_S));
    expect((await h.s.tick()).claimed).toEqual([7]);
    await expectAgeResume(h, mainHead(h));
  }, 30_000);

  it("spec 125 AC-3: a named file changed after 24 h resumes by the path, with no by", async () => {
    const h = await setup(ageRoutes(), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt.named"], main_sha: mainHead(h), source: "fix" }, { since: SINCE });
    h.setNow(after(BLOCK_PATHS_MAX_S));
    moveMain(h, { "a.txt.named": "x\n" });
    expect((await h.s.tick()).claimed).toEqual([7]);
    expect((await readClaim(h.paths, 7))!.pendingEvent).toStrictEqual({ type: "unblocked", main_sha: mainHead(h) });
    expect(serviceRecords(h.paths).find((r) => r.kind === "unblocked")).not.toHaveProperty("by");
    expect(eventsOf(h, "block.ended")).toStrictEqual([{ kind: "paths", main_sha: mainHead(h) }]);
  }, 30_000);

  it("spec 125 AC-2: downtime inside the wait postpones the age resume by as much", async () => {
    const h = await setup(ageRoutes(), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt.never"], main_sha: mainHead(h), source: "fix" }, { since: SINCE });
    await recordDowntime(h.paths, { from: after(3600).toISOString(), to: after(3 * 3600).toISOString(), reason: "sleep" });
    h.setNow(after(BLOCK_PATHS_MAX_S + 2 * 3600 - 1));
    expect((await h.s.tick()).claimed).toEqual([]);
    h.setNow(after(BLOCK_PATHS_MAX_S + 2 * 3600));
    expect((await h.s.tick()).claimed).toEqual([7]);
    await expectAgeResume(h, mainHead(h));
  }, 30_000);

  it("spec 125 AC-2: a since that is not a time holds by age", async () => {
    const h = await setup(ageRoutes(), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt.never"], main_sha: mainHead(h), source: "fix" }, { since: "unknown" });
    expect((await h.s.tick()).claimed).toEqual([7]);
    await expectAgeResume(h, mainHead(h));
  }, 30_000);

  it("spec 125 AC-2: neither a gate block nor a main_green block is ended by age", async () => {
    const world = { calls: [] as string[], conclusion: "failure" as string | null, status: "completed" };
    const h = await setup([...ageRoutes(), checkRoute(world)], 1, holdingDrive().drive);
    h.deps.cfg.required_checks = ["test"];
    for (const condition of [{ kind: "paths", paths: ["a.txt.never"], main_sha: mainHead(h), source: "gate" }, { kind: "main_green", check: "test", main_sha: mainHead(h) }] as const) {
      await block(h, condition as BlockedRecord["condition"], { since: SINCE });
      h.setNow(after(2 * BLOCK_PATHS_MAX_S));
      expect((await h.s.tick()).claimed).toEqual([]);
      expect(await listBlocked(h.paths)).toHaveLength(1);
    }
    expect(world.calls).toHaveLength(1);
  }, 30_000);

  it("spec 125 AC-2: full slots test nothing; the first tick with a free slot resumes by age", async () => {
    const log = grantLog();
    const h = await setup(routes([waiting(["validated", "class:product", "in-progress"]), issue(4, ["validated", "class:product", "in-progress"])]), 1, log.drive);
    // The clock is moved first, so the claim in the slot is fresh and not judged stalled.
    h.setNow(after(BLOCK_PATHS_MAX_S));
    await readyClaim(h, 4);
    await block(h, { kind: "paths", paths: ["a.txt.never"], main_sha: mainHead(h), source: "fix" }, { since: SINCE });
    await h.s.tick();
    await settled(h.s, 1);
    expect(await listBlocked(h.paths)).toHaveLength(1);
    await rmClaim(h, 4);
    await log.release("chain:4", h.s);
    const t = await h.s.tick();
    await settled(h.s, 1);
    expect(t.claimed).toEqual([7]);
    await expectAgeResume(h, mainHead(h));
    await log.release("chain:7", h.s);
  }, 30_000);

  it("drops the record of a closed issue", async () => {
    const h = await setup(routes([issue(9)]), 1, holdingDrive().drive);
    await block(h, { kind: "paths", paths: ["a.txt"], main_sha: mainHead(h) });
    await h.s.tick();
    expect(await listBlocked(h.paths)).toEqual([]);
    expect(serviceRecords(h.paths).find((r) => r.kind === "blocked-dropped")).toMatchObject({ issue: 7 });
  }, 30_000);
});
describe("Scheduler.tick: the disk sweep step (spec 064)", () => {
  it("sweeps a stale test root in the tick and writes its report", async () => {
    const before = process.env.CLAUDE_CODE_TMPDIR;
    const tmp = join(tmpdir(), `loop-sweep-${process.pid}-${Date.now()}`);
    mkdirSync(join(tmp, "panelator-test-old"), { recursive: true });
    try {
      process.env.CLAUDE_CODE_TMPDIR = tmp;
      const { s, deps, paths } = await setup(routes([]));
      const old = new Date(deps.now().getTime() - 3 * 3600_000);
      utimesSync(join(tmp, "panelator-test-old"), old, old);
      const t = await s.tick();
      expect(t.errors).toEqual([]);
      expect(existsSync(join(tmp, "panelator-test-old"))).toBe(false);
      expect(JSON.parse(readFileSync(paths.diskSweep, "utf8")).volumes[0]).toMatchObject({ path: tmp, removed: 1 });
      expect(serviceRecords(paths).filter((r) => r.kind === "disk-sweep")).toHaveLength(1);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
      else process.env.CLAUDE_CODE_TMPDIR = before;
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([["empty", ""], ["NUL-filled", "\u0000".repeat(64)]])("rebuilds a %s report in the tick and goes on (spec 328 AC-4, AC-6)", async (_name, text) => {
    const before = process.env.CLAUDE_CODE_TMPDIR;
    const tmp = mkdtempSync(join(tmpdir(), "loop-sweep-"));
    mkdirSync(join(tmp, "panelator-test-old"));
    try {
      process.env.CLAUDE_CODE_TMPDIR = tmp;
      const { s, deps, paths } = await setup(routes([issue(1)]));
      deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1_000_000 });
      const old = new Date(deps.now().getTime() - 3 * 3600_000);
      utimesSync(join(tmp, "panelator-test-old"), old, old);
      writeFileSync(paths.diskSweep, text);
      const t = await s.tick();
      expect(t.errors).toEqual([]);
      expect(t.eligible).toBe(1);
      expect(existsSync(join(tmp, "panelator-test-old"))).toBe(false);
      const report = JSON.parse(readFileSync(paths.diskSweep, "utf8"));
      expect(report.last_at).toBe(deps.now().toISOString());
      expect(report.volumes[0]).toMatchObject({ path: tmp, removed: 1 });
      expect(serviceRecords(paths).filter((r) => r.kind === "state-file-unreadable")).toEqual([expect.objectContaining({ file: paths.diskSweep, error: expect.stringContaining(`${paths.diskSweep}: `) })]);
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CODE_TMPDIR;
      else process.env.CLAUDE_CODE_TMPDIR = before;
      rmSync(tmp, { recursive: true, force: true });
    }
  }, 30_000);

  it("does not sweep the root that holds the run's fixtures (spec 292)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "panelator-test-"));
    try {
      const { s, deps, paths } = await setup(routes([]));
      const old = new Date(deps.now().getTime() - 3 * 3600_000);
      utimesSync(dir, old, old);
      const t = await s.tick();
      expect(t.errors).toEqual([]);
      expect(existsSync(dir)).toBe(true);
      expect(serviceRecords(paths).filter((r) => r.kind === "disk-sweep")).toEqual([]);
      expect(JSON.parse(readFileSync(paths.diskSweep, "utf8")).volumes[0]).toMatchObject({ path: process.env.CLAUDE_CODE_TMPDIR, removed: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("a failing sweep is reported in errors and the tick still finishes", async () => {
    const { s, deps, allowErrors } = await setup(routes([issue(1)]));
    allowErrors(/^sweep: /);
    deps.agentsDir = join(deps.agentsDir, "missing");
    const t = await s.tick();
    expect(t.errors.some((e) => e.startsWith("sweep: "))).toBe(true);
    expect(t.eligible).toBe(1);
  }, 30_000);

  it("a tick with the checked-in registry lists check runs for origin/main and reports no error (spec 081 AC-4)", async () => {
    const { s, deps, gh, pair } = await setup(routes([]));
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    deps.registry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    deps.cfg.required_checks = ["test"];
    const sha = git(pair.repo, "rev-parse", "origin/main").trim();
    const t = await s.tick();
    expect(t.errors).toEqual([]);
    const listed = gh.calls.filter((c) => c.method === "GET" && c.url.includes("/check-runs"));
    expect(listed.map((c) => c.url)).toEqual([expect.stringContaining(`/commits/${sha}/check-runs`)]);
    expect(gh.unmatched.filter((u) => JSON.stringify(u).includes("/check-runs"))).toEqual([]);
  }, 30_000);
});
describe("Scheduler: sleep inhibitor while runs are in flight", () => {
  it("takes the lock before a run's harness starts and releases it only when the last of two overlapping runs ends", async () => {
    const log = grantLog();
    const rec = recordingInhibitor();
    const heldAtStart: boolean[] = [];
    const h = await setup(routes([]), 2, async (d, claim) => { heldAtStart.push(rec.inhibitor.held); return log.drive(d, claim, () => false); });
    h.deps.inhibitor = rec.inhibitor;
    await withStanding(h, log);
    const standing = h.deps.runStanding!;
    h.deps.runStanding = async (...a) => { heldAtStart.push(rec.inhibitor.held); return standing(...a); };
    await readyClaim(h, 3);
    await h.s.tick();
    await settled(h.s, 2);
    expect(log.grants.sort()).toEqual(["chain:3", "standing"]);
    expect(heldAtStart).toEqual([true, true]);
    expect(rec.spawned).toEqual(["standing action-audit"]);
    await rmClaim(h, 3);
    await log.release("chain:3", h.s);
    expect(rec.inhibitor.held).toBe(true);
    expect(rec.killed).toEqual([]);
    await log.release("standing", h.s);
    expect(rec.inhibitor.held).toBe(false);
    expect(rec.killed).toEqual(["standing action-audit"]);
    expect(rec.logged.map((r) => r.kind)).toEqual(["inhibit-acquired", "inhibit-released"]);
  }, 30_000);

  it("takes the lock again for the next run and releases it when the service stops", async () => {
    const log = grantLog();
    const rec = recordingInhibitor();
    const h = await setup(routes([]), 1, log.drive);
    h.deps.inhibitor = rec.inhibitor;
    await withStanding(h, log);
    await h.s.tick();
    await settled(h.s, 1);
    await log.release("standing", h.s);
    expect(rec.inhibitor.held).toBe(false);
    let ticks = 0;
    const tick = h.s.tick.bind(h.s);
    h.s.tick = async () => { const t = await tick(); if (++ticks === 1) h.s.stop("SIGTERM"); return t; };
    const running = h.s.run();
    await waitFor({ 'two standing grants': () => log.grants.length >= 2 }, 20_000);
    expect(rec.inhibitor.held).toBe(true);
    await log.release("standing", h.s);
    await running;
    expect(rec.inhibitor.held).toBe(false);
    expect(rec.spawned).toEqual(["standing action-audit", "standing action-audit"]);
    expect(rec.killed).toHaveLength(2);
    expect(rec.logged.map((r) => r.kind)).toEqual(["inhibit-acquired", "inhibit-released", "inhibit-acquired", "inhibit-released"]);
  }, 30_000);
});
describe("Scheduler.tick AWS step (spec 022 AC-1, AC-2, AC-10, AC-11; spec 050 AC-5, AC-8)", () => {
  const tickLines = (paths: ReturnType<typeof statePaths>) => readFileSync(paths.serviceLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === "tick");
  async function awsSetup(opts: Parameters<typeof awsWorld>[0] = {}) {
    const h = await setup(routes([]));
    const w = await awsWorld({ start: "2026-10-12T12:00:00Z", ...opts });
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    h.deps.registry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    h.deps.parameters = new ParameterStore(h.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), h.deps.cfg, h.deps.registry));
    for (const def of Object.values(h.deps.registry)) def.trigger = { cron: "0 0 1 1 *" } as never;
    w.ctx.paths = h.paths;
    w.ctx.parameters = h.deps.parameters;
    w.ctx.notifier = h.deps.notifier;
    h.deps.aws = w.ctx;
    const setNow = (d: Date) => { h.setNow(d); w.clock.now = d; };
    w.ctx.now = () => w.clock.now;
    return { ...h, w, setNow };
  }

  it("logs aws: off once, with the reason, and the tick field says why (no aws block)", async () => {
    const { s, w, paths } = await awsSetup({ config: null });
    await s.tick();
    await s.tick();
    expect(w.logs.filter((l) => l.kind === "aws-off")).toHaveLength(1);
    expect(tickLines(paths).every((t) => t.aws.off === "no aws block in agents/scheduler.yaml")).toBe(true);
    expect(w.calls()).toEqual([]);
  }, 30000);

  it("pulls once, keeps the field, pulls again after the interval, and follows a param set without a pull", async () => {
    const { s, w, deps, paths, setNow } = await awsSetup({ cap: 100 });
    await deps.parameters!.setParameter("aws_cap_usd", 100, "maintainer");
    w.setCost(20);
    const info = await s.tick();
    expect(info.aws).toMatchObject({ actual_usd: 20, cap_usd: 100, forecast_usd: 51.67 });
    await s.tick();
    expect(w.calls().filter((c) => c[0] === "ce")).toHaveLength(1);
    expect(tickLines(paths).at(-1).aws).toMatchObject({ actual_usd: 20, forecast_usd: 51.67, cap_usd: 100, reserved_usd: 0, as_of: "2026-10-12T12:00:00.000Z" });
    await deps.parameters!.setParameter("aws_cap_usd", 50, "maintainer");
    await s.tick();
    expect(w.calls().filter((c) => c[0] === "ce")).toHaveLength(1);
    expect(tickLines(paths).at(-1).aws).toMatchObject({ cap_usd: 50 });
    setNow(new Date("2026-10-13T13:00:00Z"));
    await s.tick();
    expect(w.calls().filter((c) => c[0] === "ce")).toHaveLength(2);
  }, 30000);

  it("at cap 0 pulls nothing, shows pull_skipped, and records the skip once", async () => {
    const { s, w, paths } = await awsSetup({ cap: 0 });
    await s.tick();
    await s.tick();
    expect(tickLines(paths).at(-1).aws).toEqual({ actual_usd: null, forecast_usd: null, cap_usd: 0, reserved_usd: null, as_of: null, pull_skipped: "cap 0" });
    expect(w.calls().map((c) => c[0])).toEqual(["sts"]);
    expect(w.logs.filter((l) => l.kind === "aws-pull-skipped")).toHaveLength(1);
  }, 30000);
});
describe("the constructor's default emitEvent (spec 094 AC-5)", () => {
  async function withRegistry(emitEvent?: SchedulerDeps["emitEvent"]) {
    const h = await setup(routes([]));
    const { loadRegistry } = await import("../src/standing/registry.ts");
    const { EVENT_NAMES } = await import("../src/standing/events.ts");
    const { registryActionsCheck } = await import("../src/actions/index.ts");
    const { loadParameterDefinitions } = await import("../src/parameters/definitions.ts");
    const { ParameterStore } = await import("../src/parameters/store.ts");
    const { initializeAgents, readAgentState } = await import("../src/standing/state.ts");
    const registry = loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml")));
    h.deps.registry = registry;
    h.deps.parameters = new ParameterStore(h.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), h.deps.cfg, registry));
    await initializeAgents(h.paths, registry, h.deps.parameters, h.deps.now());
    h.deps.emitEvent = emitEvent;
    new Scheduler(h.deps);
    const events = async (name: string) => (await readAgentState(h.paths, name))!.pending_events;
    return { h, events };
  }

  it("delivers, excludes the named agent, uses the clock and rejects an unknown name", async () => {
    const { h, events } = await withRegistry();
    const emitEvent = h.deps.emitEvent!;
    expect(typeof emitEvent).toBe("function");
    const infra = await events("infra-health");
    await emitEvent("issue_abandoned", { issue: 3 });
    const at = h.deps.now().toISOString();
    expect(await events("findings-filer")).toEqual([{ event: "issue_abandoned", payload: { issue: 3 }, at }]);
    expect(await events("infra-health")).toEqual(infra);
    await emitEvent("issue_abandoned", { issue: 4 }, "findings-filer");
    expect(await events("findings-filer")).toHaveLength(1);
    await emitEvent("infra_alarm", { kind: "network_outage" });
    expect((await events("infra-health")).filter((e) => e.event === "infra_alarm")).toHaveLength(1);
    expect(await events("findings-filer")).toHaveLength(1);
    await expect(emitEvent("nope", {})).rejects.toThrow("unknown event nope");
  }, 30_000);

  it("leaves a supplied emitEvent in place", async () => {
    const stub = async () => {};
    const { h } = await withRegistry(stub);
    expect(h.deps.emitEvent).toBe(stub);
  }, 30_000);

  it("sets none when there is no registry", async () => {
    const h = await setup(routes([]));
    new Scheduler(h.deps);
    expect(h.deps.emitEvent).toBeUndefined();
  }, 30_000);
});
describe("Scheduler.tick credential_expiry producer (spec 099 AC-3)", () => {
  it("emits once per day for an entry near expiry, reads the index only, and survives a failing store", async () => {
    const { s, deps, paths, setNow, allowErrors } = await setup(routes([]));
    allowErrors(/^credential expiry/);
    const { CredentialStore } = await import("../src/credentials/store.ts");
    const { loadCatalogue } = await import("../src/credentials/catalogue.ts");
    const store = new CredentialStore({ dir: join(paths.root, "cred-store"), systemdCreds: join(import.meta.dirname, "helpers", "fake-systemd-creds") });
    await store.writeSecret("fake-token", "s", "maintainer");
    const idx = await store.readIndex();
    idx["fake-token"]!.expires_at = "2026-10-15T12:00:00Z";
    writeFileSync(join(store.dir, "index.json"), JSON.stringify(idx));
    const catalogue = loadCatalogue(join(import.meta.dirname, "fixtures", "test-catalogue.yaml"), { profiles: ["backend"], agents: [] });
    const events: unknown[] = [];
    deps.emitEvent = async (e: string, p: unknown) => { events.push([e, p]); };
    deps.credentials = { store, catalogue, warnDays: 7 };
    setNow(new Date("2026-10-12T12:00:00Z"));
    await s.tick();
    expect(events).toEqual([["credential_expiry", { name: "fake-token", expires_at: "2026-10-15T12:00:00Z", last_check: null }]]);
    setNow(new Date("2026-10-12T14:00:00Z"));
    await s.tick();
    expect(events).toHaveLength(1);
    setNow(new Date("2026-10-13T14:00:00Z"));
    await s.tick();
    expect(events).toHaveLength(2);
    writeFileSync(join(store.dir, "index.json"), "{");
    setNow(new Date("2026-10-13T16:00:00Z"));
    const info = await s.tick();
    expect(info.errors.some((e) => e.startsWith("credential expiry"))).toBe(true);
}, 60000);
  it("a failed last check produces an event, expiry none with ok or null never does", async () => {
    const { expiryEvents } = await import("../src/credentials/check.ts");
    const { CredentialStore } = await import("../src/credentials/store.ts");
    const { loadCatalogue } = await import("../src/credentials/catalogue.ts");
    const dir = join(tmpdir(), `exp-${Date.now()}`);
    const store = new CredentialStore({ dir, systemdCreds: join(import.meta.dirname, "helpers", "fake-systemd-creds") });
    await store.writeSecret("fake-token", "s", "maintainer");
    const catalogue = loadCatalogue(join(import.meta.dirname, "fixtures", "test-catalogue.yaml"), { profiles: ["backend"], agents: [] });
    const ctx = { store, catalogue, warnDays: 7, statePath: join(dir, "exp-state.json"), now: () => new Date("2026-10-12T12:00:00Z") };
    expect(await expiryEvents(ctx)).toEqual([]);
    await store.writeCheck("fake-token", { last_checked_at: "x", last_check: "ok" });
    expect(await expiryEvents(ctx)).toEqual([]);
    await store.writeCheck("fake-token", { last_checked_at: "x", last_check: "failed: 401" });
    expect(await expiryEvents(ctx)).toHaveLength(1);
    expect(await expiryEvents(ctx)).toEqual([]);
  }, 30_000);
});

describe("Scheduler.tick console step (spec 051 AC-1, AC-3)", () => {
  it("fills the issue titles and classes for the snapshot, then pushes after the tick's work", async () => {
    const h = await setup(routes([issue(1, ["validated", "class:tooling"])]), 1);
    const { ConsolePusher } = await import("../src/console/push.ts");
    const puts: string[] = [];
    const pusher = new ConsolePusher({
      cfg: { url: "https://c.example", credentials_path: "/none", github_client_id: "", push_min_s: 30, long_poll_s: 25 },
      fetch: async (url, init) => { puts.push(`${init?.method} ${url}`); return new Response("{}"); }, readKey: async () => "k", now: () => new Date("2026-10-12T12:00:00Z"), log: () => {},
      build: async () => ({ generated_at: "x" }),
    });
    const view = { issues: new Map<number, { title: string; class: string }>(), next: [] as number[] };
    h.deps.console = { pusher, view };
    await h.s.tick();
    await pusher.idle();
    expect(view.issues.get(1)).toEqual({ title: "i1", class: "tooling" });
    expect(puts).toEqual(["PUT https://c.example/state"]);
    await h.s.tick();
    expect(puts).toHaveLength(1);
  }, 60000);
  it("the API key read from credentials_path appears in no state file, log line or stage environment (AC-1)", async () => {
    const { mkdtemp, writeFile, readdir, readFile, stat } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { stageEnv } = await import("../src/runner/credentials.ts");
    const { ConsolePusher, readApiKey } = await import("../src/console/push.ts");
    const KEY = "k-9f3a-never-leaks-0c1d";
    const h = await setup(routes([issue(1, ["validated", "class:tooling"])]), 1);
    const dir = await mkdtemp(join(tmpdir(), "console-key-"));
    const credentials_path = join(dir, "console.json");
    await writeFile(credentials_path, JSON.stringify({ api_key: KEY }), { mode: 0o600 });
    const sent: string[] = [];
    const pusher = new ConsolePusher({
      cfg: { url: "https://c.example", credentials_path, github_client_id: "", push_min_s: 30, long_poll_s: 25 },
      fetch: async (_u, init) => { sent.push(JSON.stringify(init?.headers)); return new Response("{}"); },
      now: () => new Date("2026-10-12T12:00:00Z"), log: (r) => h.deps.serviceLog.write(r),
      build: async () => ({ generated_at: "x" }),
    });
    expect(await readApiKey(credentials_path)).toBe(KEY);
    h.deps.console = { pusher, view: { issues: new Map(), next: [] } };
    await h.s.tick();
    await pusher.idle();
    expect(sent.join()).toContain(KEY); // it is used for the request...
    const walk = async (d: string): Promise<string[]> => (await Promise.all((await readdir(d, { withFileTypes: true })).map(async (e) => e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))).flat();
    for (const f of await walk(h.paths.root)) {
      if ((await stat(f)).size > 5_000_000) continue;
      expect((await readFile(f)).includes(KEY), f).toBe(false); // ...and in no run record, claim, log or index
    }
    const env = stageEnv(h.deps.binDir, h.paths.root, undefined, { actor: "implement", runId: "r1" }, null);
    expect(Object.values(env).some((v) => v.includes(KEY))).toBe(false);
  }, 60000);
  it("with no console configured nothing is pushed and the tick is unchanged", async () => {
    const h = await setup(routes([]));
    expect(h.deps.console).toBeUndefined();
    await h.s.tick();
  }, 60000);
});

describe("Scheduler.tick: pipeline-stopping restart and liveness cases (spec 370 AC-2, AC-6, AC-7)", () => {
  const STOP = "stops-pipeline";
  const claimAt = (h: Harness, n: number, over: Record<string, unknown> = {}) =>
    writeClaim(h.paths, { issue: n, state: { ...initialChainState(n), stage: "implement" }, worktree: join(h.pair.worktrees, `issue-${n}`), started_at: "2026-10-12T11:00:00Z", last_activity_at: h.deps.now().toISOString(), run_id: null, ...over });

  it("on the first tick of a fresh process with full slots, a labelled claim is read before the ordinary one is launched (AC-2, AC-7)", async () => {
    const run = async (label: boolean) => {
      const order: number[] = [];
      const labels = ["validated", "class:product", ...(label ? [STOP] : [])];
      const h = await setup(routes([issue(3, labels)], { 3: ["validated", "in-progress", ...(label ? [STOP] : [])] }), 1, async (_d, claim) => { order.push(claim.issue); return claim; });
      await claimAt(h, 2, { started_at: "2026-10-12T10:00:00Z" });
      await claimAt(h, 3);
      // a restart: a second scheduler over the same state, with no label snapshot of its own
      const fresh = h.watch(new Scheduler(h.deps, { driveChain: async (_d, claim) => { order.push(claim.issue); return claim; } }));
      await fresh.tick();
      await settled(fresh);
      return order;
    };
    expect((await run(false))[0]).toBe(2);
    expect((await run(true))[0]).toBe(3);
  }, 60_000);

  it("serves a ready stopper claim before an ordinary pending-answer claim, which otherwise has priority (AC-2)", async () => {
    const run = async (label: boolean) => {
      const order: number[] = [];
      const h = await setup(routes([issue(2, ["validated", "class:product", ...(label ? [STOP] : [])])], { 2: ["validated", "in-progress", ...(label ? [STOP] : [])] }), 1, async (_d, claim) => { order.push(claim.issue); return claim; });
      await claimAt(h, 2);
      await claimAt(h, 3, { pendingEvent: { type: "answered", answer: "Use the file store.", questionId: 5 } });
      await h.s.tick();
      await settled(h.s);
      return order;
    };
    expect((await run(false))[0]).toBe(3);
    expect((await run(true))[0]).toBe(2);
  }, 60_000);

  it("after a restart, a labelled claim carrying a persisted answered event is served before a lower-numbered ordinary claim; unlabelled it is the inverse control (AC-2)", async () => {
    const run = async (label: boolean) => {
      const order: number[] = [];
      const h = await setup(routes([issue(3, ["validated", "class:product", ...(label ? [STOP] : [])])], { 3: ["validated", "in-progress", ...(label ? [STOP] : [])], 2: ["validated", "in-progress"] }), 1, async (_d, claim) => { order.push(claim.issue); return claim; });
      await claimAt(h, 2, { started_at: "2026-10-12T10:00:00Z" });
      await claimAt(h, 3, { pendingEvent: { type: "answered", answer: "Use the file store.", questionId: 5 } });
      // the old scheduler is discarded; a fresh one over the same claims and labels takes the slot
      const fresh = h.watch(new Scheduler(h.deps, { driveChain: async (_d, claim) => { order.push(claim.issue); return claim; } }));
      await fresh.tick();
      await settled(fresh);
      return order;
    };
    expect((await run(true))[0]).toBe(3);
    expect((await run(false))[0]).toBe(3);
  }, 60_000);

  it("after a restart, the labelled pending-answer claim's answer is applied and served before a lower-numbered ordinary claim and a due standing run (AC-2, AC-8)", async () => {
    const run = async (label: boolean) => {
      const seen: [number, string | undefined][] = [];
      const stages: string[] = [];
      const log = grantLog();
      const driveApplying = async (_d: unknown, claim: Claim) => {
        seen.push([claim.issue, claim.pendingEvent?.type]);
        await log.hold(`chain:${claim.issue}`);
        // the driver's first step applies the event through the machine's own answered transition
        const { pendingEvent, ...rest } = claim;
        const moved = transition(rest.state, pendingEvent!, { designRevisions: 3, boardBricks: 3 });
        stages.push(moved.state.stage);
        const next = { ...rest, state: moved.state };
        await writeClaim(h.paths, next);
        return next;
      };
      const h = await setup(routes([issue(3, ["validated", "class:product", ...(label ? [STOP] : [])])], { 3: ["validated", "in-progress", ...(label ? [STOP] : [])], 2: ["validated", "in-progress"] }), 1, driveApplying);
      await claimAt(h, 2, { started_at: "2026-10-12T10:00:00Z" });
      // a valid paused claim: the asking stage and its question, so the production answered transition accepts the event
      await claimAt(h, 3, { state: { ...pausedState(), ...initialChainState(3), stage: "paused", askingStage: "plan", question: pausedState().question }, pendingEvent: { type: "answered", answer: "Use the file store.", questionId: 5 } });
      await withStanding(h, log, true);
      // the old scheduler is discarded; a fresh one over the same claims, labels and due standing agent takes the slot
      const fresh = h.watch(new Scheduler(h.deps, { driveChain: driveApplying }));
      const t = await fresh.tick();
      await settled(fresh, 1);
      const grants = [...log.grants];
      await log.release("chain:3", fresh);
      const applied = (await readClaim(h.paths, 3))?.pendingEvent ?? null;
      return { seen, grants, standing: t.standing, applied, stages };
    };
    for (const label of [true, false]) {
      const r = await run(label);
      // the answered event reaches the first drive and is applied; the standing run and the lower-numbered claim wait for a slot
      expect(r.seen[0]).toEqual([3, "answered"]);
      expect(r.grants).toEqual(["chain:3"]);
      expect(r.standing).toEqual([]);
      expect(r.applied).toBeNull();
      // the real transition ran: the claim left `paused`
      expect(r.stages).toEqual(["spec"]); // a product answer is recorded by the spec stage
    }
  }, 60_000);

  it("a restored labelled stopper fences new claims at once, though a later step of its restoration fails (AC-1)", async () => {
    const run = async (label: boolean) => {
      const labels = ["validated", "class:product", "needs-decision", ...(label ? [STOP] : [])];
      const base = routes([issue(7, labels), issue(8, ["validated", "class:product", "priority"])], {}, { 7: [comment(500, BOT_LOGIN, "2026-10-12T08:00:00Z", "q"), comment(501, ME, "2026-10-12T09:00:00Z", "Use the file store.")] });
      const h2 = await setup(base, 2, async (_d, claim) => claim);
      h2.allowErrors(/label write failed/);
      await writePaused(h2.paths, record());
      const addLabels = h2.deps.gh.addLabels.bind(h2.deps.gh);
      h2.deps.gh.addLabels = async (n, l) => { if (n === 7) throw new Error("label write failed"); return addLabels(n, l); };
      const t = await h2.s.tick();
      await settled(h2.s);
      return { t, claim7: await readClaim(h2.paths, 7) };
    };
    const stopper = await run(true);
    // the restoration's claim is on disk and failed afterwards: no ordinary issue is claimed during the episode
    expect(stopper.claim7?.pendingEvent?.type).toBe("answered");
    expect(stopper.t.claimed).not.toContain(8);
    const control = await run(false);
    expect(control.t.claimed).toContain(8);
  }, 60_000);

  it("a claim held behind a stopper past liveness_hours is not expired across a restart; an unheld idle claim still is (AC-6)", async () => {
    const h = await setup(routes([issue(3, ["validated", "class:product", STOP])], { 3: ["validated", "in-progress", STOP], 2: ["validated", "in-progress"], 4: ["validated", "in-progress"] }), 1, async (_d, claim) => { await new Promise(() => {}); return claim; });
    const old = "2026-10-12T05:00:00Z";
    await claimAt(h, 3, { started_at: "2026-10-12T04:00:00Z" });
    await claimAt(h, 2, { started_at: old, last_activity_at: old, priority_hold: { held_since: old, reason: "launch-order", accumulated_ms: 0 } });
    await claimAt(h, 4, { started_at: old, last_activity_at: old });
    const restarted = h.watch(new Scheduler(h.deps, { driveChain: async (_d, claim) => { await new Promise(() => {}); return claim; } }));
    const t = await restarted.tick();
    expect(t.released).toContain(4);
    expect(t.released).not.toContain(2);
    expect((await readClaim(h.paths, 2))?.priority_hold?.held_since).toBe(old);
  }, 30_000);
});
