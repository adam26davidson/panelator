/** The `console-state` document (schemas/scheduler/console-state.json, spec 051 AC-2). */
export interface Question {
  question_comment_id: number;
  issue: number;
  kind: string;
  text: string;
  options: { label: string; cost: string; recommended: boolean }[];
  asked_at: string;
  status: "open" | "reminded" | "answered";
  answered_at?: string;
  reminded_at?: string;
  question_url: string;
  decision_url?: string;
  telegram_url?: string;
}
interface Stage {
  name: string;
  status: "done" | "running" | "pending" | "failed";
}
export interface Claim {
  issue: number;
  title: string;
  stage: string;
  stages: Stage[];
  model: string;
  started_at: string;
  elapsed_s: number;
  cost_usd: number;
  pr?: number;
}
interface Bucket {
  bucket: string;
  value: number | null;
  n: number;
}
export interface Metric {
  name: string;
  goal: string;
  unit: string;
  direction: "lower" | "higher";
  introduced: string;
  description: string;
  rationale: string;
  status: "active" | "replaced" | "retired";
  replaced_by?: string;
  overlap_days_left?: number;
  buckets: Bucket[];
}
export interface ActionEntry {
  id: string;
  at: string;
  agent: string;
  kind: string;
  args: Record<string, unknown>;
  why: string;
  status: "pending" | "applied" | "refused" | "failed" | "undone";
  reason?: string;
  undo: { kind: string; args: Record<string, unknown> } | null;
  undoes?: string;
}
export interface Agent {
  name: string;
  summary: string;
  last_run: { at: string; outcome: string } | null;
  next_run: string | null;
  cost_30d_usd: number;
  paused: boolean;
  paused_by: string | null;
}
export interface Parameter {
  name: string;
  type: "number" | "boolean" | "string" | "duration";
  value: unknown;
  mode: "auto" | "locked";
  min?: number;
  max?: number;
  description: string;
  at: string | null;
  set_by: string | null;
}
export interface ChangeEntry {
  id: number;
  kind: string;
  args: Record<string, unknown>;
  at: string;
  status: "pending" | "applied" | "refused";
  action_id?: string;
  reason?: string;
}
/** A pull request whose chain is blocked (spec 282 AC-2). */
export interface Blocked {
  issue: number;
  title: string;
  track: string;
  pr: number;
  since: string;
  kind: "main_green" | "paths" | "board";
  waits_on: string;
  blocks: number;
  /** Set once the block has ended and the chain waits for a slot. */
  ended_at?: string;
}
export interface ConsoleState {
  generated_at: string;
  /** owner/name of the repository, for links to issues and pull requests. */
  repo: string;
  tick_s: number;
  questions: Question[];
  current: Claim[];
  next_tick_at: string | null;
  up_next: { issue: number; title: string; class: string }[];
  tiles: {
    merged_per_week: number | null;
    issue_to_merge_days: number | null;
    rework_per_merge: number | null;
    aws: { actual_usd: number | null; forecast_usd: number | null; cap_usd: number | null };
  };
  metrics: { from: string; to: string; computed_at: string; metrics: Metric[] } | null;
  actions: ActionEntry[];
  agents: Agent[];
  parameters: Parameter[];
  changes: ChangeEntry[];
  /** Oldest block first; absent in a snapshot from before spec 282. */
  blocked?: Blocked[];
  /** What the scheduler cut to keep the snapshot under its byte bound (spec 219 AC-2); not rendered. */
  trimmed?: { questions: number; actions: number; changes: number; metrics: boolean };
  /** Spec 446: the last accepted hardware evidence and the state of the scheduler's last read; absent before a read. */
  hardware?: HardwareState;
}

// ---- spec 446: the hardware evidence document (schemas/scheduler/hardware-console-evidence.json) ----

type HwUnavailable = { status: "unavailable"; reason: string };
type Tri = boolean | "unknown";
export interface HwSummary {
  schema: "panelator-hardware-evidence";
  version: 5;
  generated_at: string;
  reported_wiring:
    | HwUnavailable
    | {
        status: "available";
        source: string;
        reported_on: string | null;
        age_days: number | null;
        freshness: string;
        devkit: string;
        connection: string;
        carrier_attached: Tri;
        panel_attached: Tri;
        optical_checks: string;
      };
  host_observation:
    | HwUnavailable
    | {
        status: "available";
        serial: string;
        freshness: string;
        latest: { observed_at: string; serial: string; age_s: number } | null;
        last_candidate: { observed_at: string; age_s: number } | null;
        rejected: number;
        other_host: number;
      };
  prototype:
    | HwUnavailable
    | {
        status: "available";
        revision: string;
        stage: string;
        checked_on: string | null;
        age_days: number | null;
        freshness: string;
        requirements: { user_soldering: Tri; placements_per_board: number | null; permitted_omissions: number | null };
        gates: Record<string, string>;
        gates_not_passed: number;
      };
  actions:
    | HwUnavailable
    | {
        status: "available";
        entries: {
          category: string;
          owner: string;
          state: string;
          due: string;
          overdue_days: number | null;
          attempt: string;
          reminder: string;
        }[];
        truncated: boolean;
      };
  units:
    | HwUnavailable
    | {
        status: "available";
        fabricated: number | null;
        assembled: number | null;
        received: number | null;
        installed: number | null;
      };
  order:
    | HwUnavailable
    | {
        status: "available";
        revision: string;
        attempts: number;
        replaced: number;
        current: {
          disposition: string;
          batch_label: string;
          fabrication: string;
          assembly: string;
          shipment: string;
          replaces_earlier: boolean;
          package: string;
          evidence: Record<string, string>;
          age_days: number | null;
          freshness: string;
        } | null;
      };
  reconciliation:
    | HwUnavailable
    | {
        status: "available";
        revision: string;
        checks: Record<string, { state: string; reasons: string[] }>;
        open_checks: number;
        counts: Record<string, number | null>;
        age_days: number | null;
        freshness: string;
      };
  acceptance:
    | HwUnavailable
    | {
        status: "available";
        revision: string;
        other_attempts: number;
        current: {
          registered: number;
          assembled: number;
          bare: number;
          assigned: Record<string, number>;
          rig_panel: Tri;
          reworked: number;
          checks: Record<string, Record<string, number>>;
          passing_units: number;
          supports: { fit_and_polarity: boolean; electrical_validation: boolean; optical_validation: boolean };
          qualification: string;
          accepted_passing: number;
          evidence_after_acceptance: boolean;
          age_days: number | null;
          freshness: string;
        } | null;
        readiness: Record<string, string>;
        open_gates: number;
      };
  conflicts: string[];
  issues: { section: string; code: string; count: number }[];
}
export interface HwEvidence {
  schema: "panelator-hardware-console";
  version: 1;
  summary: HwSummary;
  observations: { observed_at: string; serial: string }[];
}
type HwRead = { state: "ok"; at: string } | { state: "failed"; at: string; reason: string };
export interface HardwareState {
  read: HwRead;
  evidence: HwEvidence | null;
}

/** `GET /state`: the latest snapshot and its age (spec 051 AC-6). */
export interface StateResponse {
  login?: string;
  snapshot: ConsoleState | null;
  received_at: string | null;
  age_s: number | null;
}
export interface SentChange {
  id: number;
  kind: string;
  args: Record<string, unknown>;
  at: string;
}
