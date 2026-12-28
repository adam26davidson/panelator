import { fakeRigReader } from "./rig.ts";
import { unavailableOpenAIReader } from '../../src/quota/openai-reader.ts';
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Octokit } from "octokit";
import { expect } from "vitest";
import type { Adapter, StageRun } from "../../src/adapters/types.ts";
import { initialChainState } from "../../src/chain/machine.ts";
import type { ChainState } from "../../src/chain/types.ts";
import { step, type DriverDeps } from "../../src/chain/driver.ts";
import { agentsDir, defaultConfigPath, loadConfig } from "../../src/config.ts";
import { openIndex } from "../../src/events/index.ts";
import { GitHubClient } from "../../src/github/client.ts";
import { ensureWorktree } from "../../src/runner/worktree.ts";
import { loadStageDefinitions } from "../../src/stages/definition.ts";
import { writeClaim, type Claim } from "../../src/state/claims.ts";
import { ensureStateDirs, statePaths } from "../../src/state/paths.ts";
import type { Notification } from "../../src/notify/types.ts";
import type { Question } from "../../src/types.ts";
import { mockGitHub, type Route } from "./mock-github.ts";
import { git, repoPair, withTopDesign } from "./repo-pair.ts";

// The shared setup of the driver-*.test.ts files, split from one driver.test.ts so vitest runs them in parallel (issue #360).

export const script = join(import.meta.dirname, "..", "fixtures", "stage-script.ts");
export const events = join(import.meta.dirname, "..", "fixtures", "streams", "claude-success.jsonl");
export { addNote } from "./e2e-chain.ts";
export const spec = readFileSync(join(import.meta.dirname, "..", "fixtures", "specs", "good-backend.md"), "utf8");

/** A scripted result: a value, or a function of the run that may do the agent's git work first and returns the result. */
export type Scripted = unknown | ((run: StageRun) => unknown);

