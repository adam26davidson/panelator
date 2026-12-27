import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { PrivateLaneConfig } from "../config.ts";
import type { AppClient } from "../github/auth.ts";
import type { Notifier } from "../notify/types.ts";
import type { StatePaths } from "../state/paths.ts";
import type { LaneApi } from "./api.ts";
import type { LaneState } from "./lane.ts";
import { readAdvisoryLedger } from "../filer/advisory-ledger.ts";

export const CI_PATH = ".github/workflows/ci.yml";
export const PUSH_WINDOW_MS = 10 * 60_000;
export const CHECK_EVERY_MS = 24 * 3_600_000;
/** Refresh the lane token when it has less than this left: a token lasts an hour and the cadence is 50 minutes (spec 550 AC-4). */
export const LANE_TOKEN_MARGIN_MS = 10 * 60_000;
export const CHARTER_SENTENCE = "The system must be an agentic system capable of autonomously delivering a robust, well-tested, well-designed, maintainable and secure production-grade product.";

/** What `lane.json` holds: operational facts only, no finding text (spec 550 AC-3). */
export interface LaneFile {
  state: LaneState | null;
  checked_at: string | null;
  /** The state last reported to the maintainer. */
  reported: LaneState | null;
  pushed?: { sha: string; at: string; ci_seen: boolean; done: boolean; temp_token: boolean };
  /** The UTC month whose 80% notice went out. */
  minutes_80?: string;
  /** The run GitHub refused to start, kept until a re-run of its failed jobs starts. */
  refused_run?: number;
  /** The attempt of the refused run whose job was refused; only a job of a later attempt clears `minutes`. */
  refused_attempt?: number;
}

export interface LaneCtx {
  cfg: PrivateLaneConfig;
  paths: StatePaths;
  api: LaneApi;
  app: Pick<AppClient, "installationToken" | "refreshLaneToken" | "removeLaneToken">;
  notifier: Notifier;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
  /** The public head: the scheduler's clone's `origin/main` after the tick's fetch; null when not known. */
  publicHead: () => Promise<string | null>;
  /** Whether `ancestor` is an ancestor of (or equal to) `commit`, in the scheduler's own clone. */
  isAncestor: (ancestor: string, commit: string) => Promise<boolean>;
  /** Makes the private clone ready and verifies its `origin` and push destination; throws when they are wrong. */
  prepare: () => Promise<void>;
  /** Set by the tick: whether this tick's fetch of the public `main` succeeded. */
  freshHead?: boolean;
  /** Runs git in the private clone with the lane's credential environment. */
  git: (args: string[]) => Promise<string>;
}

const STEPS: Record<number, string> = {
  1: "On GitHub create a new repository: owner adam26davidson, name panelator-security, visibility Private, with no README, no .gitignore and no licence.",
  2: "Leave its settings at their defaults; in particular leave Actions enabled and Issues enabled.",
  3: "In Settings, Applications, Installed GitHub Apps, Configure beside the panelator-pipeline App: under Repository access keep Only select repositories, add panelator-security beside panelator, and save.",
};
const OUTSTANDING: Partial<Record<LaneState, number[]>> = { missing: [1, 3], public: [1], "issues-off": [2], unreachable: [3], "actions-off": [2] };
const WORDS: Record<LaneState, string> = {
  ready: "is ready",
  missing: "was not found (it does not exist, or the App's installation does not include it)",
  public: "is not private",
  "issues-off": "has Issues turned off",
  unreachable: "cannot be reached with a token minted for it",
  "actions-off": "does not run Actions (a push of its main started no ci.yml run)",
  minutes: "has used up its Actions minutes",
};

// One writer at a time within the process.
let chain: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
};

export async function readLane(paths: StatePaths): Promise<LaneFile> {
  try {
    return JSON.parse(await readFile(paths.privateLaneState, "utf8")) as LaneFile;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return { state: null, checked_at: null, reported: null };
    throw e;
  }
}
async function writeLane(paths: StatePaths, f: LaneFile): Promise<void> {
  await mkdir(dirname(paths.privateLaneState), { recursive: true });
  const tmp = paths.privateLaneState + ".tmp";
  await writeFile(tmp, JSON.stringify(f), { mode: 0o600 });
  await rename(tmp, paths.privateLaneState);
}
export const updateLane = (paths: StatePaths, fn: (f: LaneFile) => LaneFile | void): Promise<LaneFile> =>
  serial(async () => {
    const f = await readLane(paths);
    const next = fn(f) ?? f;
    await writeLane(paths, next);
    return next;
  });

