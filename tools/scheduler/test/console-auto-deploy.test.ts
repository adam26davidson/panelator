import { describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONSOLE_PARTS } from "../src/console/deploy.ts";
import { AUTO_DEPLOY_RETRY_MS, autoDeployDecision, ConsoleAutoDeploy, makeBuild, readAutoDeployState, writeAutoDeployState, type AutoDeployDeps, type AutoDeployState, type ChildRunner, type DecisionFacts } from "../src/console/auto-deploy.ts";
import { newAwsState } from "../src/aws/context.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";

const API_KEY = "API-KEY-VALUE";
const T = "a".repeat(40);
const OLD = "b".repeat(40);
const NOW = new Date("2026-12-22T10:00:00Z");
const base = (over: Partial<DecisionFacts> = {}): DecisionFacts => ({
  configured: true, main: { commit: "c".repeat(40), tree: T }, recordTree: OLD, state: null, inFlight: false, parameterOn: true, awsOn: true,
  parts: CONSOLE_PARTS.map(() => ({ open: true, down: false })), earlier: false, stopping: false, restartPhase: "clean", now: NOW, ...over,
});
const st = (over: Partial<AutoDeployState> = {}): AutoDeployState => ({ console_tree: T, commit: "c".repeat(40), attempts: 1, last_attempt_at: new Date(NOW.getTime() - 3600_000).toISOString(), outcome: "failed", reason: "x", ...over });

describe("autoDeployDecision (AC-1)", () => {
  it("deploys by default as attempt 1", () => expect(autoDeployDecision(base())).toEqual({ deploy: { commit: "c".repeat(40), console_tree: T, attempt: 1 } }));
  it("1: not configured", () => expect(autoDeployDecision(base({ configured: false }))).toEqual({ nothing: true }));
  it("2: tree unknown", () => expect(autoDeployDecision(base({ main: { commit: "c", tree: null } }))).toEqual({ nothing: true }));
  it("3: record current", () => expect(autoDeployDecision(base({ recordTree: T }))).toEqual({ nothing: true }));
  it("3 note: a missing record deploys", () => expect(autoDeployDecision(base({ recordTree: null }))).toHaveProperty("deploy"));
  it.each(["deployed", "rolled-back", "check-failed"] as const)("4: state %s for this tree", (outcome) => expect(autoDeployDecision(base({ state: st({ outcome }) }))).toEqual({ nothing: true }));
  it("4: three attempts, failed or running", () => {
    expect(autoDeployDecision(base({ state: st({ attempts: 3 }) }))).toEqual({ nothing: true });
    expect(autoDeployDecision(base({ state: st({ attempts: 3, outcome: "running" }) }))).toEqual({ nothing: true });
  });
  it("4 note: running with 2 attempts and an old time deploys as attempt 3", () => expect(autoDeployDecision(base({ state: st({ attempts: 2, outcome: "running" }) }))).toEqual({ deploy: { commit: "c".repeat(40), console_tree: T, attempt: 3 } }));
  it("5: in flight", () => expect(autoDeployDecision(base({ inFlight: true, parameterOn: false }))).toEqual({ nothing: true }));
  it("6: parameter off", () => expect(autoDeployDecision(base({ parameterOn: false, awsOn: false }))).toEqual({ wait: "parameter off" }));
  it.each([false, null])("7: aws %s", (awsOn) => expect(autoDeployDecision(base({ awsOn }))).toEqual({ wait: "aws off" }));
  it("8: no part open with the earlier reservation open deploys; otherwise not deployed (spec 509 AC-7)", () => {
    const none = CONSOLE_PARTS.map(() => ({ open: false, down: false }));
    expect(autoDeployDecision(base({ parts: none, earlier: true }))).toMatchObject({ deploy: expect.anything() });
    expect(autoDeployDecision(base({ parts: none, earlier: false }))).toEqual({ wait: "not deployed" });
    expect(autoDeployDecision(base({ parts: [{ open: true, down: false }, { open: false, down: false }, { open: false, down: false }], earlier: true }))).toEqual({ wait: "not deployed" });
  });
  it("8: not deployed, then scaled down", () => {
    expect(autoDeployDecision(base({ parts: [{ open: true, down: true }, { open: false, down: false }, { open: true, down: false }] }))).toEqual({ wait: "not deployed" });
    expect(autoDeployDecision(base({ parts: [{ open: true, down: true }, { open: true, down: false }, { open: true, down: false }], stopping: true }))).toEqual({ wait: "scaled down" });
  });
  it("9: restart pending or stopping", () => {
    expect(autoDeployDecision(base({ restartPhase: "batching" }))).toEqual({ wait: "restart pending" });
    expect(autoDeployDecision(base({ stopping: true }))).toEqual({ wait: "restart pending" });
  });
  it("10: retry later inside 30 minutes", () => {
    const recent = new Date(NOW.getTime() - AUTO_DEPLOY_RETRY_MS + 1000).toISOString();
    expect(autoDeployDecision(base({ state: st({ last_attempt_at: recent }) }))).toEqual({ wait: "retry later" });
    expect(autoDeployDecision(base({ state: st({ last_attempt_at: recent, outcome: "running" }) }))).toEqual({ wait: "retry later" });
  });
  it("11: another tree starts at attempt 1", () => expect(autoDeployDecision(base({ state: st({ console_tree: "d".repeat(40), attempts: 3 }) }))).toHaveProperty("deploy.attempt", 1));
});

