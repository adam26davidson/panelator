import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { Scheduler } from "../src/service/loop.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { listPaused } from "../src/state/paused.ts";
import { TelegramClient } from "../src/telegram/client.ts";
import { telegramChannel } from "../src/telegram/channel.ts";
import { commitIn } from "./helpers/driver-harness.ts";
import { fakeTelegram } from "./helpers/fake-telegram.ts";
import { issue, readyClaim, routes, setup, waitFor, type Drive } from "./helpers/loop-harness.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git } from "./helpers/repo-pair.ts";

// Spec 319: the 2026-12-05 fast ticks. Held verify claims whose required check is still running, stepped by the real
// driver under Scheduler.run, with every HTTP request counted at the mock fetch. Since spec 346 such a claim takes one
// awaited step a tick and never enters a drive; only an agent-stage claim is driven, here by a gated stub.
// The request counts assume what these fixtures give: every listing is one page, and nothing is retried.

const TICKS = 3;
const SLEPT_AT = "2026-10-12T12:00:00.000Z"; // the harness's fixed clock
const COMPANION = 5;

/** `companion`: an agent-stage claim whose drive is held for the whole life, or ends once every tick and starts again on the next. */
type Scenario = { pending: number[]; companion: "held" | "ends-each-tick" | null; listed: unknown[] };
/** Whether an agent drive's completion reaches the loop before it sleeps, or while its sleep is outstanding. */
type Timing = "before-sleep" | "during-sleep";
type Counts = Record<string, number>;

const ISSUE = "GET /repos/o/r/issues/{n}";
const CHECKS = "GET /repos/o/r/commits/{sha}/check-runs";
const LIST = "GET /repos/o/r/issues";
const GRAPHQL = "POST /graphql";

const group = (c: { method: string; url: string }) =>
  `${c.method} ${c.url.split("?")[0]!.replace(/\/issues\/\d+/, "/issues/{n}").replace(/\/commits\/[0-9a-f]{40}\//, "/commits/{sha}/")}`;
const countBy = (keys: string[]) => keys.reduce<Counts>((acc, k) => ({ ...acc, [k]: (acc[k] ?? 0) + 1 }), {});

async function fixture(scenario: Scenario) {
  const inProgress: Route = {
    method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/,
    reply: () => ({ body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "in_progress", conclusion: null }] } }),
  };
  const t = await setup([inProgress, ...routes(scenario.listed)], 2);
  t.deps.freeSpace = async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 });
  const logs: Record<string, unknown>[] = [];
  t.deps.log = (rec) => { logs.push(rec as Record<string, unknown>); };
  const server = await fakeTelegram();
  onTestFinished(() => server.close());
  t.deps.telegram = telegramChannel(new TelegramClient("secret", 42, server.url));

  const prs = new Map<number, { number: number; head_sha: string }>();
  for (const n of scenario.pending) {
    const wt = await ensureWorktree(t.pair.repo, t.pair.worktrees, n);
    const head_sha = commitIn(wt.path, { [`feature-${n}.txt`]: `${n}\n` }, `feature ${n}`);
    git(wt.path, "push", "-q", "-u", "origin", `issue-${n}`);
    const pr = { number: 100 + n, head_sha };
    prs.set(n, pr);
    await writeClaim(t.paths, {
      issue: n, state: { ...initialChainState(n), stage: "verify", pr }, worktree: wt.path,
      started_at: t.deps.now().toISOString(), last_activity_at: t.deps.now().toISOString(), run_id: null,
    });
  }
  if (scenario.companion) await readyClaim(t, COMPANION);
  return { ...t, logs, prs };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** One life of the service: a new Scheduler runs TICKS ticks over the saved claims and is stopped. */
