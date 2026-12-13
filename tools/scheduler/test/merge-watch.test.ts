import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
  const deps: MergeWatchDeps = {
    paths, head: () => head, now: () => new Date(now), botLogin: BOT, log: (r) => logs.push(r),
    gh: {
      closedPullRequests: async () => { calls.push("list"); if (fail) throw new Error("boom"); return list; },
      pullRequest: async (n: number) => { calls.push(`pr ${n}`); return { number: n, head_sha: `sha${n}`, merged_by: by[n] ?? null } as never; },
    },
    classify: async (issue) => ({ cls: issue === 42 ? "feature" : "debt", work: issue === 42 ? "product" : "system" }),
    emitEvent: async (event, payload) => { if (event === "merge") emitted.push(payload); },
  };
  const stored = () => {
    const db = openIndex(paths, { readOnly: true });
    try { return (db.prepare("SELECT issue, at, payload FROM events WHERE kind = 'merge' ORDER BY rowid").all() as { issue: number | null; at: string; payload: string }[]).map((r) => ({ ...r, payload: JSON.parse(r.payload) })); } finally { db.close(); }
  };
  return { deps, calls, emitted, logs, stored, setHead: (h: string) => { head = h; }, setFail: (f: boolean) => { fail = f; } };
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
