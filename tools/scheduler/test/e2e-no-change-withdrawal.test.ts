import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { git } from "./helpers/repo-pair.ts";
import { APPROVE, CHARTER, PARENT, expectSettled, repoFiles, runsOf } from "./helpers/e2e-chain.ts";

// Spec 541 AC-2 to AC-7: a recorded chain of a claim whose only gap is a planned bullet on main.

const DESIGN = "docs/designs/kids.md";
const planned = (slug: string, after = "") => `- planned: ${slug}\n  title: Build ${slug}\n  brief: Build the part ${slug}.\n${after ? `  after: ${after}\n` : ""}${slug === "x" ? "  issue: #7\n" : ""}`;
const design = (children: string) => `# Kids\n\nParent: ${PARENT}\n\n## Children\n\n${children}`;
const productSpec = `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`${DESIGN}\`\n`;
const claim = { verdict: "no_change", findings: [], no_change: { ground: "on_main", reason: "Events overtook the work.", evidence: [{ path: "a.txt", shows: "the line is gone" }] } };
const REASON = `${DESIGN} still plans the planned bullet x`;

describe("end to end: a claim whose only gap is planned work on main (spec 541)", () => {
  it("withdraws the bullet in a spec PR, merges it, checks the claim again on the new main and closes the issue", async () => {
    let w!: ChainWorld;
    const trees: { first?: boolean; second?: boolean } = {};
    w = await chainWorld({
      files: { "a.txt": "a\n", "docs/charter.md": CHARTER, [PARENT]: productSpec, [DESIGN]: design(planned("x") + planned("y", "x")) },
      issueBody: "Build the part x.",
      results: {
        spec: [
          claim,
          (run: StageRun) => {
            const sha = w.push(run, { [DESIGN]: design(planned("y")) }, "withdraw x");
            w.openPr(run, 12, sha, "Refs #7");
            return { verdict: "withdrawn", pr_number: 12, head_sha: sha, findings: [] };
          },
        ],
        "no-change-check": [
          (run: StageRun) => {
            trees.first = (git(run.worktree, "show", `origin/main:${DESIGN}`)).includes("planned: x");
            return { verdict: "withdraw", reasoning: REASON, findings: [] };
          },
          (run: StageRun) => {
            trees.second = !(git(run.worktree, "show", `origin/main:${DESIGN}`)).includes("planned: x");
            return { verdict: "confirm", reasoning: "main no longer plans x", findings: [] };
          },
        ],
        review: [APPROVE, APPROVE],
      },
    });
    await w.tick();
    await expectSettled(w);

    expect(w.adapter.ran.filter((s) => s !== "review")).toEqual(["spec", "no-change-check", "spec", "no-change-check"]);
    expect(trees).toEqual({ first: true, second: true });
    const specRuns = runsOf(w, "spec");
    expect(specRuns[1].input.mode).toBe("withdraw");
    expect(String(specRuns[1].input.spec_problem)).toContain(REASON);
    expect(String(specRuns[1].input.history)).toContain("THIS IS A WITHDRAWAL pull request");
    expect(String(specRuns[1].input.history)).toContain("no-change check: the claim holds, but main still plans the work");
    // The review is told what the pull request is.
    const reviewHistory = String(runsOf(w, "review")[0].input.history);
    expect(reviewHistory).toContain("THIS IS A WITHDRAWAL pull request");
    expect(reviewHistory).toContain("Events overtook the work.");
    expect(reviewHistory).toContain(REASON);
    // The second check names the withdrawal and the first reasoning.
    const second = runsOf(w, "no-change-check")[1].input as unknown as Record<string, unknown>;
    expect(String(second.no_change_claim)).toContain("the check after a withdrawal");
    expect(String(second.no_change_claim)).toContain(REASON);
    expect(String(second.no_change_claim)).toContain("#12");

    expect(w.mergeRequests).toEqual([12]);
    expect(w.issueBody).not.toContain("Spec:");
    expect(w.issueOpen).toBe(false);
    expect(w.labels.has("in-progress")).toBe(false);
    const closing = w.comments.filter((c) => c.body.startsWith("### Closed by the scheduler: this issue needs no change"));
    expect(closing).toHaveLength(1);
    expect(closing[0].body).toContain("**Planned work withdrawn by:** #12");
    expect(git(w.pair.origin, "show", `main:${DESIGN}`)).not.toContain("planned: x");
    expect(git(w.pair.origin, "show", `main:${DESIGN}`)).not.toContain("after: x");
    expect(git(w.pair.origin, "for-each-ref", "--format=%(refname:short)", "refs/heads")).not.toContain("spec-7");
    expect(w.logs.filter((l) => l.kind === "no_change")).toEqual([
      { kind: "no_change", issue: 7, by: "spec", ground: "on_main", outcome: "withdraw" },
      { kind: "no_change", issue: 7, by: "spec", ground: "on_main", outcome: "confirmed" },
    ]);
  }, 180_000);
});
