// The hardware evidence summary of spec 425: one small, bounded object that
// later parts of the hardware lifecycle exchange instead of raw records.
//
// Allowlist by construction: `summarize` builds every field from a fixed list,
// a calendar day, an instant, a revision label or a bounded integer. It never
// copies input text, and it counts what it drops (as issues without a key name
// or a value). Only `input.now` supplies time.
//
// VERSION RULE: any change to the contract (a key, a list member, a bound, a
// format, a freshness constant) increments `VERSION` in the same pull request,
// and a reader accepts only the versions it was written for. `readSummary`
// accepts version 1 only. Version 2 (spec 427) is version 1 plus the `order`
// section, with `actions` and `units` filled from the private register:
// `summarizeV2` makes it and `readSummaryV2` accepts version 2 only. Version 3
// (spec 428) gives each action its due state, attempt relation and reminder
// mode. Version 4 (spec 429) is version 3 plus the `reconciliation` section:
// `summarizeV4` makes it and `readSummaryV4` accepts version 4 only. Version 5 (spec 430) is version 4 plus the `acceptance`
// section: `summarizeV5` makes it and `readSummaryV5` accepts version 5 only.

export const SCHEMA = "panelator-hardware-evidence";
export const VERSION = 1;
export const WIRING_REPORT_FRESH_DAYS = 30;
export const PROTOTYPE_CHECK_FRESH_DAYS = 14;
export const HOST_PROBE_FRESH_S = 900;
export const CLOCK_SKEW_S = 120;
export const MAX_ACTIONS = 16;
export const MAX_SUMMARY_BYTES = 8192;

export const UNAVAILABLE_REASONS = ["no-producer", "source-missing", "source-unreadable", "source-malformed"] as const;
export const FRESHNESS = ["current", "stale", "unknown"] as const;
export const DEVKITS = ["ESP32-S3-N16R8", "unknown"] as const;
export const CONNECTIONS = ["usb-only", "external-power", "disconnected", "unknown"] as const;
export const OPTICAL_CHECKS = ["unavailable", "reported-available", "unknown"] as const;
export const HOSTS = ["rig-host", "cloud-runner"] as const;
export const SERIAL_STATES = ["candidate", "absent", "ambiguous", "unknown"] as const;
export const STAGES = ["design", "awaiting-manufacturer", "manufacturing", "shipped", "received", "on-hold", "cancelled", "unknown"] as const;
export const GATES = [
  "local_design_checks", "selected_bom_match", "placement_preview", "final_assembly_report",
  "j4_four_contacts_and_two_anchors", "j3_max_220C_10s_process", "manual_placement_approval",
  "receipt", "fit_and_polarity", "electrical_validation", "optical_validation",
] as const;
export const GATE_STATES = ["passed", "failed", "pending", "preliminary", "untested", "deferred", "unavailable", "unknown"] as const;
export const ACTION_CATEGORIES = ["follow-up", "hold", "investigation", "placement-review", "engineering-report-review", "receipt-check", "unit-test", "other"] as const;
export const ACTION_OWNERS = ["maintainer", "manufacturer", "shipper", "unknown"] as const;
export const ACTION_STATES = ["open", "resolved"] as const;
export const CONFLICTS = [
  "wiring-usb-only-with-attachment", "reported-usb-observed-absent", "reported-disconnected-observed-candidate",
  "host-observations-disagree", "prototype-result-before-receipt", "units-exceed-fabricated", "units-installed-exceed-received",
] as const;
export const ISSUE_SECTIONS = ["record", "reported_wiring", "host_observation", "prototype", "actions", "units"] as const;
export const ISSUE_CODES = ["field-missing", "unrecognized-value", "unknown-key", "time-malformed", "time-in-future", "entry-malformed", "truncated"] as const;

export const VERSION_2 = 2;
export const ORDER_OBSERVATION_FRESH_DAYS = 14;
export const ASPECTS = ["disposition", "batch-label", "fabrication", "assembly", "shipment"] as const;
export const DISPOSITIONS = ["submitted", "on-hold", "under-investigation", "cancelled", "completed", "unknown"] as const;
export const BATCH_LABELS = ["awaiting-review", "in-production", "shipped", "delivered", "cancelled", "unknown"] as const;
export const JOB_STATES = ["not-ordered", "not-started", "data-preparation", "review", "in-production", "completed", "on-hold", "cancelled", "unknown"] as const;
export const SHIPMENT_STATES = ["not-shipped", "in-transit", "delivered", "returned", "unknown"] as const;
export const EVIDENCE_KINDS = ["local_package", "submission_receipt", "selected_bom", "placement_preview", "final_engineering_report"] as const;
export const EVIDENCE_STATES = ["held", "pending", "unavailable", "unknown"] as const;
export const PACKAGE_MATCHES = ["matches-record", "differs-from-record", "unknown"] as const;
export const CONFLICTS_V2 = [...CONFLICTS, "order-package-differs-from-record", "order-gate-passed-without-evidence"] as const;
export const ISSUE_SECTIONS_V2 = [...ISSUE_SECTIONS, "order"] as const;

export const VERSION_3 = 3;
export const DUE_STATES = ["none", "scheduled", "today", "overdue", "unreadable"] as const;
export const ACTION_ATTEMPTS = ["none", "current", "earlier", "unknown"] as const;
export const REMINDER_MODES = ["automatic", "manual"] as const;

export const VERSION_4 = 4;
export const RECONCILIATION_FRESH_DAYS = 14;
export const MAX_CHECK_REASONS = 3;
export const RECONCILIATION_CHECKS = [
  "local_package", "submitted_package", "selected_bom", "all_placements", "matching_parts",
  "orientations", "connector_confirmations", "process_confirmations", "human_disposition",
] as const;
export const CHECK_STATES = ["met", "open"] as const;
export const RECONCILIATION_REASONS = [
  "requirements-unreadable", "package-inconsistent", "local-hash-drift", "package-changed",
  "no-current-attempt", "attempt-cancelled", "submitted-files-absent", "submitted-hash-drift",
  "export-missing", "export-unreadable", "export-hash-drift", "export-incomplete", "preview-only",
  "omission", "substitution", "unexpected-reference",
  "rotation-basis-unknown", "rotation-differs", "rotation-corrected",
  "confirmation-missing", "confirmation-not-engineering", "confirmation-differs",
  "disposition-missing", "disposition-rejected",
] as const;
export const EXPORT_KINDS = ["submitted_file", "selected_bom", "placement_preview", "final_engineering_report"] as const;
export const CONFIRMATION_SOURCES = ["final-engineering-report", "manufacturer-statement", "placement-preview", "reference-image", "part-listing"] as const;
export const RECONCILIATION_COUNTS = ["required", "selected", "assembled", "omitted", "substituted", "rotation_changes", "exports_other_attempts"] as const;
export const CONFLICTS_V4 = [...CONFLICTS_V2, "reconciliation-open-for-passed-gate", "reconciliation-revision-differs"] as const;
export const ISSUE_SECTIONS_V4 = [...ISSUE_SECTIONS_V2, "reconciliation"] as const;

export const VERSION_5 = 5;
export const MAX_SUMMARY_BYTES_V5 = 12288;
export const UNIT_EVIDENCE_FRESH_DAYS = 30;
export const UNIT_KINDS = ["assembled", "bare"] as const;
export const UNIT_EVENTS = ["result", "rework", "assignment"] as const;
export const UNIT_CHECKS = ["inspection", "fit", "polarity", "power_up", "electrical", "firmware", "optical"] as const;
export const RESULT_STATES = ["passed", "failed", "deferred"] as const;
export const UNIT_CHECK_STATES = ["passed", "failed", "deferred", "untested", "unavailable", "unknown"] as const;
export const RESULT_SOURCES = ["maintainer", "hil"] as const;
export const POWER = ["none", "usb", "external"] as const;
export const PERIPHERALS = ["devkit", "panel"] as const;
export const PLACES = ["rig", "bench", "storage", "retired"] as const;
export const ASSIGNED_KEYS = ["rig", "bench", "storage", "retired", "unassigned", "unknown"] as const;
export const ACCEPTANCE_DECISIONS = ["accepted", "rejected"] as const;
export const QUALIFICATIONS = ["accepted", "rejected", "not-recorded", "unknown"] as const;
export const READINESS_GATES = [
  "receipt_counted", "units_identified", "assembled_unit_passes_every_check",
  "human_acceptance_recorded", "acceptance_covers_evidence", "unit_records_consistent",
  "earlier_gates_passed", "supplier_checks_met", "no_open_action",
] as const;
export const READINESS_STATES = ["met", "open"] as const;
export const CONFLICTS_V5 = [
  ...CONFLICTS_V4,
  "acceptance-units-exceed-counts", "acceptance-units-without-receipt",
  "acceptance-rig-assigned-to-several", "acceptance-rig-differs-from-reported-wiring",
  "acceptance-recorded-without-passing-unit", "acceptance-older-than-unit-evidence",
  "acceptance-gate-passed-without-unit-result",
] as const;
export const ISSUE_SECTIONS_V5 = [...ISSUE_SECTIONS_V4, "acceptance"] as const;

