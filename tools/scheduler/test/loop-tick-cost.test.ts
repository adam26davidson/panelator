import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listBlocked, writeBlocked } from "../src/state/blocked.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import { git } from "./helpers/repo-pair.ts";
import { FUTURE, issue, pausedState, record, routes, setup, waiting, writeWaiting, type Harness } from "./helpers/loop-harness.ts";

// Spec 343: a tick reads a timeline only where an issue's label events decide something.

const timelines = (h: Harness) => h.gh.calls.filter((c) => c.url.includes("/timeline")).map((c) => Number(/issues\/(\d+)\//.exec(c.url)![1]));
const listings = (h: Harness) => h.gh.calls.filter((c) => c.url.startsWith("/repos/o/r/issues?")).length;

describe("a waiting question or block costs no timelines (spec 343 AC-2)", () => {
  const many = () => [waiting(), ...Array.from({ length: 29 }, (_, i) => ({ ...issue(1), number: 100 + i }))];
  /** One slot, held by a postponed claim, so no tick computes the shortlist. */
  async function full() {
    const h = await setup(routes(many()), 1);
    await writeWaiting(h, 5, FUTURE);
    return h;
  }

  it("with a paused question that stays unanswered", async () => {
    const h = await full();
    await writePaused(h.paths, record());
    for (let tick = 0; tick < 2; tick++) await h.s.tick();
    expect(listings(h)).toBe(2);
    expect(timelines(h)).toEqual([]);
    expect(await listPaused(h.paths)).toMatchObject([{ issue: 7, phase: "paused", answer: null }]);
    expect(h.gh.unmatched).toEqual([]);
  }, 30_000);

  it("with a blocked record whose condition does not hold", async () => {
    const h = await full();
    const main_sha = git(h.pair.repo, "rev-parse", "origin/main").trim();
    await writeBlocked(h.paths, {
      issue: 7, state: { ...pausedState(), stage: "verify", question: undefined }, worktree: join(h.pair.worktrees, "issue-7"), since: "2026-10-12T11:00:00Z",
      condition: { kind: "paths", paths: ["elsewhere.txt"], main_sha, source: "gate" }, pr: { number: 8, head_sha: "f".repeat(40) }, last_check: null,
    });
    for (let tick = 0; tick < 2; tick++) await h.s.tick();
    expect(listings(h)).toBe(2);
    expect(timelines(h)).toEqual([]);
    expect(await listBlocked(h.paths)).toMatchObject([{ issue: 7 }]);
    expect(h.gh.unmatched).toEqual([]);
  }, 30_000);
});
