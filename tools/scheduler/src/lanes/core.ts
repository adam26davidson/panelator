import { execFile } from "node:child_process";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import type { PrivateLaneConfig } from "../config.ts";
import type { Notifier } from "../notify/types.ts";
import type { StatePaths } from "../state/paths.ts";
import type { LaneApi } from "./api.ts";
import { originUrl, type Lane } from "./lane.ts";

const exec = promisify(execFile);

export type LaneState = "ready" | "missing" | "public" | "issues-off" | "unreachable" | "actions-off" | "minutes";

export const DAY_MS = 86_400_000;
/** Spec 550 AC-9: how long after a push of `main` the scheduler keeps listing and cancelling its runs. */
export const OBSERVE_MS = 10 * 60_000;
const CI = ".github/workflows/ci.yml";
export const CHARTER_SENTENCE = "The system must be an agentic system capable of autonomously delivering a robust, well-tested, well-designed, maintainable and secure production-grade product.";

export interface Pending { commit: string; pushed_at: string; ci_seen: boolean; temp_token: boolean }
export interface LaneFile {
  state: LaneState;
  checked_at: string | null;
  reported: LaneState | null;
  pending: Pending | null;
  /** The months whose 80% notice went out. */
  minutes_notified: Record<string, boolean>;
  /** The run GitHub refused to start jobs of. */
  refused: { run_id: number; attempt: number; month: string } | null;
}

