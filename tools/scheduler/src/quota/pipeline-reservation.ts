import { transition } from "../chain/machine.ts";
import type { ChainEvent, ChainState } from "../chain/types.ts";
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
  /** A persisted owed invocation (a held fallback or fresh run) that matches the current stage and attempt: it is what runs next. */
  pending?: { stage: string; attempt: number; model: string; harness: string } | null;
  /** The claim's persisted, not yet applied event: a paused claim with `answered`, a blocked one with `unblocked`. */
  pendingEvent?: { type: string } | null;
}

type Step = { stage: AgentStageName; pass?: "normal" | "security"; /** A rescue run: the rescue model, as `run` makes of a fix while a rescue is active on the issue branch. */ rescue?: boolean; /** After the current track's own work: a later track of the chain. */ later?: boolean };

const ENDED_STAGES = new Set<string>(["done", "released", "abandoned"]);

const harnessOf = (model: string): "claude" | "pi" => (model.includes("/") ? "pi" : "claude");

/**
 * Whether the stored sensitivity describes this PR's head: the verify that reads it for a head comes before the review of
 * that head, and an approval is bound to its head. In any other state `sensitive` may be an initial or previous head's value.
 */
const sensitivityCurrent = (s: ChainState, a: { normal: boolean } | null): boolean => s.stage === "review" || (s.stage === "waiting" && s.resumeStage === "review") || !!a?.normal;

const reviewPair = (s: ChainState, onThisPr: boolean): Step[] => {
  const known = onThisPr && s.pr !== null;
  const a = known && s.approvals && s.approvals.pr === s.pr!.number && s.approvals.head_sha === s.pr!.head_sha ? s.approvals : null;
  const out: Step[] = [];
  if (!a?.normal) out.push({ stage: "review", pass: "normal" });
  // Before the head's sensitivity is known the security pass is included; once known, the owed passes.
  const securityOwed = known && sensitivityCurrent(s, a) ? s.sensitive : true;
  if (securityOwed && !a?.security) out.push({ stage: "review", pass: "security" });
  return out;
};

/** The reviews still owed on the PR the chain is in review of: the pass it is in, the pass after it. */
function currentReviews(s: ChainState): Step[] {
  const all = reviewPair(s, true);
  if (s.securityPass) return all.filter((x) => x.pass === "security");
  return all;
}

const asLater = (steps: Step[]): Step[] => steps.map((x) => ({ ...x, later: true }));

const issueTrack = (s: ChainState, from: "plan" | "implement"): Step[] => [
  ...(from === "plan" ? [{ stage: "plan" as const }] : []),
  { stage: "implement" }, ...reviewPair(s, false),
];

/** The issue PR's work after a merged spec or design PR: `proceedToPlan` restores a parked PR (its fix, after a plan when a spec change is owed). */
const issueWork = (s: ChainState): Step[] => asLater(s.parkedPr
  ? [...(s.specChange ? [{ stage: "plan" as const }] : []), issueFix(s), ...reviewPair(s, false)]
  : issueTrack(s, "plan"));

/** A fix on the issue PR; a rescue on the issue branch comes back with it (`proceedToPlan`), so it runs on the rescue model. */
const issueFix = (s: ChainState): Step => (s.rescueOn === `issue-${s.issue}` ? { stage: "fix", rescue: true } : { stage: "fix" });

const specLike = (s: ChainState, own: AgentStageName): Step[] => [{ stage: own }, ...reviewPair(s, false)];

/** What follows the current track's PR: a known design track after a spec PR, then the issue PR's work. */
function afterTrack(s: ChainState): Step[] {
  if (s.track === "issue") return [];
  return [...(s.track === "spec" && s.designProblem ? asLater(specLike(s, "design")) : []), ...issueWork(s)];
}

/**
 * The state the chain's next invocation is read from: a waiting claim as its resume stage, and a claim holding an
 * already-persisted event as the state that event leads to (an answer resumes the asking stage, an unblock verifies again).
 */
export function effectiveState(s: ChainState, pendingEvent?: { type: string } | null): ChainState {
  if (s.stage === "waiting" && s.resumeStage) return { ...s, stage: s.resumeStage };
  if ((s.stage === "paused" && pendingEvent?.type === "answered") || (s.stage === "blocked" && pendingEvent?.type === "unblocked")) {
    // The machine's own pure transition says where the event leads (a recordable answer goes to spec record, not back to the
    // asking stage); the persisted event is not consumed.
    try {
      const next = transition(s, pendingEvent as ChainEvent).state;
      if (next.stage !== "paused" && next.stage !== "blocked" && !ENDED_STAGES.has(next.stage)) return next.stage === "waiting" && next.resumeStage ? { ...next, stage: next.resumeStage } : next;
    } catch { /* an event the machine cannot apply here: the asking-stage approximation below */ }
    if (s.stage === "paused" && s.askingStage) return { ...s, stage: s.askingStage as ChainState["stage"], question: null };
    if (s.stage === "blocked") return { ...s, stage: "verify" };
  }
  return s;
}

