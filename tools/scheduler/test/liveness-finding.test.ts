import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { record } from "../src/events/store.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { writeClaim } from "../src/state/claims.ts";
import { routes, setup, serviceRecords } from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";

const unreadable = vi.hoisted(() => ({ on: false }));
vi.mock("../src/events/liveness.ts", async (orig) => {
  const m = await orig<typeof import("../src/events/liveness.ts")>();
  return { ...m, livenessReleases: (...a: Parameters<typeof m.livenessReleases>) => { if (unreadable.on) throw new Error("database disk image is malformed"); return m.livenessReleases(...a); } };
});

const queued = (paths: { findingsQueue: string }) => (existsSync(paths.findingsQueue) ? readFileSync(paths.findingsQueue, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

/** One idle claim for issue 7, released by the first tick; `prior` is an earlier release recorded in the store. */
async function release(prior: { at: string; issue: number } | null, broken = false) {
  unreadable.on = broken;
  const h = await setup(routes([]));
  const wt = join(h.pair.worktrees, "issue-7");
  git(h.pair.repo, "worktree", "add", "-q", "-B", "issue-7", wt, "origin/main");
  await writeClaim(h.paths, { issue: 7, state: { ...initialChainState(7), stage: "verify" }, worktree: wt, started_at: "2026-10-12T00:00:00Z", last_activity_at: "2026-10-12T09:00:00Z", run_id: null });
  if (prior) await record(h.paths, "chain.transition", new Date(prior.at), { from: "implement", to: "released", event: "liveness_expired", attempt: 0, fixes: 0, track: "issue", rescue: false }, { issue: prior.issue });
  h.setNow(new Date("2026-10-12T12:30:00Z"));
  const errors: Record<string, unknown>[] = [];
  h.deps.log = (line) => errors.push(line);
  const t = await h.s.tick();
  return { h, t, errors };
}

describe("spec 282 AC-4: a liveness release that recurs is a finding", () => {
  it("one release in the window files nothing", async () => {
    const { h, t } = await release(null);
    expect(t.released).toEqual([7]);
    expect(queued(h.paths)).toEqual([]);
  }, 30_000);

  it("a second release within 7 days files one finding naming both", async () => {
    const { h } = await release({ at: "2026-10-09T12:00:00Z", issue: 3 });
    const f = queued(h.paths);
    expect(f).toHaveLength(1);
    expect(f[0].finding).toMatchObject({ what: "claims were released by liveness 2 times in 7 days", where: "tools/scheduler/src/service/loop.ts (liveness)", noticed_how: "liveness release of issue #7" });
    expect(f[0].finding.stops_pipeline).toBeUndefined();
    expect(f[0].finding.evidence).toContain("2026-10-09T12:00:00.000Z issue #3 released from implement");
    expect(f[0].finding.evidence).toContain("2026-10-12T12:30:00.000Z issue #7 released from verify");
    expect(f[0].finding.evidence).toContain('"kind":"liveness-released"');
    expect(f[0]).toMatchObject({ issue: 7, stage: "fix", run_id: "liveness", timestamp: "2026-10-12T12:30:00.000Z" });
  }, 30_000);

  it("a second release 8 days later files nothing", async () => {
    const { h } = await release({ at: "2026-10-04T11:00:00Z", issue: 3 });
    expect(queued(h.paths)).toEqual([]);
  }, 30_000);

  it("an unreadable event store: the release is complete, no finding, the error logged", async () => {
    const { h, t, errors } = await release({ at: "2026-10-09T12:00:00Z", issue: 3 }, true);
    unreadable.on = false;
    expect(errors).toContainEqual({ kind: "error", error: "liveness finding: database disk image is malformed" });
    expect(t.released).toEqual([7]);
    expect(queued(h.paths)).toEqual([]);
    expect(serviceRecords(h.paths).filter((r) => r.kind === "liveness-released")).toHaveLength(1);
    expect(h.gh.calls.find((c) => c.method === "DELETE" && c.url.endsWith("/labels/in-progress"))).toBeTruthy();
  }, 30_000);
});
