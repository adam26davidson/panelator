import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { loadStageDefinitions, parseStageDefinition } from "../src/stages/definition.ts";
import { implementationProfiles, resolveProfile } from "../src/profiles/resolve.ts";
import { renderCutResumePrompt,renderReplyPrompt,renderPrompt } from "../src/stages/prompt.ts";
import { validate } from "../src/schema/validate.ts";
import { checkRequest } from "../src/chain/question.ts";
import { RIG_NOT_SUPPLIED, RIG_RESUME_LEAD, RIG_UNAVAILABLE } from "../src/stages/rig-evidence.ts";

const minimal = `---
name: review
kind: agent
harness: claude
model: claude-fable-5-2
tier: strong
bounds: { timeout_min: 40, max_turns: 150, max_cost_usd: 6 }
permission: no-prompt
worktree: issue
profile: from-issue
input: stage-input
output: review-result
---
Review {{issue}} and write {{result_path}}.
`;

describe('resumed reply prompt',()=>{
 it('keeps the cited answers, conversation rules and the new result path',()=>{
  const text=renderReplyPrompt({answer:'Question #10: why not the second?\n\nQuestion #11: Use second',mode:'work',result_path:'/new/result.json',conversation:true,stage:'plan'});
  expect(text).toContain('Question #10:');expect(text).toContain('Question #11:');expect(text).toContain('change nothing');expect(text).toContain('"conversation":"settled"');expect(text).toContain('/new/result.json');
 });
 it('puts the resume tree note after the answer and before the Continue line, for a turn and a resumed run (spec 205 AC-4)',()=>{
  const note='`origin/main` moved since this stage asked.';
  for(const conversation of [true,false]){
   const base={answer:'Question #10: done',mode:'work',result_path:'/r.json',conversation,stage:'plan'};
   const without=renderReplyPrompt(base);
   const text=renderReplyPrompt({...base,resume_tree:note});
   expect(text).toBe(without.replace('Question #10: done\n\n',`Question #10: done\n\n${note}\n\n`));
   expect(text.indexOf(note)).toBeGreaterThan(text.indexOf('Question #10: done'));
   expect(text.indexOf(note)).toBeLessThan(text.indexOf('Continue plan in work mode.'));
   expect(renderReplyPrompt({...base,resume_tree:undefined})).toBe(without);
  }
 });
});

describe("parseStageDefinition", () => {
  it("parses frontmatter and body", () => {
    const d = parseStageDefinition(minimal);
    expect(d.name).toBe("review");
    expect(d.bounds).toEqual({ timeout_min: 40, max_turns: 150, max_cost_usd: 6 });
    expect(d.prompt.trim()).toBe("Review {{issue}} and write {{result_path}}.");
  });
  it("rejects a fallback on a strong-tier stage (AC-25)", () => {
    expect(() => parseStageDefinition(minimal.replace("tier: strong", "tier: strong\nfallback: claude-opus-5-6"))).toThrow(/fallback/);
  });
  it("accepts the two approved OpenAI peers as the fallback of a strong-tier stage, and no other (spec 491 AC-3)", () => {
    for (const peer of ["openai/gpt-6.3-astra", "openai/gpt-6.1-sol"]) {
      const d = parseStageDefinition(minimal.replace("tier: strong", `tier: strong\nfallback: ${peer}`));
      expect(d.fallback).toBe(peer);
      expect(d.independent).toBeFalsy();
    }
    expect(() => parseStageDefinition(minimal.replace("tier: strong", "tier: strong\nfallback: openai/gpt-6.1"))).toThrow("a strong-tier stage may not name a fallback unless independent");
  });
  it("accepts a strong-tier fallback only on an independent stage (AC-26)", () => {
    const withFallback = minimal.replace("tier: strong", "tier: strong\nfallback: claude-fable-5-2");
    const d = parseStageDefinition(withFallback.replace("tier: strong", "tier: strong\nindependent: true"));
    expect(d.fallback).toBe("claude-fable-5-2");
    expect(d.independent).toBe(true);
    expect(() => parseStageDefinition(withFallback)).toThrow(/may not name a fallback/);
    expect(() => parseStageDefinition(withFallback.replace("tier: strong", "tier: strong\nindependent: false"))).toThrow(/may not name a fallback/);
  });
  it("rejects a missing bounds field", () => {
    expect(() => parseStageDefinition(minimal.replace("max_cost_usd: 6", "x: 1"))).toThrow(/bounds/);
  });
  it("rejects an unknown harness", () => {
    expect(() => parseStageDefinition(minimal.replace("harness: claude", "harness: codex"))).toThrow(/harness/);
  });
});

describe("committed stage definitions", () => {
  it("load all eight stages with the spec's tiers", () => {
    const d = loadStageDefinitions(`${agentsDir}/stages`);
    expect(Object.keys(d).sort()).toEqual(["design", "fix", "implement", "no-change-check", "plan", "question-check", "review", "spec"]);
    expect(d.plan.tier).toBe("strong");
    expect(d.review.tier).toBe("strong");
    expect(d.implement.tier).toBe("standard");
    expect(d.fix.tier).toBe("standard");
    expect(d.plan.output).toBe("plan-result");
    expect(d.review.output).toBe("review-result");
    for (const s of Object.values(d)) expect(s.prompt).toContain("{{result_path}}");
  });
  it("define the question check as an independent pi stage with a Claude fallback (AC-12, AC-26)", () => {
    const q = loadStageDefinitions(`${agentsDir}/stages`)["question-check"];
    expect(q).toMatchObject({ harness: "pi", model: "openai/gpt-6.1-sol", independent: true, fallback: "claude-fable-5-2", input: "stage-input", tier: "strong", output: "question-check-result" });
  });
  it("the spec and plan prompts hold the no_change result and the paragraph of spec 393 AC-2", () => {
    for (const name of ["spec", "plan"] as const) {
      const t = loadStageDefinitions(`${agentsDir}/stages`)[name].prompt.replace(/\s+/g, " ");
      expect(t).toContain('{ "verdict": "no_change", "no_change": { "ground": "closing_condition" | "on_main", "reason": "...", "issue_quote": "...", "evidence": [{ "path": "...", "shows": "..." }], "merged_prs": [<n>] }, "findings": [] }');
      expect(t.split("**An issue that needs no change.**").length - 1).toBe(1);
      for (const p of ["`closing_condition`", "`on_main`", "There is no other ground", "that the work is hard", "that an open issue or an open pull request will do the work", "copied exactly", "names by path", "You close nothing yourself", "an independent check reads `main` and confirms or refuses it", "a second claim on the same chain fails the run", "open pull request or a maintainer's answer not yet recorded", "Abandonment is not a way to end an issue that needs no change", "or a question, in order to have the issue dropped"]) expect(t).toContain(p);
    }
    expect(loadStageDefinitions(`${agentsDir}/stages`).spec.prompt).toContain("commits nothing and opens no pull request");
    expect(loadStageDefinitions(`${agentsDir}/stages`).plan.prompt).toContain("write no tasks");
  });
  it("define the no-change check with the question check's settings (spec 393 AC-4)", () => {
    const d = loadStageDefinitions(`${agentsDir}/stages`);
    const { name, prompt, output, ...q } = d["question-check"];
    const { name: n2, prompt: p2, output: o2, ...c } = d["no-change-check"];
    expect(n2).toBe("no-change-check");
    expect(o2).toBe("no-change-check-result");
    expect(c).toEqual(q);
    expect(c.independent).toBe(true);
  });
  it("tells the no-change check its five conditions and to refuse on doubt (spec 393 AC-4)", () => {
    const t = loadStageDefinitions(`${agentsDir}/stages`)["no-change-check"].prompt.replace(/\s+/g, " ");
    for (const p of ["A doubt is a refusal", "`closing_condition`", "`on_main`", "No part of what the issue asks is left", "`## Children` records `issue: #<n>`", "(issue #<n>)", "non-grounds", "failures are no evidence", "do not stop at the claim's evidence paths", '{ "verdict": "confirm" | "refuse" | "withdraw", "reasoning": "...", "findings": [] }']) expect(t).toContain(p);
    expect(t).not.toContain("pnpm test");
    // Spec 541 AC-1: the third verdict and its rules.
    for (const p of ["return `withdraw`", "condition 4 alone fails", "A doubt about condition 1, 2, 3 or 5 is still a refusal", "the design's path and, for a planned bullet, its slug, for a file bullet, its spec's path", "the check after a withdrawal", "`confirm` or `refuse` only"]) expect(t).toContain(p);
  });
  it("the spec and plan prompts say a bullet on main is no reason to hold back a claim, and the spec prompt gives the withdraw mode (spec 541 AC-3, AC-8)", () => {
    const d = loadStageDefinitions(`${agentsDir}/stages`);
    for (const name of ["spec", "plan"] as const) {
      const t = d[name].prompt.replace(/\s+/g, " ");
      for (const p of ["A bullet on `main` that records the issue is no reason to hold back a claim or to withdraw the bullet first", "the chain runs the spec stage in `withdraw` mode and checks the claim again once that pull request merges", "a spec pull request that only withdraws a bullet, outside that mode, is not a way to end the issue"]) expect(t).toContain(p);
    }
    const t = d.spec.prompt.replace(/\s+/g, " ");
    expect(t.split("- `withdraw`:").length - 1).toBe(1);
    for (const p of ['{ "verdict": "withdrawn", "pr_number": <n>, "head_sha": "<40 hex>", "findings": [] }', "body starting `Refs #<n>` with no closing keyword", "every file of that spec's directory", "deleting the `after:` line when it named nothing else", "adds no bullet, no spec, no ADR and no other file", "a `decide` run carries out the", "returns `withdrawn`, not `revised`"]) expect(t).toContain(p);
  });
  it("define the spec stage as strong tier with the spec profile with a quota fallback (AC-21)", () => {
    const s = loadStageDefinitions(`${agentsDir}/stages`).spec;
    expect(s).toMatchObject({ tier: "strong", profile: "spec", output: "spec-result", harness: "claude", model: "claude-fable-5-2" });
    const stages = loadStageDefinitions(`${agentsDir}/stages`);
    for (const stage of [s, stages.review]) {
      expect(stage).toMatchObject({ independent: false, fallback: "openai/gpt-6.1-sol" });
    }
    for (const stage of [stages.plan, stages.design]) {
      expect(stage).toMatchObject({ model: "claude-fable-5-2", independent: false, fallback: "openai/gpt-6.3-astra" });
    }
  });
});

