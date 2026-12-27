import type { Blocked, ConsoleState, Metric, Waiting } from "../src/shared/api/types.ts";
import recoveryDocuments from "./recovery-documents.json" with { type: "json" };

export const NOW = Date.parse("2026-11-22T10:45:00Z");

const monday = (back: number) =>
  new Date(Date.parse("2026-11-16T00:00:00Z") - back * 7 * 86_400_000).toISOString().slice(0, 10);

const buckets = (values: (number | null)[]) =>
  values.map((value, i) => ({ bucket: monday(values.length - 1 - i), value, n: value === null ? 0 : 3 }));

const metric = (over: Partial<Metric> & Pick<Metric, "name" | "unit" | "goal">, values: (number | null)[]): Metric => ({
  direction: "higher",
  introduced: "2026-09-01",
  description: `${over.name} description`,
  rationale: "because",
  status: "active",
  buckets: buckets(values),
  ...over,
});

const metrics: Metric[] = [
  metric({ name: "merged_per_week", unit: "PRs", goal: "delivery" }, [3, 4, null, 5, 6, 4, 7, 8, 6, 9, 7, 9, 2]),
  metric({ name: "issue_to_merge_days", unit: "days", goal: "speed", direction: "lower" }, [
    5.1,
    4.6,
    null,
    4.2,
    3.9,
    4.4,
    3.1,
    2.9,
    3.3,
    2.6,
    2.8,
    2.4,
    1,
  ]),
  metric({ name: "rework_per_merge", unit: "fix rounds", goal: "quality", direction: "lower" }, [
    1.1,
    0.9,
    null,
    0.8,
    0.7,
    0.9,
    0.6,
    0.5,
    0.6,
    0.4,
    0.5,
    0.3,
    0.1,
  ]),
  metric(
    {
      name: "claude_cost_per_merge_usd",
      unit: "USD",
      goal: "spend",
      direction: "lower",
      status: "replaced",
      replaced_by: "cost_per_merge_usd",
      overlap_days_left: 23,
    },
    [5.8, 5.2, null, 6.1, 5, 5.4, 4.7, 4.4, 4.5, 3.9, 4.3, 3.6, 3],
  ),
  metric({ name: "cost_per_merge_usd", unit: "USD", goal: "spend", direction: "lower", introduced: "2026-10-13" }, [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    4.9,
    4.2,
    4.6,
    3.8,
    3,
  ]),
];

