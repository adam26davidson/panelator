import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_DIFF_CHARS, analyzeEvidence, buildRecord, checkReReview, decideCriteria, prepareReReview, prepareReview, type Git } from "../src/chain/review-record.ts";
import { trainAhead } from "../src/chain/own-patch.ts";
import type { ChainState, Stack } from "../src/chain/types.ts";
import type { ReviewRecord } from "../src/state/claims.ts";
import type { ReviewResult } from "../src/types.ts";

const E = (criterion: string, judged: "met" | "not_met" | "not_applicable" = "met", evidence: string[] = ["a.ts:1"], carried = false) => ({ criterion, judged, evidence, carried });
const record = (over: Partial<ReviewRecord> = {}): ReviewRecord => ({
  pr: 7, head_sha: "a".repeat(40), profile: "backend", run_id: "r1", verdict: "changes_requested",
  findings_on_pr: [{ criterion: "AC-2", file: "b.ts", line: 1, scenario: "s" }],
  criteria: [E("AC-1", "met", ["a.ts:1-3"]), E("AC-2", "not_met", ["b.ts:1"]), E("AC-3", "not_applicable", []), E("AC-4", "met", ["ci"])], ...over,
});
const result = (criteria?: ReviewResult["criteria"], verdict: ReviewResult["verdict"] = "approve"): ReviewResult => ({ verdict, findings_on_pr: [], declined_to_judge: [], ...(criteria ? { criteria } : {}) });

describe("evidence lines (spec 288 AC-1, AC-2)", () => {
  const evidence = ["spec.md:20-25", "spec.md:20", "spec.md", "folder", "other.md:10", "other.md", "missing.md:1"];
  const rec = record({ criteria: [E("AC-1", "met", evidence)] });
  const gitFor = (hunks: string, fail = false): Git => async (...args) => {
    if (fail) throw new Error("git unavailable");
    if (args[0] === "cat-file") {
      if (args[2]?.endsWith(":missing.md")) throw new Error("missing");
      return "";
    }
    if (args[0] === "ls-tree") return "";
    if (args.includes("--name-only")) return "spec.md\0folder/a.md\0";
    return `diff --git a/spec.md b/spec.md\n--- a/spec.md\n+++ b/spec.md\n${hunks}`;
  };
  it.each([
    ["@@ -22 +22 @@", true],
    ["@@ -28 +28 @@", true],
    ["@@ -29 +29 @@", false],
    ["@@ -19,0 +20,2 @@", true],
    ["", true], // A named change without hunks (mode or binary).
  ])("tests old-side hunk %s with the three-line window", async (hunk, touched) => {
    const a = await analyzeEvidence(gitFor(hunk), rec, "head");
    expect(a.get("spec.md:20-25")?.touched).toBe(touched);
    expect(a.get("spec.md")?.touched).toBe(true);
    expect(a.get("folder")?.touched).toBe(true);
    expect(a.get("other.md:10")).toEqual({ touched: false, evidence: "other.md:10" });
    expect(a.get("other.md")).toEqual({ touched: false, evidence: "other.md" });
    expect(a.get("missing.md:1")?.touched).toBe(true);
  });
  it.each([
    ["@@ -5,1 +5,5 @@", "spec.md:24-29", "spec.md:24"],
    ["@@ -5,5 +5,1 @@", "spec.md:16-21", "spec.md:16"],
    ["@@ -40,1 +40,5 @@", "spec.md:20-25", "spec.md:20"],
    ["@@ -5,0 +6,4 @@\n@@ -12,2 +16,1 @@", "spec.md:23-28", "spec.md:23"],
  ])("maps untouched ranges across %s", async (hunks, range, line) => {
    const a = await analyzeEvidence(gitFor(hunks), rec, "head");
    expect(a.get("spec.md:20-25")).toEqual({ touched: false, evidence: range });
    expect(a.get("spec.md:20")).toEqual({ touched: false, evidence: line });
    expect(a.get("spec.md")?.evidence).toBe("spec.md");
  });
  it("fails closed on an operational existence-check failure", async () => {
    const base = gitFor("@@ -29 +29 @@");
    const git: Git = async (...args) => {
      if (args[0] === "cat-file") throw new Error("object unavailable");
      if (args[0] === "ls-tree") return "spec.md\0";
      return base(...args);
    };
    expect([...(await analyzeEvidence(git, rec, "head")).values()].every((e) => e.touched)).toBe(true);
  });
  it("fails closed on a failed diff and makes no git calls without evidence paths", async () => {
    const a = await analyzeEvidence(gitFor("", true), rec, "head");
    expect([...a.values()].every((e) => e.touched)).toBe(true);
    expect(await analyzeEvidence(gitFor("", true), record({ criteria: [E("AC-1", "met", ["ci", "pr-description"])] }), "head")).toEqual(new Map());
  });
});

