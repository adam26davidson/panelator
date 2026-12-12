import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_DIFF_CHARS, buildRecord, checkReReview, prepareReReview, type Git } from "../src/chain/review-record.ts";
import type { ReviewRecord } from "../src/state/claims.ts";
import type { ReviewResult } from "../src/types.ts";

const E = (criterion: string, judged: "met" | "not_met" | "not_applicable" = "met", evidence: string[] = ["a.ts:1"], carried = false) => ({ criterion, judged, evidence, carried });
const record = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
  pr: 7, head_sha: "a".repeat(40), profile: "backend", run_id: "r1", verdict: "changes_requested",
  findings_on_pr: [{ criterion: "AC-2", file: "b.ts", line: 1, scenario: "s" }],
  criteria: [E("AC-1", "met", ["a.ts:1-3"]), E("AC-2", "not_met", ["b.ts:1"]), E("AC-3", "not_applicable", []), E("AC-4", "met", ["ci"])], ...over,
});
const result = (criteria?: ReviewResult["criteria"], verdict: ReviewResult["verdict"] = "approve"): ReviewResult => ({ verdict, findings_on_pr: [], declined_to_judge: [], ...(criteria ? { criteria } : {}) });

describe("buildRecord (AC-3)", () => {
  const ctx = { pr: 7, head_sha: "h", profile: "backend", run_id: "r" };
  it("keeps verdict, findings and criteria; none without criteria or on escalate", () => {
    const r = result([E("AC-1")], "changes_requested");
    expect(buildRecord(r, ctx)).toEqual({ ...ctx, verdict: "changes_requested", findings_on_pr: [], criteria: [E("AC-1")] });
    expect(buildRecord(result(), ctx)).toBeNull();
    expect(buildRecord(result([E("AC-1")], "escalate"), ctx)).toBeNull();
  });
});

describe("checkReReview (AC-7)", () => {
  const paths = ["c.ts"];
  const full = (over: Record<string, ReturnType<typeof E>> = {}) => {
    const base: Record<string, ReturnType<typeof E>> = { "AC-1": E("AC-1", "met", ["a.ts:1-3"], true), "AC-2": E("AC-2", "met", ["b.ts:2"]), "AC-3": E("AC-3", "not_applicable", [], true), "AC-4": E("AC-4", "met", ["ci"]) };
    return Object.values({ ...base, ...over });
  };
  it("accepts a well-formed re-review and skips escalate", () => {
    expect(checkReReview(result(full()), record(), paths)).toBeNull();
    expect(checkReReview(result(undefined, "escalate"), record(), paths)).toBeNull();
  });
  it("refuses no criteria, a missing criterion, and each wrong carry", () => {
    expect(checkReReview(result(), record(), paths)).toMatch(/^review: re-review /);
    expect(checkReReview(result(full().filter((c) => c.criterion !== "AC-3")), record(), paths)).toMatch(/^review: re-review leaves out AC-3/);
    expect(checkReReview(result(full({ "AC-2": E("AC-2", "met", ["b.ts:2"], true) })), record(), paths)).toMatch(/not_met/);
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "met", ["a.ts:1"], true) })), record({ findings_on_pr: [{ criterion: "AC-1", file: "a.ts", line: 1, scenario: "s" }] }), paths)).toMatch(/finding/);
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "met", ["a.ts:1-3"], true) })), record(), ["a.ts"])).toMatch(/touches/);
    expect(checkReReview(result(full({ "AC-4": E("AC-4", "met", ["ci"], true) })), record(), paths)).toMatch(/evidence is ci/);
    expect(checkReReview(result(full({ "AC-9": E("AC-9", "met", ["a.ts:1"], true) })), record(), paths)).toMatch(/does not name/);
  });
});

describe("prepareReReview (AC-4, AC-5)", () => {
  const dir = mkdtempSync(join(tmpdir(), "rr-"));
  const g = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" }).trim();
  const git: Git = async (...a) => g(...a);
  const commit = (m: string) => { g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", m); return g("rev-parse", "HEAD"); };
  g("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.ts"), "1\n"); writeFileSync(join(dir, "m.ts"), "1\n"); writeFileSync(join(dir, "b.ts"), "1\n");
  const base = commit("base");
  g("update-ref", "refs/remotes/origin/main", base);
  g("checkout", "-qb", "pr");
  writeFileSync(join(dir, "a.ts"), "2\n"); writeFileSync(join(dir, "b.ts"), "2\n");
  const reviewed = commit("pr 1");
  // main moves (m.ts changes on main only) and the branch is rebased onto it.
  g("checkout", "-q", "main");
  writeFileSync(join(dir, "m.ts"), "main-change\n");
  const moved = commit("main moves");
  g("update-ref", "refs/remotes/origin/main", moved);
  g("checkout", "-q", "pr");
  g("-c", "user.name=t", "-c", "user.email=t@t", "rebase", "-q", "main");
  writeFileSync(join(dir, "a.ts"), "3\n");
  const head = commit("fix");
  const input = (over = {}) => ({ record: record({ head_sha: reviewed }), pr: 7, head, profile: "backend", rescue: false, ...over });

  it("hands the record, in order, with the diff since and not main's own change", async () => {
    const r = await prepareReReview(git, input());
    expect(r.handed).toBe(true);
    if (!r.handed) return;
    expect(r.paths).toEqual(["a.ts"]);
    expect(r.text).toContain("-2\n+3");
    expect(r.text).not.toContain("m.ts");
    expect(r.text).not.toContain("main-change");
    // b.ts is a PR file but the fix did not touch it: not in the paths the diff since touches.
    expect(r.paths).not.toContain("b.ts");
    const at = ["Reviewed head:", "Current head:", "Earlier verdict:", "Record (criteria):", "Paths the diff since touches:", "Diff since the reviewed head:"].map((k) => r.text.indexOf(k));
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect(r.from_run_id).toBe("r1");
  });
  it("gives each reason for a full review", async () => {
    const reason = async (over: Record<string, unknown>) => { const r = await prepareReReview(git, input(over)); return r.handed ? "handed" : r.reason; };
    expect(await reason({ record: undefined })).toBe("no record");
    expect(await reason({ pr: 8 })).toBe("other pr");
    expect(await reason({ profile: "spec" })).toBe("other profile");
    expect(await reason({ rescue: true })).toBe("rescue");
    expect(await reason({ record: record({ head_sha: "b".repeat(40) }) })).toBe("reviewed head missing");
    writeFileSync(join(dir, "a.ts"), "x".repeat(MAX_DIFF_CHARS + 10) + "\n");
    const big = commit("big");
    expect(await reason({ head: big })).toBe("diff too long");
  });
});
