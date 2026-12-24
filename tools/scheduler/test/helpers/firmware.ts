import type { HilCheckRun, WorkflowRun } from "../../src/github/types.ts";
import { pageLink, type Route } from "./mock-github.ts";

/** The fixture workflow whose presence on a head is what AC-3 looks for. */
export const HIL_WORKFLOW = ".github/workflows/hil.yml";

const body = (r: HilCheckRun) => ({ id: r.id, name: "hil", status: r.status, conclusion: r.conclusion, completed_at: r.completed_at, html_url: r.html_url, details_url: r.details_url ?? null, started_at: r.started_at ?? null, output: { text: r.output_text } });

/** The HIL check runs of a commit (read by name) and the workflow re-run; `runs` is read at each call. Put these before the generic check-runs route. */
export function hilRoutes(runs: (sha: string) => HilCheckRun[], workflowRuns: () => WorkflowRun[] = () => []): Route[] {
  return [
    {
      method: "GET", path: /^\/repos\/o\/r\/actions\/workflows\/hil\.yml\/runs$/,
      reply: (_m, _b, url) => {
        const all = workflowRuns();
        const page = Number(url.searchParams.get("page") ?? "1");
        return { body: { total_count: all.length, workflow_runs: all.slice((page - 1) * 100, page * 100) }, headers: pageLink(url, page, Math.ceil(all.length / 100)) };
      },
    },
    {
      method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
      reply: (m, _b, url) => {
        if (url.searchParams.get("check_name") !== "hil") return { body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "success" }] } };
        const found = runs(m[1]!);
        return { body: { total_count: found.length, check_runs: found.map(body) } };
      },
    },
    { method: "POST", path: /^\/repos\/o\/r\/actions\/runs\/\d+\/rerun$/, reply: () => ({ status: 201, body: {} }) },
  ];
}

/** A run of the HIL workflow as the run listing shows it; times are ISO strings. */
export function workflowRun(id: number, head_sha: string, extra: Partial<WorkflowRun> = {}): WorkflowRun {
  return { id, head_sha, head_branch: "main", event: "schedule", status: "completed", run_attempt: 1, run_started_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:30:00Z", ...extra };
}