/** One fake adapter that answers per stage from a script of results; `heads` records the branch each run started on. */
export function scriptedAdapter(results: Record<string, Scripted[]>): Adapter & { ran: string[]; heads: string[] } {
  const ran: string[] = [];
  const heads: string[] = [];
  return {
    harness: "fake", ran, heads,
    buildCommand(run) {
      ran.push(`${run.stage}:${run.model}`);
      heads.push(git(run.worktree, "rev-parse", "--abbrev-ref", "HEAD").trim());
      const next = results[run.stage]?.shift();
      const r = typeof next === "function" ? (next as (run: StageRun) => unknown)(run) : next;
      const argv = [process.execPath, script, events, run.resultPath, r === undefined ? "1" : "0", "0"];
      if (r !== undefined) argv.push(JSON.stringify(r));
      return { argv, env: {} };
    },
    judge: (_e, exit, timedOut) => timedOut ? { outcome: "timeout", reason: "t", apiErrorStatus: null, finalText: null }
      : exit === 0 ? { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" } : { outcome: "failed", reason: `exit ${exit}`, apiErrorStatus: null, finalText: null },
    usage: () => ({ cost_usd: null, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
  };
}

export interface PrOver { headRef?: string; head?: string | (() => string); body?: string; merged?: boolean; mergeable?: boolean; state?: "open" | "closed"; author?: string; /** Spec 387: a draft PR; default not. */ draft?: boolean; node_id?: string; /** Spec 486 AC-8: the merge commit of a merged PR. */ merge_commit_sha?: string | null | (() => string | null); /** Spec 479: the title; a read of it fails with 404 when `titleFails`. */ title?: string; titleFails?: boolean }
/** The login of the App in agents/scheduler.yaml: the author of every PR a stage opens. */
export const BOT = "panelator-pipeline[bot]";
export interface RouteOver { openPrs?: { number: number; added: string[]; author?: string; headRef?: string; fork?: boolean }[]; checks?: unknown[]; mergeable?: boolean; merged?: boolean; issueLabels?: string[]; prHead?: string; headRef?: string; issueBody?: string; prs?: Record<number, PrOver>; replyComments?: Record<number, { author?: string; body: string; lastEditedAt?: string | null; editors?: (string | null)[]; fail?: boolean; missing?: boolean; deletedBy?: string; editCount?: number }>;
  /** Land the simulated merge only when GitHub receives the PUT, never before freshness is checked. */
  mergeHook?: () => void;
  /** Spec 341: issue 7 stays open after its implementation PR merges (by default GitHub closes it). */ issueLeftOpen?: boolean }

export function ghRoutes(sha: string, over: RouteOver = {}): Route[] {
  const labels = [...["validated", "in-progress", "class:product"], ...(over.issueLabels ?? [])].map((name) => ({ name }));
  const prs: Record<number, PrOver> = { 9: { headRef: over.headRef ?? "issue-7", head: over.prHead ?? sha, merged: over.merged, mergeable: over.mergeable }, ...(over.prs ?? {}) };
  const checks = over.checks ?? [{ id: 1, name: "test", status: "completed", conclusion: "success" }];
  let commentId = 5000;
  // Spec 341: a merged PR from issue-<n> closes the issue, whether it merged before this run (`merged`) or by the PUT below.
  const implements7 = (n: number) => (prs[n]?.headRef ?? "issue-7").startsWith("issue-");
  let implMerged = Object.entries(prs).some(([n, p]) => p.merged && implements7(Number(n)));
  let patchedClosed = false;
  const issueState = () => (patchedClosed || (implMerged && !over.issueLeftOpen) ? "closed" : "open");
  return [
    { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: () => ({ body: [] }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ body: { number: 7, title: "Thing", body: over.issueBody ?? "Spec: specs/010-thing/spec.md", labels, state: issueState(), updated_at: "2026-10-12T00:00:00Z" } }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/9$/, reply: () => ({ body: { number: 9, title: "PR", body: "", labels: [], updated_at: "2026-10-12T00:00:00Z" } }) },
    { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/(\d+)$/, reply: (m) => (over.replyComments?.[Number(m[1])]?.fail ? { status: 500, body: { message: "boom\nsecond" } } : over.replyComments?.[Number(m[1])]?.missing ? { status: 404, body: { message: "Not Found" } } : { body: { id: Number(m[1]), node_id: `C_${m[1]}`, user: { login: "adam26davidson" }, body: "", created_at: "2026-10-20T00:00:00Z" } }) },
    {
      method: "POST", path: /^\/graphql$/, reply: (_m, b) => {
        if (String((b as { query?: string }).query).includes("repository(owner:")) return { body: { data: { repository: { issues: { totalCount: 0 } } } } };
        const c = over.replyComments?.[Number(String((b as { variables?: { id?: string } }).variables?.id ?? "").slice(2))];
        const editors = c?.editors ?? [];
        return { body: { data: { node: { author: { login: c?.author ?? "adam26davidson" }, body: c?.body ?? "", lastEditedAt: c?.lastEditedAt ?? null, userContentEdits: { totalCount: c?.editCount ?? editors.length, nodes: editors.map((e, i) => ({ editor: e === null ? null : { login: e }, deletedBy: i === 0 && c?.deletedBy ? { login: c.deletedBy } : null })) } } } } };
      },
    },
    { method: "PATCH", path: /^\/repos\/o\/r\/issues\/7$/, reply: (_m, b) => { if ((b as { state?: string }).state === "closed") patchedClosed = true; return { body: {} }; } },
    { method: "POST", path: /^\/repos\/o\/r\/issues\/\d+\/labels$/, reply: () => ({ body: [] }) },
    { method: "DELETE", path: /^\/repos\/o\/r\/issues\/\d+\/labels\/[^/]+$/, reply: () => ({ body: {} }) },
    { method: "POST", path: /^\/repos\/o\/r\/issues\/\d+\/comments$/, reply: () => ({ status: 201, body: { id: ++commentId, created_at: "2026-10-20T10:00:00Z" } }) },
    {
      method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m) => {
        const pr = prs[Number(m[1])] ?? {};
        if (pr.titleFails) return { status: 404, body: { message: "Not Found" } };
        const head = typeof pr.head === "function" ? pr.head() : pr.head ?? sha;
        return { body: { number: Number(m[1]), title: pr.title, user: { login: pr.author ?? BOT }, base: { ref: "main" }, head: { ref: pr.headRef ?? "issue-7", sha: head }, html_url: "u", body: pr.body ?? "", mergeable: pr.mergeable ?? true, mergeable_state: "clean", merged: pr.merged ?? false, state: pr.state ?? (pr.merged ? "closed" : "open"), draft: pr.draft ?? false, node_id: pr.node_id ?? `PR_node_${m[1]}`, merged_at: pr.merged ? "2026-12-01T00:00:00Z" : null, merge_commit_sha: (typeof pr.merge_commit_sha === "function" ? pr.merge_commit_sha() : pr.merge_commit_sha) ?? (pr.merged ? null : "e".repeat(40)) } };
      },
    },
    { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: (over.openPrs ?? []).map((p) => ({ number: p.number, user: { login: p.author ?? "adam26davidson" }, head: { ref: p.headRef ?? `hand-${p.number}`, repo: { id: p.fork ? 2 : 1 } }, base: { repo: { id: 1 } } })) }) },
    { method: "GET", path: /^\/repos\/o\/r\/pulls\/(\d+)\/files$/, reply: (m) => ({ body: (over.openPrs?.find((p) => p.number === Number(m[1]))?.added ?? []).map((filename) => ({ filename, status: "added" })) }) },
    { method: "PATCH", path: /^\/repos\/o\/r\/pulls\/\d+$/, reply: () => ({ body: {} }) },
    { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/.+$/, reply: () => ({ status: 204, body: null }) },
    { method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => ({ body: { total_count: checks.length, check_runs: checks } }) },
    { method: "POST", path: /^\/repos\/o\/r\/check-runs\/\d+\/rerequest$/, reply: () => ({ status: 201, body: {} }) },
    { method: "PUT", path: /^\/repos\/o\/r\/pulls\/(\d+)\/merge$/, reply: (m) => { over.mergeHook?.(); if (implements7(Number(m[1]))) implMerged = true; return { body: { merged: true, message: "ok" } }; } },
  ];
}

