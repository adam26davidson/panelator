import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CHARTER_REVERT_LINE, step } from "../src/chain/driver.ts";
import { specChangeFixText } from "../src/chain/machine.ts";
import type { ChainState } from "../src/chain/types.ts";
import { agentsDir } from "../src/config.ts";
import { readSensitiveGlobs } from "../src/profiles/resolve.ts";
import { validate } from "../src/schema/validate.ts";
import { readClaim, writeClaim } from "../src/state/claims.ts";
import { approve, at, commitIn, conflicting, ghRoutes, head, impl, inputOf, plan, prBehindMain, Q, scriptedAdapter, settled, setup, spec, steps, rateLimited } from "./helpers/driver-harness.ts";
import { git, withTopDesign } from "./helpers/repo-pair.ts";
import { FAKE_RIG_TEXT, fakeRigReader } from "./helpers/rig.ts";
import { RIG_NOT_SUPPLIED, RIG_RESUME_LEAD, RIG_UNAVAILABLE } from "../src/stages/rig-evidence.ts";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { renderCutResumePrompt, renderReplyPrompt } from "../src/stages/prompt.ts";
import { transition } from "../src/chain/machine.ts";

// Spec 305 AC-1, AC-2, AC-4: only the plan run is handed section 4's paths and the sensitive globs.
const GLOBS = readSensitiveGlobs(agentsDir).map((g) => `- \`${g}\``).join("\n");
const specListing = (section: string) => spec.replace(/(## \d+\. Interfaces and files\n)[\s\S]*?(\n## )/, `$1\n${section}\n$2`);
const world = (section: string) => setup(
  (sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }),
  undefined, undefined,
  withTopDesign({ "a.txt": "a\n", "specs/010-thing/spec.md": specListing(section) }, "specs/010-thing/spec.md"),
);

describe("driver: the plan run is handed the listed paths and the sensitive globs (spec 305)", () => {
  it("gives the plan both, and the implement and review runs neither", async () => {
    const w = await world("- `a.txt`\n- `missing/file.ts`");
    await steps(w.deps, w.claim, 4);
    const review = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha } });
    await writeClaim(w.paths, review);
    await step(w.deps, review);
    expect(w.adapter.ran.map((r) => r.split(":")[0])).toEqual(["plan", "implement", "review"]);
    const input = inputOf(w.paths, "7-plan-");
    expect(input.listed_paths).toBe("- `a.txt` (file, 2 bytes)\n- `missing/file.ts` (not in the worktree)");
    expect(input.sensitive_globs).toBe(GLOBS);
    expect(validate("stage-input", input).ok).toBe(true);
    for (const stage of ["7-implement-", "7-review-"]) {
      const other = inputOf(w.paths, stage);
      expect(other).not.toHaveProperty("open_issues");
      expect(other).not.toHaveProperty("listed_paths");
      expect(other).not.toHaveProperty("sensitive_globs");
    }
    for (const stage of ["7-plan-", "7-implement-", "7-review-"]) expect(inputOf(w.paths, stage)).not.toHaveProperty("cited_paths");
  }, 60_000);

  it("leaves listed_paths out when section 4 names no path (AC-3)", async () => {
    const w = await world("No files.");
    await steps(w.deps, w.claim, 2);
    const input = inputOf(w.paths, "7-plan-");
    expect(input).not.toHaveProperty("listed_paths");
    expect(input.sensitive_globs).toBe(GLOBS);
  }, 60_000);
});

