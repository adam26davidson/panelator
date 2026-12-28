import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readJsonlFile } from "../src/adapters/jsonl.ts";
import { piAdapter, piToolNames } from "../src/adapters/pi.ts";
import type { StageRun } from "../src/adapters/types.ts";
import { registryActionsCheck } from "../src/actions/index.ts";
import { agentsDir } from "../src/config.ts";
import { EVENT_NAMES } from "../src/standing/events.ts";
import { loadRegistry } from "../src/standing/registry.ts";
import type { AgentStageName } from "../src/types.ts";

const standingNames = Object.keys(loadRegistry(join(agentsDir, "standing"), EVENT_NAMES, registryActionsCheck(join(agentsDir, "actions.yaml"))));

const fx = async (n: string) => (await readJsonlFile(join(import.meta.dirname, "fixtures", "streams", n))).records;
const run: StageRun = {
  runId: "r", stage: "implement", attempt: 1, issue: 7, prompt: "Implement; write /tmp/r.json", model: "openai/gpt-6.1-sol",
  bounds: { timeout_min: 90, max_turns: 300, max_cost_usd: 10 }, worktree: "/w", sessionId: "s-1", resultPath: "/tmp/r.json",
  profile: { name: "backend", dir: "/a", skillsDir: "/a/skills", instructions: "", tools: ["read", "bash", "edit", "write"] }, effort: "medium",
};

