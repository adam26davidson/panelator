import type { Blocked, ConsoleState, HardwareState, HwEvidence, HwSummary, Metric } from "../src/shared/api/types.ts";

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

// ---- spec 446 AC-16: the Hardware screen's fictional evidence. Every value is invented. ----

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
const KINDS = ["local_package", "submission_receipt", "selected_bom", "placement_preview", "final_engineering_report"];
const ISSUE_SECTIONS = [
  "record",
  "reported_wiring",
  "host_observation",
  "prototype",
  "actions",
  "units",
  "order",
  "reconciliation",
  "acceptance",
];
const ISSUE_CODES = [
  "field-missing",
  "unrecognized-value",
  "unknown-key",
  "time-malformed",
  "time-in-future",
  "entry-malformed",
  "truncated",
];
export const ALL_CONFLICTS = [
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
const REASONS = ["export-missing", "omission", "confirmation-missing"];
const record = <T>(keys: string[], f: (k: string, i: number) => T): Record<string, T> =>
  Object.fromEntries(keys.map((k, i) => [k, f(k, i)]));
const iso = (msBefore: number) => new Date(Date.parse(snapshot_generated()) - msBefore).toISOString();
function snapshot_generated() {
  return new Date(NOW - 18_000).toISOString();
}
const MIN = 60_000;
const unavailable = (reason = "no-producer") => ({ status: "unavailable" as const, reason });

const baseSummary = (): HwSummary => ({
  schema: "panelator-hardware-evidence",
  version: 5,
  generated_at: iso(2 * MIN),
  reported_wiring: {
    status: "available",
    source: "maintainer",
    reported_on: "2026-11-15",
    age_days: 7,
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
    latest: { observed_at: iso(3 * MIN), serial: "candidate", age_s: 60 },
    last_candidate: { observed_at: iso(3 * MIN), age_s: 60 },
    rejected: 0,
    other_host: 0,
  },
  prototype: {
    status: "available",
    revision: "A2",
    stage: "awaiting-manufacturer",
    checked_on: "2026-11-20",
    age_days: 2,
    freshness: "current",
    requirements: { user_soldering: false, placements_per_board: 52, permitted_omissions: 0 },
    gates: record(GATES, (g) =>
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
    truncated: false,
    entries: [
      {
        category: "follow-up",
        owner: "maintainer",
        state: "open",
        due: "scheduled",
        overdue_days: null,
        attempt: "current",
        reminder: "automatic",
      },
      {
        category: "receipt-check",
        owner: "shipper",
        state: "resolved",
        due: "none",
        overdue_days: null,
        attempt: "current",
        reminder: "manual",
      },
    ],
  },
  units: { status: "available", fabricated: 5, assembled: 2, received: null, installed: 0 },
  order: {
    status: "available",
    revision: "A2",
    attempts: 1,
    replaced: 0,
    current: {
      disposition: "submitted",
      batch_label: "in-production",
      fabrication: "in-production",
      assembly: "not-started",
      shipment: "not-shipped",
      replaces_earlier: false,
      package: "matches-record",
      evidence: record(KINDS, (k) => (k === "final_engineering_report" ? "pending" : "held")),
      age_days: 3,
      freshness: "current",
    },
  },
  reconciliation: {
    status: "available",
    revision: "A2",
    checks: record(CHECKS, (c) =>
      c === "human_disposition" ? { state: "open", reasons: ["disposition-missing"] } : { state: "met", reasons: [] },
    ),
    open_checks: 1,
    counts: record(COUNTS, (c, i) => (c === "omitted" || c === "substituted" ? 0 : 52 - i)),
    age_days: 4,
    freshness: "current",
  },
  acceptance: {
    status: "available",
    revision: "A2",
    other_attempts: 0,
    current: null,
    readiness: record(READINESS, () => "open"),
    open_gates: 9,
  },
  conflicts: [],
  issues: [],
});

const withEvidence = (
  summary: HwSummary,
  observations: HwEvidence["observations"],
  read: HardwareState["read"] | null = null,
): HardwareState => ({
  read: read ?? { state: "ok", at: summary.generated_at },
  evidence: { schema: "panelator-hardware-console", version: 1, summary, observations },
});
const obs = (...rows: [number, string][]): HwEvidence["observations"] =>
  rows.map(([ago, serial]) => ({ observed_at: iso(ago * MIN), serial }));
const withHardware = (hardware: HardwareState | undefined): ConsoleState => {
  const { hardware: _drop, ...rest } = snapshot;
  return hardware ? { ...rest, hardware } : rest;
};

/** The #446 case: a current serial candidate, reported USB only with no panel. */
const usbOnlyHardware: HardwareState = withEvidence(
  baseSummary(),
  obs([40, "candidate"], [30, "candidate"], [20, "candidate"], [3, "candidate"]),
);
export const usbOnly: ConsoleState = withHardware(usbOnlyHardware);

const absent = baseSummary();
absent.host_observation = {
  status: "available",
  serial: "absent",
  freshness: "current",
  latest: { observed_at: iso(3 * MIN), serial: "absent", age_s: 60 },
  last_candidate: { observed_at: iso(95 * MIN), age_s: 5700 },
  rejected: 0,
  other_host: 0,
};
absent.conflicts = ["reported-usb-observed-absent"];
export const boardAbsent: ConsoleState = withHardware(
  withEvidence(absent, obs([120, "candidate"], [95, "candidate"], [60, "absent"], [30, "absent"], [3, "absent"])),
);

const ambiguous = baseSummary();
ambiguous.host_observation = {
  status: "available",
  serial: "ambiguous",
  freshness: "current",
  latest: { observed_at: iso(3 * MIN), serial: "ambiguous", age_s: 60 },
  last_candidate: { observed_at: iso(95 * MIN), age_s: 5700 },
  rejected: 0,
  other_host: 0,
};
export const ambiguousCandidate: ConsoleState = withHardware(
  withEvidence(ambiguous, obs([95, "candidate"], [3, "ambiguous"])),
);

const elsewhere = baseSummary();
elsewhere.host_observation = {
  status: "available",
  serial: "unknown",
  freshness: "unknown",
  latest: null,
  last_candidate: null,
  rejected: 0,
  other_host: 2,
};
export const notRigHost: ConsoleState = withHardware(withEvidence(elsewhere, []));

const oldSummary = baseSummary();
oldSummary.generated_at = iso(3 * 3_600_000);
oldSummary.host_observation = {
  status: "available",
  serial: "candidate",
  freshness: "stale",
  latest: { observed_at: iso(3 * 3_600_000 + MIN), serial: "candidate", age_s: 60 },
  last_candidate: { observed_at: iso(3 * 3_600_000 + MIN), age_s: 60 },
  rejected: 0,
  other_host: 0,
};
export const failedOld: ConsoleState = withHardware(
  withEvidence(oldSummary, obs([185, "candidate"], [181, "candidate"]), {
    state: "failed",
    at: iso(MIN),
    reason: "timeout",
  }),
);
export const failedNothingKept: ConsoleState = withHardware({
  read: { state: "failed", at: iso(MIN), reason: "spawn-failed" },
  evidence: null,
});

const conflicting = baseSummary();
conflicting.conflicts = [
  "wiring-usb-only-with-attachment",
  "order-package-differs-from-record",
  "acceptance-rig-differs-from-reported-wiring",
];
if (conflicting.reported_wiring.status === "available")
  conflicting.reported_wiring = { ...conflicting.reported_wiring, carrier_attached: true };
if (conflicting.order.status === "available" && conflicting.order.current)
  conflicting.order.current.package = "differs-from-record";
export const conflicting3: ConsoleState = withHardware(withEvidence(conflicting, obs([3, "candidate"])));

const replacement = baseSummary();
if (replacement.order.status === "available" && replacement.order.current) {
  replacement.order = {
    ...replacement.order,
    attempts: 3,
    replaced: 2,
    current: {
      ...replacement.order.current,
      replaces_earlier: true,
      disposition: "submitted",
      batch_label: "awaiting-review",
      fabrication: "data-preparation",
      assembly: "not-ordered",
      shipment: "not-shipped",
    },
  };
}
replacement.actions = {
  status: "available",
  truncated: false,
  entries: [
    {
      category: "hold",
      owner: "manufacturer",
      state: "open",
      due: "overdue",
      overdue_days: 3,
      attempt: "earlier",
      reminder: "automatic",
    },
    {
      category: "placement-review",
      owner: "maintainer",
      state: "open",
      due: "today",
      overdue_days: null,
      attempt: "current",
      reminder: "automatic",
    },
    {
      category: "investigation",
      owner: "manufacturer",
      state: "open",
      due: "scheduled",
      overdue_days: null,
      attempt: "current",
      reminder: "manual",
    },
    {
      category: "follow-up",
      owner: "unknown",
      state: "open",
      due: "none",
      overdue_days: null,
      attempt: "none",
      reminder: "manual",
    },
    {
      category: "receipt-check",
      owner: "shipper",
      state: "resolved",
      due: "none",
      overdue_days: null,
      attempt: "earlier",
      reminder: "manual",
    },
  ],
};
if (replacement.acceptance.status === "available")
  replacement.acceptance = { ...replacement.acceptance, other_attempts: 2 };
export const replacement3: ConsoleState = withHardware(withEvidence(replacement, obs([3, "candidate"])));

const noReg = baseSummary();
for (const k of ["actions", "units", "order", "reconciliation", "acceptance"] as const)
  (noReg as unknown as Record<string, unknown>)[k] = unavailable();
export const noRegister: ConsoleState = withHardware(withEvidence(noReg, obs([3, "candidate"])));
const withReason = (reason: string) => {
  const x = baseSummary();
  for (const k of ["actions", "units", "order", "reconciliation", "acceptance"] as const)
    (x as unknown as Record<string, unknown>)[k] = unavailable(reason);
  return withHardware(withEvidence(x, obs([3, "candidate"])));
};
export const missingRegister: ConsoleState = withReason("source-missing");
export const malformedRegister: ConsoleState = withReason("source-malformed");
export const noHardware: ConsoleState = withHardware(undefined);

const biggest = baseSummary();
biggest.actions = {
  status: "available",
  truncated: true,
  entries: Array.from({ length: 16 }, (_, i) => ({
    category: [
      "follow-up",
      "hold",
      "investigation",
      "placement-review",
      "engineering-report-review",
      "receipt-check",
      "unit-test",
      "other",
    ][i % 8] as string,
    owner: ["maintainer", "manufacturer", "shipper", "unknown"][i % 4] as string,
    state: i < 12 ? "open" : "resolved",
    due: i < 12 ? (["overdue", "today", "scheduled", "none", "unreadable"][i % 5] as string) : "none",
    overdue_days: i % 5 === 0 && i < 12 ? 10 + i : null,
    attempt: ["none", "current", "earlier", "unknown"][i % 4] as string,
    reminder: i % 2 ? "manual" : "automatic",
  })),
};
if (biggest.reconciliation.status === "available") {
  biggest.reconciliation = {
    ...biggest.reconciliation,
    open_checks: 9,
    checks: record(CHECKS, () => ({ state: "open", reasons: REASONS })),
    counts: record(COUNTS, () => 2147483647),
  };
}
if (biggest.acceptance.status === "available") {
  biggest.acceptance = {
    ...biggest.acceptance,
    other_attempts: 999,
    current: {
      registered: 99,
      assembled: 50,
      bare: 49,
      assigned: record(PLACES, () => 9),
      rig_panel: "unknown",
      reworked: 12,
      checks: record(UNIT_CHECKS, () => record(UNIT_STATES, (s) => (s === "passed" ? 0 : 12))),
      passing_units: 0,
      supports: { fit_and_polarity: false, electrical_validation: false, optical_validation: false },
      qualification: "not-recorded",
      accepted_passing: 0,
      evidence_after_acceptance: true,
      age_days: 12,
      freshness: "stale",
    },
  };
}
biggest.conflicts = [...ALL_CONFLICTS];
biggest.issues = ISSUE_SECTIONS.flatMap((section) => ISSUE_CODES.map((code) => ({ section, code, count: 999 })));
export const largest: ConsoleState = withHardware(
  withEvidence(
    biggest,
    Array.from({ length: 16 }, (_, i) => ({
      observed_at: iso((3 + i * 7) * MIN),
      serial: i % 3 === 0 ? "candidate" : i % 3 === 1 ? "absent" : "ambiguous",
    })).reverse(),
  ),
);

const done = baseSummary();
done.prototype = {
  ...(done.prototype as Extract<HwSummary["prototype"], { status: "available" }>),
  stage: "received",
  gates: record(GATES, () => "passed"),
  gates_not_passed: 0,
};
done.units = { status: "available", fabricated: 5, assembled: 2, received: 5, installed: 1 };
if (done.acceptance.status === "available") {
  done.acceptance = {
    ...done.acceptance,
    current: {
      registered: 5,
      assembled: 2,
      bare: 3,
      assigned: record(PLACES, (p) => (p === "rig" ? 1 : p === "bench" ? 1 : 0)),
      rig_panel: true,
      reworked: 0,
      checks: record(UNIT_CHECKS, () => record(UNIT_STATES, (s) => (s === "passed" ? 2 : 0))),
      passing_units: 2,
      supports: { fit_and_polarity: true, electrical_validation: true, optical_validation: true },
      qualification: "accepted",
      accepted_passing: 2,
      evidence_after_acceptance: true,
      age_days: 1,
      freshness: "current",
    },
    readiness: record(READINESS, () => "met"),
    open_gates: 0,
  };
}
if (done.reconciliation.status === "available")
  done.reconciliation = {
    ...done.reconciliation,
    open_checks: 0,
    checks: record(CHECKS, () => ({ state: "met", reasons: [] })),
  };
if (done.reported_wiring.status === "available")
  done.reported_wiring = {
    ...done.reported_wiring,
    connection: "external-power",
    carrier_attached: true,
    panel_attached: true,
    optical_checks: "reported-available",
  };
export const accepted: ConsoleState = withHardware(withEvidence(done, obs([3, "candidate"])));

/** Every fixture of AC-16 by name, for the tests that run them all. */
export const hardwareFixtures: Record<string, ConsoleState> = {
  usbOnly,
  boardAbsent,
  ambiguousCandidate,
  notRigHost,
  failedOld,
  failedNothingKept,
  conflicting3,
  replacement3,
  noRegister,
  missingRegister,
  malformedRegister,
  noHardware,
  largest,
  accepted,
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
