import { appendFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openIndex } from "../src/events/index.ts";
import { rebuildRestoredIndex, reconcile, type Report, type Truth } from "../src/recovery/reconcile.ts";
import { statePaths } from "../src/state/paths.ts";
import { HEAD, PARTY_NAME, SECRET_TEXT, TREE_A, TREE_B, buildSyntheticState, ev, put, snapshotTree, tempRoot } from "./helpers/synthetic-state.ts";

const committed = (p: string): number => { const b = readFileSync(p); return b.subarray(0, b.lastIndexOf(10) + 1).length; };
const POS = ["actions/log.jsonl", "events/2026-11.jsonl", "events/2026-12.jsonl", "parameters/history.jsonl", "questions/log.jsonl"];

/** A held synthetic root: the hold's positions are the files' committed sizes. */
async function held(over: { generation?: string | null } = {}): Promise<string> {
  const root = tempRoot();
  await buildSyntheticState(root);
  const generation = over.generation === undefined ? "gen-1" : over.generation;
  put(root, "recovery-hold.json", JSON.stringify({ format: "panelator-recovery-hold", version: 1, since: "2026-12-26T00:00:00Z", point: "p", generation, checkpoint_at: generation === null ? null : "2026-12-25T12:00:00Z", positions: generation === null ? [] : POS.map((p) => ({ path: p, bytes: committed(join(root, p)) })) }));
  return root;
}
const issue = (number: number, over: Partial<NonNullable<Truth["issues"]>[number]> = {}) => ({ number, open: true, in_progress: true, needs_decision: false, pr: null, ...over });
const truthOf = (over: Partial<Truth> = {}): Truth => ({
  observed_at: "2026-12-26T00:00:00Z",
  issues: [issue(1, { pr: { number: 101, head_sha: HEAD(1), state: "open" } }), issue(2), issue(3, { in_progress: false, needs_decision: true, pr: { number: 103, head_sha: HEAD(3), state: "open" } }), issue(4, { pr: { number: 104, head_sha: HEAD(4), state: "open" } })],
  sent: [], approvals: { parties: [PARTY_NAME] }, deployment: { console_tree: TREE_A }, ...over,
});
const find = (r: Report, kind: string, key?: string | number) => r.items.filter((i) => i.kind === kind && (key === undefined || i.key === key));
const fnd = (r: Report, kind: string, key: string | number) => find(r, kind, key).map((i) => i.finding);

describe("spec 457 AC-11, AC-13: only a held directory is read", () => {
  it("throws not-held before any other read, for both functions", async () => {
    const root = tempRoot();
    await buildSyntheticState(root);
    const before = snapshotTree(root);
    await expect(reconcile(root, truthOf())).rejects.toThrow("not-held");
    expect(() => rebuildRestoredIndex(root)).toThrow("not-held");
    expect(snapshotTree(root)).toEqual(before);
    expect(existsSync(join(root, "events/index.sqlite"))).toBe(false);
  });
});

