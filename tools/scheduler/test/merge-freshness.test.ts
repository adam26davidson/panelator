import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { ensureWorktree, mergeMain } from "../src/runner/worktree.ts";
import { docsOnlyCanSkip, firstAhead, MERGE_HOLD_MAX_MIN, mergeHolder, ownHoldInForce, patchUnchanged, type OrderClaim } from "../src/chain/merge-freshness.ts";

const bot = { name: "bot", email: "bot@example.test" };
function commit(repo: string, path: string, text: string) {
  mkdirSync(join(repo, path, ".."), { recursive: true });
  writeFileSync(join(repo, path), text);
  git(repo, "add", "--", path); git(repo, "commit", "-qm", path);
  return git(repo, "rev-parse", "HEAD").trim();
}

describe("spec 403 merge freshness", () => {
  it("creates a two-parent bot-authored merge, preserves the own patch, and supports another merge", async () => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 1);
    const base = git(repo, "rev-parse", "HEAD").trim();
    const head = commit(w.path, "own", "own\n");
    const main = commit(repo, "product", "main\n");
    const result = await mergeMain(w.path, main, bot);
    expect(result).toEqual({ ok: true, moved: true });
    const after = git(w.path, "rev-parse", "HEAD").trim();
    expect(git(w.path, "show", "-s", "--format=%P").trim()).toBe(`${head} ${main}`);
    expect(git(w.path, "show", "-s", "--format=%an|%ae|%cn|%ce").trim()).toBe("bot|bot@example.test|bot|bot@example.test");
    expect(await patchUnchanged(w.path, base, head, main, after, false)).toBe(true);
    expect(await patchUnchanged(w.path, base, head, main, after, true)).toBe(false);
    const next = commit(repo, "product", "next\n");
    expect((await mergeMain(w.path, next, bot)).ok).toBe(true);
    expect(git(w.path, "show", "-s", "--format=%P").trim()).toBe(`${after} ${next}`);
  });
  it.each([[60, true], [23, false], [20, false]] as const)("compares stable patch IDs for a main change at line %s", async (line, unchanged) => {
    const { repo, worktrees } = repoPair();
    const content = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`);
    const base = commit(repo, "shared.txt", content.join("\n") + "\n"); git(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 1);
    const own = [...content]; own[19] = "PR's change";
    const head = commit(w.path, "shared.txt", own.join("\n") + "\n");
    const incoming = [...content]; incoming[line - 1] = line === 20 ? "PR's change" : "main's change";
    const main = commit(repo, "shared.txt", incoming.join("\n") + "\n");
    expect((await mergeMain(w.path, main, bot)).ok).toBe(true);
    const after = git(w.path, "rev-parse", "HEAD").trim();
    expect(await patchUnchanged(w.path, base, head, main, after, false)).toBe(unchanged);
  });
  it("aborts a conflict back to the original head and reports git's output", async () => {
    const { repo, worktrees } = repoPair();
    commit(repo, "conflict", "base\n"); git(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 1);
    const head = commit(w.path, "conflict", "own\n");
    const main = commit(repo, "conflict", "main\n");
    const result = await mergeMain(w.path, main, bot);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.conflict).toContain("CONFLICT");
    expect(git(w.path, "rev-parse", "HEAD").trim()).toBe(head);
    expect(git(w.path, "status", "--porcelain")).toBe("");
  });
  it("resolves only Children appends, main first", async () => {
    const { repo, worktrees } = repoPair();
    const path = "docs/product-spec.md";
    commit(repo, path, "# Product\n\n## Children\n"); git(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 1);
    commit(w.path, path, "# Product\n\n## Children\n- Own\n");
    const main = commit(repo, path, "# Product\n\n## Children\n- Main\n");
    expect(await mergeMain(w.path, main, bot)).toEqual({ ok: true, moved: true, resolved: [path] });
    expect(git(w.path, "show", `HEAD:${path}`)).toContain("- Main\n- Own\n");
  });
  it.each(["backend/x", "firmware/x", "web/x", "widgets/x", "sdk/x"])("skips only docs vs closed product directory %s", async (path) => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 1);
    const base = git(repo, "rev-parse", "HEAD").trim();
    const head = commit(w.path, "specs/403/spec.md", "# Spec\n");
    const main = commit(repo, path, "product\n");
    expect(await docsOnlyCanSkip(w.path, base, head, main)).toBe(true);
  });
  it.each(["tools/x.ts", "specs/other/spec.md", "agents/x", "backend-other/x", "AGENTS.md"])("does not skip main changes to %s", async (path) => {
    const { repo, worktrees } = repoPair();
    const w = await ensureWorktree(repo, worktrees, 1);
    const base = git(repo, "rev-parse", "HEAD").trim();
    const head = commit(w.path, "docs/decisions/0045-x.md", "# ADR\n");
    const main = commit(repo, path, "other\n");
    expect(await docsOnlyCanSkip(w.path, base, head, main)).toBe(false);
    expect(await docsOnlyCanSkip(w.path, "missing", head, main)).toBe(false);
  });
  it("counts both rename sides, rejects non-doc PRs and absent patch IDs", async () => {
    const { repo, worktrees } = repoPair();
    commit(repo, "outside.md", "# Existing\n"); git(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 1);
    const base = git(repo, "rev-parse", "HEAD").trim();
    mkdirSync(join(w.path, "specs/403"), { recursive: true });
    git(w.path, "mv", "outside.md", "specs/403/spec.md"); git(w.path, "commit", "-qm", "rename");
    const head = git(w.path, "rev-parse", "HEAD").trim();
    const main = commit(repo, "backend/x", "product\n");
    expect(await docsOnlyCanSkip(w.path, base, head, main)).toBe(false);
    expect(await patchUnchanged(w.path, base, base, main, main, false)).toBe(false);
  });
});

describe("spec 439 order", () => {
  const H = "a".repeat(40);
  const T0 = "2026-12-24T10:00:00.000Z";
  const now = (min: number) => new Date(new Date(T0).getTime() + min * 60_000);
  const claim = (issue: number, over: Partial<OrderClaim["state"]> = {}, extra: Partial<OrderClaim> = {}): OrderClaim =>
    ({ issue, state: { stage: "verify", pr: { number: issue, head_sha: H }, ...over }, ...extra });
  const hold = (issue: number, since = T0) => claim(issue, { mergeHold: { pr: issue, head: H, since } });
  it("the bound is the one constant, 120 minutes of running time", () => {
    expect(MERGE_HOLD_MAX_MIN).toBe(120);
    expect(ownHoldInForce(hold(1), now(119))).toBe(true);
    expect(ownHoldInForce(hold(1), now(120))).toBe(false);
    expect(ownHoldInForce(hold(1), now(150), () => 40 * 60_000)).toBe(true);
  });
  it("a hold needs its pull request, head and a stage on the path", () => {
    expect(ownHoldInForce(claim(1, { mergeHold: { pr: 2, head: H, since: T0 } }), now(1))).toBe(false);
    expect(ownHoldInForce(claim(1, { mergeHold: { pr: 1, head: "b".repeat(40), since: T0 } }), now(1))).toBe(false);
    expect(ownHoldInForce(claim(1, { stage: "fix", mergeHold: { pr: 1, head: H, since: T0 } }), now(1))).toBe(false);
    expect(ownHoldInForce(claim(1, { stage: "waiting", resumeStage: "review", mergeHold: { pr: 1, head: H, since: T0 } }), now(1))).toBe(true);
    expect(ownHoldInForce(claim(1, { stage: "waiting", resumeStage: "fix", mergeHold: { pr: 1, head: H, since: T0 } }), now(1))).toBe(false);
  });
  it("(d): the earliest since holds, then the lowest issue; an expired hold holds nothing", () => {
    expect(mergeHolder([hold(5, now(5).toISOString()), hold(9, T0)], now(10))?.issue).toBe(9);
    expect(mergeHolder([hold(9), hold(5)], now(10))?.issue).toBe(5);
    expect(mergeHolder([hold(9)], now(130))).toBeNull();
    expect(mergeHolder([claim(1)], now(1))).toBeNull();
  });
  it("first ahead: earlier mergeQueued, ties by issue, merge stage only, outage excepted", () => {
    const q = (issue: number, at: string, over: Partial<OrderClaim["state"]> = {}, extra: Partial<OrderClaim> = {}) =>
      claim(issue, { stage: "merge", mergeQueued: { pr: issue, at }, ...over }, extra);
    const x = q(7, now(10).toISOString());
    expect(firstAhead([q(3, now(20).toISOString()), x], x, now(30))).toBeNull();
    expect(firstAhead([q(3, now(5).toISOString()), q(4, now(1).toISOString()), x], x, now(30))?.issue).toBe(4);
    expect(firstAhead([q(3, now(10).toISOString()), x], x, now(30))?.issue).toBe(3);
    expect(firstAhead([q(9, now(10).toISOString()), x], x, now(30))).toBeNull();
    expect(firstAhead([q(3, now(1).toISOString(), { stage: "verify" }), x], x, now(30))).toBeNull();
    expect(firstAhead([claim(3, { stage: "merge" }), x], x, now(30))).toBeNull();
    expect(firstAhead([q(3, now(1).toISOString(), {}, { outage: { retry_at: now(60).toISOString() } }), x], x, now(30))).toBeNull();
    expect(firstAhead([q(3, now(1).toISOString(), {}, { outage: { retry_at: now(20).toISOString() } }), x], x, now(30))?.issue).toBe(3);
  });
});

describe("spec 479 AC-5: the patch comparison of a stacked head", () => {
  it.each([
    ["another file", { "other.txt": "holder\n" }, 0, true],
    ["the pull request's file far from its hunks", {}, 60, true],
    ["one of the pull request's changes itself", {}, 20, false],
  ] as const)("with B in the place of main, when the pull request ahead changed %s", async (_name, holderFiles, line, unchanged) => {
    const { repo, worktrees } = repoPair();
    const content = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`);
    const A = commit(repo, "shared.txt", content.join("\n") + "\n"); git(repo, "push", "-q", "origin", "main");
    const w = await ensureWorktree(repo, worktrees, 1);
    const own = [...content]; own[19] = "PR's change";
    const before = commit(w.path, "shared.txt", own.join("\n") + "\n");
    git(w.path, "checkout", "-q", "-b", "holder", A);
    let B = "";
    if (line) {
      const incoming = [...content]; incoming[line - 1] = line === 20 ? "PR's change" : "holder's change";
      B = commit(w.path, "shared.txt", incoming.join("\n") + "\n");
    } else {
      for (const [p, t] of Object.entries(holderFiles)) B = commit(w.path, p, t);
    }
    git(w.path, "checkout", "-q", "-");
    git(w.path, "merge", "-q", "--no-ff", "-m", "merge holder", B);
    const H = git(w.path, "rev-parse", "HEAD").trim();
    expect(await patchUnchanged(w.path, A, before, B, H, false)).toBe(unchanged);
  });
});
