// The Hardware screen (spec 446 AC-7 to AC-15): one story for each case of the spec's UI design section.
// Every value is invented. The cases follow the fixtures of AC-16.
import { Skel } from "../../051-console/design/console-kit.tsx";
import { WaitingMessage } from "../../221-console-running-stage-and-first-snapshot/design/snapshot-kit.tsx";
import {
  type Acceptance, type Action, type Actions, type Evidence, type Hardware, HardwarePage, type Host, type Order, type Prototype,
  type Reconciliation, Shell7, SignInHardware, type Units, type Wiring,
} from "./hardware-kit.tsx";

export default { title: "hardware" };

/* ------------------------------------------------------------------ the USB-only case of #446 */

const wiring: Wiring = {
  status: "available", source: "maintainer", reported_on: "15 Dec 2026", age: "10 days", freshness: "current",
  devkit: "ESP32-S3-N16R8", connection: "usb-only", carrier_attached: false, panel_attached: false, optical_checks: "unavailable",
};
const host: Host = {
  status: "available", serial: "candidate", freshness: "current",
  latest: { at: "today 10:36", serial: "candidate", age: "14 s" }, last_candidate: { at: "today 10:36", age: "14 s" },
  rejected: 0, other_host: 0,
};
const prototype: Prototype = {
  status: "available", revision: "A2", stage: "awaiting-manufacturer", checked_on: "15 Dec 2026", age: "10 days", freshness: "current",
  requirements: { user_soldering: false, placements_per_board: 52, permitted_omissions: 0 },
  gates: {
    local_design_checks: "passed", selected_bom_match: "passed", placement_preview: "preliminary", final_assembly_report: "pending",
    j4_four_contacts_and_two_anchors: "pending", j3_max_220C_10s_process: "pending", manual_placement_approval: "pending",
    receipt: "pending", fit_and_polarity: "untested", electrical_validation: "untested", optical_validation: "untested",
  },
};
const order: Order = {
  status: "available", attempts: 1, replaced: 0,
  current: {
    disposition: "under-investigation", batch_label: "awaiting-review", fabrication: "data-preparation", assembly: "review",
    shipment: "not-shipped", replaces_earlier: false, package: "matches-record",
    evidence: { local_package: "held", submission_receipt: "held", selected_bom: "held", placement_preview: "held", final_engineering_report: "pending" },
    age: "3 days", freshness: "current",
  },
};
const act = (category: string, owner: string, state: Action["state"], due: string, attempt = "current", overdue_days: number | null = null, reminder = "automatic"): Action =>
  ({ category, owner, state, due, overdue_days, attempt, reminder });
const actions: Actions = {
  status: "available", truncated: false,
  entries: [
    act("engineering-report-review", "manufacturer", "open", "scheduled"),
    act("follow-up", "maintainer", "open", "today"),
    act("placement-review", "maintainer", "resolved", "none"),
  ],
};
const reconciliation: Reconciliation = {
  status: "available",
  checks: {
    local_package: { state: "met", reasons: [] }, submitted_package: { state: "met", reasons: [] }, selected_bom: { state: "met", reasons: [] },
    all_placements: { state: "open", reasons: ["preview-only"] }, matching_parts: { state: "open", reasons: ["preview-only"] },
    orientations: { state: "open", reasons: ["rotation-basis-unknown"] }, connector_confirmations: { state: "open", reasons: ["confirmation-missing"] },
    process_confirmations: { state: "open", reasons: ["confirmation-missing"] }, human_disposition: { state: "open", reasons: ["disposition-missing"] },
  },
  counts: { required: 52, selected: 52, assembled: null, omitted: null, substituted: 0, rotation_changes: null, exports_other_attempts: 0 },
  age: "3 days", freshness: "current",
};
const units: Units = { status: "available", fabricated: null, assembled: null, received: null, installed: null };
const allOpen: Acceptance["readiness"] = {
  receipt_counted: "open", units_identified: "open", assembled_unit_passes_every_check: "open", human_acceptance_recorded: "open",
  acceptance_covers_evidence: "open", unit_records_consistent: "met", earlier_gates_passed: "open", supplier_checks_met: "open", no_open_action: "open",
};
const acceptance: Acceptance = { status: "available", other_attempts: 0, current: null, readiness: allOpen };