describe("piAdapter.buildCommand (AC-19)", () => {
  it("puts the prompt of every kind of run on stdin (spec 344 AC-1)", () => {
    for (const r of [run, { ...run, resume: { sessionId: "old" } }, { ...run, conversation: true }, { ...run, stage: "review" as const, profile: null }]) {
      const cmd = piAdapter.buildCommand(r);
      expect(cmd.stdin).toBe(r.prompt);
      expect(cmd.argv).not.toContain(r.prompt);
    }
  });
  it("loads a non-empty standing registry for tool-selection coverage (spec 581 AC-1)", () => {
    expect(standingNames.length).toBeGreaterThan(0);
  });
  it.each(standingNames)("gives profile-less standing agent %s exactly the read-only tools (spec 581 AC-1)", (name) => {
    const { argv } = piAdapter.buildCommand({ ...run, stage: name as AgentStageName, profile: null });
    const selections = argv.flatMap((arg, i) => arg === "--tools" ? [argv[i + 1]] : []);
    expect(selections).toEqual(["read,grep,find"]);
  });
  it.each(["spec", "design", "implement", "fix"] as const)("keeps profile-less %s on default tools (spec 581 AC-2)", (stage) => {
    expect(piAdapter.buildCommand({ ...run, stage, profile: null }).argv).not.toContain("--tools");
  });
  it('uses --session, not the interactive resume picker, and removes write tools',()=>{
    const {argv}=piAdapter.buildCommand({...run,resume:{sessionId:'old-session'},conversation:true});
    expect(argv).not.toContain('--session-id');expect(argv).not.toContain('--resume');expect(argv[argv.indexOf('--session')+1]).toBe('old-session');expect(argv[argv.indexOf('--tools')+1]).toBe('read');
  });
  it("selects json mode, provider/model, session id, non-interactive approval and the profile tools", () => {
    const { argv, env } = piAdapter.buildCommand(run);
    expect(argv[0]).toBe("pi");
    expect(argv.slice(argv.indexOf("--mode"), argv.indexOf("--mode") + 2)).toEqual(["--mode", "json"]);
    expect(argv.slice(argv.indexOf("--model"), argv.indexOf("--model") + 2)).toEqual(["--model", "openai/gpt-6.1-sol"]);
    expect(argv.slice(argv.indexOf("--session-id"), argv.indexOf("--session-id") + 2)).toEqual(["--session-id", "s-1"]);
    expect(argv).toContain("--approve");
    expect(argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2)).toEqual(["--tools", "read,bash,edit,write"]);
    expect(argv.slice(argv.indexOf("--skill"), argv.indexOf("--skill") + 2)).toEqual(["--skill", "/a/skills"]);
    expect(argv.slice(argv.indexOf("--thinking"), argv.indexOf("--thinking") + 2)).toEqual(["--thinking", "medium"]);
    // Spec 344 AC-1: the prompt is on stdin and in no argument.
    expect(piAdapter.buildCommand(run).stdin).toBe(run.prompt);
    expect(argv.some((a) => a.includes(run.prompt))).toBe(false);
    expect(env.CI).toBe("true");
  });
  it("drops edit, write and bash from the profile tools for plan and review (I5)", () => {
    for (const stage of ["review", "plan"] as const) {
      const { argv } = piAdapter.buildCommand({ ...run, stage, profile: { ...run.profile!, tools: ["Read", "Edit", "Write", "Bash", "Glob", "Grep"] } });
      expect(argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2)).toEqual(["--tools", "read,find,grep"]);
      const lower = piAdapter.buildCommand({ ...run, stage }).argv;
      expect(lower[lower.indexOf("--tools") + 1]).toBe("read");
    }
  });
  it("maps Claude Code tool names to pi names, case-insensitively, dropping unknowns and duplicates, in order (AC-1)", () => {
    expect(piToolNames(["Read", "Edit", "Write", "Bash", "Glob", "Grep"])).toEqual(["read", "edit", "write", "bash", "find", "grep"]);
    expect(piToolNames(["GREP", "glob", "WebFetch", "TodoWrite", "Read"])).toEqual(["grep", "find", "read"]);
    expect(piToolNames(["Read", "read", "Grep"])).toEqual(["read", "grep"]);
    expect(piToolNames(["Read", "toString", "constructor", "__proto__", "hasOwnProperty"])).toEqual(["read"]);
  });
  it("passes only a read-only mapped list for plan and review, falling back to read,grep,find (AC-2)", () => {
    for (const stage of ["plan", "review"] as const) {
      const only = piAdapter.buildCommand({ ...run, stage, profile: { ...run.profile!, tools: ["Edit", "Write", "Bash"] } }).argv;
      expect(only.slice(only.indexOf("--tools"), only.indexOf("--tools") + 2)).toEqual(["--tools", "read,grep,find"]);
    }
  });
  it("runs the question check and the no-change check read-only, like plan and review (spec 006, spec 393 AC-4)", () => {
   for (const stage of ["question-check", "no-change-check"] as const) {
    const { argv } = piAdapter.buildCommand({ ...run, stage, profile: null });
    expect(argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2)).toEqual(["--tools", "read,grep,find"]);
    const withProfile = piAdapter.buildCommand({ ...run, stage, profile: { ...run.profile!, tools: ["Read", "Edit", "Write", "Bash"] } }).argv;
    expect(withProfile[withProfile.indexOf("--tools") + 1]).toBe("read");
   }
  });
  it("passes read,grep,find for plan and review with no profile (AC-3)", () => {
    for (const stage of ["plan", "review"] as const) {
      const { argv } = piAdapter.buildCommand({ ...run, stage, profile: null });
      expect(argv.slice(argv.indexOf("--tools"), argv.indexOf("--tools") + 2)).toEqual(["--tools", "read,grep,find"]);
      expect(argv).not.toContain("--skill");
    }
  });
  it("passes no --tools for implement and fix with no profile (AC-4)", () => {
    for (const stage of ["implement", "fix"] as const) {
      expect(piAdapter.buildCommand({ ...run, stage, profile: null }).argv).not.toContain("--tools");
    }
  });
  it("adds -e for each extension", () => {
    const { argv } = piAdapter.buildCommand({ ...run, extensions: ["/x/container.ts"] } as StageRun & { extensions: string[] });
    expect(argv.slice(argv.indexOf("-e"), argv.indexOf("-e") + 2)).toEqual(["-e", "/x/container.ts"]);
  });
});

describe("piAdapter.isTurnEnd", () => {
  it("recognises turn_end records only", () => {
    expect(piAdapter.isTurnEnd?.({ type: "turn_end" })).toBe(true);
    expect(piAdapter.isTurnEnd?.({ type: "message_end" })).toBe(false);
    expect(piAdapter.isTurnEnd?.(null)).toBe(false);
  });
});

