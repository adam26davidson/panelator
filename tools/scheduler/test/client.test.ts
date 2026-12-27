import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { GitHubClient } from "../src/github/client.ts";
import { mockGitHub, pageLink, type Route } from "./helpers/mock-github.ts";

const BOT = { login: "panelator-pipeline[bot]", type: "Bot" };
function issue(n: number, labels: string[] = ["validated"], extra: Record<string, unknown> = {}) {
  return { number: n, title: `i${n}`, body: `Spec: specs/0${n}0-x/spec.md`, user: BOT, labels: labels.map((name) => ({ name })), created_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-02T00:00:00Z", ...extra };
}
const timeline = (n: number): Route => ({
  method: "GET", path: new RegExp(`^/repos/o/r/issues/${n}/timeline$`),
  reply: () => ({ body: [
    { event: "labeled", actor: { login: "adam26davidson" }, label: { name: "validated" }, created_at: "2026-10-01T01:00:00Z" },
    { event: "commented", actor: { login: "x" }, created_at: "2026-10-01T02:00:00Z" },
    { event: "unlabeled", actor: { login: "adam26davidson" }, label: { name: "validated" }, created_at: "2026-10-01T03:00:00Z" },
    { event: "labeled", actor: { login: "panelator-pipeline[bot]" }, label: { name: "validated" }, created_at: "2026-10-01T04:00:00Z" },
  ] }),
});
function client(routes: Route[]) {
  const gh = mockGitHub(routes);
  const octokit = new Octokit({ auth: "ghs_mock", request: { fetch: gh.fetch } });
  return { c: new GitHubClient(octokit, "o/r"), gh };
}

describe('spec 552 AC-5: closeDraftSecurityAdvisory',()=>{
 it('sends a PATCH with state closed',async()=>{
  const {c,gh}=client([{method:'PATCH',path:/^\/repos\/o\/r\/security-advisories\/GHSA-aaaa$/,reply:()=>({body:{}})}]);
  await c.closeDraftSecurityAdvisory('GHSA-aaaa');
  expect(gh.calls).toHaveLength(1);expect(gh.calls[0].method).toBe('PATCH');expect(gh.calls[0].body).toEqual({state:'closed'});expect(gh.unmatched).toEqual([]);
 });
});
describe('spec 555 AC-7: publishSecurityAdvisory',()=>{
 it('sends a PATCH with state published',async()=>{
  const {c,gh}=client([{method:'PATCH',path:/^\/repos\/o\/r\/security-advisories\/GHSA-aaaa$/,reply:()=>({body:{}})}]);
  await c.publishSecurityAdvisory('GHSA-aaaa');
  expect(gh.calls).toHaveLength(1);expect(gh.calls[0].body).toEqual({state:'published'});expect(gh.unmatched).toEqual([]);
 });
});
describe('standing agent App writes',()=>{
 it('creates issues and private advisories; reruns and cancels workflow runs',async()=>{
  const {c,gh}=client([
   {method:'POST',path:/^\/repos\/o\/r\/issues$/,reply:()=>({status:201,body:{number:42}})},
   {method:'POST',path:/^\/repos\/o\/r\/security-advisories$/,reply:()=>({status:201,body:{ghsa_id:'GHSA-private'}})},
   {method:'POST',path:/^\/repos\/o\/r\/actions\/runs\/7\/(rerun|cancel)$/,reply:()=>({status:202,body:{}})},
   {method:'POST',path:/^\/repos\/o\/r\/issues\/42\/comments$/,reply:()=>({status:201,body:{id:1,created_at:'now'}})},
   {method:'PATCH',path:/^\/repos\/o\/r\/issues\/42$/,reply:()=>({body:{}})},
  ]);
  expect(await c.createIssue('Bug','Evidence',['validated','class:bug'])).toBe(42);
  expect(await c.createDraftSecurityAdvisory({title:'Private',description:'Details',severity:'high'})).toBe('GHSA-private');
  await c.rerunWorkflowRun(7);await c.cancelWorkflowRun(7);await c.closeIssue(42,'Superseded');
  expect(gh.calls[1].body).toMatchObject({summary:'Private',description:'Details',severity:'high'});expect(gh.unmatched).toEqual([]);
  const before=gh.calls.length;await c.closeIssue(42,'');
  expect(gh.calls.slice(before).map(x=>x.method)).toEqual(['PATCH']);
 },20000);
 it('surfaces actions:read permission failures without retrying a write',async()=>{
  const {c,gh}=client([{method:'POST',path:/^\/repos\/o\/r\/actions\/runs\/7\/rerun$/,reply:()=>({status:403,body:{message:'Resource not accessible by integration'}})}]);
  await expect(c.rerunWorkflowRun(7)).rejects.toThrow(/Resource not accessible/);expect(gh.calls).toHaveLength(1);
 });
});

describe("listOpenIssues (process-spec 6.4)", () => {
  const issuesRoute = (pages: unknown[][]): Route => ({
    method: "GET", path: /^\/repos\/o\/r\/issues$/,
    reply: (_m, _b, url) => { const page = Number(url.searchParams.get("page") ?? "1"); return { body: pages[page - 1] ?? [], headers: pageLink(url, page, pages.length) }; },
  });
  const total = (n: number): Route => ({ method: "POST", path: /^\/graphql$/, reply: () => ({ body: { data: { repository: { issues: { totalCount: n } } } } }) });
  it("paginates fully, drops pull requests, and reads no timeline (spec 343 AC-1)", async () => {
    const { c, gh } = client([issuesRoute([[issue(1), { ...issue(2), pull_request: { url: "x" } }], [issue(3)]]), total(2), timeline(1), timeline(3)]);
    const list = await c.listOpenIssues();
    expect(list.map((i) => i.number)).toEqual([1, 3]);
    expect(list[0]).toMatchObject({ author: "panelator-pipeline[bot]", labels: ["validated"], createdAt: "2026-10-01T00:00:00Z" });
    expect(list.map((i) => i.labelEvents)).toEqual([[], []]);
    expect(gh.calls.some((x) => x.url.includes("/timeline"))).toBe(false);
    expect(gh.calls.filter((x) => x.url.startsWith("/repos/o/r/issues?"))).toHaveLength(2);
  });
  it("carries the assignees' logins, and [] when there are none (spec 168 AC-5)", async () => {
    const page = [
      issue(1, ["validated"], { assignees: [{ login: "a" }, { login: "b" }] }),
      issue(2, ["validated"], { assignees: [] }),
      issue(3),
      issue(4, ["validated"], { assignees: null }),
    ];
    const { c, gh } = client([issuesRoute([page]), total(4), timeline(1), timeline(2), timeline(3), timeline(4)]);
    const list = await c.listOpenIssues();
    expect(list.map((i) => i.assignees)).toEqual([["a", "b"], [], [], []]);
    expect(gh.unmatched).toEqual([]);
    expect(gh.calls.filter((x) => !x.url.includes("/timeline"))).toHaveLength(2);
  });
  it("throws when the count still disagrees after re-listing (review focus 1, spec 014 AC-7)", async () => {
    const gh = mockGitHub([issuesRoute([[issue(1)]]), total(5), timeline(1)]);
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r", { settleDelaysMs: [0, 0, 0] });
    await expect(c.listOpenIssues()).rejects.toThrow(/incomplete: got 1, server reports 5/);
    expect(gh.calls.filter((x) => x.url === "/graphql")).toHaveLength(4);
  });
  it("re-lists after a short listing right after the scheduler's own write (spec 014 AC-7, #26)", async () => {
    let listings = 0;
    const lagging: Route = { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (_m, _b, url) => ({ body: listings++ === 0 ? [issue(1)] : [issue(1), issue(2)], headers: pageLink(url, 1, 1) }) };
    const gh = mockGitHub([lagging, total(2), timeline(1), timeline(2)]);
    const waits: number[] = [];
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r", { settleDelaysMs: [5, 7, 9], sleep: async (ms) => { waits.push(ms); } });
    expect((await c.listOpenIssues()).map((i) => i.number)).toEqual([1, 2]);
    expect(waits).toEqual([5]);
  });
  it("the filer's wrappers list without fetching any timeline (spec 082 AC-1)", async () => {
    const page = [
      issue(1, ["abandoned"], { body: "has <!-- marker:x -->" }),
      issue(2, ["validated"], { user: { login: "someone", type: "User" } }),
      issue(3, ["abandoned", "validated"], { user: { login: "someone", type: "User" } }),
      { ...issue(4, ["abandoned"]), pull_request: { url: "x" } },
    ];
    const { c, gh } = client([issuesRoute([page]), total(3)]);
    const byLabel = await c.listOpenIssuesByLabel("abandoned");
    const byAuthor = await c.listOpenIssuesByAuthor("someone");
    const byMarker = await c.searchOpenIssuesByMarker("<!-- marker:x -->");
    expect(byLabel.map((i) => i.number)).toEqual([1, 3]);
    expect(byAuthor.map((i) => i.number)).toEqual([2, 3]);
    expect(byMarker.map((i) => i.number)).toEqual([1]);
    for (const i of [...byLabel, ...byAuthor, ...byMarker]) expect(i.labelEvents).toEqual([]);
    expect(gh.calls.some((x) => x.url.includes("/timeline"))).toBe(false);
    expect(gh.unmatched).toEqual([]);
  });
});

describe("listIssues (spec 031 AC-3)", () => {
  const issuesRoute = (pages: unknown[][]): Route => ({
    method: "GET", path: /^\/repos\/o\/r\/issues$/,
    reply: (_m, _b, url) => { const page = Number(url.searchParams.get("page") ?? "1"); return { body: pages[page - 1] ?? [], headers: pageLink(url, page, pages.length) }; },
  });
  const total = (n: number): Route => ({ method: "POST", path: /^\/graphql$/, reply: () => ({ body: { data: { repository: { issues: { totalCount: n } } } } }) });
  it("lists every state over two pages, drops pull requests and reports state", async () => {
    const { c, gh } = client([issuesRoute([[issue(1), { ...issue(2), pull_request: { url: "x" } }], [{ ...issue(3), state: "closed" }]]), total(2), timeline(1), timeline(3)]);
    const list = await c.listIssues({ state: "all" });
    expect(list.map((i) => [i.number, i.state])).toEqual([[1, "open"], [3, "closed"]]);
    const listing = gh.calls.filter((x) => x.url.startsWith("/repos/o/r/issues?"));
    expect(listing).toHaveLength(2);
    expect(listing[0]!.url).toContain("state=all");
    expect(JSON.stringify(gh.calls.find((x) => x.url === "/graphql")?.body)).toContain("OPEN,CLOSED");
  });
  it("attaches label events by default", async () => {
    const { c } = client([issuesRoute([[issue(1)]]), total(1), timeline(1)]);
    const list = await c.listIssues({ state: "all" });
    expect(list[0]!.labelEvents).toEqual([
      { label: "validated", actor: "adam26davidson", action: "labeled", at: "2026-10-01T01:00:00Z" },
      { label: "validated", actor: "adam26davidson", action: "unlabeled", at: "2026-10-01T03:00:00Z" },
      { label: "validated", actor: "panelator-pipeline[bot]", action: "labeled", at: "2026-10-01T04:00:00Z" },
    ]);
  });
  it("skips the timeline calls with labelEvents: false", async () => {
    const { c, gh } = client([issuesRoute([[issue(1)]]), total(1)]);
    const list = await c.listIssues({ state: "all", labelEvents: false });
    expect(list[0]!.labelEvents).toEqual([]);
    expect(gh.calls.some((x) => x.url.includes("/timeline"))).toBe(false);
  });
  it("re-lists after a count mismatch", async () => {
    let listings = 0;
    const lagging: Route = { method: "GET", path: /^\/repos\/o\/r\/issues$/, reply: (_m, _b, url) => ({ body: listings++ === 0 ? [issue(1)] : [issue(1), { ...issue(2), state: "closed" }], headers: pageLink(url, 1, 1) }) };
    const gh = mockGitHub([lagging, total(2), timeline(1), timeline(2)]);
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: gh.fetch } }), "o/r", { settleDelaysMs: [0, 0, 0] });
    expect((await c.listIssues({ state: "all" })).map((i) => i.number)).toEqual([1, 2]);
    expect(listings).toBe(2);
  });
});

