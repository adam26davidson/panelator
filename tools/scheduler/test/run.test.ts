import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeAdapter } from "../src/adapters/fake.ts";
import { piAdapter } from "../src/adapters/pi.ts";
import { claudeAdapter, claudeTimeoutDiagnosis } from "../src/adapters/claude.ts";
import { validate } from "../src/schema/validate.ts";
import { spawnBounded } from "../src/runner/process.ts";
import { PriorityHold, freshRequest, lastJsonObject, runStage, type RunnerContext, type StageRequest } from "../src/runner/run.ts";
import type { HoldReason, PriorityAdmission } from "../src/service/pipeline-priority.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import type { StageDefinition } from "../src/types.ts";
import { loadStageDefinitions } from "../src/stages/definition.ts";
import { FRESH_WITH_ANSWER_NOTE } from "../src/stages/prompt.ts";
import { readBook } from "../src/quota/book.ts";
import { agentsDir } from "../src/config.ts";
import { step } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { ParameterStore } from "../src/parameters/store.ts";
import { loadParameterDefinitions } from "../src/parameters/definitions.ts";
import { readLedger } from "../src/state/ledger.ts";
import { at, events as driverEvents, plan as driverPlan, script as driverScript, setup as driverSetup } from "./helpers/driver-harness.ts";

const script = join(import.meta.dirname, "fixtures", "stage-script.ts");
const planDef: StageDefinition = {
  name: "plan", kind: "agent", harness: "claude", model: "claude-fable-5-2", tier: "strong",
  bounds: { timeout_min: 1, max_turns: 10, max_cost_usd: 1 }, permission: "no-prompt", worktree: "issue", profile: "none",
  input: "stage-input", output: "plan-result", prompt: "Plan {{issue}}\n{{spec}}\nWrite {{result_path}}",
};
const goodPlan = { verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["a.ts"] }], findings: [{ what: "w", where: "x", evidence: "e", noticed_how: "n" }, { what: "bad" }] };

const validFinding = { what: "w", where: "x", evidence: "e", noticed_how: "n" };

function setup(opts: { result?: unknown; exitCode?: number; sleepMs?: number; timeoutMin?: number; stream?: string; turnEndType?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "run-"));
  const paths = statePaths(root);
  const eventsFile = join(root, "fixture-events.jsonl");
  writeFileSync(eventsFile, readFileSync(join(import.meta.dirname, "fixtures", "streams", opts.stream ?? "claude-success.jsonl")));
  const adapter = fakeAdapter({ events: [], result: opts.result, exitCode: opts.exitCode, scriptPath: script, sleepMs: opts.sleepMs, eventsFile, turnEndType: opts.turnEndType });
  const worktree = join(root, "wt");
  mkdirSync(worktree); // the stage's cwd must exist
  const ctx: RunnerContext = { paths, adapter, systemdScope: false, binDir: join(root, "bin"), now: () => new Date("2026-10-12T00:00:00Z"), sessionId: () => "sess-1" };
  const req: StageRequest = {
    def: { ...planDef, bounds: { ...planDef.bounds, timeout_min: opts.timeoutMin ?? 1 } },
    input: { issue: { number: 7, title: "t", body: "b" }, spec: "# s", result_path: "", profile_instructions: "", mention_accounts: "`@m`" },
    issue: 7, attempt: 1, worktree, profile: null,
  };
  return { paths, ctx, req, root };
}

/** A systemd-run stand-in that records its argv, then runs the command after `--`. */
function argvCapturingSystemdRun(dir: string): { bin: string; argvFile: string } {
  const bin = join(dir, "capture-systemd-run.mjs");
  const argvFile = join(dir, "systemd-run-argv.json");
  writeFileSync(bin, [
    `#!${process.execPath}`,
    `import { spawn } from "node:child_process";`,
    `import { writeFileSync } from "node:fs";`,
    `writeFileSync(${JSON.stringify(argvFile)}, JSON.stringify(process.argv));`,
    `const argv = process.argv.slice(process.argv.indexOf("--") + 1);`,
    `spawn(argv[0], argv.slice(1), { stdio: "inherit" }).on("exit", (code) => process.exit(code ?? 1));`,
  ].join("\n") + "\n");
  chmodSync(bin, 0o755);
  return { bin, argvFile };
}

