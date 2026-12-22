import type { Blocked, ConsoleState, Metric } from "../src/shared/api/types.ts";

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