describe("evidence against real git (spec 288)", () => {
  it("handles renames, additions, mode and binary changes, directories, and quoted paths", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rr-evidence-"));
    const g = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const commit = () => { g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "change"); return g("rev-parse", "HEAD").trim(); };
    g("init", "-q");
    mkdirSync(join(dir, "folder"));
    const quoted = "space é\tfile.md";
    const text = Array.from({ length: 60 }, (_, i) => `line ${i + 1}\n`).join("");
    for (const p of ["old.md", "mode.md", "folder/a.md", quoted]) writeFileSync(join(dir, p), text);
    writeFileSync(join(dir, "binary"), Buffer.from([0, 1, 2]));
    const before = commit();
    renameSync(join(dir, "old.md"), join(dir, "new.md"));
    chmodSync(join(dir, "mode.md"), 0o755);
    writeFileSync(join(dir, "binary"), Buffer.from([0, 2, 3]));
    writeFileSync(join(dir, "folder/a.md"), "changed\n");
    writeFileSync(join(dir, quoted), `inserted\n${text}`);
    const after = commit();
    const items = ["old.md:30", "new.md:30", "mode.md:30", "binary:1", "folder", `${quoted}:30-35`];
    const a = await analyzeEvidence(async (...args) => g(...args), record({ head_sha: before, criteria: [E("AC-1", "met", items)] }), after);
    for (const e of items.slice(0, -1)) expect(a.get(e)?.touched, e).toBe(true);
    expect(a.get(`${quoted}:30-35`)).toEqual({ touched: false, evidence: `${quoted}:31-36` });
  });
});

describe("buildRecord (AC-3)", () => {
  const ctx = { pr: 7, head_sha: "h", profile: "backend", run_id: "r" };
  it("keeps verdict, findings and criteria; none without criteria or on escalate", () => {
    const r = result([E("AC-1")], "changes_requested");
    expect(buildRecord(r, ctx)).toEqual({ ...ctx, verdict: "changes_requested", findings_on_pr: [], criteria: [E("AC-1")] });
    expect(buildRecord(result(), ctx)).toBeNull();
    expect(buildRecord(result([E("AC-1")], "escalate"), ctx)).toBeNull();
  });
});

describe("kept carried evidence (spec 288 AC-6)", () => {
  it("keeps mapped evidence and earlier judgement, without changing the result or earlier record", () => {
    const earlier = record({ criteria: [E("AC-1", "met", ["spec.md:20-25"]), E("AC-2", "not_met", ["spec.md:5"])] });
    const r = result([E("AC-1", "met", ["ci"], true), E("AC-2", "met", ["spec.md:5-8"])]);
    const before = JSON.stringify({ earlier, r });
    const decisions = decideCriteria(earlier, new Map([["spec.md:20-25", { touched: false, evidence: "spec.md:24-29" }], ["spec.md:5", { touched: true, evidence: "spec.md:5" }]]));
    const kept = buildRecord(r, { pr: 7, head_sha: "new", profile: "backend", run_id: "r2" }, { record: earlier, decisions });
    expect(kept?.criteria).toEqual([E("AC-1", "met", ["spec.md:24-29"], true), r.criteria![1]]);
    expect(JSON.stringify({ earlier, r })).toBe(before);
    expect(kept?.head_sha).toBe("new");
  });
});

