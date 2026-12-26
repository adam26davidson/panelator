import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { step } from "../src/chain/driver.ts";
import { agentsDir } from "../src/config.ts";
import { renderCutResumePrompt, renderPrompt, renderReplyPrompt } from "../src/stages/prompt.ts";
import { writeClaim } from "../src/state/claims.ts";
import type { Stack } from "../src/chain/types.ts";
import { approve, at, head, inputOf, plan, setup, spec } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { holdStack, stackedRepo } from "./helpers/stacked-repo.ts";

const files = withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": spec }, "specs/010-thing/spec.md");

/** Spec 473 AC-14: a world whose issue-7 worktree holds the stacked head H; the claim's `stack` is written by hand. */
async function world(holder: Record<string, string>, own: Record<string, string>, branch = "issue-7", base = files) {
  let s!: ReturnType<typeof stackedRepo>;
  const w = await setup(() => ({ review: [approve, approve] }), undefined, (_pair, wt) => {
    if (branch !== "issue-7") git(wt, "checkout", "-q", "-b", branch);
    s = stackedRepo(wt, holder, own);
    git(wt, "push", "-q", "-u", "origin", `HEAD:refs/heads/${branch}`);
  }, base);
  await holdStack(w, s);
  const stack: Stack = { ...s.stack, head: w.sha };
  const claim = (stage: "verify" | "review", patch: object = {}) => at(w.claim, { stage, plan: plan as never, pr: { number: 9, head_sha: w.sha }, stack, ...patch });
  return { ...w, s, stack, claim };
}

describe("verify judges the own patch of a stacked head (spec 473 AC-4, AC-5)", () => {
  it("passes a holder's file outside the plan and records the sorted own paths", async () => {
    const w = await world({ "other/holder.txt": "h\n", "firmware/x.c": "x\n", "agents/y.md": "y\n" }, { "a.txt": "own\n" });
    const r = await step(w.deps, w.claim("verify"));
    expect(r.claim.state.stack?.judged_paths).toEqual(["a.txt"]);
    expect(r.claim.state.stage).not.toBe("fix");
    expect(r.claim.state.sensitive).toBeFalsy();
  }, 60_000);
  it("returns the scope failure for an own file outside the plan and leaves null", async () => {
    const w = await world({ "a.txt": "holder\n" }, { "own/outside.txt": "o\n" });
    const r = await step(w.deps, w.claim("verify"));
    // Spec 482 AC-4: a scope failure takes a stacked claim off the path, so the stack is undone and the failure only noted.
    expect(r.claim.state).toMatchObject({ stage: "verify", scopeViolations: 0, stack: null });
    const history = r.claim.state.history.join("\n");
    expect(history).toContain("own/outside.txt");
    expect(history).not.toContain("holder");
    expect(r.claim.state.pendingFixInput ?? null).toBeNull();
  }, 60_000);
  it("is not judged for scope on a claim that is not stacked", async () => {
    const w = await world({ "other/holder.txt": "h\n" }, { "a.txt": "own\n" });
    const r = await step(w.deps, w.claim("verify", { stack: null }));
    expect(r.claim.state.stack).toBeNull();
    expect(r.claim.state.stage).not.toBe("fix");
  }, 60_000);
});