/** `results` and `routes` take the worktree's real HEAD, which the PR binding (AC-10/AC-11) checks against; `prepare` runs before it is read. */
export async function setup(
  results: (sha: string) => Record<string, Scripted[]>,
  routes: (sha: string) => Route[] = (sha) => ghRoutes(sha),
  prepare: (pair: ReturnType<typeof repoPair>, worktree: string) => void = () => {},
  files: Record<string, string> = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"),
) {
  const pair = repoPair(files);
  const paths = statePaths(join(pair.root, "state"));
  await ensureStateDirs(paths);
  const wt = await ensureWorktree(pair.repo, pair.worktrees, 7);
  prepare(pair, wt.path);
  const sha = git(wt.path, "rev-parse", "HEAD").trim();
  const gh = mockGitHub(routes(sha));
  const notifications: Notification[] = [];
  const adapter = scriptedAdapter(results(sha));
  const cfg = { ...loadConfig(defaultConfigPath), repo: "o/r", required_checks: ["test"], state_dir: paths.root };
  const deps: DriverDeps = {
    openaiReader: unavailableOpenAIReader,
    cfg, paths, gh: new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, request: { fetch: gh.fetch } }), "o/r"),
    notifier: { notify: async (n) => { notifications.push(n); } },
    stages: loadStageDefinitions(join(agentsDir, "stages")), agentsDir, repoDir: pair.repo, binDir: join(pair.root, "bin"),
    rigEvidence: fakeRigReader(), adapterFor: () => adapter, systemdScope: false, now: () => new Date(), log: () => {}, fetchOrigin: async () => { git(pair.repo, "fetch", "-q", "origin"); },
    unitActive: async () => false, stopUnit: async () => {},
    freeSpace: async () => ({ bytes: 20 * 2 ** 30, inodes: 1e6 }),
  };
  const claim: Claim = { issue: 7, state: initialChainState(7), worktree: wt.path, started_at: new Date().toISOString(), last_activity_at: new Date().toISOString(), run_id: null };
  await writeClaim(paths, claim);
  return { deps, claim, gh, notifications, adapter, pair, paths, sha };
}

export const plan = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.txt"] }] };
export const impl = (sha: string) => ({ pr_number: 9, head_sha: sha, tasks_done: ["T1"] });
export const settled = { conversation: "settled", decision: "approve it", findings: [] };
export const outside = "conversation turn outside a conversation";

