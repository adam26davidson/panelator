import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { listClaims } from "../src/state/claims.ts";
import { writePaused } from "../src/state/paused.ts";
import { chainWorld, replayClaude, type ChainWorld } from "./helpers/e2e-routes.ts";
import { PARENT, specOf, addNote, repoFiles, ask, SEND, runsOf, pausedRecord, connectTelegram, holdAtVerify, specDestination } from "./helpers/e2e-chain.ts";

const question = { verdict: "question", question: ask("product", "Who should the spec serve?") };
const files = () => ({ ...repoFiles({ spec: null }), "specs/064-prev/spec.md": "# Previous\n" });
const parentWith = (path: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`${path}\`\n`;

function revised(w: ChainWorld, run: StageRun, extra: Record<string, string> = {}, body = "A spec for the maintainers", invocation = 1) {
  const path = specDestination(run);
  const mark = `(maintainer answer, question #${w.questions()[0]!.id})`;
  const sha = w.push(run, {
    [path]: addNote(specOf(), `For the maintainers. ${mark}\nInvocation ${invocation}.`),
    [PARENT]: parentWith(path), ...extra,
  }, `spec invocation ${invocation}`);
  w.openPr(run, 12, sha, body);
  return { verdict: "revised", spec_path: path, pr_number: 12, head_sha: sha };
}

const outcomeOf = (run: { resultPath: string }) => JSON.parse(readFileSync(join(run.resultPath, "..", "outcome.json"), "utf8"));

describe("answered spec gate acceptance (spec 400 AC-4)", () => {
  it.each([0, 2])("an accepted revised spec advances even with %s spec rescues already spent", async (specRescues) => {
    let w!: ChainWorld;
    w = await chainWorld({ files: files(), issueBody: "Write a spec.", results: {
      spec: [question, (run: StageRun) => revised(w, run)], "question-check": [SEND],
    } });
    const telegram = await connectTelegram(w);
    try {
      holdAtVerify(w);
      await w.tick();
      const paused = pausedRecord(w);
      await writePaused(w.paths, { ...paused, state: { ...paused.state, specRescues } });
      w.reply("For the maintainers.");
      await w.tick();
      const runs = runsOf(w, "spec");
      expect(runs).toHaveLength(2);
      expect(runs[1]!.resume?.sessionId).toBe(runs[0]!.sessionId);
      expect(outcomeOf(runs[1]!)).toMatchObject({ outcome: "ok", resultErrors: [] });
      const [claim] = await listClaims(w.paths);
      expect(claim!.state).toMatchObject({ stage: "verify", specRescues, rescues: 0, attempt: 1 });
      expect(w.labels.has("abandoned")).toBe(false);
      expect(w.notifications.filter((n) => /abandoned/i.test(JSON.stringify(n)))).toEqual([]);
    } finally { await telegram.close(); }
  }, 120_000);

  it.each(["held", "wrong", "closing", "scope"] as const)("an ok harness result rejected for %s keeps its reason in the next prompt and abandonment", async (kind) => {
    let w!: ChainWorld;
    let invocation = 0;
    let reason = "";
    const bad = (run: StageRun) => {
      invocation++;
      const result = revised(w, run, kind === "scope" ? { "a.txt": `outside scope ${invocation}\n` } : {}, kind === "closing" ? "Closes #7" : undefined, invocation);
      const number = /specs\/(\d+)-/.exec(result.spec_path)![1];
      if (kind === "held") {
        // The competing PR appears after allocation, so the unchanged gate must reject the result.
        w.prs.set(40, { number: 40, head: "hand", sha: "0".repeat(40), body: "hand", state: "open", merged: false });
        w.addedByPr.set(40, [...(w.addedByPr.get(40) ?? []), `specs/${number}-hand/spec.md`]);
        reason ||= `result: spec number ${number} is held by PR #40`;
      } else if (kind === "wrong") {
        result.spec_path = "specs/999-wrong/spec.md";
        reason ||= `result: spec number 999 is not the reserved ${number}`;
      } else if (kind === "closing") reason = "result: spec PR body closes an issue";
      else reason = "a.txt";
      return result;
    };
    let fixes = 0;
    const badFix = (run: StageRun) => ({ head_sha: w.push(run, { "a.txt": `still outside scope ${++fixes}\n` }), addressed: [] });
    w = await chainWorld({ files: files(), issueBody: "Write a spec.", results: {
      spec: [question, ...Array.from({ length: 10 }, () => bad)],
      fix: Array.from({ length: 40 }, () => badFix), "question-check": [SEND],
    } });
    const telegram = await connectTelegram(w);
    try {
      await w.tick();
      w.reply("For the maintainers.");
      await w.tick();
      const specRuns = runsOf(w, "spec");
      expect(specRuns.length).toBeGreaterThanOrEqual(kind === "scope" ? 2 : 3);
      expect(specRuns[1]!.resume?.sessionId).toBe(specRuns[0]!.sessionId);
      expect(outcomeOf(specRuns[1]!)).toMatchObject({ outcome: "ok", resultErrors: [] });
      const next = kind === "scope" ? runsOf(w, "fix")[0]! : specRuns[2]!;
      expect(next.prompt).toContain(reason);
      if (kind === "scope") expect(next.prompt).toContain("scope");
      const notice = w.comments.find((c) => c.body.includes("spec-track rescue 2/2"));
      expect(notice).toBeDefined();
      expect(notice!.body).toContain(reason);
      expect(notice!.body.length).toBeGreaterThan(reason.length + 100);
      expect(w.labels.has("abandoned")).toBe(true);
      expect(await listClaims(w.paths)).toEqual([]);
      const notification = w.notifications.find((n) => /abandoned/i.test(JSON.stringify(n)));
      expect(notification).toMatchObject({ issue: 7, gate: "abandoned", label: "abandoned" });
      expect(notification!.text).toMatch(/^Issue #7 abandoned after the escalation path \(/);
      expect(notification!.text).toContain("spec-track rescue 2/2");
      expect(notification!.text).not.toContain(reason);
      expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    } finally { await telegram.close(); }
  }, 180_000);
});

// Trimmed, sanitised shapes of the reported refusals: old session totals are not current work.
const refusal = (model = "claude-fable-5-2", name = "Fable") => replayClaude([
  { type: "system", subtype: "init", session_id: "sanitised-session", model },
  {
    type: "result", subtype: "success", is_error: true, num_turns: 1, api_error_status: 429,
    total_cost_usd: 13.37,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    modelUsage: { "claude-opus-5-5": { costUSD: 13.37, outputTokens: 10000 } },
    model_usage_since_last_result: {},
    result: `You've hit your ${name} limit · resets Dec 30, 11am (UTC).`,
  },
]);

async function quotaWorld(results: Record<string, unknown[]>) {
  const w = await chainWorld({ files: files(), issueBody: "Write a spec.", results });
  // No forecast or provider reading from the test host decides this world's route.
  await w.deps.parameters!.setParameter("quota.plan_windows", false, "test");
  await w.deps.parameters!.setParameter("quota.model_limit_fallback", true, "test");
  await w.deps.parameters!.setParameter("quota.model_limit_fallback_model", "claude-opus-5-5", "test");
  delete w.deps.stages.spec.fallback; // No third provider masks an unavailable model-limit fallback.
  let now = new Date("2026-12-23T12:00:00Z");
  w.deps.now = () => now;
  holdAtVerify(w);
  return Object.assign(w, { nextMinute: () => { now = new Date(now.getTime() + 60_000); } });
}

const eventsOf = (w: ChainWorld): { kind: string; run_id: string; payload: Record<string, unknown> }[] =>
  readdirSync(w.paths.events).filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(w.paths.events, f), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)));