export const snapshot: ConsoleState = {
  generated_at: new Date(NOW - 18_000).toISOString(),
  repo: "adam26davidson/panelator",
  tick_s: 45,
  questions: [
    {
      question_comment_id: 3012,
      issue: 112,
      kind: "product",
      text: "Should a widget fetch from any HTTPS host?",
      options: [
        { label: "Any HTTPS host", cost: "small", recommended: true },
        { label: "Only manifest hosts", cost: "small", recommended: false },
      ],
      asked_at: new Date(NOW - 2 * 3600_000).toISOString(),
      status: "open",
      question_url: "https://github.com/adam26davidson/panelator/issues/112#issuecomment-3012",
      telegram_url: "https://t.me/panel_bot",
    },
    {
      question_comment_id: 2987,
      issue: 101,
      kind: "capability",
      text: "Create the OAuth app and reply with the client id.",
      options: [{ label: "Reply with the client id", cost: "small", recommended: true }],
      asked_at: new Date(NOW - 2 * 86_400_000).toISOString(),
      status: "reminded",
      question_url: "https://github.com/adam26davidson/panelator/issues/101#issuecomment-2987",
      telegram_url: "https://t.me/panel_bot",
    },
    {
      question_comment_id: 2951,
      issue: 94,
      kind: "technical",
      text: "Store events in SQLite or DynamoDB?",
      options: [],
      asked_at: new Date(NOW - 5 * 86_400_000).toISOString(),
      status: "answered",
      answered_at: new Date(NOW - 4 * 86_400_000).toISOString(),
      question_url: "https://github.com/adam26davidson/panelator/issues/94#issuecomment-2951",
      decision_url: "https://github.com/adam26davidson/panelator/issues/94#issuecomment-2952",
    },
  ],
  current: [
    {
      issue: 97,
      title: "Event store retention and compaction",
      stage: "implement",
      model: "claude-opus-5-5",
      started_at: new Date(NOW - 42 * 60_000).toISOString(),
      elapsed_s: 42 * 60,
      cost_usd: 3.18,
      pr: 205,
      stages: ["plan", "implement", "verify", "review", "fix", "merge"].map((name, i) => ({
        name,
        status: i === 0 ? "done" : i === 1 ? "running" : "pending",
      })) as never,
    },
    {
      issue: 101,
      title: "Specify and build the maintainer console",
      stage: "design",
      model: "claude-opus-5-5",
      started_at: new Date(NOW - 12 * 60_000).toISOString(),
      elapsed_s: 12 * 60,
      cost_usd: 0.41,
      stages: [{ name: "design", status: "running" }],
    },
  ],
  next_tick_at: null,
  up_next: [
    { issue: 118, title: "Widget host allowlist", class: "product" },
    { issue: 109, title: "Firmware: reconnect Wi-Fi", class: "product" },
    { issue: 104, title: "Standing agent for dependency updates", class: "tooling" },
    { issue: 99, title: "Telegram reminders respect quiet hours", class: "tooling" },
  ],
  tiles: {
    merged_per_week: 9,
    issue_to_merge_days: 2.4,
    rework_per_merge: 0.3,
    aws: { actual_usd: 0.84, forecast_usd: 1.9, cap_usd: 5 },
  },
  metrics: { from: "2026-08-24T00:00:00Z", to: "2026-11-22T00:00:00Z", computed_at: "2026-11-22T10:00:00Z", metrics },
  actions: [
    {
      id: "a-0193",
      at: "2026-11-22T09:14:00Z",
      agent: "action-audit",
      kind: "set_parameter",
      args: { name: "slots", value: 2 },
      why: "Queue has held 6+ ready issues for 3 days.",
      status: "applied",
      undo: { kind: "set_parameter", args: { name: "slots", value: 1 } },
    },
    {
      id: "a-0192",
      at: "2026-11-22T07:02:00Z",
      agent: "findings-filer",
      kind: "pause_agent",
      args: { name: "reflection" },
      why: "Its last 3 runs failed on a missing report.",
      status: "applied",
      undo: { kind: "resume_agent", args: { name: "reflection" } },
    },
    {
      id: "a-0191",
      at: "2026-11-21T22:40:00Z",
      agent: "maintainer",
      kind: "set_parameter",
      args: { name: "standing.event_debounce", value: "2h" },
      why: "Set from the console (change 41).",
      status: "applied",
      undo: null,
    },
    {
      id: "a-0190",
      at: "2026-11-21T18:05:00Z",
      agent: "action-audit",
      kind: "set_parameter",
      args: { name: "system_work_share", value: 0.7 },
      why: "Two product issues waited longer than any system issue.",
      status: "undone",
      undo: null,
    },
    {
      id: "a-0189",
      at: "2026-11-20T11:30:00Z",
      agent: "action-audit",
      kind: "set_parameter",
      args: { name: "aws_cap_usd", value: 3 },
      why: "Spec 051 needs hosting.",
      status: "refused",
      reason: "aws_cap_usd is locked: only the maintainer can change it.",
      undo: null,
    },
  ],
  agents: [
    {
      name: "findings-filer",
      summary: "Standing agent",
      last_run: { at: "2026-11-22T10:02:00Z", outcome: "ok" },
      next_run: "2026-11-22T16:02:00Z",
      cost_30d_usd: 4.12,
      paused: false,
      paused_by: null,
    },
    {
      name: "reflection",
      summary: "Standing agent",
      last_run: { at: "2026-11-03T08:00:00Z", outcome: "failed" },
      next_run: null,
      cost_30d_usd: 0.96,
      paused: true,
      paused_by: "findings-filer",
    },
    {
      name: "dependency-watch",
      summary: "Standing agent",
      last_run: { at: "2026-11-01T09:00:00Z", outcome: "ok" },
      next_run: null,
      cost_30d_usd: 0.22,
      paused: true,
      paused_by: "maintainer",
    },
  ],
  parameters: [
    {
      name: "aws_cap_usd",
      type: "number",
      value: 0,
      mode: "locked",
      min: 0,
      description: "Maximum AWS spend per month in USD.",
      at: "2026-10-15T00:00:00Z",
      set_by: "maintainer",
    },
    {
      name: "slots",
      type: "number",
      value: 2,
      mode: "auto",
      min: 1,
      max: 4,
      description: "Concurrent runs.",
      at: "2026-11-22T09:14:00Z",
      set_by: "action-audit",
    },
    {
      name: "standing.event_debounce",
      type: "duration",
      value: "2h",
      mode: "auto",
      description: "How long a queued finding waits.",
      at: null,
      set_by: null,
    },
    {
      name: "first_contact_needs_approval",
      type: "boolean",
      value: true,
      mode: "locked",
      description: "Require approval for first contact.",
      at: "2026-10-15T00:00:00Z",
      set_by: "maintainer",
    },
  ],
  changes: [],
};