/** The path `machine.ts` routes the current state along, as steps (normal success only). */
export function remainingSteps(input: ChainState, pendingEvent?: { type: string } | null): Step[] {
  // A conversation turn is the current invocation; its persisted `next` state is where it settles.
  if (input.conversation) return [{ stage: input.conversation.asking }, ...remainingSteps({ ...input.conversation.next, conversation: null })];
  const s = effectiveState(input, pendingEvent);
  switch (s.stage) {
    case "claimed":
      if (s.specProblem) return [...specLike(s, "spec"), ...(s.designProblem ? specLike(s, "design") : []), ...issueWork(s)];
      if (s.designProblem) return s.pendingAnswer ? [...specLike(s, "spec"), ...specLike(s, "design"), ...issueWork(s)] : [...specLike(s, "design"), ...issueWork(s)];
      return s.pendingAnswer ? [...specLike(s, "spec"), ...issueWork(s)] : issueTrack(s, "plan");
    case "spec":
      return [...specLike(s, "spec"), ...(s.designProblem ? specLike(s, "design") : []), ...issueWork(s)];
    case "design": return [...specLike(s, "design"), ...issueWork(s)];
    // With a spec change owed, a plan leads to the fix on the existing PR, not to a new implement (machine.ts stageOk).
    case "plan": return s.specChange ? [{ stage: "plan" }, issueFix(s), ...reviewPair(s, false)] : issueTrack(s, "plan");
    case "implement": return issueTrack(s, "implement");
    case "fix": {
      const owed = s.track === "issue" ? s.specChange : null;
      // An unplanned spec change sends this fix to the plan and a second fix before the reviews.
      const again: Step[] = owed && !owed.planned ? [{ stage: "plan" }, issueFix(s)] : [];
      return [{ stage: "fix" }, ...again, ...reviewPair(s, true), ...afterTrack(s)];
    }
    case "verify": return [...reviewPair(s, true), ...afterTrack(s)];
    case "review": return [...currentReviews(s), ...afterTrack(s)];
    case "merge": return afterTrack(s);
    // The question check is an unfinished agent invocation; what its outcome leads to is not known.
    case "question-check": return [{ stage: "question-check" }];
    case "no-change-check": return [{ stage: "no-change-check" }];
    default: return [];
  }
}

export function remainingInvocations(i: InventoryInput): Invocation[] {
  const s = i.state;
  const steps = remainingSteps(s, i.pendingEvent);
  const out: Invocation[] = [];
  const stageNow = s.conversation ? s.conversation.asking : effectiveState(s, i.pendingEvent).stage;
  steps.forEach((st, idx) => {
    const base = i.stages[st.stage];
    if (!base) return;
    const isFirst = idx === 0 && st.stage === stageNow;
    // Today's definition overrides: a fix on the design PR runs on the design stage's model, tier, harness and fallback.
    const design = i.stages.design;
    let def: StageDefinition = !st.later && s.track === "design" && st.stage === "fix" && design
      ? { ...base, model: design.model, harness: design.harness, tier: design.tier, fallback: design.fallback, independent: design.independent } : base;
    let pinned: { model: string; harness: Harness } | null = null;
    if (st.rescue || (isFirst && s.rescueRun)) def = { ...def, model: i.rescueModel, harness: harnessOf(i.rescueModel), tier: "strong", fallback: undefined, independent: false };
    // A held, persisted invocation is the one that runs next, whatever the rescue or the stage definition would pick.
    if (isFirst && i.pending && i.pending.stage === stageNow && i.pending.attempt === s.attempt) pinned = { model: i.pending.model, harness: i.pending.harness as Harness };
    else if (isFirst && !s.rescueRun && s.resumeSession) pinned = { model: s.resumeSession.model, harness: s.resumeSession.harness as Harness };
    const to = pinned ?? i.route({ stage: st.stage, model: def.model, harness: def.harness, tier: def.tier, fallback: def.fallback, independent: def.independent });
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
    if (dropFlight && i.stage === dropFlight) { dropFlight = null; continue; }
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
