// Fictional, already formatted view data, not a document reader. Clock: 26 Dec 2026, UTC.
export type Example = "none" | "refused" | "disabled" | "test" | "expired" | "offline" | "unreachable" |
  "missingHealth" | "off" | "mixed" | "over" | "shrinking" | "future" | "healthOnly" | "largest" | "verified";

export const action = {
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
};
export const unavailable = {
  "no-input": "No evidence was supplied.",
  "invalid-input": "The evidence could not be read.",
  "expired-input": "The health evidence has expired.",
};
export const due = ["On creation", "Never run", "Overdue", "Due", "Current"];
export const drillCounts = ["Restore verified", "Digest verified", "Check failed", "Not in set", "Not restored"];
export const coverage = ["Unknown", "Denied", "Not present", "Local copy only", "Excluded", "Rebuildable", "Remote copy", "Restore verified"];
export const classes = ["Critical", "Standard", "Other", "Unclassified", "Excluded"];
export const plan = ["Datasets", "Capture", "Deny", "Absent", "Exclude", "Capture size"];
export const max = "9,007,199,254,740,991";
export const longTime = "2,501,999,792,983.6 h";
export const longMoney = "$90,071,992,547,409.91";
export const longSize = "8,388,608 GiB";
export const next = "26 Dec 11:30";
export const stamp = "26 Dec 10:36";
export const costCodes = ["over-cap-within-horizon", "prices-stale"];
export const crowded = {
  health: ["catalog-mismatch", "estimate-incomplete", "export-digest-mismatch", "over-cap-within-horizon", "peak-exceeds-headroom", "references-unreadable", "scratch-bound-exceeded", "other"],
  policy: ["conflicting-roots", "evidence-from-future", "evidence-incomplete", "nonconforming", "stale-evidence", "state-unsupported", "unclassified-entries", "other"],
  inventory: ["directory-denied", "entry-unreadable", "link-not-followed", "mount-not-crossed", "root-not-a-directory", "unclassified-entries", "unique-work-unmeasured", "other"],
};
export type Condition = [keyof typeof action, string, string, string, string[]];
const unknown = "not recorded";
const stale: Condition = ["backup-stale", "2", "8", "26.0 h", []];
const never: Condition = ["restore-never", "1", "2", unknown, []];
const cost: Condition = ["capacity-cost", "1", "1", unknown, costCodes];
const defer: Condition = ["capacity-deferred", "2", "16", unknown, ["peak-exceeds-headroom"]];
const examples: Partial<Record<Example, Condition[]>> = {
  off: [["heartbeat-missing", "30", "0", "30.0 h", []], ["backup-stale", "8", "8", "30.0 h", []]],
  mixed: [stale, ["backup-partial", "1", "16", unknown, ["source-busy"]], never],
  test: [["restore-never", "2", "2", unknown, []], ["capacity-cost", "1", "1", unknown, ["basis-synthetic"]]],
  over: [defer, cost],
  largest: (Object.keys(action) as (keyof typeof action)[]).map(code => [code, max, max, longTime, crowded.health]),
};

export function evidence(example: Example) {
  const expired = ["expired", "offline", "unreachable"].includes(example);
  const mixed = expired || example === "mixed";
  const disabled = example === "disabled";
  const test = example === "test";
  const off = example === "off";
  const largest = example === "largest";
  const over = example === "over" || largest;
  const noHealth = example === "missingHealth";
  const enabled = !expired && !disabled && !test && !noHealth;
  const gaps = mixed || largest;
  const age = example === "expired" ? "3.0 h" : "8 min";
  const area = (value: string) => expired ? "unknown" : disabled ? "disabled" : test && (value === "current" || value === "verified") ? "test" : value;
  const backup = off ? "25 Dec 04:36 · 30.0 h old" : mixed ? "26 Dec 10:06 · 30 min old" : "26 Dec 09:36 · 60 min old";
  const sample = off ? "25 Dec 04:32 · 30.1 h old" : mixed ? "25 Dec 10:36 · 24.0 h old" : "26 Dec 10:21 · 15 min old";
  const full = off ? "25 Dec 04:34 · 30.0 h old" : "26 Dec 10:30 · 6 min old";
  const conditions = examples[mixed ? "mixed" : example] ?? [];
  const prices = largest ? `1 Jan 2026 · ${max} days old` : over ? "1 Jun 2026 · 208 days old · stale" :
    example === "future" ? "29 Dec 2026 · future price date, 3 days ahead" : "12 Dec 2026 · 14 days old";
  return {
    example, expired, disabled, test, noHealth, enabled, mixed, off, largest, over, gaps, age, area,
    backup, sample, full, prices, conditions,
    unavailable: disabled || example === "healthOnly",
    coverageCounts: gaps ? [1, 1, 1, 2, 1, 1, 3, 3] : [0, 0, 0, 0, 1, 1, 0, 8],
    planRows: [
      [4, 4, 0, 0, 0, "8 GiB"],
      gaps ? [6, 4, 1, 1, 0, "16 GiB"] : [4, 4, 0, 0, 0, "16 GiB"],
      [0, 0, 0, 0, 0, "0 B"], [gaps ? 1 : 0, 0, gaps ? 1 : 0, 0, 0, "0 B"],
      [2, 0, 0, 0, 2, "0 B"],
    ],
    dueRows: disabled ? Array.from({ length: 3 }, () => [0, 0, 0, 0, 0]) : [
      [0, 0, off ? 4 : 0, 0, off ? 0 : 4],
      [0, 0, off ? 4 : mixed ? 2 : 0, 0, off ? 0 : mixed ? 2 : 4],
      [0, 0, 0, 0, 0],
    ],
  };
}
export type Evidence = ReturnType<typeof evidence>;