describe("runStage credentials without shim paths (spec 186 AC-1, AC-5)", () => {
  const wrapped = (name: string) => ({ name, provider: "p", purpose: "x", access: [], used_by: [], wrapper: { command: "fakecmd", env: "FAKE_SECRET" } }) as never;
  const unwrapped = { name: "plain", provider: "p", purpose: "x", access: [], used_by: [], wrapper: "none" } as never;
  it.each([
    ["configPath", { cataloguePath: "/c.yaml" }],
    ["cataloguePath", { configPath: "/s.yaml" }],
    ["configPath and cataloguePath", {}],
    ["configPath", { configPath: "", cataloguePath: "/c.yaml" }],
  ])("throws naming the credentials and %s before anything is made", async (field, paths) => {
    const { paths: sp, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(sp);
    await expect(runStage({ ...ctx, ...paths }, { ...req, credentials: [wrapped("a-token"), unwrapped, wrapped("b-token")] }))
      .rejects.toThrow(`credentials a-token, b-token need shims but the runner context has no ${field}`);
    expect(readdirSync(sp.runs)).toEqual([]);
  });
  it("runs with no shim directory and no error when the only entry has wrapper none", async () => {
    const { paths: sp, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(sp);
    const out = await runStage(ctx, { ...req, credentials: [unwrapped] });
    expect(out.outcome).toBe("ok");
    expect(existsSync(join(sp.runs, out.runId, "bin"))).toBe(false);
  });
});

describe("runStage", () => {
  it('falls back once before any agent turn, with a fresh prompt in the same attempt',async()=>{
    const {paths,ctx,req,root}=setup({result:goodPlan});await ensureStateDirs(paths);
    const adapter=ctx.adapter as ReturnType<typeof fakeAdapter>;const build=adapter.buildCommand.bind(adapter);const empty=join(root,'empty.jsonl');writeFileSync(empty,'');const good=adapter.opts.eventsFile;let calls=0;
    adapter.buildCommand=run=>{calls++;adapter.opts.exitCode=run.resume?1:0;adapter.opts.eventsFile=run.resume?empty:good;return build(run);};
    req.resume={sessionId:'old-session',harness:'fake',model:'m'};req.input.answer='Question #10: done';req.input.question='Please enable it';
    const out=await runStage(ctx,req);expect(calls).toBe(2);expect(out.outcome).toBe('ok');expect(out.usage.attempt).toBe(1);expect(out.usage.resume_fallback).toContain('no init');expect(out.usage.resumed_session_id).toBe('old-session');expect(out.sessionId).toBe('sess-1');expect(readFileSync(join(paths.runs,out.runId,'prompt.md'),'utf8')).toContain('Plan #7');
  });
  it("spec 558 AC-8: a private run's prompt opens with the private-lane block naming the advisory; a public run's has none", async () => {
    const promptOf = async (priv: boolean, reply?: string): Promise<string> => {
      const { paths, ctx, req } = setup({ result: goodPlan });
      await ensureStateDirs(paths);
      if (priv) req.privateLane = { advisoryId: "GHSA-aaaa-bbbb-cccc" };
      if (reply) req.replyPrompt = reply;
      const out = await runStage(ctx, req);
      return readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8");
    };
    const head = "## Private lane: read this first";
    for (const reply of [undefined, "Continue with the answer."]) {
      const p = await promptOf(true, reply);
      expect(p.startsWith(head)).toBe(true);expect(p).toContain("the advisory `GHSA-aaaa-bbbb-cccc`");expect(p).not.toContain("{{advisory_id}}");
      expect(await promptOf(false, reply)).not.toContain(head);
    }
  });
  it("spec 558 AC-8: every one of the eight stages' prompt opens with the private-lane block for a private claim and has none for a public one", async () => {
    const defs = loadStageDefinitions(`${agentsDir}/stages`);
    const head = "## Private lane: read this first";
    expect(Object.keys(defs).sort()).toEqual(["design", "fix", "implement", "no-change-check", "plan", "question-check", "review", "spec"]);
    for (const [name, def] of Object.entries(defs)) {
      for (const priv of [true, false]) {
        const { paths, ctx, req } = setup({ result: goodPlan });
        await ensureStateDirs(paths);
        req.def = { ...def, bounds: { ...def.bounds, timeout_min: 1 } };
        if (priv) req.privateLane = { advisoryId: "GHSA-aaaa-bbbb-cccc" };
        const out = await runStage(ctx, req);
        const prompt = readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8");
        expect(prompt.startsWith(head), `${name} private`).toBe(priv);
        if (!priv) expect(prompt, `${name} public`).not.toContain(head);
      }
    }
  });
  it("tells a fresh run that carries an answer that it is no conversation turn; a run without one, a resume and a turn are not told (issue #467)", async () => {
    const promptOf = async (patch: (req: StageRequest) => void): Promise<string> => {
      const { paths, ctx, req } = setup({ result: goodPlan });
      await ensureStateDirs(paths);
      patch(req);
      const out = await runStage(ctx, req);
      return readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8");
    };
    const note = "This run is not a conversation turn and resumes no earlier session";
    const fresh = await promptOf((req) => { req.input.question = "Renew the login?"; req.input.answer = "Question #10: done"; });
    expect(fresh).toContain("Plan #7");
    expect(fresh).toContain(note);
    expect(await promptOf(() => {})).not.toContain(note);
    expect(await promptOf((req) => { req.input.answer = "Question #10: done"; req.resume = { sessionId: "s", harness: "fake", model: "m" }; })).not.toContain(note);
    expect(await promptOf((req) => { req.input.answer = "Question #10: done"; req.conversation = true; })).not.toContain(note);
  });
  it("puts resume_tree after the fresh-run note, and into a resumed run's reply prompt; input.json records it (spec 205 AC-4)", async () => {
    const run = async (patch: (req: StageRequest) => void): Promise<{ prompt: string; input: { resume_tree?: string } }> => {
      const { paths, ctx, req } = setup({ result: goodPlan });
      await ensureStateDirs(paths);
      patch(req);
      const out = await runStage(ctx, req);
      return { prompt: readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8"), input: JSON.parse(readFileSync(join(paths.runs, out.runId, "input.json"), "utf8")) };
    };
    const tree = "`origin/main` moved since this stage asked and is now at abc1234.";
    const fresh = await run((req) => { req.input.answer = "Question #10: done"; req.input.resume_tree = tree; });
    expect(fresh.prompt).toContain(`${FRESH_WITH_ANSWER_NOTE}\n\n${tree}\n`);
    expect(fresh.input.resume_tree).toBe(tree);
    const plain = await run((req) => { req.input.answer = "Question #10: done"; });
    expect(plain.prompt.endsWith(`\n\n${FRESH_WITH_ANSWER_NOTE}\n`)).toBe(true);
    expect(plain.input.resume_tree).toBeUndefined();
    const resumed = await run((req) => { req.input.answer = "Question #10: done"; req.input.resume_tree = tree; req.resume = { sessionId: "s", harness: "fake", model: "m" }; });
    expect(resumed.prompt).toContain(`Question #10: done\n\n${tree}\n\nContinue plan in`);
  });
  it("notes a Claude run in flight from its start and removes it at its end (spec 260 AC-1)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const adapter = Object.assign(ctx.adapter, { quotaHarness: "claude" as const });
    let during: unknown = null;
    const judge = adapter.judge.bind(adapter);
    adapter.judge = (e, x, t) => { during = JSON.parse(readFileSync(paths.quota, "utf8")).in_flight; return judge(e, x, t); };
    await runStage(ctx, req);
    expect(during).toEqual({ "issue:7|plan": { model: req.def.model, started_at: "2026-10-12T00:00:00.000Z", confirmed: true } });
    expect(JSON.parse(readFileSync(paths.quota, "utf8")).in_flight).toEqual({});
  });
  it("records a quota.limit event for a 429 the book recorded as a limit (spec 260 AC-8)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const adapter = Object.assign(ctx.adapter, { quotaHarness: "claude" as const });
    adapter.judge = () => ({ outcome: "failed", reason: "You've hit your session limit · resets 8:10am (UTC)", apiErrorStatus: 429, finalText: null });
    const out = await runStage(ctx, req);
    expect(out.limit?.key).toBe("claude");
    const e = readFileSync(join(paths.events, "2026-10.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).find((x) => x.kind === "quota.limit");
    expect(e).toMatchObject({ kind: "quota.limit", issue: 7, run_id: out.runId, payload: { key: "claude", scope: "session", resets_at: out.limit!.resets_at, source: "stated", stage: "plan", model: req.def.model } });
  });
  it("resumes a cut session with the cut prompt, which holds no answer (spec 260 AC-6)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    req.resume = { sessionId: "cut-session", harness: "fake", model: "m", cut: true };
    req.input.resume_tree = "`origin/main` moved.";
    const out = await runStage(ctx, req);
    const prompt = readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8");
    expect(prompt).toContain("stopped by a usage limit that has now reset");
    expect(prompt).toContain("`origin/main` moved.\n\nContinue plan in work mode.");
    expect(prompt).toContain(`Write the result to ${join(paths.runs, out.runId, "result.json")}.`);
    expect(prompt).not.toContain("conversation turn");
    expect(out.usage.resumed_session_id).toBe("cut-session");
  });
  it('a failure after an agent turn is not a resume fallback',async()=>{
    const {paths,ctx,req}=setup({result:goodPlan,exitCode:1});await ensureStateDirs(paths);req.resume={sessionId:'old-session',harness:'fake',model:'m'};
    const out=await runStage(ctx,req);expect(out.outcome).toBe('failed');expect(out.usage.resume_fallback).toBeUndefined();expect(out.usage.resumed_session_id).toBe('old-session');expect(out.sessionId).toBe('old-session');
  });
  it("passes RuntimeMaxSec of the stage timeout plus ten minutes to the scope (spec 003 AC-1)", async () => {
    const { paths, ctx, req, root } = setup({ result: goodPlan, timeoutMin: 2 });
    const shim = argvCapturingSystemdRun(root);
    ctx.systemdScope = true;
    ctx.systemdRunBin = shim.bin;
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("ok");
    const argv: string[] = JSON.parse(readFileSync(shim.argvFile, "utf8"));
    const props = argv.flatMap((a, i) => (argv[i - 1] === "-p" ? [a] : []));
    expect(props).toEqual(["MemoryMax=50%", "OOMPolicy=continue", "KillMode=control-group", "RuntimeMaxSec=720"]);
    expect(argv[argv.indexOf("--unit") + 1]).toMatch(/^panelator-stage-/);
  });

  it("records a successful run: events, command, result, usage record, findings (AC-22, AC-24, AC-28)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("ok");
    expect(out.result).toMatchObject({ verdict: "ready" });
    const dir = join(paths.runs, out.runId);
    for (const f of ["command.txt", "events.jsonl", "stderr.log", "result.json", "usage.json", "prompt.md", "input.json"]) expect(existsSync(join(dir, f))).toBe(true);
    expect(readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n")).toHaveLength(6);
    expect(readFileSync(join(dir, "prompt.md"), "utf8")).toContain(join(dir, "result.json"));
    expect(out.usage).toMatchObject({ run_id: out.runId, issue: 7, stage: "plan", attempt: 1, outcome: "ok", harness: "fake", events_path: `runs/${out.runId}/events.jsonl` });
    expect(existsSync(join(paths.usage, `${out.runId}.json`))).toBe(true);
    expect(out.findings).toEqual({ queued: 1, rejected: [expect.stringContaining("rejected")] });
    expect(out.ioErrors).toEqual([]);
    const outcome = JSON.parse(readFileSync(join(dir, "outcome.json"), "utf8"));
    expect(outcome).toMatchObject({ outcome: "ok", reason: null, spawnError: null, ioErrors: [], findings: out.findings, apiRetries: null });
  });
  it("writes the judgement's apiRetries into outcome.json (spec 061 AC-3)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const apiRetries = { count: 1, noResponses: 1, last: { status: null, error: "unknown", noResponse: { waitedMs: 181000, retryWaitMs: 599000 } } };
    const a = ctx.adapter;
    const out = await runStage({ ...ctx, adapter: { ...a, judge: (e, x, t) => ({ ...a.judge(e, x, t), apiRetries }) } }, req);
    const outcome = JSON.parse(readFileSync(join(paths.runs, out.runId, "outcome.json"), "utf8"));
    expect(outcome).toMatchObject({ apiErrorStatus: null, apiRetries });
    expect(out.usage).not.toHaveProperty("apiRetries");
  });
  it("records authFailed in outcome.json as a boolean (spec 118 AC-1)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const a = ctx.adapter;
    const read = (id: string) => JSON.parse(readFileSync(join(paths.runs, id, "outcome.json"), "utf8")).authFailed;
    const ok = await runStage(ctx, req);
    expect(read(ok.runId)).toBe(false);
    const out = await runStage({ ...ctx, adapter: { ...a, judge: (e, x, t) => ({ ...a.judge(e, x, t), outcome: "failed" as const, reason: "no login", authFailed: true as const }) } }, { ...req, runId: "7-plan-1-auth" });
    expect(read(out.runId)).toBe(true);
  });
  it("fails with result: invalid when the result file is missing", async () => {
    const { paths, ctx, req } = setup({});
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.reason).toBe("result: invalid");
    expect(out.resultErrors[0]).toMatch(/missing/);
    expect(out.stopped).toBe(false); // spec 053: the harness finished; only the result check failed
  });
  it("fails with result: invalid and the schema errors when the result does not validate", async () => {
    const { paths, ctx, req } = setup({ result: { verdict: "ready" } });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.resultErrors.join(" ")).toMatch(/domain|tasks/);
    expect(out.stopped).toBe(false);
    const outcomePath = join(paths.runs, out.runId, "outcome.json");
    expect(existsSync(outcomePath)).toBe(true);
    const outcome = JSON.parse(readFileSync(outcomePath, "utf8"));
    expect(outcome.resultErrors).toEqual(out.resultErrors);
    expect(outcome).toMatchObject({ outcome: "failed", reason: "result: invalid", ioErrors: [] });
  });
  it("fails a plain run that returns the conversation shape (spec 044 AC-1)", async () => {
    const { paths, ctx, req } = setup({ result: { conversation: "settled", decision: "approve it", findings: [] } });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    const reason = "result: invalid: conversation turn outside a conversation";
    expect(out.outcome).toBe("failed");
    expect(out.reason).toBe(reason);
    expect(out.resultErrors).toEqual(["conversation turn outside a conversation"]);
    expect(out.result).toBeNull();
    const dir = join(paths.runs, out.runId);
    expect(JSON.parse(readFileSync(join(dir, "outcome.json"), "utf8"))).toMatchObject({ outcome: "failed", reason, resultErrors: ["conversation turn outside a conversation"] });
    expect(existsSync(join(dir, "usage.json"))).toBe(true);
  });
  it("accepts the conversation shape from a conversation turn (spec 044 AC-4)", async () => {
    const { paths, ctx, req } = setup({ result: { conversation: "settled", decision: "approve it", findings: [] } });
    await ensureStateDirs(paths);
    req.conversation = true;
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("ok");
    expect(out.result).toMatchObject({ conversation: "settled" });
  });
  it("records failed on a non-zero exit", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan, exitCode: 1 });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.stopped).toBe(true); // spec 053
  });
  it("records timeout and ignores a result written before the kill (review focus 2)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan, sleepMs: 5000 });
    await ensureStateDirs(paths);
    req.def = { ...req.def, bounds: { ...req.def.bounds, timeout_min: 1 / 60 } }; // 1 second
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("timeout");
    expect(out.stopped).toBe(true);
    expect(out.result).toBeNull();
    expect(out.usage.outcome).toBe("timeout");
  }, 20_000);
  it("records what a timed-out run was doing, not what the kill wrote (spec 245 AC-1, AC-2)", async () => {
    const { paths, ctx, req, root } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const eventsFile = join(root, "tool-events.jsonl");
    writeFileSync(eventsFile, JSON.stringify({ type: "assistant", timestamp: "2026-10-12T00:00:00Z", message: { id: "m", content: [{ type: "tool_use", id: "tu1", name: "Bash", input: {} }] } }) + "\n");
    let t = new Date("2026-10-12T00:00:00Z").getTime();
    const adapter = { ...fakeAdapter({ events: [], scriptPath: join(import.meta.dirname, "fixtures", "timeout-script.ts"), eventsFile }), timeoutDiagnosis: claudeTimeoutDiagnosis };
    const dump = join(root, "deadline.txt");
    process.env.DEADLINE_DUMP_FILE = dump;
    const out = await runStage({ ...ctx, adapter, now: () => new Date((t += 1000)) }, { ...req, def: { ...req.def, bounds: { ...req.def.bounds, timeout_min: 1 / 60 } } });
    delete process.env.DEADLINE_DUMP_FILE;
    expect(out.outcome).toBe("timeout");
    const to = out.usage.timeout!;
    expect(Object.keys(to).sort()).toEqual(["background_running", "final_answer_at", "killed_at", "last_event_at", "last_tool", "last_tool_answered", "last_tool_at", "minutes_from_last_event"]);
    expect(to.last_tool).toBe("Bash");
    expect(to.last_tool_answered).toBe(false);
    expect(Date.parse(to.last_event_at!)).toBeLessThan(Date.parse(to.killed_at));
    expect(validate("usage-record", out.usage).ok).toBe(true);
    expect(readFileSync(dump, "utf8")).toMatch(/^2026-10-12T00:00:\d\dZ$/);
  }, 20_000);
  it("sets PANELATOR_STAGE_DEADLINE to the clock plus timeout_min, and an ok run has no timeout (spec 245 AC-2, AC-7)", async () => {
    const { paths, ctx, req, root } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const eventsFile = join(root, "e.jsonl");
    writeFileSync(eventsFile, "");
    const dump = join(root, "deadline.txt");
    process.env.DEADLINE_DUMP_FILE = dump;
    const adapter = fakeAdapter({ events: [], result: goodPlan, scriptPath: join(import.meta.dirname, "fixtures", "deadline-script.ts"), eventsFile });
    const out = await runStage({ ...ctx, adapter }, req);
    delete process.env.DEADLINE_DUMP_FILE;
    expect(out.usage).not.toHaveProperty("timeout");
    expect(readFileSync(dump, "utf8")).toBe("2026-10-12T00:01:00Z");
    expect(readFileSync(join(paths.runs, out.runId, "command.txt"), "utf8")).toContain("PANELATOR_STAGE_DEADLINE");
  });
  it("validates cost_estimated and timeout against the usage-record schema (spec 245 AC-10)", () => {
    const base = { run_id: "r", issue: 1, stage: "s", attempt: 1, outcome: "timeout", harness: "claude", model: "m", cost_usd: 1, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 0, tool_calls: 0, wall_seconds: 1, started_at: "2026-10-12T00:00:00Z", ended_at: "2026-10-12T00:00:00Z", events_path: "p" };
    const timeout = { killed_at: "2026-10-12T00:00:00Z", last_event_at: null, minutes_from_last_event: null, last_tool: null, last_tool_at: null, last_tool_answered: null, background_running: null, final_answer_at: null };
    expect(validate("usage-record", { ...base, cost_estimated: true, timeout }).ok).toBe(true);
    const { final_answer_at: _, ...lacking } = timeout;
    expect(validate("usage-record", { ...base, timeout: lacking }).ok).toBe(false);
  });
  it("queues findings from a result that parses but fails the output schema (AC-28)", async () => {
    const { paths, ctx, req } = setup({ result: { verdict: "ready", findings: [validFinding] } });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.reason).toBe("result: invalid");
    expect(out.findings.queued).toBe(1);
  });
  it("does not run a chain's resume again when it never started (spec 344 AC-6)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    let calls = 0;
    ctx.adapter = { ...ctx.adapter, buildCommand: () => { calls++; return { argv: ["/nonexistent-panelator-bin"], env: {} }; } };
    req.resume = { sessionId: "old-session", harness: "fake", model: "m" };
    req.input.answer = "done";
    const out = await runStage(ctx, req);
    expect([calls, out.neverStarted]).toEqual([1, true]);
  });
  it("records a spawn failure as failed and still writes the usage record (AC-24)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const base = ctx.adapter;
    ctx.adapter = { ...base, buildCommand: () => ({ argv: ["/nonexistent-panelator-bin"], env: {} }) };
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.reason).toMatch(/^spawn:/);
    expect(out.result).toBeNull();
    expect(existsSync(join(paths.runs, out.runId, "usage.json"))).toBe(true);
    const outcome = JSON.parse(readFileSync(join(paths.runs, out.runId, "outcome.json"), "utf8"));
    expect(out.neverStarted).toBe(true);
    expect(typeof outcome.spawnError).toBe("string");
    expect(outcome.spawnError.length).toBeGreaterThan(0);
  });
  it("carries the last utilisation report in the usage record and the run.ended event (spec 373 AC-2)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan, stream: "claude-rate-limits.jsonl" });
    await ensureStateDirs(paths);
    const out = await runStage({ ...ctx, adapter: { ...ctx.adapter, usage: claudeAdapter.usage } }, req);
    const want = {
      at: "2026-12-22T17:01:22.577Z",
      five_hour: { utilization: 0.31, resets_at: "2026-12-22T18:00:00.000Z" },
      seven_day: { utilization: 0.09, resets_at: "2026-12-24T10:00:00.000Z" },
    };
    expect(JSON.parse(readFileSync(join(paths.usage, `${out.runId}.json`), "utf8")).rate_limits).toEqual(want);
    const ended = readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n")).map((l) => JSON.parse(l)).find((e) => e.kind === "run.ended");
    expect(ended.payload.rate_limits).toEqual(want);
  });
  it("stops the run at max_turns and records bounds, ignoring any result (AC-23)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan, sleepMs: 2000, stream: "pi-tool-calls.jsonl", turnEndType: "turn_end" });
    await ensureStateDirs(paths);
    req.def = { ...req.def, bounds: { ...req.def.bounds, max_turns: 1 } };
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("bounds");
    expect(out.reason).toBe("max_turns");
    expect(out.result).toBeNull();
    const lines = readFileSync(out.eventsPath, "utf8").trim().split("\n");
    expect(JSON.parse(lines[lines.length - 1])).toEqual({ type: "scheduler_bounds", reason: "max_turns" });
  }, 20_000);
  it("reports a malformed partial tail and keeps it on its own line", async () => {
    const { paths, ctx, req } = setup({ stream: "claude-partial-tail.jsonl" });
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.malformed).toHaveLength(1);
    const lines = readFileSync(out.eventsPath, "utf8").trim().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe(out.malformed[0]);
  });
  it("rejects a harness override that disagrees with the adapter before writing anything", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    ctx.adapter = { ...ctx.adapter, harness: "claude" };
    req.harness = "pi";
    await expect(runStage(ctx, req)).rejects.toThrow(/harness mismatch/);
    expect(readdirSync(paths.runs)).toEqual([]);
  });
});

