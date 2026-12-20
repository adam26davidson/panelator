import { describe, expect, it } from "vitest";
import { afterFallback, costBoundReached, promptTooLong, retryDecision } from "../src/runner/retry.ts";
import type { StageDefinition } from "../src/types.ts";

const base: StageDefinition = {
  name: "implement", kind: "agent", harness: "claude", model: "claude-sonnet-5-5", fallback: "openai/gpt-6.1-sol", tier: "standard",
  bounds: { timeout_min: 1, max_turns: 1, max_cost_usd: 1 }, permission: "no-prompt", worktree: "issue", profile: "from-issue", input: "stage-input", output: "implement-result", prompt: "",
};
const j429 = { outcome: "failed" as const, reason: "429", apiErrorStatus: 429, finalText: null };

describe("retryDecision (AC-25)", () => {
  it("falls back once on 429 within the cost limit, picking the harness from the model id", () => {
    expect(retryDecision(base, j429, 0.5, 1)).toEqual({ kind: "fallback", model: "openai/gpt-6.1-sol", harness: "pi" });
    expect(retryDecision({ ...base, fallback: "claude-opus-5-5" }, j429, 0.5, 1)).toEqual({ kind: "fallback", model: "claude-opus-5-5", harness: "claude" });
  });
  it("relaunches above the cost limit and postpones without a fallback (spec 344 AC-4)", () => {
    expect(retryDecision(base, j429, 1.5, 1)).toEqual({ kind: "relaunch", model: "openai/gpt-6.1-sol" });
    expect(retryDecision(base, j429, 1, 1)).toMatchObject({ kind: "fallback" });
    expect(retryDecision({ ...base, fallback: undefined }, j429, 0, 1)).toEqual({ kind: "postpone" });
  });
  it("does nothing on other failures", () => {
    expect(retryDecision(base, { ...j429, apiErrorStatus: 500 }, 0, 1)).toEqual({ kind: "none" });
    expect(retryDecision(base, { ...j429, outcome: "timeout" }, 0, 1)).toEqual({ kind: "none" });
  });
  it("postpones a strong-tier stage instead of downgrading", () => {
    expect(retryDecision({ ...base, name: "review", tier: "strong", fallback: undefined }, j429, 0, 1)).toEqual({ kind: "postpone" });
  });
  it("retries a strong-tier stage once on the model-limit fallback within the cost limit (spec 013 AC-9)", () => {
    const review = { ...base, name: "review" as const, tier: "strong" as const, fallback: undefined };
    expect(retryDecision(review, j429, 0.5, 1, "claude-opus-5-5")).toEqual({ kind: "fallback", model: "claude-opus-5-5", harness: "claude" });
    expect(retryDecision(review, j429, 0, 1, null)).toEqual({ kind: "postpone" });
  });
  it("relaunches a strong-tier stage over the cost limit when the model-limit fallback covers it (spec 190 AC-5)", () => {
    const review = { ...base, name: "review" as const, tier: "strong" as const, fallback: undefined };
    expect(retryDecision(review, j429, 1.5, 1, "claude-opus-5-5")).toEqual({ kind: "relaunch", model: "claude-opus-5-5" });
    expect(retryDecision(review, j429, 1.5, 1, null)).toEqual({ kind: "postpone" });
    expect(retryDecision(review, j429, 1, 1, "claude-opus-5-5")).toEqual({ kind: "fallback", model: "claude-opus-5-5", harness: "claude" });
    const check = { ...review, independent: true, fallback: "openai/gpt-6.1-sol" };
    expect(retryDecision(check, j429, 9, 1, "claude-opus-5-5")).toEqual({ kind: "fallback", model: "openai/gpt-6.1-sol", harness: "pi" });
  });
});

describe("independent strong-tier stages (AC-26)", () => {
  const check: StageDefinition = { ...base, name: "question-check", harness: "pi", model: "openai/gpt-6.1-sol", fallback: "claude-fable-5-2", tier: "strong", independent: true };
  it("fall back on 429 regardless of tier and cost", () => {
    expect(retryDecision(check, j429, 99, 1)).toEqual({ kind: "fallback", model: "claude-fable-5-2", harness: "claude" });
  });
  it("a non-independent strong stage still postpones", () => {
    expect(retryDecision({ ...check, independent: false }, j429, 99, 1)).toEqual({ kind: "postpone" });
    expect(retryDecision({ ...check, independent: undefined }, j429, 0, 1)).toEqual({ kind: "postpone" });
  });
  it("other failures of an independent stage do not fall back", () => {
    expect(retryDecision(check, { ...j429, apiErrorStatus: 500 }, 0, 1)).toEqual({ kind: "none" });
  });
  it("afterFallback postpones a stage of either tier whose fallback run hit 429, and does nothing otherwise", () => {
    expect(afterFallback(check, j429)).toEqual({ kind: "postpone" });
    expect(afterFallback(check, { ...j429, apiErrorStatus: 500 })).toEqual({ kind: "none" });
    expect(afterFallback(check, { outcome: "ok", reason: null, apiErrorStatus: null, finalText: "x" })).toEqual({ kind: "none" });
    expect(afterFallback(base, { ...j429, outcome: "bounds" })).toEqual({ kind: "none" });
  });
});

describe("promptTooLong (spec 181 AC-6)", () => {
  const j = (outcome: "ok" | "failed", reason: string | null) => ({ outcome, reason, apiErrorStatus: null, finalText: null });
  it("is true for a failed run whose reason starts with the harness's text", () => {
    expect(promptTooLong(j("failed", "Prompt is too long"))).toBe(true);
    expect(promptTooLong(j("failed", "Prompt is too long \u00b7 the request is ~1182119 tokens (limit 1000000)"))).toBe(true);
  });
  it("is false for another reason, no reason, or an ok run", () => {
    expect(promptTooLong(j("failed", "exit"))).toBe(false);
    expect(promptTooLong(j("failed", "the log said: Prompt is too long"))).toBe(false);
    expect(promptTooLong(j("failed", null))).toBe(false);
    expect(promptTooLong(j("ok", "Prompt is too long"))).toBe(false);
  });
});

describe("costBoundReached (spec 325 AC-4)", () => {
  it.each([
    ["bounds", "max budget reached", true],
    ["bounds", "max_turns", false],
    ["bounds", "max turns reached", false],
    ["bounds", "max budget reached; io: x", false],
    ["bounds", null, false],
    ["timeout", "max budget reached", false],
    ["failed", "max budget reached", false],
    ["ok", "max budget reached", false],
    ["ok", null, false],
  ] as const)("%s with %s is %s", (outcome, reason, expected) => {
    expect(costBoundReached({ outcome, reason, apiErrorStatus: null, finalText: null })).toBe(expected);
  });
});
