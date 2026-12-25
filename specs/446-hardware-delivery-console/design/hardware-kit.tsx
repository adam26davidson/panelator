// Pieces spec 446 adds to the console's design (spec 051). Not a story file.
// The tokens, classes, icons and freshness pieces are spec 051's, imported from its kit unchanged. This file
// draws its own shell with seven destinations (spec 446 section 6), the label table of AC-8 and the Hardware
// screen's sections. Every colour, size and radius below is one of spec 051's tokens
// (specs/051-console/design/tokens.html) or a base token; this design adds none.
import type { ReactElement, ReactNode } from "react";
import { FreshAlert, FreshChip, type Freshness, Icon, Shell } from "../../051-console/design/console-kit.tsx";

/* The kit keeps its stylesheet private and hands it out only inside its shell, so it is taken from there. */
const KIT_STYLE = (Shell({ screen: "home", children: null }).props as { children: ReactNode[] }).children[0];

const CSS = `
/* navigation: five tabs below 720px, the fifth a disclosure holding the last three destinations */
.c-tabs { position: relative; }
.c-tab.hw-more { border: 0; background: transparent; font: inherit; font-size: var(--text-sm); cursor: pointer; }
.c-root .c-tab.hw-more.current { color: var(--color-accent); font-weight: 600; }
.c-tab.hw-more.current::before { content: ""; position: absolute; top: 0; left: 18%; right: 18%; height: var(--size-3);
  border-radius: 0 0 var(--radius-3) var(--radius-3); background: var(--color-accent); }
.hw-sheet { position: absolute; right: var(--space-2); bottom: calc(100% + var(--space-2)); width: var(--size-224);
  display: flex; flex-direction: column; padding: var(--space-2); background: var(--color-bg);
  border: 1px solid var(--color-border); border-radius: var(--radius-md); box-shadow: var(--shadow-1); }
.hw-sheet a { display: flex; align-items: center; gap: var(--space-3); min-height: var(--size-48); padding: 0 var(--space-3);
  border-radius: var(--radius-sm); text-decoration: none; font-weight: 600; }
.c-root .hw-sheet a { color: var(--color-text); }
.c-root .hw-sheet a[aria-current="page"] { background: var(--color-accent-soft); color: var(--color-accent); }

/* page furniture */
.hw-intro { display: flex; flex-direction: column; gap: var(--space-1); font-size: var(--text-sm); color: var(--color-muted); }
.hw-links { display: flex; flex-wrap: wrap; gap: 0 var(--space-4); }
.hw-h3 { font-size: var(--text-base); font-weight: 650; }
.hw-lede { font-size: var(--text-sm); color: var(--color-muted); }
.hw-stack { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
.hw-tight { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }

/* marks: a shape and a word, never colour alone */
.hw-st { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--text-sm); font-weight: 600;
  line-height: var(--size-22); color: var(--color-muted); }
.hw-st svg { flex: none; }
.hw-st.ok { color: var(--color-ok); background: var(--color-ok-soft); padding: var(--size-2) var(--size-10); border-radius: var(--radius-pill); }
.hw-st.danger { color: var(--color-danger); background: var(--color-danger-soft); padding: var(--size-2) var(--size-10); border-radius: var(--radius-pill); }
.hw-st.warn { color: var(--color-warn); background: var(--color-warn-soft); padding: var(--size-2) var(--size-10); border-radius: var(--radius-pill); }
.hw-st.info { color: var(--color-accent); background: var(--color-accent-soft); padding: var(--size-2) var(--size-10); border-radius: var(--radius-pill); }
.hw-st.plain { color: var(--color-text); background: var(--color-surface); padding: var(--size-1) var(--size-10);
  border: 1px solid var(--color-border); border-radius: var(--radius-pill); }
.hw-st.quiet { font-weight: 400; }

/* the two answers of the rig section */
.hw-answer { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2) var(--space-6);
  padding: var(--space-4) 0; border-top: 1px solid var(--color-border); }
.hw-answer:first-of-type { border-top: 0; padding-top: 0; }
.hw-answer .verdict { font-size: var(--text-lg); font-weight: 650; line-height: 1.3; display: flex; align-items: flex-start; gap: var(--space-2); }
.hw-answer .verdict svg { flex: none; margin-top: var(--space-1); }
.hw-answer .verdict.present { color: var(--color-accent); }
.hw-answer .verdict.not { color: var(--color-warn); }
.hw-answer .verdict.off { color: var(--color-muted); }
.c-root .hw-limits { padding: var(--space-3) var(--space-4); }
.hw-limits { display: flex; flex-direction: column; gap: var(--space-2); border-radius: var(--radius-sm);
  background: var(--color-surface); font-size: var(--text-sm); }
.hw-limits li { display: flex; gap: var(--space-2); align-items: flex-start; }
.hw-limits li svg { flex: none; margin-top: var(--size-2); color: var(--color-muted); }
@media (min-width: 1200px) { .hw-answer { grid-template-columns: var(--size-300) minmax(0, 1fr); } }

/* reported beside observed: two labelled groups, side by side from 1200px, stacked below it with the report first */
.hw-two { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
@media (min-width: 1200px) { .hw-two { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.hw-group { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-4);
  border: 1px solid var(--color-border); border-radius: var(--radius-sm); }
.hw-group-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2); }
.hw-kvs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); margin: 0; }
.hw-kvs dd { overflow-wrap: anywhere; }
.hw-kvs.five { grid-template-columns: minmax(0, 1fr); }
@media (min-width: 720px) {
  .hw-kvs.wide { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .hw-kvs.five { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (min-width: 1200px) {
  .hw-kvs.five { grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .hw-kvs.seven { grid-template-columns: repeat(7, minmax(0, 1fr)); }
  .hw-kvs.six { grid-template-columns: repeat(6, minmax(0, 1fr)); }
}

/* notices inside a section */
.hw-flag { display: flex; gap: var(--space-2); align-items: flex-start; padding: var(--space-3); border-radius: var(--radius-sm);
  border: 1px solid var(--color-warn-border); background: var(--color-warn-soft); color: var(--color-warn); font-size: var(--text-sm); }
.hw-flag svg { flex: none; margin-top: var(--size-1); }
.hw-flag.plain { border-color: var(--color-border); background: var(--color-surface); color: var(--color-text); }
.hw-old { flex-direction: row; align-items: flex-start; justify-content: flex-start; }
.hw-old svg { flex: none; }

/* lists of gates and checks: a label and a text state on every row */
.hw-rows { display: grid; grid-template-columns: minmax(0, 1fr); }
.hw-rows > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-1) var(--space-3);
  min-height: var(--size-44); padding: var(--space-2) 0; border-top: 1px solid var(--color-border); }
.hw-rows > li > .why { flex-basis: 100%; font-size: var(--text-sm); color: var(--color-muted); }
@media (min-width: 1200px) { .hw-rows.cols { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--space-8); } }

/* actions: stacked cells below 1200px, a six-column table from there */
.hw-actions-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2) var(--space-3); align-items: center; }
.hw-actions-grid > :first-child, .hw-actions-grid > .full { grid-column: 1 / -1; }
.hw-cell { display: flex; flex-direction: column; gap: var(--size-2); min-width: 0; font-size: var(--text-sm); }
.hw-cell .k { color: var(--color-muted); }
.hw-cell .v { font-weight: 600; }
.hw-toggle { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); width: 100%; min-height: var(--size-52);
  padding: 0 var(--space-4); border: 0; border-top: 1px solid var(--color-border); background: var(--color-surface);
  color: var(--color-text); font: inherit; font-size: var(--text-sm); font-weight: 600; text-align: left; cursor: pointer; }
.hw-toggle svg { flex: none; }
.hw-toggle[aria-expanded="true"] svg { transform: rotate(90deg); }
@media (min-width: 720px) { .hw-toggle { padding: 0 var(--space-6); } }
@media (min-width: 1200px) {
  .hw-actions-grid { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) var(--size-120) minmax(0, 1.3fr) minmax(0, 1fr) minmax(0, 1fr); }
  .hw-actions-grid > :first-child, .hw-actions-grid > .full { grid-column: auto; }
  .hw-cell { font-size: var(--text-base); }
  .hw-cell .v { font-weight: 400; }
  .hw-cell.first .v { font-weight: 600; }
}

/* unit checks by state: one real table; below 1200px each row is a block of six labelled counts */
.hw-matrix { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.hw-matrix thead { display: none; }
.hw-matrix tbody, .hw-matrix tr { display: grid; }
.hw-matrix tr { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-1) var(--space-2); padding: var(--space-3) 0;
  border-top: 1px solid var(--color-border); }
.hw-matrix th { text-align: left; font-weight: 600; }
.hw-matrix th[scope="row"] { grid-column: 1 / -1; }
.hw-matrix td { display: flex; flex-direction: column; padding: 0; font-weight: 600; }
.hw-matrix td::before { content: attr(data-label); font-size: var(--text-sm); font-weight: 400; color: var(--color-muted); }
.hw-matrix td.zero { font-weight: 400; color: var(--color-muted); }
@media (min-width: 1200px) {
  .hw-matrix thead { display: table-header-group; }
  .hw-matrix tbody { display: table-row-group; }
  .hw-matrix tr { display: table-row; }
  .hw-matrix th, .hw-matrix td { display: table-cell; padding: var(--space-3) var(--space-2); border-top: 1px solid var(--color-border); }
  .hw-matrix thead th { border-top: 0; font-size: var(--text-sm); color: var(--color-muted); text-align: right; }
  .hw-matrix thead th:first-child, .hw-matrix th[scope="row"] { text-align: left; padding-left: 0; }
  .hw-matrix td { text-align: right; }
  .hw-matrix td::before { content: none; }
}

/* an unavailable section is quieter than a failed one: no shadow, a dashed rule, muted words */
.hw-none { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: 1px dashed var(--color-border);
  border-radius: var(--radius-md); background: var(--color-surface); color: var(--color-muted); }
@media (min-width: 720px) { .hw-none { padding: var(--space-4) var(--space-6); } }

/* history */
.hw-runs > li { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-1) var(--space-3); align-items: center;
  min-height: var(--size-44); padding: var(--space-2) 0; border-top: 1px solid var(--color-border); font-variant-numeric: tabular-nums; }
@media (min-width: 720px) { .hw-runs > li { grid-template-columns: var(--size-140) minmax(0, 1fr) var(--size-148); } .hw-runs .n { text-align: right; } }
.hw-notes { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
.hw-notes th, .hw-notes td { text-align: left; padding: var(--space-2) var(--space-3) var(--space-2) 0; border-top: 1px solid var(--color-border); vertical-align: top; }
.hw-notes thead th { border-top: 0; color: var(--color-muted); font-weight: 600; }
.hw-notes td:last-child, .hw-notes th:last-child { text-align: right; padding-right: 0; font-variant-numeric: tabular-nums; }
`;

