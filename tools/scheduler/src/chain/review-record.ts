/**
 * Spec 228: the per-criterion record of a normal review, handed with the diff since to the next review of the same pull
 * request, and the check that the re-review kept every criterion the record names.
 */
import type { ReviewRecord } from "../state/claims.ts";
import type { CriterionEntry, ReviewResult } from "../types.ts";

/** Spec 228 AC-5: a diff since longer than this is not handed. */
export const MAX_DIFF_CHARS = 60_000;

/** Runs `git <args>` in the worktree and returns stdout; rejects when git fails. */
export type Git = (...args: string[]) => Promise<string>;

export interface RecordContext { pr: number; head_sha: string; profile: string; run_id: string }

/** Spec 228 AC-3: the record a normal review's result leaves, or null when it leaves none (no `criteria`, or no verdict to record). */
export function buildRecord(result: ReviewResult, ctx: RecordContext): ReviewRecord | null {
  if (!result.criteria) return null;
  if (result.verdict !== "approve" && result.verdict !== "changes_requested") return null;
  return { ...ctx, verdict: result.verdict, findings_on_pr: result.findings_on_pr ?? [], criteria: result.criteria };
}

export type ReReview =
  | { handed: true; text: string; from_run_id: string; reviewed_head: string; head: string; paths: string[]; diff_chars: number }
  | { handed: false; reason: "no record" | "other pr" | "other profile" | "rescue" | "reviewed head missing" | "diff too long" };

export interface HandInput { record: ReviewRecord | undefined; pr: number; head: string; profile: string; rescue: boolean }

const lines = (out: string): string[] => out.split("\0").filter(Boolean);

/** The files the pull request changes at `head`, against its merge base with origin/main. */
async function changedAt(git: Git, head: string): Promise<string[]> {
  return lines(await git("diff", "--name-only", "-z", `origin/main...${head}`));
}

/** Spec 228 AC-4, AC-5: whether the record is handed to this review and, if so, the text of `re_review`. */
export async function prepareReReview(git: Git, i: HandInput): Promise<ReReview> {
  const rec = i.record;
  if (!rec) return { handed: false, reason: "no record" };
  if (rec.pr !== i.pr) return { handed: false, reason: "other pr" };
  if (rec.profile !== i.profile) return { handed: false, reason: "other profile" };
  if (i.rescue) return { handed: false, reason: "rescue" };
  try {
    await git("cat-file", "-e", `${rec.head_sha}^{commit}`);
  } catch {
    return { handed: false, reason: "reviewed head missing" };
  }
  const union = [...new Set([...(await changedAt(git, rec.head_sha)), ...(await changedAt(git, i.head))])].sort();
  // An empty pathspec after `--` would diff the whole tree.
  const diff = union.length ? await git("diff", rec.head_sha, i.head, "--", ...union) : "";
  // The paths the diff since touches: the files in that diff, not the whole union.
  const paths = union.length ? lines(await git("diff", "--name-only", "-z", rec.head_sha, i.head, "--", ...union)).sort() : [];
  if (diff.length > MAX_DIFF_CHARS) return { handed: false, reason: "diff too long" };
  const text = [
    `Reviewed head: ${rec.head_sha} (run ${rec.run_id})`,
    `Current head: ${i.head}`,
    `Earlier verdict: ${rec.verdict}\nEarlier findings: ${JSON.stringify(rec.findings_on_pr)}`,
    `Record (criteria):\n${JSON.stringify(rec.criteria)}`,
    `Paths the diff since touches:\n${paths.length ? paths.join("\n") : "(none)"}`,
    `Diff since the reviewed head:\n${diff.trim() ? diff : "(empty)"}`,
  ].join("\n\n");
  return { handed: true, text, from_run_id: rec.run_id, reviewed_head: rec.head_sha, head: i.head, paths, diff_chars: diff.length };
}

/** The path an evidence string names: `<path>:<line>` and `<path>:<first>-<last>` lose their line part. */
const evidencePath = (e: string): string => e.replace(/:\d+(-\d+)?$/, "");

/**
 * Spec 228 AC-7: the first way a re-review narrows the judgement, as the reason `review: re-review <what>`, or null.
 * Not applied to a verdict `escalate`.
 */
export function checkReReview(result: ReviewResult, record: ReviewRecord, paths: string[]): string | null {
  if (result.verdict === "escalate") return null;
  const fail = (what: string): string => `review: re-review ${what}`;
  if (!result.criteria) return fail("result has no criteria");
  const touched = new Set(paths);
  const cited = new Set(record.findings_on_pr.map((f) => f.criterion));
  const earlier = new Map(record.criteria.map((c) => [c.criterion, c]));
  const now = new Map<string, CriterionEntry>(result.criteria.map((c) => [c.criterion, c]));
  for (const c of record.criteria) if (!now.has(c.criterion)) return fail(`leaves out ${c.criterion}`);
  for (const e of result.criteria) {
    if (!e.carried) continue;
    const was = earlier.get(e.criterion);
    if (!was) return fail(`carries ${e.criterion}, which the record does not name`);
    if (was.judged === "not_met") return fail(`carries ${e.criterion}, which the record has as not_met`);
    if (cited.has(e.criterion)) return fail(`carries ${e.criterion}, which a finding of the earlier review cites`);
    for (const ev of [...e.evidence, ...was.evidence]) {
      if (ev === "pr-description" || ev === "ci") return fail(`carries ${e.criterion}, whose evidence is ${ev}`);
      if (touched.has(evidencePath(ev))) return fail(`carries ${e.criterion}, whose evidence ${ev} names a path the diff since touches`);
    }
  }
  return null;
}