type Of<T extends readonly string[]> = T[number];
export type UnavailableReason = Of<typeof UNAVAILABLE_REASONS>;
export type Freshness = Of<typeof FRESHNESS>;
export type Conflict = Of<typeof CONFLICTS>;
export type IssueSection = Of<typeof ISSUE_SECTIONS>;
export type IssueCode = Of<typeof ISSUE_CODES>;
export type GateState = Of<typeof GATE_STATES>;
export type Tri = boolean | "unknown";
export type ConflictV2 = Of<typeof CONFLICTS_V2>;
export type IssueSectionV2 = Of<typeof ISSUE_SECTIONS_V2>;

export type RecordInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInput {
  now: Date;
  record?: RecordInput;
  host_observations?: unknown;
  actions?: unknown;
  units?: unknown;
}

export type RegisterInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export type ReconciliationInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInputV4 extends SummaryInputV2 { reconciliation?: ReconciliationInput }

export type AcceptanceInput =
  | { ok: true; value: unknown }
  | { ok: false; reason: "source-missing" | "source-unreadable" | "source-malformed" };

export interface SummaryInputV5 extends SummaryInputV4 { acceptance?: AcceptanceInput }

export interface SummaryInputV2 {
  now: Date;
  record?: RecordInput;
  host_observations?: unknown;
  register?: RegisterInput;
}

export interface Unavailable { status: "unavailable"; reason: UnavailableReason }

export interface ReportedWiring {
  status: "available";
  source: "maintainer" | "unknown";
  reported_on: string | null;
  age_days: number | null;
  freshness: Freshness;
  devkit: Of<typeof DEVKITS>;
  connection: Of<typeof CONNECTIONS>;
  carrier_attached: Tri;
  panel_attached: Tri;
  optical_checks: Of<typeof OPTICAL_CHECKS>;
}
export interface HostObservation {
  status: "available";
  serial: Of<typeof SERIAL_STATES>;
  freshness: Freshness;
  latest: { observed_at: string; serial: Of<typeof SERIAL_STATES>; age_s: number } | null;
  last_candidate: { observed_at: string; age_s: number } | null;
  rejected: number;
  other_host: number;
}
export interface Prototype {
  status: "available";
  revision: string;
  stage: Of<typeof STAGES>;
  checked_on: string | null;
  age_days: number | null;
  freshness: Freshness;
  requirements: { user_soldering: Tri; placements_per_board: number | null; permitted_omissions: number | null };
  gates: Record<Of<typeof GATES>, GateState>;
  gates_not_passed: number;
}
export interface Actions {
  status: "available";
  entries: { category: Of<typeof ACTION_CATEGORIES>; owner: Of<typeof ACTION_OWNERS>; state: Of<typeof ACTION_STATES> }[];
  truncated: boolean;
}
export interface ActionsV3 {
  status: "available";
  entries: {
    category: Of<typeof ACTION_CATEGORIES>; owner: Of<typeof ACTION_OWNERS>; state: Of<typeof ACTION_STATES>;
    due: Of<typeof DUE_STATES>; overdue_days: number | null; attempt: Of<typeof ACTION_ATTEMPTS>; reminder: Of<typeof REMINDER_MODES>;
  }[];
  truncated: boolean;
}
export interface Units {
  status: "available";
  fabricated: number | null;
  assembled: number | null;
  received: number | null;
  installed: number | null;
}
export interface Issue { section: IssueSection; code: IssueCode; count: number }
export interface IssueV2 { section: IssueSectionV2; code: IssueCode; count: number }

export interface CurrentAttempt {
  disposition: Of<typeof DISPOSITIONS>;
  batch_label: Of<typeof BATCH_LABELS>;
  fabrication: Of<typeof JOB_STATES>;
  assembly: Of<typeof JOB_STATES>;
  shipment: Of<typeof SHIPMENT_STATES>;
  replaces_earlier: boolean;
  package: Of<typeof PACKAGE_MATCHES>;
  evidence: Record<Of<typeof EVIDENCE_KINDS>, Of<typeof EVIDENCE_STATES>>;
  age_days: number | null;
  freshness: Freshness;
}
export interface Order {
  status: "available";
  revision: string;
  attempts: number;
  replaced: number;
  current: CurrentAttempt | null;
}

export interface HardwareEvidenceSummary {
  schema: typeof SCHEMA;
  version: 1;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: Actions | Unavailable;
  units: Units | Unavailable;
  conflicts: Conflict[];
  issues: Issue[];
}

export interface HardwareEvidenceSummaryV2 {
  schema: typeof SCHEMA;
  version: 2;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: Actions | Unavailable;
  units: Units | Unavailable;
  order: Order | Unavailable;
  conflicts: ConflictV2[];
  issues: IssueV2[];
}

export type ConflictV4 = Of<typeof CONFLICTS_V4>;
export type IssueSectionV4 = Of<typeof ISSUE_SECTIONS_V4>;
export interface IssueV4 { section: IssueSectionV4; code: IssueCode; count: number }
export interface Reconciliation {
  status: "available";
  revision: string;
  checks: Record<Of<typeof RECONCILIATION_CHECKS>, { state: Of<typeof CHECK_STATES>; reasons: Of<typeof RECONCILIATION_REASONS>[] }>;
  open_checks: number;
  counts: Record<Of<typeof RECONCILIATION_COUNTS>, number | null>;
  age_days: number | null;
  freshness: Freshness;
}

export interface HardwareEvidenceSummaryV4 {
  schema: typeof SCHEMA;
  version: 4;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: ActionsV3 | Unavailable;
  units: Units | Unavailable;
  order: Order | Unavailable;
  reconciliation: Reconciliation | Unavailable;
  conflicts: ConflictV4[];
  issues: IssueV4[];
}

export type ConflictV5 = Of<typeof CONFLICTS_V5>;
export type IssueSectionV5 = Of<typeof ISSUE_SECTIONS_V5>;
export interface IssueV5 { section: IssueSectionV5; code: IssueCode; count: number }
export interface AcceptanceCurrent {
  registered: number;
  assembled: number;
  bare: number;
  assigned: Record<Of<typeof ASSIGNED_KEYS>, number>;
  rig_panel: Tri;
  reworked: number;
  checks: Record<Of<typeof UNIT_CHECKS>, Record<Of<typeof UNIT_CHECK_STATES>, number>>;
  passing_units: number;
  supports: { fit_and_polarity: boolean; electrical_validation: boolean; optical_validation: boolean };
  qualification: Of<typeof QUALIFICATIONS>;
  accepted_passing: number;
  evidence_after_acceptance: boolean;
  age_days: number | null;
  freshness: Freshness;
}
export interface Acceptance {
  status: "available";
  revision: string;
  other_attempts: number;
  current: AcceptanceCurrent | null;
  readiness: Record<Of<typeof READINESS_GATES>, Of<typeof READINESS_STATES>>;
  open_gates: number;
}
export interface HardwareEvidenceSummaryV5 {
  schema: typeof SCHEMA;
  version: 5;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: ActionsV3 | Unavailable;
  units: Units | Unavailable;
  order: Order | Unavailable;
  reconciliation: Reconciliation | Unavailable;
  acceptance: Acceptance | Unavailable;
  conflicts: ConflictV5[];
  issues: IssueV5[];
}

export interface HardwareEvidenceSummaryV3 {
  schema: typeof SCHEMA;
  version: 3;
  generated_at: string;
  reported_wiring: ReportedWiring | Unavailable;
  host_observation: HostObservation | Unavailable;
  prototype: Prototype | Unavailable;
  actions: ActionsV3 | Unavailable;
  units: Units | Unavailable;
  order: Order | Unavailable;
  conflicts: ConflictV2[];
  issues: IssueV2[];
}

