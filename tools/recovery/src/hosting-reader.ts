// A read-only hosting adapter (spec 458 AC-12 to AC-16). It reaches GitHub only through a transport that can express no
// write and holds no credential; the package implements no transport.
export interface HostingResponse { status: number; headers: Record<string, string>; body: string }
export interface HostingTransport {
  get(path: string, query: Record<string, string | number>): Promise<HostingResponse>;
  graphql(document: string, variables: Record<string, unknown>): Promise<HostingResponse>;
}
export interface HostingLimits { max_pages: number; max_requests: number; attempts: number; max_wait_s: number }
export interface HostingDeps { transport: HostingTransport; now: () => number; wait: (seconds: number) => Promise<void> }

const DISCUSSIONS = "query($owner:String!,$name:String!,$cursor:String){repository(owner:$owner,name:$name){discussions(first:100,after:$cursor,orderBy:{field:CREATED_AT,direction:ASC}){pageInfo{hasNextPage endCursor}nodes{id number title body closed stateReason createdAt updatedAt answerChosenAt author{login} category{name}}}}}";
const DISCUSSION_COMMENTS = "query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){discussion(number:$number){comments(first:100,after:$cursor){pageInfo{hasNextPage endCursor}nodes{id databaseId body createdAt updatedAt isAnswer author{login} replies(first:100){totalCount nodes{id databaseId body createdAt updatedAt author{login}}}}}}}}";
export const QUERIES: readonly string[] = Object.freeze([DISCUSSIONS, DISCUSSION_COMMENTS]);

export const KINDS = ["repository", "branch-protection", "labels", "milestones", "issues", "issue-comments", "issue-events", "pulls", "pull-reviews", "pull-review-comments", "discussions", "discussion-comments"] as const;
export type Kind = (typeof KINDS)[number];
export const KEYS: Record<Kind, string> = { repository: "id", "branch-protection": "branch", labels: "id", milestones: "number", issues: "number", "issue-comments": "id", "issue-events": "id", pulls: "number", "pull-reviews": "id", "pull-review-comments": "id", discussions: "number", "discussion-comments": "id" };
export const FIELDS: Readonly<Record<Kind, readonly string[]>> = Object.freeze({
  repository: ["id", "name", "full_name", "private", "archived", "default_branch", "has_discussions", "created_at", "updated_at", "pushed_at"],
  "branch-protection": ["branch", "required_status_checks.strict", "required_pull_request_reviews.required_approving_review_count", "enforce_admins.enabled", "required_linear_history.enabled", "allow_force_pushes.enabled", "allow_deletions.enabled"],
  labels: ["id", "name", "description", "color", "default"],
  milestones: ["id", "number", "title", "description", "state", "open_issues", "closed_issues", "created_at", "updated_at", "due_on", "closed_at"],
  issues: ["id", "number", "title", "body", "state", "state_reason", "user.login", "assignee.login", "milestone.number", "comments", "locked", "created_at", "updated_at", "closed_at", "closed_by.login", "pull_request.merged_at"],
  "issue-comments": ["id", "issue_number", "user.login", "body", "author_association", "created_at", "updated_at"],
  "issue-events": ["id", "issue.number", "event", "actor.login", "label.name", "assignee.login", "commit_id", "created_at"],
  pulls: ["id", "number", "title", "body", "state", "draft", "user.login", "head.sha", "head.ref", "base.ref", "base.sha", "merged_at", "merged_by.login", "merge_commit_sha", "created_at", "updated_at", "closed_at"],
  "pull-reviews": ["id", "pull_number", "user.login", "body", "state", "commit_id", "submitted_at"],
  "pull-review-comments": ["id", "pull_number", "pull_request_review_id", "user.login", "body", "path", "commit_id", "in_reply_to_id", "created_at", "updated_at"],
  discussions: ["number", "id", "title", "body", "author.login", "closed", "stateReason", "category.name", "createdAt", "updatedAt", "answerChosenAt"],
  "discussion-comments": ["id", "discussion_number", "databaseId", "author.login", "body", "isAnswer", "createdAt", "updatedAt", "replies.totalCount", "replies.nodes"],
});

