import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { driveChain, step, type DriverDeps } from "../src/chain/driver.ts";
import { openIndex } from "../src/events/index.ts";
import { transition } from "../src/chain/machine.ts";
import { listPaused } from "../src/state/paused.ts";
import { readClaim, writeClaim, type Claim } from "../src/state/claims.ts";
import { approve, commitIn, ghRoutes, impl, setup, spec } from "./helpers/driver-harness.ts";
import { git, type repoPair, withTopDesign } from "./helpers/repo-pair.ts";

// Spec 387: a draft PR of the chain is marked ready for review, against a real repo pair and a mocked GitHub.

type Put = "ok" | "draft-body" | "draft-http" | "other-body";
type Ready = "ok" | "still-draft" | "errors" | "denied";
interface World {
  draft: boolean; merged: boolean; mergeable: boolean; checks: "green" | "failed" | "pending" | "norun"; /** Spec 404: a "failed" world fails the PR's read only; the next read, of main's head, is green, so the fix still starts. */ failedReads: number;
  ready: Ready; puts: string[]; putQueue: Put[]; readies: string[]; order: string[]; head: (() => string) | null;
  /** The PR becomes non-draft only by the mutation, as on GitHub. */
  readyHook?: () => void;
}

async function chain(file = "feature.txt", reviews: number | unknown[] = 1, extra: Record<string, unknown[]> = {}) {
  const world: World = { draft: true, merged: false, mergeable: true, checks: "green", ready: "ok", puts: [], putQueue: [], readies: [], order: [], head: null, failedReads: 0 };
  let pair!: ReturnType<typeof repoPair>;
  const originHead = () => git(pair.origin, "rev-parse", "issue-7").trim();
  const w = await setup(
    () => ({ plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [file] }] }], implement: [(run: StageRun) => {
      commitIn(run.worktree, { [file]: "work\n" }, "work");
      git(run.worktree, "push", "-q", "-u", "origin", "issue-7");
      return impl(git(run.worktree, "rev-parse", "HEAD").trim());
    }], review: typeof reviews === "number" ? Array(reviews).fill(approve) : reviews, ...extra }),
    (sha) => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => {
        world.order.push("GET pr");
        return { body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "issue-7", sha: world.head ? world.head() : originHead() }, html_url: "u", body: "", mergeable: world.mergeable, mergeable_state: "clean", merged: world.merged, state: "open", draft: world.draft, node_id: "PR_node_9" } };
      } },
      { method: "POST", path: /^\/graphql$/, reply: (_m, b) => {
        const body = b as { query: string; variables: { id: string } };
        if (!body.query.includes("markPullRequestReadyForReview")) return { body: { data: { node: null } } };
        world.order.push("ready");
        world.readies.push(body.variables.id);
        if (world.ready === "denied") return { status: 403, body: { message: "Resource not accessible by integration" } };
        if (world.ready === "errors") return { body: { data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible by integration" }] } };
        if (world.ready === "ok") { world.draft = false; world.readyHook?.(); }
        return { body: { data: { markPullRequestReadyForReview: { pullRequest: { number: 9, isDraft: world.draft } } } } };
      } },
      { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: (_m, b) => {
        world.order.push("PUT");
        world.puts.push((b as { sha: string }).sha);
        const mode = world.putQueue.shift() ?? "ok";
        if (mode === "draft-http") return { status: 405, body: { message: "Pull Request is still a draft" } };
        if (mode === "draft-body") return { body: { merged: false, message: "Pull Request is still a draft" } };
        if (mode === "other-body") return { body: { merged: false, message: "Base branch was modified" } };
        world.merged = true;
        return { body: { merged: true, message: "ok" } };
      } },
      { method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => {
        world.order.push("GET checks");
        const runs = world.checks === "norun" ? [] : [world.checks === "pending" ? { id: 1, name: "test", status: "in_progress", conclusion: null }
          : { id: 1, name: "test", status: "completed", conclusion: world.checks === "failed" && world.failedReads++ === 0 ? "failure" : "success" }];
        return { body: { total_count: runs.length, check_runs: runs } };
      } },
      ...ghRoutes(sha),
    ],
    (p) => { pair = p; },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("- `schemas/thing.json`", `- \`${file}\``) }, "specs/010-thing/spec.md"),
  );
  let offset = 0;
  w.deps.now = () => new Date(Date.now() + offset);
  const later = (ms = 61_000) => { offset += ms; };
  return { ...w, world, later, originHead };
}