// ---- helpers ----------------------------------------------------------

const DAY_MS = 86_400_000;
const REVISION = /^[A-Z][0-9]{1,2}$/;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/;

type Obj = Record<string, unknown>;

function isMap(v: unknown): v is Obj {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
function has(o: Obj, k: string): boolean {
  return Object.hasOwn(o, k) && o[k] !== undefined;
}
function inList<T extends readonly string[]>(list: T, v: unknown): v is T[number] {
  return typeof v === "string" && list.includes(v);
}
function utcMs(y: number, mo: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number | null {
  const dt = new Date(0);
  dt.setUTCFullYear(y, mo - 1, d);
  dt.setUTCHours(h, mi, s, ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}
function parseDay(v: unknown): { text: string; day: number } | null {
  if (typeof v !== "string") return null;
  const m = DAY_RE.exec(v);
  if (!m) return null;
  const t = utcMs(+m[1]!, +m[2]!, +m[3]!);
  return t === null ? null : { text: v, day: t / DAY_MS };
}
function parseInstant(v: unknown): { text: string; ms: number } | null {
  if (typeof v !== "string") return null;
  const m = INSTANT_RE.exec(v);
  if (!m) return null;
  if (+m[4]! > 23 || +m[5]! > 59 || +m[6]! > 59) return null;
  const frac = m[7] === undefined ? 0 : +m[7].padEnd(3, "0");
  const t = utcMs(+m[1]!, +m[2]!, +m[3]!, +m[4]!, +m[5]!, +m[6]!, frac);
  return t === null ? null : { text: new Date(t).toISOString(), ms: t };
}
function intIn(v: unknown, max: number): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
}

class Issues {
  private m = new Map<string, number>();
  add(section: IssueSectionV5, code: IssueCode, n = 1): void {
    if (n <= 0) return;
    const k = `${ISSUE_SECTIONS_V5.indexOf(section)}:${ISSUE_CODES.indexOf(code)}`;
    this.m.set(k, (this.m.get(k) ?? 0) + n);
  }
  list(): IssueV5[] {
    return [...this.m.entries()]
      .map(([k, n]) => {
        const [s, c] = k.split(":").map(Number) as [number, number];
        return { s, c, n };
      })
      .sort((a, b) => a.s - b.s || a.c - b.c)
      .map(({ s, c, n }) => ({ section: ISSUE_SECTIONS_V5[s]!, code: ISSUE_CODES[c]!, count: Math.min(n, 999) }));
  }
}

function unknownKeys(o: Obj, allowed: readonly string[], section: IssueSectionV5, issues: Issues, skipped: readonly string[] = []): void {
  let n = 0;
  for (const k of Object.keys(o)) if (!allowed.includes(k) && !skipped.includes(k)) n++;
  issues.add(section, "unknown-key", n);
}
const unavailable = (reason: UnavailableReason): Unavailable => ({ status: "unavailable", reason });

function dayField(o: Obj, key: string, now: number, window: number, section: IssueSectionV5, issues: Issues) {
  let text: string | null = null;
  let age: number | null = null;
  if (!has(o, key)) issues.add(section, "field-missing");
  else {
    const d = parseDay(o[key]);
    if (!d) issues.add(section, "time-malformed");
    else {
      text = d.text;
      const diff = Math.floor(now / DAY_MS) - d.day;
      if (diff >= 0) age = diff;
      else if (diff === -1) age = 0;
      else issues.add(section, "time-in-future");
    }
  }
  const freshness: Freshness = age === null ? "unknown" : age <= window ? "current" : "stale";
  return { text, age, freshness };
}

function tri(o: Obj, key: string, section: IssueSectionV5, issues: Issues, nullOk: boolean): Tri {
  if (!has(o, key)) {
    issues.add(section, "field-missing");
    return "unknown";
  }
  const v = o[key];
  if (v === true || v === false) return v;
  if (v === null && nullOk) return "unknown";
  issues.add(section, "unrecognized-value");
  return "unknown";
}
function listField<T extends readonly string[]>(o: Obj, key: string, list: T, fallback: T[number], section: IssueSectionV5, issues: Issues): T[number] {
  if (!has(o, key)) {
    issues.add(section, "field-missing");
    return fallback;
  }
  if (inList(list, o[key])) return o[key];
  issues.add(section, "unrecognized-value");
  return fallback;
}

// ---- sections ---------------------------------------------------------

const RIG_KEYS = ["reported_on", "source", "devkit", "connection", "carrier_attached", "panel_attached"] as const;

function reportedWiring(rig: Obj, now: number, issues: Issues, conflicts: Set<ConflictV5>): ReportedWiring {
  const S = "reported_wiring" as const;
  unknownKeys(rig, RIG_KEYS, S, issues);
  const day = dayField(rig, "reported_on", now, WIRING_REPORT_FRESH_DAYS, S, issues);
  const source = listField(rig, "source", ["maintainer", "unknown"] as const, "unknown", S, issues);
  const devkit = listField(rig, "devkit", DEVKITS, "unknown", S, issues);
  const connection = listField(rig, "connection", CONNECTIONS, "unknown", S, issues);
  const carrier = tri(rig, "carrier_attached", S, issues, true);
  const panel = tri(rig, "panel_attached", S, issues, true);
  const selfConflict = connection === "usb-only" && (carrier === true || panel === true);
  if (selfConflict) conflicts.add("wiring-usb-only-with-attachment");
  const optical: Of<typeof OPTICAL_CHECKS> =
    panel === false ? "unavailable" : panel === true && day.freshness === "current" && !selfConflict ? "reported-available" : "unknown";
  return {
    status: "available", source, reported_on: day.text, age_days: day.age, freshness: day.freshness,
    devkit, connection, carrier_attached: carrier, panel_attached: panel, optical_checks: optical,
  };
}

function hostObservation(list: unknown[], now: number, issues: Issues, conflicts: Set<ConflictV5>): HostObservation {
  const S = "host_observation";
  let rejected = 0;
  let other = 0;
  const byTime = new Map<number, Set<Of<typeof SERIAL_STATES>>>();
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isMap(e)) {
      rejected++;
      issues.add(S, "entry-malformed");
      continue;
    }
    if (has(e, "host") && e.host === "cloud-runner") {
      other++;
      continue;
    }
    const t = parseInstant(has(e, "observed_at") ? e.observed_at : undefined);
    if (!t) {
      rejected++;
      issues.add(S, "time-malformed");
    } else if (t.ms - now > CLOCK_SKEW_S * 1000) {
      rejected++;
      issues.add(S, "time-in-future");
    } else if (e.host !== "rig-host" || !has(e, "serial") || !inList(SERIAL_STATES, e.serial)) {
      rejected++;
      issues.add(S, "entry-malformed");
    } else {
      let s = byTime.get(t.ms);
      if (!s) byTime.set(t.ms, (s = new Set()));
      s.add(e.serial);
    }
  }
  const times = [...byTime.keys()].sort((a, b) => b - a);
  const ageS = (ms: number) => Math.max(0, Math.floor((now - ms) / 1000));
  const serialAt = (ms: number): Of<typeof SERIAL_STATES> => {
    const s = byTime.get(ms)!;
    return s.size === 1 ? [...s][0]! : "unknown";
  };
  let latest: HostObservation["latest"] = null;
  let freshness: Freshness = "unknown";
  let serial: Of<typeof SERIAL_STATES> = "unknown";
  if (times.length > 0) {
    const ms = times[0]!;
    if (byTime.get(ms)!.size > 1) conflicts.add("host-observations-disagree");
    latest = { observed_at: new Date(ms).toISOString(), serial: serialAt(ms), age_s: ageS(ms) };
    freshness = now - ms <= HOST_PROBE_FRESH_S * 1000 ? "current" : "stale";
    if (freshness === "current") serial = latest.serial;
  }
  let lastCandidate: HostObservation["last_candidate"] = null;
  for (const ms of times) {
    const s = byTime.get(ms)!;
    if (s.size === 1 && s.has("candidate")) {
      lastCandidate = { observed_at: new Date(ms).toISOString(), age_s: ageS(ms) };
      break;
    }
  }
  return { status: "available", serial, freshness, latest, last_candidate: lastCandidate, rejected: Math.min(rejected, 999), other_host: Math.min(other, 999) };
}