describe("a read-only stage on pi delivers its result in the final text (final review T1)", () => {
  const checkDef: StageDefinition = {
    ...planDef, name: "question-check", harness: "pi", model: "openai/gpt-6.1-sol", output: "question-check-result", prompt: "Check {{issue}}\nWrite {{result_path}}",
  };
  const verdict = { verdict: "decide_yourself", reasoning: "the spec settles it", findings: [] };

  /** The recorded pi stream with its final assistant text replaced by `text`, replayed with no result file written. */
  function piSetup(stage: StageDefinition, text: string) {
    const { paths, ctx, req, root } = setup({});
    const stream = readFileSync(join(import.meta.dirname, "fixtures", "streams", "pi-success.jsonl"), "utf8")
      .replaceAll('{"type":"text","text":"pong"}', JSON.stringify({ type: "text", text }));
    const eventsFile = join(root, "pi-events.jsonl");
    writeFileSync(eventsFile, stream);
    ctx.adapter = { ...piAdapter, buildCommand: (run) => ({ argv: [process.execPath, script, eventsFile, run.resultPath, "0", "0"], env: {} }) };
    req.def = stage;
    return { paths, ctx, req };
  }

  it("question-check: the JSON object at the end of the final message is the result", async () => {
    const { paths, ctx, req } = piSetup(checkDef, `I read the spec.\n\n\`\`\`json\n${JSON.stringify(verdict, null, 2)}\n\`\`\``);
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("ok");
    expect(out.result).toEqual(verdict);
    expect(JSON.parse(readFileSync(join(paths.runs, out.runId, "result.json"), "utf8"))).toEqual(verdict);
  });
  it("plan and review on pi take their result the same way", async () => {
    for (const def of [planDef, { ...planDef, name: "review" as const, output: "review-result" }]) {
      const result = def.name === "plan" ? { verdict: "ready", domain: "backend", tasks: [] } : { verdict: "approve", findings_on_pr: [], declined_to_judge: [] };
      const { paths, ctx, req } = piSetup(def, `{"note": "draft"} then the result: ${JSON.stringify(result)}`);
      await ensureStateDirs(paths);
      const out = await runStage(ctx, req);
      expect(out.outcome).toBe("ok");
      expect(out.result).toEqual(result);
    }
  });
  it("a final text with no JSON object still fails as a missing result", async () => {
    const { paths, ctx, req } = piSetup(checkDef, "I could not decide.");
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.resultErrors).toEqual(["result file missing"]);
  });
  it("a writing stage on pi (implement) does not take its result from the text", async () => {
    const { paths, ctx, req } = piSetup({ ...planDef, name: "implement", output: "implement-result" }, JSON.stringify({ pr_number: 1, head_sha: "a".repeat(40), tasks_done: [] }));
    await ensureStateDirs(paths);
    const out = await runStage(ctx, req);
    expect(out.outcome).toBe("failed");
    expect(out.resultErrors).toEqual(["result file missing"]);
  });
});