const usbOnly: Evidence = {
  made: "today 10:36",
  reported_wiring: wiring, host_observation: host, prototype, actions, units, order, reconciliation, acceptance,
  conflicts: [], issues: [],
  runs: [{ serial: "candidate", from: "today 08:06", to: "today 10:36", count: 16 }],
};
const ok = (evidence: Evidence): Hardware => ({ read: { state: "ok", at: "today 10:36" }, evidence });

/* ------------------------------------------------------------------ the other cases */

const boardAbsent: Evidence = {
  ...usbOnly,
  host_observation: {
    ...host, serial: "absent", latest: { at: "today 10:36", serial: "absent", age: "14 s" },
    last_candidate: { at: "today 09:46", age: "50 min" },
  },
  conflicts: ["reported-usb-observed-absent"],
  runs: [
    { serial: "absent", from: "today 09:56", to: "today 10:36", count: 5 },
    { serial: "candidate", from: "today 08:06", to: "today 09:46", count: 11 },
  ],
};

const unitChecks = (rows: [number, number, number, number, number, number][]) => ({
  inspection: rows[0], fit: rows[1], polarity: rows[2], power_up: rows[3], electrical: rows[4], firmware: rows[5], optical: rows[6],
});

const conflicting: Evidence = {
  ...usbOnly,
  reported_wiring: { ...wiring, carrier_attached: true, optical_checks: "unknown" },
  order: { ...order, current: order.current && { ...order.current, package: "differs-from-record" } },
  units: { status: "available", fabricated: 5, assembled: 2, received: 5, installed: 0 },
  acceptance: {
    status: "available", other_attempts: 0,
    current: {
      registered: 2, assembled: 2, bare: 0, reworked: 0, assigned: { rig: 0, bench: 2, storage: 0, retired: 0, unassigned: 0, unknown: 0 },
      checks: unitChecks([[2, 0, 0, 0, 0, 0], [1, 1, 0, 0, 0, 0], [1, 0, 0, 1, 0, 0], [0, 0, 0, 2, 0, 0], [0, 0, 0, 2, 0, 0], [0, 0, 0, 2, 0, 0], [0, 0, 0, 0, 2, 0]]),
      passing_units: 0, qualification: "accepted", evidence_after_acceptance: false, age: "2 days", freshness: "current",
    },
    readiness: { ...allOpen, receipt_counted: "met", units_identified: "met", human_acceptance_recorded: "met" },
  },
  conflicts: ["wiring-usb-only-with-attachment", "order-package-differs-from-record", "acceptance-recorded-without-passing-unit"],
};

const replacement: Evidence = {
  ...usbOnly,
  order: {
    status: "available", attempts: 2, replaced: 1,
    current: {
      disposition: "submitted", batch_label: "in-production", fabrication: "in-production", assembly: "not-started", shipment: "not-shipped",
      replaces_earlier: true, package: "matches-record",
      evidence: { local_package: "held", submission_receipt: "held", selected_bom: "held", placement_preview: "pending", final_engineering_report: "pending" },
      age: "1 day", freshness: "current",
    },
  },
  actions: {
    status: "available", truncated: false,
    entries: [
      act("placement-review", "maintainer", "open", "scheduled"),
      act("engineering-report-review", "manufacturer", "open", "overdue", "current", 3),
      act("follow-up", "maintainer", "open", "today"),
      act("investigation", "manufacturer", "open", "none", "earlier", null, "manual"),
      act("hold", "maintainer", "resolved", "none", "earlier"),
      act("follow-up", "manufacturer", "resolved", "none", "earlier"),
    ],
  },
  acceptance: { ...acceptance, other_attempts: 0 },
};

const noProducer = { status: "unavailable", reason: "no-producer" } as const;
const noRegister: Evidence = {
  ...usbOnly, actions: noProducer, units: noProducer, order: noProducer, reconciliation: noProducer, acceptance: noProducer,
};

const offline: Evidence = { ...usbOnly, made: "today 09:06", runs: [{ serial: "candidate", from: "today 06:36", to: "today 09:06", count: 16 }],
  host_observation: { ...host, latest: { at: "today 09:06", serial: "candidate", age: "14 s" }, last_candidate: { at: "today 09:06", age: "14 s" } } };