it("the state round-trips with exactly six keys; an unreadable file is no state", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ad-"));
  const p = join(dir, "sub", "auto-deploy.json");
  expect(await readAutoDeployState(p)).toBeNull();
  await writeAutoDeployState(p, { ...st(), extra: 1 } as never);
  expect(Object.keys(JSON.parse(await readFile(p, "utf8"))).sort()).toEqual(["attempts", "commit", "console_tree", "last_attempt_at", "outcome", "reason"]);
  expect(await readAutoDeployState(p)).toEqual(st());
  await writeFile(p, "{nope");
  expect(await readAutoDeployState(p)).toBeNull();
  await writeFile(p, JSON.stringify({ ...st(), outcome: "weird" }));
  expect(await readAutoDeployState(p)).toBeNull();
});

describe("makeBuild", () => {
  it("installs, then runs the two scripts, as argument arrays in the worktree", async () => {
    const calls: [string, string[], string][] = [];
    const run: ChildRunner = async (c, a, o) => { calls.push([c, a, o.cwd]); };
    const r = await makeBuild(run)("/wt");
    expect(calls).toEqual([["pnpm", ["install", "--frozen-lockfile"], "/wt"], ["pnpm", ["-F", "@panelator/console", "build"], "/wt"], ["pnpm", ["-F", "@panelator/console", "build:api"], "/wt"]]);
    expect(r).toEqual({ appDir: "/wt/console/dist", lambdaZip: "/wt/console/dist-api/lambda.zip" });
  });
  it("a failed install runs no script", async () => {
    const calls: string[][] = [];
    await expect(makeBuild(async (_c, a) => { calls.push(a); throw new Error("install failed"); })("/wt")).rejects.toThrow("install failed");
    expect(calls).toHaveLength(1);
  });
  it("the real runner kills a child past its timeout and says so", async () => {
    const { runChild } = await import("../src/console/auto-deploy.ts");
    await expect(runChild("sleep", ["30"], { cwd: tmpdir(), timeoutMs: 100, label: "sleeper" })).rejects.toThrow(/sleeper timed out/);
    await expect(runChild("sh", ["-c", "echo boom >&2; exit 3"], { cwd: tmpdir(), timeoutMs: 5000, label: "sh" })).rejects.toThrow(/boom/);
  });
});

