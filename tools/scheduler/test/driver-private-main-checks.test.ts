import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { step } from "../src/chain/driver.ts";
import type { Claim } from "../src/state/claims.ts";
import { ghRoutes, impl, setup, spec, commitIn } from "./helpers/driver-harness.ts";
import { git, type repoPair, withTopDesign } from "./helpers/repo-pair.ts";

// Spec 558 AC-5: a failing pull request of the private lane is compared with the checks of the public commit lane.json
// records as last pushed, never with the private main's own (cancelled) runs.

async function chain() {
  let pair!: ReturnType<typeof repoPair>;
  const checkShas: string[] = [];
  const originHead = () => git(pair.origin, "rev-parse", "issue-7").trim();
  const w = await setup(
    () => ({ plan: [{ verdict: "ready", domain: "backend", tasks: [{ id: "T1", description: "d", files: ["feature.txt"] }] }], implement: [(run: StageRun) => {
      commitIn(run.worktree, { "feature.txt": "work\n" }, "work");
      git(run.worktree, "push", "-q", "-u", "origin", "issue-7");
      return impl(git(run.worktree, "rev-parse", "HEAD").trim());
    }], fix: [], review: [] }),
    (sha) => [
      { method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/, reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "issue-7", sha: originHead() }, html_url: "u", body: "", mergeable: true, mergeable_state: "blocked", merged: false, state: "open" } }) },
      { method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/, reply: (m) => {
        checkShas.push(m[1]!);
        return { body: { total_count: 1, check_runs: [{ id: 1, name: "test", status: "completed", conclusion: "failure", details_url: "https://github.com/o/r/actions/runs/5/job/1" }] } };
      } },
      ...ghRoutes(sha),
    ],
    (p) => { pair = p; },
    withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec.replace("- `schemas/thing.json`", "- `feature.txt`") }, "specs/010-thing/spec.md"),
  );
  return { ...w, checkShas, originHead };
}

async function toVerify(t: Awaited<ReturnType<typeof chain>>, pushed: string | null) {
  const publicReads: string[] = [];
  t.deps.publicMainChecks = {
    sha: async () => pushed,
    gh: { checks: async (sha: string) => { publicReads.push(sha); return { status: "passed", failed: [], runs: [{ id: 2, name: "test", status: "completed", conclusion: "success", completed_at: new Date().toISOString(), details_url: null }] } as never; } },
  };
  const logs: Record<string, unknown>[] = [];
  const log = t.deps.log;
  t.deps.log = (r: Record<string, unknown>) => { logs.push(r); log(r as never); };
  let offset = 0;
  t.deps.now = () => new Date(Date.now() + offset);
  let c: Claim = { ...t.claim, state: { ...t.claim.state, privateLane: true, advisoryId: "GHSA-aaaa-bbbb-cccc" } };
  for (let i = 0; i < 12 && publicReads.length === 0 && !logs.some((l) => l.kind === "main-checks-unknown"); i++) { offset += 61_000; if (c.state.stage === "verify") t.deps.lane = "private"; c = (await step(t.deps, c)).claim; }
  return { publicReads, logs };
}

describe("driver: the private lane's main checks (spec 558 AC-5)", () => {
  it("compares a failing private pull request with the recorded public commit's checks", async () => {
    const t = await chain();
    const r = await toVerify(t, "c".repeat(40));
    expect(r.publicReads).toEqual(["c".repeat(40)]);
    // The private client read the pull request's head only, never the private main's.
    const privMain = git(t.deps.repoDir, "rev-parse", "origin/main").trim();
    expect(t.checkShas).not.toContain(privMain);
  }, 120_000);

  it("reads no main checks when lane.json records no public commit, and never falls back to the private main", async () => {
    const t = await chain();
    const r = await toVerify(t, null);
    expect(r.publicReads).toEqual([]);
    expect(r.logs.some((l) => l.kind === "main-checks-unknown")).toBe(true);
    const privMain = git(t.deps.repoDir, "rev-parse", "origin/main").trim();
    expect(t.checkShas).not.toContain(privMain);
  }, 120_000);
});