describe("checkReReview (AC-7)", () => {
  const decisions = (rec = record(), touched: string[] = []) => decideCriteria(rec, new Map(rec.criteria.flatMap((c) => c.evidence).map((e) => [e, { touched: touched.includes(e), evidence: e }])));
  const baseDecisions = decisions();
  const full = (over: Record<string, ReturnType<typeof E>> = {}) => {
    const base: Record<string, ReturnType<typeof E>> = { "AC-1": E("AC-1", "met", ["a.ts:1-3"], true), "AC-2": E("AC-2", "met", ["b.ts:2"]), "AC-3": E("AC-3", "not_applicable", [], true), "AC-4": E("AC-4", "met", ["ci"]) };
    return Object.values({ ...base, ...over });
  };
  it("accepts a well-formed re-review and skips escalate", () => {
    expect(checkReReview(result(full()), record(), baseDecisions)).toBeNull();
    expect(checkReReview(result(undefined, "escalate"), record(), baseDecisions)).toBeNull();
  });
  it("ignores a carried entry's returned evidence but refuses a changed judgement", () => {
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "met", ["ci", "c.ts:1"], true) })), record(), baseDecisions)).toBeNull();
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "not_applicable", [], true) })), record(), baseDecisions)).toMatch(/carries AC-1,.*judged/);
    const description = record({ criteria: record().criteria.map((c) => c.criterion === "AC-4" ? E("AC-4", "met", ["pr-description"]) : c) });
    expect(checkReReview(result(full({ "AC-4": E("AC-4", "met", ["elsewhere:10"], true) })), description, decisions(description))).toMatch(/pr-description/);
  });
  it("refuses no criteria, a missing criterion, and each wrong carry", () => {
    expect(checkReReview(result(), record(), baseDecisions)).toMatch(/^review: re-review /);
    expect(checkReReview(result(full().filter((c) => c.criterion !== "AC-3")), record(), baseDecisions)).toMatch(/^review: re-review leaves out AC-3/);
    expect(checkReReview(result(full({ "AC-2": E("AC-2", "met", ["b.ts:2"], true) })), record(), baseDecisions)).toMatch(/not_met/);
    const cited = record({ findings_on_pr: [{ criterion: "AC-1", file: "a.ts", line: 1, scenario: "s" }] });
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "met", ["a.ts:1"], true) })), cited, decisions(cited))).toMatch(/finding/);
    expect(checkReReview(result(full({ "AC-1": E("AC-1", "met", ["a.ts:1-3"], true) })), record(), decisions(record(), ["a.ts:1-3"]))).toMatch(/a.ts:1-3 changed/);
    expect(checkReReview(result(full({ "AC-4": E("AC-4", "met", ["ci"], true) })), record(), baseDecisions)).toMatch(/ci/);
    expect(checkReReview(result(full({ "AC-9": E("AC-9", "met", ["a.ts:1"], true) })), record(), baseDecisions)).toMatch(/does not name/);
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
    const at = ["Reviewed head:", "Current head:", "Earlier verdict:", "Record (criteria):", "Per criterion:", "Paths the diff since touches:", "Diff since the reviewed head:"].map((k) => r.text.indexOf(k));
    expect(at).toEqual([...at].sort((x, y) => x - y));
    expect(at.every((x) => x >= 0)).toBe(true);
    expect(r.from_run_id).toBe("r1");
  });
  it("checks evidence outside the PR when main changes it, without expanding the handed diff", async () => {
    const r = await prepareReReview(git, input({ record: record({ head_sha: reviewed, criteria: [E("AC-1", "met", ["m.ts:1"])] }) }));
    const a = await analyzeEvidence(git, record({ head_sha: reviewed, criteria: [E("AC-1", "met", ["m.ts:1"])] }), head);
    expect(a.get("m.ts:1")?.touched).toBe(true);
    expect(r.handed && r.paths).toEqual(["a.ts"]);
    expect(r.handed && r.text).not.toContain("main-change");
  });
  it("renders ordered decisions with reason precedence, mapped evidence, and counts (spec 288 AC-3)", async () => {
    const rec = record({ findings_on_pr: [1, 2].map((n) => ({ criterion: `AC-${n}`, file: "spec.md", line: 5, scenario: "s" })), criteria: [
      E("AC-1", "not_met", ["ci", "spec.md:5"]),
      E("AC-2", "met", ["ci", "spec.md:5"]),
      E("AC-3", "met", ["ci", "pr-description", "spec.md:5"]),
      E("AC-4", "met", ["ci", "spec.md:5"]),
      E("AC-5", "met", ["spec.md:5", "spec.md:6"]),
      E("AC-6", "met", ["spec.md:20-25"]),
      E("AC-7", "not_applicable", []),
    ] });
    const fake: Git = async (...args) => {
      if (args[0] === "cat-file") return "";
      if (args.includes("--name-only")) return "spec.md\0";
      return "diff --git a/spec.md b/spec.md\n--- a/spec.md\n+++ b/spec.md\n@@ -5 +5,5 @@\n";
    };
    const r = await prepareReReview(fake, input({ record: rec }));
    expect(r.handed).toBe(true);
    if (!r.handed) return;
    expect(r.criteria).toBe(7);
    expect(r.may_carry).toBe(2);
    expect(r.decisions.map((d) => d.criterion)).toEqual(rec.criteria.map((c) => c.criterion));
    expect(r.text).toContain([
      "Per criterion:",
      "AC-1: judge again (not_met)",
      "AC-2: judge again (earlier finding)",
      "AC-3: judge again (pr-description)",
      "AC-4: judge again (ci)",
      "AC-5: judge again (spec.md:5 changed)",
      'AC-6: may carry ["spec.md:24-29"]',
      "AC-7: may carry []",
    ].join("\n"));
    expect(r.text.indexOf("Record (criteria):")).toBeLessThan(r.text.indexOf("Per criterion:"));
    expect(r.text.indexOf("Per criterion:")).toBeLessThan(r.text.indexOf("Paths the diff since touches:"));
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


describe("main update review preparation (spec 403)", () => {
  const context = { pr: 7, approved_head: "a".repeat(40), head: "b".repeat(40), base: "c".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, security: true };
  const rec = record({ verdict: "approve", findings_on_pr: [], criteria: [E("AC-1", "met", ["a.ts:1"])] });
  const gitFor = (paths = "backend/types.rs\0", commits = "1234567 Change type\n"): Git => async (...args) => {
    if (args[0] === "log") return commits;
    if (args.includes("--name-status")) return paths.split("\0").filter(Boolean).map((p) => `M\t${p}`).join("\n");
    if (args.includes("--name-only")) return args.includes("--no-renames") && args.includes(context.base) ? paths : "";
    return "";
  };
  const input = (security = false) => ({ pr: 7, head: context.head, profile: "backend", rescue: false, security, record: rec, mainUpdate: context, specPath: "specs/403/spec.md" });
  it.each([false, true])("hands each pass its own record in scoped mode (security=%s)", async (security) => {
    const out = await prepareReview(gitFor(), input(security));
    expect(out.mode).toBe("scoped"); expect(out.reason).toBeNull();
    expect(out.re_review?.handed).toBe(true);
    expect(out.main_update).toContain(context.approved_head);
    expect(out.main_update).toContain("normal and security");
    expect(out.main_update).toContain("1234567 Change type");
    expect(out.main_update).toContain("M\tbackend/types.rs");
    expect(out.main_update).toContain("Mode: scoped");
  });
  it.each([
    ["rescue", { rescue: true }],
    ["patch changed", { mainUpdate: { ...context, patch_unchanged: false } }],
    ["no approved record", { record: undefined }],
    ["no approved record", { record: { ...rec, head_sha: "x" } }],
    ["no approved record", { record: { ...rec, verdict: "changes_requested" as const } }],
    ["no approved record", { profile: "security" }],
  ])("uses full mode for %s and hands security no record", async (reason, over) => {
    const out = await prepareReview(gitFor(), { ...input(true), ...over });
    expect(out.mode).toBe("full"); expect(out.reason).toBe(reason); expect(out.re_review).toBeNull();
  });
  it.each(["agents/rules.md", "AGENTS.md", "specs/403/spec.md"])("detects changed rules %s before truncation", async (path) => {
    const out = await prepareReview(gitFor(`backend/types.rs\0${path}\0`), input(true));
    expect(out.reason).toBe("rules changed on main");
  });
  it("caps lists, counts omitted lines, and applies reason priority", async () => {
    const log = Array.from({ length: 1000 }, (_, n) => `${n} ${"x".repeat(100)}`).join("\n");
    const out = await prepareReview(gitFor("backend/x\0", log), input(true));
    expect(out.reason).toBe("main change too long");
    expect(out.main_update).toMatch(/\d+ lines omitted/);
    expect(out.main_update!.length).toBeLessThan(21_000);
    expect((await prepareReview(gitFor("AGENTS.md\0", log), input(true))).reason).toBe("rules changed on main");
    expect((await prepareReview(gitFor("AGENTS.md\0", log), { ...input(true), rescue: true })).reason).toBe("rescue");
  });
  it("ignores stale provenance and never hands security an ordinary record", async () => {
    const out = await prepareReview(gitFor(), { ...input(true), head: "other" });
    expect(out.main_update).toBeUndefined(); expect(out.re_review).toBeNull();
    const ordinary = await prepareReview(gitFor(), { ...input(false), mainUpdate: null });
    expect(ordinary.main_update).toBeUndefined(); expect(ordinary.re_review?.handed).toBe(true);
  });
});

describe("stacked update review preparation (spec 479)", () => {
  const A = "a".repeat(40);
  const stack: Stack = { pr: 7, base_pr: 8, base_issue: 3, before: "b".repeat(40), head: "c".repeat(40), base: "d".repeat(40), main_sha: "e".repeat(40), since: "t", patch_unchanged: true, judged_paths: null };
  const rec = record({ verdict: "approve", findings_on_pr: [], criteria: [E("AC-1", "met", ["a.ts:1"])], head_sha: stack.before });
  const gitFor = (paths = "other/h.ts\0", commits = "1234567 Main change\n"): Git => async (...args) => {
    if (args[0] === "merge-base") return `${A}\n`;
    if (args[0] === "log") return commits;
    if (args.includes("--name-status")) return paths.split("\0").filter(Boolean).map((p) => `M\t${p}`).join("\n");
    if (args.includes("--name-only")) return args.includes("--no-renames") && args.includes(stack.base) ? paths : "";
    return "";
  };
  const input = (security = false, over: object = {}) => ({ pr: 7, head: stack.head, profile: "backend", rescue: false, security, record: rec, mainUpdate: null, specPath: "specs/479/spec.md", stack, train: { prs: [{ number: 8, title: "Holder PR" }], unread: false }, ...over });
  it.each([false, true])("writes the stacked text in order and hands each pass its own record (security=%s)", async (security) => {
    const out = await prepareReview(gitFor(), input(security));
    expect(out.stacked).toBe(true); expect(out.mode).toBe("scoped"); expect(out.reason).toBeNull();
    expect(out.re_review?.handed).toBe(true);
    const t = out.main_update!;
    const order = [stack.before, stack.base, "#8", stack.head, stack.main_sha, "unchanged", "1234567 Main change", "#8 Holder PR", "M\tother/h.ts", "Mode: scoped"].map((x) => t.indexOf(x));
    expect(order.every((n) => n >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(t.split("\n").at(-1)).toBe("Mode: scoped");
    expect(t).toContain("approved and not yet merged");
    expect(t).not.toContain("normal and security");
  });
  it("says changed for a changed patch", async () => {
    expect((await prepareReview(gitFor(), input(false, { stack: { ...stack, patch_unchanged: false } }))).main_update).toContain("own patch is changed");
  });
  it.each([
    ["rescue", { rescue: true }],
    ["patch changed", { stack: { ...stack, patch_unchanged: false } }],
    ["no approved record", { record: undefined }],
    ["no approved record", { record: { ...rec, head_sha: "x" } }],
    ["no approved record", { record: { ...rec, verdict: "changes_requested" as const } }],
    ["no approved record", { profile: "security" }],
  ])("uses full mode for %s and hands security no record", async (reason, over) => {
    const out = await prepareReview(gitFor(), input(true, over));
    expect(out.mode).toBe("full"); expect(out.reason).toBe(reason); expect(out.re_review).toBeNull();
    expect(out.main_update!.split("\n").at(-1)).toBe(`Mode: full (${reason})`);
  });
  it.each(["agents/rules.md", "AGENTS.md", "specs/479/spec.md"])("detects rules changed on the base: %s", async (path) => {
    const out = await prepareReview(gitFor(`other/h.ts\0${path}\0`), input(true));
    expect(out.reason).toBe("rules changed on base");
  });
  it("cuts the lists but not the pull request lines, and a long title does not change the mode", async () => {
    const log = Array.from({ length: 1000 }, (_, n) => `${n} ${"x".repeat(100)}`).join("\n");
    const out = await prepareReview(gitFor("other/x\0", log), input(true, { train: { prs: [{ number: 8, title: "T".repeat(5000) }, { number: 5, title: "second" }], unread: true } }));
    expect(out.reason).toBe("base change too long");
    const t = out.main_update!;
    expect(t).toMatch(/\(\d+ lines omitted\)\n\nMode:/);
    expect(t).toContain(`#8 ${"T".repeat(5000)}`); expect(t).toContain("#5 second"); expect(t).toContain("pull requests ahead of #5 could not be read");
    expect(t.indexOf("#5 second")).toBeGreaterThan(t.indexOf("#8 "));
    const short = await prepareReview(gitFor(), input(true, { train: { prs: [{ number: 8, title: "T".repeat(5000) }], unread: false } }));
    expect(short.mode).toBe("scoped");
  });
  it("names a title that was not read and keeps the mode", async () => {
    const out = await prepareReview(gitFor(), input(false, { train: { prs: [{ number: 8, title: null }], unread: false } }));
    expect(out.main_update).toContain("#8 (title not read)"); expect(out.mode).toBe("scoped");
  });
  it("does not use a mainUpdate when the stack is given, and a claim without stack keeps the old text", async () => {
    const mu = { pr: 7, approved_head: "a".repeat(40), head: stack.head, base: "c".repeat(40), main_sha: "d".repeat(40), patch_unchanged: true, security: true };
    const out = await prepareReview(gitFor(), input(false, { mainUpdate: mu }));
    expect(out.stacked).toBe(true);
    const old = await prepareReview(gitFor(), input(false, { mainUpdate: mu, stack: null }));
    expect(old.stacked).toBeUndefined(); expect(old.main_update).toContain("scheduler's own merge of main");
  });
});

describe("the train ahead (spec 479 AC-3)", () => {
  const s = (over: Partial<Stack>): Stack => ({ pr: 7, base_pr: 8, base_issue: 3, before: "b", head: "c", base: "d", main_sha: "e", since: "t", patch_unchanged: true, judged_paths: null, ...over });
  const claim = (pr: number, head: string, stack?: Stack) => ({ state: { pr: { number: pr, head_sha: head }, stack } as unknown as ChainState });
  it("ends read at the holder", async () => {
    expect(await trainAhead(s({}), async () => claim(8, "d"))).toEqual({ prs: [8], unread: false });
  });
  it("names the claim ahead when it is itself stacked, nearest first", async () => {
    const ahead = s({ pr: 8, head: "d", base_pr: 5, base_issue: 2, base: "z" });
    const claims: Record<number, ReturnType<typeof claim>> = { 3: claim(8, "d", ahead), 2: claim(5, "z") };
    expect(await trainAhead(s({}), async (n) => claims[n] ?? null)).toEqual({ prs: [8, 5], unread: false });
  });
  it("ends unread for a missing claim and for a claim on another head", async () => {
    expect(await trainAhead(s({}), async () => null)).toEqual({ prs: [8], unread: true });
    expect(await trainAhead(s({}), async () => claim(8, "other"))).toEqual({ prs: [8], unread: true });
    expect(await trainAhead(s({}), async () => claim(9, "d"))).toEqual({ prs: [8], unread: true });
  });
  it("visits no claim twice", async () => {
    const loop = s({ pr: 8, head: "d", base_pr: 8, base_issue: 3, base: "d" });
    let reads = 0;
    const r = await trainAhead(s({}), async () => { reads++; return claim(8, "d", loop); });
    expect(reads).toBe(1); expect(r.unread).toBe(true);
  });
});