async function setup(opts: { deploy?: (o: any, n: number) => Promise<unknown>; checks?: boolean[]; record?: "none" | "old"; build?: AutoDeployDeps["build"]; parameter?: boolean } = {}) {
  const pair = repoPair({ "console/a.txt": "1\n", "console/infra/stack.yaml": "x\n" });
  const first = git(pair.repo, "rev-parse", "HEAD").trim();
  await writeFile(join(pair.repo, "console", "a.txt"), "2\n");
  git(pair.repo, "commit", "-qam", "second");
  git(pair.repo, "push", "-q", "origin", "main");
  const second = git(pair.repo, "rev-parse", "HEAD").trim();
  const tree = git(pair.repo, "rev-parse", "HEAD:console").trim();
  const firstTree = git(pair.repo, "rev-parse", `${first}:console`).trim();
  const root = await mkdtemp(join(tmpdir(), "ad-state-"));
  const paths = { ...statePaths(root), worktrees: pair.worktrees };
  await ensureStateDirs(paths);
  if (opts.record === "old") await writeFile(paths.consoleDeploy, JSON.stringify({ commit: first, console_tree: firstTree, deployed_at: "2026-12-01T00:00:00Z" }));
  const credentialsPath = join(root, "credentials", "console.json");
  await mkdir(join(root, "credentials"), { recursive: true });
  await writeFile(credentialsPath, JSON.stringify({ api_key: API_KEY }));
  const logs: Record<string, unknown>[] = [];
  const findings: any[] = [];
  const keysSeen: string[] = [];
  const calls: { head: string; template: string; source: any; stateAtCall: any; exists: boolean; worktree: string; build: any }[] = [];
  const waits: number[] = [];
  const checks = [...(opts.checks ?? [true])];
  const ctx = { state: { ...newAwsState(), on: true }, paths } as never;
  const deps: AutoDeployDeps = {
    repoDir: pair.repo, paths, ctx, maintainer: "me", clientId: "", credentialsPath,
    parameters: { read: async () => ({ value: opts.parameter ?? true }) },
    deployConsole: (async (o: any) => {
      const wt = o.templatePath.replace(/\/console\/infra\/stack\.yaml$/, "");
      keysSeen.push(JSON.parse(await readFile(o.credentialsPath, "utf8")).api_key);
      const source = await o.source();
      const build = o.build ? await o.build() : null;
      calls.push({ head: git(wt, "rev-parse", "HEAD").trim(), template: o.templatePath, source, stateAtCall: JSON.parse(await readFile(paths.consoleAutoDeploy, "utf8")), exists: existsSync(wt), worktree: wt, build });
      o.print("line one");
      o.print("secret-key-123");
      if (opts.deploy) await opts.deploy(o, calls.length);
      return { url: "u" };
    }) as never,
    build: opts.build ?? (async (wt) => ({ appDir: join(wt, "console/dist"), lambdaZip: join(wt, "console/dist-api/lambda.zip") })),
    check: async () => { keysSeen.push(JSON.parse(await readFile(credentialsPath, "utf8")).api_key); const ok = checks.length > 1 ? checks.shift()! : checks[0]!; return { ok, lines: ok ? ["ok  x: 1"] : ["failed  x: 500", "ok  y: 1"] }; },
    now: () => NOW, wait: async (ms) => { waits.push(ms); }, log: (r) => logs.push(r),
    appendFindings: (async (_p: unknown, env: unknown, f: unknown[]) => { findings.push({ env, ...(f[0] as object) }); return { queued: 1, rejected: [] }; }) as never,
    freeSpace: async () => ({ bytes: 1e12, inodes: 1e9 }),
  };
  const sut = new ConsoleAutoDeploy(deps);
  return { sut, deps, paths, pair, first, second, tree, firstTree, logs, findings, calls, waits, keysSeen };
}
const live = { stopping: () => false, restartPhase: "clean" as const };

describe("a deploy (AC-2)", () => {
  it("writes running first, builds from a worktree at the commit, removes it after", async () => {
    const s = await setup({ record: "old" });
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(r?.outcome).toBe("deployed");
    const c = s.calls[0]!;
    expect(c.stateAtCall).toMatchObject({ outcome: "running", attempts: 1, commit: s.second, console_tree: s.tree, reason: null });
    expect(c.head).toBe(s.second);
    expect(c.worktree).toBe(join(s.paths.worktrees, "console-deploy"));
    expect(c.template.startsWith(c.worktree)).toBe(true);
    expect(c.source).toEqual({ commit: s.second, console_tree: s.tree });
    expect(c.build.appDir.startsWith(c.worktree)).toBe(true);
    expect(existsSync(c.worktree)).toBe(false);
    expect((await readAutoDeployState(s.paths.consoleAutoDeploy))?.outcome).toBe("deployed");
  });
  it("a throw gives failed with the message and the printed lines, and no worktree stays", async () => {
    const s = await setup({ deploy: async () => { throw new Error("stack boom"); } });
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(r?.outcome).toBe("failed");
    expect(r?.reason).toBe("stack boom\nline one\nsecret-key-123");
    expect(existsSync(s.calls[0]!.worktree)).toBe(false);
    expect(s.findings).toHaveLength(1);
    expect(s.findings[0].evidence).toMatch(/^stack boom\nline one\nsecret-key-123 .*30 minutes.*at most 3 attempts.*kind: console-deploy.*no further finding/);
    const again = await setup({ deploy: async () => { throw new Error("stack boom"); } });
    for (const n of [2, 3]) await again.sut.runAttempt({ commit: again.second, console_tree: again.tree, attempt: n });
    expect(again.findings).toHaveLength(0);
  });
  it("a leftover console-deploy directory does not stop the attempt", async () => {
    const s = await setup();
    const wt = join(s.paths.worktrees, "console-deploy");
    await mkdir(wt, { recursive: true });
    await writeFile(join(wt, "junk"), "x");
    expect((await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 }))?.outcome).toBe("deployed");
  });
  it("a failed build ends the attempt as failed", async () => {
    const s = await setup({ build: async () => { throw new Error("pnpm install timed out after 10 minutes"); }, deploy: undefined });
    s.deps.deployConsole = (async (o: any) => { await o.build(); }) as never;
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(r?.reason).toContain("timed out after 10 minutes");
  });
});