const SKIPPED_PROTOTYPE_KEYS = ["design_commit", "design_pr", "gerber_sha256", "fabrication", "assembly", "blocker", "next"] as const;
const PROTOTYPE_KEYS = ["revision", "stage", "checked_on", "requirements", "evidence"] as const;
const REQUIREMENT_KEYS = ["user_soldering", "placements_per_board", "permitted_omissions"] as const;
const EVIDENCE_WORDS = new Map<string, GateState>([
  ["passed", "passed"], ["confirmed", "passed"], ["failed", "failed"], ["pending", "pending"], ["unconfirmed", "pending"],
  ["preliminary-only", "preliminary"], ["untested", "untested"], ["deferred", "deferred"], ["unavailable", "unavailable"],
]);

function prototype(p: Obj, now: number, issues: Issues, conflicts: Set<ConflictV5>): Prototype {
  const S = "prototype";
  unknownKeys(p, PROTOTYPE_KEYS, S, issues, SKIPPED_PROTOTYPE_KEYS);
  const day = dayField(p, "checked_on", now, PROTOTYPE_CHECK_FRESH_DAYS, S, issues);
  let revision = "unknown";
  if (!has(p, "revision")) issues.add(S, "field-missing");
  else if (typeof p.revision === "string" && REVISION.test(p.revision)) revision = p.revision;
  else issues.add(S, "unrecognized-value");
  const stage = listField(p, "stage", STAGES, "unknown", S, issues);

  const req: Prototype["requirements"] = { user_soldering: "unknown", placements_per_board: null, permitted_omissions: null };
  if (!has(p, "requirements")) issues.add(S, "field-missing");
  else if (!isMap(p.requirements)) issues.add(S, "unrecognized-value");
  else {
    const r = p.requirements;
    unknownKeys(r, REQUIREMENT_KEYS, S, issues);
    req.user_soldering = tri(r, "user_soldering", S, issues, false);
    for (const k of ["placements_per_board", "permitted_omissions"] as const) {
      if (!has(r, k)) issues.add(S, "field-missing");
      else if (intIn(r[k], 9999)) req[k] = r[k];
      else issues.add(S, "unrecognized-value");
    }
  }

  const gates = Object.fromEntries(GATES.map((g) => [g, "unknown" as GateState])) as Prototype["gates"];
  if (!has(p, "evidence")) issues.add(S, "field-missing");
  else if (!isMap(p.evidence)) issues.add(S, "unrecognized-value");
  else {
    const ev = p.evidence;
    unknownKeys(ev, GATES, S, issues);
    for (const g of GATES) {
      if (!has(ev, g)) issues.add(S, "field-missing");
      else {
        const w = typeof ev[g] === "string" ? EVIDENCE_WORDS.get(ev[g] as string) : undefined;
        if (w) gates[g] = w;
        else issues.add(S, "unrecognized-value");
      }
    }
  }
  const results = [gates.fit_and_polarity, gates.electrical_validation, gates.optical_validation];
  if (gates.receipt !== "passed" && results.some((g) => g === "passed" || g === "failed")) conflicts.add("prototype-result-before-receipt");
  return {
    status: "available", revision, stage, checked_on: day.text, age_days: day.age, freshness: day.freshness,
    requirements: req, gates, gates_not_passed: GATES.filter((g) => gates[g] !== "passed").length,
  };
}

const ACTION_KEYS = ["category", "owner", "state"] as const;
function actions(list: unknown[], issues: Issues): Actions {
  const S = "actions";
  const entries: Actions["entries"] = [];
  let dropped = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isMap(e)) {
      issues.add(S, "entry-malformed");
      continue;
    }
    if (entries.length >= MAX_ACTIONS) {
      dropped++;
      continue;
    }
    unknownKeys(e, ACTION_KEYS, S, issues);
    const pick = <T extends readonly string[]>(k: string, l: T, fb: T[number]): T[number] => {
      if (has(e, k) && inList(l, e[k])) return e[k];
      issues.add(S, "unrecognized-value");
      return fb;
    };
    entries.push({
      category: pick("category", ACTION_CATEGORIES, "other"),
      owner: pick("owner", ACTION_OWNERS, "unknown"),
      state: pick("state", ACTION_STATES, "open"),
    });
  }
  issues.add(S, "truncated", dropped);
  return { status: "available", entries, truncated: dropped > 0 };
}

const UNIT_KEYS = ["fabricated", "assembled", "received", "installed"] as const;
function units(u: Obj, issues: Issues, conflicts: Set<ConflictV5>): Units {
  const S = "units";
  unknownKeys(u, UNIT_KEYS, S, issues);
  const out: Units = { status: "available", fabricated: null, assembled: null, received: null, installed: null };
  for (const k of UNIT_KEYS) {
    if (!has(u, k) || u[k] === null) continue;
    if (intIn(u[k], 999)) out[k] = u[k];
    else issues.add(S, "unrecognized-value");
  }
  const over = (a: number | null, b: number | null) => a !== null && b !== null && a > b;
  if (over(out.assembled, out.fabricated) || over(out.received, out.fabricated)) conflicts.add("units-exceed-fabricated");
  if (over(out.installed, out.received)) conflicts.add("units-installed-exceed-received");
  return out;
}

// ---- summarize --------------------------------------------------------

interface Shared {
  nowDate: Date;
  now: number;
  wiring: ReportedWiring | Unavailable;
  host: HostObservation | Unavailable;
  proto: Prototype | Unavailable;
}

function shared(input: { now: Date; record?: RecordInput; host_observations?: unknown }, issues: Issues, conflicts: Set<ConflictV5>): Shared {
  const nowDate = input?.now;
  if (!(nowDate instanceof Date) || Number.isNaN(nowDate.getTime())) throw new RangeError("now must be a valid Date");
  const now = nowDate.getTime();

  let wiring: ReportedWiring | Unavailable;
  let proto: Prototype | Unavailable;
  const rec = input.record;
  if (rec === undefined) {
    wiring = proto = unavailable("no-producer");
  } else if (isMap(rec) && rec.ok === false && inList(["source-missing", "source-unreadable", "source-malformed"] as const, rec.reason)) {
    wiring = proto = unavailable(rec.reason);
  } else if (!isMap(rec) || rec.ok !== true || !isMap(rec.value)) {
    wiring = proto = unavailable("source-malformed");
  } else {
    const v = rec.value;
    unknownKeys(v, ["rig", "prototype"], "record", issues);
    wiring = !has(v, "rig") ? unavailable("source-missing") : !isMap(v.rig) ? unavailable("source-malformed") : reportedWiring(v.rig, now, issues, conflicts);
    proto = !has(v, "prototype") ? unavailable("source-missing") : !isMap(v.prototype) ? unavailable("source-malformed") : prototype(v.prototype, now, issues, conflicts);
  }

  const host = input.host_observations === undefined ? unavailable("no-producer")
    : Array.isArray(input.host_observations) ? hostObservation(input.host_observations, now, issues, conflicts) : unavailable("source-malformed");

  if (wiring.status === "available" && host.status === "available" && wiring.freshness === "current" && host.freshness === "current") {
    if (wiring.connection === "usb-only" && host.serial === "absent") conflicts.add("reported-usb-observed-absent");
    if (wiring.connection === "disconnected" && host.serial === "candidate") conflicts.add("reported-disconnected-observed-candidate");
  }
  return { nowDate, now, wiring, host, proto };
}

export function summarize(input: SummaryInput): HardwareEvidenceSummary {
  const issues = new Issues();
  const conflicts = new Set<ConflictV5>();
  const { nowDate, wiring, host, proto } = shared(input, issues, conflicts);
  const act = input.actions === undefined ? unavailable("no-producer")
    : Array.isArray(input.actions) ? actions(input.actions, issues) : unavailable("source-malformed");
  const un = input.units === undefined ? unavailable("no-producer")
    : isMap(input.units) ? units(input.units, issues, conflicts) : unavailable("source-malformed");

  return {
    schema: SCHEMA, version: 1, generated_at: nowDate.toISOString(),
    reported_wiring: wiring, host_observation: host, prototype: proto, actions: act, units: un,
    conflicts: CONFLICTS.filter((c) => conflicts.has(c)), issues: issues.list() as Issue[],
  };
}

// ---- version 2 --------------------------------------------------------