/** Spec 550 AC-11: whether the private lane is ready; the siblings ask before they use it. */
export async function laneReady(ctx: Pick<LaneCtx, "paths">): Promise<boolean> {
  return (await readLane(ctx.paths)).state === "ready";
}

/** Spec 558 AC-15: the id of the advisory whose private fix holds the lane (a ledger row `private` or `landing`), or null. */
export async function heldAdvisory(ctx: Pick<LaneCtx, "paths">): Promise<string | null> {
  try {
    return (await readAdvisoryLedger(ctx.paths)).find((r) => r.state === "private" || r.state === "landing")?.id ?? null;
  } catch {
    return null;
  }
}
/** Spec 558 AC-15 (amending spec 550 AC-4): the lane token goes unless the lane is `actions-off` and a fix holds it. */
export async function dropLaneToken(ctx: Pick<LaneCtx, "paths" | "app">): Promise<void> {
  if ((await readLane(ctx.paths)).state === "actions-off" && (await heldAdvisory(ctx)) !== null) return;
  await ctx.app.removeLaneToken(ctx.paths);
}

const status = (e: unknown): number | undefined => (e as { status?: number }).status;

type Observed = LaneState | null;

/** What the repository is now; null on a network error or a 5xx (the state stays as it was). */
async function observe(ctx: LaneCtx): Promise<Observed> {
  let info;
  try {
    info = await ctx.api.repo();
  } catch (e) {
    const s = status(e);
    if (s === 404) return "missing";
    if (s === 403) return "unreachable";
    return null;
  }
  if (!info.private) return "public";
  if (!info.has_issues) return "issues-off";
  try {
    await ctx.app.installationToken(ctx.cfg.repo);
  } catch (e) {
    const s = status(e);
    if (s === 403 || s === 404 || s === 422) return "unreachable";
    return null;
  }
  return "ready";
}

/** Spec 550 AC-6, AC-7. Returns the state now and what was observed this time (null when the check could not tell). */
export async function checkLane(ctx: LaneCtx): Promise<{ state: LaneState | null; observed: Observed }> {
  const observed = await observe(ctx);
  if (observed === null) {
    ctx.log({ kind: "private-lane-check-unknown" });
    return { state: (await readLane(ctx.paths)).state, observed };
  }
  const now = ctx.now().toISOString();
  let held = false;
  const f = await updateLane(ctx.paths, (f) => {
    // actions-off and minutes are kept until their own criteria clear them.
    held = observed === "ready" && (f.state === "actions-off" || f.state === "minutes");
    f.state = held ? f.state : observed;
    f.checked_at = now;
  });
  if (f.state !== "ready") await dropLaneToken(ctx);
  await report(ctx);
  return { state: f.state, observed };
}

/** Spec 550 AC-7: one notice per change of state, recorded once it was sent. */
export async function report(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  const state = f.state;
  if (!state || state === f.reported) return;
  const repo = ctx.cfg.repo;
  const steps = (OUTSTANDING[state] ?? []).map((n) => `${n}. ${STEPS[n]}`);
  const text = state === "minutes" ? fundsText(ctx, await monthMinutes(ctx, ctx.now())) : [`private lane: ${repo} ${WORDS[state]}.`, ...(steps.length ? ["Step still outstanding of the one-time setup (docs/designs/security-fix-paths.md, section 9):", ...steps] : [])].join("\n");
  try {
    await ctx.notifier.clear?.({ issue: 0, gate: "infra", labelPrefix: "private-lane-" });
    await ctx.notifier.notify(state === "minutes" ? fundsNotice(ctx, text) : { issue: 0, gate: "infra", label: `private-lane-${state}`, text });
  } catch (e) {
    ctx.log({ kind: "error", error: `private lane notice: ${(e as Error).message}` });
    return;
  }
  await updateLane(ctx.paths, (g) => { g.reported = state; });
}

