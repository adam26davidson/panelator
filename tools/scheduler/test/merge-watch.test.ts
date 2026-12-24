import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Octokit } from "octokit";
import { describe, expect, it } from "vitest";
import { issueMergeClass } from "../src/chain/driver.ts";
import { defaultConfigPath, loadConfig } from "../src/config.ts";
import { GitHubClient } from "../src/github/client.ts";
import { mockGitHub } from "./helpers/mock-github.ts";
import { issueOfPr, watchMerges, type MergeWatchDeps } from "../src/events/merge-watch.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { openIndex } from "../src/events/index.ts";
import { record } from "../src/events/store.ts";
import type { ClosedPullRequest } from "../src/github/types.ts";
import { writeClaim, type Claim } from "../src/state/claims.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

const BOT = "panelator-pipeline[bot]";
const closed = (number: number, merged_at: string | null, head_ref = "fix/x", body = ""): ClosedPullRequest => ({ number, head_ref, body, merged_at });

async function world(list: ClosedPullRequest[], by: Record<number, string> = {}) {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "mwatch-")));
  await ensureStateDirs(paths);
  const calls: string[] = [];
  const emitted: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  let head = "h1";
  let now = "2026-12-14T10:00:00.000Z";
  let fail = false;
  const rejects = new Map<number, unknown>();
  const classified: number[] = [];
  const deps: MergeWatchDeps = {
    paths, head: () => head, now: () => new Date(now), botLogin: BOT, log: (r) => logs.push(r),
    gh: {
      closedPullRequests: async () => { calls.push("list"); if (fail) throw new Error("boom"); return list; },
      pullRequest: async (n: number) => { calls.push(`pr ${n}`); return { number: n, head_sha: `sha${n}`, merged_by: by[n] ?? null } as never; },
    },
    classify: async (issue) => { classified.push(issue); if (rejects.has(issue)) throw rejects.get(issue); return { cls: issue === 42 ? "feature" : "debt", work: issue === 42 ? "product" : "system" } as const; },
    emitEvent: async (event, payload) => { if (event === "merge") emitted.push(payload); },
  };
  const stored = () => {
    const db = openIndex(paths, { readOnly: true });
    try { return (db.prepare("SELECT issue, at, payload FROM events WHERE kind = 'merge' ORDER BY rowid").all() as { issue: number | null; at: string; payload: string }[]).map((r) => ({ ...r, payload: JSON.parse(r.payload) })); } finally { db.close(); }
  };
  return { deps, calls, emitted, logs, stored, setHead: (h: string) => { head = h; }, setFail: (f: boolean) => { fail = f; }, classified, rejectIssue: (n: number, e: unknown) => { rejects.set(n, e); }, answerIssue: (n: number) => { rejects.delete(n); } };
}