/**
 * Spec 234 AC-4: the first way a re-review's `earlier_findings` is incomplete or contradicts its findings, as the reason
 * `review: re-review <what>`, or null. Applied after `checkReReview`; not applied to a verdict `escalate`.
 */
export function checkEarlierFindings(result: ReviewResult, record: ReviewRecord): string | null {
  if (result.verdict === "escalate") return null;
  const earlier = record.findings_on_pr;
  if (earlier.length === 0) return null;
  const fail = (what: string): string => `review: re-review ${what}`;
  const entries = result.earlier_findings;
  if (!entries) return fail("result has no earlier_findings");
  for (const e of entries) if (e.finding > earlier.length) return fail(`names earlier finding ${e.finding}, which the record does not hold`);
  const seen = new Set<number>();
  for (const e of entries) {
    if (seen.has(e.finding)) return fail(`names earlier finding ${e.finding} twice`);
    seen.add(e.finding);
  }
  for (let n = 1; n <= earlier.length; n++) if (!seen.has(n)) return fail(`leaves out earlier finding ${n}`);
  const cited = new Set(result.findings_on_pr.map((f) => f.criterion));
  for (const e of entries) {
    const criterion = earlier[e.finding - 1]!.criterion;
    if (!e.settled && !cited.has(criterion)) return fail(`has earlier finding ${e.finding} unsettled with no finding citing ${criterion}`);
  }
  return null;
}

/** A closed range of lines at the current head. */
export type LineRange = readonly [number, number];

/** Spec 234 AC-5: the changed line ranges per file at the current head, from the hunk headers of `git diff -U0`. */
export function parseHunkRanges(diff: string): Map<string, LineRange[]> {
  const out = new Map<string, LineRange[]>();
  let file: string | null = null;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      file = p === "/dev/null" ? null : p.replace(/^b\//, "");
      if (file && !out.has(file)) out.set(file, []);
      continue;
    }
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m || !file) continue;
    const s = Number(m[1]);
    const c = m[2] === undefined ? 1 : Number(m[2]);
    out.get(file)!.push(c >= 1 ? [s, s + c - 1] : [s, s + 1]);
  }
  return out;
}

export interface FindingCounts {
  findings_repeated: number | null;
  findings_introduced: number | null;
  findings_late: number | null;
  findings_unclassified: number | null;
  earlier_settled: number | null;
  earlier_unsettled: number | null;
}

export const NO_COUNTS: FindingCounts = {
  findings_repeated: null, findings_introduced: null, findings_late: null, findings_unclassified: null, earlier_settled: null, earlier_unsettled: null,
};

/** Spec 234 AC-5: a finding within this many lines of a changed range counts as introduced. */
export const INTRODUCED_WINDOW = 3;

/** Spec 234 AC-5: the pure classification of a re-review's findings. */
export function classifyFindings(result: ReviewResult, record: ReviewRecord, ranges: Map<string, LineRange[]>, filesAtHead: ReadonlySet<string>): FindingCounts {
  const entries = result.earlier_findings;
  const unsettled = new Set<string>();
  for (const e of entries ?? []) {
    const f = record.findings_on_pr[e.finding - 1];
    if (!e.settled && f) unsettled.add(`${f.criterion}\0${f.file}`);
  }
  let repeated = 0, introduced = 0, late = 0, unclassified = 0;
  for (const f of result.findings_on_pr) {
    if (unsettled.has(`${f.criterion}\0${f.file}`)) repeated++;
    else if (!filesAtHead.has(f.file)) unclassified++;
    else if ((ranges.get(f.file) ?? []).some(([a, b]) => f.line >= a - INTRODUCED_WINDOW && f.line <= b + INTRODUCED_WINDOW)) introduced++;
    else late++;
  }
  return {
    findings_repeated: repeated, findings_introduced: introduced, findings_late: late, findings_unclassified: unclassified,
    earlier_settled: entries ? entries.filter((e) => e.settled).length : null,
    earlier_unsettled: entries ? entries.filter((e) => !e.settled).length : null,
  };
}

/** Spec 234 AC-5: the counts for a re-review, or all null when a git call fails. Never throws. */
export async function countFindings(git: Git, result: ReviewResult, record: ReviewRecord, rr: { reviewed_head: string; head: string; paths: string[] }): Promise<FindingCounts> {
  try {
    const files = [...new Set(result.findings_on_pr.map((f) => f.file))];
    const atHead = new Set<string>();
    for (const f of files) {
      try {
        await git("cat-file", "-e", `${rr.head}:${f}`);
        atHead.add(f);
      } catch {
        // Not a file at the head: unclassified.
      }
    }
    const diff = rr.paths.length ? await git("diff", "-U0", "--no-color", rr.reviewed_head, rr.head, "--", ...rr.paths) : "";
    return classifyFindings(result, record, parseHunkRanges(diff), atHead);
  } catch {
    return NO_COUNTS;
  }
}
