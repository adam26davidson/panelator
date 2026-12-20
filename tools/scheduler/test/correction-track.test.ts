import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { correctionCheck, correctionTargetReason } from "../src/chain/correction.ts";
import { initialChainState, normalizeChainState, transition } from "../src/chain/machine.ts";
import { applyFilerResult } from "../src/filer/apply.ts";
import { readJsonLines, type FilerDeps, type FilerInput, type TriageEntry } from "../src/filer/input.ts";
import type { GitHubClient } from "../src/github/client.ts";
import { validate } from "../src/schema/validate.ts";
import { specPathFromIssueBody, trackFromIssueBody, withoutCorrectionTrack } from "../src/spec/link.ts";
import { appendMerge, recentMerges } from "../src/state/merges.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { specOf } from "./helpers/e2e-chain.ts";

// Spec 200: the correction track's unit tests (AC-1, AC-3, AC-4, AC-5, AC-6, AC-9).

const SPEC = "specs/010-thing/spec.md";
const PARENT = "docs/product-spec.md";
/** Main holding spec 010 under a parent that lists it, as spec-present wants. */
const MAIN: Record<string, string> = {
  [SPEC]: specOf(),
  [PARENT]: `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`${SPEC}\`\n`,
  "specs/011-orphan/spec.md": specOf(),
};
const readMain = (p: string) => MAIN[p] ?? null;

describe("trackFromIssueBody and withoutCorrectionTrack (spec 200 AC-1)", () => {
  const body = "x\n\nSpec: specs/095-a/spec.md\nTrack: correction";
  it("a Track: correction line beside a valid Spec: line is the correction track", () => {
    expect(trackFromIssueBody(body)).toBe("correction");
    expect(trackFromIssueBody("Track: correction  \nSpec: specs/095-a/spec.md")).toBe("correction");
  });
  it("no valid Spec: line, another value or no Track: line is the spec-first track", () => {
    expect(trackFromIssueBody("x\n\nTrack: correction")).toBe("spec-first");
    expect(trackFromIssueBody("x\n\nSpec: specs/095-a/spec.md\nTrack: Correction ok")).toBe("spec-first");
    expect(trackFromIssueBody("x\n\nSpec: specs/095-a/spec.md")).toBe("spec-first");
    expect(trackFromIssueBody("x\n\nSpec: docs/a.md\nTrack: correction")).toBe("spec-first");
  });
  it("removes the Spec: and Track: lines and keeps every other byte", () => {
    expect(withoutCorrectionTrack(body)).toBe("x\n");
    expect(withoutCorrectionTrack("a\nSpec: specs/095-a/spec.md\nb\nTrack: correction\nc")).toBe("a\nb\nc");
    expect(withoutCorrectionTrack("no lines here")).toBe("no lines here");
    expect(trackFromIssueBody(withoutCorrectionTrack(body))).toBe("spec-first");
  });
});

describe("the spec stage's correction verdict is checked in order (spec 200 AC-3)", () => {
  const writing = { specMode: "write" as const, correctionRefused: false };
  const none = async () => [] as number[];
  it("every check passing returns null", async () => {
    expect(await correctionCheck(writing, "Fix it.", SPEC, readMain, none)).toBeNull();
  });
  it("1: outside write mode, or on an issue with a Spec: line", async () => {
    const reason = "result: correction outside write mode on an issue without a Spec: line";
    expect(await correctionCheck({ ...writing, specMode: "answer" }, "Fix it.", SPEC, readMain, none)).toBe(reason);
    expect(await correctionCheck(writing, `Fix it.\n\nSpec: ${SPEC}`, SPEC, readMain, none)).toBe(reason);
  });
  it("2: after the plan stage refused the track", async () => {
    expect(await correctionCheck({ ...writing, correctionRefused: true }, "Fix it.", SPEC, readMain, none)).toBe("result: correction refused by the plan stage");
  });
  it("3: a path that does not match or is not on main", async () => {
    expect(await correctionCheck(writing, "Fix it.", "specs/099-none/spec.md", readMain, none)).toBe("result: no spec at specs/099-none/spec.md on main");
    expect(await correctionCheck(writing, "Fix it.", "docs/x.md", readMain, none)).toBe("result: no spec at docs/x.md on main");
  });
  it("4: spec-present fails on main", async () => {
    expect(await correctionCheck(writing, "Fix it.", "specs/011-orphan/spec.md", readMain, none)).toBe("result: Parent docs/product-spec.md does not list specs/011-orphan/spec.md in its Children section");
    expect(correctionTargetReason("specs/011-orphan/spec.md", readMain)).toMatch(/does not list/);
  });
  it("5: an open spec PR", async () => {
    expect(await correctionCheck(writing, "Fix it.", SPEC, readMain, async () => [12])).toBe("result: correction with an open spec PR");
  });
});

