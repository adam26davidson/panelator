export type Harness = "claude" | "pi" | "fake";
export const ASTRA = "openai/gpt-6.3-astra";
export const STRONG_OPENAI_FALLBACK = "openai/gpt-6.1-sol";
export type Tier = "strong" | "standard";
export type AgentStageName = "plan" | "implement" | "review" | "fix" | "spec" | "design" | "question-check" | "no-change-check";
export type StageName = AgentStageName | "verify" | "merge";

export interface Bounds {
  timeout_min: number;
  max_turns: number;
  max_cost_usd: number;
}

export function isBounds(x: unknown): x is Bounds {
  if (typeof x !== "object" || x === null) return false;
  const b = x as Record<string, unknown>;
  return (
    typeof b.timeout_min === "number" &&
    typeof b.max_turns === "number" &&
    typeof b.max_cost_usd === "number"
  );
}

export interface StageDefinition {
  name: AgentStageName;
  kind: "agent";
  harness: Exclude<Harness, "fake">;
  model: string;
  fallback?: string;
  /** AC-26: an independent stage may name a fallback even on the strong tier. */
  independent?: boolean;
  tier: Tier;
  effort?: string;
  bounds: Bounds;
  permission: "no-prompt";
  worktree: "issue" | "fresh";
  profile: "from-issue" | "none" | string;
  input: string;
  output: string;
  prompt: string;
}

export interface StandingDefinition extends Omit<StageDefinition, "name" | "kind" | "worktree"> {
  name: string;
  kind: "standing";
  trigger: { schedule?: string; events?: string[]; min_events?: number; min_interval?: string };
  worktree: "fresh" | "none";
  actions: string[];
  credentials?: string[];
}
export type AgentDefinition = StageDefinition | StandingDefinition;

/** A labelling event from the issue timeline, oldest first. */
export interface LabelEvent {
  label: string;
  actor: string;
  action: "labeled" | "unlabeled";
  at: string;
}

export interface IssueData {
  number: number;
  title: string;
  author: string;
  body: string;
  labels: string[];
  labelEvents: LabelEvent[];
  createdAt: string;
  /** Set by the GitHub client on every listing; absent on the literals gates build from a claim. */
  state?: "open" | "closed";
  /** Spec 168 AC-5: the assignees' logins. Set by the GitHub client on every listing; absent on the literals gates build from a claim. */
  assignees?: string[];
}

export type SpecMode = "write" | "answer" | "revise" | "decide" | "record" | "withdraw";
export type AskingStage = "plan" | "implement" | "review" | "fix" | "spec" | "design" | "verify";

export interface Question {
  kind: "product" | "technical" | "capability" | "other";
  question: string;
  options: { label: string; cost: string }[];
  recommendation: string;
  /** C2: the question answers the maintainer's reply, which asked something back; `reply_quote` quotes that part of it. */
  follow_up?: boolean;
  reply_quote?: string;
  /** C3: in decide mode, a blocker other than the one sent back to decide. */
  new_blocker?: boolean;
  /** Spec 121 AC-2: asks to change a recorded maintainer decision; set by the scheduler from the question check only. */
  protected_change?: boolean;
  /** Spec 030 AC-6, spec 067: the request of a credential, funds or first-contact question; every field but `type` may be missing. */
  request?: Request;
}

/** Spec 030 AC-6: the fields of each type are optional here so that an incomplete request is representable (spec 067 AC-1). */
export type Request =
  | { type: "credential"; name?: string; provider?: string; access?: string[]; setup?: string[] }
  | { type: "funds"; amount_usd?: number; purpose?: string; charter_goal?: string }
  | { type: "first_contact"; party?: string; channel?: string; why?: string; message?: string };

/** T4: a product or technical answer not yet on main, kept in the escalation ledger until it is recorded there. */
export interface PendingAnswer {
  ids: number[];
  kind: "product" | "technical";
  text: string;
}

/** A plan, implement or fix result that carries only an escalation (AC-17). Never of kind "other". */
export interface ConversationResult {
  conversation:'settled';
  decision:string;
  findings?:Finding[];
}

export interface EscalationOnly {
  escalation: Question;
  findings?: Finding[];
}

/** Spec 393 AC-1: a stage's claim that an issue needs no change; `issue_quote` goes with `closing_condition` only. */
export interface NoChangeClaim {
  ground: "closing_condition" | "on_main";
  reason: string;
  issue_quote?: string;
  evidence: { path: string; shows: string }[];
  merged_prs?: number[];
}