describe("spec 457 AC-12: the report", () => {
  it("holds every row of the table on matching truth, writing nothing", async () => {
    const root = await held();
    const before = snapshotTree(root);
    const r = await reconcile(root, truthOf());
    expect(snapshotTree(root)).toEqual(before);
    expect(r).toMatchObject({ format: "panelator-recovery-reconciliation", version: 1, checkpoint: { generation: "gen-1", at: "2026-12-25T12:00:00Z" }, observed_at: "2026-12-26T00:00:00Z", release: "held" });
    expect(Object.keys(r)).toEqual(["format", "version", "checkpoint", "observed_at", "items", "counts", "release"]);
    for (const n of [1, 2]) expect(fnd(r, "claim", n)).toEqual(["matches"]);
    expect(fnd(r, "paused", 3)).toEqual(["matches"]);
    expect(fnd(r, "blocked", 4)).toEqual(["matches"]);
    expect(find(r, "claim").every((i) => i.held === false)).toBe(true);
    // a claim with pending actions and truth that matches: matches and uncertain for the same issue
    expect(find(r, "action", 1)).toEqual([{ kind: "action", key: 1, finding: "uncertain", held: true, actions: ["verify"] }]);
    expect(find(r, "action", 2)).toEqual([]);
    for (const p of POS) expect(fnd(r, "log", p)).toEqual(["at-checkpoint"]);
    expect(r.items.filter((i) => i.kind === "outbox").map((i) => i.finding)).toEqual(["unsent", "unsent"]);
    expect(fnd(r, "question", "telegram/pending.json")).toEqual(["pending"]);
    expect(r.items.filter((i) => i.kind === "approval" && i.finding === "confirmed")).toHaveLength(1);
    expect(fnd(r, "approval", "contacts/scope.json")).toEqual(["stale"]);
    expect(fnd(r, "approval", "console/changes.jsonl:1")).toEqual(["stale"]);
    expect(find(r, "decision")).toEqual([
      { kind: "decision", key: "questions/log.jsonl", finding: "restored", held: false, count: 1 },
      { kind: "decision", key: "escalations", finding: "restored", held: false, count: 1 },
      { kind: "decision", key: "parameters/history.jsonl", finding: "restored", held: false, count: 1 },
    ]);
    expect(find(r, "patch")).toEqual([{ kind: "patch", key: "patches", finding: "restored", held: false, count: 1 }]);
    expect(find(r, "deployment")).toEqual([{ kind: "deployment", key: "console/deploy.json", finding: "matches", held: false }]);
    expect(find(r, "state")).toEqual([]);
    expect(r.counts.matches).toBe(find(r, "claim").length + 2 + 1);
    expect(r.counts.unsent).toBe(2);
  });

  it("divergent: a pull request at another head, merged, closed or absent, and an issue closed or not in progress", async () => {
    const root = await held();
    const moved = await reconcile(root, truthOf({ issues: truthOf().issues!.map((t) => (t.number === 1 ? { ...t, pr: { number: 101, head_sha: HEAD(99), state: "open" as const } } : t)) }));
    expect(fnd(moved, "claim", 1)).toEqual(["divergent"]);
    expect(fnd(moved, "action", 1)).toEqual(["uncertain"]);
    for (const pr of [{ number: 101, head_sha: HEAD(1), state: "merged" as const }, { number: 101, head_sha: HEAD(1), state: "closed" as const }, null]) {
      const r = await reconcile(root, truthOf({ issues: truthOf().issues!.map((t) => (t.number === 1 ? { ...t, pr } : t)) }));
      expect(fnd(r, "claim", 1)).toEqual(["divergent"]);
    }
    const r = await reconcile(root, truthOf({ issues: [issue(1, { open: false, pr: { number: 101, head_sha: HEAD(1), state: "open" } }), issue(2, { in_progress: false }), issue(3, { in_progress: true }), issue(4, { pr: null })] }));
    expect([1, 2].map((n) => fnd(r, "claim", n))).toEqual([["divergent"], ["divergent"]]);
    expect(fnd(r, "paused", 3)).toEqual(["divergent"]);
    expect(fnd(r, "blocked", 4)).toEqual(["divergent"]);
    const noNeed = await reconcile(root, truthOf({ issues: truthOf().issues!.map((t) => (t.number === 3 ? { ...t, needs_decision: false } : t)) }));
    expect(fnd(noNeed, "paused", 3)).toEqual(["divergent"]);
  });

  it("untracked: an issue in progress with no record", async () => {
    const root = await held();
    const r = await reconcile(root, truthOf({ issues: [...truthOf().issues!, issue(50), issue(51, { in_progress: false })] }));
    expect(find(r, "claim", 50)).toEqual([{ kind: "claim", key: 50, finding: "untracked", held: true }]);
    expect(find(r, "claim", 51)).toEqual([]);
  });

  it("a null part of the truth is unknown, never empty", async () => {
    const root = await held();
    const r = await reconcile(root, truthOf({ issues: null, sent: null, approvals: null, deployment: null }));
    for (const [k, n] of [["claim", 1], ["claim", 2], ["paused", 3], ["blocked", 4]] as const) expect(fnd(r, k, n)).toEqual(["unknown"]);
    expect(r.items.some((i) => i.finding === "untracked")).toBe(false);
    expect(r.items.filter((i) => i.kind === "outbox").map((i) => i.finding)).toEqual(["unsent", "unsent"]);
    expect(r.items.filter((i) => i.kind === "approval").every((i) => i.finding === "stale")).toBe(true);
    expect(find(r, "deployment").map((i) => i.finding)).toEqual(["unknown"]);
    const missing = await reconcile(root, truthOf({ issues: [issue(2)] }));
    expect(fnd(missing, "claim", 1)).toEqual(["unknown"]);
  });

  it("the logs against the checkpoint's positions", async () => {
    const root = await held();
    appendFileSync(join(root, "questions/log.jsonl"), '{"at":"x"}\n');
    appendFileSync(join(root, "events/2026-12.jsonl"), '{"id":"torn');
    rmSync(join(root, "actions/log.jsonl"));
    writeFileSync(join(root, "parameters/history.jsonl"), "");
    put(root, "events/2027-01.jsonl", ev("n1"));
    const r = await reconcile(root, truthOf());
    expect(fnd(r, "log", "questions/log.jsonl")).toEqual(["ahead-of-checkpoint"]);
    expect(fnd(r, "log", "events/2026-12.jsonl")).toEqual(["at-checkpoint"]);
    expect(fnd(r, "log", "actions/log.jsonl")).toEqual(["behind-checkpoint"]);
    expect(fnd(r, "log", "parameters/history.jsonl")).toEqual(["behind-checkpoint"]);
    expect(fnd(r, "log", "events/2027-01.jsonl")).toEqual(["ahead-of-checkpoint"]);
    const none = await reconcile(await held({ generation: null }), truthOf());
    expect(find(none, "log")).toEqual([]);
    expect(none.checkpoint).toEqual({ generation: null, at: null });
  });

  it("outbox: an identity twice, one already sent, one sent in the truth", async () => {
    const root = await held();
    const entry = (identity: string) => ({ identity, issue: 1, gate: "g", label: "l", text: SECRET_TEXT, queued_at: "2026-12-20T00:00:00Z", repeats: 0 });
    put(root, "telegram/outbox.json", JSON.stringify([entry("1:g:twice"), entry("1:g:twice"), entry("5:gate:sent"), entry("1:g:truth"), entry("1:g:fresh")]));
    const r = await reconcile(root, truthOf({ sent: ["1:g:truth"] }));
    expect(r.items.filter((i) => i.kind === "outbox").map((i) => i.finding)).toEqual(["duplicate", "duplicate", "duplicate", "duplicate", "unsent"]);
    expect(r.counts.duplicate).toBe(4);
  });

  it("approvals: a party the truth no longer holds is stale", async () => {
    const root = await held();
    const r = await reconcile(root, truthOf({ approvals: { parties: ["github:someone-else"] } }));
    expect(r.items.filter((i) => i.kind === "approval" && i.key !== "contacts/scope.json" && !String(i.key).startsWith("console/")).map((i) => [i.finding, i.held])).toEqual([["stale", true]]);
  });

  it("deployment: a different tree, an auto deploy that was running, and no records", async () => {
    const root = await held();
    expect(find(await reconcile(root, truthOf({ deployment: { console_tree: TREE_B } })), "deployment").map((i) => i.finding)).toEqual(["divergent"]);
    put(root, "console/auto-deploy.json", JSON.stringify({ console_tree: TREE_A, commit: HEAD(7), attempts: 1, last_attempt_at: "2026-12-20T00:00:00Z", outcome: "running", reason: null }));
    expect(find(await reconcile(root, truthOf()), "deployment").map((i) => i.finding)).toEqual(["divergent"]);
    put(root, "console/auto-deploy.json", JSON.stringify({ console_tree: TREE_A, commit: HEAD(7), attempts: 1, last_attempt_at: "2026-12-20T00:00:00Z", outcome: "deployed", reason: null }));
    expect(find(await reconcile(root, truthOf()), "deployment").map((i) => i.finding)).toEqual(["matches"]);
    const bare = tempRoot();
    put(bare, "recovery-hold.json", JSON.stringify({ format: "panelator-recovery-hold", version: 1, since: "s", point: "p", generation: null, checkpoint_at: null, positions: [] }));
    expect(find(await reconcile(bare, truthOf()), "deployment")).toEqual([]);
  });

  it("a hold file that readHold refuses gives one unreadable item, no checkpoint and no log item", async () => {
    const root = await held();
    writeFileSync(join(root, "recovery-hold.json"), "garbage");
    const r = await reconcile(root, truthOf());
    expect(r.checkpoint).toBeNull();
    expect(find(r, "state")).toEqual([{ kind: "state", key: "recovery-hold.json", finding: "unreadable", held: true }]);
    expect(find(r, "log")).toEqual([]);
    expect(r.release).toBe("held");
  });

  it("a corrupt claim file is one unreadable store and the others are reported", async () => {
    const root = await held();
    writeFileSync(join(root, "claims/1.json"), "{");
    const r = await reconcile(root, truthOf());
    expect(find(r, "state")).toEqual([{ kind: "state", key: "claims", finding: "unreadable", held: true }]);
    expect(fnd(r, "paused", 3)).toEqual(["matches"]);
    expect(fnd(r, "blocked", 4)).toEqual(["matches"]);
    expect(r.items.some((i) => i.finding === "untracked")).toBe(false);
  });

  it("the serialized report holds neither outbox text nor a party's name", async () => {
    const root = await held();
    const text = JSON.stringify(await reconcile(root, truthOf()));
    expect(text).not.toContain(SECRET_TEXT);
    expect(text).not.toContain(PARTY_NAME);
    expect(text).not.toContain("secret-party");
    expect(statSync(root).isDirectory()).toBe(true);
  });
});

describe("spec 457 AC-13: the index is rebuilt from the restored events", () => {
  const ids = (root: string): string[] => { const db = openIndex(statePaths(root), { readOnly: true }); try { return (db.prepare("SELECT id FROM events ORDER BY rowid").all() as { id: string }[]).map((r) => r.id); } finally { db.close(); } };

  it("loads the event files in order, and a second rebuild changes no count", async () => {
    const root = await held();
    expect(existsSync(join(root, "events/index.sqlite"))).toBe(false);
    expect(rebuildRestoredIndex(root)).toEqual({ files: 2, events: 5, skipped: 0 });
    expect(ids(root)).toEqual(["e1", "e2", "e3", "e4", "e5"]);
    expect(rebuildRestoredIndex(root)).toEqual({ files: 2, events: 5, skipped: 0 });
  });

  it("loads a file with a torn last line up to its last newline", async () => {
    const root = await held();
    appendFileSync(join(root, "events/2026-12.jsonl"), '{"id":"torn","at":"x"');
    expect(rebuildRestoredIndex(root)).toEqual({ files: 2, events: 5, skipped: 0 });
    expect(ids(root)).not.toContain("torn");
    expect(existsSync(join(root, "log/service.jsonl"))).toBe(false);
  });
});