const accepted: Evidence = {
  ...usbOnly,
  reported_wiring: { ...wiring, reported_on: "20 Dec 2026", age: "5 days", connection: "external-power", carrier_attached: true, panel_attached: true, optical_checks: "reported-available" },
  prototype: {
    ...prototype, stage: "received", checked_on: "22 Dec 2026", age: "3 days",
    gates: {
      local_design_checks: "passed", selected_bom_match: "passed", placement_preview: "passed", final_assembly_report: "passed",
      j4_four_contacts_and_two_anchors: "passed", j3_max_220C_10s_process: "passed", manual_placement_approval: "passed",
      receipt: "passed", fit_and_polarity: "passed", electrical_validation: "passed", optical_validation: "passed",
    },
  },
  order: {
    status: "available", attempts: 2, replaced: 1,
    current: {
      disposition: "completed", batch_label: "delivered", fabrication: "completed", assembly: "completed", shipment: "delivered",
      replaces_earlier: true, package: "matches-record",
      evidence: { local_package: "held", submission_receipt: "held", selected_bom: "held", placement_preview: "held", final_engineering_report: "held" },
      age: "6 days", freshness: "current",
    },
  },
  actions: { status: "available", truncated: false, entries: [act("receipt-check", "maintainer", "resolved", "none"), act("unit-test", "maintainer", "resolved", "none")] },
  reconciliation: {
    status: "available",
    checks: {
      local_package: { state: "met", reasons: [] }, submitted_package: { state: "met", reasons: [] }, selected_bom: { state: "met", reasons: [] },
      all_placements: { state: "met", reasons: [] }, matching_parts: { state: "met", reasons: [] }, orientations: { state: "met", reasons: [] },
      connector_confirmations: { state: "met", reasons: [] }, process_confirmations: { state: "met", reasons: [] }, human_disposition: { state: "met", reasons: [] },
    },
    counts: { required: 52, selected: 52, assembled: 52, omitted: 0, substituted: 0, rotation_changes: 0, exports_other_attempts: 2 },
    age: "6 days", freshness: "current",
  },
  units: { status: "available", fabricated: 5, assembled: 2, received: 5, installed: 1 },
  acceptance: {
    status: "available", other_attempts: 3,
    current: {
      registered: 5, assembled: 2, bare: 3, reworked: 0, assigned: { rig: 1, bench: 1, storage: 3, retired: 0, unassigned: 0, unknown: 0 },
      checks: unitChecks([[5, 0, 0, 0, 0, 0], [2, 0, 0, 0, 3, 0], [2, 0, 0, 0, 3, 0], [2, 0, 0, 0, 3, 0], [2, 0, 0, 0, 3, 0], [2, 0, 0, 0, 3, 0], [1, 0, 1, 0, 3, 0]]),
      passing_units: 1, qualification: "accepted", evidence_after_acceptance: true, age: "1 day", freshness: "current",
    },
    readiness: {
      receipt_counted: "met", units_identified: "met", assembled_unit_passes_every_check: "met", human_acceptance_recorded: "met",
      acceptance_covers_evidence: "met", unit_records_consistent: "met", earlier_gates_passed: "met", supplier_checks_met: "met", no_open_action: "met",
    },
  },
};

/* The largest document (AC-14): 16 actions with `truncated`, 16 observations each a run of its own, three reasons
   on each check, every conflict and every issue code. */