describe("labels, comments, activity", () => {
  it("adds and removes labels, tolerating a 404 on remove, and comments", async () => {
    const { c, gh } = client([
      { method: "POST", path: /^\/repos\/o\/r\/issues\/4\/labels$/, reply: () => ({ body: [] }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/issues\/4\/labels\/in-progress$/, reply: () => ({ status: 404, body: { message: "Label does not exist" } }) },
      { method: "POST", path: /^\/repos\/o\/r\/issues\/4\/comments$/, reply: () => ({ status: 201, body: { id: 1 } }) },
      { method: "GET", path: /^\/repos\/o\/r\/issues\/4$/, reply: () => ({ body: issue(4, ["validated", "in-progress"]) }) },
    ]);
    await c.addLabels(4, ["needs-spec"]);
    await c.removeLabel(4, "in-progress");
    await c.comment(4, "hello");
    expect(await c.issueLabels(4)).toEqual(["validated", "in-progress"]);
    expect(await c.issueActivityAt(4)).toBe("2026-10-02T00:00:00Z");
    expect(gh.calls.find((x) => x.method === "POST" && x.url.endsWith("/labels"))?.body).toEqual({ labels: ["needs-spec"] });
    expect(gh.calls.find((x) => x.url.endsWith("/comments"))?.body).toEqual({ body: "hello" });
  });
});

describe("pull requests, checks, merge (AC-14)", () => {
  const pr = { number: 9, base: { ref: "main" }, head: { ref: "issue-12", sha: "a".repeat(40) }, html_url: "https://github.com/o/r/pull/9", user: { login: "panelator-pipeline[bot]" }, mergeable: true, mergeable_state: "clean", merged: false, state: "open" };
  const runs = (list: unknown[]): Route => ({ method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => ({ body: { total_count: list.length, check_runs: list } }) });
  it("spec 398 AC-2: each run carries the API's completed_at, null when the API gives none", async () => {
    const { c } = client([runs([
      { id: 1, name: "test", status: "completed", conclusion: "success", completed_at: "2026-12-01T10:00:00Z" },
      { id: 3, name: "deploy", status: "in_progress", conclusion: null },
    ])]);
    const s = await c.checks("a".repeat(40), []);
    expect(s.runs.map((r) => r.completed_at)).toEqual(["2026-12-01T10:00:00Z", null]);
  });
  it("summarises check runs as green, failed or pending, honouring the required list", async () => {
    const { c } = client([runs([
      { id: 1, name: "test", status: "completed", conclusion: "success" },
      { id: 2, name: "lint", status: "completed", conclusion: "failure" },
      { id: 3, name: "deploy", status: "in_progress", conclusion: null },
    ])]);
    expect((await c.checks("a".repeat(40), ["test"])).status).toBe("green");
    expect((await c.checks("a".repeat(40), ["test", "lint"]))).toMatchObject({ status: "failed", failed: [{ name: "lint", id: 2 }] });
    expect((await c.checks("a".repeat(40), [])).status).toBe("failed");
    expect((await c.checks("a".repeat(40), ["deploy"])).status).toBe("pending");
  });
  it("treats a required check that has not been reported yet as pending", async () => {
    const { c } = client([runs([])]);
    expect((await c.checks("a".repeat(40), ["test"])).status).toBe("pending");
  });
  it("paginates check runs fully, finding a required check on page 2", async () => {
    const pages = [
      Array.from({ length: 100 }, (_, i) => ({ id: i + 10, name: `other-${i}`, status: "completed", conclusion: "success" })),
      [{ id: 1, name: "test", status: "completed", conclusion: "success" }],
    ];
    const { c, gh } = client([{
      method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/,
      reply: (_m, _b, url) => { const page = Number(url.searchParams.get("page") ?? "1"); return { body: { total_count: 101, check_runs: pages[page - 1] ?? [] }, headers: pageLink(url, page, pages.length) }; },
    }]);
    const summary = await c.checks("a".repeat(40), ["test"]);
    expect(summary.status).toBe("green");
    expect(summary.runs).toHaveLength(101);
    expect(gh.calls.filter((x) => x.url.includes("/check-runs"))).toHaveLength(2);
  });
  it("throws when the check runs disagree with the server total", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => ({ body: { total_count: 3, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "success" }] } }) }]);
    await expect(c.checks("a".repeat(40), ["test"])).rejects.toThrow(/check runs incomplete: got 1, server reports 3/);
  });
  it("reads a PR and squash-merges with the sha guard", async () => {
    const { c, gh } = client([
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: pr }) },
      { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => ({ body: { merged: true, message: "Pull Request successfully merged", sha: "m" } }) },
    ]);
    expect(await c.pullRequest(9)).toEqual({ number: 9, head_sha: "a".repeat(40), base_ref: "main", head_ref: "issue-12", url: pr.html_url, body: "", mergeable: true, mergeable_state: "clean", merged: false, state: "open", author: "panelator-pipeline[bot]", merged_by: null, draft: false, node_id: "", merge_commit_sha: null, merged_at: null });
    const merged = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { ...pr, merged: true, merge_commit_sha: "f".repeat(40) } }) }]);
    expect((await merged.c.pullRequest(9)).merge_commit_sha).toBe("f".repeat(40));
    const stamped = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { ...pr, merged: true, merged_at: "2026-12-02T00:00:00Z" } }) }]);
    expect((await stamped.c.pullRequest(9)).merged_at).toBe("2026-12-02T00:00:00Z");
    expect(await c.mergePullRequest(9, "a".repeat(40))).toEqual({ merged: true, message: "Pull Request successfully merged" });
    expect(gh.calls.find((x) => x.method === "PUT")?.body).toEqual({ merge_method: "squash", sha: "a".repeat(40) });
  });
  it("maps the draft flag and node id (spec 387)", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { ...pr, draft: true, node_id: "PR_node" } }) }]);
    expect(await c.pullRequest(9)).toMatchObject({ draft: true, node_id: "PR_node" });
  });
  describe("markPullRequestReady (spec 387)", () => {
    const gql = (reply: () => { status?: number; body: unknown }): Route => ({ method: "POST", path: /^\/graphql$/, reply });
    it("sends the mutation with the node id and confirms from its result", async () => {
      const { c, gh } = client([gql(() => ({ body: { data: { markPullRequestReadyForReview: { pullRequest: { number: 9, isDraft: false } } } } }))]);
      expect(await c.markPullRequestReady("PR_node")).toEqual({ ready: true });
      const body = gh.calls.find((x) => x.url === "/graphql")?.body as { query: string; variables: Record<string, unknown> };
      expect(body.query).toContain("markPullRequestReadyForReview");
      expect(body.variables.id).toBe("PR_node");
    });
    it("refuses an empty node id without a request", async () => {
      const { c, gh } = client([]);
      expect(await c.markPullRequestReady("")).toMatchObject({ ready: false });
      expect(gh.calls).toHaveLength(0);
    });
    it("is a failure when the result still says draft", async () => {
      const { c } = client([gql(() => ({ body: { data: { markPullRequestReadyForReview: { pullRequest: { number: 9, isDraft: true } } } } }))]);
      expect(await c.markPullRequestReady("n")).toMatchObject({ ready: false });
    });
    it("is a failure with the exact message on GraphQL errors", async () => {
      const { c } = client([gql(() => ({ body: { data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by integration" }] } }))]);
      expect(await c.markPullRequestReady("n")).toEqual({ ready: false, failure: expect.stringContaining("Resource not accessible by integration") });
    });
    it("is a failure on a denied HTTP status", async () => {
      const { c } = client([gql(() => ({ status: 403, body: { message: "denied" } }))]);
      expect(await c.markPullRequestReady("n")).toMatchObject({ ready: false });
    });
    it("throws on a 5xx", async () => {
      const { c } = client([gql(() => ({ status: 502, body: { message: "bad gateway" } }))]);
      await expect(c.markPullRequestReady("n")).rejects.toThrow();
    });
  });
  it("returns merged:false with the message on a 405", async () => {
    const { c } = client([{ method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: () => ({ status: 405, body: { message: "Pull Request is not mergeable" } }) }]);
    expect(await c.mergePullRequest(9, "a".repeat(40))).toEqual({ merged: false, message: "Pull Request is not mergeable" });
  });
  it("fetches the tail of a job log", async () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    const gh = mockGitHub([]);
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("/actions/jobs/2/logs")) return new Response(text, { status: 200, headers: { "content-type": "text/plain" } });
      return gh.fetch(input, init);
    }) as typeof fetch;
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: fetchFn } }), "o/r");
    const excerpt = await c.jobLogExcerpt(2, 50);
    expect(excerpt.split("\n")).toHaveLength(50);
    expect(excerpt.endsWith("line 299")).toBe(true);
  });
  it("names the first failed step of a job (spec 229 AC-1)", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/7$/, reply: () => ({ status: 200, body: { steps: [{ name: "Set up job", conclusion: "success" }, { name: "Run sdk/rust/check.sh", conclusion: "failure" }, { name: "Post", conclusion: "failure" }] } }) }]);
    expect(await c.failedStep(7)).toBe("Run sdk/rust/check.sh");
  });
  it("gives null for a job with no failed step", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/7$/, reply: () => ({ status: 200, body: { steps: [{ name: "a", conclusion: "success" }] } }) }]);
    expect(await c.failedStep(7)).toBeNull();
  });
  it("rejects when the job read fails", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/7$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) }]);
    await expect(c.failedStep(7)).rejects.toThrow();
  });
  it("decodes a binary (octet-stream) job log before taking the tail", async () => {
    const text = Array.from({ length: 300 }, (_, i) => `line ${i}`).join("\n");
    const gh = mockGitHub([]);
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u.includes("/actions/jobs/2/logs")) return new Response(new TextEncoder().encode(text), { status: 200, headers: { "content-type": "application/octet-stream" } });
      return gh.fetch(input, init);
    }) as typeof fetch;
    const c = new GitHubClient(new Octokit({ auth: "x", request: { fetch: fetchFn } }), "o/r");
    const excerpt = await c.jobLogExcerpt(2, 50);
    expect(excerpt.split("\n")).toHaveLength(50);
    expect(excerpt.endsWith("line 299")).toBe(true);
  });
});