export type GitRun = (cwd: string, args: string[], env: Record<string, string>) => Promise<string>;
export const runGit: GitRun = async (cwd, args, env) => (await exec("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env }, encoding: "utf8" })).stdout;

export interface LaneCtx {
  cfg: PrivateLaneConfig;
  lane: Lane;
  paths: StatePaths;
  api: LaneApi;
  /** Mints a token for the private repository alone (a refusal throws with `status`). */
  mint(): Promise<unknown>;
  /** Mints and writes the lane's token file. */
  writeToken(): Promise<void>;
  removeToken(): Promise<void>;
  notifier: Notifier;
  now(): Date;
  log(rec: Record<string, unknown>): void;
  /** The scheduler's own clone, as fetched at the tick: no git process is needed for the guard. */
  local: { publicHead(): Promise<string | null>; containsHead(commit: string): Promise<boolean> };
  git: GitRun;
  /** The credential environment of `stageEnv` with `PANELATOR_TOKEN_FILE` set to the lane's token file. */
  gitEnv(): Record<string, string>;
}

const status = (e: unknown): number | undefined => (e as { status?: number }).status;

const emptyFile = (): LaneFile => ({ state: "missing", checked_at: null, reported: null, pending: null, minutes_notified: {}, refused: null });

export async function readLane(paths: StatePaths): Promise<LaneFile> {
  try {
    return { ...emptyFile(), ...(JSON.parse(await readFile(paths.privateLaneState, "utf8")) as Partial<LaneFile>) };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return emptyFile();
    throw e;
  }
}

async function writeLane(paths: StatePaths, f: LaneFile): Promise<void> {
  await mkdir(dirname(paths.privateLaneState), { recursive: true });
  await writeFile(paths.privateLaneState + ".tmp", JSON.stringify(f, null, 2));
  await rename(paths.privateLaneState + ".tmp", paths.privateLaneState);
}

/** Spec 550 AC-11: whether the private lane's state is `ready`. */
export async function laneReady(ctx: Pick<LaneCtx, "paths">): Promise<boolean> {
  return (await readLane(ctx.paths)).state === "ready";
}

// ---- the notices (AC-7) ----

function steps(cfg: PrivateLaneConfig): Record<number, string> {
  const [owner, name] = cfg.repo.split("/");
  return {
    1: `1. On GitHub, create a new repository: owner \`${owner}\`, name \`${name}\`, visibility Private. Add no README, no .gitignore and no licence, so that it is empty.`,
    2: "2. Leave its settings at their defaults. In particular leave Actions enabled and Issues enabled.",
    3: `3. Open the account's Settings, then Applications, then Installed GitHub Apps, then Configure beside the panelator-pipeline App. Under Repository access keep "Only select repositories", add ${name} to the list beside panelator, and save.`,
  };
}
const OUTSTANDING: Partial<Record<LaneState, number[]>> = { missing: [1, 3], public: [1], "issues-off": [2], unreachable: [3], "actions-off": [2] };
const WORDS: Record<LaneState, string> = {
  ready: "is ready",
  missing: "was not found (or the App's installation does not list it)",
  public: "is not private, so the scheduler will not push to it",
  "issues-off": "has Issues turned off",
  unreachable: "exists but the App's token for it is refused",
  "actions-off": "runs no Actions workflow on a push of main",
  minutes: "has used up its Actions minutes",
};

const sumMonth = async (ctx: LaneCtx, month: string): Promise<number> => (await readMinutes(ctx.paths)).filter((r) => r.month === month).reduce((a, r) => a + r.minutes, 0);

async function noticeFor(ctx: LaneCtx, state: LaneState, f: LaneFile) {
  const base = { issue: 0, gate: "infra", label: `private-lane-${state}` };
  if (state === "minutes") {
    const month = f.refused?.month ?? ctx.now().toISOString().slice(0, 7);
    const used = await sumMonth(ctx, month);
    const { actions_minutes: allowance, usd_per_minute: price, funds_request_usd: amount } = ctx.cfg;
    const purpose = `The private repository ${ctx.cfg.repo} has used up its Actions minutes (${used} counted in ${month} of an allowance of ${allowance}; ${price} USD a minute), so the private lane cannot test. To go on, set an Actions budget of ${amount} USD in the account's billing settings (Billing and licensing, Budgets and alerts).`;
    return { ...base, text: purpose, contact: { kind: "funds" as const, request: { type: "funds", amount_usd: amount, purpose, charter_goal: CHARTER_SENTENCE } } };
  }
  const out = OUTSTANDING[state];
  const text = state === "ready"
    ? `The private lane's repository ${ctx.cfg.repo} is ready.`
    : [`The private lane's repository ${ctx.cfg.repo} ${WORDS[state]}; the private lane is off.`, ...(out ? ["Outstanding setup (security-fix-paths design, section 9):", ...out.map((n) => steps(ctx.cfg)[n]!)] : [])].join("\n");
  return { ...base, text };
}

/** Sends one notice when the state differs from the state last reported; the report is recorded only once the notice is sent or queued. */
export async function report(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  if (f.reported === f.state) return;
  if (f.reported === null && f.state === "missing" && f.checked_at === null) return;
  await ctx.notifier.clear?.({ issue: 0, gate: "infra", labelPrefix: "private-lane-" });
  await ctx.notifier.notify(await noticeFor(ctx, f.state, f));
  await writeLane(ctx.paths, { ...(await readLane(ctx.paths)), reported: f.state });
}

async function setState(ctx: LaneCtx, patch: Partial<LaneFile>): Promise<LaneFile> {
  const f = { ...(await readLane(ctx.paths)), ...patch };
  await writeLane(ctx.paths, f);
  if (f.state !== "ready") await ctx.removeToken();
  return f;
}

// ---- readiness (AC-6) ----

/** Checks the repository and the token; returns the state, or "transient" for a network error or a 5xx (the state is left as it was). */
export async function checkLane(ctx: LaneCtx): Promise<LaneState | "transient"> {
  const prev = await readLane(ctx.paths);
  let state: LaneState;
  try {
    const repo = await ctx.api.repo();
    if (repo.private !== true) state = "public";
    else if (repo.has_issues === false) state = "issues-off";
    else {
      try {
        await ctx.mint();
        state = prev.state === "actions-off" || prev.state === "minutes" ? prev.state : "ready";
      } catch (e) {
        const s = status(e);
        if (s !== undefined && s >= 400 && s < 500) state = "unreachable";
        else return transient(ctx, e);
      }
    }
  } catch (e) {
    const s = status(e);
    if (s === 404) state = "missing";
    else if (s === 403) state = "unreachable";
    else return transient(ctx, e);
  }
  await setState(ctx, { state, checked_at: ctx.now().toISOString() });
  await report(ctx);
  return state;
}

function transient(ctx: LaneCtx, e: unknown): "transient" {
  ctx.log({ kind: "private-lane-check-failed", error: (e as Error).message });
  return "transient";
}

// ---- the private main (AC-8) ----

export interface PushResult { pushed: boolean; reason?: string }

/** Sets the private `main` to `commit` (default the public head) and nothing else, never to a repository found public. */
export async function pushMain(ctx: LaneCtx, commit?: string): Promise<PushResult> {
  const head = await ctx.local.publicHead();
  if (!head) return { pushed: false, reason: "no public head" };
  const sha = commit ?? head;
  if (sha !== head && !(await ctx.local.containsHead(sha))) return { pushed: false, reason: "the commit does not contain the public head" };
  const state = await checkLane(ctx);
  if (state === "transient" || state === "missing" || state === "public" || state === "issues-off" || state === "unreachable") return { pushed: false, reason: `private lane state ${state}` };
  const lease = (await ctx.api.mainSha().catch(() => undefined));
  if (lease === undefined) return { pushed: false, reason: "the private main could not be read" };
  await ctx.writeToken();
  const dir = ctx.lane.repoDir;
  const env = ctx.gitEnv();
  const url = (await ctx.git(dir, ["remote", "get-url", "--push", "origin"], env)).trim();
  if (url !== originUrl(ctx.cfg.repo)) {
    await ctx.removeToken();
    return { pushed: false, reason: `origin is ${url}` };
  }
  try {
    await ctx.git(dir, ["fetch", "--no-tags", "public", sha], env);
    await ctx.git(dir, ["push", `--force-with-lease=main:${lease ?? ""}`, "origin", `${sha}:refs/heads/main`], env);
  } catch (e) {
    await ctx.removeToken();
    throw e;
  }
  const f = await readLane(ctx.paths);
  await writeLane(ctx.paths, { ...f, pending: { commit: sha, pushed_at: ctx.now().toISOString(), ci_seen: false, temp_token: f.state !== "ready" } });
  return { pushed: true };
}

// ---- workflows and the runs a push starts (AC-9) ----

const norm = (p: string): string => p.split("@")[0]!;

export async function reconcileWorkflows(ctx: LaneCtx): Promise<void> {
  for (const w of await ctx.api.workflows()) {
    if (norm(w.path) === CI) {
      if (w.state !== "active") await ctx.api.enableWorkflow(w.id);
    } else if (w.state === "active") await ctx.api.disableWorkflow(w.id);
  }
}

/** One tick of the ten minutes after a push: fixes the workflows, cancels the push's unfinished runs, and settles the state when the window ends. */
export async function observe(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  const p = f.pending;
  if (!p) return;
  await reconcileWorkflows(ctx);
  const runs = await ctx.api.runs({ event: "push", branch: "main", headSha: p.commit });
  let ciSeen = p.ci_seen;
  for (const r of runs) {
    if (r.event !== "push" || r.head_sha !== p.commit) continue;
    if (norm(r.path) === CI) ciSeen = true;
    if (r.status !== "completed") await ctx.api.cancelRun(r.id).catch((e) => ctx.log({ kind: "private-lane-cancel-failed", run: r.id, error: (e as Error).message }));
  }
  let state = f.state;
  if (ciSeen && state === "actions-off") state = "ready";
  const over = ctx.now().getTime() - Date.parse(p.pushed_at) >= OBSERVE_MS;
  if (over && !ciSeen && state === "ready") state = "actions-off";
  if (!over) {
    await setState(ctx, { state, pending: { ...p, ci_seen: ciSeen } });
    await report(ctx);
    return;
  }
  await setState(ctx, { state, pending: null });
  if (p.temp_token) await ctx.removeToken();
  await report(ctx);
  await countMinutes(ctx);
}

/** The daily check of a lane in `actions-off` (and only then): fix the workflows, and push the public head when it differs from the private `main`. */
export async function recoverActionsOff(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  if (f.state !== "actions-off" || f.pending) return;
  await reconcileWorkflows(ctx);
  const head = await ctx.local.publicHead();
  if (!head) return;
  const main = await ctx.api.mainSha();
  if (main === head) return;
  await pushMain(ctx, head);
}

// ---- minutes (AC-10) ----

export interface MinutesLine { run_id: number; attempt: number; path: string; event: string; month: string; minutes: number }

async function readMinutes(paths: StatePaths): Promise<MinutesLine[]> {
  try {
    return (await readFile(paths.privateLaneMinutes, "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l) as MinutesLine);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

const started = (j: { steps: unknown[]; runner_name: string | null }): boolean => j.steps.length > 0 || Boolean(j.runner_name);

export async function countMinutes(ctx: LaneCtx): Promise<void> {
  const seen = new Set((await readMinutes(ctx.paths)).map((l) => `${l.run_id}/${l.attempt}`));
  const since = new Date(ctx.now().getTime() - 35 * DAY_MS).toISOString().slice(0, 10);
  const runs = (await ctx.api.runs({ status: "completed", createdSince: since })).sort((a, b) => a.id - b.id);
  let refused: LaneFile["refused"] = null;
  for (const r of runs) {
    if (seen.has(`${r.id}/${r.run_attempt}`)) continue;
    const jobs = await ctx.api.jobs(r.id, r.run_attempt);
    const minutes = jobs.reduce((a, j) => (j.started_at && j.completed_at ? a + Math.ceil((Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60_000) : a), 0);
    const month = r.updated_at.slice(0, 7);
    await mkdir(dirname(ctx.paths.privateLaneMinutes), { recursive: true });
    await appendFile(ctx.paths.privateLaneMinutes, JSON.stringify({ run_id: r.id, attempt: r.run_attempt, path: norm(r.path), event: r.event, month, minutes } satisfies MinutesLine) + "\n");
    if (jobs.some((j) => j.conclusion === "failure" && j.steps.length === 0 && !j.runner_name)) refused = { run_id: r.id, attempt: r.run_attempt, month };
  }
  const f = await readLane(ctx.paths);
  if (refused && f.state !== "minutes") await setState(ctx, { state: "minutes", refused });
  const sums = new Map<string, number>();
  for (const l of await readMinutes(ctx.paths)) sums.set(l.month, (sums.get(l.month) ?? 0) + l.minutes);
  for (const [month, sum] of sums) {
    const cur = await readLane(ctx.paths);
    if (sum < 0.8 * ctx.cfg.actions_minutes || cur.minutes_notified[month]) continue;
    await ctx.notifier.notify({ issue: 0, gate: "infra", label: "private-lane-minutes-80", text: `The private lane has used ${sum} of its ${ctx.cfg.actions_minutes} Actions minutes in ${month} (80% reached).` });
    await writeLane(ctx.paths, { ...(await readLane(ctx.paths)), minutes_notified: { ...cur.minutes_notified, [month]: true } });
  }
  await report(ctx);
}

/** While in `minutes`: clears the state when a job of the re-run started, otherwise asks GitHub to re-run the refused run's failed jobs. */
export async function minutesRecovery(ctx: LaneCtx): Promise<void> {
  const f = await readLane(ctx.paths);
  if (f.state !== "minutes" || !f.refused) return;
  const jobs = await ctx.api.jobs(f.refused.run_id);
  if (jobs.some(started)) {
    await setState(ctx, { state: "ready", refused: null });
    await report(ctx);
    return;
  }
  await ctx.api.rerunFailed(f.refused.run_id).catch((e) => ctx.log({ kind: "private-lane-rerun-failed", error: (e as Error).message }));
}

// ---- the tick step (AC-6, AC-9, AC-10) ----

/** Per-tick work of the lane. Requests go to the private repository only as AC-6 to AC-10 say; no chain, issue, pull request or worktree. */
export async function laneTick(ctx: LaneCtx, opts: { force?: boolean } = {}): Promise<void> {
  const f0 = await readLane(ctx.paths);
  if (f0.pending) await observe(ctx);
  const f = await readLane(ctx.paths);
  const due = opts.force || f.checked_at === null || ctx.now().getTime() - Date.parse(f.checked_at) >= DAY_MS;
  if (due) {
    const s = await checkLane(ctx);
    if (s !== "transient" && s !== "missing" && s !== "public" && s !== "issues-off" && s !== "unreachable") {
      const cur = await readLane(ctx.paths);
      if (!cur.pending) {
        if (cur.state === "actions-off") await recoverActionsOff(ctx);
        else if (await ctx.api.mainSha()) await reconcileWorkflows(ctx);
      }
      if (!(await readLane(ctx.paths)).pending) await countMinutes(ctx);
      await minutesRecovery(ctx);
    }
  }
  await report(ctx);
  const end = await readLane(ctx.paths);
  if (end.state === "ready") await ctx.writeToken();
  else if (!end.pending?.temp_token) await ctx.removeToken();
}
