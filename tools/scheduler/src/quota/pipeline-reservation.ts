import type { ChainState } from "../chain/types.ts";
import type { AgentStageName, Harness, StageDefinition } from "../types.ts";

/**
 * Spec 370 AC-4: the remaining, identifiable normal-success work of a pipeline-stopping chain, as invocations, and its
 * estimate. Pure: no I/O, and the routing of a stage under today's limits is a parameter (no import of the quota book).
 */

export interface Invocation {
  stage: AgentStageName;
  /** `review` only: which pass. */
  pass?: "normal" | "security";
  model: string;
  harness: Harness;
  tier: StageDefinition["tier"];
  /** The invocation a live run of this claim is executing now. */
  current: boolean;
}

/** Where a launch of this definition goes under the book's current limits (today's routing; no window plan). */
export type Route = (req: { stage: AgentStageName; model: string; harness: Harness; tier: StageDefinition["tier"]; fallback?: string; independent?: boolean }) => { model: string; harness: Harness };

export interface InventoryInput {
  state: ChainState;
  /** The claim's `run_id`: a run executing now. */
  running: boolean;
  stages: Partial<Record<AgentStageName, StageDefinition>>;
  rescueModel: string;
  route: Route;
}

type Step = { stage: AgentStageName; pass?: "normal" | "security"; resumed?: boolean };

const reviewPair = (s: ChainState, onThisPr: boolean): Step[] => {
  const known = onThisPr && s.pr !== null;
  const a = known && s.approvals && s.approvals.pr === s.pr!.number && s.approvals.head_sha === s.pr!.head_sha ? s.approvals : null;
  const out: Step[] = [];
  if (!a?.normal) out.push({ stage: "review", pass: "normal" });
  // Before the diff is known the security pass is included; once sensitivity and approvals are known, the owed passes.
  const securityOwed = known && s.stage !== "plan" && s.stage !== "implement" && s.stage !== "claimed" ? s.sensitive : true;
  if (securityOwed && !a?.security) out.push({ stage: "review", pass: "security" });
  return out;
};

/** The reviews still owed on the PR the chain is in review of: the pass it is in, the pass after it. */
function currentReviews(s: ChainState): Step[] {
  const all = reviewPair(s, true);
  if (s.securityPass) return all.filter((x) => x.pass === "security");
  return all;
}

const issueTrack = (s: ChainState, from: "plan" | "implement"): Step[] => [
  ...(from === "plan" ? [{ stage: "plan" as const }] : []),
  { stage: "implement" }, ...reviewPair(s, false),
];

/** The path `machine.ts` routes the current state along, as steps (normal success only). */
export function remainingSteps(s: ChainState): Step[] {
  const stage = s.stage === "waiting" && s.resumeStage ? s.resumeStage : s.stage;
  const later = issueTrack(s, "plan");
  const specLike = (own: AgentStageName): Step[] => [{ stage: own }, ...reviewPair(s, false)];
  switch (stage) {
    case "claimed":
      if (s.specProblem) return [...specLike("spec"), ...(s.designProblem ? specLike("design") : []), ...later];
      if (s.designProblem) return s.pendingAnswer ? [...specLike("spec"), ...specLike("design"), ...later] : [...specLike("design"), ...later];
      return s.pendingAnswer ? [...specLike("spec"), ...later] : later;
    case "spec":
      return [...specLike("spec"), ...(s.designProblem ? specLike("design") : []), ...later];
    case "design": return [...specLike("design"), ...later];
    case "plan": return later;
    case "implement": return issueTrack(s, "implement");
    case "fix": return [{ stage: "fix" }, ...reviewPair(s, true), ...(s.track === "issue" ? [] : later)];
    case "verify": return [...reviewPair(s, true), ...(s.track === "issue" ? [] : later)];
    case "review": return [...currentReviews(s), ...(s.track === "issue" ? [] : later)];
    case "merge": return s.track === "issue" ? [] : later;
    default: return [];
  }
}

export function remainingInvocations(i: InventoryInput): Invocation[] {
  const s = i.state;
  const steps = remainingSteps(s);
  const out: Invocation[] = [];
  const stageNow = s.stage === "waiting" && s.resumeStage ? s.resumeStage : s.stage;
  steps.forEach((st, idx) => {
    const def = i.stages[st.stage];
    if (!def) return;
    const isFirst = idx === 0 && st.stage === stageNow;
    let model = def.model;
    if (st.stage === "fix" && s.rescueRun) model = i.rescueModel;
    else if (isFirst && s.resumeSession) model = s.resumeSession.model;
    const to = i.route({ stage: st.stage, model, harness: model === def.model ? def.harness : s.resumeSession?.harness ?? def.harness, tier: def.tier, fallback: def.fallback, independent: def.independent });
    out.push({ stage: st.stage, ...(st.pass ? { pass: st.pass } : {}), model: to.model, harness: to.harness, tier: def.tier, current: isFirst && i.running });
  });
  return out;
}

export interface Reservation {
  total: number;
  byModel: Record<string, number>;
  known: { key: string; usd: number }[];
  unknown: string[];
}

/**
 * Prices each Claude invocation at the highest of the last ten successful costs of its `stage|model`; a history-less
 * component is zero and named in `unknown`. `flightStages` holds the stages whose `issue:<n>|stage` flight is in the
 * book: exactly the current invocation of such a stage is removed, never a later review sharing the key.
 * `recorded` says a successful run of the current invocation is already kept, so it is not reserved twice.
 */
export function reservationFor(inv: Invocation[], costs: Record<string, number[]>, opts: { inFlightStage?: string | null; recordedStage?: { stage: AgentStageName; pass?: "normal" | "security" } | null } = {}): Reservation {
  const r: Reservation = { total: 0, byModel: {}, known: [], unknown: [] };
  let dropFlight = opts.inFlightStage ?? null;
  let dropRecorded = opts.recordedStage ?? null;
  for (const i of inv) {
    if (dropFlight && i.stage === dropFlight && i.current) { dropFlight = null; continue; }
    if (dropRecorded && i.stage === dropRecorded.stage && (dropRecorded.pass === undefined || dropRecorded.pass === i.pass)) { dropRecorded = null; continue; }
    if (i.harness !== "claude") continue;
    const key = `${i.stage}|${i.model}`;
    const c = costs[key];
    if (!c?.length) { if (!r.unknown.includes(key)) r.unknown.push(key); continue; }
    const usd = Math.max(...c);
    r.total += usd;
    r.byModel[i.model] = (r.byModel[i.model] ?? 0) + usd;
    r.known.push({ key: i.pass ? `${key}#${i.pass}` : key, usd });
  }
  return r;
}