describe("spec 006 calls", () => {
  const cm = (id: number, login: string, body: string) => ({ id, user: { login }, created_at: "2026-10-20T00:00:00Z", body });
  it("comment returns the id and created_at", async () => {
    const { c } = client([{ method: "POST", path: /^\/repos\/o\/r\/issues\/4\/comments$/, reply: () => ({ status: 201, body: { id: 55, created_at: "2026-10-20T00:00:00Z" } }) }]);
    expect(await c.comment(4, "hi")).toEqual({ id: 55, created_at: "2026-10-20T00:00:00Z" });
  });
  it("listComments follows pages and maps fields", async () => {
    const pages = [[cm(1, "a", "one")], [cm(2, "b", "two")]];
    const { c, gh } = client([{
      method: "GET", path: /^\/repos\/o\/r\/issues\/4\/comments$/,
      reply: (_m, _b, url) => { const page = Number(url.searchParams.get("page") ?? "1"); return { body: pages[page - 1], headers: pageLink(url, page, 2) }; },
    }]);
    expect(await c.listComments(4)).toEqual([
      { id: 1, author: "a", at: "2026-10-20T00:00:00Z", body: "one" },
      { id: 2, author: "b", at: "2026-10-20T00:00:00Z", body: "two" },
    ]);
    expect(gh.calls[0].url).toContain("per_page=100");
  });
  it("issueComment maps a comment and returns null on 404", async () => {
    const { c } = client([
      { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/7$/, reply: () => ({ body: cm(7, "a", "x") }) },
      { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/8$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) },
    ]);
    expect(await c.issueComment(7)).toEqual({ id: 7, author: "a", at: "2026-10-20T00:00:00Z", body: "x" });
    expect(await c.issueComment(8)).toBeNull();
  });
  it("commentAsItStands maps the REST node and GraphQL history, null on 404, throws on 500", async () => {
    const { c } = client([
      { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/7$/, reply: () => ({ body: { id: 7, node_id: "N7" } }) },
      { method: "POST", path: /^\/graphql$/, reply: () => ({ body: { data: { node: { author: { login: "a" }, body: "b", lastEditedAt: "2026-11-22T10:31:00Z", userContentEdits: { totalCount: 2, nodes: [{ editor: { login: "a" }, deletedBy: null }, { editor: null, deletedBy: { login: "z" } }] } } } } }) },
      { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/8$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) },
      { method: "GET", path: /^\/repos\/o\/r\/issues\/comments\/9$/, reply: () => ({ status: 500, body: { message: "x" } }) },
    ]);
    expect(await c.commentAsItStands(7)).toEqual({ id: 7, author: "a", body: "b", lastEditedAt: "2026-11-22T10:31:00Z", editors: ["a", null], deletedBy: ["z"], editCount: 2 });
    expect(await c.commentAsItStands(8)).toBeNull();
    await expect(c.commentAsItStands(9)).rejects.toThrow();
  }, 30_000);
  it("closes a PR, sets an issue body, and deletes a branch tolerating 404 and 422", async () => {
    const { c, gh } = client([
      { method: "PATCH", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: {} }) },
      { method: "PATCH", path: /^\/repos\/o\/r\/issues\/4$/, reply: () => ({ body: {} }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/spec-4$/, reply: () => ({ status: 204, body: null }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/gone$/, reply: () => ({ status: 422, body: { message: "Reference does not exist" } }) },
      { method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/missing$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) },
    ]);
    await c.closePullRequest(9);
    await c.setIssueBody(4, "new body");
    await c.deleteBranch("spec-4");
    await c.deleteBranch("gone");
    await c.deleteBranch("missing");
    expect(gh.unmatched).toEqual([]);
    expect(gh.calls.filter((x) => x.method === "DELETE").map((x) => x.url)).toContain("/repos/o/r/git/refs/heads/spec-4");
    expect(gh.calls.find((x) => x.url.endsWith("/pulls/9"))).toMatchObject({ method: "PATCH", body: { state: "closed" } });
    expect(gh.calls.find((x) => x.url.endsWith("/issues/4"))).toMatchObject({ method: "PATCH", body: { body: "new body" } });
  });
  it("deletes exactly the branch named when it holds URL characters (spec 171)", async () => {
    const { c, gh } = client([{ method: "DELETE", path: /^\/repos\/o\/r\/git\/refs\/heads\/.+$/, reply: () => ({ status: 204, body: null }) }]);
    await c.deleteBranch("issue-8#x%23");
    expect(gh.calls.map((x) => x.url)).toEqual(["/repos/o/r/git/refs/heads/issue-8%23x%2523"]);
  });
  it("lists the open PRs whose head is a branch of this repository (final review T2)", async () => {
    const { c, gh } = client([
      { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: [{ number: 9 }, { number: 12 }] }) },
    ]);
    expect(await c.openPullRequestsFrom("issue-7")).toEqual([9, 12]);
    const url = new URL(`https://x${gh.calls[0].url}`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ head: "o:issue-7", state: "open" });
  });
  const listed = [
    { number: 9, user: { login: "app[bot]" }, head: { ref: "issue-1", repo: { id: 1 } }, base: { repo: { id: 1 } } },
    { number: 12, user: { login: "maint" }, head: { ref: "issue-2", repo: { id: 7 } }, base: { repo: { id: 1 } } },
    { number: 13, user: { login: "stranger" }, head: { ref: "issue-3", repo: { id: 1 } }, base: { repo: { id: 1 } } },
    { number: 14, user: null, head: { ref: "issue-4", repo: { id: 1 } }, base: { repo: { id: 1 } } },
    { number: 15, user: { login: "app[bot]" }, head: { ref: "issue-5", repo: null }, base: { repo: { id: 1 } } },
  ];
  const listRoutes = (prs: unknown[]): Route[] => [
    { method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ body: prs }) },
    { method: "GET", path: /^\/repos\/o\/r\/pulls\/9\/files$/, reply: () => ({ body: [{ filename: "specs/065-x/spec.md", status: "added" }, { filename: "a.txt", status: "modified" }] }) },
    { method: "GET", path: /^\/repos\/o\/r\/pulls\/(12|15)\/files$/, reply: () => ({ body: [] }) },
  ];
  const fileRequests = (gh: { calls: { url: string }[] }) => gh.calls.map((x) => x.url).filter((u) => u.includes("/files")).sort();
  it("openPullRequestsAddedFiles lists only the open PRs the trusted logins opened and reads no files of the others (spec 297 AC-1)", async () => {
    const { c, gh } = client(listRoutes(listed.slice(0, 4)));
    expect(await c.openPullRequestsAddedFiles(["app[bot]", "maint"])).toEqual([{ number: 9, added: ["specs/065-x/spec.md"] }, { number: 12, added: [] }]);
    expect(new URL(`https://x${gh.calls[0].url}`).searchParams.get("state")).toBe("open");
    expect(fileRequests(gh).map((u) => u.split("?")[0])).toEqual(["/repos/o/r/pulls/12/files", "/repos/o/r/pulls/9/files"]);
    const none = client(listRoutes(listed.slice(2, 4)));
    expect(await none.c.openPullRequestsAddedFiles(["app[bot]", "maint"])).toEqual([]);
    expect(fileRequests(none.gh)).toEqual([]);
    const failing = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ status: 422, body: { message: "down" } }) }]);
    await expect(failing.c.openPullRequestsAddedFiles(["app[bot]"])).rejects.toThrow();
    const filesFail = client([listRoutes(listed)[0], { method: "GET", path: /^\/repos\/o\/r\/pulls\/9\/files$/, reply: () => ({ status: 422, body: { message: "x" } }) }]);
    await expect(filesFail.c.openPullRequestsAddedFiles(["app[bot]"])).rejects.toThrow();
  });
  it("openPullRequestsFiles lists only counted PRs with whether the head is a branch of this repository (spec 297 AC-1)", async () => {
    const { c, gh } = client(listRoutes(listed));
    expect(await c.openPullRequestsFiles(["app[bot]", "maint"])).toEqual([
      { number: 9, head_ref: "issue-1", files: ["specs/065-x/spec.md", "a.txt"], in_repo: true },
      { number: 12, head_ref: "issue-2", files: [], in_repo: false },
      { number: 15, head_ref: "issue-5", files: [], in_repo: false },
    ]);
    expect(fileRequests(gh).map((u) => u.split("?")[0])).toEqual(["/repos/o/r/pulls/12/files", "/repos/o/r/pulls/15/files", "/repos/o/r/pulls/9/files"]);
    const none = client(listRoutes(listed.slice(2, 4)));
    expect(await none.c.openPullRequestsFiles(["app[bot]"])).toEqual([]);
    const failing = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls$/, reply: () => ({ status: 422, body: { message: "down" } }) }]);
    await expect(failing.c.openPullRequestsFiles(["app[bot]"])).rejects.toThrow();
  });
  it("workflowRun reads a run's status and conclusion (spec 192 AC-7)", async () => {
    const { c, gh } = client([{ method: "GET", path: /^\/repos\/o\/r\/actions\/runs\/5$/, reply: () => ({ body: { id: 5, status: "completed", conclusion: "cancelled", name: "x" } }) }]);
    expect(await c.workflowRun(5)).toEqual({ status: "completed", conclusion: "cancelled" });
    expect(gh.calls[0].method).toBe("GET");
  });
  it("rerunFailedJobs is true on 201, false on 404, 409 and 422, rethrows 403 and 401, and does not retry (spec 101 AC-2)", async () => {
    const at = (id: number, status: number): Route => ({ method: "POST", path: new RegExp(`^/repos/o/r/actions/runs/${id}/rerun-failed-jobs$`), reply: () => ({ status, body: { message: "x" } }) });
    const { c, gh } = client([at(1, 201), at(4, 404), at(9, 409), at(22, 422), at(3, 403), at(5, 401), at(6, 500)]);
    expect(await c.rerunFailedJobs(1)).toBe(true);
    expect(await c.rerunFailedJobs(4)).toBe(false);
    expect(await c.rerunFailedJobs(9)).toBe(false);
    expect(await c.rerunFailedJobs(22)).toBe(false);
    await expect(c.rerunFailedJobs(3)).rejects.toMatchObject({ status: 403 });
    await expect(c.rerunFailedJobs(5)).rejects.toMatchObject({ status: 401 });
    await expect(c.rerunFailedJobs(6)).rejects.toMatchObject({ status: 500 });
    expect(gh.calls.filter((x) => x.url.includes("/actions/runs/6/")).length).toBe(1);
  }, 30_000);
  it("checks carries details_url on every run, null when the API omits it (spec 101 AC-2)", async () => {
    const runs = [{ id: 1, name: "test", status: "completed", conclusion: "failure", details_url: "https://github.com/o/r/actions/runs/500/job/600" }, { id: 2, name: "lint", status: "completed", conclusion: "success" }];
    const { c } = client([{ method: "GET", path: /\/commits\/abc\/check-runs$/, reply: () => ({ body: { total_count: 2, check_runs: runs } }) }]);
    const sum = await c.checks("abc", ["test"]);
    expect(sum.runs.map((r) => r.details_url)).toEqual(["https://github.com/o/r/actions/runs/500/job/600", null]);
  });
  it("pullRequest maps the body", async () => {
    const pr = { number: 9, base: { ref: "main" }, head: { ref: "issue-12", sha: "a".repeat(40) }, html_url: "u", body: "Closes #12", mergeable: true, mergeable_state: "clean", merged: false, state: "open" };
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: pr }) }]);
    expect(await c.pullRequest(9)).toMatchObject({ body: "Closes #12", author: "" });
  });
});

