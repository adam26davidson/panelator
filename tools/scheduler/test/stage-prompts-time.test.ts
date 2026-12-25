import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("implement and fix prompts (spec 245 AC-8)", () => {
  for (const stage of ["implement", "fix"]) {
    it(`${stage}.md fits waits to the deadline`, () => {
      const body = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", `${stage}.md`), "utf8").replace(/\s+/g, " ");
      expect(body).toContain("**Time and waiting.** This run is stopped at the time in the environment variable `PANELATOR_STAGE_DEADLINE` (UTC)");
      expect(body).toContain("Do not wait for the pull request's own checks");
      expect(body).toContain("Stop every background process you started");
      expect(body).toContain("the run ends five minutes after your last turn, whatever is still running.");
    });
    it(`${stage}.md names board runs that outlast the run (spec 406 AC-10)`, () => {
      const body = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", `${stage}.md`), "utf8").replace(/\s+/g, " ");
      expect(body).toContain("**Board runs that outlast the run.**");
      const para = body.slice(body.indexOf("**Board runs that outlast the run.** When")).split("**The correction track")[0]!;
      expect(para).toContain("dispatch none of them and wait for none of them");
      expect(para).toContain("`\"board_runs\"");
      expect(para).toContain("beside the head");
      expect(para).toContain("a run that records such conclusions commits only the record");
      expect(body).toMatch(/"head_sha": "<40 hex>",.*"board_runs": \[\.\.\.\]/);
      expect(body.indexOf("**Time and waiting.**")).toBeLessThan(body.indexOf("**Board runs that outlast the run.** When"));
    });
    it(`${stage}.md says how to run a command that outlasts the limit (spec 464 AC-2)`, () => {
      const body = readFileSync(join(import.meta.dirname, "..", "..", "..", "agents", "stages", `${stage}.md`), "utf8").replace(/\s+/g, " ");
      const title = "**The whole run and the command limit.** In";
      const end = "**Board runs that outlast the run.** When";
      expect(body).toContain("**The whole run and the command limit.** In the mode `full`, `pnpm test:affected` takes 15 to 30 minutes on the pipeline host");
      expect(body.indexOf("**Time and waiting.**")).toBeLessThan(body.indexOf(title));
      expect(body.indexOf(title)).toBeLessThan(body.indexOf(end));
      const para = body.slice(body.indexOf(title), body.indexOf(end));
      for (const piece of [
        "give the call that runs `pnpm test:affected` an explicit `timeout`",
        '`$(( ($(date -u -d "$PANELATOR_STAGE_DEADLINE" +%s) - $(date -u +%s) - 900) * 1000 ))`',
        "never more than `BASH_MAX_TIMEOUT_MS`",
        '`set -o pipefail; pnpm test:affected 2>&1 | tee "$log"`',
        "Do not start a second whole run while one is running",
        "A run that a limit ended has no result. Do not report it as passed",
        "stop the run, if it is still going, before you write your result",
      ]) expect(para).toContain(piece);
    });
  }
});

describe("the cut-resume prompt (spec 260 AC-6)", async () => {
  const { renderCutResumePrompt } = await import("../src/stages/prompt.ts");
  it("says the usage limit reset, continues in the mode, names the result path and carries no answer", () => {
    const p = renderCutResumePrompt({ stage: "review", mode: "work", result_path: "/r/result.json", resume_tree: "TREE" });
    expect(p).toBe([
      "The earlier run of this stage was stopped by a usage limit that has now reset. This session continues from where it stopped.",
      "TREE",
      "Continue review in work mode.",
      "Write the result to /r/result.json. If you have no write tool return the JSON as your final response.",
    ].join("\n\n"));
    expect(renderCutResumePrompt({ stage: "review", mode: "work", result_path: "/r" })).not.toContain("TREE");
    expect(p).not.toMatch(/conversation|answer/i);
  });
  it("adds the rig paragraph after the tree note and before the instruction to continue (spec 426 AC-11)", () => {
    const p = renderCutResumePrompt({ stage: "review", mode: "work", result_path: "/r/result.json", resume_tree: "TREE", rig_evidence: "Rig evidence (X" });
    expect(p).toBe([
      "The earlier run of this stage was stopped by a usage limit that has now reset. This session continues from where it stopped.",
      "TREE",
      "Rig evidence at this resume, which replaces any earlier rig evidence in this session: Rig evidence (X",
      "Continue review in work mode.",
      "Write the result to /r/result.json. If you have no write tool return the JSON as your final response.",
    ].join("\n\n"));
  });
});
