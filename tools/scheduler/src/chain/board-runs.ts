import type { BoardRun } from "../types.ts";

/** Spec 406 AC-1: the check name `hil.yml` gives a dispatch with these inputs (step "Name the check"). */
export function boardCheckName(run: BoardRun): string {
  let name = `hil-${run.mode}`;
  if (run.scene !== "spike") name += `-${run.scene}`;
  if (run.budget_us) name += `-b${run.budget_us}`;
  return name;
}

/** Spec 406 AC-1: why a `board_runs` array is invalid, or null. The schema has checked the shape already. */
export function boardRunsReason(runs: BoardRun[]): string | null {
  const seen = new Set<string>();
  for (const run of runs) {
    if (run.mode === "interp" && run.scene === "spike" && !run.budget_us) return "result: invalid board_runs: interp with spike and no budget is the pull request's own hil";
    const name = boardCheckName(run);
    if (seen.has(name)) return `result: invalid board_runs: ${name} appears twice`;
    seen.add(name);
  }
  return null;
}