describe("issue(n) (spec 028 AC-6)", () => {
  const one = (n: number, extra: Record<string, unknown> = {}): Route => ({ method: "GET", path: new RegExp(`^/repos/o/r/issues/${n}$`), reply: () => ({ body: { ...issue(n), state: "closed", closed_at: "2026-10-05T00:00:00Z", ...extra } }) });
  it("returns null for a 404 and for a pull request", async () => {
    const { c } = client([one(9, { pull_request: { url: "x" } })]);
    expect(await c.issue(8)).toBeNull();
    expect(await c.issue(9)).toBeNull();
  });
  it("reads author, state and labels, and pages the timeline for merged linked pull requests", async () => {
    const pr = (n: number, merged: boolean) => ({ event: "cross-referenced", source: { issue: { number: n, pull_request: { merged_at: merged ? "2026-10-04T00:00:00Z" : null } } } });
    const pages = [[pr(30, true), { event: "commented" }], [pr(31, false), pr(32, true)]];
    const { c, gh } = client([one(5), { method: "GET", path: /^\/repos\/o\/r\/issues\/5\/timeline$/, reply: (_m, _b, url) => { const p = Number(url.searchParams.get("page") ?? 1); return { body: pages[p - 1], headers: pageLink(url, p, 2) }; } }]);
    expect(await c.issue(5)).toEqual({ number: 5, author: BOT.login, state: "closed", labels: ["validated"], closedAt: "2026-10-05T00:00:00Z", pullRequests: [30, 32], stateReason: null });
    expect(gh.calls.filter((x) => x.url.includes("/timeline")).length).toBe(2);
  });
  it("reads the close reason from state_reason, and null without it (spec 202 AC-3)", async () => {
    const empty = (n: number): Route => ({ method: "GET", path: new RegExp(`^/repos/o/r/issues/${n}/timeline$`), reply: () => ({ body: [] }) });
    const { c } = client([one(6, { state_reason: "not_planned" }), empty(6), one(7), empty(7)]);
    expect((await c.issue(6))?.stateReason).toBe("not_planned");
    expect((await c.issue(7))?.stateReason).toBeNull();
  });
});

