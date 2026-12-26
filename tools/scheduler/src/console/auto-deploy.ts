import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { AwsContext } from "../aws/context.ts";
import { readLedger } from "../aws/book.ts";
import { checkHostSpace, type FreeSpace } from "../runner/host-space.ts";
import { pruneWorktrees, removeWorktree } from "../runner/worktree.ts";
import type { RestartPhase } from "../service/restart.ts";
import { appendFindings } from "../state/findings.ts";
import type { StatePaths } from "../state/paths.ts";
import { CONSOLE_PARTS, EARLIER_CONSOLE_WHAT, type deployConsole } from "./deploy.ts";
import { consoleSource, readDeployRecord } from "./source.ts";

/**
 * Spec 367: the service deploys `main`'s console when it differs from the deploy record, checks it, and puts the earlier
 * one back when the check fails.
 */

export const AUTO_DEPLOY_MAX_ATTEMPTS = 3;
export const AUTO_DEPLOY_RETRY_MS = 30 * 60_000;
export const INSTALL_TIMEOUT_MS = 10 * 60_000;
export const BUILD_TIMEOUT_MS = 10 * 60_000;
export const CHECK_RETRY_WAIT_MS = 60_000;
const REASON_MAX = 2000;
export const WORKTREE_NAME = "console-deploy";

export type AutoDeployOutcome = "running" | "deployed" | "failed" | "rolled-back" | "check-failed";
export interface AutoDeployState {
  console_tree: string;
  commit: string;
  attempts: number;
  last_attempt_at: string;
  outcome: AutoDeployOutcome;
  reason: string | null;
}
const OUTCOMES: readonly string[] = ["running", "deployed", "failed", "rolled-back", "check-failed"];

/** A missing or unreadable file, or one that is not this shape, is no state. */
export async function readAutoDeployState(path: string): Promise<AutoDeployState | null> {
  try {
    const j = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
    if (typeof j.console_tree !== "string" || typeof j.commit !== "string" || typeof j.last_attempt_at !== "string") return null;
    if (typeof j.attempts !== "number" || !Number.isInteger(j.attempts) || j.attempts < 0) return null;
    if (typeof j.outcome !== "string" || !OUTCOMES.includes(j.outcome)) return null;
    if (j.reason !== null && typeof j.reason !== "string") return null;
    return { console_tree: j.console_tree, commit: j.commit, attempts: j.attempts, last_attempt_at: j.last_attempt_at, outcome: j.outcome as AutoDeployOutcome, reason: j.reason };
  } catch {
    return null;
  }
}

export async function writeAutoDeployState(path: string, s: AutoDeployState): Promise<void> {
  const out: AutoDeployState = { console_tree: s.console_tree, commit: s.commit, attempts: s.attempts, last_attempt_at: s.last_attempt_at, outcome: s.outcome, reason: s.reason };
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(out, null, 2) + "\n");
  await rename(tmp, path);
}

export interface DecisionFacts {
  /** Both a `console` and an `aws` block in the configuration. */
  configured: boolean;
  main: { commit: string | null; tree: string | null };
  /** The deploy record's console tree; null for a missing or unreadable record. */
  recordTree: string | null;
  state: AutoDeployState | null;
  inFlight: boolean;
  parameterOn: boolean;
  awsOn: boolean | null;
  parts: { open: boolean; down: boolean }[];
  /** Spec 509 AC-7: the ledger holds an open reservation of the earlier single-reservation layout. */
  earlier: boolean;
  stopping: boolean;
  restartPhase: RestartPhase;
  now: Date;
}
export type AutoDeployDecision = { deploy: { commit: string; console_tree: string; attempt: number } } | { wait: string } | { nothing: true };

