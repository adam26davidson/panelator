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