/** Idle system, no questions, no report, the cap at 0, nothing recorded. */
export const emptySnapshot: ConsoleState = {
  ...snapshot,
  questions: [],
  current: [],
  next_tick_at: new Date(NOW + 60_000).toISOString(),
  up_next: [],
  tiles: {
    merged_per_week: null,
    issue_to_merge_days: null,
    rework_per_merge: null,
    aws: { actual_usd: 0, forecast_usd: 0, cap_usd: 0 },
  },
  metrics: null,
  actions: [],
  agents: [],
  parameters: [],
};

type Status = ConsoleState["current"][number]["stages"][number]["status"];
/** The snapshot with its large claim at `stage` and the six statuses given, in the stage list's order (spec 221). */
const withStages = (stage: string, statuses: Status[], pr: number | null = 205): ConsoleState => {
  const [first, ...rest] = snapshot.current;
  const { pr: _pr, ...claim } = first;
  return {
    ...snapshot,
    current: [
      {
        ...claim,
        stage,
        ...(pr === null ? {} : { pr }),
        stages: ["plan", "implement", "verify", "review", "fix", "merge"].map((name, i) => ({
          name,
          status: statuses[i],
        })),
      },
      ...rest,
    ],
  };
};

/** Spec 221 AC-4: a red verify sent the chain to fix; review has not run. */
export const fixAfterRedVerify = withStages("fix", ["done", "done", "failed", "pending", "running", "pending"]);
/** Spec 221 AC-1's fifth row: a pending fix before a running merge. */
export const mergeAfterFix = withStages("merge", ["done", "done", "done", "done", "pending", "running"]);
/** Spec 221 AC-5: a question check whose asking stage the claim does not record; no stage is running, no PR yet. */
export const noRunningStage = withStages(
  "question-check",
  ["pending", "pending", "pending", "pending", "pending", "pending"],
  null,
);

/** Spec 369 AC-3: implement failed (the longest name with a bold mark) before a running fix. */
export const implementFailed = withStages("fix", ["done", "failed", "pending", "pending", "running", "pending"]);
/** Spec 369 AC-3: implement still pending (the longest name unmarked) behind a running plan. */
export const implementPending = withStages("plan", ["running", "pending", "pending", "pending", "pending", "pending"]);
/** Spec 369 AC-3: a one-stage spec claim with no PR yet. */
export const oneStage: ConsoleState = {
  ...snapshot,
  current: [
    {
      ...(({ pr: _pr, ...c }) => c)(snapshot.current[1]),
      stage: "spec",
      stages: [{ name: "spec", status: "running" }],
    },
  ],
};

const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

/** Spec 314 AC-6: a path of 120 characters without a space. */
export const LONG_PATH =
  "tools/scheduler/test/fixtures/console/blocked-pull-requests/snapshots/paths-block-ended-while-all-slots-are-in-use.jsonl";