describe("the check and the rollback (AC-3, AC-7)", () => {
  it("a check that passes the second time is deployed, with no rollback", async () => {
    const s = await setup({ record: "old", checks: [false, true] });
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(r?.outcome).toBe("deployed");
    expect(s.calls).toHaveLength(1);
    expect(s.waits).toEqual([60_000]);
    expect(s.logs.map((l) => l.status)).toEqual(["started", "deployed"]);
    expect(s.logs[1]).not.toHaveProperty("reason");
  });
  it("two failures with an earlier record deploy it from a worktree at P and give rolled-back", async () => {
    const s = await setup({ record: "old", checks: [false] });
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 2 });
    expect(r).toMatchObject({ outcome: "rolled-back", commit: s.second, console_tree: s.tree, attempts: 2, reason: "failed  x: 500" });
    expect(s.findings).toHaveLength(0);
    s.findings.length = 0;
    const one = await setup({ record: "old", checks: [false] });
    await one.sut.runAttempt({ commit: one.second, console_tree: one.tree, attempt: 1 });
    expect(one.findings[0].evidence).toMatch(/not taken up again.*next change to main's console\//);
    s.findings.push(...one.findings);
    expect(s.calls.map((c) => c.head)).toEqual([s.second, s.first]);
    expect(s.logs.map((l) => l.status)).toEqual(["started", "rolling-back", "rolled-back"]);
    expect(s.logs[1]).toMatchObject({ commit: s.first });
    expect(s.findings).toHaveLength(1);
    expect(s.findings[0]).toMatchObject({ env: { issue: 0, stage: "scheduler", run_id: "console-deploy" }, where: `console deploy of ${one.second}`, noticed_how: "automatic console deploy" });
  });
  it("two failures without a record give check-failed; a rollback that throws also does", async () => {
    const a = await setup({ checks: [false] });
    expect((await a.sut.runAttempt({ commit: a.second, console_tree: a.tree, attempt: 1 }))?.outcome).toBe("check-failed");
    expect(a.calls).toHaveLength(1);
    expect(a.findings).toHaveLength(1);
    const b = await setup({ record: "old", checks: [false], deploy: async (_o, n) => { if (n === 2) throw new Error("no way back"); } });
    const r = await b.sut.runAttempt({ commit: b.second, console_tree: b.tree, attempt: 1 });
    expect(r?.outcome).toBe("check-failed");
    expect(r?.reason).toContain("rollback failed: no way back");
  });
  it("a check that throws counts as a failure", async () => {
    const s = await setup();
    s.deps.check = async () => { throw new Error("net down"); };
    const r = await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(r).toMatchObject({ outcome: "check-failed", reason: "net down" });
  });
  it("a secret passed as the API key is in no state, log line or finding", async () => {
    const rolled = await setup({ record: "old", checks: [false] });
    await rolled.sut.runAttempt({ commit: rolled.second, console_tree: rolled.tree, attempt: 1 });
    const failed = await setup({ deploy: async () => { throw new Error("stack boom"); } });
    await failed.sut.runAttempt({ commit: failed.second, console_tree: failed.tree, attempt: 1 });
    for (const [s, outcome] of [[rolled, "rolled-back"], [failed, "failed"]] as const) {
      // the fakes did read the key from the file, as the real ones do
      expect(s.keysSeen.length).toBeGreaterThan(0);
      expect(s.keysSeen.every((k) => k === API_KEY)).toBe(true);
      const state = await readFile(s.paths.consoleAutoDeploy, "utf8");
      expect(JSON.parse(state).outcome).toBe(outcome);
      expect(s.findings).toHaveLength(1);
      expect(state + JSON.stringify([s.logs, s.findings])).not.toContain(API_KEY);
    }
  });
});