const GATE_EVIDENCE = [
  ["local_design_checks", "local_package"], ["selected_bom_match", "selected_bom"],
  ["placement_preview", "placement_preview"], ["final_assembly_report", "final_engineering_report"],
] as const;

function order(o: Obj, now: number, issues: Issues): Order {
  const S = "order";
  let revision = "unknown";
  if (typeof o.revision === "string" && REVISION.test(o.revision)) revision = o.revision;
  const count = (k: "attempts" | "replaced"): number => {
    if (has(o, k) && intIn(o[k], 99)) return o[k] as number;
    issues.add(S, "unrecognized-value");
    return 0;
  };
  const attempts = count("attempts");
  const replaced = count("replaced");
  let current: CurrentAttempt | null = null;
  if (has(o, "current") && isMap(o.current)) {
    const c = o.current;
    const ev = has(c, "evidence") && isMap(c.evidence) ? c.evidence : null;
    if (ev === null) issues.add(S, has(c, "evidence") ? "unrecognized-value" : "field-missing");
    const evidence = Object.fromEntries(
      EVIDENCE_KINDS.map((k) => [k, ev === null ? "unknown" : listField(ev, k, EVIDENCE_STATES, "unknown", S, issues)]),
    ) as CurrentAttempt["evidence"];
    let age: number | null = null;
    let freshness: Freshness = "unknown";
    if (!(has(c, "observed_on") && c.observed_on === null)) {
      const d = dayField(c, "observed_on", now, ORDER_OBSERVATION_FRESH_DAYS, S, issues);
      age = d.age;
      freshness = d.freshness;
    }
    current = {
      disposition: listField(c, "disposition", DISPOSITIONS, "unknown", S, issues),
      batch_label: listField(c, "batch_label", BATCH_LABELS, "unknown", S, issues),
      fabrication: listField(c, "fabrication", JOB_STATES, "unknown", S, issues),
      assembly: listField(c, "assembly", JOB_STATES, "unknown", S, issues),
      shipment: listField(c, "shipment", SHIPMENT_STATES, "unknown", S, issues),
      replaces_earlier: c.replaces_earlier === true,
      package: listField(c, "package", PACKAGE_MATCHES, "unknown", S, issues),
      evidence,
      age_days: age,
      freshness,
    };
  }
  if (Array.isArray(o.issues)) {
    for (const i of o.issues) {
      if (isMap(i) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) {
        issues.add(S, i.code, i.count);
      }
    }
  }
  return { status: "available", revision, attempts, replaced, current };
}

interface Ctx {
  now: number;
  issues: Issues;
  conflicts: Set<ConflictV5>;
  proto: Prototype | Unavailable;
  wiring: ReportedWiring | Unavailable;
  units: Units | Unavailable;
  actions: unknown;
}

function summarizeRegister<A>(
  input: SummaryInputV2, version: 2 | 3 | 4 | 5, build: (list: unknown[], issues: Issues) => A,
  extend?: (ctx: Ctx) => Record<string, unknown>,
) {
  const issues = new Issues();
  const conflicts = new Set<ConflictV5>();
  const { nowDate, now, wiring, host, proto } = shared(input, issues, conflicts);

  let act: A | Unavailable;
  let un: Units | Unavailable;
  let ord: Order | Unavailable;
  const reg = input.register;
  if (reg === undefined) {
    act = un = ord = unavailable("no-producer");
  } else if (isMap(reg) && reg.ok === false && inList(["source-missing", "source-unreadable", "source-malformed"] as const, reg.reason)) {
    act = un = ord = unavailable(reg.reason);
  } else if (!isMap(reg) || reg.ok !== true || !isMap(reg.value)) {
    act = un = ord = unavailable("source-malformed");
  } else {
    const v = reg.value;
    act = !has(v, "actions") ? unavailable("source-missing") : Array.isArray(v.actions) ? build(v.actions, issues) : unavailable("source-malformed");
    un = !has(v, "units") ? unavailable("source-missing") : isMap(v.units) ? units(v.units, issues, conflicts) : unavailable("source-malformed");
    ord = !has(v, "order") ? unavailable("source-missing") : isMap(v.order) ? order(v.order, now, issues) : unavailable("source-malformed");
  }

  if (ord.status === "available" && ord.current !== null) {
    if (ord.current.package === "differs-from-record") conflicts.add("order-package-differs-from-record");
    if (proto.status === "available" && GATE_EVIDENCE.some(([g, k]) => proto.gates[g] === "passed" && ord.current!.evidence[k] !== "held")) {
      conflicts.add("order-gate-passed-without-evidence");
    }
  }

  const more = extend ? extend({ now, issues, conflicts, proto, wiring, units: un, actions: act }) : {};
  return {
    schema: SCHEMA, version, generated_at: nowDate.toISOString(),
    reported_wiring: wiring, host_observation: host, prototype: proto, actions: act, units: un, order: ord, ...more,
    conflicts: CONFLICTS_V5.filter((c) => conflicts.has(c)), issues: issues.list(),
  };
}

export function summarizeV2(input: SummaryInputV2): HardwareEvidenceSummaryV2 {
  return summarizeRegister(input, 2, actions) as HardwareEvidenceSummaryV2;
}

// ---- version 3 --------------------------------------------------------

const ACTION_KEYS_V3 = ["category", "owner", "state", "due", "overdue_days", "attempt", "reminder"] as const;
function actionsV3(list: unknown[], issues: Issues): ActionsV3 {
  const S = "actions";
  const entries: ActionsV3["entries"] = [];
  let dropped = 0;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    if (!isMap(e)) {
      issues.add(S, "entry-malformed");
      continue;
    }
    if (entries.length >= MAX_ACTIONS) {
      dropped++;
      continue;
    }
    unknownKeys(e, ACTION_KEYS_V3, S, issues);
    const pick = <T extends readonly string[]>(k: string, l: T, fb: T[number]): T[number] => {
      if (has(e, k) && inList(l, e[k])) return e[k];
      issues.add(S, "unrecognized-value");
      return fb;
    };
    const due = pick("due", DUE_STATES, "unreadable");
    let days: number | null = null;
    if (has(e, "overdue_days") && e.overdue_days !== null) {
      if (due === "overdue" && typeof e.overdue_days === "number" && Number.isInteger(e.overdue_days) && e.overdue_days >= 1 && e.overdue_days <= 99) days = e.overdue_days;
      else issues.add(S, "unrecognized-value");
    }
    entries.push({
      category: pick("category", ACTION_CATEGORIES, "other"),
      owner: pick("owner", ACTION_OWNERS, "unknown"),
      state: pick("state", ACTION_STATES, "open"),
      due,
      overdue_days: days,
      attempt: pick("attempt", ACTION_ATTEMPTS, "unknown"),
      reminder: pick("reminder", REMINDER_MODES, "automatic"),
    });
  }
  issues.add(S, "truncated", dropped);
  return { status: "available", entries, truncated: dropped > 0 };
}

export function summarizeV3(input: SummaryInputV2): HardwareEvidenceSummaryV3 {
  return summarizeRegister(input, 3, actionsV3) as HardwareEvidenceSummaryV3;
}

// ---- version 4 --------------------------------------------------------

const GATE_CHECKS = [
  ["selected_bom_match", ["selected_bom"]], ["final_assembly_report", ["all_placements", "matching_parts"]],
  ["j4_four_contacts_and_two_anchors", ["connector_confirmations"]], ["j3_max_220C_10s_process", ["process_confirmations"]],
  ["manual_placement_approval", ["human_disposition"]],
] as const;