export const approve = { verdict: "approve", findings_on_pr: [], declined_to_judge: [] };

/** A stand-in for systemd-run, written to tmp: drops the scope flags and runs the command after `--`. */
export function fakeSystemdRun(dir: string): string {
  const p = join(dir, "fake-systemd-run.mjs");
  writeFileSync(p, [
    `#!${process.execPath}`,
    `import { spawn } from "node:child_process";`,
    `const argv = process.argv.slice(process.argv.indexOf("--") + 1);`,
    `spawn(argv[0], argv.slice(1), { stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));`,
  ].join("\n") + "\n");
  chmodSync(p, 0o755);
  return p;
}

/** One commit on the issue branch and a conflicting commit on main, both touching a.txt. */
export function conflicting(pair: ReturnType<typeof repoPair>, worktree: string): void {
  writeFileSync(join(worktree, "a.txt"), "worktree\n");
  git(worktree, "commit", "-q", "-am", "worktree change");
  writeFileSync(join(pair.repo, "a.txt"), "main\n");
  git(pair.repo, "commit", "-q", "-am", "main change");
  git(pair.repo, "push", "-q", "origin", "main");
}

export async function steps(deps: DriverDeps, claim: Claim, n: number): Promise<Claim> {
  let c = claim;
  for (let i = 0; i < n; i++) c = (await step(deps, c)).claim;
  return c;
}

export const Q: Question = { kind: "technical", question: "Which store?\nIt decides the schema.", options: [{ label: "a", cost: "cheap" }, { label: "b", cost: "dear" }], recommendation: "a" };