describe("the pi prompt on stdin (spec 344 AC-1)", () => {
  it("gives a stand-in pi on the PATH every byte of a prompt over 128 KiB", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pi-stdin-"));
    writeFileSync(join(dir, "pi"), "#!/usr/bin/env node\nprocess.stdin.pipe(process.stdout);\n");
    chmodSync(join(dir, "pi"), 0o755);
    const prompt = "@-é".repeat(60_000);
    expect(Buffer.byteLength(prompt)).toBeGreaterThan(128 * 1024);
    const cmd = piAdapter.buildCommand({ runId: "r", stage: "review", attempt: 1, issue: 7, prompt, model: "openai/gpt-6.1-sol", bounds: planDef.bounds, worktree: dir, sessionId: "s", resultPath: join(dir, "result.json"), profile: null });
    const chunks: Buffer[] = [];
    const out = await spawnBounded({ argv: cmd.argv, stdin: cmd.stdin, env: { ...cmd.env, PATH: `${dir}:${process.env.PATH}` }, cwd: dir, timeoutMs: 30_000, onStdoutChunk: (c) => chunks.push(c) });
    expect(out.exitCode).toBe(0);
    expect(Buffer.concat(chunks).equals(Buffer.from(prompt))).toBe(true);
  });
});

describe("ChatGPT's limit on a pi stream cut before agent_end (spec 344 AC-3)", () => {
  it.each([false,true])("records the subscription-wide limit and keeps the run's reason (reported=%s)", async (reported) => {
    const { paths, ctx, req, root } = setup({});
    const lines = readFileSync(join(import.meta.dirname, "fixtures", "streams", "pi-subscription-limit.jsonl"), "utf8").split("\n").slice(0, 2);
    const eventsFile = join(root, "pi-events.jsonl");
    writeFileSync(eventsFile, `${lines.join("\n")}\n`);
    ctx.adapter = { ...piAdapter, buildCommand: (run) => ({ argv: [process.execPath, script, eventsFile, run.resultPath, "1", "0"], env: {} }) };
    req.def = { ...planDef, harness: "pi", model: "openai/gpt-6.3-astra" };
    await ensureStateDirs(paths);
    let reads=0;
    ctx.openaiReader=async()=>{reads++;const now=ctx.now!();return reported?{ok:true,reading:{at:now.toISOString(),five_hour:{usedPercent:100,windowDurationMins:300,resetsAt:Math.floor(now.getTime()/1000)+3600},seven_day:{usedPercent:10,windowDurationMins:10080,resetsAt:Math.floor(now.getTime()/1000)+86400}}}:{ok:false,reason:'spawn'};};
    const out = await runStage(ctx, req);
    expect(reads).toBe(1);
    expect([out.outcome, out.reason]).toEqual(["failed", "no agent_end event"]);
    expect(out.limit).toMatchObject({ key: "pi:openai", source:reported?'stated':'backoff' });
    if(!reported)expect(out.limit?.reason).toContain('Subscription Sharing usage limit');
    else expect(out.limit?.openai_report?.windows).toHaveLength(1);
    const events=readFileSync(join(paths.events,`${out.usage.ended_at.slice(0,7)}.jsonl`),'utf8').trim().split('\n').map(l=>JSON.parse(l));
    expect(events.filter(e=>e.kind==='quota.limit')).toHaveLength(1);
  });
});

