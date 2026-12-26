// The record of a restore drill, its text form and its redacted summary (spec 465 AC-12, AC-13, AC-15). No file is read
// or written here: a record is a value, and a line of text is what a later, authorized caller may keep.
export const DRILL_FORMAT = "panelator-recovery-drill";
export const SUMMARY_FORMAT = "panelator-recovery-drill-summary";

export type DrillKind = "sample" | "full";
export type DrillOutcome = "verified" | "fallback" | "failed";
export type RowState = "restore-verified" | "digest-verified" | "check-failed" | "not-in-set" | "not-restored";
export const ROW_STATES: readonly RowState[] = ["restore-verified", "digest-verified", "check-failed", "not-in-set", "not-restored"];
export const OUTCOMES: readonly string[] = ["verified", "fallback", "failed"];
export const DRILL_EVIDENCE: readonly ("synthetic" | "real")[] = ["synthetic", "real"];

export interface DrillAttempt { rank: number; outcome: string; codes: Record<string, number> }
export interface DrillLoss { priority: string; window_s: number; rpo_s: number; met: boolean }
export interface DrillTiming { verify_s: number; restore_s: number; checks_s: number; total_s: number; rto_s: number | null; met: boolean | null }
export interface DrillCheckRow { name: string; status: "passed" | "failed"; codes: string[] }
export interface DrillRow { id: string; priority: string; state: RowState; checks: DrillCheckRow[] }
export interface DrillGap { code: string; count: number }

export interface DrillRecord {
  format: typeof DRILL_FORMAT;
  version: 1;
  kind: DrillKind;
  evidence: "synthetic" | "real";
  at: string;
  outcome: DrillOutcome;
  integrity: string;
  attempts: DrillAttempt[];
  used_rank: number | null;
  checkpoint: string | null;
  loss: DrillLoss[];
  timing: DrillTiming;
  datasets: DrillRow[];
  coverage: Record<RowState, number>;
  gaps: DrillGap[];
  scratch: "removed" | "left";
}

export interface DrillSummary {
  format: typeof SUMMARY_FORMAT;
  version: 1;
  kind: DrillKind;
  evidence: "synthetic" | "real";
  at: string;
  outcome: DrillOutcome;
  integrity: string;
  fallback: boolean;
  loss: DrillLoss[];
  timing: DrillTiming;
  coverage: Record<RowState, number>;
  by_priority: Record<string, Record<RowState, number>>;
  gaps: DrillGap[];
}

/** Every code the package's own vocabulary holds (AC-15): the drill's, `restoreSet`'s, the layout's, the Git restore's and the export reader's. */
export const GAP_VOCABULARY: readonly string[] = Object.freeze([
  // the drill (AC-1, AC-4, AC-6, AC-13, AC-14)
  "evidence-not-synthetic", "kind-invalid", "sample-invalid", "fallback-invalid", "work-invalid", "check-invalid",
  "no-points", "catalog-mismatch", "policy-mismatch", "check-threw", "dataset-not-in-set", "dataset-unchecked", "repository-unhealthy", "scratch-left",
  // the checks (AC-7 to AC-11)
  "sqlite-corrupt", "sqlite-relations", "schema-mismatch", "count-mismatch", "tail-incomplete", "line-invalid", "order-broken",
  "no-refs", "export-incomplete", "export-export-invalid", "export-file-missing", "export-digest-mismatch", "export-unlisted-file", "export-line-invalid",
  "references-unreadable", "reference-missing",
  // the repository's outcome words
  "key-unavailable", "wrong-key", "no-repository", "locked", "failed", "no-exit", "incompatible-version", "bad-output",
  // restoreSet
  "target-not-empty", "unsafe-entry", "manifest-invalid", "unsafe-path", "missing-file", "digest-mismatch", "extra-file",
  // layoutSchedulerState
  "target-invalid", "generation-mismatch", "path-escape", "digest", "layout",
  // restoreGitArchive
  "path-invalid", "path-overlap", "git-unavailable", "archive-invalid", "bundle-missing", "bundle-digest-mismatch", "bundle-incomplete",
  "unbundle-failed", "fsck-failed", "ref-mismatch",
]);
const KNOWN = new Set(GAP_VOCABULARY);

