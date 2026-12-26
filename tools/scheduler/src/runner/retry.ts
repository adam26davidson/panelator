import type { Judgement } from "../adapters/types.ts";
import type { Harness, StageDefinition } from "../types.ts";

export type RetryDecision = { kind: "none" } | { kind: "fallback"; model: string; harness: Harness } | { kind: "postpone" } | { kind: "relaunch"; model: string };

export function harnessForModel(model: string): Harness {
  return model.includes("/") ? "pi" : "claude";
}

export function rateLimited(judgement: Judgement): boolean {
  return judgement.outcome === "failed" && judgement.apiErrorStatus === 429;
}

/** Spec 181 AC-6: the harness refused the request before any turn, so the same input would be refused again. */
export function promptTooLong(judgement: Judgement): boolean {
  return judgement.outcome === "failed" && judgement.reason !== null && judgement.reason.startsWith("Prompt is too long");
}

/** Spec 325 AC-4: the run spent its cost bound, so the same work under the same bound is not run again. */
export function costBoundReached(judgement: Judgement): boolean {
  return judgement.outcome === "bounds" && judgement.reason === "max budget reached";
}

/**
 * AC-25 (as amended by spec 491 AC-3): the cost-capped fallback applies on 429 only. A strong-tier stage is
 * postponed unless `modelLimitFallback` gives a model: the Claude fallback model under a model limit, or the
 * stage's approved OpenAI peer under any limit (spec 491 AC-1; spec 013 AC-9 as amended).
 * AC-26: an independent stage with a fallback falls back on 429 regardless of tier and cost.
 * Spec 190 AC-5: the cost cap governs only that in-run retry; over the cap the stage is `relaunch`ed, that is
 * postponed to the next tick so the launch decision moves it to the fallback model.
 */
export function retryDecision(def: StageDefinition, judgement: Judgement, costSoFar: number, retryCostLimit: number, modelLimitFallback: string | null = null): RetryDecision {
  if (!rateLimited(judgement)) return { kind: "none" };
  if (def.independent && def.fallback) return { kind: "fallback", model: def.fallback, harness: harnessForModel(def.fallback) };
  if (def.tier === "strong") {
    if (modelLimitFallback) {
      if (costSoFar <= retryCostLimit) return { kind: "fallback", model: modelLimitFallback, harness: harnessForModel(modelLimitFallback) };
      return { kind: "relaunch", model: modelLimitFallback };
    }
    return { kind: "postpone" };
  }
  // Spec 344 AC-4: a limit never fails a stage: without a fallback it waits, over the cap the next tick decides.
  if (!def.fallback) return { kind: "postpone" };
  if (costSoFar > retryCostLimit) return { kind: "relaunch", model: def.fallback };
  return { kind: "fallback", model: def.fallback, harness: harnessForModel(def.fallback) };
}

/** AC-26, spec 344 AC-4: a stage of either tier whose fallback run was also rate-limited is postponed. */
export function afterFallback(_def: StageDefinition, judgement: Judgement): { kind: "postpone" } | { kind: "none" } {
  return rateLimited(judgement) ? { kind: "postpone" } : { kind: "none" };
}