describe("runs that meet one ChatGPT limit together (spec 490 AC-2)", () => {
  it("record two limit events with one resets_at and one backoff step", async () => {
    const { paths, ctx, req, root } = setup({});
    const lines = readFileSync(join(import.meta.dirname, "fixtures", "streams", "pi-subscription-limit.jsonl"), "utf8").split("\n").slice(0, 2);
    const eventsFile = join(root, "pi-events.jsonl");
    writeFileSync(eventsFile, `${lines.join("\n")}\n`);
    ctx.adapter = { ...piAdapter, buildCommand: (run) => ({ argv: [process.execPath, script, eventsFile, run.resultPath, "1", "0"], env: {} }) };
    req.def = { ...planDef, harness: "pi", model: "openai/gpt-6.3-astra" };
    await ensureStateDirs(paths);
    ctx.openaiReader = async () => ({ ok: false, reason: "spawn" });
    const first = await runStage(ctx, { ...req, runId: "same-obs-1" });
    const second = await runStage(ctx, { ...req, runId: "same-obs-2" });
    expect(second.limit?.resets_at).toBe(first.limit?.resets_at);
    expect(second.limit?.source).toBe("backoff");
    const events = readdirSync(paths.events).flatMap((f) => readFileSync(join(paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l))).filter((e) => e.kind === "quota.limit");
    expect(events).toHaveLength(2);
    expect(new Set(events.map((e) => e.run_id)).size).toBe(2);
    expect(new Set(events.map((e) => e.payload.resets_at)).size).toBe(1);
    expect(events.every((e) => e.payload.key === "pi:openai" && e.payload.source === "backoff")).toBe(true);
    expect((await readBook(paths)).backoff["pi:openai"]).toBe(1);
  });
});

describe("lastJsonObject (final review T1)", () => {
  it("finds the last object, skipping prose, nested braces and fences", () => {
    expect(lastJsonObject('text {"a": {"b": 1}} more')).toBe('{"a": {"b": 1}}');
    expect(lastJsonObject("no json here")).toBeNull();
    expect(lastJsonObject("[1, 2]")).toBeNull();
    expect(lastJsonObject('a { broken } then {"ok": true}\n```')).toBe('{"ok": true}');
  });
  it("returns and persists the adapter's host refusal label, and null when the adapter has none (spec 059 AC-2)", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const none = await runStage(ctx, req);
    expect(none.hostRefusal).toBeNull();
    expect(JSON.parse(readFileSync(join(paths.runs, none.runId, "outcome.json"), "utf8")).hostRefusal).toBeNull();
    ctx.adapter = { ...ctx.adapter, hostRefusal: () => "ENOSPC" };
    const out = await runStage(ctx, { ...req, runId: "refused-1" });
    expect(out.hostRefusal).toBe("ENOSPC");
    expect(JSON.parse(readFileSync(join(paths.runs, out.runId, "outcome.json"), "utf8")).hostRefusal).toBe("ENOSPC");
  });
});

describe("runStage and the pull request's diff (spec 300)", () => {
  const review = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", "review.md"), "utf8").replace(/^---[\s\S]*?\n---\n/, "");
  const DIFF = "diff --git a/a.txt b/a.txt\n-DIFF-ONLY-TEXT\n";
  const TREE = "Review tree context: PR aaaa, worktree bbbb, comparison main cccc. Literal {{spec}}.";
  const EVIDENCE = "For findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree, including when its HEAD differs from the remote PR head.";
  const line = (path: string) => `The review worktree's diff against its merge base with the declared comparison origin/main, at the declared review worktree head, is the file ${path}.`;
  async function reviewRun(over: Partial<StageRequest> = {}, stage = "review") {
    const w = setup({ result: goodPlan });
    await ensureStateDirs(w.paths);
    const req: StageRequest = { ...w.req, def: { ...w.req.def, name: stage as StageDefinition["name"], prompt: review }, input: { ...w.req.input, pr_files: "M\ta.txt\n", review_tree: TREE, resume_tree: "RESUME-TREE" }, ...over };
    const out = await runStage(w.ctx, req);
    const dir = join(w.paths.runs, out.runId);
    const read = (name: string) => readFileSync(join(dir, name), "utf8");
    return { dir, read, path: join(dir, "pr.diff") };
  }

  it("writes pr.diff, names it in the prompt and keeps the diff out of input.json and the command (AC-4, AC-5)", async () => {
    const r = await reviewRun({ prDiff: DIFF });
    expect(r.read("pr.diff")).toBe(DIFF);
    expect(r.read("prompt.md")).toContain(`(status letter, then path):\nM\ta.txt\nThe pull request's whole diff of the review worktree against that merge base is the file\n${r.path}.`);
    expect(r.read("prompt.md")).toContain(`${TREE}\n\nPull request:`);
    expect(r.read("prompt.md").replace(/\s+/g, " ")).toContain(EVIDENCE);
    expect(JSON.parse(r.read("input.json"))).toMatchObject({ pr_files: "M\ta.txt\n", pr_diff_path: r.path, review_tree: TREE });
    for (const name of ["input.json", "prompt.md", "command.txt"]) expect(r.read(name)).not.toContain("DIFF-ONLY-TEXT");
  });
  it("writes an empty file for an empty diff (AC-4)", async () => {
    expect((await reviewRun({ prDiff: "" })).read("pr.diff")).toBe("");
  });
  it("writes no file and names none without a diff, whatever the input carried (AC-5)", async () => {
    const w = await reviewRun({ input: { issue: { number: 7, title: "t", body: "b" }, spec: "s", result_path: "", profile_instructions: "", mention_accounts: "`@m`", pr_diff_path: "/stale" } });
    expect(existsSync(w.path)).toBe(false);
    expect(JSON.parse(w.read("input.json"))).not.toHaveProperty("pr_diff_path");
  });
  it.each([
    ["resumed", { sessionId: "s", harness: "claude" as const, model: "m" }],
    ["cut-resumed", { sessionId: "s", harness: "claude" as const, model: "m", cut: true }],
  ])("tells a %s review where this run's file is (AC-7)", async (_name, resume) => {
    const r = await reviewRun({ prDiff: DIFF, resume, runId: "7-review-resumed" });
    expect(r.read("prompt.md")).toContain(`RESUME-TREE\n\n${TREE}\n\n${EVIDENCE}\n\n${line(r.path)}`);
    expect(JSON.parse(r.read("input.json"))).toMatchObject({ review_tree: TREE, pr_diff_path: r.path });
  });
  it.each([
    ["a resumed run of another stage", { resume: { sessionId: "s", harness: "claude" as const, model: "m" } }, "plan"],
    ["a conversation turn", { conversation: true }, "review"],
  ])("holds no such line for %s (AC-7)", async (_name, over, stage) => {
    const r = await reviewRun(over, stage);
    expect(r.read("prompt.md")).not.toContain("merge base with");
    expect(r.read("prompt.md")).not.toContain(TREE);
    expect(r.read("prompt.md")).not.toContain(EVIDENCE);
    expect(existsSync(r.path)).toBe(false);
  });
});

