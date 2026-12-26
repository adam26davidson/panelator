import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { driveChain, step, type DriverDeps } from "../src/chain/driver.ts";
import { openIndex } from "../src/events/index.ts";
import { readClaim, type Claim } from "../src/state/claims.ts";
import { approve, commitIn, ghRoutes, impl, setup, spec } from "./helpers/driver-harness.ts";
import { git, type repoPair, withTopDesign } from "./helpers/repo-pair.ts";

// Spec 352: a refused merge against a real repo pair and a mocked GitHub.

/** What GitHub says about PR #9, and what the merge PUT does; a test changes it between steps. */
interface World { mergeable: boolean; mergeableState: string; refuse: "body" | "http" | null; merged: boolean; puts: string[]; /** The required check has only started. */ pending?: boolean }

/** `reviews`: that many approvals, or the scripted results in order (`undefined`: the run ends without one). */
async function chain(file = "feature.txt", reviews: number | unknown[] = 1) {
  const world: World = { mergeable: true, mergeableState: "blocked", refuse: "body", merged: false, puts: [] };
  let pair!: ReturnType<typeof repoPair>;
  const originHead = () => git(pair.origin, "rev-parse", "issue-7").trim();
  const w = await setup(
    () => ({ plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: [file] }] }], implement: [(run: StageRun) => {
      commitIn(run.worktree, { [file]: "work\n" }, "work");
      git(run.worktree, "push", "-q", "-u", "origin", "issue-7");
      return impl(git(run.worktree, "rev-parse", "HEAD").trim());
    }], review: typeof reviews === "number" ? Array(reviews).fill(approve) : reviews }),
    (sha) => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "issue-7", sha: originHead() }, html_url: "u", body: "", mergeable: world.mergeable, mergeable_state: world.mergeableState, merged: world.merged, state: world.merged ? "closed" : "open" } }) },
      { method: "PUT", path: /^\/repos\/o\/r\/pulls\/9\/merge$/, reply: (_m, b) => {
        world.puts.push((b as { sha: string }).sha);
        if (world.refuse === "http") return { status: 405, body: { message: "Required status check is expected." } };
        return { body: world.refuse === "body" ? { merged: false, message: "Base branch was modified" } : { merged: true, message: "ok" } };
      } },
      { method: "GET", path: /^\/repos\/o\/r\/commits\/[0-9a-f]+\/check-runs$/, reply: () => ({ body: { total_count: 1, check_runs: [world.pending
        ? { id: 1, name: "test", status: "in_progress", conclusion: null } : { id: 1, name: "test", status: "completed", conclusion: "success" }] } }) },
      ...ghRoutes(sha),
    ],
    (p) => { pair = p; },
    // A sensitive file passes the scope gate only when the spec lists it.
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("- `schemas/thing.json`", `- \`${file}\``) }, "specs/010-thing/spec.md"),
  );
  let offset = 0;
  w.deps.now = () => new Date(Date.now() + offset);
  const later = (ms = 61_000) => { offset += ms; };
  return { ...w, world, later, originHead };
}

const drive = (deps: DriverDeps, claim: Claim) => driveChain(deps, claim, () => false);
const refusals = (deps: DriverDeps) => {
  const db = openIndex(deps.paths, { readOnly: true });
  try { return (db.prepare("SELECT issue, payload FROM events WHERE kind = 'merge.refused' ORDER BY at, rowid").all() as { issue: number; payload: string }[]).map((r) => ({ issue: r.issue, ...JSON.parse(r.payload) })); } finally { db.close(); }
};
function moveMain(pair: ReturnType<typeof repoPair>, file = "other.txt"): void {
  writeFileSync(join(pair.repo, file), "main moved\n");
  git(pair.repo, "add", "-A");
  git(pair.repo, "commit", "-q", "-m", "main moves");
  git(pair.repo, "push", "-q", "origin", "main");
}

