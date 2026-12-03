import type { HilCheckRun } from "../../src/github/types.ts";
import type { Route } from "./mock-github.ts";

/** The fixture workflow whose presence on a head is what AC-3 looks for. */
export const HIL_WORKFLOW = ".github/workflows/hil.yml";

const body = (r: HilCheckRun) => ({ id: r.id, name: "hil", status: r.status, conclusion: r.conclusion, completed_at: r.completed_at, html_url: r.html_url, output: { text: r.output_text } });

/** The HIL check runs of a commit (read by name) and the workflow re-run; `runs` is read at each call. Put these before the generic check-runs route. */
export function hilRoutes(runs: (sha: string) => HilCheckRun[]): Route[] {
  return [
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