describe("review context across harnesses and fresh fallback (spec 401 AC-4)", () => {
  const template = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", "review.md"), "utf8").replace(/^---[\s\S]*?\n---\n/, "");
  it.each(["claude", "pi"] as const)("keeps current context and per-run diff paths on %s for every prompt form", async (harness) => {
    for (const form of ["fresh", "resumed", "cut", "fallback"] as const) {
      const w = setup({ result: { verdict: "approve", findings_on_pr: [], declined_to_judge: [] } });
      await ensureStateDirs(w.paths);
      const adapter = w.ctx.adapter as ReturnType<typeof fakeAdapter>;
      const build = adapter.buildCommand.bind(adapter);
      const empty = join(w.root, "empty.jsonl");
      writeFileSync(empty, "");
      const good = adapter.opts.eventsFile;
      w.ctx.adapter = { ...adapter, harness, buildCommand: (run) => {
        const fail = form === "fallback" && !!run.resume;
        adapter.opts.exitCode = fail ? 1 : 0;
        adapter.opts.eventsFile = fail ? empty : good;
        return build(run);
      } };
      const req: StageRequest = { ...w.req,
        def: { ...w.req.def, name: "review", output: "review-result", prompt: template },
        runId: `7-review-${harness}-${form}`, prDiff: "CURRENT-DIFF\n",
        input: { ...w.req.input, answer: "ANSWER", resume_tree: "RESUME-TREE", review_tree: "CURRENT-REVIEW-TREE {{spec}}" },
        ...(form === "fresh" ? {} : { resume: { sessionId: "s", harness, model: "m", ...(form === "cut" ? { cut: true } : {}) } }),
      };
      const out = await runStage(w.ctx, req);
      expect(out.outcome).toBe("ok");
      expect(adapter.runs).toHaveLength(form === "fallback" ? 2 : 1);
      for (const run of adapter.runs) {
        const dir = join(w.paths.runs, run.runId);
        const text = readFileSync(join(dir, "prompt.md"), "utf8");
        expect(text).toContain("CURRENT-REVIEW-TREE {{spec}}");
        expect(text.replace(/\s+/g, " ")).toContain("For findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree, including when its HEAD differs from the remote PR head.");
        expect(text).toContain(join(dir, "pr.diff"));
        expect(readFileSync(join(dir, "pr.diff"), "utf8")).toBe("CURRENT-DIFF\n");
        expect(JSON.parse(readFileSync(join(dir, "input.json"), "utf8"))).toMatchObject({ review_tree: req.input.review_tree, pr_diff_path: join(dir, "pr.diff") });
        if (form === "fallback" && !run.resume) {
          expect(text).toContain("CURRENT-REVIEW-TREE {{spec}}\n\nPull request:");
          expect(text).not.toContain(`${join(w.paths.runs, req.runId!, "pr.diff")}.`);
        }
      }
    }
  });
});

describe("runStage under pipeline priority (spec 370 AC-2, AC-6, AC-8)", () => {
  function admission(opts: { hold?: () => HoldReason | null; gate?: Promise<void> } = {}) {
    const log: string[] = [];
    const a: PriorityAdmission = {
      mustHold: () => { const w = opts.hold?.() ?? null; if (w) log.push("hold"); return w; },
      beginLaunch: () => { log.push("begin"); return { started: () => log.push("started"), notStarted: () => log.push("notStarted") }; },
      childExited: () => log.push("exited"),
      stoppersFor: () => [],
      markReady: () => {}, markNotReady: () => {}, settleNotStarted: () => {},
    };
    return { a, log };
  }
  const dirs = (paths: ReturnType<typeof statePaths>) => (existsSync(paths.runs) ? readdirSync(paths.runs) : []);

  it("refuses before allocating a directory, a prompt, a command or a usage record", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const { a } = admission({ hold: () => "launch-order" });
    await expect(runStage({ ...ctx, priority: a }, req)).rejects.toBeInstanceOf(PriorityHold);
    expect(dirs(paths)).toEqual([]);
    expect(readdirSync(paths.usage)).toEqual([]);
  });

  it("acknowledges the start after a real spawn, then the child's exit, and never returns a started grant", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const { a, log } = admission();
    const out = await runStage({ ...ctx, priority: a }, req);
    expect(out.outcome).toBe("ok");
    expect(log).toEqual(["begin", "started", "exited", "notStarted"]);
  });

  it("returns the grant without a start when preparation throws or the spawn fails", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const bad = admission();
    const adapter = ctx.adapter as ReturnType<typeof fakeAdapter>;
    const build = adapter.buildCommand.bind(adapter);
    adapter.buildCommand = () => { throw new Error("prep failed"); };
    await expect(runStage({ ...ctx, priority: bad.a }, req)).rejects.toThrow("prep failed");
    expect(bad.log).toEqual(["begin", "notStarted"]);
    adapter.buildCommand = (r) => ({ ...build(r), argv: ["/nonexistent/panelator-binary"] });
    const spawnFail = admission();
    const out = await runStage({ ...ctx, priority: spawnFail.a }, { ...req, runId: "r-spawn-fail" });
    expect(out.neverStarted).toBe(true);
    expect(spawnFail.log).toEqual(["begin", "notStarted"]);
  });

  it("holds the recursive fresh run after a failed resume before its directory exists, keeps the resume's records and carries the continuation", async () => {
    const { paths, ctx, req, root } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const adapter = ctx.adapter as ReturnType<typeof fakeAdapter>;
    const build = adapter.buildCommand.bind(adapter);
    const empty = join(root, "empty.jsonl");
    writeFileSync(empty, "");
    const good = adapter.opts.eventsFile;
    let calls = 0;
    adapter.buildCommand = (run) => { calls++; adapter.opts.exitCode = run.resume ? 1 : 0; adapter.opts.eventsFile = run.resume ? empty : good; return build(run); };
    req.resume = { sessionId: "old-session", harness: "fake", model: "m" };
    req.input.answer = "Question #10: done";
    req.input.question = "Please enable it";
    req.runId = "r-resume";
    let holdFresh = false;
    const { a, log } = admission({ hold: () => (holdFresh ? "launch-order" : null) });
    a.childExited = () => { log.push("exited"); holdFresh = true; };
    const err = await runStage({ ...ctx, priority: a }, req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PriorityHold);
    const hold = err as PriorityHold;
    expect(hold.continuation).toEqual({ runId: "r-resume-fresh", resumeFallback: "resume: no init event", resumedSessionId: "old-session" });
    expect(calls).toBe(1);
    expect(dirs(paths)).toEqual(["r-resume"]);
    expect(JSON.parse(readFileSync(join(paths.runs, "r-resume", "outcome.json"), "utf8")).resume_fallback).toBe("resume: no init event");
    // On reconsideration the fresh invocation starts exactly once and the resume is not repeated.
    holdFresh = false;
    const out = await runStage({ ...ctx, priority: a }, freshRequest(req, hold.continuation!));
    expect(calls).toBe(2);
    expect(out.runId).toBe("r-resume-fresh");
    expect(out.outcome).toBe("ok");
    expect(out.usage.resumed_session_id).toBe("old-session");
    expect(dirs(paths).sort()).toEqual(["r-resume", "r-resume-fresh"]);
  });

  it("does not gate an exempt in-run continuation, and a direct call without a hook is unchanged", async () => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    const { a, log } = admission({ hold: () => "launch-order" });
    expect((await runStage({ ...ctx, priority: a }, { ...req, priorityExempt: true })).outcome).toBe("ok");
    expect(log).toEqual([]);
    expect((await runStage(ctx, { ...req, runId: "r-plain" })).outcome).toBe("ok");
  });
});