const checkBlock: Blocked = {
  issue: 92,
  title: "Keep the last good widget frame",
  track: "spec",
  pr: 192,
  since: at(180),
  kind: "main_green",
  waits_on: "test",
  blocks: 2,
};
const pathsBlock: Blocked = {
  issue: 95,
  title: "Record why a block ended",
  track: "issue",
  pr: 196,
  since: at(123),
  kind: "paths",
  waits_on: [
    "tools/scheduler/src/console/state.ts",
    LONG_PATH,
    "tools/scheduler/test/console/blocked-records.test.ts",
  ].join(", "),
  blocks: 1,
};
const boardBlock: Blocked = {
  issue: 103,
  title: "Retry Wi-Fi after a timeout",
  track: "design",
  pr: 198,
  since: at(43),
  kind: "board",
  waits_on: "test board",
  blocks: 0,
};

/** Spec 314: one blocked PR of each kind, oldest first. */
export const blockedThree: ConsoleState = { ...snapshot, blocked: [checkBlock, pathsBlock, boardBlock] };
/** Spec 314 AC-5: more than three. */
export const blockedFive: ConsoleState = {
  ...snapshot,
  blocked: [
    checkBlock,
    pathsBlock,
    boardBlock,
    { ...checkBlock, issue: 108, title: "Show the display preview at actual size", pr: 201, since: at(29), blocks: 1 },
    { ...checkBlock, issue: 112, title: "Group reminders by issue", pr: 203, since: at(11) },
  ],
};
/** Spec 314 AC-4: nothing running, an ended block, and a waiting one with an empty title. */
export const blockedEndedIdle: ConsoleState = {
  ...snapshot,
  current: [],
  blocked: [
    {
      ...pathsBlock,
      since: at(1563),
      waits_on: "tools/scheduler/src/console/state.ts, tools/scheduler/src/state/blocked.ts",
      ended_at: at(5),
    },
    { ...checkBlock, title: "" },
  ],
};
/** Spec 314 AC-2: the list is there and empty. */
export const blockedNone: ConsoleState = { ...snapshot, blocked: [] };

/* ------------------------------------------------------------------ chains waiting for issues (spec 538) */

const longTitle = (word: string) => `${word} `.repeat(30).trim().slice(0, 120);
const waitA: Waiting = {
  issue: 122,
  title: "Preview widgets at panel size",
  track: "design",
  since: at(1392),
  waits_for: [{ issue: 86, title: "Read the panel dimensions from the device" }],
};
const waitB: Waiting = {
  issue: 124,
  title: "Show the next reminder time",
  track: "issue",
  pr: 201,
  since: at(151),
  waits_for: [{ issue: 99, title: "Telegram reminders respect quiet hours" }],
};
const waitC: Waiting = {
  issue: 127,
  title: "Group widgets by room",
  track: "spec",
  since: at(53),
  waits_for: [
    { issue: 106, title: "Name a room when adding a panel" },
    { issue: 89, title: "" },
    { issue: 113, title: "Move a panel between rooms" },
  ],
};
const waitLong: Waiting = {
  issue: 132,
  title: "Show which widgets are out of date when the panel reconnects",
  track: "issue",
  since: at(64),
  waits_for: [114, 119, 116, 125].map((n, i) => ({
    issue: n,
    title: longTitle(["alpha", "bravo", "charlie", "delta"][i]),
  })),
};
const waitFive: Waiting[] = [
  waitA,
  waitB,
  waitLong,
  waitC,
  {
    issue: 129,
    title: "Compare weekly merge times",
    track: "design",
    since: at(13),
    waits_for: [{ issue: 93, title: "Weekly metrics" }],
  },
];
/** Spec 538 AC-2, AC-4: one with a PR, one without, one waiting for several issues with an empty title among them. */
export const waitingThree: ConsoleState = { ...snapshot, waiting: [waitA, waitB, waitC] };
/** Spec 538 AC-6: more than three. */
export const waitingFive: ConsoleState = { ...snapshot, waiting: waitFive };
/** Spec 538 AC-5: nothing running, an ended wait, one ended by abandonment, an empty title that still waits. */
export const waitingEndedIdle: ConsoleState = {
  ...snapshot,
  current: [],
  waiting: [
    { ...waitA, ended_at: at(6) },
    { ...waitC, ended_at: at(3), abandoned: [106, 89] },
    { ...waitB, title: "", since: at(17) },
  ],
};
/** Spec 538 AC-7: four long titles in one of the first three chains, and blocked entries beside. */
export const waitingLongBlocked: ConsoleState = {
  ...snapshot,
  blocked: [checkBlock, pathsBlock, boardBlock],
  waiting: [waitA, waitLong, waitC],
};
/** Spec 538 AC-6: both sections long, to test independent choices. */
export const waitingAndBlockedFive: ConsoleState = { ...blockedFive, waiting: waitFive };
/** Spec 538 AC-3: the list is there and empty. */
export const waitingNone: ConsoleState = { ...snapshot, waiting: [] };

