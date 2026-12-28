import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { listClaims } from "../src/state/claims.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { PARENT, specOf, addNote, repoFiles, ask, SEND, runsOf, pausedRecord, connectTelegram, holdAtVerify, specDestination } from "./helpers/e2e-chain.ts";
import { git } from "./helpers/repo-pair.ts";

// Spec 251 AC-5, amended by spec 400: prove the actual resumed adapter sees the replacement.
describe("end to end: a paused chain's reserved number (spec 400 AC-3)", () => {
  const prev = { "specs/064-prev/spec.md": "# prev\n" };
  const question = { verdict: "question", question: ask("product", "Which audience should the thing serve?") };
  const oldSpec = "specs/065-x/spec.md";
  const oldAdr = "docs/decisions/0001-x.md";
  const parentWith = (path: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`specs/010-thing/spec.md\`\n- \`${path}\`\n`;

  it.each([true, false])("another holder=%s: one answered-session invocation advances without rescue", async (holdIt) => {
    let w!: ChainWorld;
    const before = (run: StageRun) => {
      w.push(run, { [oldSpec]: addNote(specOf(), `Decision: ${oldAdr}`), [oldAdr]: "# Audience\n", [PARENT]: parentWith(oldSpec) }, "held spec and ADR");
      return question;
    };
    const resumed = (run: StageRun) => {
      const path = specDestination(run);
      const adrNumber = /docs\/decisions\/(\d{4})-<slug>\.md/.exec(run.prompt)?.[1];
      expect(adrNumber).toBeDefined();
      const adr = `docs/decisions/${adrNumber}-x.md`;
      expect(run.prompt).toContain("replace earlier reservation instructions");
      expect(run.prompt).toContain("git mv");
      expect(run.prompt).toContain("update every reference to the old path");
      expect(run.prompt).toContain("do not ask the maintainer to clear a held number");
      expect(existsSync(join(run.worktree, oldSpec))).toBe(true);
      expect(existsSync(join(run.worktree, oldAdr))).toBe(true);
      if (path !== oldSpec) git(run.worktree, "mv", oldSpec.slice(0, -8), path.slice(0, -8));
      if (adr !== oldAdr) git(run.worktree, "mv", oldAdr, adr);
      const id = w.questions()[0]!.id;
      // Repair both the parent's Children entry and the spec's earlier ADR reference.
      const text = readFileSync(join(run.worktree, path), "utf8").replaceAll(oldAdr, adr);
      const parent = readFileSync(join(run.worktree, PARENT), "utf8").replaceAll(oldSpec, path);
      const sha = w.push(run, { [path]: addNote(text, `For the maintainers. (maintainer answer, question #${id})`), [PARENT]: parent }, "record answer at current destinations");
      expect(git(run.worktree, "grep", "-F", adr, "--", path)).toContain(adr);
      w.openPr(run, 12, sha, "A new spec");
      return { verdict: "revised", spec_path: path, pr_number: 12, head_sha: sha };
    };
    w = await chainWorld({
      files: { ...repoFiles({ spec: null }), ...prev }, issueBody: "Do the thing.", second: { body: "Do the other thing." }, slots: 1,
      results: { spec: [before, question, resumed], "question-check": [SEND, SEND] },
    });
    const telegram = await connectTelegram(w);
    try {
      holdAtVerify(w);
      await w.tick();
      const paused = pausedRecord(w);
      expect(paused.state.reserved).toEqual({ spec: 65, adr: 1 });
      expect(paused.session?.session_id).toBe(runsOf(w, "spec")[0]!.sessionId);
      await w.tick();
      expect(runsOf(w, "spec").map((r) => [r.branch, r.input.spec_number])).toEqual([["spec-7", "065"], ["spec-8", "066"]]);
      if (holdIt) {
        w.prs.set(40, { number: 40, head: "hand", sha: "0".repeat(40), body: "hand", state: "open", merged: false });
        w.addedByPr.set(40, ["specs/065-hand/spec.md", "docs/decisions/0001-hand.md"]);
      }
      w.reply("For the maintainers.");
      await w.tick();
      const seven = runsOf(w, "spec").filter((r) => r.branch === "spec-7");
      expect(seven).toHaveLength(2);
      expect(seven[1]!.resume?.sessionId).toBe(seven[0]!.sessionId);
      const number = holdIt ? "067" : "065";
      expect(seven[1]!.prompt).toContain(`specs/${number}-<slug>/spec.md`);
      expect(seven[1]!.prompt).toContain(`docs/decisions/${holdIt ? "0002" : "0001"}-<slug>.md`);
      expect(seven[1]!.prompt).toBe(readFileSync(join(seven[1]!.resultPath, "..", "prompt.md"), "utf8"));
      const replacementLogs = w.logs.filter((r) => r.kind === "number-reserved" && r.replaced_spec !== undefined);
      if (holdIt) expect(replacementLogs).toContainEqual(expect.objectContaining({ issue: 7, spec: "067", replaced_spec: "065", spec_held_by: "PR #40" }));
      else expect(replacementLogs).toEqual([]);
      expect(w.issueBody).toBe(`Do the thing.\n\nSpec: specs/${number}-x/spec.md`);
      const claim = (await listClaims(w.paths)).find((c) => c.issue === 7)!;
      expect(claim.state).toMatchObject({ stage: "verify", specRescues: paused.state.specRescues, rescues: paused.state.rescues });
      expect(w.labels.has("abandoned")).toBe(false);
      expect(w.notifications.filter((n) => /abandoned/i.test(JSON.stringify(n)))).toEqual([]);
      expect(w.questions()).toHaveLength(1);
    } finally { await telegram.close(); }
  }, 180_000);
});