describe("runner delivers current reservations (spec 400 AC-1, AC-2)", () => {
  it.each([
    ["spec", false, false, "067", "0020"],
    ["spec", true, false, "067", "0020"],
    ["implement", false, false, undefined, "0020"],
    ["fix", true, false, undefined, "0020"],
    ["spec", false, false, undefined, undefined],
    ["spec", true, false, undefined, undefined],
    ["spec", false, true, "067", "0020"],
  ] as const)("%s cut=%s conversation=%s spec=%s ADR=%s", async (stage, cut, conversation, spec_number, adr_number) => {
    const { paths, ctx, req } = setup({ result: goodPlan });
    await ensureStateDirs(paths);
    req.def = { ...req.def, name: stage };
    req.resume = { sessionId: "asking-session", harness: "fake", model: "m", cut };
    req.conversation = conversation;
    req.input = { ...req.input, spec_number, adr_number, answer: "Question #10: Use it", resume_tree: "TREE", mode: "answer", result_path: "/old/result.json" };
    const build = ctx.adapter.buildCommand.bind(ctx.adapter);
    let delivered = "";
    ctx.adapter.buildCommand = (run) => { delivered = run.prompt; return build(run); };
    const out = await runStage(ctx, req);
    expect(delivered).toBe(readFileSync(join(paths.runs, out.runId, "prompt.md"), "utf8"));
    expect(delivered).toContain(`Continue ${stage} in answer mode.`);
    expect(delivered).toContain("TREE");
    expect(delivered).toContain(join(paths.runs, out.runId, "result.json"));
    expect(delivered).not.toContain("/old/result.json");
    expect(delivered.includes("specs/067-<slug>/spec.md")).toBe(!!spec_number && !conversation);
    expect(delivered.includes("docs/decisions/0020-<slug>.md")).toBe(!!adr_number && !conversation);
    expect(delivered.includes("git mv")).toBe(!!(spec_number || adr_number) && !conversation);
    if (!cut) expect(delivered).toContain("Question #10: Use it");
    else expect(delivered).not.toContain("Question #10: Use it");
    if (conversation) {
      expect(delivered).toContain('"conversation":"settled"');
      expect(delivered).toContain("change nothing in the worktree");
    }
  });
});

describe("runStage on a review result (spec 407 AC-1, AC-5, AC-6)", () => {
  const entry = (n: number) => ({ criterion: `AC-${n}`, judged: "met", evidence: ["a.ts:1"] });
  const review = (criteria: unknown) => ({ verdict: "approve", findings_on_pr: [], declined_to_judge: [], criteria });
  async function reviewSetup(result: unknown, extra: Partial<StageRequest> = {}, input: Record<string, unknown> = {}) {
    const w = setup({ result });
    await ensureStateDirs(w.paths);
    const logs: Record<string, unknown>[] = [];
    w.ctx.log = (r) => logs.push(r);
    const req: StageRequest = { ...w.req, def: { ...w.req.def, name: "review", output: "review-result" }, runId: "7-review-1-x",
      input: { ...w.req.input, ...input } as StageRequest["input"], ...extra };
    return { ...w, req, logs, dir: join(w.paths.runs, "7-review-1-x") };
  }

  it("fills carried: false where no record was handed, keeping result.json as written and noting it", async () => {
    const written = review([entry(1), entry(2)]);
    const w = await reviewSetup(written);
    const out = await runStage(w.ctx, w.req);
    expect(out.outcome).toBe("ok");
    expect((out.result as { criteria: { carried: boolean }[] }).criteria.map((c) => c.carried)).toEqual([false, false]);
    expect(JSON.parse(readFileSync(join(w.dir, "result.json"), "utf8"))).toEqual(written);
    const o = JSON.parse(readFileSync(join(w.dir, "outcome.json"), "utf8"));
    expect(o.normalised).toEqual(["criteria: carried set to false on 2 entries (no record was handed)"]);
    expect(w.logs.filter((l) => l.kind === "review-carried-filled")).toEqual([{ kind: "review-carried-filled", issue: 7, run_id: "7-review-1-x", entries: 2 }]);
  });

  it("fills nothing when a record was handed: a missing carried fails validation", async () => {
    const w = await reviewSetup(review([entry(1)]), {}, { re_review: "RECORD" });
    const out = await runStage(w.ctx, w.req);
    expect(out.outcome).toBe("failed");
    expect(out.reason).toBe("result: invalid");
    expect(out.resultErrors.join("\n")).toContain("carried");
    expect(w.logs.filter((l) => l.kind === "review-carried-filled")).toEqual([]);
  });

  it("leaves a present carried alone, whatever its value", async () => {
    const w = await reviewSetup(review([{ ...entry(1), carried: "no" }, entry(2)]));
    const out = await runStage(w.ctx, w.req);
    expect(out.outcome).toBe("failed");
    expect(out.reason).toBe("result: invalid");
    expect(out.result).toBeNull();
  });

  it("notes nothing for a result without criteria", async () => {
    const w = await reviewSetup({ verdict: "approve", findings_on_pr: [], declined_to_judge: [] });
    const out = await runStage(w.ctx, w.req);
    expect(out.outcome).toBe("ok");
    expect(JSON.parse(readFileSync(join(w.dir, "outcome.json"), "utf8"))).not.toHaveProperty("normalised");
  });

  it("starts no fresh run after a lost session when told not to, and reports the loss", async () => {
    const w = await reviewSetup(review([]), { resume: { sessionId: "s", harness: "claude", model: "m" }, noFreshAfterLostSession: true });
    const adapter = w.ctx.adapter as ReturnType<typeof fakeAdapter>;
    const empty = join(w.root, "empty.jsonl");
    writeFileSync(empty, "");
    adapter.opts.eventsFile = empty;
    adapter.opts.exitCode = 1;
    const out = await runStage(w.ctx, w.req);
    expect(out.sessionLost).toBe(true);
    expect(adapter.runs).toHaveLength(1);
    expect(existsSync(join(w.paths.runs, "7-review-1-x-fresh"))).toBe(false);
    expect(JSON.parse(readFileSync(join(w.dir, "outcome.json"), "utf8")).resume_fallback).toBe("resume: no init event");
  });

  it("queues no findings with skipFindings and reports the parse", async () => {
    const res = { ...review([]), findings: [validFinding] };
    const w = await reviewSetup(res, { skipFindings: true });
    const out = await runStage(w.ctx, w.req);
    expect(out.findings).toEqual({ queued: 0, rejected: [] });
    expect(out.resultParsed).toBe(true);
  });

  it("keeps the given pr_diff_path and writes no pr.diff with keepPrDiffPath", async () => {
    const w = await reviewSetup(review([]), { keepPrDiffPath: "/elsewhere/pr.diff" });
    await runStage(w.ctx, w.req);
    expect(existsSync(join(w.dir, "pr.diff"))).toBe(false);
    expect(JSON.parse(readFileSync(join(w.dir, "input.json"), "utf8")).pr_diff_path).toBe("/elsewhere/pr.diff");
  });
});

