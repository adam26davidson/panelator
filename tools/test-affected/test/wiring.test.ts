import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (p: string): string => readFileSync(`${root}${p}`, "utf8");
const norm = (s: string): string => s.replace(/\s+/g, " ").trim();

const PARAGRAPH = `A diff that is not documentation only runs \`pnpm test:affected\` instead
of \`pnpm test\`, wherever this file, a stage prompt or a profile asks for
\`pnpm test\`. It runs the whole \`pnpm test\` when the diff touches a shared
path (a file at the repository root, \`.github/\`, any \`package.json\`,
\`tsconfig*.json\` or \`vitest.config.*\`) or any path outside \`tools/\`,
\`agents/\`, \`web/\` and the documentation set above. Otherwise it runs the
test files the diff's paths reach (for \`.ts\` files under \`tools/\`, the
test files that import them), with the typecheck and lint of each package
under \`tools/\` that it touches. It leaves the e2e chain files to CI unless
the diff changes one. It prints what it chose and why. Run it once, in the
foreground, when the work is done, and again only after a change made
because it failed; while you work, run the single test files you change.
Include its output, and say in your final message which mode it ran and
that CI's required \`test\` check runs the whole suite on every pull request
that is not documentation only and on every push to \`main\`.`;

describe("test:affected wiring (spec 263 AC-16)", () => {
  it("keeps the root scripts", () => {
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    expect(scripts.test).toBe("node tools/test-affected/src/full-suite.ts");
    expect(scripts["test:affected"]).toBe("node tools/test-affected/src/cli.ts");
  });
  it("states the rule in AGENTS.md and keeps the pnpm test rule", () => {
    const agents = norm(read("AGENTS.md"));
    expect(agents).toContain(norm(PARAGRAPH));
    expect(agents).toContain("Any other diff, or any doubt, runs `pnpm test:affected`, as the next paragraph says.");
    expect(agents).toContain("run `pnpm test` from the repo root before claiming any task done");
  });
  it("states the whole-suite queue rule in the manual-work section and drops the obsolete bullet (spec 460 AC-6)", () => {
    const agents = norm(read("AGENTS.md"));
    const section = agents.slice(agents.indexOf("## Manual work beside the scheduler"), agents.indexOf("A manual PR skips"));
    expect(section).toContain("use `pnpm test`, or `pnpm test:affected` when it selects the full mode");
    expect(section).toContain("They queue automatically across worktrees, one whole suite at a time");
    expect(section).toContain("Do not start an unfiltered `pnpm exec vitest run` to get around the queue");
    expect(section).toContain("`pnpm test:docs` stay available");
    expect(section).toContain("not builds, affected-file runs or other host load");
    expect(section).toContain("a stage's existing deadline still counts that wait");
    expect(agents).not.toContain("Until #359 and #360 are fixed");
  });
  it("points the implement and fix prompts to it", () => {
    for (const path of ["agents/stages/implement.md", "agents/stages/fix.md"]) {
      const text = norm(read(path)).toLowerCase();
      expect(text, path).toContain("run `pnpm test:affected` from the repo root");
      expect(text, path).toContain(
        "(`pnpm test:docs` for a diff that is documentation only, as `agents.md` defines it)",
      );
    }
  });
});

const AC3_PARAGRAPH = `A whole run takes 15 to 30 minutes on the pipeline host, longer than an
agent harness lets a command run by default (Claude Code: 2 minutes, and
at most the milliseconds in \`BASH_MAX_TIMEOUT_MS\` of the harness's
environment or settings, which the scheduler sets to a pipeline stage's
whole time). Give the command an explicit time limit that holds it and
write its output to a file as well. When the harness moves it to the
background, let that one run go on, wait for it and start no second one.
A run that a limit ended has no result: report it as stopped, never as
passed. The implement and fix prompts give the steps under **The whole
run and the command limit.**`;

describe("whole run and the command limit (spec 464 AC-3)", () => {
  it("AGENTS.md carries the paragraph after the test:affected paragraph", () => {
    const agents = norm(read("AGENTS.md"));
    const para = norm(AC3_PARAGRAPH);
    expect(agents).toContain(para);
    const at = agents.indexOf(para);
    expect(at).toBeGreaterThanOrEqual(agents.indexOf(norm(PARAGRAPH)) + norm(PARAGRAPH).length);
    expect(at).toBeLessThan(agents.indexOf("The repository's rules for who decides what"));
  });
});