describe("driver: plan open issues (spec 391)", () => {
  it("lists once, excluding self, sorted with recognized Spec lines", async () => {
    const w = await world("No files.");
    const list = vi.spyOn(w.deps.gh, "listOpenIssues").mockResolvedValue([
      { number: 12, title: "Type", body: "Spec: specs/012-type/spec.md" },
      { number: 7, title: "Self", body: "" },
      { number: 2, title: "Tool", body: "No spec" },
    ] as never);
    await steps(w.deps, w.claim, 2);
    expect(list).toHaveBeenCalledTimes(1);
    expect(inputOf(w.paths, "7-plan-").open_issues).toBe("#2 Tool\n#12 Type (Spec: specs/012-type/spec.md)");
  }, 60_000);
  it("reuses the built issue list for a quota fallback", async () => {
    const w = await world("No files.");
    w.deps.stages = { ...w.deps.stages, plan: { ...w.deps.stages.plan, independent: true } };
    const adapter = rateLimited({ plan: [undefined, plan] });
    w.deps.adapterFor = () => adapter;
    const list = vi.spyOn(w.deps.gh, "listOpenIssues").mockResolvedValue([]);
    await steps(w.deps, w.claim, 2);
    expect(adapter.ran).toHaveLength(2);
    expect(list).toHaveBeenCalledTimes(1);
    expect(inputOf(w.paths, "7-plan-").open_issues).toBe("(none)");
  }, 60_000);
  for (const kind of ["empty", "self", "failure"] as const) {
    it(`uses (none) for ${kind} and still launches plan`, async () => {
      const w = await world("No files.");
      const logs: unknown[] = [];
      w.deps.log = (entry) => { logs.push(entry); };
      const list = vi.spyOn(w.deps.gh, "listOpenIssues");
      if (kind === "failure") list.mockRejectedValue(new Error("listing unavailable"));
      else list.mockResolvedValue(kind === "self" ? [{ number: 7 }] as never : []);
      await steps(w.deps, w.claim, 2);
      expect(list).toHaveBeenCalledTimes(1);
      expect(inputOf(w.paths, "7-plan-").open_issues).toBe("(none)");
      expect(w.adapter.ran).toHaveLength(1);
      if (kind === "failure") expect(JSON.stringify(logs)).toContain("listing unavailable");
    }, 60_000);
  }
});

// Spec 307 AC-1 to AC-4: the spec run is handed what its issue cites and the sensitive globs.
describe("driver: the spec run is handed the cited paths and the sensitive globs (spec 307)", () => {
  const specRun = async (issueBody: string) => {
    const w = await setup(() => ({ spec: [{}] }), (sha) => ghRoutes(sha, { issueBody }));
    const claim = at(w.claim, { stage: "spec", track: "spec", specMode: "write" });
    await writeClaim(w.paths, claim);
    await step(w.deps, claim);
    return inputOf(w.paths, "7-spec-");
  };

  it("gives the spec run both texts and no listed_paths", async () => {
    const input = await specRun("Fix a.txt:1, as spec 010 asks; not gone/b.ts.");
    expect(input.cited_paths).toBe(`- \`a.txt\` (file, 2 bytes, cited at 1)\n- \`specs/010-thing/spec.md\` (file, ${Buffer.byteLength(spec)} bytes)`);
    expect(input.sensitive_globs).toBe(GLOBS);
    expect(input).not.toHaveProperty("listed_paths");
    expect(validate("stage-input", input).ok).toBe(true);
  }, 60_000);

  it("leaves cited_paths out when the issue cites no path that exists (AC-3)", async () => {
    const input = await specRun("A small fix in gone/b.ts.");
    expect(input).not.toHaveProperty("cited_paths");
    expect(input.sensitive_globs).toBe(GLOBS);
  }, 60_000);
});

// Spec 353 AC-2, AC-5 to AC-7: the driver's part of the spec-change route.
const owed = (planned: boolean): NonNullable<ChainState["specChange"]> => ({ pr: 9, head_sha: "a".repeat(40), units: ["AC-1"], objection: "AC-1 states a margin the board disproved", planned });