function reconciliation(r: Obj, now: number, issues: Issues): Reconciliation {
  const S = "reconciliation" as const;
  let revision = "unknown";
  if (typeof r.revision === "string" && REVISION.test(r.revision)) revision = r.revision;
  const rc = has(r, "checks") && isMap(r.checks) ? r.checks : null;
  if (rc === null) issues.add(S, has(r, "checks") ? "unrecognized-value" : "field-missing");
  const checks = Object.fromEntries(RECONCILIATION_CHECKS.map((k) => {
    const c = rc !== null && has(rc, k) && isMap(rc[k]) ? rc[k] : null;
    if (rc !== null && c === null) issues.add(S, has(rc, k) ? "unrecognized-value" : "field-missing");
    const state: Of<typeof CHECK_STATES> = c !== null && inList(CHECK_STATES, c.state) ? c.state : "open";
    if (c !== null && !inList(CHECK_STATES, c.state)) issues.add(S, "unrecognized-value");
    const given = c !== null && Array.isArray(c.reasons) ? c.reasons : [];
    if (c !== null && has(c, "reasons") && !Array.isArray(c.reasons)) issues.add(S, "unrecognized-value");
    const reasons = RECONCILIATION_REASONS.filter((x) => given.includes(x)).slice(0, MAX_CHECK_REASONS);
    return [k, { state, reasons: state === "met" ? [] : reasons }];
  })) as Reconciliation["checks"];
  const cn = has(r, "counts") && isMap(r.counts) ? r.counts : null;
  if (cn === null) issues.add(S, has(r, "counts") ? "unrecognized-value" : "field-missing");
  const counts = Object.fromEntries(RECONCILIATION_COUNTS.map((k) => {
    const v = cn !== null && has(cn, k) ? cn[k] : null;
    if (v !== null && !intIn(v, 9999)) issues.add(S, "unrecognized-value");
    return [k, intIn(v, 9999) ? v : null];
  })) as Reconciliation["counts"];
  let age: number | null = null;
  let freshness: Freshness = "unknown";
  if (!(has(r, "observed_on") && r.observed_on === null)) {
    const d = dayField(r, "observed_on", now, RECONCILIATION_FRESH_DAYS, S, issues);
    age = d.age;
    freshness = d.freshness;
  }
  if (Array.isArray(r.issues)) {
    for (const i of r.issues) {
      if (isMap(i) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) {
        issues.add(S, i.code, i.count);
      }
    }
  }
  return {
    status: "available", revision, checks, open_checks: RECONCILIATION_CHECKS.filter((k) => checks[k].state !== "met").length,
    counts, age_days: age, freshness,
  };
}

function reconciliationPart(rec: ReconciliationInput | undefined, ctx: Ctx): Reconciliation | Unavailable {
  const { now, issues, conflicts, proto } = ctx;
  let out: Reconciliation | Unavailable;
  if (rec === undefined) out = unavailable("no-producer");
  else if (isMap(rec) && rec.ok === false && inList(["source-missing", "source-unreadable", "source-malformed"] as const, rec.reason)) out = unavailable(rec.reason);
  else if (!isMap(rec) || rec.ok !== true || !isMap(rec.value)) out = unavailable("source-malformed");
  else out = reconciliation(rec.value, now, issues);
  if (out.status === "available") {
    if (proto.status === "available") {
      const rcs = out.checks;
      if (GATE_CHECKS.some(([g, ks]) => proto.gates[g] === "passed" && ks.some((k) => rcs[k].state !== "met"))) {
        conflicts.add("reconciliation-open-for-passed-gate");
      }
      if (out.revision !== "unknown" && proto.revision !== "unknown" && out.revision !== proto.revision) conflicts.add("reconciliation-revision-differs");
    }
  }
  return out;
}

export function summarizeV4(input: SummaryInputV4): HardwareEvidenceSummaryV4 {
  return summarizeRegister(input, 4, actionsV3, (ctx) => ({ reconciliation: reconciliationPart(input.reconciliation, ctx) })) as HardwareEvidenceSummaryV4;
}

// ---- version 5 --------------------------------------------------------

/** A sum of counts that are each bounded at 999: exact below 999, at least 999 for a total of 999. */
function sumHolds(parts: number[], total: number): boolean {
  const sum = parts.reduce((a, b) => a + b, 0);
  return total >= 999 ? sum >= 999 : sum === total;
}

type AcceptanceBase = Omit<Acceptance, "readiness" | "open_gates">;

function acceptanceCurrent(c: Obj, now: number, issues: Issues): AcceptanceCurrent | null {
  const S = "acceptance" as const;
  const val = (o: Obj, k: string): unknown => (has(o, k) ? o[k] : undefined);
  const cnt = (v: unknown): number => {
    if (intIn(v, 999)) return v;
    issues.add(S, "unrecognized-value");
    return 0;
  };
  const registered = cnt(val(c, "registered"));
  const assembled = cnt(val(c, "assembled"));
  const bare = cnt(val(c, "bare"));
  const am = isMap(val(c, "assigned")) ? (c.assigned as Obj) : {};
  const assigned = Object.fromEntries(ASSIGNED_KEYS.map((k) => [k, cnt(val(am, k))])) as AcceptanceCurrent["assigned"];
  const rp = val(c, "rig_panel");
  let rigPanel: Tri = "unknown";
  if (rp === true || rp === false) rigPanel = rp;
  else if (rp !== "unknown") issues.add(S, "unrecognized-value");
  const reworked = cnt(val(c, "reworked"));
  const cm = isMap(val(c, "checks")) ? (c.checks as Obj) : {};
  const checks = Object.fromEntries(UNIT_CHECKS.map((k) => {
    const one = isMap(val(cm, k)) ? (cm[k] as Obj) : {};
    return [k, Object.fromEntries(UNIT_CHECK_STATES.map((st) => [st, cnt(val(one, st))]))];
  })) as AcceptanceCurrent["checks"];
  const passing = cnt(val(c, "passing_units"));
  const sp = isMap(val(c, "supports")) ? (c.supports as Obj) : {};
  const supports = {
    fit_and_polarity: sp.fit_and_polarity === true, electrical_validation: sp.electrical_validation === true, optical_validation: sp.optical_validation === true,
  };
  let qualification: Of<typeof QUALIFICATIONS> = "unknown";
  if (inList(QUALIFICATIONS, val(c, "qualification"))) qualification = c.qualification as Of<typeof QUALIFICATIONS>;
  else issues.add(S, "unrecognized-value");
  const acceptedPassing = cnt(val(c, "accepted_passing"));
  const evidenceAfter = c.evidence_after_acceptance === true;
  let age: number | null = null;
  let freshness: Freshness = "unknown";
  if (!(has(c, "observed_on") && c.observed_on === null)) {
    const d = dayField(c, "observed_on", now, UNIT_EVIDENCE_FRESH_DAYS, S, issues);
    age = d.age;
    freshness = d.freshness;
  }
  const broken = !sumHolds(ASSIGNED_KEYS.map((k) => assigned[k]), registered) ||
    UNIT_CHECKS.some((k) => !sumHolds(UNIT_CHECK_STATES.map((st) => checks[k][st]), assembled));
  if (broken) {
    issues.add(S, "entry-malformed");
    return null;
  }
  return {
    registered, assembled, bare, assigned, rig_panel: rigPanel, reworked, checks, passing_units: passing, supports, qualification,
    accepted_passing: acceptedPassing, evidence_after_acceptance: evidenceAfter, age_days: age, freshness,
  };
}

function acceptanceBase(inp: AcceptanceInput | undefined, now: number, issues: Issues): AcceptanceBase | Unavailable {
  if (inp === undefined) return unavailable("no-producer");
  if (isMap(inp) && inp.ok === false && inList(["source-missing", "source-unreadable", "source-malformed"] as const, inp.reason)) return unavailable(inp.reason);
  if (!isMap(inp) || inp.ok !== true || !isMap(inp.value)) return unavailable("source-malformed");
  const a = inp.value;
  const S = "acceptance" as const;
  let revision = "unknown";
  if (typeof a.revision === "string" && REVISION.test(a.revision)) revision = a.revision;
  let other = 0;
  if (has(a, "other_attempts") && intIn(a.other_attempts, 999)) other = a.other_attempts;
  else issues.add(S, "unrecognized-value");
  const current = has(a, "current") && isMap(a.current) ? acceptanceCurrent(a.current, now, issues) : null;
  if (Array.isArray(a.issues)) {
    for (const i of a.issues) {
      if (isMap(i) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) {
        issues.add(S, i.code, i.count);
      }
    }
  }
  return { status: "available", revision, other_attempts: other, current };
}

const over = (a: number | null, b: number | null) => a !== null && b !== null && a > b;