function fundsText(ctx: LaneCtx, used: number): string {
  const c = ctx.cfg;
  return [
    `Amount: ${c.funds_request_usd} USD a month`,
    `Purpose: the private repository ${c.repo} has used up its Actions minutes (${used} of ${c.actions_minutes} this month, at about ${c.usd_per_minute} USD a minute) and the private lane cannot test, so no private security fix can be checked.`,
    `Step: open the account's billing settings and set an Actions budget of ${c.funds_request_usd} USD; the scheduler finds out by itself when jobs start again.`,
    `Charter goal: ${CHARTER_SENTENCE}`,
  ].join("\n");
}
function fundsNotice(ctx: LaneCtx, text: string) {
  const c = ctx.cfg;
  return {
    issue: 0, gate: "infra", label: "private-lane-minutes", text,
    contact: { kind: "funds" as const, request: { type: "funds", amount_usd: c.funds_request_usd, purpose: text.split("\n")[1]!.replace(/^Purpose: /, "") + ` ${text.split("\n")[2]}`, charter_goal: CHARTER_SENTENCE } },
  };
}

/** Spec 550 AC-8: sets the private main to the public head (or a commit holding it) and never pushes any other ref. */
export async function pushMain(ctx: LaneCtx, commit?: string, opts: { fromActionsOff?: boolean; tempToken?: boolean } = {}): Promise<{ pushed: boolean; reason?: string }> {
  const head = await ctx.publicHead();
  if (!head) return { pushed: false, reason: "no public head" };
  const c = commit ?? head;
  if (c !== head && !(await ctx.isAncestor(head, c))) return { pushed: false, reason: "the commit does not hold the public head" };
  const { state, observed } = await checkLane(ctx);
  if (observed !== "ready") return { pushed: false, reason: observed === null ? "the repository could not be checked" : `the lane is ${observed}` };
  if (state !== "ready" && !(opts.fromActionsOff && state === "actions-off")) return { pushed: false, reason: `the lane is ${state}` };
  let lease: string | null;
  try {
    lease = await ctx.api.mainRef();
  } catch (e) {
    return { pushed: false, reason: `the private main could not be read: ${(e as Error).message}` };
  }
  const t = await ctx.app.refreshLaneToken(ctx.paths, ctx.cfg.repo);
  if (!t) return { pushed: false, reason: "the lane token was removed" };
  try {
    await ctx.prepare();
    await ctx.git(["fetch", "--no-tags", "public", c]);
    await ctx.git(["push", `--force-with-lease=main:${lease ?? ""}`, "origin", `${c}:refs/heads/main`]);
  } catch (e) {
    if (state !== "ready") await dropLaneToken(ctx);
    return { pushed: false, reason: `push failed: ${(e as Error).message}` };
  }
  await updateLane(ctx.paths, (f) => { f.pushed = { sha: c, at: ctx.now().toISOString(), ci_seen: false, done: false, temp_token: Boolean(opts.tempToken) }; });
  return { pushed: true };
}

/** Disables every workflow but ci.yml and enables ci.yml (spec 550 AC-9). */
export async function reconcileWorkflows(ctx: LaneCtx): Promise<void> {
  for (const w of await ctx.api.workflows()) {
    if (w.path !== CI_PATH && w.state === "active") await ctx.api.disableWorkflow(w.id);
    if (w.path === CI_PATH && w.state !== "active") await ctx.api.enableWorkflow(w.id);
  }
}

/** Spec 550 AC-9: at each tick until ten minutes after a push of the private main. */
export async function afterPush(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  const p = f.pushed;
  if (!p || p.done) return;
  const age = ctx.now().getTime() - Date.parse(p.at);
  await reconcileWorkflows(ctx);
  let ciSeen = p.ci_seen;
  for (const r of await ctx.api.pushRuns(p.sha)) {
    if (r.path === CI_PATH) ciSeen = true;
    if (r.status !== "completed") await ctx.api.cancelRun(r.id);
  }
  const finished = age >= PUSH_WINDOW_MS;
  const after = await updateLane(ctx.paths, (g) => {
    if (!g.pushed || g.pushed.sha !== p.sha) return;
    g.pushed.ci_seen = ciSeen;
    if (ciSeen && g.state === "actions-off") g.state = "ready";
    if (finished) {
      g.pushed.done = true;
      if (!ciSeen) g.state = "actions-off";
    }
  });
  if (finished) {
    // The token a push from `actions-off` needed is deleted again when the listing has ended and the lane is not ready.
    if (after.state !== "ready") await dropLaneToken(ctx);
    await countMinutes(ctx);
  }
  await report(ctx);
}

