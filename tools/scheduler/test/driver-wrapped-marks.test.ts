import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { step } from "../src/chain/driver.ts";
import { writeClaim } from "../src/state/claims.ts";
import { appendQuestionLog } from "../src/state/questions.ts";
import { withTopDesign } from "./helpers/repo-pair.ts";
import { spec, addNote, ghRoutes, setup, plan, approve as _approve, at, commitIn, head } from "./helpers/driver-harness.ts";

void _approve;
const revised = (sha: string) => ({ verdict: "revised", spec_path: "specs/010-thing/spec.md", pr_number: 12, head_sha: sha });

// Spec 529 AC-3, AC-4: a mark that prose wrapping broke across two added lines is read as the mark.
describe("driver: a wrapped maintainer-answer mark (spec 529)", () => {
  it("a spec run whose only mark is wrapped passes the mark check; one split across two hunks fails it (AC-3)", async () => {
    const lines = addNote(spec, "question #555).").split("\n");
    const variants: [string, string, boolean][] = [
      ["wrapped", addNote(spec, "Use a (maintainer\nanswer, question #555)."), true],
      ["two hunks", [lines[0], "Use a (maintainer answer,", ...lines.slice(1)].join("\n"), false],
    ];
    for (const [, text, ok] of variants) {
      let wt = "";
      const t = await setup(() => ({ spec: [(run: StageRun) => revised(commitIn(run.worktree, { "specs/010-thing/spec.md": text }))] }),
        (sha) => ghRoutes(sha, { prs: { 12: { headRef: "spec-7", head: () => head(wt), body: "Refs #7" } } }), (_p, w) => { wt = w; });
      const c = at(t.claim, { stage: "spec", track: "spec", specMode: "write", answer: "use a", answerQuestionId: 555, answerQuestionIds: [555], answerKind: "technical", recordIds: [555], recordKind: "technical" });
      await writeClaim(t.paths, c);
      const r = await step(t.deps, c);
      if (ok) {
        expect(r.claim.state.history.some((h) => h.includes("answer not marked"))).toBe(false);
        expect(r.claim.state.recordIds).toEqual([]);
      } else expect(r.claim.state.history).toContain("spec attempt 1 failed: result: answer not marked");
    }
  }, 60_000);

  it("a recording fix whose new ADR carries the mark only wrapped moves on to verify (AC-3)", async () => {
    let wt = "";
    const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: commitIn(run.worktree, { "docs/decisions/0001-store.md": "Use a. (maintainer answer,\n  question #555)\n" }), addressed: [] })] }),
      (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; });
    const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, recordAnswer: true, answerQuestionId: 555, answerQuestionIds: [555], answerKind: "technical", recordIds: [555], recordKind: "technical", answer: "Question #555: use a", pendingFixInput: "Record the decision." });
    await writeClaim(paths, c);
    const r = await step(deps, c);
    expect(r.claim.state.history.some((h) => h.includes("answer not recorded"))).toBe(false);
    expect(r.claim.state.stage).toBe("verify");
  }, 60_000);

  it("an edit to an ADR on main stays in scope when its wrapped mark is verified for the issue, and not otherwise (AC-4)", async () => {
    const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec, "docs/decisions/0001-store.md": "Use b.\n" }, "specs/010-thing/spec.md");
    for (const logged of [true, false]) {
      let wt = "";
      const { deps, claim, paths, sha } = await setup(() => ({ fix: [(run: StageRun) => ({ head_sha: commitIn(run.worktree, { "docs/decisions/0001-store.md": "Use a. (maintainer\nanswer, question #555)\n" }), addressed: [] })] }),
        (sha) => ghRoutes(sha, { prs: { 9: { head: () => head(wt) } } }), (_p, w) => { wt = w; }, files);
      if (logged) {
        mkdirSync(dirname(paths.findingsTriage), { recursive: true });
        await appendQuestionLog(paths, { issue: 7, at: "2026-10-20T00:00:00Z", event: "answered", asking_stage: "review", question_comment_id: 555, reply_comment_id: 600, answer: "use a" });
      }
      const c = at(claim, { stage: "fix", plan: plan as never, pr: { number: 9, head_sha: sha }, pendingFixInput: "Address the review." });
      await writeClaim(paths, c);
      const r = await step(deps, c);
      if (logged) expect(r.claim.state.stage).toBe("verify");
      else {
        expect(r.claim.state.stage).toBe("fix");
        expect(r.claim.state.pendingFixInput).toContain("docs/decisions/0001-store.md: outside plan file scope");
      }
    }
  }, 60_000);
});