/** The kept PR: issue-7 pushed with one commit, main moved on since; `held` adds an unpushed commit, as a fix that asked a question leaves it. */
async function keptPr(results: Record<string, unknown[]>, over: { held?: boolean; leave?: boolean; conflict?: boolean } = {}) {
  let pushed = "", held = "";
  const w = await setup(() => results, undefined, (pair, wt) => {
    if (over.conflict) {
      conflicting(pair, wt);
      git(wt, "push", "-q", "-u", "origin", "issue-7");
    } else prBehindMain(pair, wt);
    pushed = head(wt);
    if (over.held) held = commitIn(wt, { "held.txt": "held\n" }, "held work");
    // The spec stage leaves the worktree on its own branch.
    if (over.leave) git(wt, "checkout", "-q", "-b", "spec-7", "origin/main");
  });
  const logs: Record<string, unknown>[] = [];
  w.deps.log = (l) => { logs.push(l); };
  const claim = async (patch: Partial<ChainState>) => {
    const c = at(w.claim, { plan: plan as never, pr: { number: 9, head_sha: pushed }, specRevisions: 1, ...patch });
    await writeClaim(w.paths, c);
    return c;
  };
  const onOrigin = () => git(w.pair.origin, "rev-parse", "refs/heads/issue-7").trim();
  const containsMain = () => git(w.claim.worktree, "merge-base", "HEAD", "origin/main").trim() === git(w.claim.worktree, "rev-parse", "origin/main").trim();
  return { ...w, pushed, held, logs, claim, onOrigin, containsMain };
}