export function at(claim: Claim, patch: Partial<ChainState>, extra: Partial<Claim> = {}): Claim {
  return { ...claim, ...extra, state: { ...claim.state, ...patch } };
}
/** Every call that changes something on GitHub, in order. */
export const writes = (gh: { calls: { method: string; url: string }[] }) => gh.calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url}`);
/** The input.json of the newest run whose id starts with `prefix`. */
export function inputOf(paths: ReturnType<typeof statePaths>, prefix: string): StageInputJson {
  const dir = readdirSync(paths.runs).filter((d) => d.startsWith(prefix)).sort().at(-1)!;
  return JSON.parse(readFileSync(join(paths.runs, dir, "input.json"), "utf8"));
}
export type StageInputJson = Record<string, string | undefined>;
export function commitIn(wt: string, files: Record<string, string>, msg = "work"): string {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(join(wt, p, ".."), { recursive: true });
    writeFileSync(join(wt, p), c);
  }
  git(wt, "add", "-A");
  git(wt, "commit", "-q", "-m", msg);
  return git(wt, "rev-parse", "HEAD").trim();
}
export const head = (wt: string) => git(wt, "rev-parse", "HEAD").trim();
export const branchIn = (wt: string) => git(wt, "rev-parse", "--abbrev-ref", "HEAD").trim();
export const ledgerFile = (paths: ReturnType<typeof statePaths>) => join(paths.escalations, "7.json");
export const logEvents = (paths: ReturnType<typeof statePaths>) => readFileSync(paths.questionsLog, "utf8").trim().split("\n").map((l) => JSON.parse(l).event);
export const onSpec7 = (_pair: ReturnType<typeof repoPair>, wt: string) => {
  git(wt, "checkout", "-q", "-b", "spec-7");
  commitIn(wt, { "specs/010-thing/notes.md": "notes\n" }, "spec work");
  git(wt, "push", "-q", "-u", "origin", "spec-7");
};

/** The PR branch issue-7 on origin with one commit of its own, and main moved on since, so the driver's rebase moves HEAD. */
export function prBehindMain(pair: ReturnType<typeof repoPair>, wt: string): void {
  commitIn(wt, { "feature.txt": "feature\n" }, "feature");
  git(wt, "push", "-q", "-u", "origin", "issue-7");
  writeFileSync(join(pair.repo, "main.txt"), "main moved\n");
  git(pair.repo, "add", "main.txt");
  git(pair.repo, "commit", "-q", "-m", "main moved");
  git(pair.repo, "push", "-q", "origin", "main");
}
/** A scripted adapter whose failing runs are rate-limited (429), as when the Claude quota is spent. */
export function rateLimited(results: Record<string, Scripted[]>): ReturnType<typeof scriptedAdapter> {
  const a = scriptedAdapter(results);
  return { ...a, judge: (e, exit, timedOut) => exit === 0 ? a.judge(e, exit, timedOut) : { outcome: "failed", reason: "You've hit your session limit", apiErrorStatus: 429, finalText: null } };
}
export const dnsFailure = () => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("getaddrinfo EAI_AGAIN api.github.com"), { code: "EAI_AGAIN" }) });
export const patchFiles = (paths: ReturnType<typeof statePaths>) => readdirSync(paths.patches).filter((f) => /^7-.*\.patch$/.test(f));

/** `conflicting`, then the conflict resolved by merging origin/main into the branch (PR #77's shape). */
export function mergeMainResolved(worktree: string): void {
  git(worktree, "fetch", "-q", "origin");
  expect(() => git(worktree, "merge", "-q", "--no-edit", "origin/main")).toThrow();
  writeFileSync(join(worktree, "a.txt"), "resolved\n");
  git(worktree, "add", "a.txt");
  git(worktree, "commit", "-q", "--no-edit");
}

/** A scripted adapter whose failing runs are judged as `outcome` with `status` and `reason`. */
export function judgedAs(results: Record<string, Scripted[]>, status: number | null, reason: string, outcome: "failed" | "timeout" | "bounds" = "failed"): ReturnType<typeof scriptedAdapter> {
  const a = scriptedAdapter(results);
  return { ...a, judge: (e, exit, timedOut) => exit === 0 ? a.judge(e, exit, timedOut) : { outcome, reason, apiErrorStatus: status, finalText: null } };
}
export const UNREACHABLE = "API Error: Can't reach the API server — check your internet or DNS (EAI_AGAIN)";

/** Spec 171: one commit on `branch` and on `refs/pull/<n>/head` of the fake origin, as an attempt that opened PR `n` from `branch` leaves them. */
export function strayBranch(pair: ReturnType<typeof repoPair>, branch: string, n: number): void {
  const scratch = join(pair.root, `stray-clone-${n}`);
  git(pair.root, "clone", "-q", pair.origin, scratch);
  git(scratch, "checkout", "-q", "-b", branch);
  commitIn(scratch, { "stray.txt": "stray attempt\n" }, "stray attempt");
  git(scratch, "push", "-q", "origin", branch, `HEAD:refs/pull/${n}/head`);
}
/** `ghRoutes` with a branch deletion that deletes the branch on the fake origin. */
export const deletingRoutes = (pair: () => ReturnType<typeof repoPair>, sha: string, over: RouteOver): Route[] => [
  { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/(.+)$/, reply: (m) => { git(pair().origin, "update-ref", "-d", `refs/heads/${decodeURIComponent(m[1])}`); return { status: 204, body: null }; } },
  ...ghRoutes(sha, over),
];
export const strayComment = (branch: string, own: string) =>
  `Closed by the scheduler: this PR is from branch ${branch}, not branch ${own} that the stage result for issue #7 had to use, so the result failed (result: pr mismatch). Its commits are saved as a patch.`;

/** Spec 253 AC-4: injects a recorder of the standing `merge` events, and reads the store's `merge` events (payloads, newest last). */
export function watchMerges(deps: DriverDeps, paths: ReturnType<typeof statePaths>) {
  const emitted: Record<string, unknown>[] = [];
  deps.emitEvent = async (event: string, payload: unknown) => { if (event === "merge") emitted.push(payload as Record<string, unknown>); };
  return {
    emitted,
    stored: () => {
      const db = openIndex(paths, { readOnly: true });
      try { return (db.prepare("SELECT payload FROM events WHERE kind = 'merge' ORDER BY at, rowid").all() as { payload: string }[]).map((r) => JSON.parse(r.payload) as Record<string, unknown>); } finally { db.close(); }
    },
    jsonl: () => { try { return readFileSync(join(paths.root, "merges.jsonl"), "utf8").trim().split("\n").length; } catch { return 0; } },
  };
}