async function life(f: Fixture, scenario: Scenario, timing: Timing) {
  let openCompanion: () => void = () => {};
  const companion = new Promise<void>((r) => { openCompanion = r; });
  const held: (() => void)[] = [];
  const releaseDrives = () => { for (const open of held.splice(0)) open(); };
  const driven: number[] = [];
  const drive: Drive = async (_d, claim) => {
    // only the agent-stage claim is driven: a verify claim never takes a running slot
    driven.push(claim.issue);
    if (scenario.companion === "held") await companion;
    else await new Promise<void>((r) => { held.push(r); });
    return claim;
  };
  const s = f.watch(new Scheduler(f.deps, { driveChain: drive }));
  const baseline = scenario.companion === "held" ? 1 : 0;

  const wakes: ("stop" | "other")[] = [];
  let stopping = false;
  const realWake = s.wake.bind(s);
  s.wake = () => { wakes.push(stopping ? "stop" : "other"); realWake(); };

  const sleeps: { ms: number; afterTick: number }[] = [];
  const ticks: { claimed: number[]; released: number[]; errors: string[] }[] = [];
  const perTick: { requests: ReturnType<typeof group>[]; urls: string[] }[] = [];
  const earlyTicks: number[] = [];
  let sleeping = false;
  let count = 0;
  let from = 0;

  /** Closes a tick's measurement: the drives that end in this tick and their completion handlers have run. */
  const finishTick = async (tick: number) => {
    releaseDrives();
    // `count > tick`: a loop that was woken has already begun the next tick; the assertions below report it
    await waitFor({ [`tick ${tick}: agent drives settled`]: () => { releaseDrives(); return s.active === baseline || count > tick; } });
    const calls = f.gh.calls.slice(from);
    perTick.push({ requests: calls.map(group), urls: calls.map((c) => c.url.split("?")[0]!) });
    for (const n of scenario.pending) {
      const claim = await readClaim(f.paths, n);
      expect(claim?.state).toMatchObject({ stage: "verify", pr: f.prs.get(n), pendingSince: SLEPT_AT });
      expect(claim?.state.postponedUntil ?? null).toBeNull();
    }
  };

  const realTick = s.tick.bind(s);
  s.tick = async () => {
    const tick = ++count;
    if (sleeping) earlyTicks.push(tick);
    from = f.gh.calls.length;
    const info = await realTick();
    ticks.push({ claimed: info.claimed, released: info.released, errors: info.errors });
    // the completions of a before-sleep life are all in before the loop can reach its sleep
    if (timing === "before-sleep" || tick >= TICKS) await finishTick(tick);
    // the tick bound does not depend on the sleeps, so a loop that skips them still ends
    if (tick >= TICKS) {
      stopping = true;
      s.stop("test");
      stopping = false;
      openCompanion();
    }
    return info;
  };
  f.deps.sleep = async (ms) => {
    const afterTick = count;
    sleeps.push({ ms, afterTick });
    sleeping = true;
    if (timing === "during-sleep") await finishTick(afterTick);
    sleeping = false;
  };

  const logged = f.logs.length;
  const before = f.gh.calls.length;
  try {
    await s.run();
  } finally {
    openCompanion();
    releaseDrives();
  }
  const logs = f.logs.slice(logged);
  return { driven, wakes, sleeps, ticks, perTick, earlyTicks, logs, requests: f.gh.calls.length - before };
}
type Life = Awaited<ReturnType<typeof life>>;

function assertCadence(f: Fixture, scenario: Scenario, run: Life) {
  const interval = f.deps.cfg.poll_interval_s * 1000;
  expect(run.wakes).toEqual(["stop"]);
  expect(run.earlyTicks).toEqual([]);
  expect(run.sleeps).toEqual([{ ms: interval, afterTick: 1 }, { ms: interval, afterTick: 2 }]);
  expect(run.ticks).toEqual(Array.from({ length: TICKS }, () => ({ claimed: [], released: [], errors: [] })));
  // a held drive starts once a life; one that ends each tick starts on every tick; a pending verify claim is never driven
  const drives = scenario.companion === "held" ? 1 : scenario.companion === "ends-each-tick" ? TICKS : 0;
  expect(run.driven).toEqual(Array.from({ length: drives }, () => COMPANION));
  for (const n of scenario.pending) {
    const transitions = run.logs.filter((r) => r.kind === "transition" && r.issue === n);
    expect(transitions).toEqual(Array.from({ length: TICKS }, () => ({ kind: "transition", issue: n, event: "checks", stage: "verify", status: "waiting" })));
  }
  expect(run.logs.filter((r) => r.kind === "error")).toEqual([]);
  expect(f.gh.unmatched).toEqual([]);
}