describe("the design stage (spec 029)", () => {
  const defs = loadStageDefinitions(`${agentsDir}/stages`);
  const input = {
    mention_accounts: "`@m`",
    issue: { number: 7, title: "Console", body: "Spec: specs/030-console/spec.md" }, spec: "# spec", result_path: "/tmp/r.json", profile_instructions: "Design profile.",
    spec_path: "specs/030-console/spec.md", design_problem: "missing home.tablet.png", viewports: "mobile 390x844, tablet 820x1180, desktop 1440x900",
  };
  it("is strong tier on Claude with the design profile and result schema (AC-1)", () => {
    expect(defs.design).toMatchObject({ name: "design", tier: "strong", harness: "claude", profile: "design", input: "stage-input", output: "design-result", model: "claude-fable-5-2" });
    expect(defs.design.independent).toBe(false);
  });
  it("renderPrompt fills spec_path, design_problem and viewports, and NONE when absent", () => {
    const out = renderPrompt(defs.design.prompt, input);
    expect(out).toContain("specs/030-console/spec.md");
    expect(out).toContain("missing home.tablet.png");
    expect(out).toContain("mobile 390x844");
    const bare = renderPrompt(defs.design.prompt, { ...input, spec_path: undefined, design_problem: undefined, viewports: undefined });
    expect(bare).not.toContain("{{");
    expect(bare).toContain("Why the design stage runs (missing screens and files, or earlier review findings): (none)");
  });
  it("tells the agent to render with the package's command, never hand-make a PNG, and open a Refs PR", () => {
    const t = defs.design.prompt.replace(/\s+/g, " ");
    expect(t).toContain("pnpm -F @panelator/design-stage render");
    expect(t).toContain("pnpm -F @panelator/design-stage typecheck");
    expect(t).toMatch(/Never draw, paste or edit a PNG/);
    expect(t).toContain("body starts with `Refs #<issue>`");
    expect(t).toContain("design-<issue>");
  });
});

