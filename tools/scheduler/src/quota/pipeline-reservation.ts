// Spec 370 AC-4, AC-5: the agent runs a pipeline-stopping chain still owes on its normal-success path, and what the
// cost histories say they may cost. Pure: it reads the chain state and the stage definitions, and writes nothing. It
// is recomputed at every decision; it is no spend debit and no durable allocation.
import type { ChainState } from "../chain/types.ts";
import type { AgentStageName, StageDefinition } from "../types.ts";

/** One owed invocation. `pass` tells the two reviews of a sensitive diff apart: they share a cost-history key. */
export interface OwedInvocation { stage: AgentStageName; model: string; harness: string; pass?: "normal" | "security" }
export interface StopperInventory { issue: number; invocations: OwedInvocation[] }
export interface ReservationComponent { issue: number; stage: string; model: string; pass?: "normal" | "security"; usd?: number }
export interface ReservationEstimate {
  /** Dollars reserved: the known components' sum. */
  total: number;
  known: ReservationComponent[];
  /** Owed Claude invocations with no cost history: they reserve nothing, and are named (AC-4). */
  unknown: ReservationComponent[];
  /** `known` grouped by decided model, for spec 363's projected mix. */
  byModel: Record<string, number>;
}

type Defs = Record<string, Pick<StageDefinition, "model" | "harness">>;
const AGENT_STAGES = ["plan", "implement", "review", "fix", "spec", "design", "question-check"];

/**
 * The owed invocations of one stopper, in order. The current unfinished agent stage, the reviews its current PR still
 * needs, and the known later tracks through the issue PR. No hypothetical fix, rescue, re-review, question or spec
 * revision; verify and merge launch no agent; a kept successful run awaiting its result owes no second run.
 * `kept`: the claim holds such a run for its current stage.
 */
export function remainingInvocations(state: ChainState, defs: Defs, opts: { rescueModel?: string; kept?: boolean } = {}): OwedInvocation[] {
  const stage = state.stage === "waiting" ? state.resumeStage : state.stage;
  if (stage === null || ["done", "released", "paused", "blocked", "abandoned"].includes(stage)) return [];
  const out: OwedInvocation[] = [];
  const add = (s: AgentStageName, pass?: "normal" | "security", current = false): void => {
    // Spec 029: a design track's fix runs on the design stage's model.
    const def = s === "fix" && state.track === "design" && current ? defs.design ?? defs[s] : defs[s];
    if (!def) return;
    // The current run keeps a resumable session's model, and a rescue runs on the rescue model.
    const resumed = current && !state.rescueRun && state.resumeSession ? state.resumeSession : null;
    const model = current && state.rescueRun && opts.rescueModel ? opts.rescueModel : resumed?.model ?? def.model;
    const harness = model === def.model ? def.harness : resumed ? resumed.harness : model.includes("/") ? "pi" : "claude";
    out.push({ stage: s, model, harness, ...(pass ? { pass } : {}) });
  };
  /** The reviews the current PR still owes. `known`: its sensitivity and approvals are those of the head under review. */
  const reviews = (known: boolean): void => {
    const ok = known && state.pr && state.approvals && state.approvals.pr === state.pr.number && state.approvals.head_sha === state.pr.head_sha ? state.approvals : null;
    const inReview = stage === "review";
    if (!ok?.normal && !(inReview && state.securityPass)) add("review", "normal", inReview && !opts.kept);
    // Before the diff is known its security pass is included; afterwards the actual owed pass (AC-4).
    if ((known ? state.sensitive : true) && !ok?.security) add("review", "security", inReview && state.securityPass && !opts.kept);
  };
  const current = (s: AgentStageName): void => { if (!opts.kept) add(s, undefined, true); };
  /** The issue PR's track from its start: plan, implement and both reviews of a diff not yet known. */
  const issueTrack = (from: "plan" | "implement" | "reviews"): void => {
    if (from === "plan") add("plan");
    if (from !== "reviews") add("implement");
    add("review", "normal");
    add("review", "security");
  };
  if (stage === "question-check") {
    // The check itself is owed; the stage it answers for is not known to be rerun.
    current("question-check");
    return out;
  }
  if (state.track === "spec" || state.track === "design") {
    if (stage === "spec" || stage === "design") { current(stage); reviews(false); }
    else if (stage === "fix") { current("fix"); reviews(false); }
    else if (stage === "review") { if (opts.kept) { if (!state.securityPass && state.sensitive) add("review", "security"); } else reviews(true); }
    else if (stage === "verify") reviews(state.pr !== null);
    // The design track's own work is included only while the chain is on it; the issue PR follows either track.
    issueTrack("plan");
    return out;
  }
  if (stage === "claimed" || stage === "plan") {
    if (stage === "plan" && !opts.kept) add("plan", undefined, true);
    else if (stage === "claimed") add("plan");
    issueTrack("implement");
  } else if (stage === "implement") {
    current("implement");
    issueTrack("reviews");
  } else if (stage === "fix") {
    current("fix");
    reviews(false);
  } else if (stage === "review") {
    if (opts.kept) { if (!state.securityPass && state.sensitive) add("review", "security"); } else reviews(true);
  } else if (stage === "verify") {
    reviews(state.pr !== null);
  } else if (AGENT_STAGES.includes(stage)) {
    current(stage as AgentStageName);
  }
  // merge: no agent cost.
  return out;
}

/**
 * The dollars the stoppers' owed work reserves: for each Claude invocation the highest of its stage and model's kept
 * costs (spec 289 AC-2). A stopper's invocation already in flight (`issue:<n>|<stage>`) is in the in-flight sum, so
 * exactly one owed invocation of that stage leaves its inventory: the first, which is its current one (AC-5).
 */
export function estimateReservation(costs: Record<string, number[] | undefined>, inFlight: Record<string, unknown>, stoppers: StopperInventory[]): ReservationEstimate {
  const est: ReservationEstimate = { total: 0, known: [], unknown: [], byModel: {} };
  for (const s of stoppers) {
    const flying = new Set(Object.keys(inFlight).filter((k) => k.startsWith(`issue:${s.issue}|`)).map((k) => k.slice(k.indexOf("|") + 1)));
    for (const inv of s.invocations) {
      if (inv.harness !== "claude") continue;
      if (flying.delete(inv.stage)) continue;
      const c = costs[`${inv.stage}|${inv.model}`];
      const part = { issue: s.issue, stage: inv.stage, model: inv.model, ...(inv.pass ? { pass: inv.pass } : {}) };
      if (!c?.length) { est.unknown.push(part); continue; }
      const usd = Math.max(...c);
      est.known.push({ ...part, usd });
      est.total += usd;
      est.byModel[inv.model] = (est.byModel[inv.model] ?? 0) + usd;
    }
  }
  return est;
}
