import { describe, expect, it, vi } from "vitest";
import { step } from "../src/chain/driver.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import type { ChainState } from "../src/chain/types.ts";
import type { Harness } from "./helpers/loop-harness.ts";
import { holdingDrive, issue, routes, settled, setup } from "./helpers/loop-harness.ts";
import { git } from "./helpers/repo-pair.ts";
import { stackedRepo } from "./helpers/stacked-repo.ts";

// Spec 482 AC-3: a stacked claim that got no driver step in a tick is checked by the tick.
const prRead = { method: "GET" as const, path: /^\/repos\/o\/r\/pulls\/(\d+)$/, reply: (m: RegExpExecArray) => ({ body: { number: Number(m[1]), head: { ref: `issue-${m[1]}`, sha: "0".repeat(40) }, base: { ref: "main" }, state: "open", merged: false, draft: false, mergeable: true, mergeable_state: "clean", html_url: "u", body: "", user: { login: "x" } } }) };

type H = Harness;
/** A stacked claim of issue `n` on a worktree of its own, its branch pushed; the claim is written in `state`'s stage. */
async function stackedClaim(h: H, n: number, over: Partial<ChainState>, pr = 9, stackOver: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const wt = await ensureWorktree(h.pair.repo, h.pair.worktrees, n);
  const s = stackedRepo(wt.path, { [`holder${n}.txt`]: "h\n" }, { [`own${n}.txt`]: "own\n" });
  git(wt.path, "branch", "-q", "-m", "holder-branch", `holder-${n}`);
  git(wt.path, "push", "-q", "-u", "origin", `HEAD:refs/heads/issue-${n}`);
  const now = h.deps.now();
  const since = new Date(now.getTime() - 60_000).toISOString();
  const stack = { ...s.stack, pr, ...stackOver };
  await writeClaim(h.paths, {
    issue: n, worktree: wt.path, started_at: since, last_activity_at: now.toISOString(), run_id: null, ...extra,
    state: { ...initialChainState(n), pr: { number: pr, head_sha: s.H }, stack, stackKept: null, mergeHold: { pr, head: s.H, since }, ...over },
  });
  return { s, since, now };
}
const originHead = (h: H, n: number) => git(h.pair.origin, "rev-parse", `refs/heads/issue-${n}`).trim();
const waitingReview = (h: H): Partial<ChainState> => ({ stage: "waiting", resumeStage: "review", postponedUntil: new Date(h.deps.now().getTime() + 3600_000).toISOString() });

describe("the tick checks a stacked claim that waits (spec 482 AC-3)", () => {
  it("undoes the stack of a claim in a postponed wait whose claim ahead is not on the path", async () => {
    const { drive } = holdingDrive();
    const h = await setup([prRead, ...routes([issue(7)])], 1, drive);
    const { s } = await stackedClaim(h, 7, waitingReview(h));
    await h.s.tick();
    expect(originHead(h, 7)).toBe(s.before);
    expect((await readClaim(h.paths, 7))?.state).toMatchObject({ stack: null, pr: { head_sha: s.before }, mergeHold: null });
  }, 60_000);

  it("undoes the stack of a claim at review that waits for a running slot", async () => {
    const { drive, st } = holdingDrive();
    const h = await setup([prRead, ...routes([issue(5), issue(7)])], 1, drive);
    const t = h.deps.now().toISOString();
    await writeClaim(h.paths, { issue: 5, state: { ...initialChainState(5), stage: "implement" }, worktree: "/w/5", started_at: "2026-10-01T00:00:00Z", last_activity_at: t, run_id: null });
    const { s } = await stackedClaim(h, 7, { stage: "review" });
    await h.s.tick();
    expect(st.started).not.toContain(7);
    expect(originHead(h, 7)).toBe(s.before);
    expect((await readClaim(h.paths, 7))?.state).toMatchObject({ stack: null, pr: { head_sha: s.before } });
    st.release();
  }, 60_000);

  it("undoes the stack of a claim in a transient outage", async () => {
    const { drive } = holdingDrive();
    const h = await setup([prRead, ...routes([issue(7)])], 1, drive);
    const now = h.deps.now();
    const outage = { since: now.toISOString(), count: 1, last: "EAI_AGAIN", retry_at: new Date(now.getTime() + 3600_000).toISOString(), alarmed: false };
    const { s } = await stackedClaim(h, 7, { stage: "merge" }, 9, {}, { outage });
    await h.s.tick();
    expect(originHead(h, 7)).toBe(s.before);
    expect((await readClaim(h.paths, 7))?.state).toMatchObject({ stack: null, pr: { head_sha: s.before } });
  }, 60_000);

  it("undoes a train of three down to the holder within two ticks", async () => {
    const { drive } = holdingDrive();
    const h = await setup([prRead, ...routes([issue(7), issue(11)])], 1, drive);
    // 7 is stacked on a claim that is gone (its pull request 8 is open); 11 is stacked on 7.
    const a = await stackedClaim(h, 7, waitingReview(h), 9, { base_pr: 8, base_issue: 3 });
    const b = await stackedClaim(h, 11, waitingReview(h), 10, { base_pr: 9, base_issue: 7, base: a.s.H });
    await h.s.tick();
    await h.s.tick();
    expect(originHead(h, 7)).toBe(a.s.before);
    expect(originHead(h, 11)).toBe(b.s.before);
    for (const n of [7, 11]) expect((await readClaim(h.paths, n))?.state).toMatchObject({ stack: null, mergeHold: null });
  }, 60_000);

  it("observes a pending stack locally during backoff and lets each due retry fail only once without moving its anchor early", async () => {
    let runs = 0;
    const h = await setup(routes([issue(7)]), 1, async (d, c) => {
      runs++;
      return (await step(d, c)).claim;
    });
    const anchor = h.deps.now();
    const message = "pending stack lookup failed";
    const pendingEvent = { type: "chain_error", error: "earlier failure" };
    const { s } = await stackedClaim(h, 7, { stage: "review", mergeHold: null, chainFailures: { count: 3, last: message } }, 9, {}, { pendingEvent });
    const remote = vi.spyOn(h.deps.gh, "pullRequest").mockRejectedValue(new Error(message));
    const log = vi.spyOn(h.deps, "log");
    for (const seconds of [0, 5, 30, 59]) {
      h.setNow(new Date(anchor.getTime() + seconds * 1000));
      await h.s.tick();
      await settled(h.s);
      expect((await readClaim(h.paths, 7))).toMatchObject({ pendingEvent, last_activity_at: anchor.toISOString(), state: { chainFailures: { count: 3, last: message } } });
      expect(originHead(h, 7)).toBe(s.H);
    }
    expect(remote).not.toHaveBeenCalled();
    expect(runs).toBe(0);
    expect(log).toHaveBeenCalledWith({ kind: "stack-check-deferred", issue: 7, reason: "left" });
    for (const [seconds, count] of [[60, 4], [61, 4], [120, 4], [179, 4], [180, 5]]) {
      h.setNow(new Date(anchor.getTime() + seconds * 1000));
      await h.s.tick();
      await settled(h.s);
      const after = await readClaim(h.paths, 7);
      expect(after?.state.chainFailures?.count).toBe(count);
      expect(after?.last_activity_at).toBe(new Date(anchor.getTime() + (seconds < 180 ? 60 : 180) * 1000).toISOString());
      expect(after?.pendingEvent).toEqual(pendingEvent);
    }
    expect(runs).toBe(2);
    expect(remote).toHaveBeenCalledTimes(2);
  }, 60_000);
});