const drive = (deps: DriverDeps, claim: Claim) => driveChain(deps, claim, () => false);
const store = (deps: DriverDeps, kind: string) => {
  const db = openIndex(deps.paths, { readOnly: true });
  try { return (db.prepare("SELECT issue, payload FROM events WHERE kind = ? ORDER BY at, rowid").all(kind) as { issue: number; payload: string }[]).map((r) => ({ issue: r.issue, ...JSON.parse(r.payload) })); } finally { db.close(); }
};
const refusals = (deps: DriverDeps) => store(deps, "merge.refused");
const reviewsRun = (t: { adapter: { ran: string[] } }) => t.adapter.ran.filter((r) => r.startsWith("review")).length;
const prReads = (t: { gh: { calls: { method: string; url: string }[] } }) => t.gh.calls.filter((c) => c.method === "GET" && c.url === "/repos/o/r/pulls/9").length;
const mutations = (t: { gh: { calls: { url: string; body: unknown }[] } }) => t.gh.calls.filter((c) => c.url === "/graphql" && JSON.stringify(c.body).includes("markPullRequestReadyForReview"));

/** Runs the chain until it is in verify with its PR bound and the first verify not yet taken. */
async function toVerify(t: Awaited<ReturnType<typeof chain>>): Promise<Claim> {
  let c = t.claim;
  for (let i = 0; i < 10 && c.state.stage !== "verify"; i++) c = (await step(t.deps, c)).claim;
  expect(c.state.stage).toBe("verify");
  return c;
}

