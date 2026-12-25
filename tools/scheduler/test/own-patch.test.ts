import { describe, expect, it } from "vitest";
import { validate } from "../src/schema/validate.ts";
import { collisions, holders, type NumberDeps } from "../src/chain/numbers.ts";
import { ownAddedFiles, ownBaseText, ownChangedFiles, ownDiffUnified0, ownRange, stackedBase, stackedPatchOf } from "../src/chain/own-patch.ts";
import { committedPaths, docsOnlyCanSkip } from "../src/chain/merge-freshness.ts";
import { prepareReReview } from "../src/chain/review-record.ts";
import { boardGate } from "../src/firmware/gate.ts";
import type { ChainState } from "../src/chain/types.ts";
import { initialChainState } from "../src/chain/machine.ts";
import { ensureWorktree } from "../src/runner/worktree.ts";
import { commitIn, ghRoutes } from "./helpers/driver-harness.ts";
import { git, repoPair } from "./helpers/repo-pair.ts";
import { stackedRepo } from "./helpers/stacked-repo.ts";

const holderFiles = { "backend/holder.rs": "holder\n", "agents/rules.md": "holder rules\n", "specs/480-x/spec.md": "# 480\n", "firmware/main/x.c": "x\n", "docs/note.md": "see #8076934194\n" };
const ownFiles = { "own.txt": "own\n" };

async function stacked(own: Record<string, string> = ownFiles, holder: Record<string, string> = holderFiles) {
  const pair = repoPair({ "a.txt": "a\n" });
  const wt = (await ensureWorktree(pair.repo, pair.worktrees, 7)).path;
  const s = stackedRepo(wt, holder, own);
  const state: ChainState = { ...initialChainState(7), pr: { number: 9, head_sha: s.H }, stack: s.stack };
  return { pair, wt, s, state, plain: { ...state, stack: undefined } as ChainState };
}

describe("the stack record (spec 473 AC-1)", () => {
  const claim = (stack?: unknown) => ({ issue: 7, state: { ...initialChainState(7), ...(stack === undefined ? {} : { stack }) }, worktree: "/w", started_at: "2026-12-26T00:00:00.000Z", last_activity_at: "2026-12-26T00:00:00.000Z", run_id: null });
  const full = { pr: 9, base_pr: 8, base_issue: 3, before: "a".repeat(40), head: "b".repeat(40), base: "c".repeat(40), main_sha: "d".repeat(40), since: "2026-12-26T00:00:00.000Z", patch_unchanged: true, judged_paths: null };
  it("accepts a claim without it, with null and with a full record", () => {
    expect(validate("claim", claim())).toEqual({ ok: true });
    expect(validate("claim", claim(null))).toEqual({ ok: true });
    expect(validate("claim", claim(full))).toEqual({ ok: true });
    expect(validate("claim", claim({ ...full, judged_paths: ["a", "b"] }))).toEqual({ ok: true });
  });
  it("refuses a missing field, an extra field and a wrongly typed judged_paths", () => {
    const { head: _h, ...missing } = full;
    expect(validate("claim", claim(missing)).ok).toBe(false);
    expect(validate("claim", claim({ ...full, extra: 1 })).ok).toBe(false);
    expect(validate("claim", claim({ ...full, judged_paths: "a" })).ok).toBe(false);
    expect(validate("claim", claim({ ...full, judged_paths: [1] })).ok).toBe(false);
    expect(validate("claim", claim({ ...full, base_pr: 0 })).ok).toBe(false);
  });
});

describe("one function gives the own patch (spec 473 AC-2, AC-3)", () => {
  it("counts the record only for the bound pull request and head", async () => {
    const w = await stacked();
    expect(stackedBase(w.state)).toBe(w.s.B);
    expect(stackedBase({ ...w.state, pr: { number: 10, head_sha: w.s.H } })).toBeNull();
    expect(stackedBase({ ...w.state, pr: { number: 9, head_sha: w.s.before } })).toBeNull();
    expect(stackedBase({ ...w.state, pr: null })).toBeNull();
    expect(stackedBase({ ...w.state, stack: null })).toBeNull();
    expect(ownRange(w.state)).toEqual([w.s.B, "HEAD"]);
    expect(ownRange(w.plain, "HEAD", "abc")).toEqual(["abc...HEAD"]);
  });
  it("reads the own commit's paths for a stacked claim and both branches' for the same head not stacked", async () => {
    const w = await stacked();
    expect(await ownChangedFiles(w.wt, w.state)).toEqual(["own.txt"]);
    expect(await ownChangedFiles(w.wt, w.plain)).toEqual([...Object.keys(holderFiles), "own.txt"].sort());
    expect(await ownAddedFiles(w.wt, w.state)).toEqual(["own.txt"]);
    expect(await ownAddedFiles(w.wt, w.plain)).toContain("specs/480-x/spec.md");
    expect(await ownDiffUnified0(w.wt, w.state)).not.toContain("8076934194");
    expect(await ownDiffUnified0(w.wt, w.plain)).toContain("8076934194");
  });
  it("reads a file's text at B", async () => {
    const w = await stacked();
    const show = (cwd: string, ref: string) => { try { return git(cwd, "show", ref); } catch { return null; } };
    expect(ownBaseText(w.wt, w.state, "docs/note.md", show)).toBe("see #8076934194\n");
    expect(ownBaseText(w.wt, w.state, "nope.md", show)).toBe("");
    expect(ownBaseText(w.wt, w.plain, "docs/note.md", show)).toBeNull();
  });
});

