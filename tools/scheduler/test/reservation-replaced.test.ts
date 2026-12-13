import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { PARENT, specOf, repoFiles, ask, SEND, runsOf, pausedRecord } from "./helpers/e2e-chain.ts";

// Spec 251 AC-5: a paused chain keeps its number, and a number another holder takes meanwhile is replaced on resume.
describe("end to end: a paused chain's reserved number (spec 251 AC-5)", () => {
  const prev = { "specs/064-prev/spec.md": "# prev\n" };
  const question = { verdict: "question", question: ask("product", "Which audience should the thing serve?") };
  const parentWith = (path: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n- \`${path}\`\n`;

  async function world(holdIt: boolean) {
    let w!: ChainWorld;
    const resumed = (run: StageRun) => {
      const path = `specs/${holdIt ? "067" : "065"}-x/spec.md`;
      // The answer is recorded in the spec, marked with its question's id (spec 065's answer check).
      const id = w.questions()[0]!.id;
      const sha = w.push(run, { [path]: `${specOf()}\nFor the maintainers. (maintainer answer, question #${id})\n`, [PARENT]: parentWith(path) }, "spec");
      w.openPr(run, 12, sha, "A new spec");
      return { verdict: "revised", spec_path: path, pr_number: 12, head_sha: sha };
    };
    w = await chainWorld({
      files: { ...repoFiles({ spec: null }), ...prev }, issueBody: "Do the thing.", second: { body: "Do the other thing." }, slots: 1,
      results: { spec: [question, question, resumed], "question-check": [SEND, SEND] },
    });
    await w.tick();
    return w;
  }
  const specNumbers = (w: ChainWorld) => runsOf(w, "spec").map((r) => ({ branch: r.branch, n: r.input.spec_number }));

  it("B is given 066 while A is paused on 065; a hand PR taking 065 makes A's resumed run 067", async () => {
    const w = await world(true);
    expect(pausedRecord(w).state.reserved.spec).toBe(65);
    // B (issue 8) runs its spec stage while A is paused.
    await w.tick();
    expect(specNumbers(w)).toEqual([{ branch: "spec-7", n: "065" }, { branch: "spec-8", n: "066" }]);
    w.prs.set(40, { number: 40, head: "hand", sha: "0".repeat(40), body: "hand", state: "open", merged: false });
    w.addedByPr.set(40, ["specs/065-hand/spec.md"]);
    w.reply("For the maintainers.");
    await w.tick();
    const seven = runsOf(w, "spec").filter((r) => r.branch === "spec-7");
    expect(seven.at(-1)!.input.spec_number).toBe("067");
    expect(w.logs).toContainEqual(expect.objectContaining({ kind: "number-reserved", issue: 7, spec: "067", replaced_spec: "065", spec_held_by: "PR #40" }));
    expect(w.issueBody).toBe("Do the thing.\n\nSpec: specs/067-x/spec.md");
    expect(w.questions()).toHaveLength(1);
  }, 180_000);

  it("with no other holder of 065 the resumed run is given 065 and nothing is replaced", async () => {
    const w = await world(false);
    await w.tick();
    w.reply("For the maintainers.");
    await w.tick();
    const seven = runsOf(w, "spec").filter((r) => r.branch === "spec-7");
    expect(seven.at(-1)!.input.spec_number).toBe("065");
    expect(w.logs.filter((r) => r.kind === "number-reserved" && r.replaced_spec !== undefined)).toEqual([]);
    expect(w.issueBody).toBe("Do the thing.\n\nSpec: specs/065-x/spec.md");
  }, 180_000);
});