/** Spec 393 AC-4: the independent check's verdict on a claim. */
export interface NoChangeCheckResult {
  verdict: "confirm" | "refuse" | "withdraw";
  reasoning: string;
  findings?: Finding[];
}

/** Spec 393 AC-1: the result that holds only `verdict`, `no_change` and `findings`. */
export interface NoChangeResult {
  verdict: "no_change";
  no_change: NoChangeClaim;
  findings?: Finding[];
}

export interface SpecResult {
  /** Spec 200 AC-3: `correction` names the landed spec the issue corrects, with no PR. Spec 393: `no_change` claims the issue needs no change. */
  verdict: "revised" | "question" | "correction" | "no_change" | "withdrawn";
  no_change?: NoChangeClaim;
  spec_path?: string;
  pr_number?: number;
  head_sha?: string;
  question?: Question;
  findings?: Finding[];
}

export interface DesignScreen {
  name: string;
  stories: string[];
  renders: string[];
}

export interface DesignResult {
  verdict: "designed" | "question";
  spec_path?: string;
  pr_number?: number;
  head_sha?: string;
  screens?: DesignScreen[];
  question?: Question;
  findings?: Finding[];
}

export interface QuestionCheckResult {
  verdict: "send" | "decide_yourself" | "incomplete";
  reasoning: string;
  /** C10: on `send`, the question as the strong-tier check words it for the maintainer. */
  question?: Question;
  /** Spec 121 AC-1: on `send`, the question asks to change a recorded maintainer decision. */
  protected_change?: boolean;
  findings?: Finding[];
}

export interface PlanTask {
  id: string;
  description: string;
  files: string[];
}

export interface NonWaitingPlanResult {
  /** Spec 200 AC-5: `spec_first` refuses the correction track, with `reason` and without `domain` or `tasks`. */
  verdict: "ready" | "spec_gap" | "spec_first";
  domain: string;
  tasks: PlanTask[];
  reason?: string;
  questions?: string[];
  escalation?: Question;
  findings?: Finding[];
}

/** A wait is not an executable plan and carries no profile or task scope. */
export interface WaitingPlanResult {
  verdict: "waiting";
  waits_for: number[];
  reason: string;
  findings?: Finding[];
  escalation?: never;
}

export type PlanResult = NonWaitingPlanResult | WaitingPlanResult;
export type PlanOutcome = PlanResult | NoChangeResult | EscalationOnly;

/** Spec 406 AC-1: one dispatched run of the hil workflow the result asks the scheduler to make on its head. */
export interface BoardRun {
  mode: "interp" | "aot";
  scene: string;
  budget_us?: string;
}

export interface ImplementResult {
  pr_number: number;
  head_sha: string;
  tasks_done: string[];
  /** Spec 406 AC-1. */
  board_runs?: BoardRun[];
  escalation?: Question;
  findings?: Finding[];
}

export type ImplementOutcome = ImplementResult | EscalationOnly;

export interface ReviewFinding {
  criterion: string;
  file: string;
  line: number;
  scenario: string;
}

/** Spec 228 AC-1, AC-2: one entry of a review's per-criterion record. */
export interface CriterionEntry {
  criterion: string;
  judged: "met" | "not_met" | "not_applicable";
  evidence: string[];
  carried: boolean;
}

export interface ReviewResult {
  verdict: "approve" | "changes_requested" | "escalate";
  findings_on_pr: ReviewFinding[];
  declined_to_judge: string[];
  criteria?: CriterionEntry[];
  earlier_findings?: { finding: number; settled: boolean }[];
  escalation?: Question;
  /** Spec 353 AC-1: the units of the issue's own spec that must change; only on an escalation of kind `other`. */
  spec_change?: string[];
  findings?: Finding[];
}

export interface FixResult {
  head_sha: string;
  addressed: number[];
  /** Spec 060 AC-5: the failure's cause lies outside the PR's scope; `paths` are the files whose change would clear it. */
  out_of_scope?: { cause: string; paths: string[] };
  /** Spec 071 AC-5: the spec's new path when this fix moved it. */
  spec_path?: string;
  /** Spec 406 AC-1. */
  board_runs?: BoardRun[];
  escalation?: Question;
  findings?: Finding[];
}

export type FixOutcome = FixResult | EscalationOnly;

export interface Finding {
  what: string;
  where: string;
  evidence: string;
  suspected_cause?: string;
  noticed_how: string;
  security?: boolean;
  stops_pipeline?: boolean;
}

export interface Profile {
  name: string;
  dir: string;
  skillsDir: string;
  instructions: string;
  tools: string[];
  credentials?: string[];
  reviewCriteria?: string;
}
