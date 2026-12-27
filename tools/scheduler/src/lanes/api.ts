import type { Octokit } from "octokit";

/** Spec 550 AC-6 to AC-10: the requests the private lane makes to the private repository, and no others. */
export interface RepoInfo { private: boolean; has_issues: boolean }
export interface WorkflowInfo { id: number; path: string; state: string }
export interface RunInfo { id: number; path: string; event: string; status: string; conclusion: string | null; head_sha: string; completed_at: string | null; created_at?: string | null }
export interface JobInfo { started_at: string | null; completed_at: string | null; conclusion: string | null; runner_name: string | null; steps: number; run_attempt: number }

export interface LaneApi {
  /** `GET /repos/<private>`; throws with the HTTP `status`. */
  repo(): Promise<RepoInfo>;
  /** The private `main`'s commit, null when there is none (an empty repository). */
  mainRef(): Promise<string | null>;
  workflows(): Promise<WorkflowInfo[]>;
  disableWorkflow(id: number): Promise<void>;
  enableWorkflow(id: number): Promise<void>;
  /** Runs of event `push` on branch `main` whose head is `sha`. */
  pushRuns(sha: string): Promise<RunInfo[]>;
  /** Spec 558 AC-15: runs of event `pull_request` (the evidence that Actions run again while a fix holds the lane). */
  pullRequestRuns(): Promise<RunInfo[]>;
  cancelRun(id: number): Promise<void>;
  completedRuns(): Promise<RunInfo[]>;
  jobs(runId: number): Promise<JobInfo[]>;
  rerunFailed(runId: number): Promise<void>;
}

/** The path of a run's workflow without the `@ref` suffix some responses carry. */
const bare = (p: unknown): string => String(p ?? "").split("@")[0]!;

export function laneApi(octokit: Octokit, repo: string): LaneApi {
  const [owner, name] = repo.split("/") as [string, string];
  const base = { owner, repo: name };
  const toRun = (r: Record<string, unknown>): RunInfo => ({
    id: r.id as number, path: bare(r.path), event: String(r.event), status: String(r.status), conclusion: (r.conclusion as string | null) ?? null,
    head_sha: String(r.head_sha), completed_at: (r.updated_at as string | undefined) ?? null, created_at: (r.created_at as string | undefined) ?? null,
  });
  return {
    async repo() {
      const { data } = await octokit.request("GET /repos/{owner}/{repo}", base);
      return { private: data.private === true, has_issues: data.has_issues !== false };
    },
    async mainRef() {
      try {
        const { data } = await octokit.request("GET /repos/{owner}/{repo}/git/ref/{ref}", { ...base, ref: "heads/main" });
        return data.object.sha;
      } catch (e) {
        const s = (e as { status?: number }).status;
        // An empty repository answers 404, or 409 "Git Repository is empty".
        if (s === 404 || s === 409) return null;
        throw e;
      }
    },
    async workflows() {
      const rows = await octokit.paginate("GET /repos/{owner}/{repo}/actions/workflows", { ...base, per_page: 100 });
      return rows.map((w) => ({ id: w.id, path: w.path, state: w.state }));
    },
    async disableWorkflow(id) {
      await octokit.request("PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/disable", { ...base, workflow_id: id });
    },
    async enableWorkflow(id) {
      await octokit.request("PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/enable", { ...base, workflow_id: id });
    },
    async pushRuns(sha) {
      const rows = await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs", { ...base, event: "push", branch: "main", head_sha: sha, per_page: 100 });
      return (rows as unknown as Record<string, unknown>[]).map(toRun);
    },
    async pullRequestRuns() {
      const rows = await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs", { ...base, event: "pull_request", per_page: 100 }, (res, done) => {
        if (res.data.length >= 300) done();
        return res.data;
      });
      return (rows as unknown as Record<string, unknown>[]).map(toRun);
    },
    async cancelRun(id) {
      await octokit.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel", { ...base, run_id: id });
    },
    async completedRuns() {
      const rows = await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs", { ...base, status: "completed", per_page: 100 }, (res, done) => {
        if (res.data.length >= 300) done();
        return res.data;
      });
      return (rows as unknown as Record<string, unknown>[]).map(toRun);
    },
    async jobs(runId) {
      const rows = await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", { ...base, run_id: runId, filter: "latest", per_page: 100 });
      return (rows as unknown as Record<string, unknown>[]).map((j) => ({
        started_at: (j.started_at as string | null) ?? null, completed_at: (j.completed_at as string | null) ?? null, conclusion: (j.conclusion as string | null) ?? null,
        runner_name: (j.runner_name as string | null) ?? null, steps: Array.isArray(j.steps) ? j.steps.length : 0, run_attempt: Number(j.run_attempt ?? 1),
      }));
    },
    async rerunFailed(runId) {
      await octokit.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs", { ...base, run_id: runId });
    },
  };
}