/** AC-1: pure; the first case that applies decides. */
export function autoDeployDecision(f: DecisionFacts): AutoDeployDecision {
  if (!f.configured) return { nothing: true };
  const { commit, tree } = f.main;
  if (!tree || !commit) return { nothing: true };
  if (f.recordTree === tree) return { nothing: true };
  const same = f.state !== null && f.state.console_tree === tree;
  const s = f.state;
  if (same && s) {
    if (s.outcome === "deployed" || s.outcome === "rolled-back" || s.outcome === "check-failed") return { nothing: true };
    if ((s.outcome === "failed" || s.outcome === "running") && s.attempts >= AUTO_DEPLOY_MAX_ATTEMPTS) return { nothing: true };
  }
  if (f.inFlight) return { nothing: true };
  if (!f.parameterOn) return { wait: "parameter off" };
  if (f.awsOn !== true) return { wait: "aws off" };
  // Spec 509 AC-7: with no part reserved and the earlier reservation open, the deploy replaces it by the parts.
  if (f.parts.some((p) => !p.open) && !(f.earlier && f.parts.every((p) => !p.open))) return { wait: "not deployed" };
  if (f.parts.some((p) => p.down)) return { wait: "scaled down" };
  if (f.stopping || f.restartPhase !== "clean") return { wait: "restart pending" };
  if (same && s && (s.outcome === "failed" || s.outcome === "running") && f.now.getTime() - new Date(s.last_attempt_at).getTime() < AUTO_DEPLOY_RETRY_MS) return { wait: "retry later" };
  return { deploy: { commit, console_tree: tree, attempt: same && s ? s.attempts + 1 : 1 } };
}

// --- the real build -------------------------------------------------------------------------------------------------

export type ChildRunner = (cmd: string, args: string[], o: { cwd: string; timeoutMs: number; label: string; signal?: AbortSignal }) => Promise<void>;