describe("the readings that take the own patch (spec 473 AC-5 to AC-8, AC-11)", () => {
  it("AC-11: a documentation-only own patch skips the update though the holder changed product paths", async () => {
    const w = await stacked({ "docs/designs/own.md": "x\n" }, { "specs/1-a/spec.md": "x\n", "web/holder.ts": "x\n" });
    const main = w.s.M;
    expect(await committedPaths(w.wt, w.s.B, "HEAD")).toEqual(["docs/designs/own.md"]);
    expect(await docsOnlyCanSkip(w.wt, main, "HEAD", main, w.s.B)).toBe(true);
    expect(await docsOnlyCanSkip(w.wt, main, "HEAD", main)).toBe(false);
    const product = await stacked({ "web/own.ts": "x\n" }, { "docs/designs/h.md": "x\n" });
    expect(await docsOnlyCanSkip(product.wt, product.s.M, "HEAD", product.s.M, product.s.B)).toBe(false);
  });

  it("AC-9: the re-review record lists the own patch at the bound head", async () => {
    const w = await stacked();
    const seen: string[][] = [];
    const git2 = async (...a: string[]) => { seen.push(a); return git(w.wt, ...a); };
    const record = { pr: 9, head_sha: w.s.before, profile: "backend", run_id: "r", verdict: "approve" as const, findings_on_pr: [], criteria: [] };
    await prepareReReview(git2, { record, pr: 9, head: w.s.H, profile: "backend", rescue: false, stack: w.state.stack, ownBase: w.s.B });
    const listed = seen.filter((a) => a[0] === "diff" && a[1] === "--name-only" && a[2] === "-z" && a.length === 5).map((a) => a.slice(3));
    expect(listed).toContainEqual([w.s.B, w.s.H]);
    expect(listed.some((a) => a[0].startsWith("origin/main...") && a[0].endsWith(w.s.H))).toBe(false);
  });

  it("AC-8: spec 293 reads B where it reads the merge base", async () => {
    const w = await stacked({ "firmware/main/own.c": "x\n" }, { ".github/workflows/hil.yml": "name: hil\n" });
    // main gains the workflow after the branch was cut; the holder's patch added it at B, so B holds it and the merge base does not.
    const input = { cfg: { paths: ["firmware/**"], hil_check: "hil", hil_workflow: "hil.yml", release_tag_prefix: "f" }, paths: {} as never, gh: { checkRunsNamed: async () => [] }, now: () => new Date(), worktree: w.wt, issue: 7, pr: { number: 9, head_sha: w.s.before }, files: ["firmware/main/own.c"], mainSha: async () => w.s.H };
    const withB = await boardGate({ ...input, patchStart: w.s.B } as never);
    expect(withB).toMatchObject({ block: "workflow" });
    const mergeBase = await boardGate(input as never);
    expect(mergeBase).toMatchObject({ behind: "workflow" });
  });
});

describe("number holders and the firmware hold read a stacked pull request from git (spec 473 AC-7)", () => {
  it("lists the own patch's added files for the pull request some claim binds as stacked", async () => {
    const w = await stacked({ "specs/481-y/spec.md": "# y\n" });
    const deps = (): NumberDeps => ({
      repoDir: w.wt, paths: {} as never, authors: [], mainFiles: async () => [],
      gh: { openPullRequestsAddedFiles: async () => [{ number: 9, added: ["specs/480-x/spec.md", "specs/481-y/spec.md"], head_ref: "issue-7", author: "x" }, { number: 12, added: ["specs/490-z/spec.md"] }] } as never,
      listClaims: async () => [{ issue: 7, state: w.state, worktree: w.wt, started_at: "", last_activity_at: "", run_id: null }],
      listPaused: async () => [], listBlocked: async () => [],
    });
    const held = await holders(deps(), 99);
    expect(collisions(["specs/480-x/spec.md"], held)).toEqual([]);
    expect(collisions(["specs/481-y/spec.md"], held)).toEqual([{ kind: "spec", number: 481, holder: "PR #9" }]);
    expect(collisions(["specs/490-z/spec.md"], held)).toHaveLength(1);
    expect(stackedPatchOf([{ state: w.state }], 9)).toEqual({ base: w.s.B, head: w.s.H });
    expect(stackedPatchOf([{ state: w.state }], 12)).toBeNull();
    // Not stacked: GitHub's list stands.
    const plainDeps = { ...deps(), listClaims: async () => [{ issue: 7, state: w.plain, worktree: w.wt, started_at: "", last_activity_at: "", run_id: null }] };
    expect(collisions(["specs/480-x/spec.md"], await holders(plainDeps, 99))).toHaveLength(1);
  });
});
void commitIn; void ghRoutes;
