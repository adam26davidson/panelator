import { parseChildEntries, stripChildren } from "../spec/parse.ts";
import { TOP_DESIGNS } from "./design-tree.ts";
import type { ScopeResult } from "./scope.ts";

/** One changed path of the pull request's own patch, with the one-letter status of `git diff --name-status`. */
export interface WithdrawalChange {
  status: string;
  path: string;
}

const DESIGNS = "docs/designs/";
const SPEC_FILE = /^(specs\/\d{3}-[^/]+\/)spec\.md$/;

/** The spec directories whose file bullet recording `(issue #<n>)` the diff removes from a design's `## Children`. */
export function withdrawnSpecDirs(issue: number, changes: WithdrawalChange[], before: (p: string) => string | null, after: (p: string) => string | null): string[] {
  const dirs = new Set<string>();
  for (const c of changes) {
    if (c.status !== "M") continue;
    if (!(TOP_DESIGNS.includes(c.path) || (c.path.startsWith(DESIGNS) && c.path.endsWith(".md")))) continue;
    const was = parseChildEntries(before(c.path) ?? "") ?? [];
    const now = new Set((parseChildEntries(after(c.path) ?? "") ?? []).filter((e) => e.kind === "file").map((e) => e.path));
    for (const e of was) {
      const m = e.kind === "file" && e.issue === issue && !now.has(e.path) ? SPEC_FILE.exec(e.path!) : null;
      if (m) dirs.add(m[1]!);
    }
  }
  return [...dirs];
}

/**
 * Spec 541 AC-4: the scope of a withdrawal pull request. A changed path is in scope only when it is a modified `.md` file under
 * docs/designs/; a top design modified only inside its `## Children`; or a file deleted from the directory of a spec whose file
 * bullet (recording the issue) the same diff removes. `changes` is the whole own patch; `judge` (default: all) are the paths
 * reported on. Which bullets go is the review's to judge, and the check's after the merge.
 */
export function withdrawalScopeGate(
  issue: number, changes: WithdrawalChange[], before: (p: string) => string | null, after: (p: string) => string | null, judge?: string[],
): ScopeResult {
  const dirs = withdrawnSpecDirs(issue, changes, before, after);
  const violations: string[] = [];
  const only = judge ? new Set(judge) : null;
  for (const c of changes) {
    if (only && !only.has(c.path)) continue;
    const { path, status } = c;
    if (TOP_DESIGNS.includes(path)) {
      if (status !== "M") violations.push(`${path}: a withdrawal only modifies a top design's Children section`);
      else if (stripChildren(before(path) ?? "") !== stripChildren(after(path) ?? "")) violations.push(`${path}: changes outside its Children section`);
    } else if (path.startsWith(DESIGNS) && path.endsWith(".md")) {
      if (status !== "M") violations.push(`${path}: a withdrawal adds or removes no design file`);
    } else if (dirs.some((d) => path.startsWith(d))) {
      if (status !== "D") violations.push(`${path}: a withdrawn spec's files are deleted, not changed`);
    } else {
      violations.push(`${path}: outside the withdrawal scope`);
    }
  }
  return violations.length ? { ok: false, violations } : { ok: true };
}