export function summarizeV5(input: SummaryInputV5): HardwareEvidenceSummaryV5 {
  return summarizeRegister(input, 5, actionsV3, (ctx) => {
    const { now, issues, conflicts, proto, wiring, actions: act } = ctx;
    let un = ctx.units;
    const recon = reconciliationPart(input.reconciliation, ctx);
    const base = acceptanceBase(input.acceptance, now, issues);
    const cur = base.status === "available" ? base.current : null;
    const listed = new Set<ConflictV5>();
    if (cur !== null) {
      if (un.status === "available") {
        un = { ...un, installed: cur.assigned.rig };
        if (over(cur.registered, un.received) || over(cur.registered, un.fabricated) || over(cur.assembled, un.assembled)) listed.add("acceptance-units-exceed-counts");
        if (cur.registered >= 1 && un.received === null) listed.add("acceptance-units-without-receipt");
      }
      if (cur.assigned.rig > 1) listed.add("acceptance-rig-assigned-to-several");
      if (wiring.status === "available") {
        const rig = cur.assigned.rig;
        if ((wiring.carrier_attached === true && rig === 0) || (wiring.carrier_attached === false && rig >= 1) ||
          (rig === 1 && typeof cur.rig_panel === "boolean" && typeof wiring.panel_attached === "boolean" && cur.rig_panel !== wiring.panel_attached)) {
          listed.add("acceptance-rig-differs-from-reported-wiring");
        }
      }
      if (cur.qualification === "accepted" && cur.accepted_passing === 0) listed.add("acceptance-recorded-without-passing-unit");
      if (cur.evidence_after_acceptance) listed.add("acceptance-older-than-unit-evidence");
    }
    if (base.status === "available" && proto.status === "available") {
      const s = cur?.supports;
      if ((proto.gates.fit_and_polarity === "passed" && !s?.fit_and_polarity) ||
        (proto.gates.electrical_validation === "passed" && !s?.electrical_validation) ||
        (proto.gates.optical_validation === "passed" && !s?.optical_validation)) listed.add("acceptance-gate-passed-without-unit-result");
    }
    if (un.status === "available") {
      conflicts.delete("units-installed-exceed-received");
      if (over(un.installed, un.received)) conflicts.add("units-installed-exceed-received");
    }
    for (const c of listed) conflicts.add(c);

    const a = act as ActionsV3 | Unavailable;
    const known = (x: { status: string }) => x.status === "available";
    const met: Record<Of<typeof READINESS_GATES>, boolean> = {
      receipt_counted: un.status === "available" && un.received !== null && un.received >= 1,
      units_identified: un.status === "available" && cur !== null && cur.registered >= 1 &&
        !listed.has("acceptance-units-exceed-counts") && !listed.has("acceptance-units-without-receipt"),
      assembled_unit_passes_every_check: cur !== null && cur.passing_units >= 1,
      human_acceptance_recorded: cur !== null && cur.qualification === "accepted",
      acceptance_covers_evidence: cur !== null && cur.qualification === "accepted" &&
        !listed.has("acceptance-recorded-without-passing-unit") && !listed.has("acceptance-older-than-unit-evidence"),
      unit_records_consistent: known(un) && known(wiring) && known(proto) && listed.size === 0,
      earlier_gates_passed: proto.status === "available" && proto.gates_not_passed === 0,
      supplier_checks_met: recon.status === "available" && recon.open_checks === 0,
      no_open_action: a.status === "available" && !a.truncated && !a.entries.some((e) => e.state === "open"),
    };
    let acceptance: Acceptance | Unavailable;
    if (base.status === "unavailable") acceptance = base;
    else {
      const readiness = Object.fromEntries(READINESS_GATES.map((g) => [g, cur !== null && met[g] ? "met" : "open"])) as Acceptance["readiness"];
      acceptance = { ...base, readiness, open_gates: READINESS_GATES.filter((g) => readiness[g] !== "met").length };
    }
    return { units: un, reconciliation: recon, acceptance };
  }) as HardwareEvidenceSummaryV5;
}

// ---- readSummary ------------------------------------------------------

function exact(o: Obj, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.hasOwn(o, x));
}
const isTri = (v: unknown) => v === true || v === false || v === "unknown";
const isAge = (v: unknown) => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0);
const isDayOrNull = (v: unknown) => v === null || parseDay(v) !== null;
const isInstant = (v: unknown) => typeof v === "string" && parseInstant(v)?.text === v;

function section(v: unknown, check: (o: Obj) => boolean): boolean {
  if (!isMap(v)) return false;
  if (v.status === "unavailable") return exact(v, ["status", "reason"]) && inList(UNAVAILABLE_REASONS, v.reason);
  return v.status === "available" && check(v);
}

const checkers: Record<string, (o: Obj) => boolean> = {
  reported_wiring: (o) =>
    exact(o, ["status", "source", "reported_on", "age_days", "freshness", "devkit", "connection", "carrier_attached", "panel_attached", "optical_checks"]) &&
    (o.source === "maintainer" || o.source === "unknown") && isDayOrNull(o.reported_on) && isAge(o.age_days) &&
    inList(FRESHNESS, o.freshness) && inList(DEVKITS, o.devkit) && inList(CONNECTIONS, o.connection) &&
    isTri(o.carrier_attached) && isTri(o.panel_attached) && inList(OPTICAL_CHECKS, o.optical_checks),
  host_observation: (o) => {
    if (!exact(o, ["status", "serial", "freshness", "latest", "last_candidate", "rejected", "other_host"])) return false;
    const l = o.latest;
    const c = o.last_candidate;
    const latestOk = l === null || (isMap(l) && exact(l, ["observed_at", "serial", "age_s"]) && isInstant(l.observed_at) && inList(SERIAL_STATES, l.serial) && isAge(l.age_s) && l.age_s !== null);
    const candOk = c === null || (isMap(c) && exact(c, ["observed_at", "age_s"]) && isInstant(c.observed_at) && isAge(c.age_s) && c.age_s !== null);
    return latestOk && candOk && inList(SERIAL_STATES, o.serial) && inList(FRESHNESS, o.freshness) && intIn(o.rejected, 999) && intIn(o.other_host, 999);
  },
  prototype: (o) => {
    if (!exact(o, ["status", "revision", "stage", "checked_on", "age_days", "freshness", "requirements", "gates", "gates_not_passed"])) return false;
    const r = o.requirements;
    const g = o.gates;
    return (o.revision === "unknown" || (typeof o.revision === "string" && REVISION.test(o.revision))) &&
      inList(STAGES, o.stage) && isDayOrNull(o.checked_on) && isAge(o.age_days) && inList(FRESHNESS, o.freshness) &&
      isMap(r) && exact(r, REQUIREMENT_KEYS) && isTri(r.user_soldering) &&
      (r.placements_per_board === null || intIn(r.placements_per_board, 9999)) &&
      (r.permitted_omissions === null || intIn(r.permitted_omissions, 9999)) &&
      isMap(g) && exact(g, GATES) && GATES.every((k) => inList(GATE_STATES, g[k])) && intIn(o.gates_not_passed, 11);
  },
  actions: (o) =>
    exact(o, ["status", "entries", "truncated"]) && typeof o.truncated === "boolean" && Array.isArray(o.entries) && o.entries.length <= MAX_ACTIONS &&
    o.entries.every((e: unknown) => isMap(e) && exact(e, ACTION_KEYS) && inList(ACTION_CATEGORIES, e.category) && inList(ACTION_OWNERS, e.owner) && inList(ACTION_STATES, e.state)),
  units: (o) => exact(o, ["status", ...UNIT_KEYS]) && UNIT_KEYS.every((k) => o[k] === null || intIn(o[k], 999)),
};

function increasing(idx: number[]): boolean {
  return idx.every((x, i) => x >= 0 && (i === 0 || x > idx[i - 1]!));
}

function isGeneratedAt(v: unknown): boolean {
  if (typeof v !== "string" || v.length < 24 || v.length > 27) return false;
  const ms = Date.parse(v);
  return Number.isFinite(ms) && new Date(ms).toISOString() === v;
}

export function readSummary(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummary }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION && isGeneratedAt(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "actions", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS.indexOf(c as Conflict) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS.indexOf(i.section as IssueSection) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummary } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