/* ------------------------------------------------------------------ hardware evidence (spec 446 AC-16)
   The documents follow schemas/scheduler/hardware-console-evidence.json. Every value is invented. */

type Json = Record<string, unknown>;
const iso = (ms: number) => new Date(ms).toISOString();
const MADE = NOW - 30_000;
const unavailable = (reason: string) => ({ status: "unavailable", reason });
const states = <T>(keys: string[], v: T | ((k: string) => T)) =>
  Object.fromEntries(keys.map((k) => [k, typeof v === "function" ? (v as (k: string) => T)(k) : v]));
const GATES = [
  "local_design_checks",
  "selected_bom_match",
  "placement_preview",
  "final_assembly_report",
  "j4_four_contacts_and_two_anchors",
  "j3_max_220C_10s_process",
  "manual_placement_approval",
  "receipt",
  "fit_and_polarity",
  "electrical_validation",
  "optical_validation",
];
const KINDS = ["local_package", "submission_receipt", "selected_bom", "placement_preview", "final_engineering_report"];
const CHECKS = [
  "local_package",
  "submitted_package",
  "selected_bom",
  "all_placements",
  "matching_parts",
  "orientations",
  "connector_confirmations",
  "process_confirmations",
  "human_disposition",
];
const COUNTS = [
  "required",
  "selected",
  "assembled",
  "omitted",
  "substituted",
  "rotation_changes",
  "exports_other_attempts",
];
const UNIT_CHECKS = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"];
const UNIT_STATES = ["passed", "failed", "deferred", "untested", "unavailable", "unknown"];
const PLACES = ["rig", "bench", "storage", "retired", "unassigned", "unknown"];
const READINESS = [
  "receipt_counted",
  "units_identified",
  "assembled_unit_passes_every_check",
  "human_acceptance_recorded",
  "acceptance_covers_evidence",
  "unit_records_consistent",
  "earlier_gates_passed",
  "supplier_checks_met",
  "no_open_action",
];
const action = (
  category: string,
  owner: string,
  state: string,
  due: string,
  attempt = "current",
  overdue_days: number | null = null,
) => ({
  category,
  owner,
  state,
  due,
  overdue_days,
  attempt,
  reminder: "automatic",
});
const seen = (serial: string, ageS: number) => ({ observed_at: iso(MADE - ageS * 1000), serial });

