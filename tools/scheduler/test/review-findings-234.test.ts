import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { NO_COUNTS, checkEarlierFindings, classifyFindings, countFindings, parseHunkRanges, type Git } from "../src/chain/review-record.ts";
import { validate } from "../src/schema/validate.ts";
import type { ReviewRecord } from "../src/state/claims.ts";
import type { ReviewResult } from "../src/types.ts";
import { git } from "./helpers/repo-pair.ts";

// Spec 234: the one-pass prompt, `earlier_findings`, its check, and the classification of a re-review's findings.
const F = (criterion: string, file = "a.txt", line = 1) => ({ criterion, file, line, scenario: "s" });
const record = (findings = [F("AC-1"), F("AC-2", "b.txt")]): ReviewRecord => ({ pr: 7, head_sha: "a".repeat(40), profile: "backend", run_id: "r1", verdict: "changes_requested", findings_on_pr: findings, criteria: [] });
const res = (over: Partial<ReviewResult> = {}): ReviewResult => ({ verdict: "changes_requested", findings_on_pr: [F("AC-1")], declined_to_judge: [], earlier_findings: [{ finding: 1, settled: false }, { finding: 2, settled: true }], ...over });

describe("review.md (spec 234 AC-1, AC-2)", () => {
  const t = readFileSync(join(agentsDir, "stages", "review.md"), "utf8").replace(/\s+/g, " ");
  it("asks for every finding in one pass", () => {
    for (const p of ["go through every acceptance criterion", "every numbered criterion of the review criteria in the profile section", "every other repository rule the diff can bear on",
      "every defect you find, all in this one result", "no limit on the number of findings", "costs a whole further round", "a first review and to a re-review alike", "including one at lines the diff since did not touch"]) expect(t).toContain(p);
  });
  it("describes earlier_findings, the seventh field, and the result line", () => {
    for (const p of ["exactly one entry for each finding of the record's `Earlier findings` list", '`{ "finding": n, "settled": true | false }`', "counting from 1", "`settled: false` is reported again in `findings_on_pr` with the same criterion",
      "with `criteria` as the sixth and `earlier_findings` as the seventh", '"earlier_findings": [{ "finding": 1, "settled": true }]']) expect(t).toContain(p);
  });
});

describe("review-result schema earlier_findings (spec 234 AC-3)", () => {
  const base = { verdict: "approve", findings_on_pr: [], declined_to_judge: [] };
  const ok = (e: unknown) => validate("review-result", e === undefined ? base : { ...base, earlier_findings: e }).ok;
  it("accepts the field absent, empty or well formed", () => {
    expect(ok(undefined)).toBe(true);
    expect(ok([])).toBe(true);
    expect(ok([{ finding: 1, settled: true }, { finding: 2, settled: false }])).toBe(true);
  });
  it("rejects the failing shapes", () => {
    for (const e of [[{ finding: 1 }], [{ settled: true }], [{ finding: 1, settled: true, x: 1 }], [{ finding: 0, settled: true }], [{ finding: "1", settled: true }], [{ finding: 1, settled: "yes" }]]) expect(ok(e)).toBe(false);
  });
});

describe("review.result event payload (spec 234 AC-6)", () => {
  const env = (payload: object) => ({ id: "e1", at: "2026-10-12T00:00:00.000Z", kind: "review.result", issue: 7, payload: { pr: 1, head_sha: "h", verdict: "approve", findings: 0, criteria_failed: [], independent: true, reviewer_model: "m", security: false, ...payload } });
  it("validates with and without the seven fields", () => {
    expect(validate("event", env({})).ok).toBe(true);
    expect(validate("event", env({ re_review: true, findings_repeated: 1, findings_introduced: 0, findings_late: 2, findings_unclassified: 0, earlier_settled: 1, earlier_unsettled: 1 })).ok).toBe(true);
    expect(validate("event", env({ re_review: false, findings_repeated: null, findings_introduced: null, findings_late: null, findings_unclassified: null, earlier_settled: null, earlier_unsettled: null })).ok).toBe(true);
    expect(validate("event", env({ findings_late: -1 })).ok).toBe(false);
    expect(validate("event", env({ re_review: null })).ok).toBe(false);
  });
});

