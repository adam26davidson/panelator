import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { APPROVE, CHARTER, ask, PARENT, repoFiles, runsOf } from "./helpers/e2e-chain.ts";

// Spec 541 AC-3, AC-4: the driver's checks on the withdrawn result and the withdrawal scope.

const DESIGN = "docs/designs/kids.md";
const x = "- planned: x\n  title: Build x\n  brief: Build the part x.\n  issue: #7\n";
const y = "- planned: y\n  title: Build y\n  brief: Build the part y.\n";
const design = (children: string) => `# Kids\n\nParent: ${PARENT}\n\n## Children\n\n${children}`;
const files = () => ({ "a.txt": "a\n", "docs/charter.md": CHARTER, [PARENT]: `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`${DESIGN}\`\n`, [DESIGN]: design(x + y) });
const claim = { verdict: "no_change", findings: [], no_change: { ground: "on_main", reason: "Events overtook the work.", evidence: [{ path: "a.txt", shows: "gone" }] } };
const withdraw = { verdict: "withdraw", reasoning: `${DESIGN}: planned bullet x`, findings: [] };

describe("the driver's checks on a withdrawal (spec 541)", () => {
  it("refuses withdrawn outside withdraw mode and any other verdict in withdraw mode, each as a failed run with its reason", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: files(), issueBody: "Build the part x.",
      results: {
        spec: [
          { verdict: "withdrawn", pr_number: 12, head_sha: "c".repeat(40), findings: [] },
          claim,
          { verdict: "revised", spec_path: "specs/010-x/spec.md", pr_number: 12, head_sha: "c".repeat(40), findings: [] },
          claim,
          { verdict: "correction", spec_path: "specs/001-x/spec.md", findings: [] },
        ],
        "no-change-check": [withdraw, withdraw],
      },
    });
    await w.tick();
    const spec = runsOf(w, "spec");
    expect(spec[1].input.history).toContain("result: withdrawn outside withdraw mode");
    expect(spec[3].input.history).toContain("result: revised in withdraw mode");
    expect(spec[4].input.history).toContain("result: no_change in withdraw mode");
    expect(w.issueBody).not.toContain("Spec:");
  }, 180_000);

  it("goes to verify with no Spec: line for a withdrawn result, and judges the paths by the withdrawal scope", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: files(), issueBody: "Build the part x.",
      results: {
        spec: [
          claim,
          (run: StageRun) => {
            const sha = w.push(run, { [DESIGN]: design(y), "a.txt": "changed\n" }, "withdraw x");
            w.openPr(run, 12, sha, "Refs #7");
            return { verdict: "withdrawn", pr_number: 12, head_sha: sha, findings: [] };
          },
        ],
        "no-change-check": [withdraw],
        fix: [],
        review: [],
      },
    });
    await w.tick();
    // a.txt is outside the withdrawal scope: the fix stage is asked to take it out, with the violation named.
    expect(w.adapter.ran.slice(0, 3)).toEqual(["spec", "no-change-check", "spec"]);
    expect(w.adapter.ran).toContain("fix");
    expect(String(runsOf(w, "fix")[0].input.fix_input)).toContain("a.txt: outside the withdrawal scope");
    expect(w.issueBody).not.toContain("Spec:");
  }, 180_000);

  it("a withdrawn result whose pull request is not the open spec-<n> PR at the head is a pr mismatch", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: files(), issueBody: "Build the part x.",
      results: {
        spec: [claim, (run: StageRun) => {
          const sha = w.push(run, { [DESIGN]: design(y) }, "withdraw x");
          w.openPr(run, 12, sha, "Refs #7");
          return { verdict: "withdrawn", pr_number: 12, head_sha: "c".repeat(40), findings: [] };
        }, claim],
        "no-change-check": [withdraw],
      },
    });
    await w.tick();
    expect(runsOf(w, "spec")[2].input.history).toContain("result: pr mismatch");
  }, 180_000);

  it("a withdrawn result whose pull request body fails the spec body rules is a failed run with the rule's reason", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: files(), issueBody: "Build the part x.",
      results: {
        spec: [claim, (run: StageRun) => {
          const sha = w.push(run, { [DESIGN]: design(y) }, "withdraw x");
          w.openPr(run, 12, sha, "Closes #7");
          return { verdict: "withdrawn", pr_number: 12, head_sha: sha, findings: [] };
        }, claim],
        "no-change-check": [withdraw],
      },
    });
    await w.tick();
    const history = String(runsOf(w, "spec")[2].input.history);
    expect(history).toMatch(/Refs #7|closing keyword|body/i);
    expect(history).not.toContain("pr mismatch");
  }, 180_000);

  it("a withdrawn result is accepted in decide mode while the withdrawal is pending", async () => {
    let w!: ChainWorld;
    w = await chainWorld({
      files: files(), issueBody: "Build the part x.",
      results: {
        spec: [claim,
          { verdict: "question", question: ask("other", "Does a sentence name the child?"), findings: [] },
          (run: StageRun) => {
            const sha = w.push(run, { [DESIGN]: design(y) }, "withdraw x");
            w.openPr(run, 12, sha, "Refs #7");
            return { verdict: "withdrawn", pr_number: 12, head_sha: sha, findings: [] };
          }],
        "no-change-check": [withdraw],
        review: [],
      },
    });
    await w.tick();
    const spec = runsOf(w, "spec");
    expect(spec[2].input.mode).toBe("decide");
    expect(String(spec[2].input.history ?? "")).not.toContain("outside withdraw mode");
    expect(w.adapter.ran).toContain("review");
  }, 180_000);
});
