import type { NoChangeClaim } from "../types.ts";
import type { ChainState } from "./types.ts";

/** Spec 393 (ADR 0047): the checks the driver makes on a `no_change` result, and the comment that closes the issue. */

/** What the checks read; the driver supplies each from origin after one fetch. */
export interface NoChangeReads {
  /** Whether `path` is a file (not a directory) on origin/main. */
  fileOnMain: (path: string) => Promise<boolean>;
  /** Open pull requests from the branch. */
  openPrsFrom: (branch: string) => Promise<number[]>;
  /** Whether pull request `n` is merged into main. */
  mergedIntoMain: (n: number) => Promise<boolean>;
}

/** Each run of whitespace read as one space. */
export const oneSpaced = (s: string): string => s.replace(/\s+/g, " ");

/** AC-3: the checks in order; the failed run's reason, or null when every check passes. */
export async function noChangeCheck(
  state: Pick<ChainState, "issue" | "pr" | "parkedPr" | "specChange" | "pendingAnswer" | "recordIds" | "noChangeRefused">,
  claim: NoChangeClaim, issue: { title: string; body: string }, reads: NoChangeReads,
): Promise<string | null> {
  if (state.noChangeRefused) return "result: no_change after the check refused it";
  if (state.pr || state.parkedPr || state.specChange) return "result: no_change with an open pull request";
  for (const branch of [`spec-${state.issue}`, `design-${state.issue}`, `issue-${state.issue}`]) {
    if ((await reads.openPrsFrom(branch)).length > 0) return "result: no_change with an open pull request";
  }
  if (state.pendingAnswer || state.recordIds.length > 0) return "result: no_change with a maintainer answer not yet recorded";
  for (const e of claim.evidence) {
    if (!(await reads.fileOnMain(e.path))) return `result: no_change evidence not on main: ${e.path}`;
  }
  if (claim.ground === "closing_condition") {
    const quote = oneSpaced(claim.issue_quote ?? "");
    if (!oneSpaced(issue.title).includes(quote) && !oneSpaced(issue.body).includes(quote)) return "result: no_change quote not in the issue";
  }
  for (const n of claim.merged_prs ?? []) {
    if (!(await reads.mergedIntoMain(n))) return `result: no_change names #${n}, which is not merged into main`;
  }
  return null;
}

/** GitHub refuses a comment over 65536 characters; the comment is built under this. */
export const NO_CHANGE_COMMENT_MAX = 60000;

/** AC-5: the comment that closes the issue. No `@` of any account is written (the abandonment comment's rule). */
export function noChangeComment(claim: NoChangeClaim, by: "spec" | "plan", reasoning: string, model: string | undefined, withdrawnBy?: number): string {
  const build = (cap: number, entries: number): string => {
    const t = (s: string): string => {
      const plain = s.replaceAll("@", "(at)");
      return plain.length <= cap ? plain : `${plain.slice(0, cap)} […]`;
    };
    const ground = claim.ground === "closing_condition"
      ? "the issue names a condition for its own closing, and that condition holds on `main`"
      : "what the issue asks for already holds on `main`";
    const shown = claim.evidence.slice(0, entries);
    return [
      "### Closed by the scheduler: this issue needs no change",
      "",
      `The ${by} stage found that this issue needs no change, and an independent check confirmed it.`,
      "",
      `**Ground:** ${ground}`,
      ...(claim.ground === "closing_condition" ? ["", "**The issue's words:**", ...t(claim.issue_quote ?? "").split("\n").map((l) => `> ${l}`)] : []),
      "",
      `**Reason:** ${t(claim.reason)}`,
      "",
      "**Evidence on `main`:**",
      ...shown.map((e) => `- \`${e.path.replaceAll("`", "'")}\`: ${t(e.shows)}`),
      ...(shown.length < claim.evidence.length ? [`- (${claim.evidence.length - shown.length} more entries omitted)`] : []),
      ...(claim.merged_prs?.length ? ["", `**Merged pull requests:** ${claim.merged_prs.map((n) => `#${n}`).join(", ")}`] : []),
      ...(withdrawnBy !== undefined ? ["", `**Planned work withdrawn by:** #${withdrawnBy}`] : []),
      "",
      `**The check (${model ?? "model not recorded"}):** ${t(reasoning)}`,
      "",
      "If this is wrong, reopen the issue and say what remains to be done.",
    ].join("\n");
  };
  for (const [cap, entries] of [[8000, 50], [2000, 30], [400, 20], [100, 10]] as const) {
    const text = build(cap, entries);
    if (text.length <= NO_CHANGE_COMMENT_MAX) return text;
  }
  return build(100, 10).slice(0, NO_CHANGE_COMMENT_MAX);
}