describe("isIssueOpen (spec 341 AC-6)", () => {
  it.each([["open", true], ["closed", false]])("answers %s with one GET of the issue and no timeline read", async (state, open) => {
    const { c, gh } = client([{ method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ body: { number: 7, state } }) }]);
    expect(await c.isIssueOpen(7)).toBe(open);
    expect(gh.calls.map((x) => `${x.method} ${x.url}`)).toEqual(["GET /repos/o/r/issues/7"]);
  });
  it("throws when the issue cannot be read", async () => {
    const { c } = client([{ method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ status: 404, body: { message: "Not Found" } }) }]);
    await expect(c.isIssueOpen(7)).rejects.toThrow(/Not Found/);
  });
});

describe("commitPullRequests (spec 345 AC-6)", () => {
  const route = (reply: Route["reply"]): Route => ({ method: "GET", path: /^\/repos\/o\/r\/commits\/abc\/pulls$/, reply });
  it("reads every page and maps the number, merge, head branch, body and labels", async () => {
    const pages = [[{ number: 1, merged_at: "2026-10-12T00:00:00Z", head: { ref: "issue-3" }, body: null, labels: [{ name: "stops-pipeline" }] }], [{ number: 2, merged_at: null, head: { ref: "x" }, body: "Closes #4", labels: [] }]];
    const { c } = client([route((_m, _b, url) => { const page = Number(url.searchParams.get("page") ?? 1); return { body: pages[page - 1], headers: pageLink(url, page, 2) }; })]);
    expect(await c.commitPullRequests("abc")).toEqual([
      { number: 1, merged: true, head_ref: "issue-3", body: "", labels: ["stops-pipeline"] },
      { number: 2, merged: false, head_ref: "x", body: "Closes #4", labels: [] },
    ]);
  });
  it("propagates a failed read", async () => {
    const { c } = client([route(() => ({ status: 404, body: { message: "Not Found" } }))]);
    await expect(c.commitPullRequests("abc")).rejects.toThrow("Not Found");
  });
});