describe("watchMerges (spec 253 AC-5)", () => {
  it("records only PR 900 of the example, calls GitHub only on a new head, and records nothing twice", async () => {
    const w = await world(
      [closed(900, "2026-12-14T10:05:00.000Z", "fix/x", "Refs #42"), closed(901, "2026-12-14T10:06:00.000Z", "issue-9"), closed(902, null), closed(899, "2026-12-14T09:50:00.000Z")],
      { 900: "adam26davidson", 901: BOT, 899: "adam26davidson" },
    );
    expect(await watchMerges(w.deps)).toBe(0);
    expect(existsSync(w.deps.paths.mergeWatch)).toBe(true);
    expect(JSON.parse(readFileSync(w.deps.paths.mergeWatch, "utf8"))).toEqual({ since: "2026-12-14T10:00:00.000Z", head: "h1" });
    expect(w.calls).toEqual([]);
    expect(await watchMerges(w.deps)).toBe(0);
    expect(w.calls).toEqual([]);
    w.setHead("h2");
    expect(await watchMerges(w.deps)).toBe(1);
    expect(w.stored()).toEqual([{ issue: 42, at: "2026-12-14T10:05:00.000Z", payload: { issue: 42, pr: 900, cls: "feature", work: "product", pr_type: "outside", merged_by: "adam26davidson", at: "2026-12-14T10:05:00.000Z" } }]);
    expect(w.emitted).toEqual([{ issue: 42, pr: 900, sha: "sha900" }]);
    expect(w.calls).toEqual(["list", "pr 900", "pr 901"]);
    expect(existsSync(join(w.deps.paths.root, "merges.jsonl"))).toBe(false);
    const n = w.calls.length;
    w.setHead("h2");
    await watchMerges(w.deps);
    expect(w.calls.length).toBe(n);
    w.setHead("h3");
    expect(await watchMerges(w.deps)).toBe(0);
    expect(w.stored()).toHaveLength(1);
  });

  it("records an outside merge with no issue as none/system with no envelope issue", async () => {
    const w = await world([closed(910, "2026-12-14T10:30:00.000Z")], { 910: "adam26davidson" });
    await watchMerges(w.deps);
    w.setHead("h2");
    await watchMerges(w.deps);
    expect(w.stored()).toEqual([expect.objectContaining({ issue: null, payload: expect.objectContaining({ issue: null, pr: 910, cls: "none", work: "system", pr_type: "outside" }) })]);
  });

  it("a failed list call records nothing, keeps the head and logs merge-watch-failed; the next tick tries again", async () => {
    const w = await world([closed(900, "2026-12-14T10:05:00.000Z", "fix/x", "Closes #42")], { 900: "adam26davidson" });
    await watchMerges(w.deps);
    w.setHead("h2");
    w.setFail(true);
    expect(await watchMerges(w.deps)).toBe(0);
    expect(w.logs).toEqual([expect.objectContaining({ kind: "merge-watch-failed", error: "boom" })]);
    expect(JSON.parse(readFileSync(w.deps.paths.mergeWatch, "utf8")).head).toBe("h1");
    expect(w.stored()).toEqual([]);
    w.setFail(false);
    expect(await watchMerges(w.deps)).toBe(1);
  });

  it("leaves a PR on a held claim's branch to its chain, and one the store already holds", async () => {
    const w = await world([closed(920, "2026-12-14T10:05:00.000Z", "issue-7"), closed(921, "2026-12-14T10:06:00.000Z", "issue-8"), closed(922, "2026-12-14T10:07:00.000Z", "fix/y")], { 920: "adam26davidson", 921: "adam26davidson", 922: "adam26davidson" });
    await writeClaim(w.deps.paths, { issue: 7, state: initialChainState(7), worktree: "w", started_at: "2026-12-14T09:00:00.000Z", last_activity_at: "2026-12-14T09:00:00.000Z", run_id: null } as Claim);
    await record(w.deps.paths, "merge", "2026-12-14T10:07:30.000Z", { issue: 5, pr: 922, cls: "debt", work: "system", at: "2026-12-14T10:07:30.000Z" }, { issue: 5 });
    await watchMerges(w.deps);
    w.setHead("h2");
    await watchMerges(w.deps);
    expect(w.stored().map((e) => e.payload.pr)).toEqual([922, 921]);
    expect(w.stored().filter((e) => e.payload.pr_type === "outside").map((e) => e.payload.pr)).toEqual([921]);
  });
});

describe("issueOfPr", () => {
  it("reads the head branch, then the first closing reference of the body", () => {
    expect(issueOfPr("spec-12", "Closes #3")).toBe(12);
    expect(issueOfPr("fix/x", "text Refs #42 and Fixes #7")).toBe(42);
    expect(issueOfPr("fix/x", "see #9")).toBeNull();
  });
});

