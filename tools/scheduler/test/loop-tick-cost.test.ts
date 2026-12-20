import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { openIndex } from "../src/events/index.ts";
import { GitHubClient } from "../src/github/client.ts";
import { listBlocked, writeBlocked } from "../src/state/blocked.ts";
import { listClaims } from "../src/state/claims.ts";
import { listPaused, writePaused } from "../src/state/paused.ts";
import { git } from "./helpers/repo-pair.ts";
import type { Route } from "./helpers/mock-github.ts";
import { BOT_LOGIN, FUTURE, ME, issue, pausedState, record, routes, serviceRecords, setup, waiting, writeWaiting, type Harness } from "./helpers/loop-harness.ts";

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

describe("the shortlist reads a timeline only where it decides something (spec 343 AC-3, AC-4)", () => {
  const STRANGER = { login: "stranger", type: "User" };
  const at = (h: number) => `2026-10-01T0${h}:00:00Z`;
  const labeled = (actor: string, h: number, event = "labeled") => ({ event, label: { name: "validated" }, actor: { login: actor }, created_at: at(h) });
  const EVENTS: Record<number, unknown[]> = {
    1: [labeled(BOT_LOGIN, 1)],
    2: [labeled(BOT_LOGIN, 2)],
    3: [labeled(ME, 3), labeled(ME, 4, "unlabeled"), labeled(ME, 5)],
    4: [labeled(ME, 1), labeled(ME, 2, "unlabeled"), labeled("stranger", 3)],
  };
  const other = (n: number, labels?: string[]) => ({ ...issue(n, labels), user: STRANGER });
  const listed = () => [
    issue(1), // App, newly eligible
    issue(2), // App, already marked
    other(3), // validated last added by the maintainer
    other(4), // validated last added by someone else
    other(5, ["class:product"]), // without the label
    other(6, ["validated", "class:product", "needs-decision"]),
    { ...other(7), assignees: [{ login: "someone" }] },
    issue(8, ["class:product"]), // App, without the label
  ];

  async function world(slots = 1) {
    const broken = new Set<number>();
    const route: Route = {
      method: "GET", path: /^\/repos\/o\/r\/issues\/(\d+)\/timeline$/,
      reply: (m) => (broken.has(Number(m[1])) ? { status: 500, body: { message: "boom" } } : { body: EVENTS[Number(m[1])] ?? [] }),
    };
    const h = await setup([route, ...routes(listed())], slots);
    // No retry plugin, so a 500 is one request.
    h.deps.gh = new GitHubClient(new Octokit({ auth: "x", retry: { enabled: false }, throttle: { enabled: false }, request: { fetch: h.gh.fetch } }), "o/r", { settleDelaysMs: [0, 0, 0] });
    await writeFile(h.paths.eligibleMarks, "[2]");
    return { ...h, broken };
  }
  const eligible = (h: Harness) => {
    const db = openIndex(h.paths);
    const rows = db.prepare("SELECT issue, payload FROM events WHERE kind = 'issue.eligible' ORDER BY issue").all() as { issue: number; payload: string }[];
    db.close();
    return rows.map((r) => [r.issue, (JSON.parse(r.payload) as { validated_at: string | null }).validated_at]);
  };
  const marks = async (h: Harness) => JSON.parse(await readFile(h.paths.eligibleMarks, "utf8")) as number[];
  const drain = (h: Harness) => { const out = timelines(h).sort((a, b) => a - b); h.gh.calls.length = 0; return out; };

  it("reads each needed timeline once, and none for a marked App issue on a later tick (AC-3)", async () => {
    const h = await world();
    const first = await h.s.tick();
    expect(first).toMatchObject({ eligible: 3, claimed: [1], errors: [] });
    // 1: recorded; 3, 4: authority. 2 is marked, 5 and 8 lack the label, 6 and 7 are dropped before the gate.
    expect(drain(h)).toEqual([1, 3, 4]);
    expect(eligible(h)).toEqual([[1, at(1)], [3, at(3)]]);
    expect((await marks(h)).sort()).toEqual([2, 3]);

    h.deps.cfg.slots = 2;
    const second = await h.s.tick();
    expect(second).toMatchObject({ eligible: 2, claimed: [2], errors: [] });
    expect(drain(h)).toEqual([3, 4]);
    expect(eligible(h)).toEqual([[1, at(1)], [3, at(3)]]);
  }, 30_000);

  for (const [phase, issueNumber] of [["before the gates", 3], ["before issue.eligible", 1]] as const) {
    it(`claims nothing and records nothing when a read ${phase} fails, then tries again (AC-4)`, async () => {
      const h = await world();
      h.allowErrors(/^label events \d+: /);
      h.broken.add(issueNumber);
      const failed = await h.s.tick();
      expect(failed.claimed).toEqual([]);
      expect(failed.errors).toEqual([expect.stringMatching(new RegExp(`^label events ${issueNumber}: boom`))]);
      expect(timelines(h).filter((n) => n === issueNumber)).toHaveLength(1);
      expect(eligible(h)).toEqual([]);
      expect(await readFile(h.paths.eligibleMarks, "utf8")).toBe("[2]");
      expect(await listClaims(h.paths)).toEqual([]);
      // The rest of the tick goes on.
      expect(serviceRecords(h.paths).filter((r) => r.kind === "tick")).toHaveLength(1);

      h.broken.clear();
      expect(await h.s.tick()).toMatchObject({ claimed: [1], errors: [] });
      expect(eligible(h)).toEqual([[1, at(1)], [3, at(3)]]);
    }, 30_000);
  }
});
