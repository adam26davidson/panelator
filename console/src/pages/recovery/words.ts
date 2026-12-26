// The closed words of the Recovery screen (spec 476 AC-9): one entry for each member of each enumeration of
// schemas/scheduler/recovery-console.json. A value that no table holds is shown as "Not recognised".
import type { Icon } from "../../shared/ui/Icon.tsx";

type Tone = "ok" | "danger" | "warn" | "info" | "plain" | "quiet";
type MarkName = keyof typeof Icon;
export interface Entry {
  label: string;
  tone: Tone;
  mark: MarkName;
}
export const NOT_RECOGNISED: Entry = { label: "Not recognised", tone: "quiet", mark: "dash" };
const e = (label: string, tone: Tone, mark: MarkName): Entry => ({ label, tone, mark });

/** The area states, drill outcomes and drill evidence. `ok` tone is the success mark and only the Enabled case may show it. */
export const STATE: Record<string, Entry> = {
  current: e("Current", "ok", "check"),
  verified: e("Verified", "ok", "check"),
  unknown: e("Unknown", "quiet", "dash"),
  disabled: e("Disabled", "quiet", "slash"),
  unavailable: e("Unavailable", "quiet", "dash"),
  "never-run": e("Never run", "plain", "ring"),
  test: e("Test", "plain", "flask"),
  synthetic: e("Synthetic", "plain", "flask"),
  real: e("Real", "plain", "dot"),
  stale: e("Stale", "warn", "history"),
  partial: e("Partial", "warn", "ring"),
  unhealthy: e("Unhealthy", "danger", "x"),
  failed: e("Failed", "danger", "x"),
  fallback: e("Fallback", "warn", "undo"),
};

const plain = (m: Record<string, string>): Record<string, string> => m;
const ACTIVATION = plain({ "never-enabled": "Never enabled", test: "Test data", enabled: "Enabled" });
export const DUE = plain({
  "on-creation": "On creation",
  "never-run": "Never run",
  overdue: "Overdue",
  due: "Due",
  current: "Current",
});
export const ROW = plain({
  "restore-verified": "Restore verified",
  "digest-verified": "Digest verified",
  "check-failed": "Check failed",
  "not-in-set": "Not in set",
  "not-restored": "Not restored",
});
export const COVERAGE = plain({
  unknown: "Unknown",
  "not-present": "Not present",
  denied: "Denied",
  excluded: "Excluded",
  rebuildable: "Rebuildable",
  "local-copy-only": "Local copy only",
  "remotely-protected": "Remote copy",
  "restore-verified": "Restore verified",
});
/** The coverage states in the order the page shows them: the gap states first. */
export const COVERAGE_ORDER = [
  "unknown",
  "denied",
  "not-present",
  "local-copy-only",
  "excluded",
  "rebuildable",
  "remotely-protected",
  "restore-verified",
];
export const GAP_STATES = ["unknown", "denied", "not-present"];
export const CLASS = plain({
  critical: "Critical",
  standard: "Standard",
  other: "Other",
  unclassified: "Unclassified",
  excluded: "Excluded",
});
export const PRIORITY = plain({ critical: "Critical", standard: "Standard", other: "Other" });
export const UNAVAILABLE = plain({
  "no-input": "No evidence was supplied.",
  "invalid-input": "The evidence could not be read.",
  "expired-input": "The health evidence has expired.",
});
export const PROTECTION = plain({
  versioned: "Versioned",
  "locked-governance": "Governance lock",
  "locked-compliance": "Compliance lock",
});
export const COPY = plain({ none: "None", "same-region": "Same region", "other-region": "Other region" });
export const BASIS = plain({
  synthetic: "From synthetic sizes, not from this laptop",
  measured: "From measured sizes",
});
export const POLICY_EVIDENCE = plain({ fresh: "fresh", stale: "stale", future: "dated in the future" });
export const DECISION = plain({ proceed: "Capture may proceed", defer: "Capture deferred" });

/** The thirteen required actions, in the order of HEALTH_CONDITIONS (AC-12). */
export const CONDITION = plain({
  "evidence-missing": "Check which evidence is missing or dated in the future.",
  "never-run": "Check why no backup run has been recorded.",
  "heartbeat-missing": "Check when the laptop and the backup schedule were last running.",
  "backup-stale": "Review the overdue backups against their loss targets.",
  "backup-never": "Check which scheduled datasets have never been backed up.",
  "backup-failing": "Investigate the latest backup failure.",
  "backup-partial": "Check what the interrupted backup left out.",
  "restore-failed": "Investigate the failed drill checks.",
  "restore-partial": "Review the gaps in the partial drill.",
  "restore-stale": "Check the age of the last real drill against its schedule.",
  "restore-never": "Check which drill has no real evidence.",
  "capacity-deferred": "Check why the capture was deferred.",
  "capacity-cost": "Compare the cost assumptions with the budget.",
});