export function evidenceDoc(
  over: Json = {},
  observations: { observed_at: string; serial: string }[] = [seen("candidate", 0)],
): Json {
  const summary: Json = {
    schema: "panelator-hardware-evidence",
    version: 5,
    generated_at: iso(MADE),
    reported_wiring: {
      status: "available",
      source: "maintainer",
      reported_on: "2026-11-12",
      age_days: 10,
      freshness: "current",
      devkit: "ESP32-S3-N16R8",
      connection: "usb-only",
      carrier_attached: false,
      panel_attached: false,
      optical_checks: "unavailable",
    },
    host_observation: {
      status: "available",
      serial: "candidate",
      freshness: "current",
      latest: { observed_at: iso(MADE), serial: "candidate", age_s: 14 },
      last_candidate: { observed_at: iso(MADE), age_s: 14 },
      rejected: 0,
      other_host: 0,
    },
    prototype: {
      status: "available",
      revision: "A2",
      stage: "awaiting-manufacturer",
      checked_on: "2026-11-12",
      age_days: 10,
      freshness: "current",
      requirements: { user_soldering: false, placements_per_board: 52, permitted_omissions: 0 },
      gates: states(GATES, (g) =>
        ["local_design_checks", "selected_bom_match"].includes(g)
          ? "passed"
          : g === "placement_preview"
            ? "preliminary"
            : g.endsWith("validation") || g === "fit_and_polarity"
              ? "untested"
              : "pending",
      ),
      gates_not_passed: 9,
    },
    actions: {
      status: "available",
      entries: [
        action("engineering-report-review", "manufacturer", "open", "scheduled"),
        action("follow-up", "maintainer", "open", "today"),
        action("placement-review", "maintainer", "resolved", "none"),
      ],
      truncated: false,
    },
    units: { status: "available", fabricated: null, assembled: null, received: null, installed: null },
    order: {
      status: "available",
      revision: "A2",
      attempts: 1,
      replaced: 0,
      current: {
        disposition: "under-investigation",
        batch_label: "awaiting-review",
        fabrication: "data-preparation",
        assembly: "review",
        shipment: "not-shipped",
        replaces_earlier: false,
        package: "matches-record",
        evidence: states(KINDS, (k) => (k === "final_engineering_report" ? "pending" : "held")),
        age_days: 3,
        freshness: "current",
      },
    },
    reconciliation: {
      status: "available",
      revision: "A2",
      checks: states(CHECKS, (c) =>
        ["local_package", "submitted_package", "selected_bom"].includes(c)
          ? { state: "met", reasons: [] }
          : { state: "open", reasons: ["preview-only"] },
      ),
      open_checks: 6,
      counts: states(COUNTS, (c) =>
        ["required", "selected"].includes(c) ? 52 : c === "substituted" || c === "exports_other_attempts" ? 0 : null,
      ),
      age_days: 3,
      freshness: "current",
    },
    acceptance: {
      status: "available",
      revision: "A2",
      other_attempts: 0,
      current: null,
      readiness: states(READINESS, "open"),
      open_gates: 9,
    },
    conflicts: [],
    issues: [],
    ...over,
  };
  return { schema: "panelator-hardware-console", version: 1, summary, observations };
}

export const hw = (evidence: Json | null, read: Json = { state: "ok", at: iso(MADE + 2000) }): ConsoleState =>
  ({ ...snapshot, hardware: { read, evidence } }) as ConsoleState;
const withHost = (over: Json) => ({
  status: "available",
  serial: "candidate",
  freshness: "current",
  latest: null,
  last_candidate: null,
  rejected: 0,
  other_host: 0,
  ...over,
});

export const hwUsbOnly = hw(evidenceDoc());
export const hwBoardAbsent = hw(
  evidenceDoc(
    {
      host_observation: withHost({
        serial: "absent",
        latest: { observed_at: iso(MADE), serial: "absent", age_s: 20 },
        last_candidate: { observed_at: iso(MADE - 7_200_000), age_s: 7200 },
      }),
      conflicts: ["reported-usb-observed-absent"],
    },
    [seen("candidate", 7200), seen("candidate", 7140), seen("absent", 60), seen("absent", 0)],
  ),
);
export const hwAmbiguous = hw(
  evidenceDoc(
    {
      host_observation: withHost({
        serial: "ambiguous",
        latest: { observed_at: iso(MADE), serial: "ambiguous", age_s: 20 },
      }),
    },
    [seen("ambiguous", 0)],
  ),
);
export const hwNotRigHost = hw(
  evidenceDoc({ host_observation: withHost({ serial: "unknown", freshness: "unknown" }) }, []),
);
export const hwReaderFailed = hw(evidenceDoc(), { state: "failed", at: iso(MADE + 3_000_000), reason: "timeout" });
export const hwReaderFailedNothing = hw(null, { state: "failed", at: iso(MADE), reason: "spawn-failed" });
export const hwConflicting = hw(
  evidenceDoc({
    reported_wiring: {
      ...((evidenceDoc().summary as Json).reported_wiring as Json),
      carrier_attached: true,
    },
    conflicts: [
      "wiring-usb-only-with-attachment",
      "order-package-differs-from-record",
      "acceptance-older-than-unit-evidence",
    ],
  }),
);
export const hwReplacement = hw(
  evidenceDoc({
    order: {
      ...((evidenceDoc().summary as Json).order as Json),
      attempts: 2,
      replaced: 1,
      current: { ...(((evidenceDoc().summary as Json).order as Json).current as Json), replaces_earlier: true },
    },
    actions: {
      status: "available",
      entries: [
        action("hold", "maintainer", "open", "overdue", "earlier", 4),
        action("follow-up", "manufacturer", "open", "scheduled", "current"),
        action("investigation", "maintainer", "resolved", "none", "earlier"),
      ],
      truncated: false,
    },
  }),
);
const NO_REGISTER = ["actions", "units", "order", "reconciliation", "acceptance"];
const noRegister = (reason: string) =>
  hw(evidenceDoc(Object.fromEntries(NO_REGISTER.map((k) => [k, unavailable(reason)]))));