describe("piAdapter.judge (AC-20)", () => {
  it("ok on a clean stream", async () => {
    expect(piAdapter.judge(await fx("pi-success.jsonl"), 0, false)).toMatchObject({ outcome: "ok", finalText: "pong" });
  });
  it("failed when the last assistant message is in error state even though exit is 0", async () => {
    expect(piAdapter.judge(await fx("pi-error-exit0.jsonl"), 0, false)).toMatchObject({ outcome: "failed", reason: expect.stringContaining("not supported"), apiErrorStatus: 400 });
  });
  it("failed with apiErrorStatus 429 on a rate-limit error (AC-26)", async () => {
    expect(piAdapter.judge(await fx("pi-429.jsonl"), 0, false)).toMatchObject({ outcome: "failed", apiErrorStatus: 429 });
    expect(piAdapter.judge(await fx("pi-429.jsonl"), 0, false)).not.toHaveProperty("apiRetries");
  });
  const LIMIT = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
  const errored = (errorMessage: string, stopReason = "error", text = "") => [
    { type: "message_end", message: { role: "assistant", stopReason, errorMessage, content: text ? [{ type: "text", text }] : [] } },
    { type: "agent_end" },
  ];
  it("judges ChatGPT's subscription limit as a 429, from the recorded message (spec 344 AC-2)", async () => {
    expect(piAdapter.judge(await fx("pi-subscription-limit.jsonl"), 0, false)).toMatchObject({ outcome: "failed", reason: LIMIT, apiErrorStatus: 429 });
  });
  it("matches the code form and wins over another bracketed number, and leaves other messages alone", () => {
    expect(piAdapter.judge(errored("subscription_sharing_usage_limit_reached (400)"), 0, false)).toMatchObject({ apiErrorStatus: 429 });
    expect(piAdapter.judge(errored("Usage limit of Subscription Sharing"), 0, false)).toMatchObject({ apiErrorStatus: null });
    expect(piAdapter.judge(errored("bad request (400)"), 0, false)).toMatchObject({ apiErrorStatus: 400 });
    expect(piAdapter.judge(errored("subscription_sharing_usage_limiter_unavailable (503)"), 0, false)).toMatchObject({ apiErrorStatus: 503 });
  });
  it("keeps the limit message beside another reason when the stream is cut before agent_end (spec 344 AC-3)", async () => {
    const cut = (await fx("pi-subscription-limit.jsonl")).slice(0, 2);
    expect(piAdapter.judge(cut, 1, false)).toMatchObject({ outcome: "failed", reason: "no agent_end event", apiErrorStatus: 429, limitMessage: LIMIT });
  });
  it("never reads the model's own text", () => {
    const events = [{ type: "message_end", message: { role: "assistant", stopReason: "stop", content: [{ type: "text", text: LIMIT }] } }, { type: "agent_end" }];
    expect(piAdapter.judge(events, 0, false)).toMatchObject({ outcome: "ok", apiErrorStatus: null });
  });
  it("failed without agent_end", async () => {
    const ev = (await fx("pi-success.jsonl")).slice(0, 5);
    expect(piAdapter.judge(ev, 0, false)).toMatchObject({ outcome: "failed", reason: "no agent_end event" });
  });
  it("bounds on the runner's synthetic bounds record", async () => {
    const ev = [...(await fx("pi-success.jsonl")), { type: "scheduler_bounds", reason: "max_turns" }];
    expect(piAdapter.judge(ev, null, false)).toMatchObject({ outcome: "bounds", reason: "max_turns" });
  });
  it("timeout wins", async () => {
    expect(piAdapter.judge(await fx("pi-success.jsonl"), null, true).outcome).toBe("timeout");
  });
});

describe("piAdapter.usage (AC-24)", () => {
  it("sums assistant message_end usage, counts turns and tool calls", async () => {
    expect(piAdapter.usage(await fx("pi-tool-calls.jsonl"))).toEqual({
      cost_usd: 0.00375, input_tokens: 300, output_tokens: 15, cache_read_tokens: 200, cache_write_tokens: 20, turns: 2, tool_calls: 1,
    });
  });
});