const CATEGORIES = ["engineering-report-review", "follow-up", "hold", "investigation", "placement-review", "receipt-check", "unit-test", "other"];
const largestActions: Action[] = CATEGORIES.flatMap((c, i) => [
  act(c, ["maintainer", "manufacturer", "shipper", "unknown"][i % 4], "open", ["overdue", "today", "scheduled", "none", "unreadable"][i % 5], ["current", "earlier", "none", "unknown"][i % 4], i % 5 === 0 ? 128 + i : null, i % 2 ? "manual" : "automatic"),
  act(c, "manufacturer", i < 4 ? "open" : "resolved", i < 4 ? "overdue" : "none", i % 2 ? "earlier" : "current", i < 4 ? i + 1 : null),
]);
const three = (a: Reconciliation["checks"]["local_package"]["reasons"]) => ({ state: "open" as const, reasons: a });
const largest: Evidence = {
  made: "today 10:36",
  reported_wiring: { ...wiring, reported_on: "1 Nov 2026", age: "54 days", freshness: "stale", connection: "external-power", carrier_attached: true, panel_attached: "unknown", optical_checks: "unknown" },
  host_observation: { ...host, serial: "ambiguous", latest: { at: "today 10:36", serial: "ambiguous", age: "14 s" }, last_candidate: { at: "today 10:16", age: "20 min" }, rejected: 2147483647, other_host: 2147483647 },
  prototype: { ...prototype, stage: "awaiting-manufacturer", freshness: "stale", age: "54 days", checked_on: "1 Nov 2026",
    gates: { ...prototype.gates, final_assembly_report: "failed", receipt: "deferred", fit_and_polarity: "unavailable", electrical_validation: "unknown" } },
  order: {
    status: "available", attempts: 12, replaced: 11,
    current: {
      disposition: "under-investigation", batch_label: "awaiting-review", fabrication: "data-preparation", assembly: "data-preparation",
      shipment: "not-shipped", replaces_earlier: true, package: "differs-from-record",
      evidence: { local_package: "held", submission_receipt: "pending", selected_bom: "unavailable", placement_preview: "unknown", final_engineering_report: "pending" },
      age: "54 days", freshness: "stale",
    },
  },
  actions: { status: "available", truncated: true, entries: largestActions },
  reconciliation: {
    status: "available",
    checks: {
      local_package: three(["requirements-unreadable", "package-inconsistent", "local-hash-drift"]),
      submitted_package: three(["submitted-files-absent", "submitted-hash-drift", "package-changed"]),
      selected_bom: three(["export-missing", "export-unreadable", "export-hash-drift"]),
      all_placements: three(["export-incomplete", "preview-only", "omission"]),
      matching_parts: three(["substitution", "unexpected-reference", "preview-only"]),
      orientations: three(["rotation-basis-unknown", "rotation-differs", "rotation-corrected"]),
      connector_confirmations: three(["confirmation-missing", "confirmation-not-engineering", "confirmation-differs"]),
      process_confirmations: three(["confirmation-missing", "confirmation-not-engineering", "confirmation-differs"]),
      human_disposition: three(["disposition-missing", "disposition-rejected", "attempt-cancelled"]),
    },
    counts: { required: 2147483647, selected: 2147483647, assembled: 2147483647, omitted: 2147483647, substituted: 2147483647, rotation_changes: 2147483647, exports_other_attempts: 2147483647 },
    age: "54 days", freshness: "stale",
  },
  units: { status: "available", fabricated: 2147483647, assembled: 2147483647, received: 2147483647, installed: 2147483647 },
  acceptance: {
    status: "available", other_attempts: 2147483647,
    current: {
      registered: 2147483647, assembled: 2147483647, bare: 2147483647, reworked: 2147483647,
      assigned: { rig: 2147483647, bench: 2147483647, storage: 2147483647, retired: 2147483647, unassigned: 2147483647, unknown: 2147483647 },
      checks: unitChecks(Array.from({ length: 7 }, () => [2147483647, 2147483647, 2147483647, 2147483647, 2147483647, 2147483647] as [number, number, number, number, number, number])),
      passing_units: 2147483647, qualification: "rejected", evidence_after_acceptance: true, age: "54 days", freshness: "stale",
    },
    readiness: allOpen,
  },
  conflicts: [
    "wiring-usb-only-with-attachment", "reported-usb-observed-absent", "reported-disconnected-observed-candidate", "host-observations-disagree",
    "prototype-result-before-receipt", "units-exceed-fabricated", "units-installed-exceed-received", "order-package-differs-from-record",
    "order-gate-passed-without-evidence", "reconciliation-open-for-passed-gate", "reconciliation-revision-differs",
    "acceptance-units-exceed-counts", "acceptance-units-without-receipt", "acceptance-rig-assigned-to-several",
    "acceptance-rig-differs-from-reported-wiring", "acceptance-recorded-without-passing-unit", "acceptance-older-than-unit-evidence",
    "acceptance-gate-passed-without-unit-result",
  ],
  issues: [
    { section: "record", code: "field-missing", count: 2147483647 }, { section: "reported_wiring", code: "unrecognized-value", count: 3 },
    { section: "host_observation", code: "time-in-future", count: 1 }, { section: "prototype", code: "unknown-key", count: 12 },
    { section: "actions", code: "truncated", count: 240 }, { section: "units", code: "time-malformed", count: 4 },
    { section: "order", code: "entry-malformed", count: 7 }, { section: "reconciliation", code: "field-missing", count: 2 },
    { section: "acceptance", code: "unrecognized-value", count: 9 },
  ],
  runs: Array.from({ length: 16 }, (_, i) => {
    const t = `today ${String(10 - Math.floor((i * 10 + 24) / 60)).padStart(2, "0")}:${String((96 - i * 10) % 60).padStart(2, "0")}`;
    return { serial: ["ambiguous", "candidate", "absent", "unknown"][i % 4], from: t, to: t, count: 1 };
  }),
};

