import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { applyFilerResult } from "../src/filer/apply.ts";
import type { FilerDeps, FilerInput } from "../src/filer/input.ts";
import type { GitHubClient } from "../src/github/client.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { APPROVE, FAIL, PLAN, agents, expectSettled, repoFiles, runsOf, specOf } from "./helpers/e2e-chain.ts";

// Spec 200 AC-11: recorded chains of the correction track, with the fake harness.

const SPEC = "specs/010-thing/spec.md";
const LINES = `Spec: ${SPEC}\nTrack: correction`;
const PLAN_SPEC = { ...PLAN, tasks: [{ id: "T1", description: "correct the spec and the code", files: ["a.txt", SPEC] }] };

/** What the findings filer creates for a `file` decision carrying `corrects` (AC-4), against `files` as main. */
async function filedBody(files: Record<string, string>): Promise<string> {
  const paths = statePaths(mkdtempSync(join(tmpdir(), "e2e-correction-filer-")));
  await ensureStateDirs(paths);
  const gh = { listIssues: vi.fn(async () => []), listOpenIssuesByAuthor: vi.fn(async () => []), listComments: vi.fn(async () => []), createIssue: vi.fn(async (_t: string, _b: string, _l: string[]) => 7) };
  const d: FilerDeps = { paths, gh: gh as unknown as GitHubClient, botLogin: "bot", classes: ["class:bug"], stopsPipelineLabel: "stops-pipeline", notify: async () => {}, now: () => new Date(), readMain: (p) => files[p] ?? null };
  const finding = { what: "Spec 010 names the wrong file", where: SPEC, evidence: "read", noticed_how: "review" };
  const input: FilerInput = { records: [{ ref: "1", finding }], abandoned: [], open_issues: [], cursor: 0, issue_classes: ["class:bug"], stops_pipeline_label: "stops-pipeline" };
  await applyFilerResult(d, "run", input, { summary: "s", decisions: [{ ref: "1", outcome: "file", reason: "verified", issue: { title: "Spec 010 follow-ups", body: "Spec 010 names the wrong file.", class: "class:bug", corrects: SPEC } }] });
  return gh.createIssue.mock.calls[0][1];
}

const originBranches = (w: ChainWorld) => git(w.pair.origin, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");
const merges = (w: ChainWorld) => {
  const file = join(w.paths.root, "merges.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>) : [];
};

describe("end to end: a correction to a landed spec lands as one reviewed PR (spec 200 AC-11)", () => {
  it("1: a filed issue with corrects runs plan, implement, verify, review and merge: one PR from issue-7, no spec-7 branch, one merge with track correction", async () => {
    const files = repoFiles();
    const body = await filedBody(files);
    expect(body).toContain(`\n\n${LINES}\n\n<!-- panelator-finding:run:1 -->`);
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({ files, issueBody: body, results: { plan: [PLAN_SPEC], implement: [a.implement(9, { "a.txt": "corrected\n", [SPEC]: specOf().replace("# ", "# Corrected: ") })], review: [APPROVE] } });
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["plan", "implement", "review"]);
    expect([...w.prs.values()].map((p) => p.head)).toEqual(["issue-7"]);
    expect(w.mergeRequests).toEqual([9]);
    expect(originBranches(w)).not.toContain("spec-7");
    expect(merges(w)).toEqual([expect.objectContaining({ issue: 7, pr: 9, track: "correction" })]);
    expect(w.onMain(SPEC)).toContain("# Corrected: ");
  }, 120_000);

  it("2: a spec stage's correction verdict appends the two lines, opens no spec PR, runs plan next and ends with one merge", async () => {
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles(), issueBody: "The test of spec 010 AC-1 does not check the file.",
      results: { spec: [{ verdict: "correction", spec_path: SPEC, findings: [] }], plan: [PLAN_SPEC], implement: [a.implement(9)], review: [APPROVE] },
    });
    await w.tick();
    await expectSettled(w);
    expect(w.adapter.ran).toEqual(["spec", "plan", "implement", "review"]);
    expect(w.issueBody).toBe(`The test of spec 010 AC-1 does not check the file.\n\n${LINES}`);
    expect([...w.prs.values()].map((p) => p.head)).toEqual(["issue-7"]);
    expect(runsOf(w, "plan")[0].branch).toBe("issue-7");
    expect(w.mergeRequests).toEqual([9]);
    expect(originBranches(w)).not.toContain("spec-7");
    expect(w.logs.filter((l) => l.kind === "track")).toEqual([{ kind: "track", issue: 7, track: "correction", by: "spec" }]);
    expect(merges(w)).toEqual([expect.objectContaining({ issue: 7, pr: 9, track: "correction" })]);
  }, 120_000);

  it("3: plan's spec_first removes both lines and runs the spec stage in write mode; a second correction verdict fails", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: repoFiles(), issueBody: `Add a --dry-run flag.\n\n${LINES}`,
      results: { plan: [{ verdict: "spec_first", reason: "a flag is new behaviour", findings: [] }], spec: [{ verdict: "correction", spec_path: SPEC, findings: [] }, FAIL] },
    });
    await w.tick();
    expect(w.issueBody).toBe("Add a --dry-run flag.\n");
    expect(w.logs.filter((l) => l.kind === "track")).toEqual([{ kind: "track", issue: 7, track: "spec-first", by: "plan", reason: "a flag is new behaviour" }]);
    const [first, second] = runsOf(w, "spec");
    expect(first.input).toMatchObject({ mode: "write", spec_problem: "the plan stage moved this issue to the spec-first track: a flag is new behaviour", spec_number: "011" });
    expect(first.branch).toBe("spec-7");
    expect(second.input.history).toContain("spec attempt 1 failed: result: correction refused by the plan stage");
    expect(w.issueBody).not.toMatch(/^(Spec|Track):/m);
    expect(w.mergeRequests).toEqual([]);
  }, 120_000);

  it("4: a correction-track PR touching tools/scheduler/ gets the security review as any sensitive PR does", async () => {
    const sensitive = "tools/scheduler/src/x.ts";
    let w!: ChainWorld;
    const a = agents(() => w);
    w = await chainWorld({
      files: repoFiles({ spec: specOf([sensitive]) }), issueBody: `Spec 010's helper does not do what AC-1 asks.\n\n${LINES}`,
      results: { plan: [{ ...PLAN, tasks: [{ id: "T1", description: "d", files: ["a.txt", sensitive] }] }], implement: [a.implement(9, { "a.txt": "pr 9\n", [sensitive]: "export const x = 1;\n" })], review: [APPROVE, APPROVE] },
    });
    await w.tick();
    await expectSettled(w);
    expect(runsOf(w, "review").map((r) => r.profile)).toEqual(["backend", "security"]);
    expect(w.mergeRequests).toEqual([9]);
    expect(merges(w)).toEqual([expect.objectContaining({ track: "correction" })]);
  }, 120_000);
});