const HEALTH = [
  "evidence-not-synthetic",
  "kind-invalid",
  "sample-invalid",
  "fallback-invalid",
  "work-invalid",
  "check-invalid",
  "no-points",
  "catalog-mismatch",
  "policy-mismatch",
  "check-threw",
  "dataset-not-in-set",
  "dataset-unchecked",
  "repository-unhealthy",
  "scratch-left",
  "sqlite-corrupt",
  "sqlite-relations",
  "schema-mismatch",
  "count-mismatch",
  "tail-incomplete",
  "line-invalid",
  "order-broken",
  "no-refs",
  "export-incomplete",
  "export-export-invalid",
  "export-file-missing",
  "export-digest-mismatch",
  "export-unlisted-file",
  "export-line-invalid",
  "references-unreadable",
  "reference-missing",
  "key-unavailable",
  "wrong-key",
  "no-repository",
  "locked",
  "failed",
  "no-exit",
  "incompatible-version",
  "bad-output",
  "target-not-empty",
  "unsafe-entry",
  "manifest-invalid",
  "unsafe-path",
  "missing-file",
  "digest-mismatch",
  "extra-file",
  "target-invalid",
  "generation-mismatch",
  "path-escape",
  "digest",
  "layout",
  "path-invalid",
  "path-overlap",
  "git-unavailable",
  "archive-invalid",
  "bundle-missing",
  "bundle-digest-mismatch",
  "bundle-incomplete",
  "unbundle-failed",
  "fsck-failed",
  "ref-mismatch",
  "runs",
  "captures",
  "drills",
  "headroom",
  "estimate",
  "no-schedule",
  "future",
  "path-link",
  "path-not-a-directory",
  "path-missing",
  "path-denied",
  "path-unreadable",
  "estimate-incomplete",
  "scratch-bound-exceeded",
  "reading-missing",
  "volume-low",
  "peak-exceeds-headroom",
  "pressure",
  "scratch-limit",
  "staging-write-failed",
  "source-changed",
  "source-missing",
  "source-denied",
  "entry-limit",
  "depth-limit",
  "source-busy",
  "snapshot-invalid",
  "cap-zero",
  "over-cap",
  "over-cap-within-horizon",
  "prices-stale",
  "basis-synthetic",
  "other",
];
const GAPS = [
  "root-missing",
  "root-denied",
  "root-not-a-directory",
  "root-link",
  "entry-limit",
  "depth-limit",
  "directory-denied",
  "mount-not-crossed",
  "entry-unreadable",
  "link-not-followed",
  "unclassified-entries",
  "root-not-named",
  "no-local-root",
  "local-copy-only",
  "unique-work-unmeasured",
  "policy-undecided",
  "other",
];
const POLICY = [
  "nonconforming",
  "stale-evidence",
  "evidence-from-future",
  "no-evidence",
  "state-unsupported",
  "state-denied",
  "state-unknown",
  "conflicting-roots",
  "evidence-incomplete",
  "unknown-dataset",
  "unclassified-entries",
  "other",
];

/** The reason and gap codes the page may show as their own text (AC-9); `other` stands for every code outside the list. */
export const CODES: ReadonlySet<string> = new Set([...HEALTH, ...GAPS, ...POLICY]);
/** Each counted list shows only the codes of its own enumeration (AC-9). */
export const HEALTH_CODES: ReadonlySet<string> = new Set(HEALTH);
export const GAP_CODES: ReadonlySet<string> = new Set(GAPS);
export const POLICY_CODES: ReadonlySet<string> = new Set(POLICY);

/** Every table of the module by the enumeration it covers; the test of AC-9 holds each schema enumeration inside one of them. */
export const TABLES: Record<string, Record<string, unknown>> = {
  state: STATE,
  activation: ACTIVATION,
  due: DUE,
  row: ROW,
  coverage: COVERAGE,
  class: CLASS,
  priority: PRIORITY,
  unavailable: UNAVAILABLE,
  protection: PROTECTION,
  copy: COPY,
  basis: BASIS,
  policyEvidence: POLICY_EVIDENCE,
  decision: DECISION,
  condition: CONDITION,
  codes: Object.fromEntries([...CODES].map((c) => [c, c])),
};