/** Runs a child with an argument array, awaited without blocking the event loop; output is captured and kept to its tail. */
export const runChild: ChildRunner = (cmd, args, o) =>
  new Promise<void>((resolve, reject) => {
    let tail = "";
    const keep = (b: Buffer) => { tail = (tail + b.toString()).slice(-4000); };
    const child = spawn(cmd, args, { cwd: o.cwd, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let timedOut = false;
    let done = false;
    const kill = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs);
    const onAbort = () => kill();
    o.signal?.addEventListener("abort", onAbort, { once: true });
    if (o.signal?.aborted) kill();
    child.stdout!.on("data", keep);
    child.stderr!.on("data", keep);
    const end = (err: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener("abort", onAbort);
      if (err) reject(err); else resolve();
    };
    child.on("error", (e) => end(new Error(`${o.label}: ${e.message}`)));
    child.on("close", (code, sig) => {
      if (timedOut) return end(new Error(`${o.label} timed out after ${Math.round(o.timeoutMs / 60_000)} minutes`));
      if (o.signal?.aborted) return end(new Error(`${o.label} stopped`));
      if (code === 0) return end(null);
      end(new Error(`${o.label} failed (${sig ?? `exit ${code}`}): ${tail.trim()}`));
    });
  });

/** The install, then the two scripts, each in the worktree; returns the app directory and the Lambda zip. */
export function makeBuild(run: ChildRunner = runChild, timeouts: { install: number; build: number } = { install: INSTALL_TIMEOUT_MS, build: BUILD_TIMEOUT_MS }) {
  return async (worktree: string, signal?: AbortSignal): Promise<{ appDir: string; lambdaZip: string }> => {
    await run("pnpm", ["install", "--frozen-lockfile"], { cwd: worktree, timeoutMs: timeouts.install, label: "pnpm install", signal });
    await run("pnpm", ["-F", "@panelator/console", "build"], { cwd: worktree, timeoutMs: timeouts.build, label: "pnpm build", signal });
    await run("pnpm", ["-F", "@panelator/console", "build:api"], { cwd: worktree, timeoutMs: timeouts.build, label: "pnpm build:api", signal });
    return { appDir: join(worktree, "console", "dist"), lambdaZip: join(worktree, "console", "dist-api", "lambda.zip") };
  };
}

// --- the runner -----------------------------------------------------------------------------------------------------

const exec = promisify(execFile);
const git = async (cwd: string, args: string[]) => (await exec("git", args, { cwd, encoding: "utf8" })).stdout.trim();

export interface AutoDeployDeps {
  repoDir: string;
  paths: StatePaths;
  ctx: AwsContext;
  /** Both blocks are present; the bin builds the step only then. */
  configured?: boolean;
  maintainer: string;
  clientId: string;
  credentialsPath: string;
  parameters: { read(name: string): Promise<{ value: unknown }> };
  deployConsole: typeof deployConsole;
  build: (worktree: string, signal?: AbortSignal) => Promise<{ appDir: string; lambdaZip: string }>;
  check: () => Promise<{ ok: boolean; lines: string[] }>;
  now: () => Date;
  wait: (ms: number) => Promise<void>;
  log: (rec: Record<string, unknown>) => void;
  appendFindings: typeof appendFindings;
  freeSpace?: (path: string) => Promise<FreeSpace>;
}
export interface LiveFacts { stopping: () => boolean; restartPhase: RestartPhase }

const tail = (s: string) => (s.length > REASON_MAX ? s.slice(-REASON_MAX) : s);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class ConsoleAutoDeploy {
  readonly #d: AutoDeployDeps;
  #flight: Promise<void> | null = null;
  #recovered = false;
  #lastWait: string | null = null;
  readonly #abort = new AbortController();

  constructor(deps: AutoDeployDeps) {
    this.#d = deps;
  }

  /** The attempt in flight, or null. */
  get inFlight(): Promise<void> | null {
    return this.#flight;
  }

  /** The service is stopping: nothing more is written, and the build's children are killed. */
  stop(): void {
    this.#abort.abort();
  }

  get #stopped(): boolean {
    return this.#abort.signal.aborted;
  }

  get #worktree(): string {
    return join(this.#d.paths.worktrees, WORKTREE_NAME);
  }

  async #clear(): Promise<void> {
    const wt = this.#worktree;
    await removeWorktree(this.#d.repoDir, wt).catch(() => {});
    await rm(wt, { recursive: true, force: true });
    await pruneWorktrees(this.#d.repoDir).catch(() => {});
  }

  async #finding(s: AutoDeployState): Promise<void> {
    const d = this.#d;
    const short = s.commit.slice(0, 8);
    const follow =
      s.outcome === "failed"
        ? `The service tries the same console tree again 30 minutes after the attempt started, at most ${AUTO_DEPLOY_MAX_ATTEMPTS} attempts in all; every attempt is in the service log as kind: console-deploy, and no further finding is appended for this tree.`
        : "This tree is not taken up again; the next change to main's console/ is.";
    const evidence = `${s.reason ?? "no reason recorded"} ${follow}`;
    await d.appendFindings(d.paths, { issue: 0, stage: "scheduler", run_id: "console-deploy", timestamp: d.now().toISOString() } as never, [
      { what: `the automatic console deploy ended ${s.outcome} at ${short}`, where: `console deploy of ${s.commit}`, evidence, noticed_how: "automatic console deploy" },
    ]);
  }

  /** Spec 510 AC-2: a failed, rolled-back or check-failed attempt is reported on its first attempt only. */
  async #reportFirst(s: AutoDeployState): Promise<void> {
    if (s.attempts === 1 && (s.outcome === "failed" || s.outcome === "rolled-back" || s.outcome === "check-failed")) await this.#finding(s);
  }

  /** AC-5: the first tick of a process removes a leftover worktree and reads a `running` state as `failed`. */
  async recover(): Promise<void> {
    const d = this.#d;
    await this.#clear().catch(() => {});
    const s = await readAutoDeployState(d.paths.consoleAutoDeploy);
    if (s?.outcome !== "running") return;
    const failed: AutoDeployState = { ...s, outcome: "failed", reason: "interrupted" };
    await writeAutoDeployState(d.paths.consoleAutoDeploy, failed);
    await this.#reportFirst(failed);
  }

  async #facts(live: LiveFacts): Promise<DecisionFacts> {
    const d = this.#d;
    let main: DecisionFacts["main"] = { commit: null, tree: null };
    try {
      const [commit, tree] = (await git(d.repoDir, ["rev-parse", "origin/main", "origin/main:console"])).split("\n");
      if (commit && tree) main = { commit, tree };
    } catch { /* git could not say */ }
    const ledger = await readLedger(d.paths);
    return {
      configured: d.configured ?? true,
      main,
      recordTree: (await readDeployRecord(d.paths.consoleDeploy))?.console_tree ?? null,
      state: await readAutoDeployState(d.paths.consoleAutoDeploy),
      inFlight: this.#flight !== null,
      parameterOn: (await d.parameters.read("console.auto_deploy")).value !== false,
      awsOn: d.ctx.state.on,
      parts: CONSOLE_PARTS.map((p) => {
        const r = ledger.reservations.find((x) => x.what === p.what && x.released_at === null);
        return { open: !!r, down: r?.scale?.state === "down" };
      }),
      earlier: ledger.reservations.some((x) => x.what === EARLIER_CONSOLE_WHAT && x.released_at === null),
      stopping: live.stopping(),
      restartPhase: live.restartPhase,
      now: d.now(),
    };
  }

  /** AC-1: called once on each tick whose fetch succeeded. A deploy it starts is not awaited. */
  async tick(live: LiveFacts): Promise<void> {
    const d = this.#d;
    if (!this.#recovered) {
      this.#recovered = true;
      await this.recover();
    }
    const facts = await this.#facts(live);
    const decision = autoDeployDecision(facts);
    if ("deploy" in decision) {
      const p = this.runAttempt(decision.deploy).then(() => {}, (e) => d.log({ kind: "error", error: `console deploy: ${errMsg(e)}` })).finally(() => { this.#flight = null; });
      this.#flight = p;
    } else if ("wait" in decision) {
      const commit = facts.main.commit;
      const key = `${decision.wait}\n${commit}`;
      if (key !== this.#lastWait) {
        this.#lastWait = key;
        d.log({ kind: "console-deploy", status: "waiting", reason: decision.wait, commit });
      }
    }
  }

  async #deployAt(commit: string, lines: string[]): Promise<void> {
    const d = this.#d;
    await this.#clear();
    await mkdir(d.paths.worktrees, { recursive: true });
    await checkHostSpace(d.paths, d.paths.worktrees, { freeSpace: d.freeSpace, log: d.log });
    const wt = this.#worktree;
    try {
      await git(d.repoDir, ["worktree", "add", "--detach", wt, commit]);
      await d.deployConsole({
        ctx: d.ctx,
        maintainer: d.maintainer,
        clientId: d.clientId,
        credentialsPath: d.credentialsPath,
        templatePath: join(wt, "console", "infra", "stack.yaml"),
        print: (l) => { lines.push(l); },
        build: () => d.build(wt, this.#abort.signal),
        source: () => consoleSource(wt),
      });
    } finally {
      await this.#clear().catch(() => {});
    }
  }

  /** AC-2 and AC-3: one attempt, start to end. Resolves with the final state, or null when the service was stopped. */
  async runAttempt(a: { commit: string; console_tree: string; attempt: number }): Promise<AutoDeployState | null> {
    const d = this.#d;
    const path = d.paths.consoleAutoDeploy;
    let state: AutoDeployState = { console_tree: a.console_tree, commit: a.commit, attempts: a.attempt, last_attempt_at: d.now().toISOString(), outcome: "running", reason: null };
    await writeAutoDeployState(path, state);
    const earlier = await readDeployRecord(d.paths.consoleDeploy);
    d.log({ kind: "console-deploy", status: "started", commit: a.commit, console_tree: a.console_tree, attempt: a.attempt });

    const lines: string[] = [];
    let outcome: AutoDeployOutcome;
    let reason: string | null = null;
    try {
      await this.#deployAt(a.commit, lines);
    } catch (e) {
      if (this.#stopped) return null;
      state = { ...state, outcome: "failed", reason: tail([errMsg(e), ...lines].join("\n")) };
      return this.#end(state);
    }
    if (this.#stopped) return null;

    // AC-3: the check, once more after a wait.
    let second: { ok: boolean; lines: string[] } | { threw: string };
    const run = async () => {
      try { return await d.check(); } catch (e) { return { threw: errMsg(e) }; }
    };
    let r = await run();
    if (!("threw" in r) && r.ok) {
      outcome = "deployed";
      return this.#end({ ...state, outcome });
    }
    await d.wait(CHECK_RETRY_WAIT_MS);
    if (this.#stopped) return null;
    second = await run();
    if (this.#stopped) return null;
    if (!("threw" in second) && second.ok) return this.#end({ ...state, outcome: "deployed" });
    reason = "threw" in second ? second.threw : second.lines.filter((l) => l.startsWith("failed")).join("\n");
    if (earlier && earlier.console_tree !== a.console_tree) {
      d.log({ kind: "console-deploy", status: "rolling-back", commit: earlier.commit });
      const back: string[] = [];
      try {
        await this.#deployAt(earlier.commit, back);
        outcome = "rolled-back";
      } catch (e) {
        if (this.#stopped) return null;
        outcome = "check-failed";
        reason = `${reason}\nrollback failed: ${errMsg(e)}`;
      }
    } else {
      outcome = "check-failed";
    }
    if (this.#stopped) return null;
    return this.#end({ ...state, outcome, reason: tail(reason) });
  }

  async #end(s: AutoDeployState): Promise<AutoDeployState | null> {
    const d = this.#d;
    if (this.#stopped) return null;
    await writeAutoDeployState(d.paths.consoleAutoDeploy, s);
    await this.#reportFirst(s);
    d.log({ kind: "console-deploy", status: s.outcome, commit: s.commit, console_tree: s.console_tree, attempt: s.attempts, ...(s.outcome !== "deployed" ? { reason: s.reason } : {}) });
    return s;
  }
}
