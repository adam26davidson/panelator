import type { FirmwareConfig } from "../config.ts";
import type { GitHubClient } from "../github/client.ts";
import type { HilCheckRun, WorkflowRun } from "../github/types.ts";
import { workflowRunId } from "../standing/events.ts";
import { failedTestNames, parseHil } from "./hil.ts";

/** Spec 424 AC-1: main's latest completed applicable HIL result. */
export interface MainHil { run_id: number; sha: string; passed: boolean; tests: string[] }

/**
 * The latest completed run of the HIL workflow on `main` (push or dispatch) joined by identity to the check run it
 * produced, or null when it is unknown: no such run, a candidate whose summary does not parse, or no identity.
 * A soak result and a dispatch that posted no check of the HIL name are not applicable and are skipped; an invalid
 * candidate never falls back to an older result.
 */
export async function readMainHil(gh: Pick<GitHubClient, "workflowRuns" | "checkRunsNamed">, cfg: Pick<FirmwareConfig, "hil_workflow" | "hil_check">): Promise<MainHil | null> {
  const runs = (await gh.workflowRuns(cfg.hil_workflow))
    .filter((r) => r.head_branch === "main" && (r.event === "push" || r.event === "workflow_dispatch") && (r.status !== "completed" || ["success", "failure"].includes(r.conclusion ?? "")))
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) || b.id - a.id || b.run_attempt - a.run_attempt);
  const checks = new Map<string, HilCheckRun[]>();
  for (const run of runs) {
    if (run.status !== "completed" && run.run_attempt === 1) continue;
    if (!checks.has(run.head_sha)) checks.set(run.head_sha, await gh.checkRunsNamed(run.head_sha, cfg.hil_check));
    const mine = checks.get(run.head_sha)!.filter((c) => c.status === "completed" && ownedBy(c, run)).sort((a, b) => b.id - a.id);
    const check = mine[0];
    if (run.status !== "completed") {
      // A run being re-run shows at its newest attempt, queued or in progress. Its earlier attempt's completed check is
      // still on its SHA and owned by the run id: a soak or a dispatch with no check of the HIL name is skipped as a
      // completed one is; an applicable run being re-run makes main unknown rather than an older run's result.
      if (!check) {
        if (run.event === "workflow_dispatch") continue;
        return null;
      }
      const earlier = parseHil(check.output_text);
      if (earlier.ok && earlier.result.kind === "soak") continue;
      return null;
    }
    if (!check) {
      if (run.event === "workflow_dispatch") continue;
      return null;
    }
    const parsed = parseHil(check.output_text);
    if (!parsed.ok) return null;
    if (parsed.result.kind === "soak") continue;
    return { run_id: run.id, sha: run.head_sha, passed: check.conclusion === "success" && parsed.result.outcome === "pass", tests: failedTestNames(parsed) };
  }
  return null;
}

/** The check run was produced by this workflow run: its `details_url`, or for an older check the parsed result's run id. */
function ownedBy(c: HilCheckRun, run: WorkflowRun): boolean {
  const id = workflowRunId(c.details_url ?? null);
  if (id !== null) return id === run.id;
  const parsed = parseHil(c.output_text);
  return parsed.ok && parsed.result.run_id === run.id;
}