describe("findings (AC-4) and ticks (AC-1, AC-5, AC-7)", () => {
  it("one after the first failure, none after the second and third, none more on the same tree", async () => {
    const s = await setup({ deploy: async () => { throw new Error("x"); } });
    await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 });
    expect(s.findings).toHaveLength(1);
    for (const n of [2, 3]) { await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: n }); expect(s.findings).toHaveLength(1); }
    await s.sut.tick(live);
    expect(s.sut.inFlight).toBeNull();
    expect(s.findings).toHaveLength(1);
  });
  it("a tick starts one deploy without awaiting it; a second tick starts none", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    const s = await setup({ deploy: () => held });
    // the parts are open in the ledger
    const { writeLedger } = await import("../src/aws/book.ts");
    await writeLedger(s.paths, { reservations: CONSOLE_PARTS.map((p, i) => ({ id: `r${i}`, what: p.what, expected_monthly_usd: 1, why: "the console is deployed", by: "t", at: "2026-12-01T00:00:00Z", released_at: null })) } as never);
    await s.sut.tick(live);
    const p = s.sut.inFlight;
    expect(p).not.toBeNull();
    await new Promise((r) => setTimeout(r, 200));
    await s.sut.tick(live);
    expect(s.logs.filter((l) => l.status === "started")).toHaveLength(1);
    release();
    await p;
    expect(s.sut.inFlight).toBeNull();
    expect((await readAutoDeployState(s.paths.consoleAutoDeploy))?.outcome).toBe("deployed");
  });
  it("a tick over a ledger holding only the earlier reservation starts a deploy (spec 509 AC-7)", async () => {
    const s = await setup({
      deploy: async (o: any) => {
        const src = await o.source();
        await writeFile(s.paths.consoleDeploy, JSON.stringify({ ...src, deployed_at: NOW.toISOString() }));
      },
    });
    const { writeLedger } = await import("../src/aws/book.ts");
    const { EARLIER_CONSOLE_WHAT } = await import("../src/console/deploy.ts");
    await writeLedger(s.paths, { reservations: [{ id: "EARLY", what: EARLIER_CONSOLE_WHAT, expected_monthly_usd: 2, why: "the console is deployed", by: "t", at: "2026-12-01T00:00:00Z", released_at: null }] } as never);
    await s.sut.tick(live);
    await s.sut.inFlight;
    expect(s.logs.filter((l) => l.status === "started")).toHaveLength(1);
    expect(s.logs.filter((l) => l.status === "waiting")).toEqual([]);
    expect(s.calls).toHaveLength(1);
    expect(JSON.parse(await readFile(s.paths.consoleDeploy, "utf8"))).toEqual({ commit: s.second, console_tree: s.tree, deployed_at: NOW.toISOString() });
  });
  it("one waiting line over three ticks with the same reason", async () => {
    const s = await setup();
    for (let i = 0; i < 3; i++) await s.sut.tick(live); // no ledger: not deployed
    const waiting = s.logs.filter((l) => l.status === "waiting");
    expect(waiting).toEqual([{ kind: "console-deploy", status: "waiting", reason: "not deployed", commit: s.second }]);
  });
  it("a state found running on the first tick becomes failed/interrupted; a finding only at attempt 1; the worktree goes", async () => {
    for (const [attempts, n] of [[1, 1], [2, 0], [3, 0]] as const) {
      const s = await setup();
      await writeAutoDeployState(s.paths.consoleAutoDeploy, st({ attempts, outcome: "running", console_tree: "e".repeat(40) }));
      const wt = join(s.paths.worktrees, "console-deploy");
      await mkdir(wt, { recursive: true });
      await s.sut.tick(live);
      expect(await readAutoDeployState(s.paths.consoleAutoDeploy)).toMatchObject({ outcome: "failed", reason: "interrupted", attempts });
      expect(s.findings).toHaveLength(n);
      if (n) expect(s.findings[0].evidence).toMatch(/^interrupted .*30 minutes/);
      expect(existsSync(wt)).toBe(false);
    }
  });
  it("after stop(), nothing more is written", async () => {
    let s!: Awaited<ReturnType<typeof setup>>;
    s = await setup({ deploy: async () => { s.sut.stop(); } });
    expect(await s.sut.runAttempt({ commit: s.second, console_tree: s.tree, attempt: 1 })).toBeNull();
    expect((await readAutoDeployState(s.paths.consoleAutoDeploy))?.outcome).toBe("running");
    expect(s.logs.map((l) => l.status)).toEqual(["started"]);
  });
});
