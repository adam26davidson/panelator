import type { Octokit } from "octokit";

export interface LaneRepo { private: boolean; has_issues: boolean }
export interface LaneWorkflow { id: number; path: string; state: string }
export interface LaneRun { id: number; path: string; event: string; head_sha: string; status: string; conclusion: string | null; run_attempt: number; updated_at: string }
export interface LaneJob { started_at: string | null; completed_at: string | null; conclusion: string | null; runner_name: string | null; steps: unknown[] }

/** Spec 550 AC-6 to AC-10: every request the lane makes to the private repository, with the scheduler's own client. A failure carries `status`. */
export interface LaneApi {
  repo(): Promise<LaneRepo>;
  /** The private `main`'s commit, or null when the branch does not exist. */
  mainSha(): Promise<string | null>;
  workflows(): Promise<LaneWorkflow[]>;
  disableWorkflow(id: number): Promise<void>;
  enableWorkflow(id: number): Promise<void>;
  runs(q: { event?: string; branch?: string; headSha?: string; status?: string; createdSince?: string }): Promise<LaneRun[]>;
  cancelRun(id: number): Promise<void>;
  jobs(runId: number, attempt?: number): Promise<LaneJob[]>;
  rerunFailed(runId: number): Promise<void>;
}

const noRetry = { request: { retries: 0 } };

export function octokitLaneApi(octokit: Octokit, repoName: string): LaneApi {
  const [owner, repo] = repoName.split("/") as [string, string];
  const base = { owner, repo };
  return {
    async repo() {
      const { data } = await octokit.request("GET /repos/{owner}/{repo}", base);
      return { private: data.private === true, has_issues: data.has_issues !== false };
    },
    async mainSha() {
      try {
        const { data } = await octokit.request("GET /repos/{owner}/{repo}/git/ref/{ref}", { ...base, ref: "heads/main" });
        return data.object.sha;
      } catch (e) {
        const s = (e as { status?: number }).status;
        // 404 is no such branch, 409 an empty repository; a missing repository was found by repo() before.
        if (s === 404 || s === 409) return null;
        throw e;
      }
    },
    async workflows() {
      const data = await octokit.paginate("GET /repos/{owner}/{repo}/actions/workflows", { ...base, per_page: 100 });
      return (data as LaneWorkflow[]).map((w) => ({ id: w.id, path: w.path, state: w.state }));
    },
    async disableWorkflow(id) {
      await octokit.request("PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/disable", { ...base, workflow_id: id, ...noRetry });
    },
    async enableWorkflow(id) {
      await octokit.request("PUT /repos/{owner}/{repo}/actions/workflows/{workflow_id}/enable", { ...base, workflow_id: id, ...noRetry });
    },
    async runs(q) {
      const params: Record<string, unknown> = { ...base, per_page: 100 };
      if (q.event) params.event = q.event;
      if (q.branch) params.branch = q.branch;
      if (q.headSha) params.head_sha = q.headSha;
      if (q.status) params.status = q.status;
      if (q.createdSince) params.created = `>=${q.createdSince}`;
      const data = await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs", params as never);
      return (data as LaneRun[]).map((r) => ({ id: r.id, path: String(r.path ?? ""), event: r.event, head_sha: r.head_sha, status: r.status, conclusion: r.conclusion ?? null, run_attempt: r.run_attempt ?? 1, updated_at: r.updated_at }));
    },
    async cancelRun(id) {
      await octokit.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel", { ...base, run_id: id, ...noRetry });
    },
    async jobs(runId, attempt) {
      const data = attempt
        ? await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/jobs", { ...base, run_id: runId, attempt_number: attempt, per_page: 100 })
        : await octokit.paginate("GET /repos/{owner}/{repo}/actions/runs/{run_id}/jobs", { ...base, run_id: runId, per_page: 100 });
      return (data as LaneJob[]).map((j) => ({ started_at: j.started_at ?? null, completed_at: j.completed_at ?? null, conclusion: j.conclusion ?? null, runner_name: j.runner_name ?? null, steps: j.steps ?? [] }));
    },
    async rerunFailed(runId) {
      await octokit.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs", { ...base, run_id: runId, ...noRetry });
    },
  };
}
