import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import type { ChainState } from "../src/chain/types.ts";
import type { Claim } from "../src/state/claims.ts";
import type { Route } from "./helpers/mock-github.ts";
import { git, type repoPair } from "./helpers/repo-pair.ts";
import { ghRoutes, onSpec7, setup } from "./helpers/driver-harness.ts";

/** Spec 404 AC-1: what the driver reads on the issue track when a required check failed. */
describe("driver: an implementation PR's failed check is compared with main (spec 404)", () => {
  const failedRun = { id: 41, name: "test", status: "completed", conclusion: "failure", details_url: "https://github.com/o/r/actions/runs/500/job/600" };
  const PR_HEAD = "d".repeat(40);
  const mainSha = (pair: ReturnType<typeof repoPair>) => git(pair.repo, "rev-parse", "origin/main").trim();

  const world = async (track: "issue" | "spec", labels: "none" | "stops" | "fails") => {
    let pairRef: ReturnType<typeof repoPair> | null = null;
    const mainRequests: string[] = [];
    const routes = (sha: string): Route[] => [
      ...ghRoutes(sha, { prHead: PR_HEAD, headRef: track === "spec" ? "spec-7" : "issue-7", prs: { 9: { headRef: track === "spec" ? "spec-7" : "issue-7", head: PR_HEAD } }, issueLabels: labels === "stops" ? ["stops-pipeline"] : [] })
        .filter((r) => !/check-runs|rerequest/.test(String(r.path)) && !(labels === "fails" && r.method === "GET" && r.path instanceof RegExp && r.path.test("/repos/o/r/issues/7"))),
      ...(labels === "fails" ? [{ method: "GET", path: /^\/repos\/o\/r\/issues\/7$/, reply: () => ({ status: 500, body: { message: "boom" } }) } as Route] : []),
      {
        method: "GET", path: /^\/repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs$/,
        reply: (m) => { const runs = m[1] === mainSha(pairRef!) ? [{ ...failedRun, id: 77 }] : [failedRun];
          if (m[1] === mainSha(pairRef!)) mainRequests.push(m[1]); return { body: { total_count: runs.length, check_runs: runs } }; },
      },
      { method: "GET", path: /^\/repos\/o\/r\/actions\/jobs\/\d+\/logs$/, reply: () => ({ body: "FAIL x\n" }) },
    ];
    const w = await setup(() => ({}), (sha) => routes(sha), track === "spec" ? onSpec7 : undefined);
    pairRef = w.pair;
    const logs: Record<string, unknown>[] = [];
    w.deps.log = (rec) => { logs.push(rec); };
    // Spec 424 AC-4: the issue track's one re-run of the head is already spent: these cases are of the verify that follows it.
    const claim: Claim = { ...w.claim, state: { ...w.claim.state, stage: "verify", track, pr: { number: 9, head_sha: PR_HEAD }, checkReruns: { head: PR_HEAD, checks: ["test"] } } as ChainState };
    const r = await step(w.deps, claim);
    return { ...w, r, logs, mainReads: mainRequests };
  };

  it("AC-1: not labelled, main's checks are read and the failure on main blocks the chain", async () => {
    const w = await world("issue", "none");
    expect(w.mainReads.length).toBeGreaterThan(0);
    expect(w.r.status).toBe("ended");
  }, 60_000);

  it("AC-1: labelled stops-pipeline, main's checks are not read and the log says why", async () => {
    const w = await world("issue", "stops");
    expect(w.mainReads).toEqual([]);
    expect(w.logs).toContainEqual({ kind: "main-comparison-skipped", issue: 7, reason: "stops-pipeline" });
    expect(w.r.claim.state.stage).toBe("fix");
  }, 60_000);

  it("AC-1: labels that cannot be read never block: no read of main, nothing thrown, the log says why", async () => {
    const w = await world("issue", "fails");
    expect(w.mainReads).toEqual([]);
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "issue-labels-unknown", issue: 7 }));
    expect(w.r.claim.state.stage).toBe("fix");
  }, 60_000);

  it("AC-1: on the spec track no label is consulted, whatever the labels", async () => {
    const w = await world("spec", "stops");
    expect(w.logs.some((l) => l.kind === "main-comparison-skipped" || l.kind === "issue-labels-unknown")).toBe(false);
  }, 60_000);
});