describe("the chain's transitions on the correction track (spec 200 AC-3, AC-6)", () => {
  it("a fresh chain has correctionRefused false, and a claim written before spec 200 reads as false", () => {
    expect(initialChainState(7).correctionRefused).toBe(false);
    const { correctionRefused: _gone, ...old } = initialChainState(7);
    expect(normalizeChainState(old).correctionRefused).toBe(false);
  });
  it("a checked correction verdict runs plan on the issue track, with no PR and no reserved numbers", () => {
    const s = { ...initialChainState(7, "no Spec: line"), stage: "spec" as const, track: "spec" as const, specMode: "write" as const, reserved: { spec: 65, adr: 1 } };
    const step = transition(s, { type: "stage_ok", stage: "spec", result: { verdict: "correction", spec_path: SPEC } });
    expect(step.state).toMatchObject({ stage: "plan", track: "issue", pr: null, specMode: null, specProblem: null, reserved: { spec: null, adr: null } });
    expect(step.actions).toEqual([{ type: "run_stage", stage: "plan", attempt: 1 }]);
  });
  it("spec_first from plan enters the spec stage in write mode with the AC-6 problem and sets correctionRefused", () => {
    const s = { ...initialChainState(7), stage: "plan" as const };
    const step = transition(s, { type: "stage_ok", stage: "plan", result: { verdict: "spec_first", reason: "it adds a flag", domain: "", tasks: [] } });
    const problem = "the plan stage moved this issue to the spec-first track: it adds a flag";
    expect(step.state).toMatchObject({ stage: "spec", track: "spec", specMode: "write", specProblem: problem, correctionRefused: true, planFailures: 0 });
    expect(step.actions).toEqual([{ type: "run_stage", stage: "spec", attempt: 1 }]);
  });
});

describe("the result schemas admit the new verdicts (spec 200 AC-3, AC-5)", () => {
  it("spec-result: correction with spec_path, never with a PR", () => {
    expect(validate("spec-result", { verdict: "correction", spec_path: SPEC, findings: [] }).ok).toBe(true);
    expect(validate("spec-result", { verdict: "correction", findings: [] }).ok).toBe(false);
    expect(validate("spec-result", { verdict: "correction", spec_path: SPEC, pr_number: 3, head_sha: "a".repeat(40) }).ok).toBe(false);
  });
  it("plan-result: spec_first needs a reason and no domain or tasks", () => {
    expect(validate("plan-result", { verdict: "spec_first", reason: "adds behaviour", findings: [] }).ok).toBe(true);
    expect(validate("plan-result", { verdict: "spec_first", findings: [] }).ok).toBe(false);
    expect(validate("plan-result", { verdict: "ready", domain: "backend", tasks: [] }).ok).toBe(true);
    expect(validate("plan-result", { verdict: "ready", reason: "x" }).ok).toBe(false);
  });
});

