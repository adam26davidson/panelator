import type { Octokit } from "octokit";
import type { IssueData, LabelEvent } from "../types.ts";
import type { CheckRun, CheckSummary, HilCheckRun, WorkflowRun, Release, IssueComment, CommentAsItStands, IssueState, PullRequestInfo, ClosedPullRequest, CommitPullRequest, MarkReadyResult } from "./types.ts";
import { cleanJobLog } from "./job-log.ts";

type Rec = Record<string, unknown>;
const toComment = (c: Rec): IssueComment => ({ id: Number(c.id), author: String(rec(c.user).login ?? ""), at: String(c.created_at), body: String(c.body ?? "") });
const rec = (x: unknown): Rec => (typeof x === "object" && x !== null ? (x as Rec) : {});
/** Spec 297: the entries of a list of open pull requests whose author's login is, whole and exactly, one of `authors`. */
const countedPrs = (prs: Rec[], authors: string[]): Rec[] => prs.filter((pr) => {
  const login = rec(pr.user).login;
  return typeof login === "string" && login !== "" && authors.includes(login);
});
/** Spec 297 AC-1: the entry's head repository is present and is the base repository (by id). */
const inRepo = (pr: Rec): boolean => {
  const head = rec(rec(pr.head).repo).id;
  const base = rec(rec(pr.base).repo).id;
  return head !== undefined && head !== null && head === base;
};

/** Spec 549 AC-4: a draft security advisory as the ledger's backfill reads it. */
export interface DraftSecurityAdvisory {ghsa_id:string;summary:string;severity:string|null;description:string|null;created_at:string|null}

export class GitHubClient {
  readonly octokit: Octokit;
  readonly owner: string;
  readonly repo: string;

  /** Waits before each re-list when the issue count disagrees with the server total (spec 014 AC-7). */
  readonly settleDelaysMs: number[];
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(octokit: Octokit, repo: string, opts: { settleDelaysMs?: number[]; sleep?: (ms: number) => Promise<void> } = {}) {
    this.octokit = octokit;
    [this.owner, this.repo] = repo.split("/") as [string, string];
    this.settleDelaysMs = opts.settleDelaysMs ?? [1000, 3000, 9000];
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private get base() {
    return { owner: this.owner, repo: this.repo };
  }

  /**
   * Full pagination, PRs dropped, count asserted against the GraphQL total (process-spec 6.4).
   * The open issues without their label events (spec 343 AC-1): a timeline per open issue made every listing take
   * minutes. The shortlist reads `labelEvents(n)` itself, only for the issues whose events decide something.
   */
  async listOpenIssues(): Promise<IssueData[]> {
    return this.listIssues({ state: "open", labelEvents: false });
  }

  /** The repository's issues in the given state(s), listed as listOpenIssues does (spec 031 AC-3). `labelEvents: false` skips the timeline call per issue, for callers that do not read it. */
  async listIssues(opts: { state: "all" | "open" | "closed"; labelEvents?: boolean }): Promise<IssueData[]> {
    const gqlStates = opts.state === "all" ? "OPEN,CLOSED" : opts.state.toUpperCase();
    // Right after a write the REST listing and the GraphQL total can briefly disagree (eventual
    // consistency, #26): re-list a bounded number of times, then fail loudly as before.
    let issues: Rec[] = [];
    for (let attempt = 0; ; attempt++) {
      const raw = (await this.octokit.paginate("GET /repos/{owner}/{repo}/issues", { ...this.base, state: opts.state, per_page: 100 })) as Rec[];
      issues = raw.filter((i) => !i.pull_request);
      const g = (await this.octokit.graphql(
        `query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){issues(states:[${gqlStates}]){totalCount}}}`,
        this.base,
      )) as { repository: { issues: { totalCount: number } } };
      const total = g.repository.issues.totalCount;
      if (issues.length === total) break;
      if (attempt >= this.settleDelaysMs.length) throw new Error(`issue list incomplete: got ${issues.length}, server reports ${total}`);
      await this.sleep(this.settleDelaysMs[attempt]!);
    }
    const out: IssueData[] = [];
    for (const i of issues) {
      out.push({
        number: Number(i.number),
        title: String(i.title ?? ""),
        author: String(rec(i.user).login ?? ""),
        body: String(i.body ?? ""),
        labels: ((i.labels as unknown[]) ?? []).map((l) => (typeof l === "string" ? l : String(rec(l).name))),
        labelEvents: opts.labelEvents === false ? [] : await this.labelEvents(Number(i.number)),
        createdAt: String(i.created_at),
        state: String(i.state) === "closed" ? "closed" : "open",
        assignees: ((i.assignees as unknown[] | null | undefined) ?? []).map((a) => String(rec(a).login)),
      });
    }
    return out;
  }

  async labelEvents(issue: number): Promise<LabelEvent[]> {
    const events = (await this.octokit.paginate("GET /repos/{owner}/{repo}/issues/{issue_number}/timeline", { ...this.base, issue_number: issue, per_page: 100 })) as Rec[];
    return events
      .filter((e) => e.event === "labeled" || e.event === "unlabeled")
      .map((e) => ({ label: String(rec(e.label).name), actor: String(rec(e.actor).login ?? ""), action: e.event as LabelEvent["action"], at: String(e.created_at) }));
  }

  async addLabels(issue: number, labels: string[]): Promise<void> {
    if (!labels.length) return;
    await this.octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { ...this.base, issue_number: issue, labels });
  }