describe("driver: a draft PR is made ready (spec 387)", () => {
  it("checks freshness again after a draft refusal repair before its retry (spec 403)", async () => {
    const t = await chain("feature.txt", 2);
    t.world.draft = false;
    let c = t.claim;
    for (let i = 0; i < 10 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state.stage).toBe("merge");
    const before = t.originHead();
    let main = "";
    t.world.putQueue = ["draft-body"];
    t.world.readyHook = () => {
      main = commitIn(t.pair.repo, { "other.txt": "main moved during repair\n" });
      git(t.pair.repo, "push", "-q", "origin", "main");
    };
    c = (await step(t.deps, c)).claim;
    expect(t.world.puts).toEqual([before]);
    expect(c.state.stage).toBe("verify");
    expect(git(c.worktree, "show", "-s", "--format=%P").trim()).toBe(`${before} ${main}`);
    c = await drive(t.deps, c);
    expect(c.state.stage).toBe("done");
    expect(t.world.puts).toEqual([before, c.state.pr!.head_sha]);
    expect(reviewsRun(t)).toBe(2);
  }, 120_000);
  it("green checks on a draft PR: marked ready before the review, reviewed, merged in one drive, with no fix and no refusal", async () => {
    const t = await chain();
    const c = await drive(t.deps, t.claim);
    expect(c.state.stage).toBe("done");
    expect(mutations(t)).toHaveLength(1);
    expect((mutations(t)[0]!.body as { variables: { id: string } }).variables.id).toBe("PR_node_9");
    expect(t.world.readies).toEqual(["PR_node_9"]);
    expect(t.world.order.indexOf("ready")).toBeLessThan(t.world.order.indexOf("PUT"));
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    expect(reviewsRun(t)).toBe(1);
    expect(t.world.puts).toEqual([t.originHead()]);
    expect(refusals(t.deps)).toEqual([]);
    expect(store(t.deps, "chain.transition").some((e) => e.event === "refusal_poll")).toBe(false);
  }, 120_000);

  it("a PR that is not draft gets no mutation", async () => {
    const t = await chain();
    t.world.draft = false;
    expect((await drive(t.deps, t.claim)).state.stage).toBe("done");
    expect(mutations(t)).toHaveLength(0);
  }, 120_000);

  it("a draft PR whose checks failed, or are pending with every check run, makes no PR read and no mutation in verify", async () => {
    for (const checks of ["failed", "pending"] as const) {
      const t = await chain();
      let c = await toVerify(t);
      t.world.checks = checks;
      t.world.failedReads = 0;
      // Spec 424 AC-4: the head's one re-run is already spent, so the failure goes to the fix.
      if (checks === "failed") c = { ...c, state: { ...c.state, checkReruns: { head: c.state.pr!.head_sha, checks: ["test"] } } };
      const before = prReads(t);
      c = (await step(t.deps, c)).claim;
      expect(prReads(t)).toBe(before);
      expect(mutations(t)).toHaveLength(0);
      expect(c.state.stage).toBe(checks === "failed" ? "fix" : "verify");
    }
  }, 120_000);

  it("a draft PR with a required check that has no run: one PR read, marked ready, then the wait as before", async () => {
    const t = await chain();
    let c = await toVerify(t);
    t.world.checks = "norun";
    const before = prReads(t);
    c = (await step(t.deps, c)).claim;
    expect(prReads(t)).toBe(before + 1);
    expect(mutations(t)).toHaveLength(1);
    expect(c.state.stage).toBe("verify");
    expect(t.world.draft).toBe(false);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
  }, 120_000);

  it.each(["draft-body", "draft-http"] as const)("a draft refusal (%s) after a read that said not draft: ready, one more PUT with the approved SHA, one recorded refusal", async (mode) => {
    const t = await chain();
    t.world.draft = false;
    t.world.putQueue = [mode];
    t.world.readyHook = () => {};
    // the PR turns out to be a draft only when merge is refused: the read before the PUT said not draft
    const read = t.world.head;
    expect(read).toBeNull();
    const origRoute = t.gh.routes.find((r) => r.method === "PUT")!;
    const reply = origRoute.reply;
    origRoute.reply = (m, b, u, h) => { const r = reply(m, b, u, h); if (t.world.puts.length === 1) t.world.draft = true; return r; };
    const c = await drive(t.deps, t.claim);
    const head = t.originHead();
    expect(c.state.stage).toBe("done");
    expect(t.world.puts).toEqual([head, head]);
    expect(mutations(t)).toHaveLength(1);
    expect(reviewsRun(t)).toBe(1);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    const r = refusals(t.deps);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ pr: 9, head_sha: head, message: "Pull Request is still a draft", source: "merge_api" });
    expect(store(t.deps, "chain.transition").some((e) => e.event === "refusal_poll")).toBe(false);
  }, 120_000);

  it("a draft seen by the merge read is repaired before any PUT and records no refusal", async () => {
    const t = await chain();
    let c = await toVerify(t);
    t.world.draft = false; // verify ready, review, then it becomes draft again before merge
    for (let i = 0; i < 6 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state.stage).toBe("merge");
    t.world.draft = true;
    const done = await drive(t.deps, c);
    expect(done.state.stage).toBe("done");
    expect(t.world.order.slice(-3)).toEqual(["ready", "GET pr", "PUT"]);
    expect(refusals(t.deps)).toEqual([]);
  }, 120_000);

  it("a head that moves between the repair and the retry goes back to verify, with no PUT", async () => {
    const t = await chain();
    let c = await toVerify(t);
    t.world.draft = false;
    for (let i = 0; i < 6 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    t.world.draft = true;
    t.world.readyHook = () => { t.world.head = () => "e".repeat(40); };
    const r = await step(t.deps, c);
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { head_sha: "e".repeat(40) } });
    expect(t.world.puts).toEqual([]);
  }, 120_000);

  it("a PR merged by someone else after the repair finishes with no PUT", async () => {
    const t = await chain();
    let c = await toVerify(t);
    t.world.draft = false;
    for (let i = 0; i < 6 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    t.world.draft = true;
    t.world.readyHook = () => { t.world.merged = true; };
    const r = await step(t.deps, c);
    expect(r.claim.state.stage).toBe("done");
    expect(t.world.puts).toEqual([]);
  }, 120_000);

  it.each(["still-draft", "errors", "denied"] as const)("a ready operation that fails (%s) asks a capability question with no fix, wait or bound spent", async (ready) => {
    const t = await chain("feature.txt", 1, { "question-check": [{ verdict: "send", reasoning: "needs the maintainer" }] });
    t.world.ready = ready;
    const c = await drive(t.deps, t.claim);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    expect(t.adapter.ran.some((r) => r.startsWith("question-check"))).toBe(true);
    expect(reviewsRun(t)).toBe(0);
    expect(t.world.puts).toEqual([]);
    expect(c.state).toMatchObject({ fixes: 0, rescues: 0, conflictRounds: 0 });
    expect(c.state.stage === "paused" || (await readClaim(t.paths, 7)) === null).toBe(true);
    const [rec] = await listPaused(t.paths);
    expect(rec!.state).toMatchObject({ stage: "paused", askingStage: "verify", pr: { number: 9 }, refusal: null, fixes: 0, rescues: 0, conflictRounds: 0 });
    expect(refusals(t.deps)).toEqual([]);
  }, 120_000);

  it("a draft refusal that repeats after the repair asks the question and records one refusal only", async () => {
    const t = await chain("feature.txt", 1, { "question-check": [{ verdict: "send", reasoning: "r" }] });
    t.world.draft = false;
    t.world.putQueue = ["draft-body", "draft-body"];
    const origRoute = t.gh.routes.find((r) => r.method === "PUT")!;
    const reply = origRoute.reply;
    origRoute.reply = (m, b, u, h) => { const r = reply(m, b, u, h); t.world.draft = true; return r; };
    await drive(t.deps, t.claim);
    expect(t.world.puts).toHaveLength(2);
    expect(mutations(t)).toHaveLength(1);
    expect(refusals(t.deps)).toHaveLength(1);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    expect(t.adapter.ran.some((r) => r.startsWith("question-check"))).toBe(true);
  }, 120_000);

  it("a successful repair followed by a non-draft refusal enters the ordinary refusal recovery", async () => {
    const t = await chain();
    t.world.putQueue = ["other-body"];
    const c = await drive(t.deps, t.claim);
    expect(mutations(t)).toHaveLength(1);
    expect(c.state.refusal).toMatchObject({ detail: expect.stringContaining("Base branch was modified") });
    expect(refusals(t.deps)).toHaveLength(1);
    expect(refusals(t.deps)[0]).toMatchObject({ message: "Base branch was modified" });
  }, 120_000);

  it("a capability pause after a draft refusal, its answer and a restart: one recorded refusal, re-verify, the reviews again, the SHA-guarded merge", async () => {
    const t = await chain("feature.txt", 2, { "question-check": [{ verdict: "send", reasoning: "needs the maintainer" }] });
    t.world.draft = false;
    // a draft refusal turns the PR back into a draft, as GitHub's refusal implies
    const putRoute = t.gh.routes.find((r) => r.method === "PUT")!;
    const reply = putRoute.reply;
    let refuse = 0;
    putRoute.reply = (m, b, u, h) => { const r = reply(m, b, u, h); if (refuse-- > 0) t.world.draft = true; return r; };
    refuse = 1;
    t.world.putQueue = ["draft-body"];
    t.world.ready = "still-draft";
    const paused = await drive(t.deps, t.claim);
    const head = t.originHead();
    expect(t.world.puts).toEqual([head]);
    expect(refusals(t.deps)).toHaveLength(1);
    // the pause: the persisted record holds the question, the PR and its head, and no budget was spent
    const [rec] = await listPaused(t.paths);
    expect(rec).toBeDefined();
    expect(rec!.state).toMatchObject({ stage: "paused", askingStage: "verify", pr: { number: 9, head_sha: head }, refusal: null, fixes: 0, rescues: 0, conflictRounds: 0 });
    expect(rec!.state.question?.kind).toBe("capability");
    expect(rec!.state.question?.question).toContain("still a draft");
    expect(paused.state.stage === "paused" || (await readClaim(t.paths, 7)) === null).toBe(true);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    const reviewsBefore = reviewsRun(t);
    // the maintainer marks the PR ready; the answer resumes a fresh step over the same state directory
    t.world.ready = "ok";
    refuse = 1;
    t.world.putQueue = ["draft-body", "ok"];
    t.world.puts = [];
    const answered = transition(rec!.state, { type: "answered", answer: "PR marked ready", questionId: 1 }).state;
    expect(answered.stage).toBe("verify");
    const resumed: Claim = { ...t.claim, state: answered };
    await writeClaim(t.paths, resumed);
    const mutationsBefore = mutations(t).length;
    const done = await drive({ ...t.deps }, (await readClaim(t.paths, 7))!);
    expect(done.state.stage).toBe("done");
    // verify re-read the draft PR and marked it ready; the review ran again on the unchanged head
    expect(mutations(t).length).toBeGreaterThan(mutationsBefore);
    expect(reviewsRun(t) - reviewsBefore).toBe(1);
    // a second merge invocation met the draft refusal again: it was repaired and merged with the approved SHA, with no new event
    expect(t.world.puts).toEqual([head, head]);
    expect(refusals(t.deps).filter((r) => r.pr === 9 && r.message === "Pull Request is still a draft")).toHaveLength(1);
    expect(t.adapter.ran.some((r) => r.startsWith("fix"))).toBe(false);
    expect(store(t.deps, "chain.transition").some((e) => e.event === "refusal_poll")).toBe(false);
  }, 120_000);

  it.each([["recovering"], ["waiting"], ["retry"]] as const)("a persisted draft refusal episode in phase %s is cleared before its deadline, with no poll, rebase or fix", async (phase) => {
    for (const past of [false, true]) {
      const t = await chain("backend/x/auth/y.txt", 4);
      t.world.draft = true;
      let c = await toVerify(t);
      const head = t.originHead();
      const since = new Date(Date.now() - (past ? 7 * 3_600_000 : 60_000)).toISOString();
      c = { ...c, state: { ...c.state, approvals: { pr: 9, head_sha: head, normal: true, security: true }, refusal: { phase, pr: 9, head_sha: head, main_sha: null, mergeable_state: "clean", detail: "Pull Request is still a draft", count: 1, since, next_poll_at: new Date(Date.now() + 3_600_000).toISOString() } } };
      await writeClaim(t.paths, c);
      const before = reviewsRun(t);
      const r = await step(t.deps, c);
      expect(mutations(t)).toHaveLength(1);
      expect(r.claim.state).toMatchObject({ stage: "verify", refusal: null, rescues: 0, conflictRounds: 0, fixes: 0 });
      expect(t.adapter.ran.some((x) => x.startsWith("fix"))).toBe(false);
      expect(store(t.deps, "chain.transition").some((e) => e.event === "refusal_poll")).toBe(false);
      // the reviews run again on the unchanged head: both of them, the sensitive diff being reviewed twice
      const done = await drive(t.deps, r.claim);
      expect(done.state.stage).toBe("done");
      expect(reviewsRun(t) - before).toBe(2);
    }
  }, 240_000);

  it("a draft episode whose repair fails asks the question and spends nothing", async () => {
    const t = await chain("feature.txt", 1, { "question-check": [{ verdict: "send", reasoning: "r" }] });
    let c = await toVerify(t);
    const head = t.originHead();
    t.world.ready = "denied";
    c = { ...c, state: { ...c.state, refusal: { phase: "waiting", pr: 9, head_sha: head, main_sha: null, mergeable_state: "clean", detail: "Pull Request is still a draft.", count: 1, since: new Date().toISOString(), next_poll_at: null } } };
    await writeClaim(t.paths, c);
    const r = await step(t.deps, c);
    expect(r.claim.state).toMatchObject({ stage: "question-check", askingStage: "verify", refusal: null, rescues: 0, fixes: 0 });
    expect(r.claim.state.question?.question).toContain("Resource not accessible by integration");
  }, 120_000);

  it("a readiness question the check returns as decide_yourself goes to the existing fix", async () => {
    const t = await chain("feature.txt", 1, { "question-check": [{ verdict: "decide_yourself", reasoning: "investigate" }], fix: [] });
    t.world.ready = "denied";
    let c = await toVerify(t);
    for (let i = 0; i < 4 && c.state.stage !== "fix"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state.stage).toBe("fix");
    expect(t.world.puts).toEqual([]);
  }, 120_000);
});