describe("driver: a refused merge on an unchanged head (spec 352)", () => {
  it("updates stale approved heads with a plain two-parent merge before any PUT (spec 403)", async () => {
    const t = await chain("feature.txt", 2);
    t.world.refuse = null;
    let c = t.claim;
    for (let i = 0; i < 10 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state.stage).toBe("merge");
    const head = t.originHead();
    moveMain(t.pair);
    const main = git(t.pair.origin, "rev-parse", "main").trim();
    c = (await step(t.deps, c)).claim;
    const after = t.originHead();
    expect(t.world.puts).toEqual([]);
    expect(git(c.worktree, "show", "-s", "--format=%P", after).trim()).toBe(`${head} ${main}`);
    expect(c.state).toMatchObject({ stage: "verify", pr: { head_sha: after }, approvals: null, mainUpdate: { approved_head: head, head: after, patch_unchanged: true } });
    c = await drive(t.deps, c);
    expect(c.state.stage).toBe("done");
    expect(t.world.puts).toEqual([after]);
    expect(t.adapter.ran.filter((r) => r.startsWith("review"))).toHaveLength(2);
  }, 120_000);
  it.each([["a plain", "feature.txt", 1, "body"], ["a sensitive", "backend/x/auth/y.txt", 2, "http"]] as const)(
    "%s PR waits without a review or a second PUT, keeps its approvals over a restart, and merges on a changed state", async (_name, file, reviews, refuse) => {
      const t = await chain(file, reviews);
      t.world.refuse = refuse;
      let c = await drive(t.deps, t.claim);
      const head = t.originHead();
      expect(c.state).toMatchObject({ stage: "verify", conflictRounds: 0, refusal: { phase: "waiting", count: 1 }, approvals: { head_sha: head, normal: true, security: reviews === 2 } });
      const ran = [...t.adapter.ran];
      expect(ran.filter((r) => r.startsWith("review"))).toHaveLength(reviews);
      expect(refusals(t.deps)).toEqual([{
        issue: 7, pr: 9, head_sha: head, main_sha: git(t.pair.origin, "rev-parse", "main").trim(), mergeable: true, mergeable_state: "blocked", source: "merge_api",
        message: refuse === "http" ? "Required status check is expected." : "Base branch was modified",
      }]);
      expect(c.state.history.join("\n")).toContain("merge: PR not mergeable");

      // An early step reads nothing; a due one finds nothing changed (the nullable `mergeable` alone does not count).
      const calls = t.gh.calls.length;
      expect((await step(t.deps, c)).status).toBe("waiting");
      expect(t.gh.calls.length).toBe(calls);
      t.later();
      c = (await readClaim(t.paths, 7))!;
      c = await drive(t.deps, c);
      expect(c.state.refusal).toMatchObject({ phase: "waiting", count: 1 });
      expect(t.world.puts).toHaveLength(1);
      expect(refusals(t.deps)).toHaveLength(1);

      t.world.mergeableState = "clean";
      t.world.refuse = null;
      t.later();
      c = await drive(t.deps, c);
      expect(c.state.stage).toBe("done");
      expect(t.world.puts).toEqual([head, head]);
      expect(t.adapter.ran).toEqual(ran);
    }, 120_000);

  it("a second refusal with the head unchanged goes to the fix; a precheck refusal makes no PUT", async () => {
    const t = await chain();
    let c = await drive(t.deps, t.claim);
    t.world.mergeable = false;
    t.world.mergeableState = "dirty";
    t.later();
    for (let i = 0; i < 6 && c.state.stage !== "fix"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state).toMatchObject({ stage: "fix", rescues: 1, approvals: null, refusal: null });
    expect(c.state.pendingFixInput).toContain("mergeable_state: dirty");
    expect(t.world.puts).toHaveLength(1);
    expect(refusals(t.deps)[1]).toMatchObject({ source: "precheck", message: null, mergeable: false, mergeable_state: "dirty" });
  }, 120_000);

  it("a moved main rebases the PR, and the new head is verified and reviewed again", async () => {
    const t = await chain("feature.txt", 2);
    let c = await drive(t.deps, t.claim);
    const head = t.originHead();
    moveMain(t.pair);
    t.world.refuse = null;
    t.later();
    c = await drive(t.deps, c);
    const after = t.originHead();
    expect(after).not.toBe(head);
    expect(c.state).toMatchObject({ stage: "done", conflictRounds: 1 });
    expect(t.adapter.ran.filter((r) => r.startsWith("review"))).toHaveLength(2);
    expect(t.world.puts).toEqual([head, after]);
  }, 120_000);

  it.each([["moves the head: the new head has its own clock", true], ["leaves the head: the old clock still runs", false]] as const)(
    "a rebase after a block, with the refusal past six hours, %s (AC-4, AC-5)", async (_name, moves) => {
      const t = await chain();
      let c = await drive(t.deps, t.claim);
      const head = t.originHead();
      t.world.mergeableState = "clean";
      t.later();
      c = (await step(t.deps, c)).claim;
      expect(c.state.refusal).toMatchObject({ phase: "retry", head_sha: head });

      // The retry's verify blocked; the block ends seven hours later.
      c = { ...c, state: { ...c.state, stage: "blocked", blocked: { on: { kind: "main_green", check: "test", main_sha: "0".repeat(40) }, since: null, check: null, main_sha: null, blocks: 1 } }, pendingEvent: { type: "unblocked", main_sha: "0".repeat(40) } };
      if (moves) moveMain(t.pair);
      t.world.pending = true;
      t.later(7 * 3_600_000);
      await t.deps.fetchOrigin();
      c = (await step(t.deps, c)).claim;
      const after = t.originHead();
      expect(after !== head).toBe(moves);
      expect(c.state).toMatchObject(moves
        ? { stage: "verify", pr: { head_sha: after }, approvals: null, refusal: null }
        : { stage: "verify", pr: { head_sha: head }, approvals: { head_sha: head }, refusal: { phase: "retry", head_sha: head } });
      expect((await readClaim(t.paths, 7))!.state).toEqual(c.state);
      const r = await step(t.deps, c);
      if (moves) {
        expect(r.status).toBe("waiting");
        expect(r.claim.state).toMatchObject({ stage: "verify", rescues: 0, refusal: null });
      } else expect(r.claim.state).toMatchObject({ stage: "fix", rescues: 1, refusal: null });
    }, 120_000);

  it("a conflicting main goes to the conflict fix", async () => {
    const t = await chain();
    let c = await drive(t.deps, t.claim);
    moveMain(t.pair, "feature.txt");
    t.later();
    for (let i = 0; i < 2; i++) c = (await step(t.deps, c)).claim;
    expect(c.state).toMatchObject({ stage: "fix", conflictPending: true, conflictRounds: 1, approvals: null, refusal: null });
  }, 120_000);

  it("ends the wait after six hours of running time, and finishes a PR merged meanwhile with no PUT", async () => {
    const t = await chain();
    const c = await drive(t.deps, t.claim);
    t.later(7 * 3_600_000);
    t.deps.host = { wakeCheck: async () => null, downtimeMs: () => 2 * 3_600_000 } as unknown as DriverDeps["host"];
    expect((await step(t.deps, c)).claim.state).toMatchObject({ stage: "verify", refusal: { phase: "waiting" } });
    t.deps.host = undefined;
    const fresh = (await readClaim(t.paths, 7))!;
    t.later();
    t.world.merged = true;
    const done = await drive(t.deps, fresh);
    expect(done.state.stage).toBe("done");
    expect(t.world.puts).toHaveLength(1);

    const u = await chain();
    const d = await drive(u.deps, u.claim);
    u.later(7 * 3_600_000);
    expect((await step(u.deps, d)).claim.state).toMatchObject({ stage: "fix", rescues: 1 });
  }, 120_000);

  it("a due refusal poll reads its downtime after the check has recorded the suspend (spec 505 AC-5)", async () => {
    const t = await chain();
    const c = await drive(t.deps, t.claim);
    t.later(7 * 3_600_000 + 2_000);
    // The suspend of two hours is in the log only once the check has run; a read before it would see none.
    let recorded = false;
    t.deps.host = { wakeCheck: async () => { recorded = true; return t.deps.now().getTime(); }, downtimeMs: () => (recorded ? 7_200_000 : 0) } as unknown as DriverDeps["host"];
    expect((await step(t.deps, c)).claim.state).toMatchObject({ stage: "verify", refusal: { phase: "waiting" } });
    expect(recorded).toBe(true);

    // The same step with a check that resolves null counts the sleep as running time: the six-hour ceiling applies.
    const u = await chain();
    const d = await drive(u.deps, u.claim);
    u.later(7 * 3_600_000 + 2_000);
    u.deps.host = { wakeCheck: async () => null, downtimeMs: () => 0 } as unknown as DriverDeps["host"];
    expect((await step(u.deps, d)).claim.state).toMatchObject({ stage: "fix", rescues: 1 });
  }, 120_000);

  it("a head pushed during a retry is bound before verify, and going back to the approved head revives nothing (AC-5)", async () => {
    const t = await chain("feature.txt", 3);
    let c = await drive(t.deps, t.claim);
    const head = t.originHead();
    t.world.mergeableState = "clean";
    t.world.refuse = null;
    t.later();
    c = (await step(t.deps, c)).claim;
    expect(c.state.refusal).toMatchObject({ phase: "retry" });

    git(t.pair.repo, "fetch", "-q", "origin", "issue-7");
    git(t.pair.repo, "checkout", "-q", "--detach", "origin/issue-7");
    writeFileSync(join(t.pair.repo, "feature.txt"), "pushed by hand\n");
    git(t.pair.repo, "commit", "-q", "-am", "external");
    git(t.pair.repo, "push", "-q", "origin", "HEAD:issue-7");
    git(t.pair.repo, "checkout", "-q", "main");
    const pushed = t.originHead();

    c = (await step(t.deps, c)).claim;
    expect(c.state).toMatchObject({ stage: "verify", approvals: null, refusal: null, pr: { head_sha: pushed } });
    git(t.pair.repo, "push", "-q", "-f", "origin", `${head}:refs/heads/issue-7`);
    const reviewsBefore = t.adapter.ran.filter((r) => r.startsWith("review")).length;
    c = await drive(t.deps, c);
    expect(c.state.stage).toBe("done");
    expect(t.adapter.ran.filter((r) => r.startsWith("review")).length).toBeGreaterThan(reviewsBefore);
    expect(t.world.puts).toEqual([head, head]);
  }, 120_000);

  /** A commit on `from` pushed by hand to the PR's branch (`push` false: built only). */
  function external(t: Awaited<ReturnType<typeof chain>>, from: string, files: Record<string, string>): string {
    git(t.pair.repo, "fetch", "-q", "origin", "issue-7");
    git(t.pair.repo, "checkout", "-q", "--detach", from);
    commitIn(t.pair.repo, files, "external");
    const sha = git(t.pair.repo, "rev-parse", "HEAD").trim();
    git(t.pair.repo, "push", "-q", "-f", "origin", "HEAD:issue-7");
    git(t.pair.repo, "checkout", "-q", "main");
    return sha;
  }
  const rewind = (t: Awaited<ReturnType<typeof chain>>, sha: string) => git(t.pair.repo, "push", "-q", "-f", "origin", `${sha}:refs/heads/issue-7`);

  it("a rewind the recovery rebase fetches drops the approvals, and pushing the approved head back revives nothing (AC-5)", async () => {
    const t = await chain("feature.txt", 3);
    let c = t.claim;
    while (c.state.refusal?.phase !== "recovering") c = (await step(t.deps, c)).claim;
    const head = t.originHead();
    const older = git(t.pair.origin, "rev-parse", `${head}~1`).trim();
    rewind(t, older);
    c = (await step(t.deps, c)).claim;
    expect(c.state).toMatchObject({ stage: "verify", approvals: null, refusal: null, pr: { head_sha: older } });
    rewind(t, head);
    const reviews = () => t.adapter.ran.filter((r) => r.startsWith("review")).length;
    const before = reviews();
    t.world.refuse = null;
    c = await drive(t.deps, c);
    expect(c.state.stage).toBe("done");
    expect(reviews()).toBe(before + 1);
  }, 120_000);

  it("verifies and reviews the rewound head's own tree, not the commits the rewind removed (AC-5)", async () => {
    const t = await chain("feature.txt", 3);
    let c = await drive(t.deps, t.claim);
    const approved = t.originHead();
    // N adds a file that H, built on N, takes back.
    const n = external(t, approved, { "extra.txt": "from N\n" });
    git(t.pair.repo, "checkout", "-q", "--detach", n);
    git(t.pair.repo, "rm", "-q", "extra.txt");
    git(t.pair.repo, "commit", "-q", "-m", "revert");
    const h = git(t.pair.repo, "rev-parse", "HEAD").trim();
    git(t.pair.repo, "push", "-q", "origin", "HEAD:issue-7");
    git(t.pair.repo, "checkout", "-q", "main");
    t.later();
    c = (await step(t.deps, c)).claim; // the poll sees H
    while (c.state.stage !== "review") c = (await step(t.deps, c)).claim;
    c = await drive(t.deps, c);
    expect(c.state.pr?.head_sha).toBe(h);
    rewind(t, n);
    t.world.mergeableState = "clean";
    t.later();
    c = (await step(t.deps, c)).claim; // the poll sees N
    expect(c.state).toMatchObject({ stage: "verify", approvals: null, pr: { head_sha: n } });
    c = (await step(t.deps, c)).claim;
    expect(git(c.worktree, "rev-parse", "HEAD").trim()).toBe(n);
  }, 120_000);

  it.each([["security", "backend/x/auth/y.txt", [approve, undefined, approve, approve]], ["normal", "feature.txt", [undefined, approve]]] as const)(
    "a %s review cut by a session limit is not resumed on a head pushed before the reset (AC-5)", async (pass, file, reviews) => {
      const t = await chain(file, [...reviews]);
      t.world.refuse = null;
      delete t.deps.stages.review.fallback;
      const runs: { profile: string | undefined; resume: StageRun["resume"]; prompt: string }[] = [];
      let cutting = false;
      const adapter = {
        ...t.adapter, quotaHarness: "claude" as const,
        buildCommand: (run: StageRun) => {
          if (run.stage === "review") runs.push({ profile: run.profile?.name, resume: run.resume, prompt: run.prompt });
          cutting = run.stage === "review" && runs.length === reviews.indexOf(undefined as never) + 1;
          return t.adapter.buildCommand(run);
        },
        judge: (...a: Parameters<typeof t.adapter.judge>) => cutting
          ? { outcome: "failed" as const, reason: "You've hit your session limit · resets 8:10am (Europe/Berlin)", apiErrorStatus: 429, finalText: null } : t.adapter.judge(...a),
      };
      t.deps.adapterFor = () => adapter;
      let c = await drive(t.deps, t.claim);
      expect(c.state).toMatchObject({ stage: "waiting", resumeStage: "review", securityPass: pass === "security", resumeSession: { harness: "fake", cut_run_id: expect.any(String) } });
      const cut = runs.length;

      const pushed = external(t, t.originHead(), { [file]: "pushed by hand\n" });
      t.later(25 * 3_600_000);
      while (c.state.pr?.head_sha !== pushed) c = (await step(t.deps, c)).claim;
      expect(c.state).toMatchObject({ stage: "verify", approvals: null, securityPass: false, resumeSession: null });
      expect((await readClaim(t.paths, 7))!.state.resumeSession).toBeNull();
      expect(runs).toHaveLength(cut);

      c = await drive(t.deps, c);
      expect(c.state.stage).toBe("done");
      const fresh = runs.slice(cut);
      expect(fresh.map((r) => r.resume)).toEqual(fresh.map(() => undefined));
      expect(fresh.map((r) => r.profile === "security")).toEqual(pass === "security" ? [false, true] : [false]);
      for (const r of fresh) {
        expect(r.prompt).toContain("You are the review stage of the panelator pipeline");
        expect(r.prompt).not.toContain("Continue review in work mode");
      }
      expect(t.world.puts).toEqual([pushed]);
    }, 120_000);
});