  async removeLabel(issue: number, label: string): Promise<void> {
    try {
      await this.octokit.request("DELETE /repos/{owner}/{repo}/issues/{issue_number}/labels/{name}", { ...this.base, issue_number: issue, name: label });
    } catch (e) {
      if ((e as { status?: number }).status !== 404) throw e;
    }
  }

  async comment(issue: number, body: string): Promise<{ id: number; created_at: string }> {
    const { data } = await this.octokit.request("POST /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...this.base, issue_number: issue, body });
    return { id: Number(data.id), created_at: String(data.created_at) };
  }

  async listComments(issue: number): Promise<IssueComment[]> {
    const raw = (await this.octokit.paginate("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", { ...this.base, issue_number: issue, per_page: 100 })) as Rec[];
    return raw.map(toComment);
  }

  async issueComment(id: number): Promise<IssueComment | null> {
    try {
      const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/issues/comments/{comment_id}", { ...this.base, comment_id: id });
      return toComment(data as Rec);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
  }

  /** Spec 254: the comment's current text and who edited it (REST for the node, one GraphQL query for the history); null when it no longer exists. */
  async commentAsItStands(id: number): Promise<CommentAsItStands | null> {
    let node: string;
    try {
      const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/issues/comments/{comment_id}", { ...this.base, comment_id: id });
      node = String(rec(data).node_id);
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
    const g = (await this.octokit.graphql(
      "query($id:ID!){node(id:$id){... on IssueComment{author{login} body lastEditedAt userContentEdits(first:100){totalCount nodes{editor{login} deletedBy{login}}}}}}",
      { id: node },
    )) as { node: Rec | null };
    if (!g.node) return null;
    const n = g.node;
    const edits = rec(n.userContentEdits);
    const nodes = ((edits.nodes as unknown[]) ?? []).map(rec);
    return {
      id,
      author: String(rec(n.author).login ?? ""),
      body: String(n.body ?? ""),
      lastEditedAt: typeof n.lastEditedAt === "string" ? n.lastEditedAt : null,
      editors: nodes.map((e) => (e.editor === null || e.editor === undefined ? null : String(rec(e.editor).login))),
      deletedBy: nodes.flatMap((e) => (e.deletedBy === null || e.deletedBy === undefined ? [] : [String(rec(e.deletedBy).login)])),
      editCount: Number(edits.totalCount ?? nodes.length),
    };
  }

  async closePullRequest(n: number): Promise<void> {
    await this.octokit.request("PATCH /repos/{owner}/{repo}/pulls/{pull_number}", { ...this.base, pull_number: n, state: "closed" });
  }

  /** The numbers of the open pull requests whose head is `branch` in this repository (final review T2). */
  async openPullRequestsFrom(branch: string): Promise<number[]> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/pulls", { ...this.base, head: `${this.owner}:${branch}`, state: "open", per_page: 100 });
    return (data as { number: number }[]).map((p) => p.number);
  }

  /** Spec 065, spec 297 AC-1: every open pull request opened by one of `authors` with the files it adds; any read error propagates. */
  async openPullRequestsAddedFiles(authors: string[]): Promise<{ number: number; added: string[] }[]> {
    const prs = countedPrs((await this.octokit.paginate("GET /repos/{owner}/{repo}/pulls", { ...this.base, state: "open", per_page: 100 })) as Rec[], authors);
    const out: { number: number; added: string[] }[] = [];
    for (const pr of prs) {
      const files = (await this.octokit.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", { ...this.base, pull_number: Number(pr.number), per_page: 100 })) as Rec[];
      out.push({ number: Number(pr.number), added: files.filter((f) => f.status === "added").map((f) => String(f.filename)) });
    }
    return out;
  }

  /** A branch that is already gone (404) or not a ref (422) is not an error. */
  async deleteBranch(branch: string): Promise<void> {
    // `{+branch}` keeps `#` as it is, which would cut the URL short and delete another branch (spec 171: the name may be any).
    const ref = branch.replace(/%/g, "%25").replace(/#/g, "%23");
    try {
      await this.octokit.request("DELETE /repos/{owner}/{repo}/git/refs/heads/{+branch}", { ...this.base, branch: ref });
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status !== 404 && status !== 422) throw e;
    }
  }

  async setIssueBody(issue: number, body: string): Promise<void> {
    await this.octokit.request("PATCH /repos/{owner}/{repo}/issues/{issue_number}", { ...this.base, issue_number: issue, body });
  }

  /** Spec 192 AC-7: one workflow run's status and conclusion (a read under the App's actions permission). */
  async workflowRun(runId: number): Promise<{ status: string; conclusion: string | null }> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/actions/runs/{run_id}", { ...this.base, run_id: runId });
    return { status: String(data.status), conclusion: data.conclusion ?? null };
  }

  /** Spec 101 AC-2: re-run the failed jobs of one workflow run (actions: write). False on 404, 409 or 422; any other error is thrown. */
  async rerunFailedJobs(runId: number): Promise<boolean> {
    try {
      await this.octokit.request("POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs", { ...this.base, run_id: runId, request: { retries: 0 } });
      return true;
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 404 || status === 409 || status === 422) return false;
      throw e;
    }
  }

  /** One issue's state, author and merged linked pull requests; null for a missing issue or a pull request (spec 028 AC-6, AC-5). */
  async issue(n: number): Promise<IssueState | null> {
    let data: Rec;
    try {
      data = (await this.octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { ...this.base, issue_number: n })).data as Rec;
    } catch (e) {
      if ((e as { status?: number }).status === 404) return null;
      throw e;
    }
    if (data.pull_request) return null;
    const timeline = (await this.octokit.paginate("GET /repos/{owner}/{repo}/issues/{issue_number}/timeline", { ...this.base, issue_number: n, per_page: 100 })) as Rec[];
    const pullRequests = timeline
      .filter((e) => e.event === "cross-referenced" || e.event === "connected")
      .map((e) => rec(rec(rec(e.source).issue)))
      .filter((i) => i.pull_request && rec(i.pull_request).merged_at)
      .map((i) => Number(i.number));
    return {
      number: Number(data.number), author: String(rec(data.user).login ?? ""), state: String(data.state) === "closed" ? "closed" : "open",
      labels: ((data.labels as unknown[]) ?? []).map((l) => (typeof l === "string" ? l : String(rec(l).name))),
      closedAt: data.closed_at ? String(data.closed_at) : null, pullRequests: [...new Set(pullRequests)],
      stateReason: data.state_reason ? String(data.state_reason) : null,
    };
  }