describe("the filer's corrects field (spec 200 AC-4)", () => {
  const finding = { what: "A wrong path in spec 010", where: SPEC, evidence: "read it", noticed_how: "review" };
  async function setup() {
    const paths = statePaths(await mkdtemp(join(tmpdir(), "filer-correction-")));
    await ensureStateDirs(paths);
    const gh = {
      listIssues: vi.fn(async () => []), listOpenIssuesByAuthor: vi.fn(async () => []), listComments: vi.fn(async () => []),
      createIssue: vi.fn(async (_t: string, _b: string, _l: string[]) => 42), comment: vi.fn(async () => ({ id: 1 })),
    };
    const logs: Record<string, unknown>[] = [];
    const d: FilerDeps = {
      paths, gh: gh as unknown as GitHubClient, botLogin: "bot", classes: ["class:bug"], stopsPipelineLabel: "stops-pipeline",
      notify: async () => {}, now: () => new Date("2026-12-09T00:00:00Z"), log: (r) => logs.push(r), readMain,
    };
    const input: FilerInput = { records: [{ ref: "1", finding }], abandoned: [], open_issues: [], cursor: 0, issue_classes: ["class:bug"], stops_pipeline_label: "stops-pipeline" };
    return { d, gh, input, logs, paths };
  }
  const decide = (corrects: string, outcome: "file" | "merge_into" = "file") => ({
    summary: "s",
    decisions: [{ ref: "1", outcome, reason: "verified", ...(outcome === "merge_into" ? { issue_number: 99 } : {}), issue: { title: "Spec 010 follow-ups", body: "Fix the path.\nSpec: specs/012-x/spec.md\nTrack: correction", class: "class:bug", corrects } }],
  });

  it("a spec present on main files the issue with the two lines before the marker and logs the track", async () => {
    const { d, gh, input, logs } = await setup();
    await applyFilerResult(d, "run", input, decide(SPEC));
    const body = gh.createIssue.mock.calls[0][1];
    expect(body.endsWith(`\n\nSpec: ${SPEC}\nTrack: correction\n\n<!-- panelator-finding:run:1 -->`)).toBe(true);
    expect(body).not.toContain("specs/012-x");
    expect(body.match(/^Track:/gm)).toHaveLength(1);
    expect(trackFromIssueBody(body)).toBe("correction");
    expect(logs).toContainEqual({ kind: "track", issue: 42, track: "correction", by: "filer" });
  });
  it("a merge_into applied as file is handled the same way", async () => {
    const { d, gh, input } = await setup();
    await applyFilerResult(d, "run", input, decide(SPEC, "merge_into"));
    expect(trackFromIssueBody(gh.createIssue.mock.calls[0][1])).toBe("correction");
  });
  it("a spec missing on main or failing spec-present files the issue without either line and notes it on the triage row", async () => {
    for (const [path, reason] of [["specs/099-none/spec.md", "no spec at specs/099-none/spec.md on main"], ["specs/011-orphan/spec.md", "Parent docs/product-spec.md does not list"]]) {
      const { d, gh, input, logs, paths } = await setup();
      await applyFilerResult(d, "run", input, decide(path));
      const body = gh.createIssue.mock.calls[0][1];
      expect(body).not.toMatch(/^(Spec|Track):/m);
      expect(logs.filter((l) => l.kind === "track")).toEqual([]);
      const [row] = await readJsonLines<TriageEntry>(paths.findingsTriage);
      expect(row.reason).toContain(`corrects ignored: ${reason}`);
    }
  });

  // Spec 357: the reason's Spec and Track lines are removed as the body's are.
  const REASON = "verified\nSpec: specs/012-x/spec.md\nTrack: correction\nchecked line 3";
  const decideReason = (corrects?: string) => ({
    summary: "s",
    decisions: [{ ref: "1", outcome: "file" as const, reason: REASON, issue: { title: "Spec 010 follow-ups", body: "Fix it.", class: "class:bug", ...(corrects ? { corrects } : {}) } }],
  });
  it("a reason's Spec and Track lines are removed when no corrects is given (spec 357 AC-1)", async () => {
    const { d, gh, input, logs } = await setup();
    await applyFilerResult(d, "run", input, decideReason());
    const body = gh.createIssue.mock.calls[0][1];
    expect(body).toContain("Filer verification: verified");
    expect(body).toContain("checked line 3");
    expect(body).not.toMatch(/^\s*(Spec|Track):/m);
    expect(specPathFromIssueBody(body)).toBeNull();
    expect(trackFromIssueBody(body)).toBe("spec-first");
    expect(logs.filter((l) => l.kind === "track")).toEqual([]);
  });
  it("a refused corrects files no line from the reason (spec 357 AC-2)", async () => {
    for (const [path, reason] of [["specs/099-none/spec.md", "no spec at specs/099-none/spec.md on main"], ["specs/011-orphan/spec.md", "Parent docs/product-spec.md does not list"]]) {
      const { d, gh, input, paths } = await setup();
      await applyFilerResult(d, "run", input, decideReason(path));
      expect(gh.createIssue.mock.calls[0][1]).not.toMatch(/^\s*(Spec|Track):/m);
      const [row] = await readJsonLines<TriageEntry>(paths.findingsTriage);
      expect(row.reason).toContain(`corrects ignored: ${reason}`);
    }
  });
  it("an accepted corrects is the only spec the issue names (spec 357 AC-3)", async () => {
    const { d, gh, input } = await setup();
    await applyFilerResult(d, "run", input, decideReason(SPEC));
    const body = gh.createIssue.mock.calls[0][1];
    expect(body.endsWith(`\n\nSpec: ${SPEC}\nTrack: correction\n\n<!-- panelator-finding:run:1 -->`)).toBe(true);
    expect(body.match(/^Spec:/gm)).toHaveLength(1);
    expect(body.match(/^Track:/gm)).toHaveLength(1);
    expect(body).not.toContain("specs/012-x");
    expect(specPathFromIssueBody(body)).toBe(SPEC);
  });
});

describe("the merge record's track (spec 200 AC-9)", () => {
  it("a line with track: correction is written to merges.jsonl and read like one without it", async () => {
    const paths = statePaths(await mkdtemp(join(tmpdir(), "merges-track-")));
    await ensureStateDirs(paths);
    const now = new Date("2026-12-09T12:00:00Z");
    await appendMerge(paths, { issue: 1, pr: 2, cls: "debt", work: "system", track: "correction", at: now.toISOString() });
    await appendMerge(paths, { issue: 3, pr: 4, cls: "debt", work: "system", at: now.toISOString() });
    const lines = (await readFile(join(paths.root, "merges.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    expect(lines[0].track).toBe("correction");
    expect("track" in lines[1]).toBe(false);
    expect(await recentMerges(paths, now)).toEqual({ feature: 0, debt: 2, system: 2 });
    await writeFile(join(paths.root, "merges.jsonl"), JSON.stringify(lines[1]) + "\n" + JSON.stringify({ ...lines[1], issue: 5 }) + "\n");
    expect(await recentMerges(paths, now)).toEqual({ feature: 0, debt: 2, system: 2 });
  });
});