describe("driver: the plan run of an owed spec change (spec 353 AC-5)", () => {
  it("starts at the PR's head rebased onto origin/main and is handed the kept PR", async () => {
    const w = await keptPr({ plan: [plan] });
    const r = await step(w.deps, await w.claim({ stage: "plan", specChange: owed(false) }));
    expect(w.adapter.heads).toEqual(["issue-7"]);
    expect(w.containsMain()).toBe(true);
    const input = inputOf(w.paths, "7-plan-");
    for (const part of ["#9", w.pushed, owed(false).objection, '"id": "T1"', "A\tfeature.txt", "git diff --name-status origin/main...HEAD"]) expect(input.spec_change).toContain(part);
    expect(input.spec_change).not.toContain("main.txt");
    expect(validate("stage-input", input).ok).toBe(true);
    expect(r.claim.state).toMatchObject({ stage: "fix", specChange: { planned: true } });
  }, 60_000);

  it("is not handed to an ordinary plan run", async () => {
    const w = await keptPr({ plan: [plan] });
    await step(w.deps, await w.claim({ stage: "plan", pr: null }));
    expect(inputOf(w.paths, "7-plan-")).not.toHaveProperty("spec_change");
  }, 60_000);

  it("postpones when the diff cannot be read", async () => {
    const w = await keptPr({ plan: [plan] });
    const claim = await w.claim({ stage: "plan", specChange: owed(false) });
    // A `git` that refuses `--name-status`, ahead of the real one on the PATH.
    const bin = mkdtempSync(join(tmpdir(), "git-shim-"));
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "--name-status" ] && { echo boom >&2; exit 128; }; done\nexec ${real} "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${path}`;
    try {
      const r = await step(w.deps, claim);
      expect(r.claim.state).toMatchObject({ stage: "waiting", resumeStage: "plan" });
    } finally {
      process.env.PATH = path;
    }
    expect(w.adapter.ran).toHaveLength(0);
  }, 60_000);

  for (const leave of [false, true]) {
    it(`pushes a fix's held work first (worktree on ${leave ? "the spec branch" : "the issue branch"})`, async () => {
      const w = await keptPr({ plan: [plan] }, { held: true, leave });
      const r = await step(w.deps, await w.claim({ stage: "plan", specChange: owed(false), heldWork: [{ branch: "issue-7", head: w.held }] }));
      expect(w.onOrigin()).toBe(w.held);
      expect(r.claim.state).toMatchObject({ stage: "fix", pr: { number: 9, head_sha: w.held }, heldWork: [] });
      expect((await readClaim(w.paths, 7))!.state.heldWork).toEqual([]);
      expect(w.logs).toContainEqual({ kind: "held-work-pushed", issue: 7, branch: "issue-7", head: w.held });
      expect(w.containsMain()).toBe(true);
      const input = inputOf(w.paths, "7-plan-");
      expect(input).not.toHaveProperty("held_work");
      for (const part of [w.held, "A\theld.txt", "A\tfeature.txt"]) expect(input.spec_change).toContain(part);
    }, 60_000);
  }

  it("leaves the hold when the push is refused", async () => {
    const w = await keptPr({ plan: [plan] }, { held: true, leave: true });
    writeFileSync(join(w.pair.origin, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n");
    chmodSync(join(w.pair.origin, "hooks", "pre-receive"), 0o755);
    const hold = [{ branch: "issue-7", head: w.held }];
    await expect(step(w.deps, await w.claim({ stage: "plan", specChange: owed(false), heldWork: hold }))).rejects.toThrow();
    expect(w.onOrigin()).toBe(w.pushed);
    expect((await readClaim(w.paths, 7))!.state.heldWork).toEqual(hold);
    expect(w.adapter.ran).toHaveLength(0);
  }, 60_000);

  it("holds nothing when the plan asks a question (AC-7)", async () => {
    const w = await keptPr({ plan: [{ escalation: Q, findings: [] }] });
    const r = await step(w.deps, await w.claim({ stage: "plan", specChange: owed(false) }));
    expect(r.claim.state).toMatchObject({ stage: "question-check", heldWork: [], pr: { number: 9 } });
    expect(w.logs.filter((l) => l.kind === "held-work")).toEqual([]);
  }, 60_000);
});

describe("driver: the fix input of a planned spec change (spec 353 AC-6)", () => {
  it("a conflict fix is handed the conflict and then the owed change", async () => {
    const w = await keptPr({ fix: [] }, { conflict: true });
    const pendingFixInput = "origin/main conflicts with this branch: a.txt";
    await step(w.deps, await w.claim({ stage: "fix", conflictPending: true, conflictRound: true, pendingFixInput, specChange: owed(true) }));
    const text = inputOf(w.paths, "7-fix-").fix_input!;
    expect(text).toContain(pendingFixInput);
    expect(text).toContain(specChangeFixText(owed(true)));
    expect(text.indexOf(pendingFixInput)).toBeLessThan(text.indexOf(specChangeFixText(owed(true))));
  }, 60_000);

  it("a conflict fix whose owed objection names the charter is told to revert it (spec 006 AC-10)", async () => {
    const w = await keptPr({ fix: [] }, { conflict: true });
    const change = { ...owed(true), objection: "docs/charter.md:12 is changed by this pull request" };
    await step(w.deps, await w.claim({ stage: "fix", conflictPending: true, conflictRound: true, pendingFixInput: "origin/main conflicts with this branch: a.txt", specChange: change }));
    expect(inputOf(w.paths, "7-fix-").fix_input!.split("\n")[0]).toBe(CHARTER_REVERT_LINE);
  }, 60_000);

  it("holds the text once when it is already the input", async () => {
    const w = await keptPr({ fix: [] });
    await step(w.deps, await w.claim({ stage: "fix", pendingFixInput: specChangeFixText(owed(true)), specChange: owed(true) }));
    expect(inputOf(w.paths, "7-fix-").fix_input!.split(owed(true).objection)).toHaveLength(2);
  }, 60_000);
});

describe("driver: whether the spec is the issue's own (spec 353 AC-2, AC-3)", () => {
  const result = { verdict: "escalate", findings_on_pr: [], declined_to_judge: [], escalation: { ...Q, kind: "other" }, spec_change: ["AC-1"] };
  for (const [name, body, own] of [
    ["an issue with a Spec: line", "Spec: specs/010-thing/spec.md", true],
    ["a correction", "Spec: specs/010-thing/spec.md\nTrack: correction", false],
    ["no Spec: line", "A small thing.", false],
  ] as const) {
    it(name, async () => {
      const w = await setup(() => ({ review: [result] }), (sha) => ghRoutes(sha, { issueBody: body }));
      const c = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha } });
      await writeClaim(w.paths, c);
      const r = await step(w.deps, c);
      expect(r.claim.state.specChange !== null).toBe(own);
      expect(r.claim.state.stage).toBe(own ? "spec" : "fix");
    }, 60_000);
  }
});

// Spec 426 AC-10, AC-11, AC-12: the rig paragraph of a relevant run.
const rigWorld = (body: string, reader?: (n: number) => Promise<string>) => setup(
  (sha) => ({ plan: [plan], implement: [impl(sha)], review: [approve] }),
  (sha) => ghRoutes(sha, { issueBody: body }),
);
const promptOf = (paths: { runs: string }, prefix: string): string => {
  const dir = readdirSync(paths.runs).filter((d) => d.startsWith(prefix)).sort().at(-1)!;
  return readFileSync(join(paths.runs, dir, "prompt.md"), "utf8");
};