describe("board runs: dispatch and check start (spec 406)", () => {
  it("dispatches the workflow on a ref with its inputs, once", async () => {
    const { c, gh } = client([{ method: "POST", path: /^\/repos\/o\/r\/actions\/workflows\/hil\.yml\/dispatches$/, reply: () => ({ status: 204, body: {} }) }]);
    await c.dispatchWorkflow("hil.yml", "issue-7", { soak: "false", mode: "aot", scene: "spike", budget_us: "" });
    expect(gh.calls).toHaveLength(1);
    expect(gh.calls[0]!.body).toEqual({ ref: "issue-7", inputs: { soak: "false", mode: "aot", scene: "spike", budget_us: "" } });
  });
  it("does not repeat a failed dispatch", async () => {
    const { c, gh } = client([{ method: "POST", path: /dispatches$/, reply: () => ({ status: 500, body: { message: "x" } }) }]);
    await expect(c.dispatchWorkflow("hil.yml", "b", {})).rejects.toBeTruthy();
    expect(gh.calls).toHaveLength(1);
  });
  it("checkRunsNamed carries started_at and details_url", async () => {
    const runs = [{ id: 1, name: "hil-aot", status: "completed", conclusion: "success", started_at: "2026-12-23T10:00:00Z", details_url: "https://github.com/o/r/actions/runs/5/job/6" }];
    const { c } = client([{ method: "GET", path: /\/commits\/abc\/check-runs$/, reply: () => ({ body: { total_count: 1, check_runs: runs } }) }]);
    expect(await c.checkRunsNamed("abc", "hil-aot")).toMatchObject([{ started_at: "2026-12-23T10:00:00Z", details_url: "https://github.com/o/r/actions/runs/5/job/6" }]);
  });
});
