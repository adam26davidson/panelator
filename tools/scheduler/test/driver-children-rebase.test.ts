import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { Claim } from "../src/state/claims.ts";
import { type Route } from "./helpers/mock-github.ts";
import { git, repoPair, withTopDesign } from "./helpers/repo-pair.ts";
import { approve, at, commitIn, ghRoutes, head, plan, setup, spec } from "./helpers/driver-harness.ts";

/** Spec 201 AC-4, AC-5: a conflict made only of Children appends is resolved during the driver's rebase and goes to no fix. */
describe("driver: Children appends merge during the rebase (spec 201)", () => {
  const DESIGN = "docs/delivery-system-design.md";
  const design = (children: string) => `# Delivery\n\n## Children\n\n- [spec 100](specs/100/spec.md)\n${children}`;
  const files = { ...withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md"), [DESIGN]: design("") };
  /** The PR branch `branch` on origin appends spec 102's bullet; main appends spec 101's. */
  const childrenAppends = (branch: string) => (pair: ReturnType<typeof repoPair>, wt: string) => {
    if (branch !== "issue-7") git(wt, "checkout", "-q", "-b", branch);
    commitIn(wt, { [DESIGN]: design("- [spec 102](specs/102/spec.md)\n") }, "spec 102 bullet");
    git(wt, "push", "-q", "-u", "origin", branch);
    writeFileSync(join(pair.repo, DESIGN), design("- [spec 101](specs/101/spec.md)\n"));
    git(pair.repo, "commit", "-q", "-am", "spec 101 bullet");
    git(pair.repo, "push", "-q", "origin", "main");
  };
  const both = design("- [spec 101](specs/101/spec.md)\n- [spec 102](specs/102/spec.md)\n");

  it("review runs on the resolved rebase: no rebase_conflict, no fix, and the resolution is logged (AC-4)", async () => {
    const { deps, claim, adapter, sha } = await setup(() => ({ review: [approve] }), undefined, childrenAppends("issue-7"), files);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const r = await step(deps, at(claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: sha } }));
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(adapter.ran).toEqual(["review:claude-fable-5-2"]);
    // The design file is a sensitive path, so the approved review goes on to its security pass: not to a fix.
    expect(r.claim.state).toMatchObject({ stage: "review", securityPass: true, fixes: 0, conflictPending: false, conflictRounds: 0, history: [] });
    expect(logs).toContainEqual({ kind: "rebase-children-resolved", issue: 7, stage: "review", paths: [DESIGN] });
    expect(readFileSync(join(claim.worktree, DESIGN), "utf8")).toBe(both);
  }, 60_000);

  it("verify's rebase_push pushes the resolved head with a lease and binds it as the PR's head (AC-4, spec 097 AC-2)", async () => {
    const routes = (sha: string): Route[] => [
      {
        method: "GET", path: /^\/repos\/o\/r\/pulls\/9$/,
        reply: () => ({ body: { number: 9, user: { login: "panelator-pipeline[bot]" }, base: { ref: "main" }, head: { ref: "spec-7", sha }, html_url: "u", body: "", mergeable: false, mergeable_state: "dirty", merged: false, state: "open" } }),
      },
      ...ghRoutes(sha, { headRef: "spec-7", checks: [], prs: { 9: { headRef: "spec-7" } } }),
    ];
    const { deps, claim, pair, adapter } = await setup(() => ({}), routes, childrenAppends("spec-7"), files);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const before = head(claim.worktree);
    const verifying: Claim = at(claim, { stage: "verify", track: "spec", pr: { number: 9, head_sha: before }, pendingSince: new Date(Date.now() - 3_600_000).toISOString() });
    const r = await step(deps, verifying);
    const pushed = git(pair.origin, "rev-parse", "spec-7").trim();
    expect(pushed).not.toBe(before);
    expect(git(pair.origin, "merge-base", "--is-ancestor", git(pair.origin, "rev-parse", "main").trim(), "spec-7")).toBe("");
    expect(git(pair.origin, "show", `spec-7:${DESIGN}`)).toBe(both);
    expect(r.claim.pendingEvent).toBeUndefined();
    expect(r.claim.state).toMatchObject({ stage: "verify", pr: { number: 9, head_sha: pushed }, pendingSince: null, fixes: 0 });
    expect(logs).toContainEqual({ kind: "rebase-children-resolved", issue: 7, stage: "verify", paths: [DESIGN] });
    expect(logs.find((l) => l.kind === "rebase-conflict-on-resume")).toBeUndefined();
    expect(adapter.ran).toEqual([]);
  }, 60_000);

  it("a pending conflict that has become resolvable is gone: no agent runs and the rebase is reset (AC-5)", async () => {
    const { deps, claim, adapter, sha } = await setup(() => ({}), undefined, childrenAppends("issue-7"), files);
    const logs: Record<string, unknown>[] = [];
    deps.log = (r) => { logs.push(r); };
    const r = await step(deps, at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, conflictPending: true, pendingFixInput: "stale" }));
    expect(adapter.ran).toEqual([]);
    expect(r.claim.state).toMatchObject({ stage: "verify", conflictPending: false });
    expect(head(claim.worktree)).toBe(sha);
    expect(logs).toContainEqual({ kind: "conflict-gone", issue: 7, head: sha });
  }, 60_000);
});