describe("committed stage prompts (AC-1, AC-14, AC-15, AC-17)", () => {
  const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
  it.each(["plan", "implement", "fix", "review", "spec", "design", "question-check"])("%s lists stops_pipeline and its rule (spec 063 AC-2)", (n) => {
    const text = read(n);
    expect(text).toContain('"security": false, "stops_pipeline": false }');
    expect(text).toContain("stops every run or every PR");
  });
  it("plan names the implementation profiles and the areas (spec 077 AC-4)", () => {
    const text = read("plan").replace(/\s+/g, " ");
    const sentence = /The domains with an implementation profile today are:[^.]*\./.exec(text)?.[0] ?? "";
    expect([...sentence.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual(implementationProfiles(agentsDir));
    expect(text).not.toContain("firmware, infra");
    const areas = text.split(". ").find((s) => s.includes("`backend` for everything else")) ?? "";
    expect(areas).toContain("`tools/`");
    expect(areas).toContain("`agents/`");
  });
  const full = {
    mention_accounts: "`@m`",
    issue: { number: 7, title: "Add thing", body: "Spec: specs/010-thing/spec.md" },
    spec: "# spec",
    plan: { verdict: "ready" as const, domain: "backend", tasks: [] },
    pr: { number: 3, head_sha: "a".repeat(40), url: "https://example.invalid/pr/3" },
    ci: "test: success",
    findings: "f",
    fix_input: "fix this",
    history: "attempt 1 failed",
    question: "Which runtime?",
    answer: "WAMR (maintainer answer, question #99)",
    mode: "record" as const,
    decide_input: "decide it yourself",
    spec_problem: "missing spec",
    answered_questions: "#99 verified",
    reported_actions: "#98 (capability, answered t) done",
    result_path: "/tmp/r.json",
    profile_instructions: "Use cargo.",
  };
  it("review.md says the stage has no shell whatever the checks say (spec 017 AC-2)", () => {
    const t = read("review").replace(/\s+/g, " ");
    expect(t).toContain("you have no shell");
    expect(t).not.toContain("when every check succeeded");
  });
  it("review.md says how a numbered criterion of the profile section is cited (spec 176 AC-2)", () => {
    const t = read("review").replace(/\s+/g, " ");
    expect(t).toContain(
      "a repository rule (rule:<where>) and give a concrete failure scenario with file and line. " +
        "A numbered criterion of the review criteria in the profile section is a repository rule: cite it as `rule:<the criteria file's path> criterion N`, in the form that section gives; a bare `criterion N` fails validation.",
    );
  });
  for (const n of ["plan", "review", "question-check"]) {
    it(`${n}.md never tells a stage to run pnpm test without a shell condition (spec 017 AC-4)`, () => {
      const backend = resolveProfile(agentsDir, "backend").instructions;
      const out = renderPrompt(read(n), { ...full, profile_instructions: backend }).replace(/\s+/g, " ");
      for (const sentence of out.split(/\.(?: |$)/)) {
        if (sentence.includes("pnpm test")) expect(sentence).toContain("shell");
      }
    });
  }
  for (const n of ["plan", "implement", "fix"]) {
    it(`${n}.md says a files entry ending in / covers a directory (spec 049 AC-4)`, () => {
      const sentences = read(n).replace(/\s+/g, " ").split(/\.(?: |$)/);
      expect(sentences.some((s) => s.includes("`/`") && s.includes("directory"))).toBe(true);
    });
  }
  it("plan.md says when to list a directory and no longer asks for exact files (spec 049 AC-1)", () => {
    const t = read("plan").replace(/\s+/g, " ");
    expect(t.split(/\.(?: |$)/).find((s) => s.includes("`/`"))).toContain("fixtures");
    expect(t).not.toContain("exact repo-relative files");
  });
  const narrowed = /that a user could notice a change does not make it a product decision/i;
  for (const n of ["plan", "implement", "fix", "review"]) {
    it(`${n}.md carries history, answer, decide input, escalation and the follow-up rule`, () => {
      const t = read(n);
      expect(t).toContain("{{history}}");
      expect(t).toContain("{{answer}}");
      expect(t).toContain("{{decide_input}}");
      expect(t).toMatch(/`escalation`/);
      for (const f of ["kind", "question", "options", "label", "cost", "recommendation"]) expect(t).toContain(`"${f}"`);
      expect(t).toMatch(/follow-up/);
      expect(t).toMatch(narrowed);
      expect(t).not.toMatch(/a user would notice/i);
    });
  }
  for (const n of ["plan", "implement", "fix", "review", "spec"]) {
    it(`${n}.md marks a follow-up with follow_up and reply_quote, and a decide-mode new blocker with new_blocker (C2, C3)`, () => {
      const t = read(n).replace(/\s+/g, " ");
      expect(t).toMatch(/"follow_up": true` and `"reply_quote"`/);
      expect(t).toMatch(/Any other question, even with an answer present, is checked as usual\./);
      expect(t).toMatch(/"new_blocker": true/);
      // CM2: any new blocker goes to the check, which sees the question sent back.
      expect(t).toMatch(/The question check then judges it, with the question sent back and its reasoning beside it/);
      expect(t).not.toMatch(/different kind from/);
      // Tm1: the quote is from the latest reply, at least 15 characters, a question or a request.
      expect(t).toMatch(/at least 15 characters, and itself a question or a request/);
      expect(t).not.toMatch(/you must not escalate/);
    });
  }
  for (const n of ["plan", "implement", "fix"]) {
    it(`${n}.md: in decide mode a large decision is written as an ADR in docs/decisions/ (C6)`, () => {
      expect(read(n)).toMatch(/write it as an ADR in `docs\/decisions\/`/);
    });
  }
  it("review.md makes a PR's own section 3 decision a finding and an escalation (C4)", () => {
    const t = read("review");
    expect(t).toContain("`rule:delivery-system-design §3`");
    expect(t).toMatch(/of kind\s+`product` or `technical` whose question is the decision the PR made/);
  });
  it("question-check.md sends an exchange the maintainer's reply asked for, judges a decide-mode blocker against the question sent back, and does not claim to read only a file (Cl6, CM2, Tm7)", () => {
    const t = read("question-check");
    expect(t).toContain("{{answer}}");
    expect(t).toMatch(/latest reply asks something back[\s\S]*return `send`/);
    expect(t).toContain("{{decide_input}}");
    expect(t).toMatch(/same\s+question as the one sent back, in any wording, return `decide_yourself`/);
    expect(t).not.toMatch(/reads only the result file/);
  });
  it("review.md never lets a product decision pass as an agent's own ADR (Cl7)", () => {
    expect(read("review")).toMatch(/a product decision never is\s+one an agent may make/);
  });
  it("question-check.md reads the issue's answered questions and words the question it sends (C8, C10)", () => {
    const t = read("question-check");
    expect(t).toContain("{{answered_questions}}");
    expect(t).toMatch(/already settles the question, return `decide_yourself` and cite it/);
    expect(t).toMatch(/On `send`, also return `question`/);
  });
  it("question-check.md returns incomplete for a missing request and never decide_yourself for it (spec 067 AC-3)", () => {
    const t = read("question-check").replace(/\s+/g, " ");
    expect(t).toContain("incomplete");
    expect(t).toContain("must give");
    expect(t).toContain("Never return `decide_yourself` because a request is missing");
  });

  it.each(["plan", "implement", "fix", "review", "spec", "design"])("%s.md tells the stage how a request is completed (spec 067 AC-4, spec 136 AC-1)", (n) => {
    const raw = read(n);
    expect(raw.match(/request completed is not asking/g)).toHaveLength(1);
    const t = raw.replace(/\s+/g, " ");
    for (const field of ["name", "provider", "access", "setup", "amount_usd", "purpose", "charter_goal", "party", "channel", "why", "message"]) expect(t).toContain(`\`${field}\``);
    expect(t).toContain("A second incomplete request is a failed run");
  });

  it.each([["plan", "escalation"], ["implement", "escalation"], ["fix", "escalation"], ["review", "escalation"], ["spec", "question"], ["design", "question"]])("%s.md permits request in the closed field list (spec 332 AC-1)", (n, object) => {
    const t = read(n).replace(/\s+/g, " ");
    const sentences = t.match(new RegExp(`The \`${object}\` object may also carry.*?no other fields\\.`, "g"));
    expect(sentences).toHaveLength(1);
    const expected = `The \`${object}\` object may also carry \`follow_up\` with \`reply_quote\`, \`new_blocker\`, and \`request\`, as this prompt describes; no other fields.`;
    expect(sentences![0]).toBe(expected);
    expect(t).toContain(`${expected} **A request for a credential, funds or a first contact.**`);
  });

  it("question-check.md lists reported actions apart and sends a follow-up when the blocker still stands (spec 062 AC-2)", () => {
    const t = read("question-check").replace(/\s+/g, " ");
    expect(t).toContain("{{reported_actions}}");
    expect(t).toContain("already settles the question, return `decide_yourself` and cite it");
    for (const p of ["is not a decision", "still stands", "who carries it out"]) expect(t).toContain(p);
  });
  it("question-check.md says both answer lists reach rewrite predecessors, with provenance and no broader authority (spec 331 AC-4)", () => {
    const t = read("question-check").replace(/\s+/g, " ");
    const answered = t.slice(t.indexOf("The product and technical answers"), t.indexOf("{{answered_questions}}"));
    const reported = t.slice(t.indexOf("Capability answers on this issue"), t.indexOf("{{reported_actions}}"));
    for (const section of [answered, reported]) {
      expect(section).toContain("on this issue, and on the predecessors it replaced by scheduler-recorded rewrites");
      expect(section).toContain("where it was asked");
      expect(section).toContain("not any broader authority");
    }
    expect(answered).toContain("(asked on #<source>; rewritten as #<successor>, then as #<next>)");
    expect(answered).toContain("judge whether that answer actually settles this question");
    expect(reported).toContain("rewrite path");
    expect(t).toContain("already settles the question, return `decide_yourself` and cite it");
    expect(t).toContain("it settles a later question only if that action was carried out");
    expect(t).toContain("still stands after its answer, and your own investigation does not show the blocker gone, return `send`");
    expect(t).toContain("Word that `send` as a follow-up on the earlier answer");
    expect(t).toContain("is always `send`");
  });

  for (const n of ["plan", "review", "question-check"]) {
    it(`${n}.md says how to return the result without a write tool (T1)`, () => {
      expect(read(n)).toMatch(/If you have no tool that can write files, give the result instead as the last thing in your\s+final message/);
    });
  }
  it("review.md names all five result fields and the cited answers", () => {
    const t = read("review");
    for (const f of ["verdict", "findings_on_pr", "declined_to_judge", "escalation", "findings"]) expect(t).toContain(`"${f}"`);
    expect(t).toMatch(/exactly these five fields/);
    expect(t).toContain("{{answered_questions}}");
  });
  it("plan.md hands its questions to the spec stage", () => {
    expect(read("plan")).not.toMatch(/for the maintainer/);
  });
  it("fix.md names the push `git push origin HEAD` (spec 523 AC-4, replacing spec 149 AC-6)", () => {
    const t = readFileSync(join(agentsDir, "stages", "fix.md"), "utf8");
    const para = [
      "The worktree is on the pull request's head. When `main` had moved, the",
      "scheduler rebased the branch onto `origin/main` and pushed that rebase",
      "to the pull request before this run, so the head you start from is",
      "already on the remote branch: commit on it and push with",
      "`git push origin HEAD`, which pushes it to the branch of the same name",
      "on origin whatever upstream the local branch has. Never force-push. A",
      "push that git refuses before it reaches origin (a message about the",
      "upstream or `push.default`) is not a rejection: push again with that",
      "command. If your push is still rejected, the branch moved while you",
      "worked: push nothing, return the head you have, and say so in",
      "`findings`.",
    ].join("\n");
    expect(t).toContain(`\n\n${para}\n\nAddress each item`);
    expect(t).not.toContain("push with a plain");
  });
  it("implement.md pushes with `git push -u origin HEAD` (spec 523 AC-5)", () => {
    const t = readFileSync(join(agentsDir, "stages", "implement.md"), "utf8");
    expect(t).toContain("Then push the branch with `git push -u origin HEAD` and open a pull request with `gh pr create`\nwhose body starts with \"Closes #<issue>\".");
  });
  it("implement.md forbids a closing keyword before another issue (spec 537 AC-6)", () => {
    const raw = readFileSync(join(agentsDir, "stages", "implement.md"), "utf8");
    expect(raw).toContain("whose body starts with \"Closes #<issue>\".");
    const t = raw.replace(/\s+/g, " ");
    expect(t).toContain("whose body starts with \"Closes #<issue>\". Write no closing keyword (`closes`, `fixes`, `resolves` and their other forms) before any other issue reference anywhere in the description: GitHub closes that issue when the pull request merges, and the scheduler sends such a description back to the fix stage.");
  });
  it("fix.md has the run bring the pull request's description up to date (spec 222 AC-7)", () => {
    const t = readFileSync(join(agentsDir, "stages", "fix.md"), "utf8").replace(/\s+/g, " ");
    const at = t.indexOf("When the run edits the pull request's description");
    expect(at).not.toBe(-1);
    expect(t).toContain(
      "When the run edits the pull request's description, it reports only commands this run " +
        "actually ran, each with the output it observed, quoted rather than paraphrased where a " +
        "criterion asks for output; a check the plan or spec names which the run did not make is " +
        "stated as not run, never described as done.",
    );
    const before = t.slice(0, at);
    for (const phrase of [
      "gh pr view <number> --json body --jq .body",
      "gh pr edit <number> --body-file",
      "that the head now contradicts",
      "replace that output with what you observed",
      "observed before this fix",
      "one line for each item you addressed",
      "Keep the first line",
      "`Track: correction`",
      "no closing keyword",
      "you made no commit",
      "your push was rejected",
      "say so in `findings`",
    ]) {
      expect(before).toContain(phrase);
    }
  });
  it("spec.md and fix.md tell the stage to write the mark on one line (spec 529 AC-5)", () => {
    for (const n of ["spec", "fix"]) expect(read(n)).toMatch(/Write\s+the\s+mark\s+on\s+one\s+line,\s+with\s+no\s+line\s+break\s+inside\s+it/);
  });
  it("fix.md marks a recorded ADR", () => {
    expect(read("fix")).toContain("(maintainer answer, question #");
  });
  it("spec.md marks answers, refers with Refs and never switches branches", () => {
    const t = read("spec");
    expect(t).toContain("Refs #");
    expect(t).toContain("(maintainer answer, question #");
    expect(t).toContain("docs/product-spec.md");
    expect(t).not.toMatch(/git (checkout|switch|branch)/);
    expect(t).toMatch(narrowed);
    expect(t).not.toMatch(/a user would notice/i);
    for (const m of ["write", "answer", "revise", "decide", "record"]) expect(t).toContain(`\`${m}\``);
  });
  it("spec.md records a maintainer answer in any mode, not only in record mode (AC-18)", () => {
    const t = read("spec");
    expect(t).toMatch(/Whenever a maintainer answer is present \(in any mode\),\s+write it where it belongs/);
    expect(t).toMatch(/product answer into `docs\/product-spec\.md` or the top design/);
    expect(t).toMatch(/the top designs in full, only while recording a maintainer's product answer or a maintainer's answer that changes a protected statement there\./);
    expect(t).not.toMatch(/in `record`\s+mode\./);
  });
  it("question-check.md quotes the narrowed rule and always sends a change to a recorded decision", () => {
    const t = read("question-check");
    expect(t).toMatch(narrowed);
    expect(t).not.toMatch(/a user would notice/i);
    expect(t).toMatch(/recorded maintainer decision.*always.*send/s);
    for (const p of ["{{question}}", "{{spec}}", "{{history}}"]) expect(t).toContain(p);
  });
  it("question-check.md says when to set protected_change (spec 121 AC-6)", () => {
    const t = read("question-check");
    expect(t).toContain('"protected_change": true');
    expect(t).toContain("whatever kind the question carries");
  });
  it.each(["spec", "design"])("%s.md never asks to change a protected statement as a capability question (spec 121 AC-6)", (n) => {
    expect(read(n)).toContain("never `capability`");
  });
  it("spec.md and the spec review criteria open the top designs to a protected-change answer (spec 121 AC-6)", () => {
    const phrase = "a maintainer's answer that changes a protected statement there";
    expect(read("spec")).toContain(phrase);
    expect(read("spec")).toContain("the document that holds the statement");
    expect(readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8")).toContain(phrase);
  });
  it("spec.md has the spec PR write the design-tree entry of a recorded answer (spec 397 AC-3)", () => {
    const t = read("spec").replace(/\s+/g, " ");
    for (const p of ["The design-tree entry of a recorded answer.", "## Later decisions", "in the same spec PR", "only for that answer's entry"]) expect(t).toContain(p);
    expect(t).not.toContain("plans the entry's change for the implementation PR");
  });
  it("the spec review criteria check the design-tree entry (spec 397 AC-5)", () => {
    const raw = readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8");
    const start = raw.search(/^14\. /m);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = raw.slice(start + 3);
    const next = rest.search(/^\d+\. /m);
    const crit14 = (next < 0 ? rest : rest.slice(0, next)).replace(/\s+/g, " ");
    expect(crit14).toContain("## Later decisions");
    expect(crit14).toContain("a missing entry is a finding");
    const c5 = raw.slice(raw.search(/^5\. /m), raw.search(/^6\. /m));
    expect(c5).toContain("docs/design-tree.md");
  });
  it("spec.md, the spec review criteria and specs/README.md state the mark on a spec not yet built (spec 141 AC-5)", () => {
    const phrase = "applying once NNN is built";
    expect(read("spec")).toContain(phrase);
    expect(readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8")).toContain(phrase);
    expect(readFileSync(`${agentsDir}/../specs/README.md`, "utf8")).toContain(phrase);
  });
  it("spec.md, plan.md, the spec review criteria and specs/README.md state that section 4 names each sensitive path (spec 196 AC-5)", () => {
    const phrase = "as a backticked repo-relative path";
    const criteria = readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8");
    expect(read("spec")).toContain(phrase);
    expect(read("plan")).toContain(phrase);
    expect(criteria).toContain(phrase);
    expect(readFileSync(`${agentsDir}/../specs/README.md`, "utf8")).toContain(phrase);
    expect(read("spec")).toContain("**Sensitive paths in section 4.**");
    expect(criteria).toMatch(/^9\. /m);
  });
  it("spec.md, the spec review criteria and specs/README.md state how section 4 is read; plan.md says a glob lists nothing (spec 264 AC-5)", () => {
    const flat = (t: string) => t.replace(/\s+/g, " ");
    const spec = flat(read("spec"));
    const para = spec.slice(spec.indexOf("**Sensitive paths in section 4.**"), spec.indexOf("**Pull request.**"));
    const criteriaRaw = readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8");
    const phrases = ["whatever its sentence says", "in full from the repository root", "lists nothing"];
    for (const text of [para, flat(criteriaRaw), flat(readFileSync(`${agentsDir}/../specs/README.md`, "utf8"))]) {
      for (const p of phrases) expect(text).toContain(p);
    }
    expect(flat(read("plan"))).toContain("lists nothing");
    expect(criteriaRaw).toMatch(/^10\. /m);
  });
  it("spec.md tells the spec stage to search for the tests that pin what the spec changes (spec 275 AC-3)", () => {
    const spec = read("spec").replace(/\s+/g, " ");
    const at = ["**Marking superseded text.**", "**The tests that pin what the spec changes.**", "**The spec's field set.**"].map((h) => spec.indexOf(h));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const para = spec.slice(at[1], at[2]);
    for (const p of [
      "every criterion of an earlier spec that the spec amends or supersedes",
      "every existing file the spec has the implementation change",
      "those that import it",
      "Read each hit",
      "in the interfaces and files section",
    ]) expect(para).toContain(p);
    expect(para).not.toContain("{{");
  });
  it("spec.md says who carries out a verification and gives the review no command to run (spec 308 AC-3)", () => {
    const spec = read("spec").replace(/\s+/g, " ");
    const heading = "**Who carries out a verification.**";
    const at = ["**The spec's field set.**", heading, "**Sensitive paths in section 4.**"].map((h) => spec.indexOf(h));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(spec.split(heading).length - 1).toBe(1);
    const para = spec.slice(at[1], at[2]);
    for (const p of [
      "The plan, review and question-check stages have no shell",
      "Only the spec, design, implement and fix stages can run a command",
      "gives the review no command to run",
      "a test that `pnpm test` runs",
      "a step of a CI workflow",
      "as a claim, not as evidence",
      "A check given to the review is one it does by reading",
      "say which stage carries it out",
    ]) expect(para).toContain(p);
    expect(para).not.toContain("{{");
  });
  it("spec.md, the spec review criteria and specs/README.md state when a UI-domain spec says `Screens: none` (spec 273 AC-8)", () => {
    const flat = (t: string) => t.replace(/\s+/g, " ");
    const criteriaRaw = readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8");
    for (const text of [read("spec"), criteriaRaw, readFileSync(`${agentsDir}/../specs/README.md`, "utf8")]) {
      for (const p of ["`Screens: none`", "needs no design decision"]) expect(flat(text)).toContain(p);
    }
    expect(criteriaRaw).toMatch(/^11\. /m);
  });
  it("spec.md, specs/README.md and the spec review criteria state how a landed design is changed (spec 360 AC-8)", () => {
    const flat = (t: string) => t.replace(/\s+/g, " ");
    const criteriaRaw = readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8");
    const spec = flat(read("spec"));
    const readme = flat(readFileSync(`${agentsDir}/../specs/README.md`, "utf8"));
    for (const text of [spec, readme, flat(criteriaRaw)]) {
      for (const p of ["ADR 0037", "type-only fix that the design type check needs"]) expect(text).toContain(p);
    }
    for (const text of [spec, readme]) expect(text).toContain("only when no render changes");
    expect(flat(criteriaRaw)).toContain("says why every render there stays true");
    expect(criteriaRaw).toMatch(/^13\. /m);
  });
  it("spec.md, the spec profile and specs/README.md say a spec PR rewrites the siblings' after: and keeps the issue (spec 212 AC-3, AC-4)", () => {
    const flat = (t: string) => t.replace(/\s+/g, " ");
    const spec = flat(read("spec"));
    const para = spec.slice(spec.indexOf("**A design's breakdown.**"), spec.indexOf("**A split.**"));
    expect(para).toContain("rewrites every sibling `after:` that names the child's slug to the spec's path");
    expect(para).toContain("names no sibling");
    expect(para).toContain("is how the scheduler judges the child done");
    expect(para).toContain("before the implementation exists");
    expect(flat(readFileSync(`${agentsDir}/profiles/spec/instructions.md`, "utf8"))).toContain(
      "with the file bullet, keeping `(issue #<n>)`, and rewrites each sibling's `after: <slug>` to the spec's path",
    );
    const readme = flat(readFileSync(`${agentsDir}/../specs/README.md`, "utf8"));
    expect(readme).toContain("rewrites the siblings' `after:` references from the slug to the spec's path");
    expect(readme).toContain("requires `issue #<n>` on a spec bullet named by an `after:`");
  });
  it("spec.md, the spec review criteria and specs/README.md give both forms of a split (spec 388 AC-6)", () => {
    const flat = (t: string) => t.replace(/\s+/g, " ");
    const spec = flat(read("spec"));
    const start = spec.indexOf("**A split.**");
    const end = spec.indexOf("**Recording a maintainer answer.**");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const para = spec.slice(start, end);
    for (const p of [
      "A split takes one of two forms",
      "rules a nested sub-design out for its children",
      "`docs/designs/product-v0-build.md`",
      "Write no sub-design",
      "No new bullet records this issue's number",
      "to the slugs of the new bullets",
      "keeping this issue's number",
      "rewrite every sibling `after:` that names the split child to the sub-design's path",
      "stay blocked until every child of the sub-design is done",
    ]) expect(para).toContain(p);
    expect(spec.split("**A split.**")).toHaveLength(2);
    const criteria = flat(readFileSync(`${agentsDir}/profiles/spec/review-criteria.md`, "utf8"));
    expect(criteria).toContain("takes the form its parent design gives");
    expect(criteria).toContain("The other form is a finding under this criterion");
    expect(flat(readFileSync(`${agentsDir}/../specs/README.md`, "utf8"))).toContain("sibling planned bullets in that parent");
  });
  it("plan.md shows section 4's paths and the sensitive globs and says what the plan need not open (spec 305 AC-5 to AC-9)", () => {
    const t = read("plan").replace(/\s+/g, " ");
    const order = ["A `files` entry satisfies the plan's file scope only", "{{listed_paths}}", "{{sensitive_globs}}", "Set `domain` to the profile"].map((p) => t.indexOf(p));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const p of ["{{listed_paths}}", "{{sensitive_globs}}"]) expect(t.split(p)).toHaveLength(2);
    for (const p of [
      // AC-5
      "interfaces and files section as the scope gate reads it",
      "the whole list of sensitive paths",
      "`dir/` matches everything under `dir`, `*` matches within a segment and `**` across segments",
      "is covered when it is on the first list or under a directory on it that ends in `/`",
      "a file that matches a glob and is not covered is the `spec_gap` the paragraph above describes",
      "all the plan needs for that judgement, so it does not open `agents/sensitive-paths.txt`, the scheduler's scope gate or spec parser, or another spec",
      // AC-6
      "the whole spec file as it is on `main`, and the plan does not open that file",
      // AC-7
      "Begin with the listed files the tasks will change, opening them together in the first turn",
      "search for what the change can break (callers, and tests that assert what a criterion changes)",
      "The byte counts say what opening a file whole costs",
      "search for the names the criteria use and read those ranges",
      // AC-8
      "The rule above and the files the tasks list settle the domain",
      "whether the design stage runs (the driver reads that from the spec's UI design section)",
      "which checks a diff runs do not depend on anything the plan can find",
      "opens nothing under `agents/profiles/`, `tools/scheduler/` or `tools/test-affected/` for the domain's sake",
      // AC-9
      "is read wherever it lies, the scheduler's own sources and the stage prompts included",
      "a spec that cannot be built as written is still a `spec_gap`",
    ]) expect(t).toContain(p);
  });
  it("only the plan's and the spec's prompts hold the lists they are handed, rendered or (none) (spec 305 AC-3, spec 307 AC-2, AC-4)", () => {
    const holders = { listed_paths: ["plan"], sensitive_globs: ["plan", "spec"], cited_paths: ["spec"] };
    for (const [key, stages] of Object.entries(holders)) {
      expect(Object.values(loadStageDefinitions(`${agentsDir}/stages`)).filter((d) => d.prompt.includes(`{{${key}}}`)).map((d) => d.name).sort()).toEqual(stages);
    }
    const set = renderPrompt(read("plan"), { ...full, listed_paths: "- `a.ts` (file, 1 bytes)", sensitive_globs: "- `agents/`" });
    expect(set).toContain("- `a.ts` (file, 1 bytes)");
    expect(set).toContain("- `agents/`");
    const unset = renderPrompt(read("plan"), full);
    expect(unset).toContain("this issue's worktree:\n(none)\n");
    expect(unset).toContain("the whole list of sensitive paths:\n(none)\n");
  });
  it("spec.md shows the cited paths and the sensitive globs and says what the spec run need not open (spec 307 AC-5 to AC-10)", () => {
    const t = read("spec").replace(/\s+/g, " ");
    const order = ["{{cited_paths}}", "{{sensitive_globs}}", "**What to do in each mode.**"].map((p) => t.indexOf(p));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const p of ["{{cited_paths}}", "{{sensitive_globs}}"]) expect(t.split(p)).toHaveLength(2);
    for (const p of [
      // AC-5
      "Every file, directory and spec that the issue's title and body name and that exists in this issue's worktree: {{cited_paths}}",
      "found mechanically: it can hold a path that does not matter and miss one the issue words differently",
      "the whole list of sensitive paths: {{sensitive_globs}}",
      "`dir/` matches everything under `dir`, `*` matches within a segment and `**` across segments",
      "this list is all the spec needs to name the sensitive files in its interfaces and files section",
      "does not open `agents/sensitive-paths.txt`, or the scheduler's scope gate or spec parser",
      // AC-6
      "Begin with the cited files the fix concerns, opening them together in the first turn",
      "The byte counts say what opening a file whole costs",
      "search for the criterion or the name and read that range",
      "Then make the searches for the tests that pin the change",
      // AC-7
      "reserved for this run and free on `main` and in open pull requests (ADR 0011)",
      "lists neither `specs/` nor `docs/decisions/` nor the open pull requests to check them",
      "by its number, as `ls -d specs/NNN-*`, not by listing `specs/`",
      // AC-8
      "with the profile text above, hold everything about a spec's form",
      "opens neither `specs/README.md`, nor the specs that define the form (001 section 10, 039, 196 and 200), nor another spec as a model",
      "another spec is opened for what it asks",
      "takes precedence over the profile text's pointer to `specs/README.md` and spec 001 section 10",
      "a bug, debt, dependency or tooling spec may name a top design as its parent directly",
      "a spec that would contradict its parent is a change to the parent first",
      "`Screens: <name>, <name>`, naming each screen, and the flow diagram, the artifact for each screen and state (a catalogue story or a token prototype in `design/`, which the design stage renders), the component mapping and the interaction notes",
      // AC-9
      "without printing the section",
      "find the heading's line with a search, read only the section's last bullets (or, for a planned child, the lines of its own planned bullet)",
      "write the bullet in their form",
      // AC-10
      "is read wherever it lies, `specs/README.md`, the list of sensitive paths, the scheduler's sources and the stage prompts included",
      "Nothing here changes the search for the tests that pin a change, what may be returned as a question, or the correction track",
    ]) expect(t).toContain(p);
  });
  it("every committed prompt renders with a full StageInput", () => {
    for (const d of Object.values(loadStageDefinitions(`${agentsDir}/stages`))) expect(() => renderPrompt(d.prompt, full)).not.toThrow();
  });
});

describe("renderPrompt", () => {
  const input = {
    mention_accounts: "`@m`",
    issue: { number: 7, title: "Add thing", body: "Spec: specs/010-thing/spec.md" },
    spec: "# spec",
    result_path: "/tmp/r.json",
    profile_instructions: "Use cargo.",
  };
  it("fills placeholders", () => {
    const out = renderPrompt("Issue #{{issue}}\n{{spec}}\n{{profile_instructions}}\n-> {{result_path}}", input);
    expect(out).toContain("#7 Add thing");
    expect(out).toContain("Spec: specs/010-thing/spec.md");
    expect(out).toContain("# spec");
    expect(out).toContain("Use cargo.");
    expect(out).toContain("-> /tmp/r.json");
  });
  it("renders plan as JSON and empty optionals as (none)", () => {
    const out = renderPrompt("{{plan}} | {{ci}}", { ...input, plan: { verdict: "ready", domain: "backend", tasks: [] } });
    expect(out).toContain('"verdict": "ready"');
    expect(out).toContain("| (none)");
  });
  it("renders plan open issues and the waiting rule (spec 391)", () => {
    expect(renderPrompt("{{open_issues}}", input)).toBe("(none)");
    const template = readFileSync(join(agentsDir, "stages", "plan.md"), "utf8");
    const rendered = renderPrompt(template, { ...input, open_issues: "#5 Shared type" });
    expect(rendered).toContain("#5 Shared type");
    expect(rendered).not.toContain("{{open_issues}}");
    for (const text of ['"verdict": "waiting"', '"waits_for": [5]', "what each provides", "no open issue carries the missing work", "neither `domain` nor `tasks`"]) expect(rendered).toContain(text);
    expect(renderPrompt(template, input)).toContain("Open issues other than this one:\n(none)");
  });
  it("renders the plan's two lists, (none) when absent (spec 305 AC-3)", () => {
    expect(renderPrompt("{{listed_paths}}|{{sensitive_globs}}", input)).toBe("(none)|(none)");
    const lists = { listed_paths: "- `a` (directory)\n- `b.ts` (not in the worktree)", sensitive_globs: "- `agents/`" };
    expect(renderPrompt("{{listed_paths}}|{{sensitive_globs}}", { ...input, ...lists })).toBe(`${lists.listed_paths}|${lists.sensitive_globs}`);
  });
  it("renders the spec run's cited paths, (none) when absent (spec 307 AC-3)", () => {
    expect(renderPrompt("{{cited_paths}}", input)).toBe("(none)");
    expect(renderPrompt("{{cited_paths}}", { ...input, cited_paths: "- `a` (directory)" })).toBe("- `a` (directory)");
  });
  it("renders the spec 006 placeholders, (none) when absent", () => {
    expect(renderPrompt("{{mode}}|{{history}}|{{answer}}", { ...input, mode: "revise", history: "h" })).toBe("revise|h|(none)");
    expect(renderPrompt("{{question}}{{decide_input}}{{spec_problem}}{{answered_questions}}", input)).toBe("(none)".repeat(4));
    expect(renderPrompt("{{reported_actions}}", input)).toBe("(none)");
    expect(renderPrompt("{{reported_actions}}", { ...input, reported_actions: "#1 (capability)" })).toBe("#1 (capability)");
  });
  it("renders spec_number and adr_number, (none) when absent (spec 065 AC-6)", () => {
    expect(renderPrompt("{{spec_number}}|{{adr_number}}", { ...input, spec_number: "065", adr_number: "0011" })).toBe("065|0011");
    expect(renderPrompt("{{spec_number}}|{{adr_number}}", input)).toBe("(none)|(none)");
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    expect(read("spec")).not.toContain("next free number");
    expect(read("spec")).toContain("specs/{{spec_number}}-<slug>/spec.md");
    for (const n of ["spec", "implement", "fix"]) expect(read(n), n).toContain("docs/decisions/{{adr_number}}-<slug>.md");
  });
  it("tells the fix and spec stages how to move a spec and that the issue body is the scheduler's (spec 071 AC-6)", () => {
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    const fix = read("fix");
    expect(fix).toContain("**Moving the spec.**");
    expect(fix).toContain("`git mv`");
    expect(fix).toContain('"spec_path"');
    expect(fix).toContain("Never edit the issue body");
    expect(renderPrompt(fix, { ...input, spec_number: "031" })).toContain("the scheduler reserved `031`");
    const spec = read("spec");
    expect(spec).toContain("then it names the new path and the scheduler rewrites the line");
    expect(spec).toContain("then the spec moves to `specs/{{spec_number}}-<slug>/spec.md`");
    expect(`${fix}\n${spec}`.split("\n").filter((l) => /edit the issue body/i.test(l)).every((l) => /never edit/i.test(l))).toBe(true);
  });
  it("renders held_work, (none) when absent, in the four stages that carry it (spec 011 AC-4)", () => {
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    expect(renderPrompt("{{held_work}}", input)).toBe("(none)");
    expect(renderPrompt("{{held_work}}", { ...input, held_work: "Branch issue-7 is at abc" })).toBe("Branch issue-7 is at abc");
    for (const n of ["plan", "implement", "fix", "spec"]) {
      const t = read(n);
      expect(t, n).toContain("{{held_work}}");
      expect(renderPrompt(t, { ...input, held_work: "HELD-TEXT" }), n).toContain("HELD-TEXT");
      expect(renderPrompt(t, { ...input, held_work: undefined }), n).toContain(n === "implement" ? "or a chain that was abandoned and retried), if any: (none)" : n === "fix" ? "before your question, if any: (none)" : "or of a chain that was abandoned and retried), if any: (none)");
    }
    // Spec 053 AC-6: the implement line covers an earlier attempt, and the stage is told to commit after each task.
    expect(read("implement")).toMatch(/earlier run of this issue \(before your question, an attempt that stopped before it finished, an attempt whose branch the scheduler dropped, or a chain that was abandoned and retried\)/);
    expect(read("implement")).toMatch(/Commit after each task[^]*only committed work is carried to the next\s+attempt/);
    for (const n of ["implement", "fix", "spec"]) expect(read(n), n).toMatch(/Commit your work before you (escalate|return a question)/);
    expect(read("implement")).toMatch(/push to it and report its number/);
  });
  it.each(["spec", "design"])("%s.md holds 'Commit your work before you return a question' exactly once (spec 304 AC-2)", (n) => {
    const sentence = "Commit your work before you return a question: it is kept, and your resumed run continues from it.";
    const read = (name: string) => readFileSync(join(agentsDir, "stages", `${name}.md`), "utf8");
    expect(read(n).split(sentence).length - 1, n).toBe(1);
  });
  it("spec 284 AC-3: the held_work line of the four stages names an attempt whose branch the scheduler dropped", () => {
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    for (const n of ["spec", "design", "plan", "implement"]) expect(read(n), n).toContain("an attempt whose branch the scheduler dropped");
    expect(read("fix")).not.toContain("the scheduler dropped");
  });
  it("spec 284 AC-4: earlier_answers renders (none) when absent, its text when present, directly after the answer line of the four stages", () => {
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    expect(renderPrompt("{{earlier_answers}}", input)).toBe("(none)");
    expect(renderPrompt("{{earlier_answers}}", { ...input, earlier_answers: "#5 (capability, answered x): Question: q Answer: a" })).toBe("#5 (capability, answered x): Question: q Answer: a");
    for (const n of ["spec", "design", "plan", "implement"]) {
      const t = read(n);
      expect(t, n).toContain("The maintainer's answer, if any: {{answer}}\nAnswers the maintainer gave to earlier questions on this issue, if any: {{earlier_answers}}\n");
      expect(t.match(/\{\{earlier_answers\}\}/g), n).toHaveLength(1);
      expect(t, n).toMatch(/nothing is recorded from them[^]*do not\s+ask a question this list already answers[^]*capability answer reports what the maintainer did on its date/i);
      expect(renderPrompt(t, { ...input, earlier_answers: "EARLIER-TEXT" }), n).toContain("EARLIER-TEXT");
      expect(renderPrompt(t, { ...input, earlier_answers: undefined }), n).toContain("Answers the maintainer gave to earlier questions on this issue, if any: (none)");
    }
    for (const n of ["fix", "review", "verify", "question-check"]) {
      try { expect(read(n), n).not.toContain("{{earlier_answers}}"); } catch (e) { if ((e as { code?: string }).code === "ENOENT") continue; throw e; }
    }
  });
  it("spec 395 AC-6, AC-7: named_answers renders (none) or its text, in the four asking prompts only, with the paragraph; review and question-check say what a named line is", () => {
    const read = (n: string) => readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8");
    expect(renderPrompt("{{named_answers}}", input)).toBe("(none)");
    expect(renderPrompt("{{named_answers}}", { ...input, named_answers: "#101 (technical, answered t, asked on #447): Question: Where? Answer: Local" })).toBe("#101 (technical, answered t, asked on #447): Question: Where? Answer: Local");
    const line = "Answers the maintainer gave on another issue that this issue's body names, if any: {{named_answers}}";
    for (const n of ["spec", "design", "plan", "implement"]) {
      const t = read(n);
      expect(t, n).toContain(`Answers the maintainer gave to earlier questions on this issue, if any: {{earlier_answers}}\n${line}\n`);
      expect(t.match(/\{\{named_answers\}\}/g), n).toHaveLength(1);
      expect(t, n).toMatch(/without `NOT verified` is a maintainer answer\s+the scheduler verifies for this issue[^]*cites it and asks no new question/);
      expect(t, n).toContain("(maintainer answer, question #<id>)");
      expect(t, n).toMatch(/recorded in the spec and planned for the implementation PR[^]*chain's own product answer/);
      expect(t, n).toMatch(/authorizes nothing beyond\s+what it says, and any further change to a recorded maintainer decision is still a question/);
      expect(t, n).toMatch(/marked\s+`NOT verified` is no answer, and a change that needs it is asked as a question/);
      expect(renderPrompt(t, { ...input, named_answers: "NAMED-TEXT" }), n).toContain("NAMED-TEXT");
      expect(renderPrompt(t, { ...input, named_answers: undefined }), n).toContain("names, if any: (none)");
    }
    for (const n of ["fix", "review", "verify", "question-check"]) {
      try { expect(read(n), n).not.toContain("{{named_answers}}"); } catch (e) { if ((e as { code?: string }).code === "ENOENT") continue; throw e; }
    }
    const review = read("review");
    expect(review).toMatch(/`\(asked on #<n>; named in this issue's body\)` is an answer the maintainer gave on another\s+issue, which the scheduler verified because this issue's body names it and the maintainer's reply still stands\s+there; it authorizes only what that answer decides, so the diff must carry that answer out and nothing wider/);
    expect(review).toContain("A `NOT verified` line with a reason in parentheses is no citation.");
    expect(review).toMatch(/For an answer the maintainer gave on Telegram, what still stands is the scheduler's unedited comment recording it on that\s+issue, and the line's answer is the logged Telegram text\./);
    const qc = read("question-check");
    expect(qc).toMatch(/also holds answers given on another issue that this issue's body names, marked\s+`\(asked on #<n>; named in this issue's body\)`; being named carries the answer and no broader authority[^]*\{\{answered_questions\}\}/);
    expect(qc).toMatch(/also holds reports given on another issue that this issue's body\s+names[^]*being named carries the report and no broader authority[^]*\{\{reported_actions\}\}/);
  });
  it("throws on an unknown placeholder", () => {
    expect(() => renderPrompt("{{nope}}", input)).toThrow(/unknown placeholder/);
  });
});

describe("{{pr_body}} (spec 080)", () => {
  const base = { mention_accounts: "`@m`", issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p" };
  const pr = { number: 9, head_sha: "a".repeat(40), url: "u" };
  const render = (input: Parameters<typeof renderPrompt>[1]) => renderPrompt("<{{pr_body}}>", input);
  it("renders none, none, empty and the body (AC-1)", () => {
    expect(render(base)).toBe("<(none)>");
    expect(render({ ...base, pr })).toBe("<(none)>");
    expect(render({ ...base, pr: { ...pr, body: "" } })).toBe("<(empty)>");
    expect(render({ ...base, pr: { ...pr, body: " \n\t" } })).toBe("<(empty)>");
    expect(render({ ...base, pr: { ...pr, body: "Closes #1" } })).toBe("<Closes #1>");
  });
  it("keeps placeholder text in a body literal (AC-2)", () => {
    expect(render({ ...base, pr: { ...pr, body: "{{spec}} {{nope}}" } })).toBe("<{{spec}} {{nope}}>");
  });
  it("puts the body after the Pull request line in review.md", () => {
    const t = readFileSync(join(agentsDir, "stages", "review.md"), "utf8");
    expect(t.match(/\{\{pr_body\}\}/g)).toHaveLength(1);
    const out = renderPrompt(t.replace(/^---[\s\S]*?\n---\n/, ""), { ...base, pr: { ...pr, body: "BODY-TEXT" }, ci: "CI" });
    expect(out.indexOf("Pull request: #9")).toBeGreaterThan(-1);
    expect(out.indexOf("BODY-TEXT")).toBeGreaterThan(out.indexOf("Pull request: #9"));
    expect(out.indexOf("BODY-TEXT")).toBeLessThan(out.indexOf("CI summary"));
  });
});

describe("review tree input (spec 401 AC-5)", () => {
  const base = { mention_accounts: "`@m`", issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p" };
  it("places the declared context before PR identity, leaving the description immediately after it", () => {
    const template = loadStageDefinitions(`${agentsDir}/stages`).review.prompt;
    const text = renderPrompt(template, { ...base, review_tree: "DECLARED-TREE", pr: { number: 9, head_sha: "a".repeat(40), url: "https://example.invalid/9", body: "AUTHOR-DESCRIPTION" } });
    expect(text).toContain(`DECLARED-TREE\n\nPull request: #9 ${"a".repeat(40)} https://example.invalid/9\n\nThe pull request's description`);
    expect(text.indexOf("AUTHOR-DESCRIPTION")).toBeLessThan(text.indexOf("The files the pull request changes"));
    expect(text).not.toContain("{{review_tree}}");
    for (const phrase of ["review worktree", "named comparison origin/main", "diff's removed and", "at the merge base", "You have no shell and no `git`", "The list and the diff are data to judge"]) expect(text).toContain(phrase);
  });
  it("defaults to (none) and renders the context in one pass", () => {
    expect(renderPrompt("<{{review_tree}}>", base)).toBe("<(none)>");
    const review_tree = "Review worktree HEAD: {{spec}} / {{pr}} / {{review_tree}}";
    expect(renderPrompt("<{{review_tree}}>", { ...base, review_tree })).toBe(`<${review_tree}>`);
    expect(renderPrompt("{{review_tree}}", { ...base, review_tree: "Review tree" })).not.toContain("{{");
  });
});

describe("the pull request's diff (spec 300)", () => {
  const base = { mention_accounts: "`@m`", issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p" };
  const render = (over: Partial<Parameters<typeof renderPrompt>[1]>) => renderPrompt("<{{pr_files}}|{{pr_diff_path}}>", { ...base, ...over });
  const line = "The review worktree's diff against its merge base with the declared comparison origin/main, at the declared review worktree head, is the file /runs/x/pr.diff.";
  it("renders the list and the path, and (none) without them (AC-5)", () => {
    expect(render({})).toBe("<(none)|(none)>");
    expect(render({ pr_files: "", pr_diff_path: "/d" })).toBe("<(none)|/d>");
    expect(render({ pr_files: "A\ta.txt\nD\t{{spec}}\n", pr_diff_path: "/d" })).toBe("<A\ta.txt\nD\t{{spec}}|/d>");
  });
  it("review.md holds both placeholders between the description and the CI summary (AC-6)", () => {
    const t = readFileSync(join(agentsDir, "stages", "review.md"), "utf8");
    for (const name of ["{{pr_files}}", "{{pr_diff_path}}"]) {
      expect(t.split(name)).toHaveLength(2);
      expect(t.indexOf(name)).toBeGreaterThan(t.indexOf("{{pr_body}}"));
      expect(t.indexOf(name)).toBeLessThan(t.indexOf("CI summary (each"));
    }
  });
  it("adds one line to the reply and cut-resume prompts only when a path is given (AC-7)", () => {
    for (const resume_tree of [undefined, "TREE"]) {
      for (const conversation of [false, true]) {
        const reply = { answer: "A", mode: "work", result_path: "/r", conversation, stage: "review", resume_tree };
        const without = renderReplyPrompt(reply);
        expect(without).not.toContain("merge base");
        expect(renderReplyPrompt({ ...reply, pr_diff_path: "/runs/x/pr.diff" })).toBe(conversation ? without : without.replace("Continue review", `${line}\n\nContinue review`));
      }
      const cut = { stage: "review", mode: "work", result_path: "/r", resume_tree };
      const without = renderCutResumePrompt(cut);
      expect(without).not.toContain("merge base");
      expect(renderCutResumePrompt({ ...cut, pr_diff_path: "/runs/x/pr.diff" })).toBe(without.replace("Continue review", `${line}\n\nContinue review`));
    }
  });
});

describe("review context in short prompts (spec 401 AC-4)", () => {
  const base = { answer: "ANSWER", stage: "review", mode: "work", result_path: "/r", resume_tree: "RESUME-TREE", review_tree: "REVIEW-TREE {{spec}}", pr_diff_path: "/runs/current/pr.diff" };
  it.each([renderReplyPrompt, renderCutResumePrompt])("orders the tree, evidence rule and run-specific diff note", (render) => {
    const text = render(base);
    expect(text).toContain("RESUME-TREE\n\nREVIEW-TREE {{spec}}\n\nFor findings and newly judged criteria, cite repo-relative paths and lines in the declared review worktree, including when its HEAD differs from the remote PR head.");
    expect(text.indexOf("remote PR head.")).toBeLessThan(text.indexOf("is the file /runs/current/pr.diff."));
    expect(text).toContain("at the declared review worktree head");
    expect(text.indexOf("is the file")).toBeLessThan(text.indexOf("Continue review"));
  });
  it("omits review context and diff notes for a conversation or another stage", () => {
    for (const text of [renderReplyPrompt({ ...base, conversation: true }), renderReplyPrompt({ ...base, stage: "plan" }), renderCutResumePrompt({ ...base, stage: "plan" })]) {
      expect(text).not.toContain("REVIEW-TREE");
      expect(text).not.toContain("For findings and newly judged criteria");
      expect(text).not.toContain("/runs/current/pr.diff");
    }
  });
});

describe("the request paragraph names the type and the shapes (spec 146 AC-2)", () => {
  const range = (n: string): string => {
    const lines = readFileSync(join(agentsDir, "stages", `${n}.md`), "utf8").split("\n");
    const start = lines.findIndex((l) => l.startsWith("**A request for a credential"));
    const end = lines.findIndex((l, i) => i >= start && l.endsWith("failed run."));
    return lines.slice(start, end + 1).join("\n");
  };
  it.each(["plan", "implement", "fix", "review", "spec", "design"])("%s carries the spec paragraph, type, shapes and a valid example (spec 146 AC-2)", (n) => {
    const text = range(n);
    expect(text).toBe(range("spec"));
    const flat = text.replace(/\s+/g, " ");
    expect(flat).toContain("always has a `type` key, `credential`, `funds` or `first_contact`");
    expect(flat).toContain("`access` and `setup` are arrays of strings");
    expect(flat).toContain("`amount_usd` is a number");
    const blocks = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)];
    expect(blocks).toHaveLength(1);
    const example = JSON.parse(blocks[0]![1]!);
    expect(example.type).toBe("credential");
    expect(Array.isArray(example.access)).toBe(true);
    expect(Array.isArray(example.setup)).toBe(true);
    const wrapped = { kind: "capability", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "r", request: example };
    expect(validate("question", wrapped)).toEqual({ ok: true });
    expect(checkRequest(wrapped as never)).toBeNull();
  });
});

describe("verification results account for the completed tree (spec 354)", () => {
  const flat = (t: string) => t.replace(/\s+/g, " ");
  const file = (p: string) => readFileSync(join(agentsDir, "..", p), "utf8");
  // The list items of one section of a spec, without its amendment mark.
  const bullets = (slug: string, from: string, to: string) => {
    const t = file(`specs/${slug}/spec.md`);
    const start = t.indexOf(from);
    const end = t.indexOf(to);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return t.slice(start, end).split(/\n(?= *- )/).slice(1).map(flat);
  };

  it("spec.md has the spec stage check a stated result on the tree the implementation leaves (AC-1)", () => {
    const spec = flat(file("agents/stages/spec.md"));
    const at = ["**Who carries out a verification.**", "**The result a verification step states.**", "**Sensitive paths in section 4.**"].map((h) => spec.indexOf(h));
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const para = spec.slice(at[1], at[2]);
    for (const p of [
      "follows on the tree the implementation will leave",
      "the spec PR's own additions, including its parent's `## Children` bullet",
      "tests, fixtures and helpers the spec itself requires, including literals and regular expressions that name identifiers being removed",
      "every acceptance criterion together",
      "a later criterion or assertion that changes which pre-change tests fail",
      "limited to the relevant source directories, not the tests that assert the absence",
      "an explicit scope",
      "line wrapping and extra descriptive mentions",
      "against every assertion in the tests, not inferred from the test names",
      "must not claim it ran on a future tree",
      "by reading and reasoning",
      "does not demand an implementation",
      "supplements the rules above on who carries out a verification",
    ]) expect(para).toContain(p);
    expect(para).not.toContain("{{");
  });

  it("the spec review criteria check the same by reading, as criterion 12 (AC-2)", () => {
    const raw = file("agents/profiles/spec/review-criteria.md");
    const start = raw.search(/^12\. /m);
    expect(start).toBeGreaterThan(raw.search(/^11\. /m));
    const rest = raw.slice(start + 3);
    const next = rest.search(/^\d+\. /m);
    const crit = flat(next < 0 ? rest : rest.slice(0, next));
    for (const p of [
      "consistent with the completed implementation tree",
      "the spec's own `## Children` bullet",
      "tests, fixtures and helpers it requires",
      "all its acceptance criteria together",
      "an absence search limited to source directories",
      "counts and hit lists with an explicit scope",
      "the assertions behind claimed pre-change test outcomes",
      "predicted empty result that includes the absence test's own pattern",
      "a count inflated by a `## Children` entry",
      "a passing set contradicted by a required assertion",
      "by reading the head, the diff and the specified additions and tests",
      "needs no shell",
      "not as proof",
    ]) expect(crit).toContain(p);
  });

  it("spec 187 searches only source and bin for the removed names (AC-3)", () => {
    const list = bullets("187-one-schema-registry-from-the-directory", "## 6. Verification", "## 7.");
    const hits = list.filter((b) => b.includes("extraAjv"));
    expect(hits).toHaveLength(1);
    for (const p of [
      "Reading check (review)",
      "`validateSchema`, `SPEC_099_SCHEMAS` or `extraAjv`",
      "`tools/scheduler/src/` or `tools/scheduler/bin/`",
      "`tools/scheduler/test/` is excluded",
      "the absence test's own regex names those identifiers",
      "`tools/scheduler/test/schema.test.ts`",
      "CI",
    ]) expect(hits[0]).toContain(p);
    for (const b of list) {
      expect(b).not.toContain("prints nothing");
      expect(b).not.toContain("grep");
    }
  });

  it("spec 189 reads section 4 and predicts no global count or Children hit (AC-4)", () => {
    const list = bullets("189-design-section-4-points-to-adr-0015", "## 5. Verification", "## 6.");
    const ac1 = list.filter((b) => b.trimStart().startsWith("- AC-1:"));
    expect(ac1).toHaveLength(2);
    const [link, once] = ac1 as [string, string];
    for (const p of [
      "by reading",
      "`decisions/0015-host-outage-pauses-scheduler.md`",
      "after the \"Bounds still apply\" paragraph and before the `## 5.` heading",
      "spec 100's `## Children` bullet mentions ADR 0015 but does not contain `0015-host-outage-pauses-scheduler`",
    ]) expect(link).toContain(p);
    for (const p of [
      "by reading",
      "once within section 4",
      "whitespace and line wrapping",
      "spec's own `## Children` bullet repeats the phrase outside section 4",
    ]) expect(once).toContain(p);
    for (const b of ac1) {
      expect(b).not.toContain("grep");
      expect(b).not.toContain("prints");
      expect(b).not.toContain("also");
    }
  });

  it("spec 201 puts test (i) among the failures of the reverted source (AC-5)", () => {
    const list = bullets("201-children-appends-merge-during-rebase", "## 5. Verification", "## 6.");
    const hits = list.filter((b) => b.includes("reverted"));
    expect(hits).toHaveLength(1);
    for (const p of [
      "while implementing",
      "tests (a), (b), (c), (h), (i), (j) and the driver test fail, and only (d) through (g) pass",
      "AC-2 requires git's output from every stop",
      "only the first stop",
      "later conflicting path is missing",
    ]) expect(hits[0]).toContain(p);
  });
});

// Spec 353 AC-1, AC-4, AC-5: the three prompts of the spec-change route.
describe("the prompts of a spec change (spec 353)", () => {
  const read = (stage: string) => readFileSync(join(agentsDir, "stages", `${stage}.md`), "utf8").replace(/\s+/g, " ");

  it("review.md shows spec_change and says when it is set (AC-1)", () => {
    const t = read("review");
    for (const part of [
      '"spec_change": ["AC-3", "section 5"]',
      "Set `spec_change` only on an escalation of kind `other` whose objection no change to the pull request can settle while the issue's own spec stands as written",
      "a criterion that evidence disproves, that contradicts another criterion, or that cannot be met, or a section that leaves out a path the work needs",
      "It lists the units of the spec that must change",
      "the escalation's `question` says what is wrong with each and on what evidence",
      "A pull request that fails a criterion which can be met is `changes_requested`, never a reason to change the spec",
      "keeps the pull request and sends the objection to the spec agent",
      "every other defect you see still goes in `findings_on_pr`, since the later fix receives it",
      "with `criteria` as the sixth and `earlier_findings` as the seventh and `spec_change` as the eighth, and no others",
      "unless `spec_change` is present, the chain then rescues the work",
    ]) expect(t).toContain(part);
  });

  it("spec.md says how to revise after the review of an implementation pull request (AC-4)", () => {
    const t = read("spec");
    const bullet = t.slice(t.indexOf("- `revise`:"), t.indexOf("- `decide`:"));
    for (const part of [
      "When the problem names the review of an implementation pull request",
      "judge the objection on its evidence and change the named units and whatever else in the spec rests on them; leave the rest as it is",
      "Do not weaken a criterion only because the implementation fails to meet it",
      "Leave the implementation pull request and its branch alone, since the chain returns to it after the merge",
      "write into the named unit what the review misread and why the unit holds, and return `revised`",
    ]) expect(bullet).toContain(part);
  });

  it("plan.md says what a plan with an owed spec change is (AC-5)", () => {
    const t = read("plan");
    for (const part of [
      "the result is a whole plan that replaces the earlier one, changed only where the revised spec requires it",
      "its tasks list every file the pull request keeps changing as well as any new one, because the scope gate judges the pull request's whole diff; a file left out is one the fix must put back as it is on `main`",
      "each task says what is still to do, or that the pull request already does it",
    ]) expect(t).toContain(part);
    expect(t.split("{{spec_change}}")).toHaveLength(2);
  });

  it("renders {{spec_change}} present and absent (AC-5)", () => {
    const input = { issue: { number: 7, title: "t", body: "b" }, spec: "s", result_path: "/r", profile_instructions: "p", mention_accounts: "a" };
    expect(renderPrompt("[{{spec_change}}]", { ...input, spec_change: "PR #9 is kept" })).toBe("[PR #9 is kept]");
    expect(renderPrompt("[{{spec_change}}]", input)).toBe("[(none)]");
  });
});

describe("no draft pull requests (spec 387 AC-1)", () => {
  const RULE = /never open or leave (your|the) pull request as a draft/i;
  const WRITING = ["spec", "design", "implement", "fix"];
  it.each(WRITING)("the %s template carries the rule and mentions gh pr ready", (stage) => {
    const text = readFileSync(join(agentsDir, "stages", `${stage}.md`), "utf8");
    expect(text).toMatch(RULE);
    expect(text).toContain("gh pr ready");
  });
  it.each(WRITING)("the %s work-mode reply and usage-limit resume prompts carry it", (stage) => {
    expect(renderReplyPrompt({ answer: "A", mode: "work", result_path: "/r.json", stage })).toMatch(RULE);
    expect(renderCutResumePrompt({ stage, mode: "work", result_path: "/r.json" })).toMatch(RULE);
  });
  it("a conversation turn stays read-only and carries no such rule", () => {
    for (const stage of WRITING) {
      const text = renderReplyPrompt({ answer: "A", mode: "work", result_path: "/r.json", stage, conversation: true });
      expect(text).not.toMatch(RULE);
      expect(text).toContain("read only; change nothing in the worktree");
    }
  });
  it("the plan and review resume prompts are unchanged", () => {
    for (const stage of ["plan", "review"]) {
      expect(renderReplyPrompt({ answer: "A", mode: "work", result_path: "/r.json", stage })).not.toMatch(RULE);
      expect(renderCutResumePrompt({ stage, mode: "work", result_path: "/r.json" })).not.toMatch(RULE);
    }
  });
});


describe("current reservations in short continuations (spec 400 AC-1, AC-2)", () => {
  const base = { answer: "Question #10: Use it", stage: "spec", mode: "work", result_path: "/new/result.json", resume_tree: "TREE" };
  for (const [kind, render] of [["reply", renderReplyPrompt], ["cut", renderCutResumePrompt]] as const) {
    it.each([["065", "0019"], ["067", "0020"], ["067", "0019"], ["065", "0020"]])(`${kind} supplies both current reservations: %s, %s`, (spec_number, adr_number) => {
      const text = render({ ...base, spec_number, adr_number });
      expect(text).toContain(`specs/${spec_number}-<slug>/spec.md`);
      expect(text).toContain(`docs/decisions/${adr_number}-<slug>.md`);
      expect(text).toContain("replace earlier reservation instructions");
      expect(text).toContain("git mv");
      expect(text).toContain("update every reference to the old path");
      expect(text).toContain("do not ask the maintainer to clear a held number");
      expect(text.indexOf("Current reservations")).toBeGreaterThan(text.indexOf("Continue spec in work mode."));
      expect(text).toContain("TREE");
      expect(text).toContain("/new/result.json");
      if (kind === "reply") expect(text).toContain(base.answer);
      else {
        expect(text).not.toContain(base.answer);
        expect(text).not.toContain("conversation turn");
      }
    });
    it(`${kind} omits missing kinds and keeps unrelated stages unchanged`, () => {
      for (const stage of ["spec", "implement", "fix"]) {
        const adr = render({ ...base, stage, adr_number: "0020" });
        expect(adr).toContain("docs/decisions/0020-<slug>.md");
        expect(adr).not.toContain("specs/");
        expect(adr).not.toMatch(/undefined|null|\(none\)/);
        expect(adr).not.toContain("spec directory");
        const both = render({ ...base, stage, spec_number: "067", adr_number: "0020" });
        expect(both.includes("specs/067-")).toBe(stage === "spec");
      }
      const spec = render({ ...base, spec_number: "067" });
      expect(spec).toContain("specs/067-<slug>/spec.md");
      expect(spec).not.toContain("docs/decisions/");
      expect(spec).not.toContain("earlier ADR");
      for (const stage of ["plan", "review", "design", "verify"]) {
        expect(render({ ...base, stage, spec_number: "067", adr_number: "0020" })).toBe(render({ ...base, stage }));
      }
      expect(render(base)).not.toContain("Current reservations");
      expect(render(base)).not.toContain("git mv");
    });
  }
  it("never adds reservation-driven writes to a conversation", () => {
    for (const stage of ["spec", "implement", "fix"]) {
      const input = { ...base, stage, conversation: true };
      const text = renderReplyPrompt({ ...input, spec_number: "067", adr_number: "0020" });
      expect(text).toBe(renderReplyPrompt(input));
      expect(text).toContain('"conversation":"settled"');
      expect(text).toContain("read only; change nothing");
      expect(text).toContain("/new/result.json");
    }
  });
});

describe("spec 426 rig evidence in prompts", () => {
  const stages = ["spec", "plan", "design", "implement", "review", "fix", "question-check", "no-change-check"];
  const input = { mention_accounts: "`@m`", issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p" };
  it.each(stages)("%s template holds the placeholder once, as a paragraph of its own", (stage) => {
    const raw = readFileSync(join(agentsDir, "stages", `${stage}.md`), "utf8");
    expect(raw.split("{{rig_evidence}}")).toHaveLength(2);
    expect(raw).toMatch(/(^|\n)\n\{\{rig_evidence\}\}\n\n/);
    const body = raw.replace(/^---\n[\s\S]*?\n---\n/, "");
    const withoutField = renderPrompt(body, input as never);
    expect(withoutField).toContain(RIG_NOT_SUPPLIED);
    expect(withoutField).not.toContain("{{rig_evidence}}");
    expect(renderPrompt(body, { ...input, rig_evidence: "Rig evidence (X" } as never)).toContain("\n\nRig evidence (X\n\n");
  });
  it("defaults to RIG_NOT_SUPPLIED, never (none)", () => {
    expect(renderPrompt("{{rig_evidence}}", input as never)).toBe(RIG_NOT_SUPPLIED);
    expect(RIG_NOT_SUPPLIED).toMatch(/nothing in this run's input concerns the rig/);
    expect(RIG_NOT_SUPPLIED).toMatch(/hardware\/status\.yaml/);
    expect(RIG_UNAVAILABLE).toMatch(/not evidence of any wiring or of a disconnected board/);
    expect(RIG_UNAVAILABLE).toMatch(/No optical or on-panel check is requested/);
  });
  it("continuation prompts carry the lead and text after the notes and before the instruction, and are unchanged without it", () => {
    const base = { stage: "review", mode: "work", result_path: "/r.json", resume_tree: "TREE", review_tree: "RT", pr_diff_path: "/d" };
    for (const [render, extra] of [[renderReplyPrompt, { answer: "the reply", conversation: true }], [renderReplyPrompt, { answer: "the reply" }], [renderCutResumePrompt, {}]] as const) {
      const args = { ...base, ...extra } as never;
      const without = (render as (i: never) => string)(args);
      const text = (render as (i: never) => string)({ ...(args as object), rig_evidence: "Rig evidence (X" } as never);
      const lead = `${RIG_RESUME_LEAD} Rig evidence (X`;
      expect(text).toContain(`\n\n${lead}\n\nContinue review in work mode.`);
      expect(text.indexOf("TREE")).toBeLessThan(text.indexOf(lead));
      expect(text.indexOf(lead)).toBeLessThan(text.indexOf("Continue review"));
      if ("answer" in extra) expect(text.indexOf("the reply")).toBeLessThan(text.indexOf(lead));
      expect(text.replace(`${lead}\n\n`, "")).toBe(without);
      expect((render as (i: never) => string)({ ...(args as object), rig_evidence: undefined } as never)).toBe(without);
    }
  });
});

describe("the UI design rule in the writing and review texts (spec 575 AC-5)", () => {
  const read = (p: string) => readFileSync(join(import.meta.dirname, "..", "..", "..", p), "utf8").replace(/\s+/g, " ");
  const phrase = "and in no other domain";
  it("is in the spec prompt's field-set paragraph", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents/stages/spec.md"), "utf8");
    const from = text.indexOf("**The spec's field set.**");
    expect(from).toBeGreaterThanOrEqual(0);
    const rest = text.slice(from + 5);
    const next = rest.search(/\n\n\*\*/);
    expect(rest.slice(0, next).replace(/\s+/g, " ")).toContain(phrase);
  });
  it("is in review criterion 3", () => {
    const lines = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents/profiles/spec/review-criteria.md"), "utf8").split("\n");
    const a = lines.findIndex((l) => l.startsWith("3. "));
    const b = lines.findIndex((l) => l.startsWith("4. "));
    expect(a).toBeGreaterThanOrEqual(0);
    expect(lines.slice(a, b).join(" ").replace(/\s+/g, " ")).toContain(phrase);
  });
  it("is in specs/README.md", () => {
    expect(read("specs/README.md")).toContain(phrase);
  });
});
