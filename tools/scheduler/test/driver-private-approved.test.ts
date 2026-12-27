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


describe("driver: a private chain's approved implementation merges nothing (spec 558 AC-14)", () => {
  it("runs both reviews on a plain diff, records awaiting_landing, makes no merge request and logs once", async () => {
    const t = await chain("feature.txt", 2);
    t.world.refuse = null;
    let c: Claim = { ...t.claim, state: { ...t.claim.state, privateLane: true, advisoryId: "GHSA-aaaa-bbbb-cccc" } };
    const logs: Record<string, unknown>[] = [];
    const log = t.deps.log;
    t.deps.log = (r: Record<string, unknown>) => { logs.push(r); log(r as never); };
    for (let i = 0; i < 12 && c.state.stage !== "merge"; i++) c = (await step(t.deps, c)).claim;
    expect(c.state.stage).toBe("merge");
    expect(t.adapter.ran.filter((r) => r.startsWith("review"))).toHaveLength(2);
    for (let i = 0; i < 3; i++) c = (await step(t.deps, c)).claim;
    expect(t.world.puts).toEqual([]);
    expect(c.state.stage).toBe("merge");
    expect(c.state.awaiting_landing).toMatchObject({ pr: 9, head_sha: t.originHead() });
    expect(c.state.awaiting_landing?.tree).toMatch(/^[0-9a-f]{40}$/);
    expect(logs.filter((l) => l.kind === "private-fix-approved")).toHaveLength(1);
  }, 120_000);
});