export const REPLY_FIELDS: readonly string[] = Object.freeze(["id", "databaseId", "author.login", "body", "createdAt", "updatedAt"]);
export type State = "complete" | "partial" | "denied" | "not-present" | "unavailable" | "rate-limited" | "not-attempted";
export interface KindResult { kind: Kind; state: State; codes: string[]; objects: Array<Record<string, unknown>>; duplicates: number; pages: number }
export interface ReadResult { kinds: KindResult[]; requests: number; waited_s: number }
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const dig = (o: unknown, path: string): unknown => { let c: unknown = o; for (const k of path.split(".")) { if (!isObj(c)) return null; c = c[k]; } return c === undefined ? null : c; };
export function project(kind: Kind, raw: Obj): Obj {
  const out: Obj = {};
  for (const f of FIELDS[kind]) out[f] = dig(raw, f);
  if (kind === "discussion-comments" && Array.isArray(out["replies.nodes"])) {
    out["replies.nodes"] = (out["replies.nodes"] as unknown[]).map((n) => { const o: Obj = {}; for (const f of REPLY_FIELDS) o[f] = dig(n, f); return o; });
  }
  return out;
}
const tail = (u: unknown): number | null => { const m = typeof u === "string" ? /\/(\d+)$/.exec(u) : null; return m ? Number(m[1]) : null; };
const sortCodes = (c: Iterable<string>): string[] => [...new Set(c)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

type Fail = { fail: "denied" | "not-found" | "unavailable" | "rate-limited" | "wait-budget" | "request-limit" | "failed"; body?: string };
type Ok = { ok: HostingResponse };

export async function readHosting(deps: HostingDeps, req: { owner: string; name: string; limits: HostingLimits }): Promise<ReadResult> {
  const { limits } = req;
  const base = `/repos/${req.owner}/${req.name}`;
  let requests = 0; let waited = 0; let stop: "rate-limited" | "wait-budget" | "request-limit" | null = null;
  const sleep = async (s: number): Promise<boolean> => { if (waited + s > limits.max_wait_s) return false; waited += s; await deps.wait(s); return true; };

  async function call(f: () => Promise<HostingResponse>): Promise<Ok | Fail> {
    for (let attempt = 1; ; ) {
      if (requests >= limits.max_requests) { stop = "request-limit"; return { fail: "request-limit" }; }
      requests++;
      let res: HostingResponse | null = null;
      try { res = await f(); } catch { res = null; }
      if (res !== null && res.status < 500) {
        const h = res.headers;
        if ((res.status === 403 || res.status === 429) && (h["retry-after"] !== undefined || h["x-ratelimit-remaining"] === "0")) {
          const ra = Number(h["retry-after"]);
          const reset = Number(h["x-ratelimit-reset"]);
          const secs = Number.isFinite(ra) && h["retry-after"] !== undefined ? ra : Number.isFinite(reset) ? Math.ceil(reset - deps.now() / 1000) + 1 : 1;
          if (!(await sleep(Math.max(1, secs)))) { stop = "rate-limited"; return { fail: "rate-limited" }; }
          continue;
        }
        if (res.status >= 200 && res.status < 300) return { ok: res };
        if (res.status === 401 || res.status === 403) return { fail: "denied", body: res.body };
        if (res.status === 404) return { fail: "not-found", body: res.body };
        return { fail: "failed" };
      }
      if (attempt >= limits.attempts) return { fail: "unavailable" };
      if (!(await sleep(Math.min(2 ** (attempt - 1), 60)))) { stop = "wait-budget"; return { fail: "unavailable" }; }
      attempt++;
    }
  }

  const results: KindResult[] = [];
  const blank = (kind: Kind, state: State, codes: string[] = []): KindResult => ({ kind, state, codes, objects: [], duplicates: 0, pages: 0 });
  const byKey = (kind: Kind, map: Map<string, Obj> = new Map<string, Obj>()) => {
    return { map, add(raw: Obj, extra: Obj, r: KindResult): void { const k = String(raw[KEYS[kind]]); if (map.has(k)) r.duplicates++; map.set(k, project(kind, { ...raw, ...extra })); } };
  };
  const finish = (r: KindResult, objs: Map<string, Obj>): KindResult => {
    r.objects = [...objs.values()].sort((a, b) => cmpKey(a[KEYS[r.kind]], b[KEYS[r.kind]]));
    r.codes = sortCodes(r.codes);
    return r;
  };
  const cmpKey = (a: unknown, b: unknown): number => (typeof a === "number" && typeof b === "number" ? a - b : Buffer.compare(Buffer.from(String(a)), Buffer.from(String(b))));

  /** One paginated list. `fetchPage` gives the response for page n or cursor c and the next marker. */
  async function list(kind: Kind, pageReq: (n: number, cursor: string | null) => Promise<HostingResponse>, parse: (body: unknown) => { items: unknown[]; next: string | null | false } | null, extra: (raw: Obj) => Obj = () => ({}), into?: { r: KindResult; map: Map<string, Obj> }): Promise<{ r: KindResult; map: Map<string, Obj>; complete: boolean }> {
    const r = into?.r ?? blank(kind, "complete");
    const acc = byKey(kind, into?.map);
    let complete = true; let pages = 0; let cursor: string | null = null;
    for (let n = 1; ; n++) {
      if (pages >= limits.max_pages) { r.codes.push("page-limit"); complete = false; break; }
      const res = await call(() => pageReq(n, cursor));
      if ("fail" in res) {
        complete = false;
        if (res.fail === "request-limit") r.codes.push("request-limit");
        else if (res.fail === "rate-limited") r.codes.push("rate-limited");
        else if (res.fail === "denied" || res.fail === "not-found") r.codes.push(`http-${res.fail}`);
        else r.codes.push("page-failed");
        if (pages === 0 && r.pages === 0 && acc.map.size === 0) r.state = res.fail === "denied" || res.fail === "not-found" ? "denied" : res.fail === "rate-limited" ? "rate-limited" : res.fail === "request-limit" ? "not-attempted" : "unavailable";
        break;
      }
      pages++; r.pages++;
      let body: unknown; try { body = JSON.parse(res.ok.body); } catch { body = undefined; }
      const parsed = parse(body);
      if (parsed === null || !parsed.items.every((o) => isObj(o) && o[KEYS[kind]] !== undefined && o[KEYS[kind]] !== null)) { r.codes.push("page-invalid"); complete = false; break; }
      for (const o of parsed.items as Obj[]) acc.add(o, extra(o), r);
      if (parsed.next === false) break;
      if (parsed.next !== null) cursor = parsed.next;
    }
    if (!complete && r.state === "complete") r.state = "partial";
    if (!complete && r.state === "denied" && r.codes.length === 0) r.codes.push("page-failed");
    return { r, map: acc.map, complete };
  }

  const restParse = (body: unknown) => (Array.isArray(body) ? { items: body, next: null as string | null | false } : null);
  const hasNext = (res: HostingResponse): boolean => (res.headers["link"] ?? "").split(",").some((p) => /rel="?next"?/.test(p));
  const restList = async (kind: Kind, path: string, extraQuery: Record<string, string | number>, extra?: (raw: Obj) => Obj, into?: { r: KindResult; map: Map<string, Obj> }) => {
    let last: HostingResponse | null = null;
    return list(kind, async (n) => { last = await deps.transport.get(path, { ...extraQuery, per_page: 100, page: n }); return last; }, (body) => { const p = restParse(body); if (p !== null) p.next = hasNext(last!) ? null : false; return p; }, extra, into);
  };
  const notAttempted = (kind: Kind, code: string): KindResult => blank(kind, "not-attempted", [code]);
  const gate = (kind: Kind, fallback?: string): KindResult | null => (stop !== null ? notAttempted(kind, stop) : fallback ? notAttempted(kind, fallback) : null);

  // repository
  let repo: Obj | null = null;
  {
    const r = blank("repository", "complete");
    const res = await call(() => deps.transport.get(base, {}));
    if ("fail" in res) r.state = res.fail === "denied" || res.fail === "not-found" ? "denied" : res.fail === "rate-limited" ? "rate-limited" : res.fail === "request-limit" ? "not-attempted" : "unavailable";
    else { r.pages = 1; let b: unknown; try { b = JSON.parse(res.ok.body); } catch { b = null; } if (isObj(b) && b["id"] !== undefined) { repo = b; r.objects = [project("repository", b)]; } else { r.state = "partial"; r.codes = ["page-invalid"]; } }
    if (r.state === "not-attempted" && stop) r.codes = [stop];
    results.push(r);
  }
  const unread = repo === null;
  const rest = async (kind: Kind, run: () => Promise<KindResult>): Promise<void> => {
    const g = gate(kind, unread ? "repository-unread" : undefined);
    results.push(g ?? await run());
  };
  await rest("branch-protection", async () => {
    const branch = typeof repo!["default_branch"] === "string" ? (repo!["default_branch"] as string) : null;
    if (branch === null) return blank("branch-protection", "partial", ["page-invalid"]);
    const r = blank("branch-protection", "complete");
    const res = await call(() => deps.transport.get(`${base}/branches/${encodeURIComponent(branch)}/protection`, {}));
    if ("fail" in res) {
      if (res.fail === "not-found") { let msg = ""; try { msg = String((JSON.parse(res.body ?? "{}") as Obj)["message"] ?? ""); } catch { /* not JSON */ } r.state = msg === "Branch not protected" ? "not-present" : "denied"; }
      else r.state = res.fail === "denied" ? "denied" : res.fail === "rate-limited" ? "rate-limited" : res.fail === "request-limit" ? "not-attempted" : "unavailable";
      if (r.state === "not-attempted" && stop) r.codes = [stop];
      return r;
    }
    let b: unknown; try { b = JSON.parse(res.ok.body); } catch { b = null; }
    if (!isObj(b)) { r.state = "partial"; r.codes = ["page-invalid"]; return r; }
    r.pages = 1; r.objects = [project("branch-protection", { ...b, branch })];
    return r;
  });
  const simple = (kind: Kind, path: string, q: Record<string, string | number>, extra?: (raw: Obj) => Obj) => rest(kind, async () => { const x = await restList(kind, `${base}${path}`, q, extra); return finish(x.r, x.map); });
  const asc = { sort: "created", direction: "asc" } as const;
  await simple("labels", "/labels", {});
  await simple("milestones", "/milestones", { state: "all" });
  await simple("issues", "/issues", { state: "all", ...asc });
  await simple("issue-comments", "/issues/comments", { ...asc }, (o) => ({ issue_number: tail(o["issue_url"]) }));
  await simple("issue-events", "/issues/events", {});
  await simple("pulls", "/pulls", { state: "all", ...asc });
  const pulls = results.find((r) => r.kind === "pulls")!;
  await rest("pull-reviews", async () => {
    if (pulls.objects.length === 0 && pulls.state !== "complete") return notAttempted("pull-reviews", "parent-unread");
    const r = blank("pull-reviews", "complete"); const map = new Map<string, Obj>(); let ok = pulls.state === "complete";
    if (!ok) for (const c of pulls.codes) if (["page-limit", "request-limit", "page-invalid", "page-failed"].includes(c)) r.codes.push(c);
    for (const p of pulls.objects) {
      if (stop !== null) { ok = false; if (!r.codes.includes(stop)) r.codes.push(stop); break; }
      const n = p["number"] as number;
      const x = await restList("pull-reviews", `${base}/pulls/${n}/reviews`, {}, () => ({ pull_number: n }), { r, map });
      if (!x.complete) ok = false;
    }
    if (!ok && r.state === "complete") r.state = "partial";
    if (r.state !== "complete" && r.state !== "partial" && map.size > 0) r.state = "partial";
    return finish(r, map);
  });
  await simple("pull-review-comments", "/pulls/comments", { ...asc }, (o) => ({ pull_number: tail(o["pull_request_url"]) }));

  // discussions
  const dOff = repo !== null && repo["has_discussions"] === false;
  const gql = (document: string, variables: Record<string, unknown>) => () => deps.transport.graphql(document, variables);
  const gqlParse = (pick: (d: Obj) => unknown) => (body: unknown) => {
    if (!isObj(body) || body["errors"] !== undefined || !isObj(body["data"])) return null;
    const conn = pick(body["data"] as Obj);
    if (!isObj(conn) || !Array.isArray(conn["nodes"]) || !isObj(conn["pageInfo"])) return null;
    const pi = conn["pageInfo"] as Obj;
    return { items: conn["nodes"] as unknown[], next: pi["hasNextPage"] === true && typeof pi["endCursor"] === "string" ? (pi["endCursor"] as string) : (false as const) };
  };
  const owner = req.owner; const name = req.name;
  const dk = (kind: Kind, run: () => Promise<KindResult>): Promise<void> => (dOff ? Promise.resolve(void results.push(blank(kind, "not-present"))) : rest(kind, run));
  await dk("discussions", async () => {
    const x = await list("discussions", (_n, cursor) => gql(DISCUSSIONS, { owner, name, cursor })(), gqlParse((d) => dig(d, "repository.discussions")));
    return finish(x.r, x.map);
  });
  const discussions = results.find((r) => r.kind === "discussions")!;
  await dk("discussion-comments", async () => {
    if (discussions.objects.length === 0 && discussions.state !== "complete") return notAttempted("discussion-comments", "parent-unread");
    const r = blank("discussion-comments", "complete"); const map = new Map<string, Obj>(); let ok = discussions.state === "complete";
    if (!ok) for (const c of discussions.codes) if (["page-limit", "request-limit", "page-invalid", "page-failed"].includes(c)) r.codes.push(c);
    for (const d of discussions.objects) {
      if (stop !== null) { ok = false; if (!r.codes.includes(stop)) r.codes.push(stop); break; }
      const number = d["number"] as number;
      const x = await list("discussion-comments", (_n, cursor) => gql(DISCUSSION_COMMENTS, { owner, name, number, cursor })(), gqlParse((dd) => dig(dd, "repository.discussion.comments")), (o) => {
        const rep = o["replies"]; if (isObj(rep) && Array.isArray(rep["nodes"]) && typeof rep["totalCount"] === "number" && rep["totalCount"] > rep["nodes"].length) { r.codes.push("replies-truncated"); ok = false; }
        return { discussion_number: number };
      }, { r, map });
      if (!x.complete) ok = false;
    }
    if (!ok && r.state === "complete") r.state = "partial";
    if (r.state !== "complete" && r.state !== "partial" && map.size > 0) r.state = "partial";
    return finish(r, map);
  });
  return { kinds: results, requests, waited_s: waited };
}