/** `expected` holds one endpoint table and total per tick; the first tick of a life is its start-up tick. */
function assertRequests(f: Fixture, scenario: Scenario, run: Life, expected: { counts: Counts; total: number }[]) {
  expect(run.perTick.map((t) => ({ counts: countBy(t.requests), total: t.requests.length }))).toEqual(expected);
  // nothing was requested outside the measured ticks
  expect(run.requests).toBe(expected.reduce((sum, e) => sum + e.total, 0));
  for (const tick of run.perTick) {
    for (const n of scenario.pending) {
      expect(tick.urls.filter((u) => u === `/repos/o/r/commits/${f.prs.get(n)!.head_sha}/check-runs`)).toHaveLength(1);
    }
  }
}

/** A held claim's issue as the successful listing shows it: claimed, so never a selection candidate. */
const held = (n: number) => issue(n, ["in-progress"]);

const table = (counts: Counts) => ({ counts, total: Object.values(counts).reduce((a, b) => a + b, 0) });

const SCENARIOS: { name: string; scenario: Scenario; startup: Counts; steady: Counts }[] = [
  {
    name: "one pending chain and one active chain",
    scenario: { pending: [3], companion: "held", listed: [held(3), held(COMPANION)] },
    // start-up also reads the companion's issue twice, before it is running in this process
    startup: { [ISSUE]: 4, [CHECKS]: 1, [LIST]: 1, [GRAPHQL]: 1 },
    steady: { [ISSUE]: 2, [CHECKS]: 1, [LIST]: 1, [GRAPHQL]: 1 },
  },
  {
    name: "two pending chains",
    scenario: { pending: [3, 4], companion: null, listed: [held(3), held(4)] },
    startup: { [ISSUE]: 4, [CHECKS]: 2, [LIST]: 1, [GRAPHQL]: 1 },
    steady: { [ISSUE]: 4, [CHECKS]: 2, [LIST]: 1, [GRAPHQL]: 1 },
  },
  {
    name: "one pending chain, a spare slot and one ineligible listed issue",
    scenario: { pending: [3], companion: null, listed: [held(3), issue(8, ["class:product"])] },
    startup: { [ISSUE]: 2, [CHECKS]: 1, [LIST]: 1, [GRAPHQL]: 1 },
    steady: { [ISSUE]: 2, [CHECKS]: 1, [LIST]: 1, [GRAPHQL]: 1 },
  },
];

async function lives(scenario: Scenario, timing: Timing, expected: { startup: Counts; steady: Counts }) {
  const f = await fixture(scenario);
  expect(await listPaused(f.paths)).toEqual([]);
  expect(f.gh.calls).toEqual([]);
  // the second life is a fresh Scheduler over the claims the first one saved
  for (let restart = 0; restart < 2; restart++) {
    const run = await life(f, scenario, timing);
    assertCadence(f, scenario, run);
    assertRequests(f, scenario, run, [table(expected.startup), table(expected.steady), table(expected.steady)]);
    for (const n of scenario.pending) expect((await readClaim(f.paths, n))?.state.pr).toEqual(f.prs.get(n));
  }
}

describe("pending verify steps keep the poll cadence (spec 319)", () => {
  // the steps are awaited by the tick, so there is no completion to time against the sleep
  it.each(SCENARIOS)("AC-2, AC-3: $name, before and after a restart", async ({ scenario, startup, steady }) => {
    await lives(scenario, "before-sleep", { startup, steady });
  }, 90_000);

  it.each<Timing>(["before-sleep", "during-sleep"])("an agent drive that ends %s, with no answer waiting, wakes nothing (spec 346 AC-7)", async (timing) => {
    // the ending drive's claim is not running when the next tick reads it, so every tick reads its issue as at start-up
    const counts: Counts = { [ISSUE]: 4, [CHECKS]: 1, [LIST]: 1, [GRAPHQL]: 1 };
    await lives({ pending: [3], companion: "ends-each-tick", listed: [held(3), held(COMPANION)] }, timing, { startup: counts, steady: counts });
  }, 90_000);
});