// Issue #1599, spec 370 AC-5, AC-6: the runner's fresh run after a failed resume passes the stopper's reserved-headroom gate
// through the driver's production `freshHeld` wiring, with the real quota book, claim persistence and coordinator.
describe("the fresh run after a failed resume on reserved headroom (spec 370 AC-5, AC-6)", () => {
  const FM = "claude-fable-5-2";
  async function world(now: string, stopper: "active" | "unlabelled") {
    const { PipelinePriority } = await import("../src/service/pipeline-priority.ts");
    const t = await driverSetup(() => ({}));
    const empty = join(t.paths.root, "empty.jsonl");
    writeFileSync(empty, "");
    const ran: (string | undefined)[] = [];
    const adapter = {
      harness: "fake" as const, quotaHarness: "claude" as const,
      buildCommand: (run: { resume?: { sessionId: string }; resultPath: string; prompt?: string }) => {
        ran.push(run.resume?.sessionId);
        // A resume whose stream holds no init event and exits 1: the runner's fresh fallback. The fresh run succeeds.
        const argv = [process.execPath, driverScript, run.resume ? empty : driverEvents, run.resultPath, run.resume ? "1" : "0", "0"];
        if (!run.resume) argv.push(JSON.stringify(driverPlan));
        return { argv, env: {} };
      },
      judge: (_e: unknown, exit: number) => exit === 1 ? { outcome: "failed" as const, reason: "harness crashed", apiErrorStatus: null, finalText: null } : { outcome: "ok" as const, reason: null, apiErrorStatus: null, finalText: "x" },
      usage: () => ({ cost_usd: 0.5, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, turns: 1, tool_calls: 0 }),
    };
    const logs: Record<string, unknown>[] = [];
    t.deps.adapterFor = (() => adapter) as never;
    t.deps.now = () => new Date(now);
    t.deps.log = (r) => { logs.push(r); };
    t.deps.parameters = new ParameterStore(t.paths, loadParameterDefinitions(join(agentsDir, "parameters.yaml"), t.deps.cfg, {}));
    // Window 02:00-07:00, capacity 40, spent 12; the sensitive stopper at implement owes 20 (12 + 4 + 4); a plan run on Fable estimates 8.
    // The resume fits exactly (12 + 8 + 20 = 40); after its recorded 0.5 the fresh run does not (12.5 + 8 + 20 = 40.5).
    const hit = { kind: "hit", window_start: "2026-10-24T00:00:00Z", window_end: "2026-10-24T05:00:00Z", observed_at: "2026-10-24T04:00:00Z", spent_usd: 40, model_spend_usd: { [FM]: 40 }, run_id: "h0" };
    writeFileSync(t.paths.quota, JSON.stringify({
      capacity: [hit], capacity_rule: 3, seeded: true, limits: {}, backoff: {}, in_flight: {},
      costs: { [`plan|${FM}`]: [8], "implement|claude-sonnet-5-5": [12], "review|claude-opus-5-5": [4] },
      window: { start: "2026-10-29T02:00:00.000Z", end: "2026-10-29T07:00:00.000Z", sampled: false, spent_usd: 12, model_spend_usd: { [FM]: 12 } },
    }));
    const stopperAt = (stage: string) => writeClaim(t.paths, { issue: 884, state: { ...initialChainState(884), stage: stage as never, track: "issue", sensitive: true }, worktree: "/w", started_at: "2026-10-29T01:00:00Z", last_activity_at: "2026-10-29T01:00:00Z", run_id: null });
    const observe = (stage: string, labelled: number[]) => p.observe({ ok: true, labelled: new Set(labelled) }, [{ issue: 884, started_at: "2026-10-29T01:00:00Z", state: { stage } } as never]);
    const p = new PipelinePriority();
    const acks: string[] = [];
    t.deps.priority = { mustHold: (i: number | null) => p.mustHold(i), stoppersFor: (i: number | null) => p.stoppersFor(i), markReady: (i: number) => p.markReady(i), markNotReady: (i: number) => p.markNotReady(i), settleNotStarted: (i: number) => p.settleNotStarted(i), childExited: (i: number) => p.childExited(i), beginLaunch: (i: number | null) => { const g = p.beginLaunch(i); return { started: () => { acks.push(`${i}:${ran.length}`); g.started(); }, notStarted: () => g.notStarted() }; } } as never;
    await stopperAt("implement");
    observe("implement", stopper === "active" ? [884] : []);
    if (stopper === "active") p.beginLaunch(884).started(); // the stopper's own launch is served: only its headroom is protected
    const session = { harness: "fake" as const, model: FM, session_id: "old-session", worktree: t.claim.worktree };
    const claim = at(t.claim, { stage: "plan", resumeSession: session, answer: "Question #10: done", answerQuestionId: 10, answerQuestionIds: [10], answerKind: "product" });
    await writeClaim(t.paths, claim);
    const planDirs = () => readdirSync(t.paths.runs).filter((d) => d.startsWith("7-plan-")).sort();
    const quotaEvents = () => readdirSync(t.paths.events).flatMap((f) => readFileSync(join(t.paths.events, f), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { kind: string }));
    return { t, claim, ran, acks, logs, stopperAt, observe, planDirs, quotaEvents };
  }

  it("is held on the stopper's headroom before its directory, persists the fresh continuation, and starts once without the resume again", async () => {
    const w = await world("2026-10-29T06:14:39Z", "active");
    const { t } = w;
    const ledgerBefore = await readLedger(t.paths, 7);
    const r1 = await step(t.deps, (await readClaim(t.paths, 7))!);
    expect(r1.status).toBe("waiting");
    // exactly one resume child, acknowledged and judged once; no fresh child, directory or usage
    expect(w.ran).toEqual(["old-session"]);
    expect(w.acks).toEqual(["7:1"]);
    const resumeDirs = w.planDirs();
    expect(resumeDirs).toHaveLength(1);
    expect(resumeDirs[0]).not.toMatch(/-fresh$/);
    expect(readdirSync(t.paths.usage)).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(t.paths.runs, resumeDirs[0], "outcome.json"), "utf8")).resume_fallback).toBe("resume: no init event");
    expect(r1.claim.priority_hold).toMatchObject({ reason: "reserved-headroom" });
    expect(w.logs.find((l) => l.kind === "priority-reserved-headroom")).toMatchObject({ capacity: 40, reserved: 20, estimate: 8 });
    // the claim: the stage, attempt, budgets, ledger, answer and session are as before the hold
    expect(r1.claim.state).toMatchObject({ stage: "plan", attempt: w.claim.state.attempt, answer: "Question #10: done", resumeSession: { session_id: "old-session" } });
    expect(r1.claim.state.history).toEqual(w.claim.state.history);
    expect(await readLedger(t.paths, 7)).toEqual(ledgerBefore);
    // the continuation is on disk with the fresh run's identity, the fallback reason, the original session and the fresh-prompt choice
    const disk = (await readClaim(t.paths, 7))!;
    expect(disk.pending_invocation).toMatchObject({ kind: "fresh-after-resume", stage: "plan", run_id: `${resumeDirs[0]}-fresh`, resumed_session_id: "old-session", fresh_prompt: true, reason: "resume: no init event" });
    expect(JSON.parse(readFileSync(t.paths.quota, "utf8")).in_flight ?? {}).toEqual({});
    expect(w.quotaEvents().filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
    // the stopper's chain reaches verify before the reset: the fresh run starts exactly once
    await w.stopperAt("verify");
    w.observe("verify", [884]);
    const r2 = await step(t.deps, disk);
    expect(w.ran).toEqual(["old-session", undefined]);
    expect(w.acks).toEqual(["7:1", "7:2"]);
    const dirs = w.planDirs();
    expect(dirs).toEqual([resumeDirs[0], `${resumeDirs[0]}-fresh`].sort());
    expect(readdirSync(t.paths.usage)).toHaveLength(2);
    const prompt = readFileSync(join(t.paths.runs, `${resumeDirs[0]}-fresh`, "prompt.md"), "utf8");
    expect(prompt).toContain(FRESH_WITH_ANSWER_NOTE);
    expect(prompt).toContain("Question #10: done");
    const freshInput = JSON.parse(readFileSync(join(t.paths.runs, `${resumeDirs[0]}-fresh`, "input.json"), "utf8"));
    expect(freshInput.answer).toBe("Question #10: done");
    expect(r2.claim.state.stage).toBe("implement");
    expect(r2.claim.state.resumeSession ?? null).toBeNull();
    expect(r2.claim.pending_invocation).toBeUndefined();
    expect(r2.claim.priority_hold).toBeUndefined();
    expect((await readClaim(t.paths, 7))!.pending_invocation).toBeUndefined();
    expect(w.quotaEvents().filter((e) => e.kind === "quota.deferred" || e.kind === "quota.limit")).toEqual([]);
  }, 60_000);

  it("control: the same failed resume with no active stopper starts its fresh run in the same step", async () => {
    const w = await world("2026-10-29T06:14:39Z", "unlabelled");
    const r = await step(w.t.deps, (await readClaim(w.t.paths, 7))!);
    expect(w.ran).toEqual(["old-session", undefined]);
    expect(w.acks).toEqual(["7:1", "7:2"]);
    expect(w.planDirs().filter((d) => d.endsWith("-fresh"))).toHaveLength(1);
    expect(r.claim.state.stage).toBe("implement");
    expect(r.claim.pending_invocation).toBeUndefined();
    expect(r.claim.priority_hold).toBeUndefined();
    expect(w.logs.some((l) => l.kind === "priority-reserved-headroom")).toBe(false);
  }, 60_000);
});