describe("driver: the rig evidence paragraph (spec 426)", () => {
  it("hands a relevant plan, implement and review run the reader's text, once each, and validates", async () => {
    const w = await rigWorld("Check the panel wiring on the rig.");
    const reader = fakeRigReader();
    w.deps.rigEvidence = reader;
    await steps(w.deps, w.claim, 4);
    const review = at(w.claim, { stage: "review", plan: plan as never, pr: { number: 9, head_sha: w.sha } });
    await writeClaim(w.paths, review);
    await step(w.deps, review);
    for (const stage of ["7-plan-", "7-implement-", "7-review-"]) {
      const input = inputOf(w.paths, stage);
      expect(input.rig_evidence, stage).toBe(FAKE_RIG_TEXT);
      expect(validate("stage-input", input).ok).toBe(true);
      expect(promptOf(w.paths, stage), stage).toContain(FAKE_RIG_TEXT);
    }
    expect(reader.calls).toHaveLength(3);
  }, 60_000);

  it("hands the spec, design, fix, question-check and no-change-check runs the reader's text too", async () => {
    const neutral = "Add a small feature to the dashboard.";
    const mkq = { ...Q, question: "Is the USB panel attached?" };
    const cases: [string, string, Record<string, unknown>][] = [
      ["spec", "The HIL rig.", { track: "spec", specMode: "write" }],
      ["design", "The HIL rig.", { track: "spec" }],
      ["fix", "The HIL rig.", { pendingFixInput: "Review requested changes" }],
      ["question-check", neutral, { question: mkq, askingStage: "plan" }],
      ["no-change-check", "The HIL rig.", { noChange: { claim: { ground: "closing_condition", reason: "r", issue_quote: "should be closed instead if the rig changed", evidence: [{ path: "a.txt", shows: "x" }] }, by: "spec", attempt: 1, mode: null } }],
    ];
    for (const [stage, body, patch] of cases) {
      const w = await setup(
        () => ({ spec: [], design: [], fix: [], "question-check": [], "no-change-check": [] }),
        (sha) => ghRoutes(sha, { issueBody: body }),
      );
      const reader = fakeRigReader();
      w.deps.rigEvidence = reader;
      const c = at(w.claim, { stage: stage as never, plan: plan as never, pr: stage === "fix" ? { number: 9, head_sha: w.sha } : null, ...patch } as never);
      await writeClaim(w.paths, c);
      await step(w.deps, c);
      const input = inputOf(w.paths, `7-${stage}-`);
      expect(input.rig_evidence, stage).toBe(FAKE_RIG_TEXT);
      expect(validate("stage-input", input).ok, stage).toBe(true);
      expect(promptOf(w.paths, `7-${stage}-`), stage).toContain(FAKE_RIG_TEXT);
      expect(reader.calls, stage).toHaveLength(1);
    }
  }, 300_000);

  it("leaves an unrelated run without the field and starts no reader", async () => {
    const w = await rigWorld("Add a small feature to the dashboard.");
    const reader = fakeRigReader();
    w.deps.rigEvidence = reader;
    await steps(w.deps, w.claim, 2);
    expect(inputOf(w.paths, "7-plan-")).not.toHaveProperty("rig_evidence");
    expect(promptOf(w.paths, "7-plan-")).toContain(RIG_NOT_SUPPLIED);
    expect(reader.calls).toEqual([]);
  }, 60_000);

  it("reuses one read for a quota fallback", async () => {
    const w = await rigWorld("The serial rig.");
    const reader = fakeRigReader();
    w.deps.rigEvidence = reader;
    w.deps.stages = { ...w.deps.stages, plan: { ...w.deps.stages.plan, independent: true } };
    const adapter = rateLimited({ plan: [undefined, plan] });
    w.deps.adapterFor = () => adapter;
    await steps(w.deps, w.claim, 2);
    expect(adapter.ran).toHaveLength(2);
    expect(reader.calls).toHaveLength(1);
  }, 60_000);

  it("runs the stage whatever the reader gives, and the chain state is the same (AC-12)", async () => {
    const run = async (read: (n: number) => Promise<string>) => {
      const w = await rigWorld("Plan the HIL work.");
      w.deps.rigEvidence = read;
      const claim = await steps(w.deps, w.claim, 2);
      return { ran: w.adapter.ran.map((r) => r.split(":")[0]), state: claim.state, prompt: promptOf(w.paths, "7-plan-") };
    };
    const a = await run(async () => RIG_UNAVAILABLE);
    const b = await run(async () => FAKE_RIG_TEXT);
    const c = await run(async () => { throw new Error("boom"); });
    expect(a.ran).toEqual(["plan"]);
    expect(b.ran).toEqual(a.ran);
    expect(b.state).toEqual(a.state);
    expect(c.state).toEqual(a.state);
    expect(a.prompt).toContain(RIG_UNAVAILABLE);
    expect(c.prompt).toContain(RIG_UNAVAILABLE);
    expect(b.prompt).toContain(FAKE_RIG_TEXT);
    expect(RIG_RESUME_LEAD).toMatch(/replaces any earlier rig evidence/);
  }, 120_000);
});