/* ------------------------------------------------------------------ icons and marks */

const svg = (d: ReactNode, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const HwIcon = {
  /** The Hardware destination: a chip with pins. */
  chip: (s?: number) => svg(<><rect x="7" y="7" width="10" height="10" rx="1.5" /><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4" /></>, s),
  more: (s?: number) => svg(<><path d="M5 12h.01" /><path d="M12 12h.01" /><path d="M19 12h.01" /></>, s),
  /** Open, pending, untested, deferred: a hollow ring. */
  ring: (s?: number) => svg(<circle cx="12" cy="12" r="8" />, s),
  /** Not established: a ring struck through. */
  slash: (s?: number) => svg(<><circle cx="12" cy="12" r="8" /><path d="m6.5 17.5 11-11" /></>, s),
  /** Unavailable, unknown, not recognised: a dash. */
  dash: (s?: number) => svg(<path d="M6 12h12" />, s),
  /** Present, held, current: a filled dot. It is not the success mark. */
  dot: (s?: number) => svg(<circle cx="12" cy="12" r="5" fill="currentColor" />, s),
};

type Tone = "ok" | "danger" | "warn" | "info" | "plain" | "quiet";
type Mark = "check" | "x" | "ring" | "slash" | "dash" | "dot" | "alert";
const MARK: Record<Mark, (s?: number) => ReactNode> = {
  check: Icon.check, x: Icon.x, ring: HwIcon.ring, slash: HwIcon.slash, dash: HwIcon.dash, dot: HwIcon.dot, alert: Icon.alert,
};

/* ------------------------------------------------------------------ the label table (AC-8)
   One entry for each member of each list of the evidence schema. The app shows a value only through this
   table; a value it does not hold is shown as NOT_RECOGNISED and its text never reaches the page.
   The success mark (check, ok) belongs to `passed` and `met` and to nothing else (AC-11). */

type Entry = { label: string; tone: Tone; mark: Mark };
const e = (label: string, tone: Tone, mark: Mark): Entry => ({ label, tone, mark });
const NOT_RECOGNISED = e("Not recognised", "quiet", "dash");

const STATE: Record<string, Entry> = {
  passed: e("Passed", "ok", "check"), met: e("Met", "ok", "check"),
  failed: e("Failed", "danger", "x"), rejected: e("Rejected", "danger", "x"),
  open: e("Open", "warn", "ring"), preliminary: e("Preliminary only", "warn", "ring"),
  pending: e("Pending", "plain", "ring"), untested: e("Untested", "plain", "ring"), deferred: e("Deferred", "plain", "ring"),
  "not-recorded": e("Not recorded", "plain", "ring"),
  unavailable: e("Unavailable", "quiet", "dash"), unknown: e("Unknown", "quiet", "dash"),
  resolved: e("Resolved", "quiet", "dash"),
  held: e("Held", "info", "dot"), accepted: e("Accepted", "info", "dot"),
  current: e("Current", "info", "dot"), stale: e("Stale", "warn", "alert"),
  candidate: e("Candidate", "info", "dot"), absent: e("Absent", "warn", "slash"), ambiguous: e("Ambiguous", "warn", "slash"),
};
const DUE: Record<string, Entry> = {
  none: e("No due date", "quiet", "dash"), scheduled: e("Scheduled", "plain", "ring"), today: e("Due today", "warn", "alert"),
  overdue: e("Overdue", "danger", "alert"), unreadable: e("Due date unreadable", "quiet", "dash"),
};

export const WORDS = {
  source: { maintainer: "Maintainer", unknown: "Unknown" },
  devkit: { "ESP32-S3-N16R8": "ESP32-S3-N16R8", unknown: "Unknown" },
  connection: { "usb-only": "USB only", "external-power": "External power", disconnected: "Disconnected", unknown: "Unknown" },
  tri: { true: "Attached", false: "Not attached", unknown: "Unknown" },
  soldering: { true: "Allowed", false: "Not allowed", unknown: "Unknown" },
  stage: {
    design: "Design", "awaiting-manufacturer": "Awaiting the manufacturer", manufacturing: "Manufacturing", shipped: "Shipped",
    received: "Received", "on-hold": "On hold", cancelled: "Cancelled", unknown: "Unknown",
  },
  gate: {
    local_design_checks: "Local design checks", selected_bom_match: "Selected BOM matches", placement_preview: "Placement preview",
    final_assembly_report: "Final assembly report", j4_four_contacts_and_two_anchors: "J4: four contacts and two anchors",
    j3_max_220C_10s_process: "J3: at most 220 °C for 10 s", manual_placement_approval: "Manual placement approval",
    receipt: "Receipt", fit_and_polarity: "Fit and polarity", electrical_validation: "Electrical validation",
    optical_validation: "Optical validation",
  },
  disposition: {
    submitted: "Submitted", "on-hold": "On hold", "under-investigation": "Under investigation", cancelled: "Cancelled",
    completed: "Completed", unknown: "Unknown",
  },
  batch: {
    "awaiting-review": "Awaiting review", "in-production": "In production", shipped: "Shipped", delivered: "Delivered",
    cancelled: "Cancelled", unknown: "Unknown",
  },
  job: {
    "not-ordered": "Not ordered", "not-started": "Not started", "data-preparation": "Data preparation", review: "Review",
    "in-production": "In production", completed: "Completed", "on-hold": "On hold", cancelled: "Cancelled", unknown: "Unknown",
  },
  shipment: { "not-shipped": "Not shipped", "in-transit": "In transit", delivered: "Delivered", returned: "Returned", unknown: "Unknown" },
  pkg: { "matches-record": "Matches the public record", "differs-from-record": "Differs from the public record", unknown: "Unknown" },
  evidenceKind: {
    local_package: "Local package", submission_receipt: "Submission receipt", selected_bom: "Selected BOM",
    placement_preview: "Placement preview", final_engineering_report: "Final engineering report",
  },
  category: {
    "follow-up": "Follow-up", hold: "Hold", investigation: "Investigation", "placement-review": "Placement review",
    "engineering-report-review": "Engineering report review", "receipt-check": "Receipt check", "unit-test": "Unit test", other: "Other",
  },
  owner: { maintainer: "Maintainer", manufacturer: "Manufacturer", shipper: "Shipper", unknown: "Unknown" },
  attempt: { none: "No attempt", current: "Current attempt", earlier: "Earlier attempt", unknown: "Unknown" },
  reminder: { automatic: "Automatic", manual: "Manual" },
  check: {
    local_package: "Local package", submitted_package: "Submitted package", selected_bom: "Selected BOM",
    all_placements: "All placements", matching_parts: "Matching parts", orientations: "Orientations",
    connector_confirmations: "Connector confirmations", process_confirmations: "Process confirmations",
    human_disposition: "Human disposition",
  },
  reason: {
    "requirements-unreadable": "the revision's requirements could not be read",
    "package-inconsistent": "the package records disagree with each other",
    "local-hash-drift": "the local package no longer matches its recorded hash",
    "package-changed": "the package changed after it was recorded",
    "no-current-attempt": "there is no current attempt",
    "attempt-cancelled": "the current attempt is cancelled",
    "submitted-files-absent": "the submitted files are not held",
    "submitted-hash-drift": "a submitted file no longer matches its recorded hash",
    "export-missing": "a supplier export is missing",
    "export-unreadable": "a supplier export could not be read",
    "export-hash-drift": "a supplier export no longer matches its recorded hash",
    "export-incomplete": "a supplier export is incomplete",
    "preview-only": "only a preview is held, not the final report",
    omission: "a required part is omitted",
    substitution: "a part is substituted",
    "unexpected-reference": "the export names a part the design does not have",
    "rotation-basis-unknown": "the basis of the rotations is unknown",
    "rotation-differs": "a rotation differs from the design",
    "rotation-corrected": "a rotation was corrected and is not yet confirmed",
    "confirmation-missing": "a confirmation is missing",
    "confirmation-not-engineering": "a confirmation is not from the final engineering report",
    "confirmation-differs": "a confirmation differs from the requirement",
    "disposition-missing": "no human disposition is recorded",
    "disposition-rejected": "the human disposition is a rejection",
  },
  count: {
    required: "Required", selected: "Selected", assembled: "Assembled", omitted: "Omitted", substituted: "Substituted",
    rotation_changes: "Rotation changes", exports_other_attempts: "Exports of other attempts",
  },
  unitCheck: {
    inspection: "Inspection", fit: "Fit", polarity: "Polarity", power_up: "Power-up", electrical: "Electrical",
    firmware: "Firmware", optical: "Optical",
  },
  unitState: { passed: "Passed", failed: "Failed", deferred: "Deferred", untested: "Untested", unavailable: "Unavailable", unknown: "Unknown" },
  assigned: { rig: "Rig", bench: "Bench", storage: "Storage", retired: "Retired", unassigned: "Unassigned", unknown: "Unknown" },
  readiness: {
    receipt_counted: "Receipt counted", units_identified: "Units identified",
    assembled_unit_passes_every_check: "An assembled unit passes every check",
    human_acceptance_recorded: "Human acceptance recorded", acceptance_covers_evidence: "Acceptance covers the evidence",
    unit_records_consistent: "Unit records are consistent", earlier_gates_passed: "Earlier gates passed",
    supplier_checks_met: "Supplier checks met", no_open_action: "No open action",
  },
  unavailable: {
    "no-producer": "Nothing reads this source on this host yet.",
    "source-missing": "The source is missing.",
    "source-unreadable": "The source could not be read.",
    "source-malformed": "The source is malformed, so nothing of it is shown.",
  },
  read: {
    "spawn-failed": "the reader could not be started",
    timeout: "the reader did not finish within 10 seconds",
    "exit-nonzero": "the reader ended with an error",
    "output-refused": "the reader's output did not match the contract and was refused",
  },
  conflict: {
    "wiring-usb-only-with-attachment": "The report says USB only and also names a carrier or a panel as attached.",
    "reported-usb-observed-absent": "The report says the devkit is on USB, but the rig host sees no serial candidate.",
    "reported-disconnected-observed-candidate": "The report says the devkit is disconnected, but the rig host sees a serial candidate.",
    "host-observations-disagree": "Observations of the rig host made close together disagree.",
    "prototype-result-before-receipt": "A gate after receipt has a result, but receipt has not passed.",
    "units-exceed-fabricated": "More units are counted than were fabricated.",
    "units-installed-exceed-received": "More units are counted as installed than were received.",
    "order-package-differs-from-record": "The ordered package differs from the package in the public record.",
    "order-gate-passed-without-evidence": "A gate is recorded as passed, but the attempt holds no evidence for it.",
    "reconciliation-open-for-passed-gate": "A supplier check is open for a gate that is recorded as passed.",
    "reconciliation-revision-differs": "The supplier checks are for a different revision than the prototype.",
    "acceptance-units-exceed-counts": "More units are registered than the unit counts hold.",
    "acceptance-units-without-receipt": "Units are registered, but no receipt is counted.",
    "acceptance-rig-assigned-to-several": "More than one unit is assigned to the rig.",
    "acceptance-rig-differs-from-reported-wiring": "A unit is assigned to the rig, but the reported wiring names no carrier.",
    "acceptance-recorded-without-passing-unit": "An acceptance is recorded, but no unit passes every check.",
    "acceptance-older-than-unit-evidence": "The acceptance is older than the newest unit evidence.",
    "acceptance-gate-passed-without-unit-result": "A gate is recorded as passed without a unit result behind it.",
  },
  issueSection: {
    record: "Public record", reported_wiring: "Reported wiring", host_observation: "Host observation", prototype: "Prototype",
    actions: "Actions", units: "Units", order: "Order", reconciliation: "Supplier checks", acceptance: "Acceptance",
  },
  issueCode: {
    "field-missing": "A field is missing", "unrecognized-value": "A value is not recognised", "unknown-key": "An unknown key was skipped",
    "time-malformed": "A date or time is malformed", "time-in-future": "A date or time is in the future",
    "entry-malformed": "An entry is malformed", truncated: "Entries were cut to the bound",
  },
} as const;

/** The section each conflict is listed in (AC-10). The first four are the rig's and block AC-9's positive lines. */
const CONFLICT_SECTION: Record<string, "rig" | "prototype" | "order" | "checks" | "units"> = {
  "wiring-usb-only-with-attachment": "rig", "reported-usb-observed-absent": "rig",
  "reported-disconnected-observed-candidate": "rig", "host-observations-disagree": "rig",
  "prototype-result-before-receipt": "prototype",
  "units-exceed-fabricated": "units", "units-installed-exceed-received": "units",
  "order-package-differs-from-record": "order", "order-gate-passed-without-evidence": "order",
  "reconciliation-open-for-passed-gate": "checks", "reconciliation-revision-differs": "checks",
  "acceptance-units-exceed-counts": "units", "acceptance-units-without-receipt": "units",
  "acceptance-rig-assigned-to-several": "units", "acceptance-rig-differs-from-reported-wiring": "units",
  "acceptance-recorded-without-passing-unit": "units", "acceptance-older-than-unit-evidence": "units",
  "acceptance-gate-passed-without-unit-result": "units",
};

const word = (table: Record<string, string>, v: string | boolean) => table[String(v)] ?? NOT_RECOGNISED.label;
const num = (n: number | null) => (n === null ? "not recorded" : String(n));

function St({ v, table = STATE, children }: { v: string; table?: Record<string, Entry>; children?: ReactNode }) {
  const s = table[v] ?? NOT_RECOGNISED;
  return <span className={`hw-st ${s.tone}`}>{MARK[s.mark](16)}{s.label}{children}</span>;
}

/* ------------------------------------------------------------------ the evidence the stories draw
   The shape follows schemas/scheduler/hardware-console-evidence.json (AC-4) with instants and days already
   formatted, as the app formats them with shared/lib/format. Every value is invented. */

type Unavailable = { status: "unavailable"; reason: keyof typeof WORDS.unavailable };
type Fresh = "current" | "stale" | "unknown";
export type Wiring = {
  status: "available"; source: string; reported_on: string | null; age: string | null; freshness: Fresh; devkit: string;
  connection: string; carrier_attached: boolean | "unknown"; panel_attached: boolean | "unknown"; optical_checks: string;
};
export type Host = {
  status: "available"; serial: string; freshness: Fresh; latest: { at: string; serial: string; age: string } | null;
  last_candidate: { at: string; age: string } | null; rejected: number; other_host: number;
};
export type Prototype = {
  status: "available"; revision: string; stage: string; checked_on: string | null; age: string | null; freshness: Fresh;
  requirements: { user_soldering: boolean | "unknown"; placements_per_board: number | null; permitted_omissions: number | null };
  gates: Record<keyof typeof WORDS.gate, string>;
};
export type Action = { category: string; owner: string; state: "open" | "resolved"; due: string; overdue_days: number | null; attempt: string; reminder: string };
export type Actions = { status: "available"; entries: Action[]; truncated: boolean };
export type Units = { status: "available"; fabricated: number | null; assembled: number | null; received: number | null; installed: number | null };
export type Order = {
  status: "available"; attempts: number; replaced: number;
  current: null | {
    disposition: string; batch_label: string; fabrication: string; assembly: string; shipment: string; replaces_earlier: boolean;
    package: string; evidence: Record<keyof typeof WORDS.evidenceKind, string>; age: string | null; freshness: Fresh;
  };
};
export type Reconciliation = {
  status: "available"; checks: Record<keyof typeof WORDS.check, { state: "met" | "open"; reasons: (keyof typeof WORDS.reason)[] }>;
  counts: Record<keyof typeof WORDS.count, number | null>; age: string | null; freshness: Fresh;
};
export type Acceptance = {
  status: "available"; other_attempts: number;
  current: null | {
    registered: number; assembled: number; bare: number; reworked: number; assigned: Record<keyof typeof WORDS.assigned, number>;
    checks: Record<keyof typeof WORDS.unitCheck, [number, number, number, number, number, number]>;
    passing_units: number; qualification: string; evidence_after_acceptance: boolean; age: string | null; freshness: Fresh;
  };
  readiness: Record<keyof typeof WORDS.readiness, "met" | "open">;
};
export type Evidence = {
  made: string;
  reported_wiring: Wiring | Unavailable; host_observation: Host | Unavailable; prototype: Prototype | Unavailable;
  actions: Actions | Unavailable; units: Units | Unavailable; order: Order | Unavailable;
  reconciliation: Reconciliation | Unavailable; acceptance: Acceptance | Unavailable;
  conflicts: (keyof typeof WORDS.conflict)[];
  issues: { section: keyof typeof WORDS.issueSection; code: keyof typeof WORDS.issueCode; count: number }[];
  /** Kept observations, newest first, consecutive equal states already folded into one run. */
  runs: { serial: string; from: string; to: string; count: number }[];
};
export type Read = { state: "ok"; at: string } | { state: "failed"; at: string; reason: keyof typeof WORDS.read };
/** The snapshot's `hardware` key. `old` is AC-12's rule, computed by the app from the two instants. */
export type Hardware = { read: Read; evidence: Evidence | null; old?: "age" | "failed" | "stale-snapshot" };

/* ------------------------------------------------------------------ shell with seven destinations */

export type ScreenName7 = "home" | "questions" | "history" | "actions" | "agents" | "parameters" | "hardware";
const SCREENS7: { id: ScreenName7; label: string; icon: (s?: number) => ReactNode }[] = [
  { id: "home", label: "Home", icon: Icon.home },
  { id: "questions", label: "Questions", icon: Icon.question },
  { id: "history", label: "History", icon: Icon.chart },
  { id: "actions", label: "Actions", icon: Icon.list },
  { id: "agents", label: "Agents", icon: Icon.bot },
  { id: "parameters", label: "Parameters", icon: Icon.sliders },
  { id: "hardware", label: "Hardware", icon: HwIcon.chip },
];
/** Below 720px the first four are tabs and the rest sit under More. */
const TABS = SCREENS7.slice(0, 4);
const UNDER_MORE = SCREENS7.slice(4);

export function Shell7({ screen, fresh = "fresh", openQuestions = 2, moreOpen, chip, alert, children }: {
  screen: ScreenName7; fresh?: Freshness; openQuestions?: number; moreOpen?: boolean;
  /** Replace the kit's chip and banner (the "no snapshot yet" state of spec 221). */
  chip?: ReactNode; alert?: ReactNode; children: ReactNode;
}) {
  const here = SCREENS7.find((s) => s.id === screen);
  const inMore = UNDER_MORE.some((s) => s.id === screen);
  return (
    <div className="c-root">
      {KIT_STYLE}
      <style>{CSS}</style>
      <nav className="c-rail" aria-label="Console">
        <div className="c-rail-inner">
          <div className="c-brand">panelator<span>maintainer console</span></div>
          {SCREENS7.map((s) => (
            <a key={s.id} className="c-nav" href={`#${s.id}`} aria-current={s.id === screen ? "page" : undefined}>
              {s.label}
              {s.id === "questions" && openQuestions > 0 ? <span className="c-count">{openQuestions}</span> : null}
            </a>
          ))}
          <div className="c-rail-foot">
            <span className="c-muted">Signed in as</span>
            <span className="c-strong">@maintainer</span>
            <button type="button" className="c-btn" style={{ alignSelf: "flex-start" }}>Sign out</button>
          </div>
        </div>
      </nav>
      <main className="c-main">
        <div className="c-inner">
          <header className="c-header">
            <h1>{here?.label}</h1>
            <div className="c-header-end">
              {chip ?? <FreshChip state={fresh} />}
              <button type="button" className="c-avatar" aria-label="Account: @maintainer">M</button>
            </div>
          </header>
          {alert ?? <FreshAlert state={fresh} />}
          {children}
        </div>
      </main>
      <nav className="c-tabs" aria-label="Console tabs">
        {TABS.map((s) => (
          <a key={s.id} className="c-tab" href={`#${s.id}`} aria-current={s.id === screen ? "page" : undefined}>
            <span className="c-tab-icon">
              {s.icon(22)}
              {s.id === "questions" && openQuestions > 0 ? <span className="c-count">{openQuestions}</span> : null}
            </span>
            {s.label}
          </a>
        ))}
        <button
          type="button" className={`c-tab hw-more${inMore ? " current" : ""}`} aria-expanded={moreOpen ? "true" : "false"}
          aria-controls="hw-more-sheet" aria-label={inMore ? `More: ${here?.label}, current screen` : "More screens"}
        >
          <span className="c-tab-icon">{HwIcon.more(22)}</span>
          More
        </button>
        {moreOpen ? (
          <div className="hw-sheet" id="hw-more-sheet">
            {UNDER_MORE.map((s) => (
              <a key={s.id} href={`#${s.id}`} aria-current={s.id === screen ? "page" : undefined}>{s.icon(22)}{s.label}</a>
            ))}
          </div>
        ) : null}
      </nav>
    </div>
  );
}

/** Spec 051's sign-in card, with this screen's name. */
export function SignInHardware() {
  return (
    <div className="c-root">
      {KIT_STYLE}
      <div className="c-signin">
        <div className="c-card">
          <div className="c-eyebrow">panelator · maintainer console</div>
          <h1>Sign in to see Hardware</h1>
          <p className="c-muted">Your session has ended or you have not signed in on this device. Only the maintainer's GitHub login can sign in.</p>
          <a className="c-btn c-gh" href="#auth-login">{Icon.github()} Sign in with GitHub</a>
          <p className="c-sm c-muted">After sign-in you return to Hardware.</p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ small parts of the page */

const GITHUB = "https://github.com/adam26davidson/panelator/blob/main/hardware/";
function Out({ file }: { file: "status.yaml" | "tracking.md" }) {
  return <a className="c-link" href={`${GITHUB}${file}`} target="_blank" rel="noreferrer">hardware/{file} {Icon.external(16)}</a>;
}

function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="c-section" aria-label={title}>
      <div className="c-section-head"><h2>{title}</h2>{aside ? <span className="c-sm c-muted">{aside}</span> : null}</div>
      {children}
    </section>
  );
}

/** AC-11: the heading, "Unavailable" and the reason's sentence, and none of the section's gates, checks or counts. */
function Missing({ title, reason }: { title: string; reason: string }) {
  return (
    <Section title={title}>
      <div className="hw-none">
        <St v="unavailable" />
        <span>{word(WORDS.unavailable, reason)}</span>
      </div>
    </Section>
  );
}

function Conflicts({ ev, section }: { ev: Evidence; section: string }) {
  const mine = ev.conflicts.filter((c) => CONFLICT_SECTION[c] === section);
  return (
    <>
      {mine.map((c) => (
        <div key={c} className="hw-flag" role="note">
          {Icon.alert(18)}
          <span><b>Conflict.</b> {WORDS.conflict[c]} Both are shown as given; neither is corrected here.</span>
        </div>
      ))}
    </>
  );
}

function KV({ k, children }: { k: string; children: ReactNode }) {
  return <div className="c-kv"><dt>{k}</dt><dd>{children}</dd></div>;
}

function Tally({ states, good, noun }: { states: string[]; good: "passed" | "met"; noun: string }) {
  return <>{states.filter((s) => s === good).length} of {states.length} {noun} {good}</>;
}

const asOf = (age: string | null, old: boolean, made: string) => (age === null ? "not recorded" : old ? `${age}, as of ${made}` : age);

/* ------------------------------------------------------------------ the rig section (AC-9, AC-10) */

function serialAnswer(h: Hardware, ev: Evidence): { positive: boolean; why?: string } {
  const host = ev.host_observation;
  const rigConflict = ev.conflicts.find((c) => CONFLICT_SECTION[c] === "rig");
  if (host.status === "unavailable") return { positive: false, why: `the host observation is unavailable: ${word(WORDS.unavailable, host.reason).toLowerCase()}` };
  if (h.old === "failed") return { positive: false, why: `the evidence is old: the last read failed, and this is what the rig host saw ${ev.made}.` };
  if (h.old) return { positive: false, why: `the evidence is old: it was made ${ev.made}.` };
  if (rigConflict) return { positive: false, why: "the evidence is in conflict (see below)." };
  if (host.serial === "absent") return { positive: false, why: "the rig host sees no serial candidate." };
  if (host.serial === "ambiguous") return { positive: false, why: "the rig host sees more than one serial candidate and chooses none." };
  if (host.serial !== "candidate") return { positive: false, why: "the rig host could not tell whether a serial candidate is present." };
  if (host.freshness !== "current") return { positive: false, why: "the latest observation is stale." };
  return { positive: true };
}

function opticalAnswer(ev: Evidence): { possible: boolean; why?: string } {
  const w = ev.reported_wiring;
  if (w.status === "unavailable") return { possible: false, why: `the reported wiring is unavailable: ${word(WORDS.unavailable, w.reason).toLowerCase()}` };
  if (ev.conflicts.some((c) => CONFLICT_SECTION[c] === "rig")) return { possible: false, why: "the evidence is in conflict (see below)." };
  if (w.optical_checks === "reported-available" && w.freshness === "current") return { possible: true };
  if (w.optical_checks === "unavailable" && w.connection === "usb-only") return { possible: false, why: "the reported wiring is USB only, with no panel." };
  if (w.optical_checks === "unavailable") return { possible: false, why: "the reported wiring names no panel." };
  if (w.freshness !== "current") return { possible: false, why: "the wiring report is stale." };
  return { possible: false, why: "the report does not say whether a panel is attached." };
}

function Rig({ h, ev }: { h: Hardware; ev: Evidence }) {
  const old = Boolean(h.old);
  const serial = serialAnswer(h, ev);
  const optical = opticalAnswer(ev);
  const w = ev.reported_wiring;
  const host = ev.host_observation;
  const usbOnly = w.status === "available" && w.connection === "usb-only" && w.panel_attached === false;
  return (
    <Section title="The rig today">
      <div className="c-card hw-stack">
        <div>
          <div className="hw-answer">
            <div>
              <h3 className="hw-h3">Serial work</h3>
              <p className="hw-lede">Driver and frame tests over the serial port</p>
            </div>
            <div className="hw-tight">
              {serial.positive ? (
                <p className="verdict present">{HwIcon.dot(22)}A serial candidate is present on the rig host</p>
              ) : (
                <>
                  <p className="verdict not">{HwIcon.slash(22)}Not established</p>
                  <p>Why: {serial.why}</p>
                </>
              )}
            </div>
          </div>
          <div className="hw-answer">
            <div>
              <h3 className="hw-h3">Optical and on-panel checks</h3>
              <p className="hw-lede">Reading a code, scanning a QR code, looking at the panel</p>
            </div>
            <div className="hw-tight">
              {optical.possible ? (
                <p className="verdict present">{HwIcon.dot(22)}Reported possible by the maintainer; a report, not an observation</p>
              ) : (
                <>
                  <p className="verdict off">{HwIcon.dash(22)}Unavailable</p>
                  <p>Why: {optical.why}</p>
                </>
              )}
              {usbOnly ? <p>A green HIL run on this wiring is no optical result.</p> : null}
            </div>
          </div>
        </div>
        <div>
          <h3 className="hw-h3" style={{ marginBottom: 8 }}>The limits, whatever the lines above say</h3>
          <ul className="hw-limits">
            <li>{HwIcon.dash(16)}<span>A serial candidate and a HIL run do not establish the board's identity, the carrier, the ribbon, the panel, external power or optical output.</span></li>
            <li>{HwIcon.dash(16)}<span>Only the HIL workflow opens, resets or flashes the board. This page opens no port.</span></li>
            <li>{HwIcon.dash(16)}<span>The wiring changes only by the maintainer's report in hardware/status.yaml, never by an observation.</span></li>
          </ul>
        </div>
      </div>

      <div className="c-card hw-stack">
        <div className="hw-two">
          <div className="hw-group" role="group" aria-label="Reported wiring">
            <div className="hw-group-head">
              <h3 className="hw-h3">Reported wiring</h3>
              <span className="c-badge">A report</span>
            </div>
            {w.status === "unavailable" ? (
              <div className="hw-tight c-muted"><St v="unavailable" /><span>{word(WORDS.unavailable, w.reason)}</span></div>
            ) : (
              <>
                <dl className="hw-kvs">
                  <KV k="Source">{word(WORDS.source, w.source)}</KV>
                  <KV k="Reported on">{w.reported_on ?? "not recorded"}</KV>
                  <KV k="Age">{asOf(w.age, old, ev.made)}</KV>
                  <KV k="Freshness"><St v={w.freshness} /></KV>
                  <KV k="Devkit">{word(WORDS.devkit, w.devkit)}</KV>
                  <KV k="Connection">{word(WORDS.connection, w.connection)}</KV>
                  <KV k="Carrier">{word(WORDS.tri, w.carrier_attached)}</KV>
                  <KV k="Panel">{word(WORDS.tri, w.panel_attached)}</KV>
                </dl>
                {w.freshness === "stale" ? (
                  <div className="hw-flag plain" role="note">{Icon.alert(18)}<span>This report is stale. Its age attaches and detaches nothing: the values stand as reported until the maintainer reports again.</span></div>
                ) : null}
              </>
            )}
          </div>
          <div className="hw-group" role="group" aria-label="Observed on the rig host">
            <div className="hw-group-head">
              <h3 className="hw-h3">Observed on the rig host</h3>
              <span className="c-badge">An observation</span>
            </div>
            {host.status === "unavailable" ? (
              <div className="hw-tight c-muted"><St v="unavailable" /><span>{word(WORDS.unavailable, host.reason)}</span></div>
            ) : (
              <dl className="hw-kvs">
                <KV k="Latest state">{host.latest ? <St v={host.latest.serial} /> : "no observation kept"}</KV>
                <KV k="Observed">{host.latest ? host.latest.at : "not recorded"}</KV>
                <KV k="Age">{host.latest ? asOf(host.latest.age, old, ev.made) : "not recorded"}</KV>
                <KV k="Freshness"><St v={old ? "stale" : host.freshness} /></KV>
                <KV k="Last candidate">{host.last_candidate ? host.last_candidate.at : "none kept"}</KV>
                <KV k="Its age">{host.last_candidate ? asOf(host.last_candidate.age, old, ev.made) : "not recorded"}</KV>
                <KV k="Rejected observations">{host.rejected}</KV>
                <KV k="From another host">{host.other_host}</KV>
              </dl>
            )}
          </div>
        </div>
        <Conflicts ev={ev} section="rig" />
        <p className="hw-lede">The two are kept apart: a report is what the maintainer said was wired, an observation is a directory listing on the rig host. Neither is turned into the other.</p>
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------ prototype, order, actions, checks, units, history */

function PrototypeSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const p = ev.prototype;
  if (p.status === "unavailable") return <Missing title="Prototype" reason={p.reason} />;
  const gates = Object.keys(WORDS.gate) as (keyof typeof WORDS.gate)[];
  return (
    <Section title="Prototype" aside={<Tally states={gates.map((g) => p.gates[g])} good="passed" noun="gates" />}>
      <div className="c-card hw-stack">
        <dl className="hw-kvs wide">
          <KV k="Revision"><span className="c-mono">{p.revision}</span></KV>
          <KV k="Stage">{word(WORDS.stage, p.stage)}</KV>
          <KV k="Checked on">{p.checked_on ?? "not recorded"}{p.age ? ` (${asOf(p.age, old, ev.made)})` : ""}</KV>
          <KV k="Freshness of the check"><St v={p.freshness} /></KV>
          <KV k="User soldering">{word(WORDS.soldering, p.requirements.user_soldering)}</KV>
          <KV k="Placements per board">{num(p.requirements.placements_per_board)}</KV>
          <KV k="Permitted omissions">{num(p.requirements.permitted_omissions)}</KV>
        </dl>
        <Conflicts ev={ev} section="prototype" />
        <div>
          <h3 className="hw-h3">Gates</h3>
          <ul className="hw-rows cols">
            {gates.map((g) => <li key={g}><span>{WORDS.gate[g]}</span><St v={p.gates[g]} /></li>)}
          </ul>
        </div>
      </div>
    </Section>
  );
}

function OrderSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const o = ev.order;
  if (o.status === "unavailable") return <Missing title="Order" reason={o.reason} />;
  const c = o.current;
  const kinds = Object.keys(WORDS.evidenceKind) as (keyof typeof WORDS.evidenceKind)[];
  return (
    <Section title="Order" aside={`${o.attempts} ${o.attempts === 1 ? "attempt" : "attempts"} · ${o.replaced} replaced`}>
      <div className="c-card hw-stack">
        {c === null ? <p className="c-strong">No current attempt</p> : (
          <>
            {c.replaces_earlier ? (
              <div className="hw-flag plain" role="note">{Icon.alert(18)}<span>The current attempt replaces an earlier one and inherits no approval from it.</span></div>
            ) : null}
            <div>
              <h3 className="hw-h3">The current attempt: five separate states</h3>
              <p className="hw-lede">The manufacturer's label is the name the manufacturer shows for the batch. It is not a state of fabrication.</p>
            </div>
            <dl className="hw-kvs five">
              <KV k="Disposition">{word(WORDS.disposition, c.disposition)}</KV>
              <KV k="Manufacturer's label">{word(WORDS.batch, c.batch_label)}</KV>
              <KV k="Fabrication">{word(WORDS.job, c.fabrication)}</KV>
              <KV k="Assembly">{word(WORDS.job, c.assembly)}</KV>
              <KV k="Shipment">{word(WORDS.shipment, c.shipment)}</KV>
            </dl>
            <dl className="hw-kvs wide">
              <KV k="Ordered package">{word(WORDS.pkg, c.package)}</KV>
              <KV k="Last observed">{asOf(c.age, old, ev.made)}</KV>
              <KV k="Freshness"><St v={c.freshness} /></KV>
            </dl>
            <Conflicts ev={ev} section="order" />
            <div>
              <h3 className="hw-h3">Evidence held for this attempt</h3>
              <ul className="hw-rows cols">
                {kinds.map((k) => <li key={k}><span>{WORDS.evidenceKind[k]}</span><St v={c.evidence[k]} /></li>)}
              </ul>
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

const DUE_RANK: Record<string, number> = { overdue: 0, today: 1, scheduled: 2, none: 3, unreadable: 4 };

function ActionRowView({ a }: { a: Action }) {
  return (
    <li className="c-trow hw-actions-grid">
      <div className="hw-cell first"><span className="k c-only-narrow">Category</span><span className="v">{word(WORDS.category, a.category)}</span></div>
      <div className="hw-cell"><span className="k c-only-narrow">Owner</span><span className="v">{word(WORDS.owner, a.owner)}</span></div>
      <div className="hw-cell"><span className="k c-only-narrow">State</span><span><St v={a.state} /></span></div>
      <div className="hw-cell full"><span className="k c-only-narrow">Due</span>
        <span><St v={a.due} table={DUE}>{a.due === "overdue" ? ` by ${a.overdue_days === null ? "an unrecorded time" : a.overdue_days === 1 ? "1 day" : `${a.overdue_days} days`}` : ""}</St></span>
      </div>
      <div className="hw-cell"><span className="k c-only-narrow">Attempt</span><span className="v">{word(WORDS.attempt, a.attempt)}</span></div>
      <div className="hw-cell"><span className="k c-only-narrow">Reminder</span><span className="v">{word(WORDS.reminder, a.reminder)}</span></div>
    </li>
  );
}

function ActionsSection({ ev, resolvedOpen }: { ev: Evidence; resolvedOpen?: boolean }) {
  const a = ev.actions;
  if (a.status === "unavailable") return <Missing title="Actions" reason={a.reason} />;
  const open = a.entries.filter((x) => x.state === "open").sort((x, y) => (DUE_RANK[x.due] ?? 9) - (DUE_RANK[y.due] ?? 9));
  const resolved = a.entries.filter((x) => x.state !== "open");
  const overdue = open.filter((x) => x.due === "overdue").length;
  return (
    <Section title="Actions" aside={`${open.length} open · ${overdue} overdue · ${resolved.length} resolved`}>
      <p className="hw-lede">Who owes what, and whether it is due. A reminder is not permission to act: nothing is ordered, paid, approved or sent from here.</p>
      {a.truncated ? (
        <div className="hw-flag plain" role="note">{Icon.alert(18)}<span>More actions exist in the register than the {a.entries.length} shown here.</span></div>
      ) : null}
      <div className="c-card c-tbody">
        <div className="c-thead hw-actions-grid" aria-hidden="true">
          <span>Category</span><span>Owner</span><span>State</span><span>Due</span><span>Attempt</span><span>Reminder</span>
        </div>
        {open.length === 0 ? <p className="c-trow c-muted">No open action.</p> : <ul>{open.map((x, i) => <ActionRowView key={`o${i}`} a={x} />)}</ul>}
        {resolved.length > 0 ? (
          <>
            <button type="button" className="hw-toggle" aria-expanded={resolvedOpen ? "true" : "false"} aria-controls="hw-resolved">
              <span>{resolvedOpen ? "Hide" : "Show"} {resolved.length} resolved {resolved.length === 1 ? "action" : "actions"}</span>
              {Icon.chevron(18)}
            </button>
            {resolvedOpen ? <ul id="hw-resolved">{resolved.map((x, i) => <ActionRowView key={`r${i}`} a={x} />)}</ul> : null}
          </>
        ) : null}
      </div>
    </Section>
  );
}

function ChecksSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const r = ev.reconciliation;
  if (r.status === "unavailable") return <Missing title="Supplier checks" reason={r.reason} />;
  const checks = Object.keys(WORDS.check) as (keyof typeof WORDS.check)[];
  const counts = Object.keys(WORDS.count) as (keyof typeof WORDS.count)[];
  return (
    <Section title="Supplier checks" aside={<Tally states={checks.map((c) => r.checks[c].state)} good="met" noun="checks" />}>
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="checks" />
        <ul className="hw-rows" aria-label="The nine checks">
          {checks.map((c) => (
            <li key={c}>
              <span>{WORDS.check[c]}</span><St v={r.checks[c].state} />
              {r.checks[c].reasons.length > 0 ? (
                <span className="why">Open because {r.checks[c].reasons.map((x) => WORDS.reason[x]).join("; ")}.</span>
              ) : null}
            </li>
          ))}
        </ul>
        <div>
          <h3 className="hw-h3" style={{ marginBottom: 12 }}>Counts from the supplier's exports</h3>
          <dl className="hw-kvs wide seven">
            {counts.map((c) => <KV key={c} k={WORDS.count[c]}>{num(r.counts[c])}</KV>)}
          </dl>
        </div>
        <dl className="hw-kvs wide">
          <KV k="Last checked">{asOf(r.age, old, ev.made)}</KV>
          <KV k="Freshness"><St v={r.freshness} /></KV>
        </dl>
      </div>
    </Section>
  );
}

function UnitsSection({ ev, old }: { ev: Evidence; old: boolean }) {
  const u = ev.units;
  const acc = ev.acceptance;
  if (u.status === "unavailable" && acc.status === "unavailable") return <Missing title="Units and acceptance" reason={acc.reason} />;
  const cur = acc.status === "available" ? acc.current : null;
  const gates = Object.keys(WORDS.readiness) as (keyof typeof WORDS.readiness)[];
  const unitChecks = Object.keys(WORDS.unitCheck) as (keyof typeof WORDS.unitCheck)[];
  const states = Object.keys(WORDS.unitState) as (keyof typeof WORDS.unitState)[];
  const places = Object.keys(WORDS.assigned) as (keyof typeof WORDS.assigned)[];
  return (
    <Section
      title="Units and acceptance"
      aside={acc.status === "available" ? <Tally states={gates.map((g) => acc.readiness[g])} good="met" noun="readiness gates" /> : undefined}
    >
      <div className="c-card hw-stack">
        <Conflicts ev={ev} section="units" />
        <div>
          <h3 className="hw-h3" style={{ marginBottom: 12 }}>Unit counts</h3>
          {u.status === "unavailable" ? (
            <div className="hw-tight c-muted"><St v="unavailable" /><span>{word(WORDS.unavailable, u.reason)}</span></div>
          ) : (
            <dl className="hw-kvs wide">
              <KV k="Fabricated">{num(u.fabricated)}</KV><KV k="Assembled">{num(u.assembled)}</KV>
              <KV k="Received">{num(u.received)}</KV><KV k="Installed">{num(u.installed)}</KV>
            </dl>
          )}
        </div>
        {acc.status === "unavailable" ? (
          <div className="hw-tight c-muted"><h3 className="hw-h3">Acceptance</h3><St v="unavailable" /><span>{word(WORDS.unavailable, acc.reason)}</span></div>
        ) : cur === null ? (
          <p className="c-strong">No unit is registered for the current attempt.</p>
        ) : (
          <>
            <div>
              <h3 className="hw-h3" style={{ marginBottom: 12 }}>Registered units of the current attempt</h3>
              <dl className="hw-kvs wide">
                <KV k="Registered">{cur.registered}</KV><KV k="Assembled">{cur.assembled}</KV>
                <KV k="Bare">{cur.bare}</KV><KV k="Reworked">{cur.reworked}</KV>
              </dl>
            </div>
            <div>
              <h3 className="hw-h3" style={{ marginBottom: 12 }}>Where units are assigned</h3>
              <dl className="hw-kvs wide six">
                {places.map((p) => <KV key={p} k={WORDS.assigned[p]}>{cur.assigned[p]}</KV>)}
              </dl>
            </div>
            <div>
              <h3 className="hw-h3">Unit checks: units in each state</h3>
              <table className="hw-matrix">
                <thead>
                  <tr><th scope="col">Check</th>{states.map((s) => <th key={s} scope="col">{WORDS.unitState[s]}</th>)}</tr>
                </thead>
                <tbody>
                  {unitChecks.map((c) => (
                    <tr key={c}>
                      <th scope="row">{WORDS.unitCheck[c]}</th>
                      {states.map((s, i) => <td key={s} data-label={WORDS.unitState[s]} className={cur.checks[c][i] === 0 ? "zero" : undefined}>{cur.checks[c][i]}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="hw-kvs wide">
              <KV k="Units passing every check">{cur.passing_units}</KV>
              <KV k="Qualification"><St v={cur.qualification} /></KV>
              <KV k="Unit evidence last recorded">{asOf(cur.age, old, ev.made)}</KV>
              <KV k="Freshness"><St v={cur.freshness} /></KV>
            </dl>
            {cur.evidence_after_acceptance ? (
              <div className="hw-flag" role="note">{Icon.alert(18)}<span><b>Evidence after acceptance.</b> Unit evidence was recorded after this acceptance, so the acceptance does not cover it.</span></div>
            ) : null}
          </>
        )}
        {acc.status === "available" ? (
          <div>
            <h3 className="hw-h3">Readiness gates</h3>
            <ul className="hw-rows cols">
              {gates.map((g) => <li key={g}><span>{WORDS.readiness[g]}</span><St v={acc.readiness[g]} /></li>)}
            </ul>
          </div>
        ) : null}
      </div>
    </Section>
  );
}

function HistorySection({ ev, old }: { ev: Evidence; old: boolean }) {
  const host = ev.host_observation;
  const o = ev.order;
  const acc = ev.acceptance;
  const kept = ev.runs.reduce((n, r) => n + r.count, 0);
  return (
    <Section title="History" aside={`${kept} of at most 16 observations kept`}>
      <div className="c-card hw-stack">
        <div>
          <h3 className="hw-h3">Observations of the rig host, newest first</h3>
          {ev.runs.length === 0 ? <p className="c-muted">No observation is kept.</p> : (
            <ul className="hw-runs">
              {ev.runs.map((r) => (
                <li key={r.from}>
                  <span><St v={r.serial} /></span>
                  <span>{r.count === 1 ? r.from : `${r.from} to ${r.to}`}</span>
                  <span className="n c-muted">{r.count} {r.count === 1 ? "observation" : "observations"}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <dl className="hw-kvs wide">
          <KV k="Last candidate">{host.status === "available" && host.last_candidate ? `${host.last_candidate.at} (${asOf(host.last_candidate.age, old, ev.made)})` : "none kept"}</KV>
          <KV k="Earlier attempts">{o.status === "available" ? Math.max(o.attempts - (o.current ? 1 : 0), 0) : "unavailable"}</KV>
          <KV k="Replaced attempts">{o.status === "available" ? o.replaced : "unavailable"}</KV>
          <KV k="Unit records of other attempts">{acc.status === "available" ? acc.other_attempts : "unavailable"}</KV>
        </dl>
        <p className="hw-lede">An earlier attempt's records stay in the register and count for nothing here. This is not a log of changes: it holds what the summary and the kept observations hold.</p>
      </div>
    </Section>
  );
}

function NotesSection({ ev }: { ev: Evidence }) {
  if (ev.issues.length === 0) return null;
  return (
    <Section title="Reader notes" aside="what the reader skipped or could not read">
      <div className="c-card">
        <table className="hw-notes">
          <thead><tr><th scope="col">Section</th><th scope="col">Note</th><th scope="col">Count</th></tr></thead>
          <tbody>
            {ev.issues.map((i) => (
              <tr key={`${i.section}-${i.code}`}><td>{WORDS.issueSection[i.section]}</td><td>{WORDS.issueCode[i.code]}</td><td>{i.count}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------------ the page */

function Intro({ h }: { h?: Hardware }) {
  const ev = h?.evidence;
  return (
    <div className="hw-intro">
      <p>
        Read only: this page changes nothing.
        {ev && h.read.state === "ok" ? ` Evidence made ${ev.made}; the scheduler reads it every 10 minutes.` : ""}
      </p>
      <div className="hw-links"><Out file="status.yaml" /><Out file="tracking.md" /></div>
    </div>
  );
}

/** AC-12: old evidence stays on the page under this notice. It never collapses. */
function OldNotice({ h, ev }: { h: Hardware; ev: Evidence }) {
  if (!h.old) return null;
  if (h.read.state === "failed")
    return (
      <div className="c-alert offline hw-old" role="status">
        {Icon.alert(22)}
        <div>
          <strong>The hardware reader failed; this evidence is old</strong>
          The last read, {h.read.at}, failed: {WORDS.read[h.read.reason]}. Shown below is the last evidence it made, {ev.made}.
          Every age is as of {ev.made}, and nothing below says what the rig is doing now.
        </div>
      </div>
    );
  return (
    <div className="c-alert stale hw-old" role="status">
      {Icon.alert(22)}
      <div>
        <strong>This evidence is old</strong>
        {h.old === "stale-snapshot"
          ? `It was made ${ev.made} and the snapshot that carries it has not been renewed since.`
          : `It was made ${ev.made}, more than 30 minutes before the snapshot that carries it.`}
        {" "}Every age is as of {ev.made}, and nothing below says what the rig is doing now.
      </div>
    </div>
  );
}

export function HardwarePage({ h, fresh, resolvedOpen }: { h?: Hardware; fresh?: Freshness; resolvedOpen?: boolean }) {
  const ev = h?.evidence ?? null;
  const old = Boolean(h?.old);
  return (
    <Shell7 screen="hardware" fresh={fresh}>
      <Intro h={h} />
      {h === undefined ? (
        <div className="hw-none" role="status">
          <h2 className="hw-h3">No hardware evidence has been read</h2>
          <span>The scheduler reads it on its first pass and then every 10 minutes, when it runs with a console block. Until a read is accepted this page shows no section.</span>
        </div>
      ) : ev === null && h.read.state === "failed" ? (
        <div className="c-alert offline hw-old" role="status">
          {Icon.x(22)}
          <div>
            <strong>The hardware reader failed and no evidence is kept</strong>
            The last read, {h.read.at}, failed: {WORDS.read[h.read.reason]}. No earlier read was accepted, so this page shows no section. The scheduler tries again every 10 minutes.
          </div>
        </div>
      ) : ev === null ? null : (
        <>
          <OldNotice h={h} ev={ev} />
          <Rig h={h} ev={ev} />
          <PrototypeSection ev={ev} old={old} />
          <OrderSection ev={ev} old={old} />
          <ActionsSection ev={ev} resolvedOpen={resolvedOpen} />
          <ChecksSection ev={ev} old={old} />
          <UnitsSection ev={ev} old={old} />
          <HistorySection ev={ev} old={old} />
          <NotesSection ev={ev} />
        </>
      )}
    </Shell7>
  );
}