export const hwNoRegister = noRegister("no-producer");
export const hwMissingRegister = noRegister("source-missing");
export const hwMalformedRegister = noRegister("source-malformed");
export const hwNoHardware: ConsoleState = (() => {
  const { hardware: _h, ...rest } = hwUsbOnly;
  return rest as ConsoleState;
})();
const CONFLICTS_ALL = [
  "wiring-usb-only-with-attachment",
  "reported-usb-observed-absent",
  "reported-disconnected-observed-candidate",
  "host-observations-disagree",
  "prototype-result-before-receipt",
  "units-exceed-fabricated",
  "units-installed-exceed-received",
  "order-package-differs-from-record",
  "order-gate-passed-without-evidence",
  "reconciliation-open-for-passed-gate",
  "reconciliation-revision-differs",
  "acceptance-units-exceed-counts",
  "acceptance-units-without-receipt",
  "acceptance-rig-assigned-to-several",
  "acceptance-rig-differs-from-reported-wiring",
  "acceptance-recorded-without-passing-unit",
  "acceptance-older-than-unit-evidence",
  "acceptance-gate-passed-without-unit-result",
];
const acceptanceCurrent = (qualification: string, extra: Json = {}) => ({
  registered: 5,
  assembled: 2,
  bare: 3,
  assigned: states(PLACES, (p) => (p === "rig" ? 1 : p === "bench" ? 1 : 0)),
  rig_panel: true,
  reworked: 1,
  checks: states(UNIT_CHECKS, () => states(UNIT_STATES, (s) => (s === "passed" ? 2 : 0))),
  passing_units: 2,
  supports: { fit_and_polarity: true, electrical_validation: true, optical_validation: true },
  qualification,
  accepted_passing: 2,
  evidence_after_acceptance: false,
  age_days: 2,
  freshness: "current",
  ...extra,
});
export const hwLargest = hw(
  evidenceDoc(
    {
      actions: {
        status: "available",
        entries: Array.from({ length: 16 }, (_, i) =>
          action(
            ["follow-up", "hold", "unit-test", "other"][i % 4] as string,
            ["maintainer", "manufacturer", "shipper"][i % 3] as string,
            i % 4 === 3 ? "resolved" : "open",
            ["overdue", "today", "scheduled", "none"][i % 4] as string,
            ["current", "earlier"][i % 2] as string,
            i % 4 === 0 ? 3 : null,
          ),
        ),
        truncated: true,
      },
      reconciliation: {
        status: "available",
        revision: "A2",
        checks: states(CHECKS, () => ({
          state: "open",
          reasons: ["rotation-basis-unknown", "confirmation-not-engineering", "export-incomplete"],
        })),
        open_checks: 9,
        counts: states(COUNTS, () => 52),
        age_days: 3,
        freshness: "stale",
      },
      acceptance: {
        status: "available",
        revision: "A2",
        other_attempts: 3,
        current: acceptanceCurrent("rejected", { evidence_after_acceptance: true, freshness: "stale" }),
        readiness: states(READINESS, "open"),
        open_gates: 9,
      },
      units: { status: "available", fabricated: 5, assembled: 2, received: 5, installed: 1 },
      conflicts: CONFLICTS_ALL,
      issues: [
        { section: "record", code: "unknown-key", count: 999 },
        { section: "actions", code: "truncated", count: 4 },
        { section: "acceptance", code: "entry-malformed", count: 2 },
      ],
    },
    Array.from({ length: 16 }, (_, i) => seen(i % 3 === 0 ? "absent" : "candidate", (15 - i) * 600)),
  ),
);
export const hwAccepted = hw(
  evidenceDoc({
    prototype: {
      ...((evidenceDoc().summary as Json).prototype as Json),
      stage: "received",
      gates: states(GATES, "passed"),
      gates_not_passed: 0,
    },
    reconciliation: {
      ...((evidenceDoc().summary as Json).reconciliation as Json),
      checks: states(CHECKS, { state: "met", reasons: [] }),
      open_checks: 0,
    },
    units: { status: "available", fabricated: 5, assembled: 2, received: 5, installed: 1 },
    acceptance: {
      status: "available",
      revision: "A2",
      other_attempts: 0,
      current: acceptanceCurrent("accepted", { evidence_after_acceptance: true }),
      readiness: states(READINESS, "met"),
      open_gates: 0,
    },
  }),
);
/** Canary strings in every position of a damaged snapshot (AC-8): unlisted strings, extra keys, wrong types. */
export const CANARY = "CANARY-9f3a-do-not-render";
export const hwDamaged: ConsoleState = (() => {
  const ev = JSON.parse(JSON.stringify(evidenceDoc({}, [seen("candidate", 0)]))) as Json;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      const o = Object.fromEntries(Object.entries(v as Json).map(([k, x]) => [k, walk(x)]));
      o[`extra_${CANARY}`] = CANARY;
      return o;
    }
    return typeof v === "string" && !/^\d{4}-/.test(v) ? CANARY : v;
  };
  return {
    ...snapshot,
    hardware: {
      read: { state: "failed", at: CANARY, reason: CANARY, extra: CANARY },
      evidence: walk(ev),
      extra: CANARY,
    },
  } as unknown as ConsoleState;
})();