export const emptyCoverage = (): Record<RowState, number> => ({ "restore-verified": 0, "digest-verified": 0, "check-failed": 0, "not-in-set": 0, "not-restored": 0 });

export function drillRecordText(record: DrillRecord): string {
  return `${JSON.stringify(record)}\n`;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isNat = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const strs = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

function validCoverage(v: unknown): v is Record<RowState, number> {
  return isObj(v) && ROW_STATES.every((s) => isNat(v[s])) && Object.keys(v).length === ROW_STATES.length;
}

function validRecord(j: unknown): j is DrillRecord {
  if (!isObj(j) || j.format !== DRILL_FORMAT || j.version !== 1) return false;
  if (j.kind !== "sample" && j.kind !== "full") return false;
  if (j.evidence !== "synthetic" && j.evidence !== "real") return false;
  if (!isStr(j.at) || Number.isNaN(Date.parse(j.at)) || !isStr(j.outcome) || !OUTCOMES.includes(j.outcome) || !isStr(j.integrity)) return false;
  if (j.scratch !== "removed" && j.scratch !== "left") return false;
  if (!(j.used_rank === null || isNat(j.used_rank)) || !(j.checkpoint === null || isStr(j.checkpoint))) return false;
  if (!Array.isArray(j.attempts) || !j.attempts.every((a) => isObj(a) && isNat(a.rank) && isStr(a.outcome) && isObj(a.codes) && Object.values(a.codes).every(isNat))) return false;
  if (!Array.isArray(j.loss) || !j.loss.every((l) => isObj(l) && isStr(l.priority) && isNum(l.window_s) && isNum(l.rpo_s) && typeof l.met === "boolean")) return false;
  const t = j.timing;
  if (!isObj(t) || !isNum(t.verify_s) || !isNum(t.restore_s) || !isNum(t.checks_s) || !isNum(t.total_s) || !(t.rto_s === null || isNum(t.rto_s)) || !(t.met === null || typeof t.met === "boolean")) return false;
  if (!Array.isArray(j.datasets)) return false;
  for (const d of j.datasets) {
    if (!isObj(d) || !isStr(d.id) || !isStr(d.priority) || !isStr(d.state) || !(ROW_STATES as readonly string[]).includes(d.state) || !Array.isArray(d.checks)) return false;
    if (!d.checks.every((c) => isObj(c) && isStr(c.name) && (c.status === "passed" || c.status === "failed") && strs(c.codes))) return false;
  }
  if (!validCoverage(j.coverage)) return false;
  return Array.isArray(j.gaps) && j.gaps.every((g) => isObj(g) && isStr(g.code) && isNat(g.count));
}

/** The records of a log, one JSON line each; a line that is not a record of this format and version is skipped, never guessed. */
export function parseDrillLog(text: string): { records: DrillRecord[]; skipped: number } {
  const records: DrillRecord[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let j: unknown;
    try { j = JSON.parse(line); } catch { skipped++; continue; }
    if (validRecord(j)) records.push(j); else skipped++;
  }
  return { records, skipped };
}

/** The summary of a record: no dataset id, point id, path or check name, and of a gap only a code of the vocabulary. */
export function drillSummary(record: DrillRecord): DrillSummary {
  const by_priority: Record<string, Record<RowState, number>> = {};
  for (const row of record.datasets) (by_priority[row.priority] ??= emptyCoverage())[row.state]++;
  const gaps = new Map<string, number>();
  for (const g of record.gaps) { const code = KNOWN.has(g.code) ? g.code : "other"; gaps.set(code, (gaps.get(code) ?? 0) + g.count); }
  return {
    format: SUMMARY_FORMAT, version: 1, kind: record.kind, evidence: record.evidence, at: record.at, outcome: record.outcome, integrity: KNOWN.has(record.integrity) || record.integrity === "ok" ? record.integrity : "other",
    fallback: record.outcome === "fallback",
    loss: record.loss.map((l) => ({ ...l })), timing: { ...record.timing }, coverage: { ...record.coverage }, by_priority,
    gaps: [...gaps].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([code, count]) => ({ code, count })),
  };
}