describe("the spec track reads the earlier text of the parent at B (spec 473 AC-4)", () => {
  const PARENT = "docs/delivery-system-design.md";
  const specText = spec.replace(/^Parent:.*$/m, `Parent: ${PARENT}`);
  const doc = (title: string, extra: string, child = "") => `${title}\n\n${extra}## Children\n\n- \`specs/010-thing/spec.md\`\n${child}`;
  const base = { "a.txt": "a\n", "specs/010-thing/spec.md": specText, [PARENT]: doc("# Delivery", "") };
  const run = async (own: Record<string, string>) => {
    const w = await world({ [PARENT]: doc("# Delivery", "holder note\n\n") }, { "specs/010-thing/spec.md": `${specText}\n`, ...own }, "spec-7", base);
    const r = await step(w.deps, w.claim("verify", { track: "spec", plan: null as never }));
    return r.claim.state;
  };
  it("passes when the own patch adds only the Children bullet", async () => {
    const st = await run({ [PARENT]: doc("# Delivery", "", "- `specs/011-x/spec.md`\n") });
    expect(st.pendingFixInput ?? "").toBe("");
    expect(st.stage).not.toBe("fix");
  }, 60_000);
  it("fails when the own patch edits the parent elsewhere", async () => {
    const st = await run({ [PARENT]: doc("# Delivery (own)", "") });
    // Spec 482 AC-4: the scope failure undoes the stack; the history names it.
    expect(st.history.join("\n")).toContain(`${PARENT}: changes outside its Children section`);
    expect(st.stack).toBeNull();
  }, 60_000);
});

describe("the review of a stacked head is handed its own patch (spec 473 AC-9)", () => {
  const runDir = (w: Awaited<ReturnType<typeof world>>) => join(w.paths.runs, readdirSync(w.paths.runs).filter((d) => d.startsWith("7-review-")).sort().at(-1)!);
  it("hands the own commit's files alone, leaves HEAD on H and names B and the pull request ahead", async () => {
    const w = await world({ "holder.txt": "h\n" }, { "own.txt": "own\n" });
    await writeClaim(w.paths, w.claim("review"));
    await step(w.deps, w.claim("review"));
    const input = inputOf(w.paths, "7-review-");
    expect(input.pr_files).toBe("A\town.txt\n");
    expect(readFileSync(join(runDir(w), "pr.diff"), "utf8")).toContain("own.txt");
    expect(readFileSync(join(runDir(w), "pr.diff"), "utf8")).not.toContain("holder.txt");
    expect(head(w.claim("review").worktree)).toBe(w.sha);
    expect(input.review_tree).toContain(w.s.B);
    expect(input.review_tree).toContain("#8");
    expect(input.review_tree).not.toContain("Comparison origin/main");
    expect(input.patch_base).toBe(w.s.B);
    const prompt = readFileSync(join(runDir(w), "prompt.md"), "utf8");
    expect(prompt).toContain(`against the head it was stacked on (${w.s.B})`);
    expect(prompt).not.toContain("merge base");
  }, 60_000);
});

describe("the review prompt names the own patch of a stacked head (spec 473 AC-10)", () => {
  const base = { mention_accounts: "`@m`", issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p", pr_files: "A\ta.txt", pr_diff_path: "/d/pr.diff" };
  const template = readFileSync(join(agentsDir, "stages", "review.md"), "utf8");
  const B = "b".repeat(40);
  it("words the fresh prompt for the own patch and no merge base", () => {
    const text = renderPrompt(template, { ...base, patch_base: B });
    expect(text).toContain(`against the head it was stacked on (${B})`);
    expect(text).toContain("own patch");
    expect(text).not.toContain("merge base");
    expect(text).not.toContain("comparison origin/main");
  });
  it("renders today's text without the field", () => {
    const text = renderPrompt(template, base);
    expect(text).toContain("against its merge base\nwith the named comparison origin/main (status letter, then path):\nA\ta.txt\nThe pull request's whole diff of the review worktree against that merge base is the file\n/d/pr.diff.");
  });
  it.each([renderReplyPrompt, renderCutResumePrompt])("words the resumed forms", (render) => {
    const r = { answer: "A", stage: "review", mode: "work", result_path: "/r", review_tree: "TREE", pr_diff_path: "/d/pr.diff" };
    const stacked = render({ ...r, patch_base: B });
    expect(stacked).toContain(`own patch against the head it was stacked on (${B})`);
    expect(stacked).not.toContain("merge base");
    expect(render(r)).toContain("The review worktree's diff against its merge base with the declared comparison origin/main");
  });
});