// ---- the Recovery screen (spec 476 AC-19) ----
// The documents are built by the recovery package's own function (tools/recovery/test/console-fixtures.ts) and kept in
// recovery-documents.json, which that package's test compares with what it builds, so a drift fails there.
export type RecoveryDoc = Record<string, unknown> & { generated_at: string; fresh_until: string };
export const RECOVERY_DOCS = recoveryDocuments as unknown as Record<string, RecoveryDoc>;

/** A snapshot made `afterS` seconds after the document, carrying it as read ok. */
export const withRecovery = (doc: RecoveryDoc, afterS = 600): ConsoleState => ({
  ...snapshot,
  generated_at: new Date(Date.parse(doc.generated_at) + afterS * 1000).toISOString(),
  recovery: { read: "ok", document: doc },
});
const rd = (name: string): ConsoleState => withRecovery(RECOVERY_DOCS[name] as RecoveryDoc);
export const rcDisabled = rd("disabled");
export const rcSynthetic = rd("synthetic");
export const rcHostWasOff = rd("hostWasOff");
export const rcMixed = rd("mixedCoverage");
export const rcOverCap = rd("overCap");
export const rcUnavailable = rd("sectionsUnavailable");
export const rcShrinking = rd("shrinkingSource");
export const rcFuturePrices = rd("futurePrices");
export const rcLargest = rd("largest");
export const rcVerified = rd("verified");
export const rcNone: ConsoleState = { ...snapshot, generated_at: rcMixed.generated_at };
export const rcRefused: ConsoleState = { ...rcNone, recovery: { read: "refused", document: null } };
/** The mixed-coverage document under a snapshot made after its `fresh_until`. */
export const rcExpired = withRecovery(RECOVERY_DOCS.mixedCoverage as RecoveryDoc, 4 * 3600);
/** The same document under a snapshot the console will find stale (mount it with a large `ageS`). */
export const rcOffline: ConsoleState = { ...rcMixed };