const month = (iso: string): string => new Date(iso).toISOString().slice(0, 7);
export const jobMinutes = (j: { started_at: string | null; completed_at: string | null }): number =>
  j.started_at && j.completed_at ? Math.max(1, Math.ceil((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60_000)) : 0;

interface Line { run: number; path: string; event: string; month: string; minutes: number }
async function ledger(ctx: Pick<LaneCtx, "paths">): Promise<Line[]> {
  try {
    return (await readFile(ctx.paths.privateLaneMinutes, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as Line);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}
async function monthMinutes(ctx: Pick<LaneCtx, "paths">, at: Date): Promise<number> {
  const m = at.toISOString().slice(0, 7);
  return (await ledger(ctx)).filter((l) => l.month === m).reduce((a, l) => a + l.minutes, 0);
}

/** A job GitHub refused to start: it ended `failure` with no step and no runner. */
const refused = (j: { conclusion: string | null; runner_name: string | null; steps: number }): boolean => j.conclusion === "failure" && j.steps === 0 && !j.runner_name;
const started = (j: { runner_name: string | null; steps: number }): boolean => j.steps > 0 || Boolean(j.runner_name);

/** Spec 550 AC-10: counts the private runs not yet counted, warns at 80% and turns a refusal into a funds request. */
export async function countMinutes(ctx: LaneCtx): Promise<void> {
  const known = new Set((await ledger(ctx)).map((l) => l.run));
  let refusal: number | null = null;
  let refusedAttempt = 1;
  for (const r of await ctx.api.completedRuns()) {
    if (known.has(r.id) || !r.completed_at) continue;
    const jobs = await ctx.api.jobs(r.id);
    const line: Line = { run: r.id, path: r.path, event: r.event, month: month(r.completed_at), minutes: jobs.reduce((a, j) => a + jobMinutes(j), 0) };
    await mkdir(dirname(ctx.paths.privateLaneMinutes), { recursive: true });
    await appendFile(ctx.paths.privateLaneMinutes, JSON.stringify(line) + "\n");
    known.add(r.id);
    if (jobs.some(refused)) {
      refusal = r.id;
      refusedAttempt = Math.max(...jobs.filter(refused).map((j) => j.run_attempt));
    }
  }
  const now = ctx.now();
  const m = now.toISOString().slice(0, 7);
  const used = await monthMinutes(ctx, now);
  if (used >= 0.8 * ctx.cfg.actions_minutes && (await readLane(ctx.paths)).minutes_80 !== m) {
    try {
      await ctx.notifier.notify({ issue: 0, gate: "infra", label: "private-lane-minutes-80", text: `private lane: ${used} of ${ctx.cfg.actions_minutes} Actions minutes used this month (${m}) in ${ctx.cfg.repo}.` });
      await updateLane(ctx.paths, (f) => { f.minutes_80 = m; });
    } catch (e) {
      ctx.log({ kind: "error", error: `private lane 80% notice: ${(e as Error).message}` });
    }
  }
  if (refusal !== null) {
    const id = refusal;
    await updateLane(ctx.paths, (f) => { f.state = "minutes"; f.refused_run = id; f.refused_attempt = refusedAttempt; });
    await ctx.app.removeLaneToken(ctx.paths);
    await report(ctx);
  }
}

/** Spec 550 AC-10: each daily check in `minutes` asks GitHub to re-run the refused run's failed jobs; the state clears when a job of it starts. */
export async function retryRefused(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  if (f.state !== "minutes" || f.refused_run === undefined) return;
  const attempt = f.refused_attempt ?? 1;
  const jobs = await ctx.api.jobs(f.refused_run);
  // Only a job of a later attempt (the re-run) counts: the run's other jobs started before the minutes ran out.
  const rerun = jobs.filter((j) => j.run_attempt > attempt);
  if (rerun.some(started)) {
    await updateLane(ctx.paths, (g) => { g.state = "ready"; delete g.refused_run; delete g.refused_attempt; });
    await report(ctx);
    return;
  }
  // A re-run already queued shows a job with no conclusion yet: wait for it.
  if (rerun.length && !rerun.some(refused)) return;
  await ctx.api.rerunFailed(f.refused_run).catch((e) => ctx.log({ kind: "error", error: `private lane re-run: ${(e as Error).message}` }));
}

/** Spec 550 AC-9: a lane in `actions-off` asks for a push by itself, using only the permissions the App holds. */
export async function recoverActionsOff(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  if (f.state !== "actions-off") return;
  const held = await heldAdvisory(ctx);
  if (held !== null && (await pullRequestRunSeen(ctx, f))) {
    await updateLane(ctx.paths, (g) => { if (g.state === "actions-off") g.state = "ready"; });
    await report(ctx);
    return;
  }
  const head = await ctx.publicHead();
  if (!head) return;
  let main: string | null;
  try {
    main = await ctx.api.mainRef();
  } catch {
    return;
  }
  if (main === head) return;
  // Spec 558 AC-15: merged work of a held fix is never dropped by the recovery's push.
  if (held !== null && main !== f.pushed?.sha) {
    ctx.log({ kind: "private-lane-recover-deferred", advisory: held });
    return;
  }
  const r = await pushMain(ctx, head, { fromActionsOff: true, tempToken: true });
  if (!r.pushed) ctx.log({ kind: "private-lane-recover-skipped", reason: r.reason });
}

/** Spec 558 AC-15: a `ci.yml` run of a pull request created after the ten-minute listing of the last push is evidence that Actions run. */
async function pullRequestRunSeen(ctx: LaneCtx, f: LaneFile): Promise<boolean> {
  if (!f.pushed) return false;
  const after = Date.parse(f.pushed.at) + PUSH_WINDOW_MS;
  try {
    return (await ctx.api.prRuns()).some((r) => r.path === CI_PATH && r.event === "pull_request" && r.created_at != null && Date.parse(r.created_at) > after);
  } catch {
    return false;
  }
}

/** Spec 550 AC-6 to AC-10 as one tick step. Never throws: a lane error must not stop the public lane. */
export async function laneTick(ctx: LaneCtx, opts: { force?: boolean } = {}): Promise<{ pending: boolean }> {
  let pending = false;
  try {
    const f = await readLane(ctx.paths);
    const due = opts.force || !f.checked_at || ctx.now().getTime() - Date.parse(f.checked_at) >= CHECK_EVERY_MS;
    if (due) {
      const { state, observed } = await checkLane(ctx);
      // A check that could not tell (network error, 5xx) is still due at the next tick.
      pending = observed === null;
      if (state && !["missing", "public", "issues-off", "unreachable"].includes(state)) {
        if ((await ctx.api.mainRef().catch(() => null)) !== null) await reconcileWorkflows(ctx);
        await countMinutes(ctx);
        await retryRefused(ctx);
        await recoverActionsOff(ctx);
      }
    }
    await afterPush(ctx);
    const g = await readLane(ctx.paths);
    if (g.state === "ready" || (g.state === "actions-off" && (await heldAdvisory(ctx)) !== null)) await refreshToken(ctx);
    else await ctx.app.removeLaneToken(ctx.paths);
  } catch (e) {
    ctx.log({ kind: "error", error: `private lane: ${(e as Error).message}` });
    pending = Boolean(opts.force);
  }
  return { pending };
}

/** Spec 550 AC-4: the lane token's refresh while the lane is `ready`: on the 50-minute timer (`force`), at wake and at the start of a tick (margin). */
export async function refreshLaneIfReady(ctx: LaneCtx, opts: { force?: boolean } = {}): Promise<void> {
  const st = (await readLane(ctx.paths)).state;
  if (st !== "ready" && !(st === "actions-off" && (await heldAdvisory(ctx)) !== null)) return;
  if (opts.force) await ctx.app.refreshLaneToken(ctx.paths, ctx.cfg.repo);
  else await refreshToken(ctx);
}

async function refreshToken(ctx: LaneCtx): Promise<void> {
  let left = 0;
  try {
    left = Date.parse((JSON.parse(await readFile(ctx.paths.privateLaneToken, "utf8")) as { expires_at: string }).expires_at) - ctx.now().getTime();
  } catch {
    left = 0;
  }
  if (left < LANE_TOKEN_MARGIN_MS) await ctx.app.refreshLaneToken(ctx.paths, ctx.cfg.repo);
}
