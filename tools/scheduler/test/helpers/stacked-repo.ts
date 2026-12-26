import { git } from "./repo-pair.ts";
import { commitIn } from "./driver-harness.ts";
import type { Stack } from "../../src/chain/types.ts";

export interface StackedRepo { M: string; B: string; before: string; H: string; stack: Stack }

/**
 * Spec 473 AC-14: in a checkout whose current branch is the stacked branch and sits on main (M), the holder's branch adds and
 * changes `holder` files on M (its head is B); the stacked branch gets its own commit of `own` files on M (`before`) and then
 * the merge commit H, whose parents are `before` and B. Nothing in the scheduler creates the record; this writes it by hand.
 */
export function stackedRepo(wt: string, holder: Record<string, string>, own: Record<string, string>, over: Partial<Stack> = {}): StackedRepo {
  const branch = git(wt, "rev-parse", "--abbrev-ref", "HEAD").trim();
  const M = git(wt, "rev-parse", "HEAD").trim();
  git(wt, "checkout", "-q", "-b", "holder-branch");
  const B = commitIn(wt, holder, "holder work");
  git(wt, "checkout", "-q", branch);
  const before = commitIn(wt, own, "own work");
  git(wt, "merge", "-q", "--no-ff", "-m", "merge holder", B);
  const H = git(wt, "rev-parse", "HEAD").trim();
  const stack: Stack = { pr: 9, base_pr: 8, base_issue: 3, before, head: H, base: B, main_sha: M, since: "2026-12-26T00:00:00.000Z", patch_unchanged: true, judged_paths: null, ...over };
  return { M, B, before, H, stack };
}