  /** Spec 341 AC-6: whether the issue is open, in one read; unlike `issue`, no timeline. An unreadable issue throws. */
  async isIssueOpen(n: number): Promise<boolean> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { ...this.base, issue_number: n });
    return (data as Rec).state !== "closed";
  }

  async issueLabels(issue: number): Promise<string[]> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { ...this.base, issue_number: issue });
    return (data.labels as unknown[]).map((l) => (typeof l === "string" ? l : String(rec(l).name)));
  }

  async issueActivityAt(issue: number): Promise<string> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/issues/{issue_number}", { ...this.base, issue_number: issue });
    return String(data.updated_at);
  }

  async pullRequest(n: number): Promise<PullRequestInfo> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { ...this.base, pull_number: n });
    return { number: data.number, head_sha: data.head.sha, base_ref: data.base.ref, head_ref: data.head.ref, url: data.html_url, body: String(data.body ?? ""), mergeable: data.mergeable ?? null, mergeable_state: String(data.mergeable_state ?? ""), merged: Boolean(data.merged), state: data.state as "open" | "closed", author: String(data.user?.login ?? ""), merged_by: data.merged_by?.login ? String(data.merged_by.login) : null, draft: Boolean(data.draft), node_id: String(data.node_id ?? ""), merge_commit_sha: data.merge_commit_sha ? String(data.merge_commit_sha) : null, merged_at: data.merged_at ? String(data.merged_at) : null };
  }

  /** Spec 479 AC-3: one pull request's title, without paging its files. */
  async pullRequestTitle(n: number): Promise<string> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { ...this.base, pull_number: n });
    return String(data.title ?? "");
  }

  /** Spec 393 AC-4: a pull request's number, title and every changed path. */
  async pullRequestSummary(n: number): Promise<{ number: number; title: string; files: string[] }> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", { ...this.base, pull_number: n });
    const files = (await this.octokit.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", { ...this.base, pull_number: n, per_page: 100 })) as Rec[];
    return { number: data.number, title: String(data.title ?? ""), files: files.map((f) => String(f.filename)) };
  }

  /** Spec 253 AC-5: one page of the PRs closed into `base`, most recently updated first. */
  async closedPullRequests(base: string): Promise<ClosedPullRequest[]> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/pulls", { ...this.base, state: "closed", base, sort: "updated", direction: "desc", per_page: 100 });
    return data.map((p) => ({ number: p.number, head_ref: p.head.ref, body: String(p.body ?? ""), merged_at: p.merged_at ? String(p.merged_at) : null }));
  }

  /** Spec 345 AC-6: every pull request associated with a commit, all pages. */
  async commitPullRequests(sha: string): Promise<CommitPullRequest[]> {
    const raw = (await this.octokit.paginate("GET /repos/{owner}/{repo}/commits/{commit_sha}/pulls", { ...this.base, commit_sha: sha, per_page: 100 })) as Rec[];
    return raw.map((p) => ({
      number: Number(p.number), merged: Boolean(p.merged_at), head_ref: String(rec(p.head).ref ?? ""), body: String(p.body ?? ""),
      labels: ((p.labels as unknown[] | undefined) ?? []).map((l) => (typeof l === "string" ? l : String(rec(l).name))),
    }));
  }

  /** `required` empty means every check run on the sha must succeed; a required name not yet reported is pending. */
  async checks(sha: string, required: string[], exclude?: string): Promise<CheckSummary> {
    let total = 0;
    const raw = await this.octokit.paginate("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", { ...this.base, ref: sha, per_page: 100 }, (response) => {
      total = response.data.total_count;
      return response.data;
    });
    const runs: CheckRun[] = raw.map((r) => ({ name: r.name, id: Number(r.id), status: r.status, conclusion: r.conclusion ?? null, details_url: r.details_url ? String(r.details_url) : null, completed_at: r.completed_at ?? null }));
    if (runs.length !== total) throw new Error(`check runs incomplete: got ${runs.length}, server reports ${total}`);
    const considered = required.length ? runs.filter((r) => required.includes(r.name)) : runs.filter((r) => r.name !== exclude);
    const missing = required.filter((n) => !runs.some((r) => r.name === n));
    const failed = considered.filter((r) => r.status === "completed" && r.conclusion !== "success" && r.conclusion !== "skipped" && r.conclusion !== "neutral").map((r) => ({ name: r.name, id: r.id }));
    if (failed.length) return { status: "failed", runs, failed };
    if (missing.length || considered.some((r) => r.status !== "completed") || considered.length === 0) return { status: "pending", runs, failed };
    return { status: "green", runs, failed };
  }

  /** Spec 070 AC-9: every check run of one name on a commit (not only the latest), with its output. */
  async checkRunsNamed(sha: string, name: string): Promise<HilCheckRun[]> {
    let total = 0;
    const raw = await this.octokit.paginate("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", { ...this.base, ref: sha, check_name: name, filter: "all" as const, per_page: 100 }, (response) => {
      total = response.data.total_count;
      return response.data;
    });
    if (raw.length !== total) throw new Error(`check runs incomplete: got ${raw.length}, server reports ${total}`);
    return raw.filter((r) => r.name === name).map((r) => ({
      id: Number(r.id), status: r.status, conclusion: r.conclusion ?? null, completed_at: r.completed_at ?? null,
      html_url: r.html_url ?? null, output_text: r.output?.text ?? null,
      started_at: r.started_at ?? null, details_url: r.details_url ?? null,
    }));
  }

  /** Spec 290 AC-1: every run of the workflow file, all pages, with no search filter; the caller selects locally. A 404 (no such workflow yet) is an empty history. */
  async workflowRuns(workflow: string): Promise<WorkflowRun[]> {
    let raw: Rec[];
    try {
      raw = (await this.octokit.paginate("GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs", { ...this.base, workflow_id: workflow, per_page: 100 })) as unknown as Rec[];
    } catch (e) {
      if ((e as { status?: number }).status === 404) return [];
      throw e;
    }
    const seen = new Map<number, WorkflowRun>();
    for (const r of raw) {
      const id = Number(r.id);
      if (seen.has(id)) continue;
      seen.set(id, {
        id, head_sha: String(r.head_sha), head_branch: r.head_branch == null ? null : String(r.head_branch), event: String(r.event), status: String(r.status),
        run_attempt: Number(r.run_attempt ?? 1), run_started_at: String(r.run_started_at ?? r.created_at ?? ""), updated_at: String(r.updated_at ?? ""), conclusion: r.conclusion == null ? null : String(r.conclusion),
      });
    }
    return [...seen.values()];
  }

  async listReleases(): Promise<Release[]> {
    const raw = (await this.octokit.paginate("GET /repos/{owner}/{repo}/releases", { ...this.base, per_page: 100 })) as Rec[];
    return raw.map((r) => ({ tag_name: String(r.tag_name), prerelease: Boolean(r.prerelease), draft: Boolean(r.draft), published_at: r.published_at ? String(r.published_at) : null }));
  }

  /** The commit a tag points at, an annotated tag peeled. */
  async tagCommit(tag: string): Promise<string> {
    let object = rec((await this.octokit.request("GET /repos/{owner}/{repo}/git/ref/{+ref}", { ...this.base, ref: `tags/${tag}` })).data).object as Rec;
    while (object.type === "tag") {
      object = rec((await this.octokit.request("GET /repos/{owner}/{repo}/git/tags/{tag_sha}", { ...this.base, tag_sha: String(object.sha) })).data).object as Rec;
    }
    return String(object.sha);
  }

  async setReleasePrerelease(tag: string, prerelease: boolean): Promise<void> {
    const { data } = await this.octokit.request("GET /repos/{owner}/{repo}/releases/tags/{tag}", { ...this.base, tag });
    await this.octokit.request("PATCH /repos/{owner}/{repo}/releases/{release_id}", { ...this.base, release_id: data.id, prerelease, request: { retries: 0 } });
  }

  /** Spec 070 AC-5, spec 297 AC-1: every open pull request opened by one of `authors` with its head branch, all its files and whether its head is a branch of this repository. */
  async openPullRequestsFiles(authors: string[]): Promise<{ number: number; head_ref: string; files: string[]; in_repo: boolean }[]> {
    const prs = countedPrs((await this.octokit.paginate("GET /repos/{owner}/{repo}/pulls", { ...this.base, state: "open", per_page: 100 })) as Rec[], authors);
    const out: { number: number; head_ref: string; files: string[]; in_repo: boolean }[] = [];
    for (const pr of prs) {
      const files = (await this.octokit.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", { ...this.base, pull_number: Number(pr.number), per_page: 100 })) as Rec[];
      out.push({ number: Number(pr.number), head_ref: String(rec(pr.head).ref ?? ""), files: files.map((f) => String(f.filename)), in_repo: inRepo(pr) });
    }
    return out;
  }

  async jobLogExcerpt(jobId: number, lines = 200): Promise<string> {
    const res = await this.octokit.request("GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs", { ...this.base, job_id: jobId });
    const text = typeof res.data === "string" ? res.data : res.data instanceof ArrayBuffer ? new TextDecoder().decode(res.data) : String(res.data ?? "");
    return cleanJobLog(text, lines);
  }

  /** Spec 229 AC-1: the name of the first step of an Actions job whose conclusion is `failure`, or null when none. A failed read throws; the driver catches it. */
  async failedStep(jobId: number): Promise<string | null> {
    const res = await this.octokit.request("GET /repos/{owner}/{repo}/actions/jobs/{job_id}", { ...this.base, job_id: jobId });
    const steps = (res.data as { steps?: { name: string; conclusion: string | null }[] }).steps ?? [];
    return steps.find((st) => st.conclusion === "failure")?.name ?? null;
  }

  /** Spec 558 AC-1: creates each label the repository lacks. */
  async ensureLabels(names:string[]):Promise<void> {
    for(const name of names){
      try{await this.octokit.request('GET /repos/{owner}/{repo}/labels/{name}',{...this.base,name});}
      catch(e){if((e as {status?:number}).status!==404)throw e; await this.octokit.request('POST /repos/{owner}/{repo}/labels',{...this.base,name});}
    }
  }
  async createIssue(title:string,body:string,labels:string[]):Promise<number> {
    const {data}=await this.octokit.request('POST /repos/{owner}/{repo}/issues',{...this.base,title,body,labels,request:{retries:0}}); return data.number;
  }
  // Spec 082: the filer's listings read no label events, so they skip the per-issue timeline call.
  async listOpenIssuesByLabel(label:string):Promise<IssueData[]> {return (await this.listIssues({state:"open",labelEvents:false})).filter(i=>i.labels.includes(label));}
  async listOpenIssuesByAuthor(login:string):Promise<IssueData[]> {return (await this.listIssues({state:"open",labelEvents:false})).filter(i=>i.author===login);}
  async searchOpenIssuesByMarker(marker:string):Promise<IssueData[]> {return (await this.listIssues({state:"open",labelEvents:false})).filter(i=>i.body.includes(marker));}
  /** An empty comment closes without commenting (a caller that already posted its comment, spec 014). */
  async closeIssue(n:number,comment:string):Promise<void> {
    if(comment)await this.comment(n,comment);
    await this.octokit.request('PATCH /repos/{owner}/{repo}/issues/{issue_number}',{...this.base,issue_number:n,state:'closed'});
  }
  /** Spec 549 AC-4: every draft repository security advisory, with the five fields the ledger and its backfill read. */
  async listDraftSecurityAdvisories():Promise<DraftSecurityAdvisory[]> {
    const rows=await this.octokit.paginate('GET /repos/{owner}/{repo}/security-advisories',{...this.base,state:'draft',per_page:100});
    return rows.map(r=>({ghsa_id:r.ghsa_id,summary:r.summary??'',severity:r.severity??null,description:r.description??null,created_at:r.created_at??null}));
  }
  /** Spec 552 AC-5: closes a draft repository security advisory. Never retried by the client. */
  async closeDraftSecurityAdvisory(id:string):Promise<void> {
    await this.octokit.request('PATCH /repos/{owner}/{repo}/security-advisories/{ghsa_id}',{...this.base,ghsa_id:id,state:'closed',request:{retries:0}});
  }
  /** Spec 555 AC-7: publishes a draft repository security advisory. Never retried by the client. */
  async publishSecurityAdvisory(id:string):Promise<void> {
    await this.octokit.request('PATCH /repos/{owner}/{repo}/security-advisories/{ghsa_id}',{...this.base,ghsa_id:id,state:'published',request:{retries:0}});
  }
  /** Spec 555 AC-2: the paths a pull request added. */
  async pullRequestAddedFiles(n:number):Promise<string[]> {
    const files=(await this.octokit.paginate('GET /repos/{owner}/{repo}/pulls/{pull_number}/files',{...this.base,pull_number:n,per_page:100})) as Rec[];
    return files.filter(f=>f.status==='added').map(f=>String(f.filename));
  }
  /** Spec 555 AC-2: a file's text at a ref, or null when it is not there. */
  async fileAtRef(path:string,ref:string):Promise<string|null> {
    try {
      const {data}=await this.octokit.request('GET /repos/{owner}/{repo}/contents/{path}',{...this.base,path,ref});
      const d=data as Rec;
      return typeof d.content==='string'?Buffer.from(d.content,'base64').toString('utf8'):null;
    } catch(e){if((e as {status?:number}).status===404)return null;throw e;}
  }
  async findDraftSecurityAdvisory(marker:string):Promise<string|null> {
    const rows=await this.listDraftSecurityAdvisories();
    return rows.find(r=>r.description?.includes(marker))?.ghsa_id??null;
  }
  async createDraftSecurityAdvisory(input:{title:string;description:string;severity:'low'|'medium'|'high'|'critical'}):Promise<string> {
    const {data}=await this.octokit.request('POST /repos/{owner}/{repo}/security-advisories',{...this.base,summary:input.title,description:input.description,severity:input.severity,vulnerabilities:[],request:{retries:0}});return data.ghsa_id;
  }

  async rerunWorkflowRun(runId: number): Promise<void> {
    await this.octokit.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun', {...this.base,run_id:runId,request:{retries:0}});
  }

  /** Spec 406 AC-4: GitHub's "create a workflow dispatch event". Never retried by the client: the caller records a dispatch before it is repeated. */
  async dispatchWorkflow(workflow: string, ref: string, inputs: Record<string, string>): Promise<void> {
    await this.octokit.request("POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches", { ...this.base, workflow_id: workflow, ref, inputs, request: { retries: 0 } });
  }

  async cancelWorkflowRun(runId: number): Promise<void> {
    await this.octokit.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel', {...this.base,run_id:runId,request:{retries:0}});
  }

  async mergePullRequest(n: number, sha: string): Promise<{ merged: boolean; message: string }> {
    try {
      const { data } = await this.octokit.request("PUT /repos/{owner}/{repo}/pulls/{pull_number}/merge", { ...this.base, pull_number: n, merge_method: "squash", sha, request: { retries: 0 } });
      return { merged: Boolean(data.merged), message: String(data.message ?? "") };
    } catch (e) {
      const err = e as { status?: number; message?: string; response?: { data?: { message?: string } } };
      if (err.status === 405 || err.status === 409 || err.status === 422) return { merged: false, message: err.response?.data?.message ?? err.message ?? `HTTP ${err.status}` };
      throw e;
    }
  }

  /**
   * Spec 387 AC-2, AC-3: mark a pull request ready for review by its GraphQL node id (never built from a number).
   * Ready only when the mutation's own result says `isDraft === false`; a denial, GraphQL error or other result is a
   * failure with the exact message; a network error or 5xx is thrown.
   */
  async markPullRequestReady(nodeId: string): Promise<MarkReadyResult> {
    if (!nodeId) return { ready: false, failure: "the pull request has no GraphQL node id" };
    try {
      const g = (await this.octokit.graphql(
        "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{number isDraft}}}",
        { id: nodeId, request: { retries: 0 } },
      )) as { markPullRequestReadyForReview?: { pullRequest?: { isDraft?: boolean } | null } | null };
      const pr = g.markPullRequestReadyForReview?.pullRequest;
      if (pr && pr.isDraft === false) return { ready: true };
      return { ready: false, failure: pr ? "the pull request is still a draft after the mutation" : "the mutation returned no pull request" };
    } catch (e) {
      const err = e as { status?: number; message?: string; errors?: { message?: string }[]; name?: string };
      if (Array.isArray(err.errors) && err.errors.length) return { ready: false, failure: err.errors.map((x) => String(x.message ?? "")).join("; ") || String(err.message ?? "GraphQL error") };
      if (err.status === 401 || err.status === 403 || err.status === 404 || err.status === 422) return { ready: false, failure: String(err.message ?? `HTTP ${err.status}`) };
      throw e;
    }
  }
}