describe("answered spec quota handling (spec 400 AC-5)", () => {
  it("a question asked on the available fallback resumes once on its asking model, not limited Fable", async () => {
    let w!: Awaited<ReturnType<typeof quotaWorld>>;
    w = await quotaWorld({ spec: [refusal(), question, (run: StageRun) => revised(w, run)], "question-check": [SEND] });
    const telegram = await connectTelegram(w);
    try {
      await w.tick();
      const paused = pausedRecord(w);
      expect(paused.session).toMatchObject({ model: "claude-opus-5-5" });
      const asked = runsOf(w, "spec").at(-1)!;
      expect(asked.model).toBe("claude-opus-5-5");
      w.nextMinute();
      w.reply("For the maintainers.");
      await w.tick();
      const runs = runsOf(w, "spec");
      expect(runs.map((r) => r.model)).toEqual(["claude-fable-5-2", "claude-opus-5-5", "claude-opus-5-5"]);
      expect(runs[2]!.resume?.sessionId).toBe(asked.sessionId);
      expect(runs[2]!.prompt).toContain("Question #100: For the maintainers.");
      expect(runs[2]!.prompt).toContain("specs/065-<slug>/spec.md");
      expect((await listClaims(w.paths))[0]!.state).toMatchObject({ stage: "verify", attempt: 1, specRescues: 0, rescues: 0 });
      expect(w.labels.has("abandoned")).toBe(false);
    } finally { await telegram.close(); }
  }, 120_000);

  it.each([false, true])("a zero-work resumed Fable refusal routes fresh to the fallback; fallback unavailable=%s", async (unavailable) => {
    let w!: Awaited<ReturnType<typeof quotaWorld>>;
    w = await quotaWorld({ spec: [question, refusal(), unavailable ? refusal("claude-opus-5-5", "Opus") : (run: StageRun) => revised(w, run)], "question-check": [SEND] });
    const telegram = await connectTelegram(w);
    try {
      await w.tick();
      const paused = pausedRecord(w);
      expect(paused.session).toMatchObject({ model: "claude-fable-5-2" });
      w.nextMinute();
      w.reply("For the maintainers.");
      await w.tick();
      const runs = runsOf(w, "spec");
      expect(runs).toHaveLength(3);
      const refused = runs[1]!;
      const fallback = runs[2]!;
      expect(refused.resume?.sessionId).toBe(runs[0]!.sessionId);
      expect(refused.model).toBe("claude-fable-5-2");
      expect(outcomeOf(refused)).toMatchObject({ outcome: "failed", apiErrorStatus: 429 });
      const usage = JSON.parse(readFileSync(join(w.paths.usage, `${refused.runId}.json`), "utf8"));
      expect(usage).toMatchObject({ run_id: refused.runId, cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 });
      const ended = eventsOf(w).find((e) => e.kind === "run.ended" && e.run_id === refused.runId);
      expect(ended).toBeDefined();
      expect(ended!.payload).toMatchObject({ cost_usd: 0 });
      expect(fallback.model).toBe("claude-opus-5-5");
      expect(fallback.resume).toBeUndefined();
      expect(fallback.sessionId).not.toBe(runs[0]!.sessionId);
      expect(fallback.prompt).toContain("Question #100: For the maintainers.");
      expect(fallback.prompt).toContain("specs/065-<slug>/spec.md");
      expect(fallback.prompt).toContain("docs/decisions/0001-<slug>.md");
      expect(fallback.prompt).toContain("This run is not a conversation turn");
      expect(w.logs.filter((r) => r.kind === "quota-fallback")).toContainEqual(expect.objectContaining({ issue: 7, stage: "spec", from: "claude-fable-5-2", to: "claude-opus-5-5" }));
      const [claim] = await listClaims(w.paths);
      expect(claim!.state).toMatchObject({ attempt: 1, specRescues: 0, rescues: 0 });
      if (unavailable) {
        expect(claim!.state).toMatchObject({ stage: "waiting", resumeStage: "spec", answer: "Question #100: For the maintainers.", resumeSession: paused.session });
        expect(claim!.limit_wait).toBe(true);
        expect(claim!.state.history.filter((h) => /failed/.test(h))).toEqual([]);
      } else {
        expect(outcomeOf(fallback)).toMatchObject({ outcome: "ok", resultErrors: [] });
        expect(claim!.state.stage).toBe("verify");
      }
      expect(w.labels.has("abandoned")).toBe(false);
      expect(w.notifications.filter((n) => n.gate === "abandoned")).toEqual([]);
      expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    } finally { await telegram.close(); }
  }, 120_000);
});