/* ------------------------------------------------------------------ stories */

/** UsbOnly, the #446 case: a current candidate, optical unavailable, the limits. */
export const Default = () => <HardwarePage h={ok(usbOnly)} />;
Default.storyName = "UsbOnly";
export const BoardAbsent = () => <HardwarePage h={ok(boardAbsent)} />;
export const Conflicting = () => <HardwarePage h={ok(conflicting)} />;
export const Replacement = () => <HardwarePage h={ok(replacement)} />;
export const NoRegister = () => <HardwarePage h={ok(noRegister)} />;
/** The rig host went offline: the last read timed out and the evidence of 09:06 is kept (AC-12). */
export const ReaderFailed = () => (
  <HardwarePage h={{ read: { state: "failed", at: "today 10:36", reason: "timeout" }, evidence: offline, old: "failed" }} />
);
/** AC-11: a failed read with nothing kept. Not in the spec's table; drawn because the criterion names the state. */
export const ReaderFailedNothingKept = () => (
  <HardwarePage h={{ read: { state: "failed", at: "today 10:36", reason: "output-refused" }, evidence: null }} />
);
export const NothingRead = () => <HardwarePage />;
/** The resolved actions are drawn open here, so the page is at its longest. */
export const Largest = () => <HardwarePage h={ok(largest)} resolvedOpen />;
export const Accepted = () => <HardwarePage h={ok(accepted)} />;

export const Loading = () => (
  <Shell7 screen="hardware" fresh="loading" openQuestions={0}>
    <div className="c-card c-section" aria-busy="true"><Skel h={24} w="40%" /><Skel h={56} /><Skel h={56} /></div>
    <div className="c-card c-section" aria-busy="true">{[0, 1, 2, 3].map((k) => <Skel key={k} h={44} />)}</div>
  </Shell7>
);
export const SignedOut = () => <SignInHardware />;
/** The API is unreachable: the last snapshot stays, and its evidence is old by AC-12's rule for a stale snapshot. */
export const Unreachable = () => <HardwarePage h={{ ...ok(usbOnly), old: "stale-snapshot" }} fresh="offline" />;
export const Stale = () => <HardwarePage h={{ ...ok(usbOnly), old: "stale-snapshot" }} fresh="stale" />;

const WAITING_CSS = `
.c-fresh.waiting { background: var(--color-track); color: var(--color-muted); }
.c-dot.hollow { background: transparent; border: var(--size-2) solid currentColor; }
.c-waiting { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--space-2);
  padding: var(--space-8) var(--space-4); }
.c-waiting .icon { width: var(--size-48); height: var(--size-48); border-radius: var(--radius-circle); background: var(--color-accent-soft);
  color: var(--color-accent); display: flex; align-items: center; justify-content: center; margin-bottom: var(--space-2); }
.c-waiting h2 { font-size: var(--text-lg); line-height: 1.3; font-weight: 650; }
.c-waiting p { color: var(--color-muted); max-width: var(--size-480); }
@media (min-width: 720px) { .c-waiting { padding: var(--size-48) var(--space-6); } }
`;
/** Spec 221 AC-6: signed in, and the API holds no snapshot. The chip and the message are spec 221's, unchanged. */
export const NoSnapshot = () => (
  <Shell7
    screen="hardware" openQuestions={0} alert={<></>}
    chip={<span className="c-fresh waiting"><span className="c-dot hollow" />No snapshot yet</span>}
  >
    <style>{WAITING_CSS}</style>
    <WaitingMessage />
  </Shell7>
);