describe("checkEarlierFindings (spec 234 AC-4)", () => {
  it("accepts a complete, consistent list", () => {
    expect(checkEarlierFindings(res(), record())).toBeNull();
  });
  it("refuses each problem, first in order", () => {
    const p = "review: re-review ";
    expect(checkEarlierFindings(res({ earlier_findings: undefined }), record())).toBe(`${p}result has no earlier_findings`);
    expect(checkEarlierFindings(res({ earlier_findings: [{ finding: 3, settled: true }, { finding: 1, settled: true }] }), record())).toBe(`${p}names earlier finding 3, which the record does not hold`);
    expect(checkEarlierFindings(res({ earlier_findings: [{ finding: 1, settled: true }, { finding: 1, settled: true }] }), record())).toBe(`${p}names earlier finding 1 twice`);
    expect(checkEarlierFindings(res({ earlier_findings: [{ finding: 1, settled: true }] }), record())).toBe(`${p}leaves out earlier finding 2`);
    expect(checkEarlierFindings(res({ findings_on_pr: [] }), record())).toBe(`${p}has earlier finding 1 unsettled with no finding citing AC-1`);
  });
  it("does not check an escalate, and accepts an absent or empty field when the record has no findings", () => {
    expect(checkEarlierFindings(res({ verdict: "escalate", earlier_findings: undefined }), record())).toBeNull();
    expect(checkEarlierFindings(res({ earlier_findings: undefined }), record([]))).toBeNull();
    expect(checkEarlierFindings(res({ earlier_findings: [] }), record([]))).toBeNull();
    expect(checkEarlierFindings(res({ earlier_findings: [{ finding: 1, settled: false }] }), record([]))).toBe("review: re-review names earlier finding 1, which the record does not hold");
  });
});

describe("parseHunkRanges (spec 234 AC-5)", () => {
  it("reads +s,c, +s and a pure deletion", () => {
    const d = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,0 +2,3 @@\n+a\n@@ -9 +12 @@\n@@ -20,2 +22,0 @@\n";
    expect(parseHunkRanges(d).get("x")).toEqual([[2, 4], [12, 12], [22, 23]]);
  });
});

describe("classification on a git repository (spec 234 AC-5)", () => {
  const dir = mkdtempSync(join(tmpdir(), "cls-"));
  git(dir, "init", "-q", "-b", "main");
  const lines = (n: number, mark = "") => Array.from({ length: n }, (_, i) => `l${i + 1}${mark && i + 1 === 20 ? mark : ""}`).join("\n") + "\n";
  writeFileSync(join(dir, "f.txt"), lines(40));
  writeFileSync(join(dir, "same.txt"), "same\n");
  writeFileSync(join(dir, "gone.txt"), "gone\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "one");
  const reviewed = git(dir, "rev-parse", "HEAD").trim();
  // Fix: change line 20 of f.txt, delete lines 30-31, remove gone.txt.
  writeFileSync(join(dir, "f.txt"), lines(40, "x").split("\n").filter((l) => l !== "l30" && l !== "l31").join("\n"));
  git(dir, "rm", "-q", "gone.txt");
  git(dir, "commit", "-qam", "two");
  const head = git(dir, "rev-parse", "HEAD").trim();
  const run: Git = async (...a) => git(dir, ...a);
  const rr = { reviewed_head: reviewed, head, paths: ["f.txt", "gone.txt"] };
  const count = (findings: ReturnType<typeof F>[], earlier?: ReviewResult["earlier_findings"], rec = record([F("AC-9", "z.txt")])) =>
    countFindings(run, res({ findings_on_pr: findings, earlier_findings: earlier }), rec, rr);

  it("classifies by distance from the hunks, the file at head and the unsettled earlier findings", async () => {
    const c = await count([
      F("AC-1", "f.txt", 20), // changed line: introduced
      F("AC-2", "f.txt", 23), // 3 away: introduced
      F("AC-3", "f.txt", 24), // 4 away: late
      F("AC-4", "f.txt", 30), // beside the pure deletion (covers s, s+1): introduced
      F("AC-5", "f.txt", 33), // 3 past the deletion's second line: introduced
      F("AC-6", "f.txt", 38), // late
      F("AC-7", "same.txt", 1), // unchanged file: late
      F("AC-8", "gone.txt", 1), // not at head: unclassified
      F("AC-9", "z.txt", 5), // matches an unsettled earlier finding
    ], [{ finding: 1, settled: false }]);
    expect(c).toEqual({ findings_repeated: 1, findings_introduced: 4, findings_late: 3, findings_unclassified: 1, earlier_settled: 0, earlier_unsettled: 1 });
    expect(c.findings_repeated! + c.findings_introduced! + c.findings_late! + c.findings_unclassified!).toBe(9);
  });
  it("counts no repeated and null earlier counts when the result has no earlier_findings", async () => {
    const c = await count([F("AC-9", "z.txt", 5)], undefined);
    expect(c).toEqual({ findings_repeated: 0, findings_introduced: 0, findings_late: 0, findings_unclassified: 1, earlier_settled: null, earlier_unsettled: null });
  });
  it("is all null when a git call fails, and never throws", async () => {
    const bad: Git = async (...a) => { if (a[0] === "diff") throw new Error("boom"); return ""; };
    expect(await countFindings(bad, res(), record(), rr)).toEqual(NO_COUNTS);
  });
  it("classifyFindings is pure", () => {
    expect(classifyFindings(res({ findings_on_pr: [F("AC-1", "a.txt", 10)], earlier_findings: undefined }), record(), new Map([["a.txt", [[10, 10] as const]]]), new Set(["a.txt"])).findings_introduced).toBe(1);
  });
});