const checkOrder = (o: Obj): boolean => {
  if (!exact(o, ["status", "revision", "attempts", "replaced", "current"])) return false;
  if (!(o.revision === "unknown" || (typeof o.revision === "string" && REVISION.test(o.revision)))) return false;
  if (!intIn(o.attempts, 99) || !intIn(o.replaced, 99)) return false;
  const c = o.current;
  if (c === null) return true;
  if (!isMap(c) || !exact(c, ["disposition", "batch_label", "fabrication", "assembly", "shipment", "replaces_earlier", "package", "evidence", "age_days", "freshness"])) return false;
  const ev = c.evidence;
  return inList(DISPOSITIONS, c.disposition) && inList(BATCH_LABELS, c.batch_label) && inList(JOB_STATES, c.fabrication) &&
    inList(JOB_STATES, c.assembly) && inList(SHIPMENT_STATES, c.shipment) && typeof c.replaces_earlier === "boolean" &&
    inList(PACKAGE_MATCHES, c.package) && isMap(ev) && exact(ev, EVIDENCE_KINDS) && EVIDENCE_KINDS.every((k) => inList(EVIDENCE_STATES, ev[k])) &&
    isAge(c.age_days) && inList(FRESHNESS, c.freshness);
};

export function readSummaryV2(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV2 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION_2) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "order", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION_2 && isInstant(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "actions", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      section(value.order, checkOrder) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS_V2.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS_V2.indexOf(c as ConflictV2) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS_V2.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS_V2, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS_V2.indexOf(i.section as IssueSectionV2) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummaryV2 } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

const checkActionsV3 = (o: Obj): boolean =>
  exact(o, ["status", "entries", "truncated"]) && typeof o.truncated === "boolean" && Array.isArray(o.entries) && o.entries.length <= MAX_ACTIONS &&
  o.entries.every((e: unknown) =>
    isMap(e) && exact(e, ACTION_KEYS_V3) && inList(ACTION_CATEGORIES, e.category) && inList(ACTION_OWNERS, e.owner) && inList(ACTION_STATES, e.state) &&
    inList(DUE_STATES, e.due) && inList(ACTION_ATTEMPTS, e.attempt) && inList(REMINDER_MODES, e.reminder) &&
    (e.due === "overdue" ? e.overdue_days === null || (typeof e.overdue_days === "number" && Number.isInteger(e.overdue_days) && e.overdue_days >= 1 && e.overdue_days <= 99) : e.overdue_days === null));

export function readSummaryV3(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV3 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION_3) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "order", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION_3 && isInstant(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      section(value.actions, checkActionsV3) && section(value.order, checkOrder) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS_V2.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS_V2.indexOf(c as ConflictV2) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS_V2.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS_V2, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS_V2.indexOf(i.section as IssueSectionV2) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummaryV3 } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

const checkReconciliation = (o: Obj): boolean => {
  if (!exact(o, ["status", "revision", "checks", "open_checks", "counts", "age_days", "freshness"])) return false;
  if (!(o.revision === "unknown" || (typeof o.revision === "string" && REVISION.test(o.revision)))) return false;
  const c = o.checks;
  const n = o.counts;
  if (!isMap(c) || !exact(c, RECONCILIATION_CHECKS) || !isMap(n) || !exact(n, RECONCILIATION_COUNTS)) return false;
  let open = 0;
  for (const k of RECONCILIATION_CHECKS) {
    const e = c[k];
    if (!isMap(e) || !exact(e, ["state", "reasons"]) || !inList(CHECK_STATES, e.state) || !Array.isArray(e.reasons)) return false;
    if (e.reasons.length > MAX_CHECK_REASONS || (e.state === "met" && e.reasons.length > 0)) return false;
    if (!increasing(e.reasons.map((x: unknown) => (typeof x === "string" ? RECONCILIATION_REASONS.indexOf(x as never) : -1)))) return false;
    if (e.state !== "met") open++;
  }
  return o.open_checks === open && RECONCILIATION_COUNTS.every((k) => n[k] === null || intIn(n[k], 9999)) && isAge(o.age_days) && inList(FRESHNESS, o.freshness);
};

export function readSummaryV4(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV4 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION_4) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "order", "reconciliation", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION_4 && isInstant(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      section(value.actions, checkActionsV3) && section(value.order, checkOrder) && section(value.reconciliation, checkReconciliation) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS_V4.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS_V4.indexOf(c as ConflictV4) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS_V4.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS_V4, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS_V4.indexOf(i.section as IssueSectionV4) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummaryV4 } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

const checkAcceptance = (o: Obj): boolean => {
  if (!exact(o, ["status", "revision", "other_attempts", "current", "readiness", "open_gates"])) return false;
  if (!(o.revision === "unknown" || (typeof o.revision === "string" && REVISION.test(o.revision)))) return false;
  if (!intIn(o.other_attempts, 999)) return false;
  const r = o.readiness;
  if (!isMap(r) || !exact(r, READINESS_GATES) || !READINESS_GATES.every((g) => inList(READINESS_STATES, r[g]))) return false;
  const open = READINESS_GATES.filter((g) => r[g] !== "met").length;
  if (o.open_gates !== open) return false;
  const c = o.current;
  if (c === null) return open === READINESS_GATES.length;
  if (!isMap(c) || !exact(c, [
    "registered", "assembled", "bare", "assigned", "rig_panel", "reworked", "checks", "passing_units", "supports",
    "qualification", "accepted_passing", "evidence_after_acceptance", "age_days", "freshness",
  ])) return false;
  if (!(["registered", "assembled", "bare", "reworked", "passing_units", "accepted_passing"] as const).every((k) => intIn(c[k], 999))) return false;
  const as = c.assigned;
  if (!isMap(as) || !exact(as, ASSIGNED_KEYS) || !ASSIGNED_KEYS.every((k) => intIn(as[k], 999))) return false;
  if (!sumHolds(ASSIGNED_KEYS.map((k) => as[k] as number), c.registered as number)) return false;
  const ch = c.checks;
  if (!isMap(ch) || !exact(ch, UNIT_CHECKS)) return false;
  for (const k of UNIT_CHECKS) {
    const e = ch[k];
    if (!isMap(e) || !exact(e, UNIT_CHECK_STATES) || !UNIT_CHECK_STATES.every((st) => intIn(e[st], 999))) return false;
    if (!sumHolds(UNIT_CHECK_STATES.map((st) => e[st] as number), c.assembled as number)) return false;
  }
  const sp = c.supports;
  if (!isMap(sp) || !exact(sp, ["fit_and_polarity", "electrical_validation", "optical_validation"]) || !Object.values(sp).every((v) => typeof v === "boolean")) return false;
  return isTri(c.rig_panel) && inList(QUALIFICATIONS, c.qualification) && typeof c.evidence_after_acceptance === "boolean" &&
    isAge(c.age_days) && inList(FRESHNESS, c.freshness);
};

export function readSummaryV5(value: unknown):
  | { ok: true; summary: HardwareEvidenceSummaryV5 }
  | { ok: false; reason: "not-an-object" | "unsupported-version" | "invalid" } {
  try {
    if (!isMap(value)) return { ok: false, reason: "not-an-object" };
    if (value.schema === SCHEMA && value.version !== VERSION_5) return { ok: false, reason: "unsupported-version" };
    const ok =
      exact(value, ["schema", "version", "generated_at", "reported_wiring", "host_observation", "prototype", "actions", "units", "order", "reconciliation", "acceptance", "conflicts", "issues"]) &&
      value.schema === SCHEMA && value.version === VERSION_5 && isInstant(value.generated_at) &&
      (["reported_wiring", "host_observation", "prototype", "units"] as const).every((k) => section(value[k], checkers[k]!)) &&
      section(value.actions, checkActionsV3) && section(value.order, checkOrder) && section(value.reconciliation, checkReconciliation) &&
      section(value.acceptance, checkAcceptance) &&
      Array.isArray(value.conflicts) && value.conflicts.length <= CONFLICTS_V5.length &&
      increasing(value.conflicts.map((c: unknown) => (typeof c === "string" ? CONFLICTS_V5.indexOf(c as ConflictV5) : -1))) &&
      Array.isArray(value.issues) && value.issues.length <= ISSUE_SECTIONS_V5.length * ISSUE_CODES.length &&
      value.issues.every((i: unknown) => isMap(i) && exact(i, ["section", "code", "count"]) && inList(ISSUE_SECTIONS_V5, i.section) && inList(ISSUE_CODES, i.code) && typeof i.count === "number" && Number.isInteger(i.count) && i.count >= 1 && i.count <= 999) &&
      increasing(value.issues.map((i: Obj) => ISSUE_SECTIONS_V5.indexOf(i.section as IssueSectionV5) * ISSUE_CODES.length + ISSUE_CODES.indexOf(i.code as IssueCode)));
    return ok ? { ok: true, summary: value as unknown as HardwareEvidenceSummaryV5 } : { ok: false, reason: "invalid" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