// Spec 426 AC-11: the continuation prompt of a resumed session, through the driver and the real runner.
describe("driver: the rig paragraph of a resumed session (spec 426 AC-11)", () => {
  const SESSION = (worktree: string) => ({ harness: "fake" as const, model: "m", session_id: "asking-session", worktree });
  const OLD = "Rig evidence (panelator-hardware-evidence version 1), generated_at 2026-12-20T12:00:00.000Z: old.";
  const NEW = "Rig evidence (panelator-hardware-evidence version 1), generated_at 2026-12-27T12:00:00.000Z: new.";
  const moveMain = (pair: { origin: string }, files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "mover-"));
    git(dir, "clone", "-q", pair.origin, "c");
    const c = join(dir, "c");
    for (const [p, body] of Object.entries(files)) { mkdirSync(join(c, p, ".."), { recursive: true }); writeFileSync(join(c, p), body); }
    git(c, "add", "-A"); git(c, "commit", "-q", "-m", "main moved"); git(c, "push", "-q", "origin", "HEAD:main");
  };
  type Kind = "reply" | "conversation" | "cut";
  async function resumed(kind: Kind, o: { body: string; answer: string; reader?: (n: number) => Promise<string>; tree?: boolean }) {
    const w = await setup(() => ({}), (sha) => ghRoutes(sha, { issueBody: o.body }));
    const adapter = scriptedAdapter({ plan: [kind === "conversation" ? settled : plan] });
    const resumes: unknown[] = [];
    w.deps.adapterFor = () => ({ ...adapter, buildCommand: (run) => { resumes.push(run.resume); return adapter.buildCommand(run); } });
    const reads: number[] = [];
    w.deps.rigEvidence = o.reader ? async (n) => { reads.push(n); return o.reader!(n); } : async (n) => { reads.push(n); return NEW; };
    const heldWork = [{ branch: "issue-7", head: w.sha }];
    let state: ChainState;
    if (kind === "conversation") {
      const paused = { ...w.claim.state, stage: "paused" as const, question: { ...Q, kind: "product" as const }, askingStage: "plan" as const, heldWork, resumeSession: SESSION(w.claim.worktree) };
      state = transition(paused, { type: "answered", answer: o.answer, questionId: 1 }).state;
      expect(state.conversation).toBeTruthy();
    } else {
      state = { ...w.claim.state, stage: "plan", answer: kind === "cut" ? null : `Question #1: ${o.answer}`, heldWork,
        resumeSession: { ...SESSION(w.claim.worktree), ...(kind === "cut" ? { cut_run_id: "old-cut" } : {}) } };
    }
    const c = { ...w.claim, state };
    await writeClaim(w.paths, c);
    if (o.tree) moveMain(w.pair, { "moved.txt": "m\n" });
    await step(w.deps, c);
    const dir = readdirSync(w.paths.runs).filter((d) => d.startsWith("7-plan-")).sort().at(-1)!;
    const prompt = readFileSync(join(w.paths.runs, dir, "prompt.md"), "utf8");
    const input = inputOf(w.paths, "7-plan-");
    return { w, prompt, input, reads, resumes };
  }
  const count = (s: string, sub: string) => s.split(sub).length - 1;
  const TREE = /fast-forwarded the worktree's branch/;

  it.each(["reply", "conversation"] as const)("a %s continuation made relevant by the reply alone holds the new paragraph before Continue", async (kind) => {
    // Neutral issue; for the reply and the conversation the maintainer's reply holds the rig word.
    const r = await resumed(kind, { body: "Add a small feature to the dashboard.", answer: "the panel is attached", tree: kind !== "conversation" });
    expect(r.resumes).toEqual([expect.objectContaining({ sessionId: "asking-session" })]);
    expect(r.reads).toEqual([7]);
    expect(r.input.rig_evidence).toBe(NEW);
    expect(count(r.prompt, RIG_RESUME_LEAD)).toBe(1);
    expect(r.prompt).not.toContain(OLD);
    const lead = r.prompt.indexOf(`${RIG_RESUME_LEAD} ${NEW}`);
    expect(lead).toBeGreaterThan(r.prompt.indexOf("the panel is attached"));
    if (kind === "reply") expect(lead).toBeGreaterThan(r.prompt.search(TREE));
    expect(r.prompt.slice(lead + `${RIG_RESUME_LEAD} ${NEW}`.length)).toMatch(/^\n\nContinue plan in work mode\./);
  }, 60_000);

  it("a usage-limit resume of a relevant run reads again and replaces the earlier paragraph", async () => {
    const r = await resumed("cut", { body: "Plan the HIL rig work.", answer: "", tree: true });
    expect(r.resumes).toEqual([expect.objectContaining({ sessionId: "asking-session", cut: true })]);
    expect(r.reads).toEqual([7]);
    expect(r.input.rig_evidence).toBe(NEW);
    expect(count(r.prompt, RIG_RESUME_LEAD)).toBe(1);
    expect(r.prompt).not.toContain(OLD);
    expect(r.prompt.indexOf(`${RIG_RESUME_LEAD} ${NEW}`)).toBeGreaterThan(r.prompt.search(TREE));
    expect(r.prompt).toMatch(/\n\nContinue plan in work mode\./);
  }, 60_000);

  it("two resumes of one relevant session each read anew", async () => {
    let n = 0;
    const reader = async () => (++n === 1 ? OLD : NEW);
    const first = await resumed("reply", { body: "Plan the HIL rig work.", answer: "go", reader });
    const second = await resumed("reply", { body: "Plan the HIL rig work.", answer: "go", reader });
    expect(first.prompt).toContain(`${RIG_RESUME_LEAD} ${OLD}`);
    expect(first.prompt).not.toContain(NEW);
    expect(second.prompt).toContain(`${RIG_RESUME_LEAD} ${NEW}`);
    expect(second.prompt).not.toContain(OLD);
  }, 120_000);

  it.each(["reply", "conversation", "cut"] as const)("an unrelated %s continuation starts no reader and is the continuation as before, to the byte", async (kind) => {
    const r = await resumed(kind, { body: "Add a small feature to the dashboard.", answer: "go ahead", tree: kind === "reply" });
    expect(r.reads).toEqual([]);
    expect(r.input).not.toHaveProperty("rig_evidence");
    expect(r.prompt).not.toContain(RIG_RESUME_LEAD);
    const common = {
      stage: "plan" as const, mode: (r.input.mode ?? "work") as never, result_path: /Write the result to (\S+?\.json)/.exec(r.prompt)![1],
      resume_tree: r.input.resume_tree, pr_diff_path: r.input.pr_diff_path, patch_base: r.input.patch_base, review_tree: r.input.review_tree,
      spec_number: r.input.spec_number, adr_number: r.input.adr_number,
    };
    const expected = kind === "cut"
      ? renderCutResumePrompt(common)
      : renderReplyPrompt({ ...common, answer: "Question #1: go ahead", conversation: kind === "conversation" });
    expect(r.prompt).toBe(expected);
  }, 60_000);
});