describe("watchMerges and a missing issue (spec 422)", () => {
  const T930 = "2026-12-14T10:05:00.000Z";
  const T931 = "2026-12-14T10:06:00.000Z";
  const list = () => [closed(930, T930, "fix/x", "Refs #9999"), closed(931, T931, "fix/y", "Refs #42")];
  const by = { 930: "adam26davidson", 931: "adam26davidson" };
  const withStatus = (status: unknown, message = "Not Found") => Object.assign(new Error(message), { status });
  const head = (w: Awaited<ReturnType<typeof world>>) => JSON.parse(readFileSync(w.deps.paths.mergeWatch, "utf8"));

  for (const status of [404, 410]) {
    it(`records a PR whose issue lookup answers ${status} with no issue and goes on`, async () => {
      const w = await world(list(), by);
      await watchMerges(w.deps);
      w.setHead("h2");
      w.rejectIssue(9999, withStatus(status));
      expect(await watchMerges(w.deps)).toBe(2);
      expect(w.stored()).toEqual([
        { issue: null, at: T930, payload: { issue: null, pr: 930, cls: "none", work: "system", pr_type: "outside", merged_by: "adam26davidson", at: T930 } },
        { issue: 42, at: T931, payload: { issue: 42, pr: 931, cls: "feature", work: "product", pr_type: "outside", merged_by: "adam26davidson", at: T931 } },
      ]);
      expect(w.emitted).toEqual([{ issue: null, pr: 930, sha: "sha930" }, { issue: 42, pr: 931, sha: "sha931" }]);
      expect(head(w)).toEqual({ since: "2026-12-14T10:00:00.000Z", head: "h2" });
      expect(w.logs).toEqual([{ kind: "merge-watch-issue-missing", pr: 930, issue: 9999, status }]);
      const n = w.classified.length;
      w.setHead("h3");
      expect(await watchMerges(w.deps)).toBe(0);
      expect(w.classified.length).toBe(n);
      expect(w.stored()).toHaveLength(2);
      expect(w.logs).toHaveLength(1);
    });
  }

  it("records a PR from branch issue-9999 whose lookup answers 404 with no issue", async () => {
    const w = await world([closed(932, T930, "issue-9999", "")], { 932: "adam26davidson" });
    await watchMerges(w.deps);
    w.setHead("h2");
    w.rejectIssue(9999, withStatus(404));
    expect(await watchMerges(w.deps)).toBe(1);
    expect(w.stored()).toEqual([expect.objectContaining({ issue: null, payload: expect.objectContaining({ issue: null, pr: 932, cls: "none", work: "system" }) })]);
    expect(w.logs).toEqual([{ kind: "merge-watch-issue-missing", pr: 932, issue: 9999, status: 404 }]);
  });

  const others: [string, Error][] = [
    ["status 500", withStatus(500, "boom")],
    ["no status", new Error("boom")],
    ["a non-numeric status", withStatus("404", "boom")],
  ];
  for (const [name, err] of others) {
    it(`handles ${name} as a failed call: nothing recorded, head kept, next tick records`, async () => {
      const w = await world(list(), by);
      await watchMerges(w.deps);
      w.setHead("h2");
      w.rejectIssue(9999, err);
      expect(await watchMerges(w.deps)).toBe(0);
      expect(w.stored()).toEqual([]);
      expect(head(w).head).toBe("h1");
      expect(w.logs).toEqual([{ kind: "merge-watch-failed", error: "boom" }]);
      w.answerIssue(9999);
      expect(await watchMerges(w.deps)).toBe(2);
      expect(w.stored()[0]).toMatchObject({ issue: 9999, payload: { issue: 9999, pr: 930, cls: "debt", work: "system" } });
    });
  }

  for (const status of [404, 410]) {
    it(`issueMergeClass rejects with GitHub's status ${status}`, async () => {
      const mock = mockGitHub([{ method: "GET", path: /^\/repos\/o\/r\/issues\/9999$/, reply: () => ({ status, body: { message: "Not Found" } }) }]);
      const gh = new GitHubClient(new Octokit({ auth: "x", throttle: { enabled: false }, retry: { enabled: false }, request: { fetch: mock.fetch } }), "o/r");
      await expect(issueMergeClass({ gh, cfg: loadConfig(defaultConfigPath), repoDir: "/nonexistent" } as never, 9999)).rejects.toMatchObject({ status });
      expect(mock.unmatched).toEqual([]);
    });
  }
});
